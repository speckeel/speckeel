import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, exportFiles, openDb, Refused, toJourney, type Actor, type Core, type DB } from '../src/index.ts';
import { events, links, records } from '../src/schema.ts';
import { eq } from 'drizzle-orm';

// Journeys (MOD-012): the FLOW shape, its checks and how old cards keep working.
const owner: Actor = { id: 'owner', role: 'owner', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };

const refusal = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
let db: DB;
beforeEach(() => {
  db = openDb();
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

/** SC-033's card, saved before this change in today's simple shape. */
const oldBody = { steps: [{ actor: 'Person', action: 'Signs up' }, { actor: 'Server', action: 'Sends email', scenario: 'SC-010' }] };
const storeOld = (id = 'FLOW-001') => {
  const t = new Date().toISOString();
  db.insert(records).values({
    project_id: 'p', id, kind: 'FLOW', title: 'Sign up', summary: 'A person signs up and gets an email.', explain: '', body: oldBody,
    status: 'approved', scope: 'v1', source: '', version: 3, tags: [], glossary: [], diagram: '', created_by: 'agent', updated_by: 'agent',
    approved_by: 'owner', approved_at: t, created_at: t, updated_at: t,
  }).run();
};

describe('INV-031: old journeys keep working', () => {
  it('reads the old shape as a straight journey: actors from the names, s1..sN, story as refs, last step a success', () => {
    expect(toJourney(oldBody)).toEqual({
      actors: [{ id: 'a1', name: 'Person', kind: 'person' }, { id: 'a2', name: 'Server', kind: 'person' }],
      start: 's1',
      steps: [
        { id: 's1', actor: 'a1', action: 'Signs up', refs: [], next: [{ to: 's2' }] },
        { id: 's2', actor: 'a2', action: 'Sends email', refs: ['SC-010'], next: [], end: 'success' },
      ],
    });
  });

  it('an old card opens, shows in briefings and exports, and reading never rewrites it', () => {
    storeOld();
    expect(c.get('FLOW-001')).toMatchObject({ version: 3, body: oldBody });
    expect(c.briefing('sign up email').records.find((r: any) => r.id === 'FLOW-001')).toMatchObject({ body: oldBody });
    expect(JSON.parse(exportFiles(db, 'p').get('FLOW/FLOW-001.json')!).body).toEqual(oldBody);
    expect(c.get('FLOW-001')).toMatchObject({ version: 3, body: oldBody });
  });

  it('DEC-017: a body written in the old shape is saved in the new shape, on create and through a change request', () => {
    const plain = { steps: oldBody.steps.map(({ actor, action }) => ({ actor, action })) };
    expect(save(plain).body).toEqual(toJourney(plain));
    storeOld('FLOW-009');
    const cr = c.proposeChange(agent, 'FLOW-009', 3, { body: { steps: [...plain.steps, { actor: 'Person', action: 'Opens the link' }] }, summary: 'x' }, 'Add the last step');
    c.review(owner, cr.id, cr.version, 'approve');
    const after = c.get('FLOW-009')!;
    expect((after.body as any).actors.map((a: any) => a.name)).toEqual(['Person', 'Server']);
    expect((after.body as any).steps.map((s: any) => s.action)).toEqual(['Signs up', 'Sends email', 'Opens the link']);
  });
});

describe('INV-029: a journey has no dead ends and no unreachable steps', () => {
  const submit = (body: unknown) => { const d = save(body); return () => c.submit(agent, d.id, d.version); };

  it('accepts a journey where every step is reachable and the approve path ends in success, loops included', () => {
    expect(submit(reviewJourney())().status).toBe('in-review');
  });

  it('drafts may be incomplete; submit refuses a dead end, an unreachable step and a journey with no success, naming the steps', () => {
    const dead = reviewJourney();
    delete dead.steps[3].end;
    let e = refusal(submit(dead));
    expect([e.rule, e.status]).toEqual(['flow-dead-end', 400]);
    expect(e.message).toContain("'s4' (SpecKeel marks it approved)");

    const lost = reviewJourney();
    lost.steps.push({ id: 's6', actor: 'sk', action: 'Nobody gets here', end: 'failure' });
    e = refusal(submit(lost));
    expect(e.rule).toBe('flow-unreachable');
    expect(e.message).toContain("'s6' (Nobody gets here)");

    const sad = reviewJourney();
    sad.steps[3].end = 'failure';
    expect(refusal(submit(sad)).rule).toBe('flow-dead-end');
  });
});

/** SM-001's card life cycle: no move from draft straight to approved. */
const cardLife = { states: ['draft', 'in-review', 'approved', 'rejected'], transitions: [
  { from: 'draft', to: 'in-review', event: 'submit' }, { from: 'in-review', to: 'approved', event: 'approve' },
  { from: 'in-review', to: 'rejected', event: 'send back' }, { from: 'rejected', to: 'draft', event: 'edit' },
] };
const story = { level: 'user', given: [], when: ['a reviewer approves'], then: ['the card is approved'], effects: [] };
const cards = () => {
  const sm = c.create(agent, { kind: 'SM', title: 'Life cycle of a card', summary: 'Cards move from draft to approved.', body: cardLife as any });
  const sc = c.create(agent, { kind: 'SC', title: 'Approve a card', summary: 'A reviewer approves.', body: story as any });
  const term = c.create(agent, { kind: 'TERM', title: 'Card', summary: 'A card.', body: { definition: 'A record.', avoid: [], examples: [] } as any });
  return { sm: sm.id, sc: sc.id, term: term.id };
};
const involves = (id: string) => db.select().from(links).where(eq(links.from, id)).all().filter((l) => l.rel === 'involves').map((l) => l.to).sort();

describe('INV-030: a journey step points only to real cards in the same project', () => {
  it('accepts stories, life cycles and real moves, and keeps involves links in step with the refs', () => {
    const { sm, sc } = cards();
    const j = reviewJourney();
    j.steps[2].refs = [sc, `${sm}:in-review>approved`];
    const d = save(j);
    expect(involves(d.id)).toEqual([sc, sm].sort());
    j.steps[2].refs = [sc];
    const u = c.update(agent, d.id, d.version, { body: j, summary: 'Without the life cycle.' });
    expect(involves(u.id)).toEqual([sc]);
  });

  it('refuses a missing card, a kind a step cannot point to, a bad ref and a move the life cycle does not have', () => {
    const { sm, term } = cards();
    for (const [ref, says] of [
      ['SC-099', 'does not exist'], [term, 'is not a story (SC), life cycle (SM) or target (REQ)'],
      ['approve it', 'is not a card id'], [`${sm}:draft>approved`, `is not a move of ${sm}: it has no transition from draft to approved`],
    ]) {
      const j = reviewJourney();
      j.steps[1].refs = [ref];
      const e = refusal(() => save(j));
      expect([e.rule, e.status]).toEqual(['flow-bad-ref', 400]);
      expect(e.message).toContain(`'s2' (Agent submits) ref '${ref}' ${says}`);
    }
  });
});

describe('SC-032: a journey step cannot name a life cycle move that does not exist', () => {
  it('refuses SM-001:draft>approved, naming the step and the ref', () => {
    const { sm } = cards();
    expect(sm).toBe('SM-001');
    const j = reviewJourney();
    j.steps[3].refs = ['SM-001:draft>approved'];
    const e = refusal(() => save(j));
    expect(e.rule).toBe('flow-bad-ref');
    expect(e.message).toContain("'s4' (SpecKeel marks it approved) ref 'SM-001:draft>approved'");
    j.steps[3].refs = ['SM-001:in-review>approved'];
    expect(save(j).status).toBe('draft');
  });
});

describe('SC-031: a journey with a dead end cannot be submitted', () => {
  it('refuses the first submit naming Link expired, logs it, and accepts once the step loops back', () => {
    const signIn = {
      actors: [{ id: 'p', name: 'Person', kind: 'person' }, { id: 'sk', name: 'SpecKeel', kind: 'system' }],
      start: 's1',
      steps: [
        { id: 's1', actor: 'p', action: 'Person asks for a sign-in link', next: [{ to: 's2' }] },
        { id: 's2', actor: 'sk', action: 'SpecKeel emails the link', next: [{ to: 's3', when: 'the email arrives' }, { to: 's4', when: 'the email never arrives' }] },
        { id: 's3', actor: 'p', action: 'Person opens the link', end: 'success' },
        { id: 's4', actor: 'p', action: 'Link expired' },
      ],
    } as any;
    const d = save(signIn);
    const e = refusal(() => c.submit(agent, d.id, d.version));
    expect(e.rule).toBe('flow-dead-end');
    expect(e.message).toContain('Link expired');
    expect(db.select().from(events).all().filter((x) => x.type === 'refused' && x.record_id === d.id).map((x) => (x.data as any).rule)).toEqual(['flow-dead-end']);

    signIn.steps[3].next = [{ to: 's5' }];
    signIn.steps.push({ id: 's5', actor: 'p', action: 'Person asks for a new link', next: [{ to: 's2' }] });
    const u = c.update(agent, d.id, d.version, { body: signIn, summary: 'Sign in, with a way back when the link expires.' });
    expect(c.submit(agent, u.id, u.version).status).toBe('in-review');
  });
});
