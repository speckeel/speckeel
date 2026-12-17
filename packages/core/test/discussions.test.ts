import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core, type DB } from '../src/index.ts';
import { events, records } from '../src/schema.ts';

// MOD-010: discussions on choice cards (INV-017..021, SM-008, SM-009, SC-019..023, SC-038).
const baz: Actor = { id: 'baz', role: 'owner', project: 'p' };
const sara: Actor = { id: 'sara', role: 'reviewer', project: 'p' };
const omar: Actor = { id: 'omar', role: 'reader', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };

const refusedBy = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e.rule; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
let db: DB;
let dec: { id: string; version: number };
const choice = (title: string) => {
  const d = c.create(agent, { kind: 'DEC', title, summary: 'Pick how agent tokens expire.', body: { question: 'Should agent tokens expire?', reversible: true, options: [
    { id: 'keep', label: 'Keep forever', pros: [], cons: [] }, { id: 'refresh', label: 'Refresh tokens', pros: [], cons: [] }, { id: 'idle', label: 'Expire when idle', pros: [], cons: [] }] } });
  return c.submit(agent, d.id, d.version);
};
beforeEach(() => {
  db = openDb();
  createProject(db, 'p');
  for (const a of [baz, sara, omar, agent]) createIdentity(db, 'p', a.id, a.role);
  c = createCore(db, 'p');
  dec = choice('Should agent tokens expire?');
});
const rec = (id: string) => db.select().from(records).all().find((r) => r.id === id)!;
const evs = (type: string) => db.select().from(events).all().filter((e) => e.type === type);
const approveEvent = () => evs('approve').at(-1)!.data as { decision: Record<string, unknown> };

describe('INV-017 and SC-021 who takes part', () => {
  it('readers and agents take part only where assigned; agents are never asked to approve', () => {
    expect(refusedBy(() => c.proposeOption(omar, dec.id, 'keep', 'Simplest'))).toBe('not-assigned');
    expect(refusedBy(() => c.reply(agent, dec.id, { option: 'keep' }, 'Hi'))).toBe('not-assigned');
    expect(c.discussion(dec.id).proposals).toHaveLength(0);
    expect(refusedBy(() => c.assign(omar, dec.id, 'omar', 'propose'))).toBe('reviewers-only');
    c.assign(baz, dec.id, 'omar', 'propose');
    c.assign(baz, dec.id, 'agent', 'propose');
    const p = c.proposeOption(omar, dec.id, 'keep', 'Simplest');
    c.reply(omar, dec.id, { proposal: p.id }, 'It also costs nothing');
    c.proposeOption(agent, dec.id, 'idle', 'Rare agents reconnect');
    const other = choice('Another choice');
    expect(refusedBy(() => c.proposeOption(omar, other.id, 'keep', 'x'))).toBe('not-assigned');
    expect(refusedBy(() => c.proposeOption(agent, other.id, 'keep', 'x'))).toBe('not-assigned');
    expect(refusedBy(() => c.assign(baz, other.id, 'agent', 'approve'))).toBe('agents-never-approve');
    expect(refusedBy(() => c.assign(baz, other.id, 'omar', 'approve'))).toBe('readers-propose-only');
    expect(refusedBy(() => c.review(agent, dec.id, c.get(dec.id).version, 'approve', 'x', 'idle'))).toBe('agents-cannot-approve');
    const d = c.discussion(other.id); // Omar reads every card
    expect(d.proposals).toHaveLength(0);
    const here = c.discussion(dec.id);
    expect(here.proposals.map((x) => [x.author, x.author_role])).toEqual([['omar', 'reader'], ['agent', 'agent']]);
    expect(here.threads[0].replies[0].text).toBe('It also costs nothing');
    expect(evs('assign').map((e) => [(e.data as any).assignee, (e.data as any).level])).toEqual([['omar', 'propose'], ['agent', 'propose']]);
  });
  it('accepting needs approve rights; an assignee at the propose level cannot accept', () => {
    c.assign(baz, dec.id, 'omar', 'propose');
    const p = c.proposeOption(omar, dec.id, 'keep', 'Simplest');
    expect(refusedBy(() => c.acceptProposal(omar, p.id, c.get(dec.id).version))).toBe('not-assigned');
    expect(refusedBy(() => c.acceptProposal(agent, p.id, c.get(dec.id).version))).toBe('agents-cannot-approve');
  });
  it('discussions are on choice cards only', () => {
    const t = c.create(agent, { kind: 'TERM', title: 'Run', summary: 'One execution.', body: { definition: 'x', avoid: [], examples: [] } });
    expect(refusedBy(() => c.proposeOption(sara, t.id, 'keep', 'x'))).toBe('discussion-dec-only');
  });
});

