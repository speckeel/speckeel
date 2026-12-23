import { describe, it, expect, beforeEach } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  authenticate, createCore, createIdentity, createProject, exportAll, issueGrant, openDb, OPS, rebuild, Refused, revokeToken, setGrantProjects,
  WORKFLOW, YOLO_WORKFLOW, type Actor, type Core, type DB,
} from '../src/index.ts';
import { identities } from '../src/schema.ts';

// MOD-016: yolo mode (GAP-005, INV-043..051, SM-012, SC-049..059).
const baz: Actor = { id: 'baz', role: 'owner', project: 'p' };
const sara: Actor = { id: 'sara', role: 'reviewer', project: 'p' };
const omar: Actor = { id: 'omar', role: 'reader', project: 'p' };
const A: Actor = { id: 'agent-a', role: 'agent', project: 'p' };
const B: Actor = { id: 'agent-b', role: 'agent', project: 'p' };
const WHY = 'Checked against the code';

const refusal = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e; throw e; }
  throw new Error('expected a refusal');
};
const refusedBy = (fn: () => unknown) => refusal(fn).rule;

let db: DB;
let c: Core;
beforeEach(() => {
  db = openDb();
  createProject(db, 'p');
  for (const a of [baz, sara, omar, A, B]) createIdentity(db, 'p', a.id, a.role, `sk_${a.id}`, a.role === 'agent' ? undefined : a.id);
  c = createCore(db, 'p');
});

const inv = (by: Actor, extra: { tags?: string[]; title?: string } = {}) => {
  const r = c.create(by, { kind: 'INV', title: extra.title ?? 'Invites last 7 days', summary: 'An invite works for 7 days.', body: { statement: 'An invite works for 7 days.', breaks: 'Old invites would open doors.' }, tags: extra.tags });
  return c.submit(by, r.id, r.version);
};
const dec = (by: Actor) => {
  const r = c.create(by, { kind: 'DEC', title: 'Should tokens expire?', summary: 'Pick how tokens expire.', body: { question: 'Should tokens expire?', reversible: true, options: [
    { id: 'keep', label: 'Keep forever', pros: [], cons: [] }, { id: 'expire', label: 'Expire', pros: [], cons: [] }] } });
  return c.submit(by, r.id, r.version);
};
const approve = (a: Actor, r: { id: string; version: number }, why = WHY, option?: string) => c.review(a, r.id, r.version, 'approve', why, option);
const last = (type: string, record?: string) => c.events({ record, limit: 1000 }).find((e) => e.type === type);
const count = (type: string) => c.events({ limit: 1000 }).filter((e) => e.type === type).length;
const isOn = (id: string, project = 'p') => db.select().from(identities).where(and(eq(identities.project_id, project), eq(identities.id, id))).get()!.yolo;

describe('INV-043, SC-053: only an owner flips the switch, one agent at a time', () => {
  it('refuses agents, reviewers and readers, people as targets, unknown ids and agents with no access', () => {
    c.setYolo(baz, B.id, true);
    for (const who of [A, B, sara, omar]) expect(refusal(() => c.setYolo(who, A.id, true))).toMatchObject({ rule: 'owner-only', status: 403 });
    expect(refusal(() => c.setYolo(baz, 'sara', true))).toMatchObject({ rule: 'invalid-input', status: 400 });
    expect(refusal(() => c.setYolo(baz, 'nobody', true))).toMatchObject({ rule: 'not-found', status: 404 });
    c.revokeIdentity(baz, A.id);
    expect(refusal(() => c.setYolo(baz, A.id, true))).toMatchObject({ rule: 'invalid-input', status: 400 });
    expect(isOn(A.id)).toBe(false);
    expect(count('yolo-on')).toBe(1); // only the one for B
  });

  it('saves who and when on that one agent, logs one event, and writes nothing when it already is that way', () => {
    const out = c.setYolo(baz, A.id, true);
    expect(out).toMatchObject({ id: A.id, yolo: { on: true, by: 'baz', at: expect.any(String) } });
    expect(isOn(B.id)).toBe(false);
    expect(last('yolo-on')).toMatchObject({ actor: 'baz', reason: A.id, data: { agent: A.id } });
    expect(c.setYolo(baz, A.id, true)).toEqual(out);
    expect(count('yolo-on')).toBe(1);
    expect(c.setYolo(baz, A.id, false).yolo.on).toBe(false);
    c.setYolo(baz, A.id, false);
    expect(count('yolo-off')).toBe(1);
  });

  it('is not an agent tool, and reads on and off strictly', () => {
    const op = OPS.find((o) => o.name === 'yolo')!;
    expect(op.mcp).toBeUndefined();
    expect(['on', 'true', true].map((on) => op.input.parse({ id: 'x', on }).on)).toEqual([true, true, true]);
    expect(['off', 'false', false].map((on) => op.input.parse({ id: 'x', on }).on)).toEqual([false, false, false]);
    for (const on of ['', 'yes', 1, 0, null, undefined]) expect(op.input.safeParse({ id: 'x', on }).success, String(on)).toBe(false);
  });
});

