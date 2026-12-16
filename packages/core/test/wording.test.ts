import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core } from '../src/index.ts';
import { exportFiles } from '../src/export.ts';
import { events } from '../src/schema.ts';
import { eq } from 'drizzle-orm';

const owner: Actor = { id: 'owner', role: 'owner', project: 'p' };
const rev: Actor = { id: 'rev', role: 'reviewer', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };
const reader: Actor = { id: 'reader', role: 'reader', project: 'p' };

const refusedBy = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e.rule; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
let db: ReturnType<typeof openDb>;
beforeEach(() => {
  db = openDb();
  createProject(db, 'p');
  for (const a of [owner, rev, agent, reader]) createIdentity(db, 'p', a.id, a.role);
  c = createCore(db, 'p');
});

const body = { statement: 'Runs never overlap.', breaks: 'Two runs write at once.' };
const draft = () => c.create(agent, { kind: 'INV', title: 'No overlap', summary: 'A long sentence about runs that never overlap with each other in any way.', body });
const inReview = () => { const d = draft(); return c.submit(agent, d.id, d.version); };
const approved = () => { const s = inReview(); return c.review(owner, s.id, s.version, 'approve'); };
const types = (id: string) => db.select().from(events).where(eq(events.record_id, id)).all().map((e) => e.type);
const FLOW = 'flowchart LR\n  fixing --> resolved';

describe('wording requests', () => {
  it('asking never changes the card, and only owners and reviewers ask (INV-036, INV-038)', () => {
    const r = approved();
    expect(refusedBy(() => c.wordingRequest(agent, r.id, 'shorter'))).toBe('reviewers-only');
    expect(refusedBy(() => c.wordingRequest(reader, r.id, 'shorter'))).toBe('reviewers-only');
    expect(refusedBy(() => c.wordingRequest(owner, r.id, 'other'))).toBe('schema-valid');
    const w = c.wordingRequest(owner, r.id, 'shorter', 'one sentence is enough');
    const after = c.get(r.id);
    expect([after.status, after.version, after.updated_by]).toEqual([r.status, r.version, r.updated_by]);
    expect(after.wording_requests).toMatchObject([{ id: w.id, type: 'shorter', state: 'open', card_version: r.version }]);
    expect(c.find({ wording: true }).map((x) => x.id)).toEqual([r.id]);
    expect(refusedBy(() => c.wordingCancel(rev, w.id))).toBe('not-yours');
  });

  it('SC-042: an approved card is reworded through a wording-only change request', () => {
    const r = approved();
    const w = c.wordingRequest(owner, r.id, 'shorter', 'one sentence is enough');
    const fb = c.briefing('runs').feedback.find((f: any) => f.wording_request);
    expect(fb).toMatchObject({ id: r.id, status: 'approved', wording_request: { id: w.id, type: 'shorter', note: 'one sentence is enough', asked_by: 'owner' },
      next: 'Rewrite the wording only and propose a change with kb_propose_change, passing wording_request.' });
    const cr = c.proposeChange(agent, r.id, r.version, { summary: 'Runs never overlap.' }, 'Shorter wording', false, w.id);
    expect(cr.tags).toContain('wording-only');
    expect((cr.body as any).wording_request).toBe(w.id);
    expect(c.get(r.id)).toMatchObject({ status: 'approved', version: r.version, wording_requests: [{ state: 'answered', cr_id: cr.id }] });
    expect(c.briefing('runs').feedback.some((f: any) => f.wording_request)).toBe(false);
    c.review(rev, cr.id, cr.version, 'approve');
    const done = c.get(r.id);
    expect([done.status, done.version, done.summary]).toEqual(['approved', r.version + 1, 'Runs never overlap.']);
    expect(done.wording_requests).toEqual([]);
    expect(types(r.id)).toEqual(expect.arrayContaining(['wording-request', 'apply-change', 'wording-done']));
  });

  it('SC-043: a rewrite that changes details is refused and the request stays open', () => {
    const r = approved();
    const w = c.wordingRequest(owner, r.id, 'clearer');
    let msg = '';
    try { c.proposeChange(agent, r.id, r.version, { summary: 'x.', body: { ...body, statement: 'Changed.' } }, 'clearer', false, w.id); } catch (e) { msg = (e as Error).message; expect((e as Refused).rule).toBe('wording-only'); }
    expect(msg).toContain('body.statement');
    expect(c.find({ kind: 'CR' })).toEqual([]);
    expect(types(r.id).filter((t) => t === 'refused')).toHaveLength(1);
    expect(c.get(r.id).wording_requests).toMatchObject([{ state: 'open' }]);
    // The same diff without wording_request is a normal Edit that does not answer the request.
    const cr = c.proposeChange(agent, r.id, r.version, { summary: 'x.', body: { ...body, statement: 'Changed.' } }, 'real change');
    expect(cr.tags).not.toContain('wording-only');
    expect(c.get(r.id).wording_requests).toMatchObject([{ state: 'open' }]);
  });

  it('SC-044: rewording a card in review keeps it in review; Looks good or approval finishes it', () => {
    const r = inReview();
    const w = c.wordingRequest(owner, r.id, 'clearer', "I don't know what a grant is");
    expect(c.feedback().find((f: any) => f.wording_request)?.next).toBe('Rewrite the wording only with kb_update, passing wording_request.');
    const u = c.update(agent, r.id, r.version, { explain: 'A grant lets an agent work in more than one project.', glossary: [{ term: 'grant', explanation: 'A connection that covers some projects.' }] }, false, w.id);
    expect([u.status, u.version]).toEqual(['in-review', r.version + 1]);
    expect(c.get(r.id).wording_requests).toMatchObject([{ state: 'answered', answered_version: u.version }]);
    expect(refusedBy(() => c.update(agent, r.id, u.version, { summary: 'Again.' }, false, w.id))).toBe('request-not-open');
    expect(refusedBy(() => c.wordingAccept(rev, w.id))).toBe('not-yours');
    c.wordingAccept(owner, w.id);
    expect(c.get(r.id).wording_requests).toEqual([]);
    // Approving the card at the rewritten version also accepts an in-place rewrite.
    const w2 = c.wordingRequest(owner, r.id, 'shorter');
    const u2 = c.update(agent, r.id, u.version, { summary: 'Runs never overlap.' }, false, w2.id);
    c.review(rev, r.id, u2.version, 'approve');
    expect(c.get(r.id).wording_requests).toEqual([]);
    expect(types(r.id).filter((t) => t === 'wording-done')).toHaveLength(2);
  });

  it('a request on another card, or a cancelled or outdated one, cannot be answered', () => {
    const a = inReview(), b = inReview();
    const w = c.wordingRequest(owner, a.id, 'shorter');
    expect(refusedBy(() => c.update(agent, b.id, b.version, { summary: 'Short.' }, false, w.id))).toBe('request-not-open');
    // Any other content change makes the open request outdated: it leaves the briefing.
    const moved = c.update(agent, a.id, a.version, { title: 'Renamed' });
    expect(c.get(a.id).wording_requests).toMatchObject([{ state: 'outdated' }]);
    expect(c.feedback().some((f: any) => f.wording_request)).toBe(false);
    expect(refusedBy(() => c.update(agent, a.id, moved.version, { summary: 'Short.' }, false, w.id))).toBe('request-not-open');
    c.wordingCancel(owner, w.id);
    expect(c.get(a.id).wording_requests).toEqual([]);
    expect(refusedBy(() => c.wordingCancel(owner, w.id))).toBe('request-not-open');
  });
});