describe('INV-018 and SC-023 a proposal does not touch the choice card', () => {
  it('proposing and revising twice leave the card at its version, in review, with nothing chosen', () => {
    const before = rec(dec.id);
    const p = c.proposeOption(sara, dec.id, 'idle', 'Rare agents reconnect once');
    c.reviseProposal(sara, p.id, 'refresh', 'Claude supports refresh');
    const r3 = c.reviseProposal(sara, p.id, 'idle', 'Back to idle, cheaper');
    const after = rec(dec.id);
    expect([after.version, after.status, (after.body as any).chosen, after.updated_at]).toEqual([before.version, 'in-review', undefined, before.updated_at]);
    expect(r3.revision).toBe(3);
    expect(c.discussion(dec.id).proposals[0].revisions.map((v) => [v.revision, v.option])).toEqual([[1, 'idle'], [2, 'refresh'], [3, 'idle']]);
    expect(evs('update').filter((e) => e.record_id === dec.id)).toHaveLength(0);
  });
});

describe('INV-019 and SC-022 the discussion closes when the choice is approved', () => {
  it('reply, assign and propose are refused with discussion-closed; everything said stays readable', () => {
    const p = c.proposeOption(sara, dec.id, 'idle', 'Cheaper');
    c.reply(baz, dec.id, { proposal: p.id }, 'What if a laptop is stolen?');
    c.acceptProposal(baz, p.id, c.get(dec.id).version);
    expect(refusedBy(() => c.reply(sara, dec.id, { proposal: p.id }, 'late'))).toBe('discussion-closed');
    expect(refusedBy(() => c.assign(baz, dec.id, 'sara', 'propose'))).toBe('discussion-closed');
    expect(refusedBy(() => c.proposeOption(baz, dec.id, 'keep', 'x'))).toBe('discussion-closed');
    expect(refusedBy(() => c.reviseProposal(sara, p.id, 'keep', 'x'))).toBe('discussion-closed');
    const d = c.discussion(dec.id);
    expect([d.proposals.length, d.threads[0].replies.length]).toEqual([1, 1]);
  });
});

describe('INV-020 revisions and replies are never lost', () => {
  it('editing a reply keeps the old text with its time; withdrawing only folds the proposal', () => {
    const p = c.proposeOption(sara, dec.id, 'idle', 'Cheaper');
    const r = c.reply(baz, dec.id, { option: 'refresh' }, 'Claude does refresh');
    expect(refusedBy(() => c.editReply(sara, r.id, 'mine now'))).toBe('not-your-reply');
    const e = c.editReply(baz, r.id, 'Claude already handles refresh tokens');
    expect(e.history).toEqual([{ text: 'Claude does refresh', at: r.created_at }]);
    c.withdrawProposal(sara, p.id);
    const d = c.discussion(dec.id);
    expect([d.proposals[0].status, d.proposals[0].revisions.length]).toEqual(['withdrawn', 1]);
    expect(d.threads[0].replies[0].history).toHaveLength(1);
  });
  it('one open proposal each: a second one is refused, revise instead', () => {
    c.proposeOption(sara, dec.id, 'idle', 'Cheaper');
    expect(refusedBy(() => c.proposeOption(sara, dec.id, 'keep', 'x'))).toBe('one-proposal-each');
  });
});