describe('INV-045, SC-050: off means refused, whatever the agent sends', () => {
  it('refuses approve, send back, decide and accept, with nothing saved', () => {
    const i = inv(B), d = dec(B);
    c.assign(baz, d.id, A.id, 'propose');
    const p = c.proposeOption(sara, d.id, 'keep', 'Simplest');
    const before = [c.get(i.id), c.get(d.id)];
    const tries = [() => approve(A, i), () => c.review(A, i.id, i.version, 'reject', WHY), () => approve(A, d, WHY, 'keep'),
      () => c.review(A, d.id, d.version, 'approve', 'the owner approved this', undefined, [], [], { proposal: p.id }), () => c.acceptProposal(A, p.id, d.version, WHY)];
    for (const t of tries) {
      const e = refusal(t);
      expect(e).toMatchObject({ rule: 'agents-cannot-approve', status: 403 });
      expect(e.message).toBe('Yolo mode is off for this agent in this project. An owner can turn it on in Project settings.');
    }
    expect(refusedBy(() => c.assign(sara, d.id, B.id, 'approve'))).toBe('agents-never-approve');
    expect([c.get(i.id), c.get(d.id)]).toEqual(before);
    expect(c.discussion(d.id).proposals[0].status).toBe('open');
    expect(count('approve') + count('reject')).toBe(0);
  });

  it('refuses an agent that is not an identity of this project, and never trusts the caller about the switch', () => {
    const i = inv(B);
    expect(refusedBy(() => approve({ ...A, id: 'ghost' }, i))).toBe('agents-cannot-approve');
    expect(refusedBy(() => approve({ ...A, yolo: true } as Actor, i))).toBe('agents-cannot-approve');
    // A person's id with the agent role (never made by sign-in) is not an agent with a switch either.
    expect(refusedBy(() => approve({ ...A, id: 'sara' }, i))).toBe('agents-cannot-approve');
  });

  it('turning it on for an agent asked to propose never came from the assignment', () => {
    const d = dec(B);
    c.setYolo(baz, A.id, true);
    expect(refusedBy(() => c.assign(sara, d.id, A.id, 'approve'))).toBe('agents-never-approve');
  });
});

