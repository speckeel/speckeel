import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core } from '../src/index.ts';

// Journeys (MOD-012): the FLOW shape, its checks and how old cards keep working.
const owner: Actor = { id: 'owner', role: 'owner', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };

const refusal = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
beforeEach(() => {
  const db = openDb();
  createProject(db, 'p');
  for (const a of [owner, agent]) createIdentity(db, 'p', a.id, a.role);
  c = createCore(db, 'p');
});

/** SC-030's review journey: three actors and a send-back branch that loops to submit. */
export const reviewJourney = () => ({
  actors: [
    { id: 'agent', name: 'Agent', kind: 'agent' },
    { id: 'sk', name: 'SpecKeel', kind: 'system' },
    { id: 'rev', name: 'Reviewer', kind: 'person' },
  ],
  start: 's1',
  steps: [
    { id: 's1', actor: 'agent', action: 'Agent drafts', next: [{ to: 's2' }] },
    { id: 's2', actor: 'agent', action: 'Agent submits', next: [{ to: 's3' }] },
    { id: 's3', actor: 'rev', action: 'Reviewer looks', next: [{ to: 's4', when: 'approves' }, { to: 's5', when: 'sends back' }] },
    { id: 's4', actor: 'sk', action: 'SpecKeel marks it approved', end: 'success' },
    { id: 's5', actor: 'agent', action: 'Agent revises', next: [{ to: 's2' }] },
  ],
}) as any;

const save = (body: unknown) => c.create(agent, { kind: 'FLOW', title: 'Review', summary: 'A card goes from draft to approved.', body: body as any });

describe('INV-028: every journey step has a known actor and a known next step', () => {
  it('saves a journey whose actors, steps and branches all check out', () => {
    const r = save(reviewJourney());
    expect(r.body).toMatchObject({ start: 's1' });
    expect((r.body as any).steps[0].refs).toEqual([]);
  });

  it('refuses an unknown actor, a missing next step, a bad start and a branch without a condition, naming the step', () => {
    const cases: [(j: any) => void, string][] = [
      [(j) => { j.steps[1].actor = 'ghost'; }, "step 's2' names actor 'ghost'"],
      [(j) => { j.steps[0].next = [{ to: 's9' }]; }, "step 's1' points to 's9'"],
      [(j) => { j.start = 's0'; }, "start 's0' is not a step"],
      [(j) => { delete j.steps[2].next[1].when; }, "step 's3' branches to 's5' without a condition"],
      [(j) => { j.steps[4].id = 's1'; }, "step id 's1' is used twice"],
      [(j) => { j.actors[2].id = 'agent'; }, "actor id 'agent' is used twice"],
    ];
    for (const [change, says] of cases) {
      const j = reviewJourney();
      change(j);
      const e = refusal(() => save(j));
      expect(e.rule).toBe('flow-shape');
      expect(e.status).toBe(400);
      expect(e.message).toContain(says);
    }
  });

  it('a single next step needs no condition, and every FLOW write is checked, edits and change requests too', () => {
    const d = save(reviewJourney());
    const bad = reviewJourney();
    bad.steps[0].actor = 'nobody';
    expect(refusal(() => c.update(agent, d.id, d.version, { body: bad, summary: 'x' })).rule).toBe('flow-shape');
    const s = c.submit(agent, d.id, d.version);
    const a = c.review(owner, s.id, s.version, 'approve');
    expect(refusal(() => c.proposeChange(agent, a.id, a.version, { body: bad, summary: 'x' }, 'try')).rule).toBe('flow-shape');
  });
});