describe('INV-021 and SC-020 the decision trail', () => {
  it('SC-020: a different option than proposed, with no comment: approved, the proposal set aside, no proposer and no reason', () => {
    const p = c.proposeOption(sara, dec.id, 'keep', 'Simplest');
    const ok = c.review(baz, dec.id, c.get(dec.id).version, 'approve', '', 'refresh');
    expect((ok.body as any).chosen).toBe('refresh');
    expect(c.discussion(dec.id).proposals.find((x) => x.id === p.id)!.status).toBe('set-aside');
    expect(approveEvent().decision).toMatchObject({ chosen: 'refresh', accepted_by: 'baz', proposed_by: null, proposal: null, reason: null });
  });
  it('INV-021: a reason given is saved in the trail', () => {
    const p = c.proposeOption(sara, dec.id, 'keep', 'Simplest');
    const ok = c.review(baz, dec.id, c.get(dec.id).version, 'approve', 'Claude supports refresh already', 'refresh');
    expect((ok.body as any).chosen).toBe('refresh');
    expect(c.discussion(dec.id).proposals.find((x) => x.id === p.id)!.status).toBe('set-aside');
    expect(approveEvent().decision).toMatchObject({ chosen: 'refresh', accepted_by: 'baz', proposed_by: null, proposal: null, reason: 'Claude supports refresh already' });
  });
  it('accepting a proposal checks its option', () => {
    const p = c.proposeOption(sara, dec.id, 'keep', 'Simplest');
    expect(refusedBy(() => c.review(baz, dec.id, c.get(dec.id).version, 'approve', '', 'idle', [], [], { proposal: p.id }))).toBe('proposal-option-mismatch');
  });
});

describe('SM-008 and SM-009 life cycles of a proposal and an assignment', () => {
  it('assignment open to proposed on a proposal, then closed when the choice is approved; reassigning a proposed one keeps the proposal', () => {
    const asg = c.assign(baz, dec.id, 'omar', 'propose', 'Look at cost first');
    const p = c.proposeOption(omar, dec.id, 'keep', 'Simplest');
    expect(c.discussion(dec.id).assignments[0].status).toBe('proposed');
    expect(refusedBy(() => c.cancelAssignment(baz, asg.id))).toBe('assignment-not-open');
    const re = c.assign(baz, dec.id, 'sara', 'approve', '', asg.id);
    const d = c.discussion(dec.id);
    expect(d.assignments.map((x) => [x.assignee, x.status])).toEqual([['omar', 'cancelled'], ['sara', 'open']]);
    expect(d.proposals[0].status).toBe('open');
    c.acceptProposal(sara, p.id, c.get(dec.id).version);
    expect(c.discussion(dec.id).assignments.find((x) => x.id === re.id)!.status).toBe('closed');
    expect(c.discussion(dec.id).proposals[0].status).toBe('accepted');
  });
  it('an open assignment can be cancelled by who assigned it or an owner', () => {
    const asg = c.assign(sara, dec.id, 'omar', 'propose');
    expect(refusedBy(() => c.cancelAssignment(omar, asg.id))).toBe('reviewers-only');
    expect(c.cancelAssignment(baz, asg.id).status).toBe('cancelled');
    expect(refusedBy(() => c.proposeOption(omar, dec.id, 'keep', 'x'))).toBe('not-assigned');
  });
  it('a withdrawn proposal cannot be accepted', () => {
    const p = c.proposeOption(sara, dec.id, 'keep', 'Simplest');
    c.withdrawProposal(sara, p.id);
    expect(refusedBy(() => c.acceptProposal(baz, p.id, c.get(dec.id).version))).toBe('proposal-not-open');
  });
});

describe('DEC-005 and DEC-025 accepting your own proposal', () => {
  it('a reviewer needs someone else to accept their own proposal, unless asked to propose and approve on that card', () => {
    const p = c.proposeOption(sara, dec.id, 'idle', 'Cheaper');
    expect(refusedBy(() => c.acceptProposal(sara, p.id, c.get(dec.id).version))).toBe('own-proposal');
    c.assign(baz, dec.id, 'sara', 'approve');
    expect((c.acceptProposal(sara, p.id, c.get(dec.id).version).body as any).chosen).toBe('idle');
  });
});