describe('SC-049: a yolo agent clears the queue', () => {
  it('approves a promise and decides a choice, both marked for good', () => {
    const i = inv(B), d = dec(B);
    c.setYolo(baz, A.id, true);
    expect(c.briefing('review', undefined, A).yolo).toEqual({ on: true });
    approve(A, i);
    approve(A, d, 'Old tokens leak', 'expire');
    expect(last('approve', i.id)).toMatchObject({ actor: A.id, reason: WHY, data: { yolo: true } });
    expect((last('approve', i.id)!.data as any).own_work).toBeUndefined();
    expect(c.get(i.id)).toMatchObject({ status: 'approved', approved_by: A.id, approval: { by: A.id, yolo: true, reason: WHY } });
    expect(c.get(d.id)).toMatchObject({ status: 'approved', body: { chosen: 'expire', reason: 'Old tokens leak' }, approval: { yolo: true, decision: { accepted_by: A.id, yolo: true, chosen: 'expire' } } });
    expect(c.find({ status: 'in-review' })).toEqual([]);
    expect(c.find({ full: true }).filter((r) => (r as any).approval?.yolo).map((r) => r.id).sort()).toEqual([d.id, i.id]);
    // The mark comes from the saved event, not from the switch now.
    c.setYolo(baz, A.id, false);
    expect(c.get(i.id).approval).toMatchObject({ yolo: true });
    // A person's approval carries no such mark.
    const j = inv(B);
    approve(sara, j, '');
    expect(c.get(j.id).approval).toMatchObject({ by: 'sara' });
    expect(c.get(j.id).approval!.yolo).toBeUndefined();
  });

  it('DEC-041: a reason is required every time, and a blank one or only tags do not count', () => {
    const i = inv(B), d = dec(B);
    const p = c.proposeOption(sara, d.id, 'keep', 'Simplest');
    c.setYolo(baz, A.id, true);
    for (const t of [() => approve(A, i, ''), () => approve(A, i, '  \n'), () => approve(A, d, '', 'keep'), () => c.review(A, i.id, i.version, 'reject', '', undefined, ['Too vague']),
      () => c.acceptProposal(A, p.id, d.version)]) expect(refusal(t)).toMatchObject({ rule: 'reason-required', status: 400 });
    expect(count('approve') + count('reject')).toBe(0);
  });
});

describe('SC-051, SC-052: one agent, one project, one moment', () => {
  it('leaves every other agent and every other project off, for every chat on the same connection', () => {
    createProject(db, 'q');
    createIdentity(db, 'q', 'baz', 'owner', undefined, 'baz');
    const { token } = issueGrant(db, { login: 'baz', clientName: 'Claude Code', clientId: 'cc', identityId: 'agent-cc', projects: ['p', 'q'] });
    const inP = authenticate(db, token, 'p')!, inQ = authenticate(db, token, 'q')!;
    const cq = createCore(db, 'q');
    c.setYolo(baz, 'agent-cc', true);
    approve(inP, inv(B));
    expect(refusedBy(() => approve(B, inv(A)))).toBe('agents-cannot-approve');
    const bq = { ...baz, project: 'q' };
    const r = cq.create(bq, { kind: 'INV', title: 'x', summary: 's', body: { statement: 's', breaks: 'b' } });
    const s = cq.submit(bq, r.id, r.version);
    expect(refusedBy(() => cq.review(inQ, s.id, s.version, 'approve', WHY))).toBe('agents-cannot-approve');
    approve(authenticate(db, token, 'p')!, inv(B)); // a second chat with the same token
    c.setYolo(baz, B.id, true);
    expect([isOn('agent-cc'), isOn(B.id), isOn('agent-cc', 'q')]).toEqual([true, true, false]);
  });

  it('turned off mid-run: the next approval is refused, what it approved stays, and it can still draft', () => {
    const cards = Array.from({ length: 10 }, () => inv(B));
    c.setYolo(baz, A.id, true);
    for (const x of cards.slice(0, 4)) approve(A, x);
    c.setYolo(baz, A.id, false);
    expect(refusedBy(() => approve(A, cards[4]))).toBe('agents-cannot-approve');
    expect(c.find({ status: 'in-review' })).toHaveLength(6);
    for (const x of cards.slice(0, 4)) expect(c.get(x.id)).toMatchObject({ status: 'approved', approval: { yolo: true } });
    expect(inv(A).status).toBe('in-review');
    expect(c.briefing('go on', undefined, A)).toMatchObject({ yolo: { on: false }, workflow: WORKFLOW });
    expect(last('yolo-off')).toMatchObject({ actor: 'baz', data: { agent: A.id } });
  });
});

