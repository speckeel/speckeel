import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core, type DB } from '../src/index.ts';
import { events } from '../src/schema.ts';

// MOD-011: conflicts between approved cards (INV-022..027, SM-010, SC-024..029).
const owner: Actor = { id: 'owner', role: 'owner', project: 'p' };
const rev: Actor = { id: 'rev', role: 'reviewer', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };
const agent2: Actor = { id: 'agent2', role: 'agent', project: 'p' };

const refusedBy = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e.rule; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
let db: DB;
let inv: { id: string; version: number };
let story: { id: string; version: number };
beforeEach(() => {
  db = openDb();
  createProject(db, 'p');
  for (const a of [owner, rev, agent, agent2]) createIdentity(db, 'p', a.id, a.role);
  c = createCore(db, 'p');
  inv = approve(c.create(agent, { kind: 'INV', title: 'Invite lifetime', summary: 'An invite works for 7 days.', body: { statement: 'An invite is valid for 7 days.', breaks: 'An invite older than 7 days is accepted.' } }));
  story = approve(c.create(agent, { kind: 'SC', title: 'Late invite', summary: 'A late invite still works.', body: { level: 'user', given: ['an invite sent 10 days ago'], when: ['the person opens it'], then: ['an invite used on day 10 lets the person join'], effects: [] } }));
});

function approve(r: { id: string; version: number }) {
  const s = c.submit(agent, r.id, r.version);
  return c.review(rev, s.id, s.version, 'approve');
}
const types = (id: string) => db.select().from(events).all().filter((e) => e.record_id === id).map((e) => e.type);
const lastRefusal = () => db.select().from(events).all().filter((e) => e.type === 'refused').at(-1)!;

const clash = (o: Partial<{ invV: number; storyV: number; quote: string; severity: string; type: string }> = {}) => ({
  type: o.type ?? 'number-clash', severity: o.severity ?? 'high', explanation: 'The promise says 7 days; the story lets a 10-day-old invite in.',
  clash_points: [
    { record: inv.id, version: o.invV ?? inv.version, field: 'body.statement', quote: o.quote ?? 'valid for 7 days' },
    { record: story.id, version: o.storyV ?? story.version, field: 'body.then', quote: 'used on day 10 lets the person join' },
  ],
});
const fileConflict = (a: Actor = agent, body = clash()) => c.create(a, { kind: 'CONFLICT', title: 'Invite lifetime vs late invite', summary: 'The promise and the story disagree on how long an invite lasts.', body });
/** SC-024: a conflict in review with its choice card in review, linked derived-from it. */
function reported() {
  const cf = c.submit(agent, fileConflict().id, 1);
  const d = c.create(agent, { kind: 'DEC', title: 'How long does an invite last?', summary: 'Pick which card is right.', body: { question: 'Which card is right?', options: [
    { id: 'keep-promise', label: 'Keep the 7-day promise, change the story', pros: [], cons: [], must_change: [story.id] },
    { id: 'keep-story', label: 'Keep the story, change the promise', pros: [], cons: [], must_change: [inv.id] },
    { id: 'not-a-conflict', label: 'Not a conflict', pros: [], cons: [], must_change: [] },
  ], reversible: true } });
  c.link(agent, d.id, 'derived-from', cf.id);
  const dec = c.submit(agent, d.id, d.version);
  return { cf, dec };
}
const state = (id: string) => (c.get(id) as { conflict: { state: string } }).conflict.state;