describe('SC-019 owner asks a reviewer to decide, then accepts the revised proposal', () => {
  it('Waiting on you, the revision, the trail and the closed assignment', () => {
    c.assign(baz, dec.id, 'sara', 'propose', 'Look at cost first');
    expect(c.waiting(sara).map((w) => [w.type, w.level, w.note])).toEqual([['assigned', 'propose', 'Look at cost first']]);
    const p = c.proposeOption(sara, dec.id, 'keep', 'Cheapest to run');
    expect(c.waiting(sara)).toHaveLength(0);
    expect(c.waiting(baz).map((w) => [w.type, w.by])).toEqual([['proposal', 'sara']]);
    c.reply(baz, dec.id, { proposal: p.id }, 'What if a laptop is stolen?');
    c.reviseProposal(sara, p.id, 'idle', 'Idle tokens die in 90 days');
    expect(c.waiting(baz).map((w) => [w.type, w.revision])).toEqual([['proposal-revise', 2]]);
    c.seenDiscussion(baz, dec.id);
    expect(c.waiting(baz)).toHaveLength(0);
    const ok = c.acceptProposal(baz, p.id, c.get(dec.id).version);
    expect([ok.status, (ok.body as any).chosen]).toEqual(['approved', 'idle']);
    expect(approveEvent().decision).toMatchObject({ proposal: p.id, proposal_revision: 2, proposed_by: 'sara', accepted_by: 'baz', reason: 'Idle tokens die in 90 days', discussion: `#/r/${dec.id}/discussion` });
    const d = c.discussion(dec.id);
    expect(d.proposals[0].revisions[0].option).toBe('keep');
    expect(d.threads[0].replies[0].proposal_revision).toBe(1);
    expect(d.assignments[0].status).toBe('closed');
  });
});

describe('Waiting on you when events share a millisecond', () => {
  it('a revision made in the same millisecond as my reply still shows', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T07:00:00.000Z'));
    try {
      c.assign(baz, dec.id, 'sara', 'propose');
      const p = c.proposeOption(sara, dec.id, 'keep', 'Cheapest to run');
      c.reply(baz, dec.id, { proposal: p.id }, 'What if a laptop is stolen?');
      c.reviseProposal(sara, p.id, 'idle', 'Idle tokens die in 90 days');
      expect(c.waiting(baz).map((w) => w.type)).toEqual(['proposal-revise']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SC-038 owner hands a choice to a reviewer to decide for him', () => {
  it('Sara accepts Omar\'s proposal under Baz\'s assignment; her own is set aside and Baz sees the decision', () => {
    const s = c.assign(baz, dec.id, 'sara', 'approve');
    c.assign(baz, dec.id, 'omar', 'propose');
    expect(c.waiting(sara)[0].level).toBe('approve');
    expect(c.waiting(omar)[0].level).toBe('propose');
    const po = c.proposeOption(omar, dec.id, 'refresh', 'Claude supports refresh');
    const ps = c.proposeOption(sara, dec.id, 'idle', 'Cheaper');
    c.reply(sara, dec.id, { proposal: po.id }, 'Fair point');
    c.acceptProposal(sara, po.id, c.get(dec.id).version);
    expect((c.get(dec.id).body as any).chosen).toBe('refresh');
    expect(approveEvent().decision).toMatchObject({ proposed_by: 'omar', accepted_by: 'sara', assignment: s.id });
    const d = c.discussion(dec.id);
    expect(d.proposals.find((x) => x.id === ps.id)!.status).toBe('set-aside');
    expect(d.assignments.every((x) => x.status === 'closed')).toBe(true);
    expect(c.waiting(baz).some((w) => w.type === 'decided' && w.by === 'sara' && w.option === 'refresh')).toBe(true);
  });
});