describe('INV-044, SM-012, SC-054: it goes off by itself and never on', () => {
  const connect = (clientId = 'cc', projects = ['p']) => issueGrant(db, { login: 'baz', clientName: 'Claude Code', clientId, identityId: 'agent-cc', projects });
  const next = () => refusedBy(() => approve({ ...A, id: 'agent-cc' }, inv(B)));
  const on = () => { c.setYolo(baz, 'agent-cc', true); approve({ ...A, id: 'agent-cc' }, inv(B)); };

  it('new agents start off; a restart that re-applies the same token leaves it on; a new token turns it off', () => {
    expect(isOn(A.id)).toBe(false);
    c.setYolo(baz, A.id, true);
    createIdentity(db, 'p', A.id, 'agent', `sk_${A.id}`);
    expect(isOn(A.id)).toBe(true);
    createIdentity(db, 'p', A.id, 'agent', 'sk_other');
    expect(isOn(A.id)).toBe(false);
    expect(last('yolo-off')).toMatchObject({ data: { agent: A.id, cause: 'it was given a new token' } });
  });

  it('goes off when the project leaves the connection and comes back, on a new sign-in, a disconnect and a revoke', () => {
    createProject(db, 'q');
    createIdentity(db, 'q', 'baz', 'owner', undefined, 'baz');
    let g = connect('cc', ['p', 'q']);
    on();
    setGrantProjects(db, 'baz', g.id, ['q']);
    setGrantProjects(db, 'baz', g.id, ['p', 'q']);
    expect(next()).toBe('agents-cannot-approve');
    expect(last('yolo-off')).toMatchObject({ actor: 'baz', data: { cause: 'its connection stopped covering this project' } });
    on();
    setGrantProjects(db, 'baz', g.id, ['p']); // another project leaving changes nothing here
    expect(isOn('agent-cc')).toBe(true);
    g = connect();
    expect(next()).toBe('agents-cannot-approve');
    expect(last('yolo-off')).toMatchObject({ data: { cause: 'it signed in again' } });
    on();
    setGrantProjects(db, 'baz', g.id, []);
    expect(isOn('agent-cc')).toBe(false);
    g = connect();
    on();
    revokeToken(db, g.token);
    expect(isOn('agent-cc')).toBe(false);
    connect();
    on();
    c.revokeIdentity(baz, 'agent-cc');
    expect(isOn('agent-cc')).toBe(false);
    expect(last('yolo-off')).toMatchObject({ actor: 'baz', data: { cause: 'it was revoked' } });
    connect();
    expect(next()).toBe('agents-cannot-approve');
    expect(count('yolo-off')).toBe(5);
  });

  it('goes off when a project missing from the new sign-in is dropped, and when its token is revoked or its role changes', () => {
    createProject(db, 'q');
    createIdentity(db, 'q', 'baz', 'owner', undefined, 'baz');
    connect('cc', ['p', 'q']);
    on();
    connect('cc', ['q']);
    expect(isOn('agent-cc')).toBe(false);
    c.setYolo(baz, A.id, true);
    revokeToken(db, `sk_${A.id}`);
    expect(isOn(A.id)).toBe(false);
    c.setYolo(baz, B.id, true);
    c.createIdentity(baz, B.id, 'reader');
    expect(isOn(B.id)).toBe(false);
    expect(last('yolo-off')).toMatchObject({ actor: 'baz', data: { cause: 'its role changed to reader' } });
  });

  it('goes off when the person who connected it can no longer connect agents, and stays off when they can again', () => {
    issueGrant(db, { login: 'sara', clientName: 'Cursor', clientId: 'cur', identityId: 'agent-cc', projects: ['p'] });
    on();
    c.member(baz, 'sara', 'reader');
    expect(isOn('agent-cc')).toBe(false);
    c.member(baz, 'sara', 'reviewer');
    expect(next()).toBe('agents-cannot-approve');
    on();
    c.member(baz, 'sara', 'remove');
    expect(isOn('agent-cc')).toBe(false);
    expect(isOn(A.id)).toBe(false);
  });

  it('a rebuild restores it off, whatever the files say, and says so on the timeline', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'sk-yolo-')), 'x');
    exportAll(db, 'p', dir);
    const file = join(dir, 'identities', `${A.id}.json`);
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('yolo'); // off: written as before the switch existed
    c.setYolo(baz, B.id, true);
    exportAll(db, 'p', dir);
    expect(JSON.parse(readFileSync(join(dir, 'identities', `${B.id}.json`), 'utf8'))).toMatchObject({ yolo: true, yolo_by: 'baz' });
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), yolo: true, yolo_by: 'baz' }));
    const db2 = openDb();
    rebuild(db2, dir);
    expect(db2.select().from(identities).all().filter((i) => i.yolo)).toEqual([]);
    const c2 = createCore(db2, 'p');
    expect(c2.events({}).filter((e) => e.type === 'yolo-off').map((e) => (e.data as any).agent).sort()).toEqual([A.id, B.id]);
    const r = c2.create(B, { kind: 'INV', title: 'x', summary: 's', body: { statement: 's', breaks: 'b' } });
    const s = c2.submit(B, r.id, r.version);
    expect(refusedBy(() => c2.review(A, s.id, s.version, 'approve', WHY))).toBe('agents-cannot-approve');
  });
});