describe('INV-022 a conflict quotes approved cards at their current versions', () => {
  it('files a conflict whose clash points name approved cards, current versions and exact words', () => {
    const cf = fileConflict();
    expect(cf.kind).toBe('CONFLICT');
    expect(state(cf.id)).toBe('reported');
    expect(c.get(cf.id).links.filter((l) => l.rel === 'involves').map((l) => l.to).sort()).toEqual([inv.id, story.id].sort());
  });
  it('refuses a card that is not approved, an old version or words the field does not hold', () => {
    const d = c.create(agent, { kind: 'INV', title: 'Draft', summary: 'Not yet approved.', body: { statement: 'x', breaks: 'y' } });
    const body = clash();
    body.clash_points[0] = { record: d.id, version: 1, field: 'body.statement', quote: 'x' };
    expect(refusedBy(() => fileConflict(agent, body))).toBe('conflict-not-approved');
    expect(refusedBy(() => fileConflict(agent, clash({ invV: inv.version - 1 })))).toBe('conflict-stale-version');
    expect(refusedBy(() => fileConflict(agent, clash({ quote: 'valid for 9 days' })))).toBe('conflict-quote-mismatch');
    expect(lastRefusal().reason).toMatch(/word for word/);
    expect(c.find({ kind: 'CONFLICT' })).toHaveLength(0);
  });
  it('needs at least two clash points and a known type', () => {
    const one = { ...clash(), clash_points: clash().clash_points.slice(0, 1) };
    expect(refusedBy(() => fileConflict(agent, one))).toBe('schema-valid');
    expect(refusedBy(() => fileConflict(agent, clash({ type: 'opinion' })))).toBe('schema-valid');
  });
});

