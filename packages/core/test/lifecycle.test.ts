import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core, type DB } from '../src/index.ts';
import { events } from '../src/schema.ts';

// SM-001: the life cycle of a card, one test per transition.
const owner: Actor = { id: 'owner', role: 'owner', project: 'p' };
const rev: Actor = { id: 'rev', role: 'reviewer', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };
const term = { definition: 'A unit of work.', avoid: [], examples: [] };

const refusedBy = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e.rule; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
let db: DB;
beforeEach(() => {
  db = openDb();
  createProject(db, 'p');
  for (const a of [owner, rev, agent]) createIdentity(db, 'p', a.id, a.role);
  c = createCore(db, 'p');
});

const draft = () => c.create(agent, { kind: 'TERM', title: 'Run', summary: 'One execution of a workflow.', body: term });
const inReview = () => { const d = draft(); return c.submit(agent, d.id, d.version); };
const types = (id: string) => db.select().from(events).all().filter((e) => e.record_id === id).map((e) => e.type);

describe('SM-001 life cycle of a card', () => {
  it('draft to in-review on submit: needs a summary and the current version, version goes up, submit event', () => {
    const blank = c.create(agent, { kind: 'TERM', title: 'Blank', body: term });
    expect(refusedBy(() => c.submit(agent, blank.id, blank.version))).toBe('human-layer-present');
    const d = draft();
    expect(refusedBy(() => c.submit(agent, d.id, d.version + 1))).toBe('stale-version');
    const s = c.submit(agent, d.id, d.version);
    expect([s.status, s.version]).toEqual(['in-review', d.version + 1]);
    expect(types(d.id)).toContain('submit');
  });

  it('draft to in-review when a require-review rule fires on create', () => {
    const r = c.create(owner, { kind: 'RULE', title: 'Critical gaps', summary: 'Critical gaps need review.', body: { when: { kind: 'GAP', field: 'body.severity', equals: 'critical' }, effect: 'require-review', message: 'Critical gap' } });
    const s = c.submit(owner, r.id, r.version);
    c.review(rev, s.id, s.version, 'approve');
    const gap = c.create(agent, { kind: 'GAP', title: 'g', body: { description: 'd', evidence: [], severity: 'critical' } });
    expect(gap.status).toBe('in-review');
    expect(db.select().from(events).all().some((e) => e.type === 'rule-fired')).toBe(true);
  });

  it('in-review to approved: humans only, not the last changer, approved_by set, approve event', () => {
    const s = inReview();
    expect(refusedBy(() => c.review(agent, s.id, s.version, 'approve'))).toBe('agents-cannot-approve');
    const mine = c.create(owner, { kind: 'TERM', title: 'Mine', summary: 'Mine.', body: term });
    const ms = c.submit(owner, mine.id, mine.version);
    expect(refusedBy(() => c.review(owner, ms.id, ms.version, 'approve'))).toBe('no-self-approval');
    const a = c.review(rev, s.id, s.version, 'approve');
    expect([a.status, a.approved_by, a.version]).toEqual(['approved', 'rev', s.version + 1]);
    expect(a.approved_at).toBeTruthy();
    expect(types(s.id)).toContain('approve');
  });

  it('in-review to approved for a DEC needs an option', () => {
    const d = c.create(agent, { kind: 'DEC', title: 'Pick', summary: 'Pick one.', body: { question: 'Which?', options: [{ id: 'a', label: 'A', pros: [], cons: [] }, { id: 'b', label: 'B', pros: [], cons: [] }], reversible: true } });
    const s = c.submit(agent, d.id, d.version);
    expect(refusedBy(() => c.review(rev, s.id, s.version, 'approve'))).toBe('decision-needs-option');
    expect((c.review(rev, s.id, s.version, 'approve', 'B is simpler', 'b').body as any).chosen).toBe('b');
  });

  it('in-review to rejected on send back, humans only, with a reject event', () => {
    const s = inReview();
    expect(refusedBy(() => c.review(agent, s.id, s.version, 'reject'))).toBe('agents-cannot-approve');
    const r = c.review(rev, s.id, s.version, 'reject', 'Too vague');
    expect(r.status).toBe('rejected');
    expect(types(s.id)).toContain('reject');
  });

  it('in-review to draft when edited', () => {
    const s = inReview();
    const u = c.update(agent, s.id, s.version, { body: { ...term, examples: ['run-1'] } }, true);
    expect([u.status, u.version]).toEqual(['draft', s.version + 1]);
  });

  it('rejected to draft when the agent edits it or a human reopens it', () => {
    const s = inReview();
    const r = c.review(rev, s.id, s.version, 'reject', 'Too vague');
    const u = c.update(agent, r.id, r.version, { body: { ...term, examples: ['run-1'] } }, true);
    expect([u.status, u.version]).toEqual(['draft', r.version + 1]);
    const s2 = c.submit(agent, u.id, u.version);
    const r2 = c.review(rev, s2.id, s2.version, 'reject', 'Still vague');
    const o = c.reopen(owner, r2.id, r2.version);
    expect([o.status, o.version]).toEqual(['draft', r2.version + 1]);
    expect(types(s.id)).toContain('reopen');
  });

  it('draft and in-review to rejected on withdraw, tagged withdrawn', () => {
    const d = draft();
    const w = c.withdraw(agent, d.id, d.version, 'duplicate');
    expect([w.status, w.tags.includes('withdrawn')]).toEqual(['rejected', true]);
    const s = inReview();
    expect(refusedBy(() => c.withdraw(rev, s.id, s.version, 'not mine'))).toBe('not-your-record');
    const w2 = c.withdraw(owner, s.id, s.version, 'duplicate');
    expect([w2.status, w2.tags.includes('withdrawn')]).toEqual(['rejected', true]);
    expect(types(s.id)).toContain('withdraw');
  });

  it('approved stays approved and changes only through a change request', () => {
    const s = inReview();
    const a = c.review(rev, s.id, s.version, 'approve');
    expect(refusedBy(() => c.update(agent, a.id, a.version, { title: 'Runs' }))).toBe('approved-frozen');
    expect(refusedBy(() => c.withdraw(agent, a.id, a.version, 'no'))).toBe('not-withdrawable');
    const cr = c.proposeChange(agent, a.id, a.version, { title: 'Runs' }, 'Plural reads better.');
    c.review(rev, cr.id, cr.version, 'approve');
    const after = c.get(a.id)!;
    expect([after.status, after.title, after.version, after.updated_by]).toEqual(['approved', 'Runs', a.version + 1, 'agent']);
  });
});