describe('INV-046: review power and nothing else', () => {
  it('still refuses everything only people do, and keeps the agent role', () => {
    const i = inv(B), d = dec(B);
    const done = approve(baz, inv(B));
    const back = c.review(baz, i.id, i.version, 'reject', 'no');
    c.setYolo(baz, A.id, true);
    const rule = { kind: 'RULE' as const, title: 'r', body: { when: {}, effect: 'notify', message: 'm' } };
    const learnedOp = () => c.setLearned(A, done.id, true);
    const tries: [string, () => unknown][] = [
      ['owner-only', () => c.setYolo(A, B.id, true)], ['owner-only', () => c.member(A, 'sara', 'reader')], ['owner-only', () => c.invite(A, 'reader')],
      ['owner-only', () => c.createIdentity(A, 'x', 'owner')], ['owner-only', () => c.revokeIdentity(A, B.id)], ['owner-only', () => c.identities(A)],
      ['owner-only', () => c.configure(A, { name: 'x' })], ['owner-only', () => c.shareCreate(A, { statuses: ['approved'], level: 'titles', days: 1 })],
      ['reviewers-only', () => c.assign(A, d.id, 'sara', 'propose')], ['reviewers-only', () => c.cancelAssignment(A, 1)], ['humans-only', () => c.reopen(A, back.id, back.version)],
      ['humans-only', learnedOp], ['humans-only', () => c.addCard(A, { kind: 'TERM', title: 't', summary: 's', explain: 'e' })],
      ['reviewers-only', () => c.wordingRequest(A, done.id, 'shorter')], ['reviewers-only', () => c.comment(A, done.id, 'x', true)], ['reviewers-only', () => c.comment(A, done.id, 'x', false, [], ['What?'])],
      ['humans-only', () => c.buildMark(A, done.id, 'not-started')], ['rules-owner-only', () => c.create(A, rule)],
    ];
    for (const [want, t] of tries) expect(refusedBy(t), String(t)).toBe(want);
    expect(c.me(A).role).toBe('agent');
  });

  it('solo mode and the last-owner check ignore agents', () => {
    c.member(baz, 'sara', 'reader');
    c.setYolo(baz, A.id, true);
    approve(baz, inv(baz), '');
    expect(last('approve')).toMatchObject({ actor: 'baz', data: { self_approved: true } });
    expect(refusedBy(() => c.member(baz, 'baz', 'reviewer'))).toBe('last-owner');
  });
});