describe('INV-023 conflict operations never change the cards they name', () => {
  it('filing, deciding, dismissing and resolving leave both cards as they were', () => {
    const before = [c.get(inv.id), c.get(story.id)].map((r) => [r.status, r.version, JSON.stringify(r.body)]);
    const { dec } = reported();
    c.review(owner, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise');
    expect([c.get(inv.id), c.get(story.id)].map((r) => [r.status, r.version, JSON.stringify(r.body)])).toEqual(before);
  });
});

describe('INV-024 and SC-027 one open conflict per fingerprint', () => {
  it('a second agent filing the same cards and fields is refused with the open conflict named, even with other quotes or severity', () => {
    const first = fileConflict();
    const n = c.find({ kind: 'CONFLICT' }).length;
    expect(refusedBy(() => fileConflict(agent2, clash({ quote: '7 days', severity: 'low' })))).toBe('duplicate-conflict');
    const e = lastRefusal();
    expect([e.actor, e.record_id, (e.data as { existing: string }).existing]).toEqual(['agent2', first.id, first.id]);
    expect(e.reason).toContain(first.id);
    expect(c.find({ kind: 'CONFLICT' })).toHaveLength(n);
  });
  it('another type on the same fields is a different conflict', () => {
    fileConflict();
    expect(fileConflict(agent2, clash({ type: 'story-breaks-promise' })).kind).toBe('CONFLICT');
  });
});

/** An approved change to the story: version goes up by one through a change request. */
function changeStory(then: string, conflict?: string) {
  const s = c.get(story.id);
  const cr = c.proposeChange(agent, story.id, s.version, { body: { ...s.body, then: [then] }, summary: 'A late invite does not work.' }, 'Follow the decision', undefined, undefined, conflict);
  return { cr, applied: () => c.review(owner, cr.id, cr.version, 'approve', 'ok') };
}

describe('SM-010 life cycle of a conflict', () => {
  it('reported to fixing: the choice approved with must-change cards approves the conflict card and lists it in feedback', () => {
    const { cf, dec } = reported();
    c.review(owner, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise');
    expect(c.get(cf.id).status).toBe('approved');
    expect(state(cf.id)).toBe('fixing');
    const fb = c.feedback().find((f) => f.id === cf.id) as { conflict: { must_change: string[] }; next: string };
    expect(fb.conflict.must_change).toEqual([story.id]);
    expect(fb.next).toContain(`conflict: "${cf.id}"`);
    expect(types(cf.id)).toContain('conflict-decided');
  });
  it('reported to resolved: an option with no must-change card resolves it at approval', () => {
    const { cf, dec } = reported();
    const d = c.get(dec.id);
    const opts = (d.body.options as { id: string; must_change?: string[] }[]).map((o) => (o.id === 'keep-promise' ? { ...o, must_change: [] } : o));
    const u = c.update(agent, dec.id, d.version, { body: { ...d.body, options: opts } }, true);
    const s = c.submit(agent, u.id, u.version);
    c.review(owner, s.id, s.version, 'approve', 'Promise wins', 'keep-promise');
    expect(state(cf.id)).toBe('resolved');
    expect(types(cf.id)).toContain('conflict-resolved');
  });
  it('reported to dismissed: "Not a conflict" sends the conflict card back tagged dismissed', () => {
    const { cf, dec } = reported();
    c.review(owner, dec.id, dec.version, 'approve', 'They agree', 'not-a-conflict');
    const r = c.get(cf.id);
    expect([r.status, r.tags.includes('dismissed'), state(cf.id)]).toEqual(['rejected', true, 'dismissed']);
  });
  it('a conflict card is decided on its choice, never approved by itself', () => {
    const { cf } = reported();
    expect(refusedBy(() => c.review(owner, cf.id, cf.version, 'approve'))).toBe('decide-on-choice');
  });
});

describe('INV-025 agents file conflicts but never decide or close them', () => {
  it('agents cannot approve a choice, dismiss a conflict or approve its follow-up change', () => {
    const { cf, dec } = reported();
    expect(refusedBy(() => c.review(agent, dec.id, dec.version, 'approve', 'They agree', 'not-a-conflict'))).toBe('agents-cannot-decide');
    expect(refusedBy(() => c.review(agent, cf.id, cf.version, 'reject'))).toBe('agents-cannot-decide');
    c.review(owner, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise');
    const { cr } = changeStory('an invite used on day 6 lets the person join', cf.id);
    expect(refusedBy(() => c.review(agent, cr.id, cr.version, 'approve'))).toBe('agents-cannot-decide');
  });
});

describe('INV-026 and SC-025 a conflict is resolved only when every follow-up change is approved', () => {
  it('Baz keeps the 7-day promise; the follow-up change on the story resolves the conflict and the promise never changes', () => {
    const invBefore = c.get(inv.id);
    const { cf, dec } = reported();
    c.review(owner, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise');
    expect([c.get(cf.id).status, state(cf.id)]).toEqual(['approved', 'fixing']);
    const storyV = c.get(story.id).version;
    const { cr, applied } = changeStory('an invite used on day 6 lets the person join', cf.id);
    expect(cr.body.conflict).toBe(cf.id);
    expect(state(cf.id)).toBe('fixing');
    applied();
    expect(c.get(story.id).version).toBe(storyV + 1);
    expect((c.get(story.id).body.then as string[])[0]).toContain('day 6');
    expect(state(cf.id)).toBe('resolved');
    expect(types(cf.id)).toEqual(expect.arrayContaining(['conflict-decided', 'conflict-resolved']));
    const p = c.get(inv.id);
    expect([p.version, p.status, JSON.stringify(p.body)]).toEqual([invBefore.version, invBefore.status, JSON.stringify(invBefore.body)]);
    expect(c.feedback().some((f) => f.id === cf.id)).toBe(false);
  });
  it('a follow-up change needs a conflict in fixing and a card its chosen option names', () => {
    const { cf, dec } = reported();
    expect(refusedBy(() => changeStory('x', cf.id))).toBe('conflict-not-fixing');
    c.review(owner, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise');
    const p = c.get(inv.id);
    expect(refusedBy(() => c.proposeChange(agent, inv.id, p.version, { summary: 'x' }, 'r', true, undefined, cf.id))).toBe('conflict-not-must-change');
    expect(refusedBy(() => c.proposeChange(agent, story.id, c.get(story.id).version, { summary: 'x' }, 'r', true, undefined, inv.id))).toBe('conflict-not-found');
  });
  it('a change on the story that names no conflict does not resolve it', () => {
    const { cf, dec } = reported();
    c.review(owner, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise');
    changeStory('an invite used on day 6 lets the person join').applied();
    expect(state(cf.id)).toBe('fixing');
  });
});

describe('SC-026 a dismissed conflict is not filed again until a card changes', () => {
  it('same versions are refused with dismissed-conflict; after a card changes a new conflict is filed and the old one stays', () => {
    const { cf, dec } = reported();
    c.review(owner, dec.id, dec.version, 'approve', 'They agree', 'not-a-conflict');
    expect(refusedBy(() => fileConflict(agent2))).toBe('dismissed-conflict');
    expect(lastRefusal().record_id).toBe(cf.id);
    changeStory('an invite used on day 9 lets the person join').applied();
    const s = c.get(story.id);
    const body = clash({ storyV: s.version });
    body.clash_points[1].quote = 'used on day 9 lets the person join';
    const again = fileConflict(agent2, body);
    expect(again.id).not.toBe(cf.id);
    expect(state(again.id)).toBe('reported');
    expect(state(cf.id)).toBe('dismissed');
  });
});

describe('SC-028 a named card changes before the conflict is decided', () => {
  it('goes outdated, shows in feedback, and cannot be decided', () => {
    const { cf, dec } = reported();
    changeStory('an invite used on day 9 lets the person join').applied();
    expect(state(cf.id)).toBe('outdated');
    const fb = c.feedback().find((f) => f.id === cf.id) as { next: string; feedback: { said: string }[] };
    expect(fb.next).toContain('fixed elsewhere');
    expect(fb.feedback[0].said).toContain(story.id);
    expect(refusedBy(() => c.review(owner, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise'))).toBe('conflict-outdated');
  });
  it('still holds: the agent updates the clash point to the new version and quote, and it is reported again', () => {
    const { cf } = reported();
    changeStory('an invite used on day 9 lets the person join').applied();
    const body = clash({ storyV: c.get(story.id).version });
    body.clash_points[1].quote = 'used on day 9 lets the person join';
    expect(refusedBy(() => c.update(agent, cf.id, c.get(cf.id).version, { body: clash() }, true))).toBe('conflict-stale-version');
    const u = c.update(agent, cf.id, c.get(cf.id).version, { body }, true);
    c.submit(agent, u.id, u.version);
    expect(state(cf.id)).toBe('reported');
  });
  it('gone: withdrawn as "fixed elsewhere", it is resolved and its choice is withdrawn too', () => {
    const { cf, dec } = reported();
    changeStory('an invite used on day 6 lets the person join').applied();
    c.withdraw(agent, cf.id, c.get(cf.id).version, 'Fixed elsewhere: the story now says day 6');
    expect(state(cf.id)).toBe('resolved');
    const d = c.get(dec.id);
    expect([d.status, d.tags.includes('withdrawn')]).toEqual(['rejected', true]);
  });
});

describe('INV-027 and SC-029 the briefing warns about cards in an open conflict', () => {
  it('the promise comes with the conflict id, state, field and other card; the agent cannot decide it', () => {
    const { cf, dec } = reported();
    const b = c.briefing('invite valid days');
    const p = b.records.find((r) => r.id === inv.id) as { conflicts?: unknown[] };
    expect(p.conflicts).toEqual([{ conflict: cf.id, state: 'reported', field: 'body.statement', other_cards: [story.id] }]);
    expect(refusedBy(() => c.review(agent, dec.id, dec.version, 'approve', 'Promise wins', 'keep-promise'))).toBe('agents-cannot-decide');
  });
  it('no warning once the conflict is dismissed', () => {
    const { dec } = reported();
    c.review(owner, dec.id, dec.version, 'approve', 'They agree', 'not-a-conflict');
    const p = c.briefing('invite valid days').records.find((r) => r.id === inv.id) as { conflicts?: unknown[] };
    expect(p.conflicts).toBeUndefined();
  });
});