describe('diagram field (DEC-031)', () => {
  it('SC-045: a Mermaid diagram is checked, applied by a wording-only Edit and exported as a mermaid block', () => {
    const r = approved();
    const w = c.wordingRequest(owner, r.id, 'diagram');
    expect(refusedBy(() => c.proposeChange(agent, r.id, r.version, { diagram: 'not a diagram' }, 'diagram', false, w.id))).toBe('invalid-diagram');
    expect(c.get(r.id).wording_requests).toMatchObject([{ state: 'open' }]);
    const cr = c.proposeChange(agent, r.id, r.version, { diagram: FLOW }, 'Add a diagram', false, w.id);
    c.review(rev, cr.id, cr.version, 'approve');
    expect(c.get(r.id)).toMatchObject({ diagram: FLOW, status: 'approved', version: r.version + 1, wording_requests: [] });
    const files = exportFiles(db, 'p');
    expect(JSON.parse(files.get(`INV/${r.id}.json`)!).diagram).toBe(FLOW);
    expect(files.get(`INV/${r.id}.diagram.md`)).toContain('```mermaid\nflowchart LR');
  });

  it('drafts take a diagram on create and update; an empty diagram is left out of the export', () => {
    expect(refusedBy(() => c.create(agent, { kind: 'INV', title: 't', body, diagram: 'hello' }))).toBe('invalid-diagram');
    const d = c.create(agent, { kind: 'INV', title: 't', body, diagram: FLOW });
    expect(d.diagram).toBe(FLOW);
    const u = c.update(agent, d.id, d.version, { diagram: '' });
    expect(u.diagram).toBe('');
    expect(JSON.parse(exportFiles(db, 'p').get(`INV/${d.id}.json`)!)).not.toHaveProperty('diagram');
  });
});