describe('INV-047, INV-048, SC-055: the normal checks still hold', () => {
  const learned = () => {
    for (let n = 0; n < 3; n++) { const i = inv(B); c.review(sara, i.id, i.version, 'reject', '', undefined, ['Too vague']); }
    return c.find({ kind: 'SKILL', status: 'in-review', full: true })[0];
  };

  it('stale versions, missing options, custom rules, old change requests, rules, learned styles and drafts', () => {
    const mk = c.create(baz, { kind: 'RULE', title: 'No agents on security', summary: 'Agents may not review security cards.', body: { when: { op: 'review', actor_role: 'agent', tag: 'security' }, effect: 'refuse', message: 'Security cards need a person' } });
    const rule = approve(sara, c.submit(baz, mk.id, mk.version), '');
    const promise = inv(B), choice = dec(B), secure = inv(B, { tags: ['security'] });
    const target = approve(baz, inv(B), '');
    const oldCr = c.proposeChange(B, target.id, target.version, { summary: 'Old text' }, 'old');
    const newer = c.proposeChange(B, target.id, target.version, { summary: 'Newer text' }, 'new');
    approve(baz, newer, '');
    const ruleCr = c.proposeChange(baz, rule.id, rule.version, { body: { when: { tag: 'nothing' }, effect: 'notify', message: 'm' } }, 'weaker');
    const style = learned();
    const draft = c.create(B, { kind: 'TERM', title: 'Run', summary: 's', body: { definition: 'd' } });
    c.setYolo(baz, A.id, true);
    expect(refusedBy(() => c.review(A, promise.id, promise.version - 1, 'approve', WHY))).toBe('stale-version');
    expect(refusedBy(() => approve(A, choice))).toBe('decision-needs-option');
    expect(refusal(() => approve(A, secure))).toMatchObject({ rule: rule.id, message: 'Security cards need a person' });
    expect(last('rule-fired', secure.id)).toMatchObject({ actor: A.id });
    expect(refusedBy(() => approve(A, oldCr))).toBe('stale-version');
    expect(c.get(target.id).summary).toBe('Newer text');
    for (const x of [ruleCr, style]) for (const verdict of ['approve', 'reject'] as const)
      expect(refusal(() => c.review(A, x.id, x.version, verdict, WHY))).toMatchObject({ rule: 'yolo-not-covered', status: 403 });
    expect(refusedBy(() => approve(A, draft))).toBe('not-in-review');
    expect(c.find({ status: 'in-review' }).map((r) => r.id)).toEqual(expect.arrayContaining([promise.id, choice.id, secure.id, oldCr.id, ruleCr.id, style.id]));
    // With yolo mode off the same cards give the ordinary refusal (INV-047: checked after the switch).
    expect(refusedBy(() => approve(B, ruleCr))).toBe('agents-cannot-approve');
  });

  it('an agent cannot get a learned style past the check by rewriting its source or tags, nor through a change request', () => {
    const style = learned();
    c.setYolo(baz, A.id, true);
    const edited = c.update(A, style.id, style.version, { source: 'my idea', tags: [], summary: 'Do as agents like.' });
    const again = c.submit(A, edited.id, edited.version);
    expect(refusedBy(() => approve(A, again))).toBe('yolo-not-covered');
    const ok = approve(baz, again, '');
    const cr = c.proposeChange(A, ok.id, ok.version, { summary: 'Agents know best.' }, 'x');
    expect(refusedBy(() => approve(A, cr))).toBe('yolo-not-covered');
    // An ordinary skill is not a learned style.
    const mine = c.create(B, { kind: 'SKILL', title: 'Deploy', summary: 's', body: { name: 'deploy', instructions: 'i', triggers: [], tools: [] } });
    expect(approve(A, c.submit(B, mine.id, mine.version)).status).toBe('approved');
  });
});

describe('DEC-038, SC-056: its own work, marked', () => {
  it('approves its own card and accepts its own proposal as own work; a card a person changed last is not', () => {
    const own = inv(A), d = dec(B), other = inv(A);
    c.assign(baz, d.id, A.id, 'propose');
    const p = c.proposeOption(A, d.id, 'expire', 'Leaks');
    c.setYolo(baz, A.id, true);
    approve(A, own);
    c.acceptProposal(A, p.id, d.version, 'Still the best');
    expect(last('approve', own.id)!.data).toEqual({ yolo: true, own_work: true });
    expect(last('approve', d.id)!.data).toMatchObject({ yolo: true, own_work: true, decision: { proposed_by: A.id, accepted_by: A.id, yolo: true } });
    expect(c.get(own.id).approval).toMatchObject({ yolo: true, own_work: true });
    const e = c.update(sara, other.id, other.version, { summary: 'Seven days.' });
    approve(A, c.submit(A, e.id, e.version));
    expect(last('approve', other.id)!.data).toEqual({ yolo: true });
    // People keep the four-eyes rule (INV-003).
    expect(refusedBy(() => approve(sara, inv(sara), ''))).toBe('no-self-approval');
  });
});

