import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core } from '../src/index.ts';
import { buildMarks, events } from '../src/schema.ts';

const owner: Actor = { id: 'owner', role: 'owner', project: 'p' };
const rev: Actor = { id: 'rev', role: 'reviewer', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };
const reader: Actor = { id: 'reader', role: 'reader', project: 'p' };

const refusedBy = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e.rule; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
beforeEach(() => {
  const db = openDb();
  createProject(db, 'p');
  for (const a of [owner, rev, agent, reader]) createIdentity(db, 'p', a.id, a.role);
  c = createCore(db, 'p');
});

const make = (kind: 'INV' | 'TERM' | 'SC' | 'MOD', body: Record<string, unknown>, approve = true) => {
  const d = c.create(agent, { kind, title: `${kind} card`, summary: 'A plain sentence.', body });
  if (!approve) return d;
  const s = c.submit(agent, d.id, d.version);
  return c.review(owner, s.id, s.version, 'approve');
};
const inv = (approve = true) => make('INV', { statement: 'Runs never overlap.', breaks: 'Two runs write at once.' }, approve);
const sc = () => make('SC', { level: 'engine', given: ['a run'], when: ['another starts'], then: ['it waits'], effects: [] });
const pr = 'https://github.com/speckeel/speckeel/pull/20';

describe('build status (INV-040..042, SC-046..048)', () => {
  it('guards: proof, valid proof, approved behaviour cards only, no readers (SC-048)', () => {
    const p = inv();
    const d = inv(false);
    const w = make('TERM', { definition: 'A word.', avoid: [], examples: [] });
    expect(refusedBy(() => c.buildMark(agent, p.id, 'built'))).toBe('proof-required');
    expect(refusedBy(() => c.buildMark(agent, p.id, 'built', { pr: 'http://example.com/1' }))).toBe('invalid-proof');
    expect(refusedBy(() => c.buildMark(agent, p.id, 'built', { commit: 'nothex!' }))).toBe('invalid-proof');
    expect(refusedBy(() => c.buildMark(agent, d.id, 'in-progress'))).toBe('not-approved');
    expect(refusedBy(() => c.buildMark(reader, p.id, 'in-progress'))).toBe('readers-read-only');
    expect(refusedBy(() => c.buildMark(agent, w.id, 'built', { commit: 'abc1234' }))).toBe('not-approved');
    expect(refusedBy(() => c.buildMark(agent, p.id, 'not-started'))).toBe('humans-only');
    expect(c.db.select().from(buildMarks).all()).toEqual([]);
    expect(c.get(p.id).build).toEqual({ state: 'not-started' });
  });

  it('marks never change the card; find filters by build and part; merged PR confirms (SC-046, INV-040)', () => {
    const p = inv();
    const other = inv();
    const mod = make('MOD', { boundary: 'Records core', owns: [p.id], interfaces: [] }, false);
    const before = c.get(p.id);
    expect(c.find({ status: 'approved', build: 'not-started' }).map((r) => r.id)).toEqual([p.id, other.id]);
    c.buildMark(agent, p.id, 'in-progress');
    expect(c.find({ status: 'approved', build: 'not-started' }).map((r) => r.id)).toEqual([other.id]);
    const b = c.buildMark(agent, p.id, 'built', { pr }, 'PR #20');
    expect(b).toMatchObject({ state: 'built', card_version: before.version, confirmed: false });
    const after = c.get(p.id);
    expect([after.status, after.version, after.updated_at]).toEqual([before.status, before.version, before.updated_at]);
    c.external('github', 'git-pr', 'PR #20 merged', { number: 20, action: 'merged', url: pr });
    expect(c.get(p.id).build).toMatchObject({ state: 'built', confirmed: true });
    expect(c.find({ part: mod.id, build: 'built' }).map((r) => r.id)).toEqual([p.id]);
    expect(c.find({ part: mod.id }).map((r) => r.id)).toEqual([p.id]);
    expect(c.db.select().from(events).all().filter((e) => e.type === 'build').length).toBe(2);
    expect(c.briefing('Runs never overlap').records.find((r: any) => r.id === p.id)).toMatchObject({ build: 'built' });
    c.buildMark(rev, p.id, 'not-started', {}, 'Wrong card');
    expect(c.get(p.id).build!.state).toBe('not-started');
  });

  it('a passing linked run is proof; a failing or unlinked one is not', () => {
    const p = inv();
    const s = sc();
    const fail = c.recordRun(agent, { scenario: s.id, target: 'new', commit: 'abc1234', result: 'fail' });
    const pass = c.recordRun(agent, { scenario: s.id, target: 'new', commit: 'abc1234', result: 'pass' });
    expect(refusedBy(() => c.buildMark(agent, p.id, 'built', { run: pass.id }))).toBe('invalid-proof');
    c.link(agent, s.id, 'verifies', p.id);
    expect(refusedBy(() => c.buildMark(agent, p.id, 'built', { run: fail.id }))).toBe('invalid-proof');
    expect(c.buildMark(agent, p.id, 'built', { run: pass.id })).toMatchObject({ state: 'built', confirmed: true });
    expect(c.buildMark(agent, s.id, 'built', { run: pass.id })).toMatchObject({ state: 'built' });
  });

  it('an approved change to the details makes it need an update; a wording-only change does not (SC-047)', () => {
    const p = inv();
    c.buildMark(agent, p.id, 'built', { commit: 'abc1234' });
    const words = c.proposeChange(agent, p.id, p.version, { summary: 'Two runs never overlap.' }, 'Clearer');
    c.review(owner, words.id, words.version, 'approve');
    expect(c.get(p.id).build!.state).toBe('built');
    const cur = c.get(p.id);
    const details = c.proposeChange(agent, p.id, cur.version, { body: { statement: 'Runs of one workflow never overlap.', breaks: 'Two runs write at once.' } }, 'Narrow', true);
    c.review(owner, details.id, details.version, 'approve');
    const now = c.get(p.id);
    expect(now.status).toBe('approved');
    expect(now.build).toMatchObject({ state: 'needs-update', card_version: p.version });
    expect(c.find({ build: 'needs-update' }).map((r) => r.id)).toEqual([p.id]);
  });
});
