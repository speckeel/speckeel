import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIdentity, createProject, openDb } from '@speckeel/core';
import { events, shareLinks } from '@speckeel/core/schema';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/index.ts';

describe('public read-only links', () => {
  const db = openDb();
  const ui = mkdtempSync(join(tmpdir(), 'ui-'));
  writeFileSync(join(ui, 'view.html'), '<!doctype html><title>view</title>');
  const app = createApp(db, ui);
  createProject(db, 'p', 'Payments');
  createProject(db, 'q', 'Other');
  const owner = createIdentity(db, 'p', 'baz@example.com', 'owner').token;
  const reviewer = createIdentity(db, 'p', 'rev', 'reviewer').token;
  const reader = createIdentity(db, 'p', 'ann', 'reader').token;
  const agent = createIdentity(db, 'p', 'agent', 'agent').token;
  const otherAgent = createIdentity(db, 'q', 'agent', 'agent').token;
  const otherOwner = createIdentity(db, 'q', 'o', 'owner').token;
  const call = (token: string, method: string, path: string, body?: object) =>
    app.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const view = (token: string) => app.request('/public/spec', { headers: { 'x-speckeel-share': token } });
  const make = async (body: object, as = owner) => call(as, 'POST', '/share-links', { statuses: ['approved'], level: 'standard', days: 7, ...body });

  /** A card through to approved (or left in review / draft). */
  const card = async (kind: string, title: string, body: object, to: 'approved' | 'in-review' | 'draft' = 'approved', extra: object = {}, as = agent) => {
    const r = await (await call(as, 'POST', '/records', { kind, title, summary: `${title} in one line.`, explain: `About ${title}.`, body, tags: ['secret-tag'], source: 'src/x.ts:1', ...extra })).json();
    if (to === 'draft') return r;
    const s = await (await call(as, 'POST', `/records/${r.id}/submit`, { version: r.version })).json();
    if (to === 'in-review') return s;
    return (await call(as === otherAgent ? otherOwner : reviewer, 'POST', `/records/${r.id}/review`, { version: s.version, decision: 'approve', ...(kind === 'DEC' ? { option: 'a', comment: 'Picked a' } : {}) })).json();
  };

  let term: any, inv: any, dec: any, mod: any, waiting: any, draft: any;
  it('sets up cards in several statuses and another project', async () => {
    term = await card('TERM', 'Refund', { definition: 'Money going back to the payer.' });
    inv = await card('INV', 'Refund once', { statement: 'A payment is refunded at most once.', breaks: 'Double refunds.' });
    dec = await card('DEC', 'Which queue', { question: 'Which queue?', options: [{ id: 'a', label: 'Postgres', pros: [], cons: [] }, { id: 'b', label: 'Kafka', pros: [], cons: [] }], reason: 'Fewer moving parts.', reversible: true });
    mod = await card('MOD', 'Refunds', { boundary: 'Money back.', owns: [term.id, inv.id], interfaces: [] });
    waiting = await card('INV', 'Partial refunds', { statement: 'Partial refunds add up to at most the payment.', breaks: 'Over-refund.' }, 'in-review');
    draft = await card('TERM', 'Chargeback', { definition: 'The bank takes money back.' }, 'draft');
    await card('TERM', 'Secret other project', { definition: 'Not for p.' }, 'approved', {}, otherAgent);
    await call(agent, 'POST', '/links', { from: inv.id, rel: 'depends-on', to: waiting.id });
    await call(reader, 'POST', `/records/${term.id}/comments`, { text: 'private comment text' });
    expect([term.status, mod.status, waiting.status, draft.status]).toEqual(['approved', 'approved', 'in-review', 'draft']);
  });

  it('only an owner makes, lists or turns off links', async () => {
    for (const t of [reviewer, reader, agent]) {
      expect((await make({}, t)).status).toBe(403);
      expect((await call(t, 'GET', '/share-links')).status).toBe(403);
    }
    expect((await app.request('/share-links', { method: 'POST' })).status).toBe(401);
  });

  it('refuses bad options: no statuses, too long, hidden kinds, unknown level', async () => {
    expect((await make({ statuses: [] })).status).toBe(400);
    expect((await make({ days: 91 })).status).toBe(400);
    expect((await make({ days: 0 })).status).toBe(400);
    expect((await make({ kinds: ['CR'] })).status).toBe(400);
    expect((await make({ kinds: ['RULE'] })).status).toBe(400);
    expect((await make({ level: 'everything' })).status).toBe(400);
  });

  it('returns the token once, keeps only its hash, and logs the event without it', async () => {
    const res = await make({ label: 'for the team' });
    expect(res.status).toBe(200);
    const l = await res.json();
    expect(l.token).toMatch(/^skv_[\w-]{40,}$/);
    expect(l).not.toHaveProperty('token_hash');
    const row = db.select().from(shareLinks).where(eq(shareLinks.id, l.id)).get()!;
    expect(row.token_hash).not.toContain(l.token);
    expect(JSON.stringify(row)).not.toContain(l.token);
    const list = await (await call(owner, 'GET', '/share-links')).json();
    expect(JSON.stringify(list)).not.toContain(l.token);
    expect(list.find((x: any) => x.id === l.id)).toMatchObject({ working: true, label: 'for the team', opens: 0 });
    expect(list[0]).not.toHaveProperty('token_hash');
    const logged = db.select().from(events).where(eq(events.project_id, 'p')).all().filter((e) => e.type === 'share-link');
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(l.token);
  });

  it('shows approved cards only by default, with no people, comments, tags or hidden cards', async () => {
    const { token } = await (await make({ label: 'owner-only note' })).json();
    const res = await view(token);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.project).toEqual({ name: 'Payments' });
    expect(body.records.map((r: any) => r.id).sort()).toEqual([dec.id, inv.id, mod.id, term.id].sort());
    const text = JSON.stringify(body);
    for (const leak of ['baz@example.com', 'private comment text', 'Secret other project', waiting.id, draft.id, 'owner-only note', 'secret-tag', token])
      expect(text).not.toContain(leak);
    for (const r of body.records) for (const k of ['created_by', 'updated_by', 'approved_by', 'project_id', 'tags', 'source', 'links']) expect(r).not.toHaveProperty(k);
    // Grouping edges only between cards shown: the link to the waiting card is gone.
    expect(body.edges.every((e: any) => body.records.some((r: any) => r.id === e.from) && body.records.some((r: any) => r.id === e.to))).toBe(true);
    expect(body.edges).toContainEqual({ from: mod.id, to: term.id, source: 'body' });
  });

  it('can show cards in review and drafts too, chosen kinds only', async () => {
    const all = await (await view((await (await make({ statuses: ['approved', 'in-review', 'draft', 'rejected'] })).json()).token)).json();
    expect(all.records.map((r: any) => r.id)).toEqual(expect.arrayContaining([waiting.id, draft.id]));
    const terms = await (await view((await (await make({ statuses: 'approved,in-review,draft', kinds: 'TERM' })).json()).token)).json();
    expect(terms.records.map((r: any) => r.id).sort()).toEqual([draft.id, term.id].sort());
    expect(terms.link.kinds).toEqual(['TERM']);
    expect(terms.edges).toEqual([]);
  });

  it('sends only as much of each card as the level allows', async () => {
    const at = async (level: string) => (await (await view((await (await make({ level })).json()).token)).json()).records;
    const titles = await at('titles');
    const t = titles.find((r: any) => r.id === term.id);
    expect(Object.keys(t).sort()).toEqual(['id', 'kind', 'status', 'title']);
    // A choice keeps its outcome at every level, without the reason until summaries.
    const d = titles.find((r: any) => r.id === dec.id);
    expect(d.body).toEqual({ options: [{ id: 'a', label: 'Postgres' }, { id: 'b', label: 'Kafka' }], chosen: 'a' });
    const summaries = await at('summaries');
    expect(summaries.find((r: any) => r.id === term.id)).toEqual({ id: term.id, kind: 'TERM', title: 'Refund', status: 'approved', summary: 'Refund in one line.' });
    expect(summaries.find((r: any) => r.id === dec.id).body.reason).toBe('Fewer moving parts.');
    const standard = await at('standard');
    expect(standard.find((r: any) => r.id === term.id)).toMatchObject({ explain: 'About Refund.', body: { definition: 'Money going back to the payer.' } });
    expect(standard.find((r: any) => r.id === term.id)).not.toHaveProperty('glossary');
    const full = await at('full');
    const f = full.find((r: any) => r.id === inv.id);
    expect(f).toMatchObject({ tags: ['secret-tag'], source: 'src/x.ts:1' });
    expect(f).not.toHaveProperty('approved_by');
    // The link to the card in review is not shown on an approved-only link.
    expect(f.links).toEqual([]);
  });

  it('stops working once expired or turned off, and says the same for a made-up token', async () => {
    const l = await (await make({})).json();
    expect((await view(l.token)).status).toBe(200);
    db.update(shareLinks).set({ expires_at: new Date(Date.now() - 1000).toISOString() }).where(eq(shareLinks.id, l.id)).run();
    const expired = await view(l.token);
    expect(expired.status).toBe(404);
    expect((await expired.json()).error.rule).toBe('share-link-gone');

    const m = await (await make({})).json();
    expect((await call(reviewer, 'POST', `/share-links/${m.id}/revoke`)).status).toBe(403);
    expect((await call(otherOwner, 'POST', `/share-links/${m.id}/revoke`)).status).toBe(404);
    expect((await view(m.token)).status).toBe(200);
    expect((await call(owner, 'POST', `/share-links/${m.id}/revoke`)).status).toBe(200);
    expect((await view(m.token)).status).toBe(404);
    expect((await (await call(owner, 'GET', '/share-links')).json()).find((y: any) => y.id === m.id).working).toBe(false);

    expect((await view('skv_made-up')).status).toBe(404);
    expect((await view('')).status).toBe(404);
    expect((await view(m.token.replace('skv_', 'sk_'))).status).toBe(404);
  });

  it('counts opens for the owner', async () => {
    const l = await (await make({})).json();
    await view(l.token);
    await view(l.token);
    const list = await (await call(owner, 'GET', '/share-links')).json();
    expect(list.find((x: any) => x.id === l.id)).toMatchObject({ opens: 2 });
    expect(list.find((x: any) => x.id === l.id).last_opened_at).toBeTruthy();
  });

  it('a link token opens nothing else: not as a bearer token, not in the query, no writes', async () => {
    const { token } = await (await make({})).json();
    for (const [method, path] of [['GET', '/records'], ['GET', '/me'], ['POST', '/records'], ['POST', `/records/${term.id}/comments`], ['GET', '/share-links'], ['POST', '/share-links']]) {
      expect((await call(token, method, path, method === 'GET' ? undefined : { kind: 'TERM', title: 'x', body: { definition: 'd' }, text: 'hi' })).status).toBe(401);
      expect((await app.request(path, { method, headers: { 'x-speckeel-share': token, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' })).status).toBe(401);
    }
    expect((await app.request(`/public/spec?token=${token}`)).status).toBe(404);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect([401, 404]).toContain((await app.request('/public/spec', { method, headers: { 'x-speckeel-share': token } })).status);
  });

  it('keeps search engines and other sites out of the page and the data', async () => {
    const { token } = await (await make({})).json();
    for (const res of [await app.request('/view'), await view(token), await view('skv_nope')]) {
      expect(res.headers.get('x-robots-tag')).toContain('noindex');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(await (await app.request('/view')).text()).toContain('<title>view</title>');
    // Never the analytics tracker on the shared page, even on the hosted site.
    expect(await (await app.request('/view', { headers: { 'x-forwarded-host': 'speckeel.trugraph.io' } })).text()).not.toContain('analytics');
  });

  it('caps the working links per project', async () => {
    const open = (await (await call(owner, 'GET', '/share-links')).json()).filter((x: any) => x.working).length;
    for (let i = open; i < 20; i++) expect((await make({})).status).toBe(200);
    const res = await make({});
    expect(res.status).toBe(409);
    expect((await res.json()).error.rule).toBe('too-many-links');
  });
});