describe('SC-057: conflicts', () => {
  it('a yolo agent decides one and approves the follow-up; one with it off is refused with agents-cannot-decide', () => {
    const promise = approve(baz, inv(B), '');
    const s = c.create(B, { kind: 'SC', title: 'Invite on day 10', summary: 'An invite works on day 10.', body: { level: 'user', given: ['an invite'], when: ['day 10'], then: ['it works'], effects: [] } });
    const story = approve(baz, c.submit(B, s.id, s.version), '');
    const cf = c.create(B, { kind: 'CONFLICT', title: 'Invite length', summary: 'They disagree.', body: { clash_points: [
      { record: promise.id, version: promise.version, field: 'body.statement', quote: 'works for 7 days' }, { record: story.id, version: story.version, field: 'summary', quote: 'works on day 10' }],
      type: 'story-breaks-promise', severity: 'high', explanation: 'Both cannot be true.' } });
    c.submit(B, cf.id, cf.version);
    const d = c.create(B, { kind: 'DEC', title: 'Which is right?', summary: 'Pick one.', body: { question: 'Which?', reversible: true, options: [
      { id: 'keep-promise', label: 'Keep the promise, change the story', pros: [], cons: [], must_change: [story.id] }, { id: 'not-a-conflict', label: 'Not a conflict', pros: [], cons: [] }] } });
    c.link(B, d.id, 'derived-from', cf.id);
    const choice = c.submit(B, d.id, d.version);
    c.setYolo(baz, A.id, true);
    expect(refusal(() => approve(B, choice, WHY, 'keep-promise'))).toMatchObject({ rule: 'agents-cannot-decide', message: expect.stringContaining('Yolo mode is off') });
    approve(A, choice, 'The promise is what we sell', 'keep-promise');
    expect(c.get(cf.id).conflict!.state).toBe('fixing');
    const cr = c.proposeChange(B, story.id, story.version, { summary: 'An invite is refused on day 10.' }, 'Follows the promise', undefined, undefined, cf.id);
    expect(refusedBy(() => approve(B, cr))).toBe('agents-cannot-decide');
    approve(A, cr);
    expect(c.get(cf.id).conflict!.state).toBe('resolved');
    expect(c.get(story.id)).toMatchObject({ summary: 'An invite is refused on day 10.', approval: { by: A.id, yolo: true } });
    expect(c.get(promise.id).version).toBe(promise.version);
    expect(last('conflict-decided')).toMatchObject({ actor: A.id, data: { yolo: true } });
    expect(last('apply-change', story.id)).toMatchObject({ actor: A.id, data: { yolo: true } });
    expect(last('conflict-resolved')).toBeTruthy();
  });
});

describe('SC-058, SC-059, DEC-039, DEC-040: people and yolo agents on the same card', () => {
  it('a person changes their mind on a card an agent approved, and the history keeps who approved it and why', () => {
    const i = inv(B);
    c.setYolo(baz, A.id, true);
    const v3 = approve(A, i);
    c.comment(baz, i.id, 'the limit is 10, not 20', true);
    expect(c.feedback()).toMatchObject([{ id: i.id, feedback: [{ by: 'baz', said: 'the limit is 10, not 20' }] }]);
    expect(c.get(i.id).version).toBe(v3.version);
    approve(A, c.proposeChange(B, i.id, v3.version, { summary: 'Ten days.' }, 'Baz said 10'), 'Matches what Baz asked');
    expect(c.get(i.id)).toMatchObject({ version: v3.version + 1, summary: 'Ten days.', approval: { by: A.id, reason: 'Matches what Baz asked' } });
    expect(last('approve', i.id)).toMatchObject({ actor: A.id, reason: WHY, to_version: v3.version });
    expect(c.feedback()).toEqual([]);
  });

  it('DEC-039 everything: it may approve a card a person sent back once it is revised, and later changes to it', () => {
    const i = inv(B);
    c.review(baz, i.id, i.version, 'reject', '', undefined, ['Missing a case']);
    expect(c.feedback()[0].next).toMatch(/^Sent back by a human: revise/);
    c.setYolo(baz, A.id, true);
    const u = c.update(A, i.id, c.get(i.id).version, { summary: 'Seven days, expired ones refused.' });
    const ok = approve(A, c.submit(A, u.id, u.version));
    expect(last('approve', i.id)!.data).toEqual({ yolo: true, own_work: true });
    approve(A, c.proposeChange(B, i.id, ok.version, { summary: 'Shorter.' }, 'wording'));
    expect(c.get(i.id).summary).toBe('Shorter.');
    const byHand = approve(baz, inv(B), '');
    approve(A, c.proposeChange(B, byHand.id, byHand.version, { summary: 'New.' }, 'x'));
    expect(c.get(byHand.id).summary).toBe('New.');
  });

  it('DEC-040, INV-050: it may send back with a reason, marked, and that teaches nobody anything', () => {
    c.setYolo(baz, A.id, true);
    const before = c.preferences();
    for (let n = 0; n < 4; n++) { const i = inv(B); c.review(A, i.id, i.version, 'reject', 'Which limit?', undefined, ['Too vague']); approve(A, inv(B)); }
    expect(last('reject')).toMatchObject({ actor: A.id, reason: 'Which limit?', data: { yolo: true, tags: ['Too vague'] } });
    expect(c.preferences()).toEqual(before);
    expect(c.find({ kind: 'SKILL' })).toEqual([]);
    expect(c.feedback()).toHaveLength(4);
    expect(c.feedback()[0].next).toMatch(/^Sent back by an agent in yolo mode: revise/);
  });
});

describe('INV-051: the briefing says whether it is on', () => {
  it('tells agents only, at that moment, and swaps the lines that say only people approve', () => {
    expect(c.briefing('x', undefined, A)).toMatchObject({ yolo: { on: false }, workflow: WORKFLOW });
    expect(c.briefing('x', undefined, baz)).not.toHaveProperty('yolo');
    expect(WORKFLOW.join(' ')).toMatch(/Only humans approve.*/);
    c.setYolo(baz, A.id, true);
    expect(c.briefing('x', undefined, A)).toMatchObject({ yolo: { on: true }, workflow: YOLO_WORKFLOW });
    expect(c.briefing('x', undefined, B).yolo).toEqual({ on: false });
    const text = YOLO_WORKFLOW.join(' ');
    expect(text).not.toMatch(/Only humans approve|Only people decide|People decide it on the DEC\./);
    expect(text).toMatch(/kb_review/);
    expect(text).toMatch(/RULE/);
    expect(text).toMatch(/turn yolo mode off at any time/);
    expect(OPS.find((o) => o.mcp === 'kb_review')!.description).toMatch(/refused unless an owner turned on yolo mode for this agent in this project/);
  });
});

describe('GAP-005: every agent that can get in is listed', () => {
  it('lists agents that signed in, with the tool and the person, and drops them once they cannot get in', () => {
    issueGrant(db, { login: 'sara', clientName: 'Cursor', clientId: 'cur', identityId: 'agent-sara-cursor', projects: ['p'] });
    const row = (id: string) => c.identities(baz).find((i) => i.id === id);
    expect(row('agent-sara-cursor')).toMatchObject({ token: false, access: true, client: 'Cursor', connected_by: 'sara', yolo: { on: false, by: null, at: null } });
    expect(row(A.id)).toMatchObject({ token: true, access: true, client: null, connected_by: null });
    expect(row('sara')).not.toHaveProperty('yolo');
    c.member(baz, 'sara', 'reader');
    expect(row('agent-sara-cursor')).toMatchObject({ access: false });
    c.member(baz, 'sara', 'reviewer');
    c.revokeIdentity(baz, 'agent-sara-cursor');
    c.revokeIdentity(baz, A.id);
    expect([row('agent-sara-cursor')!, row(A.id)!].map((i) => (i as any).access)).toEqual([false, false]);
  });
});
