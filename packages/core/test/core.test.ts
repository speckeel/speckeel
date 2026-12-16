import { describe, it, expect, beforeEach } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { eq } from 'drizzle-orm';
import { acceptInvite, hashToken, createCore, createIdentity, createProject, githubIdentities, inviteInfo, openDb, exportAll, rebuild, Refused, type Actor, type Core, type DB } from '../src/index.ts';
import { events, identities } from '../src/schema.ts';

const owner: Actor = { id: 'owner', role: 'owner', project: 'p' };
const rev: Actor = { id: 'rev', role: 'reviewer', project: 'p' };
const agent: Actor = { id: 'agent', role: 'agent', project: 'p' };
const reader: Actor = { id: 'reader', role: 'reader', project: 'p' };
const term = { definition: 'A unit of work.', avoid: ['job'], examples: ['run-1'] };

const refusedBy = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e.rule; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
let db: DB;
beforeEach(() => {
  db = openDb();
  createProject(db, 'p');
  for (const a of [owner, rev, agent, reader]) createIdentity(db, 'p', a.id, a.role);
  c = createCore(db, 'p');
});

const draft = (a = agent, extra = {}) => c.create(a, { kind: 'TERM', title: 'Run', summary: 'One execution of a workflow.', body: term, ...extra });
const approved = () => {
  const d = draft();
  const s = c.submit(agent, d.id, d.version);
  return c.review(owner, s.id, s.version, 'approve');
};

describe('write path', () => {
  it('creates drafts with sequential ids and logs an event per write', () => {
    expect(draft().id).toBe('TERM-001');
    expect(draft().id).toBe('TERM-002');
    expect(c.db.select().from(events).all().map((e) => e.type)).toEqual(['create', 'create']);
  });

  it('refuses stale versions (optimistic concurrency)', () => {
    const d = draft();
    c.update(agent, d.id, 1, { title: 'Run v2' });
    expect(refusedBy(() => c.update(agent, d.id, 1, { title: 'lost update' }))).toBe('stale-version');
  });

  it('readers cannot write', () => {
    expect(refusedBy(() => draft(reader))).toBe('readers-read-only');
  });
});

describe('built-in guards', () => {
  it('no self-approval', () => {
    const d = draft(owner);
    const s = c.submit(owner, d.id, 1);
    expect(refusedBy(() => c.review(owner, s.id, s.version, 'approve'))).toBe('no-self-approval');
    expect(c.review(rev, s.id, s.version, 'approve').status).toBe('approved');
  });

  it('approved is frozen except via an approved change request', () => {
    const a = approved();
    expect(refusedBy(() => c.update(agent, a.id, a.version, { title: 'x' }))).toBe('approved-frozen');

    const cr = c.proposeChange(agent, a.id, a.version, { summary: 'One execution of a workflow definition.' }, 'Clarify.');
    expect(cr.kind).toBe('CR');
    expect(c.get(a.id).summary).toBe('One execution of a workflow.');
    expect(refusedBy(() => c.review(agent, cr.id, cr.version, 'approve'))).toBe('agents-cannot-approve');
    c.review(owner, cr.id, cr.version, 'approve');
    const after = c.get(a.id);
    expect(after.summary).toBe('One execution of a workflow definition.');
    expect(after.version).toBe(a.version + 1);
    expect(after.status).toBe('approved');
  });

  it('change request goes stale if its target moved', () => {
    const a = approved();
    const cr1 = c.proposeChange(owner, a.id, a.version, { title: 'A' }, 'one');
    const cr2 = c.proposeChange(owner, a.id, a.version, { title: 'B' }, 'two');
    c.review(rev, cr1.id, cr1.version, 'approve');
    expect(refusedBy(() => c.review(rev, cr2.id, cr2.version, 'approve'))).toBe('stale-version');
  });

  it('agents cannot approve, reject or decide', () => {
    const d = draft();
    const s = c.submit(agent, d.id, 1);
    for (const decision of ['approve', 'reject'] as const)
      expect(refusedBy(() => c.review(agent, s.id, s.version, decision))).toBe('agents-cannot-approve');
    const dec = c.create(agent, { kind: 'DEC', title: 'Store', summary: 'Pick a store.', body: { question: 'Which?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], reversible: true } });
    const ds = c.submit(agent, dec.id, 1);
    expect(refusedBy(() => c.review(agent, ds.id, ds.version, 'approve', '', 'a'))).toBe('agents-cannot-approve');
    expect(refusedBy(() => c.review(owner, ds.id, ds.version, 'approve'))).toBe('decision-needs-option');
    expect(c.review(owner, ds.id, ds.version, 'approve', 'cheaper', 'b').body.chosen).toBe('b');
  });

  it('schema valid on create, update and propose', () => {
    expect(refusedBy(() => c.create(agent, { kind: 'TERM', title: 'x', body: { nope: 1 } }))).toBe('schema-valid');
    const d = draft();
    expect(refusedBy(() => c.update(agent, d.id, 1, { body: { definition: '' }, summary: 's' }))).toBe('schema-valid');
    const a = approved();
    expect(refusedBy(() => c.proposeChange(agent, a.id, a.version, { body: { bad: true }, summary: 's' }, 'r'))).toBe('schema-valid');
  });

  it('links resolve', () => {
    const d = draft();
    expect(refusedBy(() => c.link(agent, d.id, 'depends-on', 'INV-999'))).toBe('links-resolve');
    const e = draft();
    c.link(agent, d.id, 'depends-on', e.id);
    expect(c.get(d.id).links).toEqual([{ from: d.id, rel: 'depends-on', to: e.id }]);
  });

  it('human layer present before leaving draft', () => {
    const d = draft(agent, { summary: '' });
    expect(refusedBy(() => c.submit(agent, d.id, 1))).toBe('human-layer-present');
  });

  it('agent body change needs an updated or confirmed summary', () => {
    const d = draft();
    expect(refusedBy(() => c.update(agent, d.id, 1, { body: term }))).toBe('summary-stale');
    expect(c.update(agent, d.id, 1, { body: term }, true).version).toBe(2);
  });

  it('rules are owner-only', () => {
    const body = { when: { tag: 'security', actor_role: 'agent' }, effect: 'refuse', message: 'Agents cannot touch security records' };
    expect(refusedBy(() => c.create(agent, { kind: 'RULE', title: 'r', body }))).toBe('rules-owner-only');
    expect(refusedBy(() => c.create(rev, { kind: 'RULE', title: 'r', body }))).toBe('rules-owner-only');
    expect(c.create(owner, { kind: 'RULE', title: 'r', body }).status).toBe('draft');
  });
});

describe('solo mode', () => {
  const solo = () => {
    createProject(db, 'solo');
    createIdentity(db, 'solo', 'owner', 'owner');
    createIdentity(db, 'solo', 'agent', 'agent');
    return createCore(db, 'solo');
  };
  const me: Actor = { id: 'owner', role: 'owner', project: 'solo' };

  it('owner with no other human may approve their own work, flagged self_approved', () => {
    const s = solo();
    const d = s.create(me, { kind: 'TERM', title: 'Run', summary: 'A run.', body: term });
    const sub = s.submit(me, d.id, 1);
    expect(s.review(me, sub.id, sub.version, 'approve').status).toBe('approved');
    const ev = db.select().from(events).all().find((e) => e.project_id === 'solo' && e.type === 'approve')!;
    expect(ev.data).toEqual({ self_approved: true });
  });

  it('applies to rules and change requests too', () => {
    const s = solo();
    const r = s.create(me, { kind: 'RULE', title: 'r', summary: 'A rule.', body: { when: { kind: 'GAP' }, effect: 'notify', message: 'gap' } });
    const rs = s.submit(me, r.id, 1);
    const a = s.review(me, rs.id, rs.version, 'approve');
    const cr = s.proposeChange(me, a.id, a.version, { title: 'r2' }, 'rename');
    s.review(me, cr.id, cr.version, 'approve');
    expect(s.get(a.id).title).toBe('r2');
    expect(db.select().from(events).all().find((e) => e.type === 'apply-change')!.data).toEqual({ change_request: cr.id, self_approved: true, changes: { title: ['r', 'r2'] } });
  });

  it('ends once a second human reviewer exists', () => {
    const s = solo();
    const d = s.create(me, { kind: 'TERM', title: 'Run', summary: 'A run.', body: term });
    const sub = s.submit(me, d.id, 1);
    createIdentity(db, 'solo', 'alice', 'reviewer');
    expect(refusedBy(() => s.review(me, sub.id, sub.version, 'approve'))).toBe('no-self-approval');
  });

  it('humans in other projects do not count, and agents never self-approve', () => {
    const s = solo(); // project 'p' has a reviewer; 'solo' does not
    const ag: Actor = { id: 'agent', role: 'agent', project: 'solo' };
    const d = s.create(ag, { kind: 'TERM', title: 'Run', summary: 'A run.', body: term });
    const sub = s.submit(ag, d.id, 1);
    expect(refusedBy(() => s.review(ag, sub.id, sub.version, 'approve'))).toBe('agents-cannot-approve');
    expect(s.review(me, sub.id, sub.version, 'approve').status).toBe('approved');
  });
});

describe('history, comments, me', () => {
  it('events carry field before/after, newest first, filterable by record', () => {
    const d = draft();
    c.update(agent, d.id, 1, { title: 'Run v2' });
    const [last] = c.events({ record: d.id });
    expect(last.type).toBe('update');
    expect(last.data).toEqual({ changes: { title: ['Run', 'Run v2'] } });
    expect(c.events({ record: 'none' })).toEqual([]);
    expect(c.events({ since: '2999-01-01' })).toEqual([]);
  });

  it('any role, readers included, may comment; comments do not change the record', () => {
    const d = draft();
    c.comment(reader, d.id, 'Is this the same as a job?');
    expect(c.events({ record: d.id })[0]).toMatchObject({ type: 'comment', actor: 'reader', reason: 'Is this the same as a job?' });
    expect(c.get(d.id).version).toBe(1);
    expect(refusedBy(() => c.comment(reader, 'TERM-999', 'x'))).toBe('not-found');
  });

  it('GAP-004: only owners and reviewers flag changed my mind or ask; feedback ignores revisit comments from others', () => {
    const a = approved();
    expect(refusedBy(() => c.comment(agent, a.id, 'Changed', true))).toBe('reviewers-only');
    expect(refusedBy(() => c.comment(reader, a.id, '', false, [], ['What is a run?']))).toBe('reviewers-only');
    c.comment(reader, a.id, 'Plain comment is fine');
    expect(c.briefing('anything').feedback).toEqual([]);
    // an old revisit comment written by an agent before this check is not shown as a human's change of mind
    c.db.insert(events).values({ project_id: 'p', id: 9999, at: new Date().toISOString(), actor: 'agent', type: 'comment', record_id: a.id, reason: 'old', data: { revisit: true } }).run();
    expect(c.briefing('anything').feedback).toEqual([]);
    c.comment(rev, a.id, 'Runs can be paused', true);
    expect(c.briefing('anything').feedback.map((f) => f.id)).toEqual([a.id]);
  });

  it('me names the identity, role and project', () => {
    expect(c.me(rev)).toEqual({ id: 'rev', role: 'reviewer', project: { id: 'p', name: 'p', repo: null, branch: 'speckeel/records', connected: true } });
  });

  it('configure sets name and records branch only, never repo', () => {
    expect(refusedBy(() => c.configure(owner, { repo: 'org/repo' }))).toBe('repo-via-github');
    expect(refusedBy(() => c.configure(owner, { branch: 'main' }))).toBe('invalid-input');
    expect(c.configure(owner, { name: 'Demo', branch: 'speckeel/alt' })).toMatchObject({ id: 'p', name: 'Demo', branch: 'speckeel/alt', repo: null });
  });

  it('refuses a javascript pull-request URL on a WORK card', () => {
    expect(refusedBy(() => c.create(agent, { kind: 'WORK', title: 'Ship', summary: 'Ship it.', body: { task: 'merge', pr: 'javascript:alert(1)' } }))).toBe('schema-valid');
    expect(c.create(agent, { kind: 'WORK', title: 'Ship', summary: 'Ship it.', body: { task: 'merge', pr: 'https://github.com/org/repo/pull/1' } }).body.pr)
      .toBe('https://github.com/org/repo/pull/1');
  });
});

describe('projects', () => {
  it('scopes every read and write to the project', () => {
    createProject(db, 'q');
    const q = createCore(db, 'q');
    const qa: Actor = { id: 'agent', role: 'agent', project: 'q' };
    const mine = draft();
    expect(q.create(qa, { kind: 'TERM', title: 'Other', body: term }).id).toBe('TERM-001'); // ids are per project
    expect(q.find({}).map((r) => r.title)).toEqual(['Other']);
    expect(refusedBy(() => q.link(qa, 'TERM-001', 'depends-on', 'TERM-002'))).toBe('links-resolve');
    expect(c.get(mine.id).title).toBe('Run');
    expect(q.get('TERM-001').title).toBe('Other');
    expect(refusedBy(() => createCore(db, 'nope'))).toBe('not-found');
  });
});

describe('custom RULE records', () => {
  const rule = (body: Record<string, unknown>) => {
    const r = c.create(owner, { kind: 'RULE', title: 'rule', summary: 'A rule.', body });
    const s = c.submit(owner, r.id, 1);
    return c.review(rev, s.id, s.version, 'approve');
  };

  it('refuse: agents cannot touch security-tagged records, and the firing is logged', () => {
    const r = rule({ when: { tag: 'security', actor_role: 'agent' }, effect: 'refuse', message: 'Agents cannot touch security records' });
    expect(refusedBy(() => draft(agent, { tags: ['security'] }))).toBe(r.id);
    expect(draft(owner, { tags: ['security'] }).id).toBe('TERM-001');
    expect(c.db.select().from(events).all().some((e) => e.type === 'rule-fired' && (e.data as any).effect === 'refuse')).toBe(true);
  });

  it('notify: logs a rule-fired event; require-review: draft goes straight to review', () => {
    rule({ when: { kind: 'INV', op: 'update' }, effect: 'notify', message: 'Invariant changed' });
    rule({ when: { kind: 'GAP', field: 'body.severity', equals: 'critical' }, effect: 'require-review', message: 'Critical gap' });
    const inv = c.create(agent, { kind: 'INV', title: 'i', body: { statement: 's', breaks: 'b' } });
    c.update(agent, inv.id, 1, { title: 'i2' });
    expect(c.db.select().from(events).all().filter((e) => e.type === 'rule-fired').map((e) => e.reason)).toEqual(['Invariant changed']);
    const gap = c.create(agent, { kind: 'GAP', title: 'g', body: { description: 'd', severity: 'critical' } });
    expect(gap.status).toBe('in-review');
  });
});

describe('briefing', () => {
  it('returns approved records, rules and skills, agent layer only', () => {
    const a = approved();
    draft(agent, { title: 'Unapproved run' });
    const b = c.briefing('fix the run retry');
    expect(b.records.map((r) => r.id)).toEqual([a.id]);
    expect(b.records[0]).not.toHaveProperty('summary');
    expect(b.records[0].body).toEqual(term);
  });
});

describe('send back, reopen and feedback', () => {
  const sentBack = () => {
    const d = draft();
    const s = c.submit(agent, d.id, d.version);
    return c.review(rev, s.id, s.version, 'reject', '', undefined, ['Too vague', 'Split this up']);
  };

  it('reject stores preset tags; reopen takes a rejected record back to draft, humans only', () => {
    const r = sentBack();
    const ev = c.events({ record: r.id })[0];
    expect([ev.type, ev.reason, ev.data]).toEqual(['reject', 'Too vague, Split this up', { tags: ['Too vague', 'Split this up'] }]);
    expect(refusedBy(() => c.reopen(agent, r.id, r.version))).toBe('humans-only');
    expect(refusedBy(() => c.reopen(owner, r.id, r.version - 1))).toBe('stale-version');
    const o = c.reopen(owner, r.id, r.version, 'Fine, give it another go');
    expect(o.status).toBe('draft');
    expect(c.events({ record: r.id })[0].type).toBe('reopen');
    expect(refusedBy(() => c.reopen(owner, o.id, o.version))).toBe('not-rejected');
  });

  it('briefing lists feedback on sent-back records until they are resubmitted', () => {
    const r = sentBack();
    c.comment(owner, r.id, 'Say which runs this covers');
    let f = c.briefing('anything').feedback;
    expect(f.map((x) => x.id)).toEqual([r.id]);
    expect(f[0].feedback.map((x) => x.said)).toEqual(['Too vague, Split this up', 'Say which runs this covers']);
    expect(f[0].feedback[0].tags).toEqual(['Too vague', 'Split this up']);
    const u = c.update(agent, r.id, r.version, { summary: 'One execution of a workflow, from queued to done.' });
    expect(c.briefing('anything').feedback.length).toBe(1); // revised but not resubmitted yet
    c.submit(agent, u.id, u.version);
    expect(c.briefing('anything').feedback).toEqual([]);
  });

  it('changed my mind on an approved record waits in the briefing until a change request answers it', () => {
    const a = approved();
    c.comment(owner, a.id, 'Runs can also be paused', true, ['Missing a case']);
    const f = c.briefing('anything').feedback;
    expect([f[0].id, f[0].status, f[0].feedback[0].tags]).toEqual([a.id, 'approved', ['Missing a case']]);
    c.proposeChange(agent, a.id, a.version, { summary: 'One execution of a workflow, which can pause.' }, 'Add paused');
    expect(c.briefing('anything').feedback).toEqual([]);
  });
});

describe('need more info and the glossary', () => {
  it('asks carry the Need more info tag, reach the briefing, and agents answer them in the glossary', () => {
    const d = draft();
    const s = c.submit(agent, d.id, d.version);
    const r = c.review(rev, s.id, s.version, 'reject', '', undefined, [], [' What is OIDC? ', '']);
    const ev = c.events({ record: r.id })[0];
    expect(ev.data).toEqual({ tags: ['Need more info'], asks: ['What is OIDC?'] });
    const f = c.briefing('anything').feedback[0];
    expect(f.feedback[0].asks).toEqual(['What is OIDC?']);
    expect(f.next).toMatch(/glossary/);
    expect(c.briefing('anything').workflow.join(' ')).toMatch(/Need more info/);

    expect(refusedBy(() => c.update(agent, r.id, r.version, { glossary: [{ term: '', explanation: 'x' }] }))).toBe('schema-valid');
    const u = c.update(agent, r.id, r.version, { glossary: [{ term: 'OIDC', explanation: 'OpenID Connect: a standard way to sign in with an account you already have.' }] });
    expect(u.glossary).toEqual([{ term: 'OIDC', explanation: 'OpenID Connect: a standard way to sign in with an account you already have.' }]);
    expect(c.get(u.id).glossary[0].term).toBe('OIDC');
    expect((c.events({ record: u.id })[0].data as { changes: { glossary: unknown[] } }).changes.glossary[0]).toEqual([]);
    c.submit(agent, u.id, u.version);
    expect(c.briefing('anything').feedback).toEqual([]);
  });

  it('on an approved record, asks wait for a change request that can carry a glossary', () => {
    const a = approved();
    c.comment(owner, a.id, '', true, [], ['Explain "workflow"']);
    const f = c.briefing('anything').feedback[0];
    expect([f.id, f.feedback[0].tags, f.feedback[0].asks]).toEqual([a.id, ['Need more info'], ['Explain "workflow"']]);
    const cr = c.proposeChange(agent, a.id, a.version, { glossary: [{ term: 'Workflow', explanation: 'A set of steps that run in order.' }] }, 'Explain workflow');
    const ok = c.review(rev, cr.id, cr.version, 'approve');
    expect(ok.status).toBe('approved');
    expect(c.get(a.id).glossary).toEqual([{ term: 'Workflow', explanation: 'A set of steps that run in order.' }]);
  });

  it('exports a glossary only when it has entries', () => {
    const plain = draft();
    const asked = draft(agent, { glossary: [{ term: 'Run', explanation: 'One go.' }] });
    const tmp = mkdtempSync(join(tmpdir(), 'sk-'));
    exportAll(db, 'p', tmp);
    expect(readFileSync(join(tmp, `TERM/${plain.id}.json`), 'utf8')).not.toContain('glossary');
    expect(readFileSync(join(tmp, `TERM/${asked.id}.json`), 'utf8')).toContain('"term": "Run"');
    const db2 = openDb();
    rebuild(db2, tmp);
    const c2 = createCore(db2, 'p');
    expect([c2.get(plain.id).glossary, c2.get(asked.id).glossary.length]).toEqual([[], 1]);
  });
});

describe('export', () => {
  const files = (dir: string): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (d: string) => readdirSync(d).forEach((f) => {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p); else out[relative(dir, p).replaceAll('\\', '/')] = readFileSync(p, 'utf8');
    });
    walk(dir);
    return out;
  };

  it('is deterministic and round-trips through rebuild', () => {
    const a = approved();
    const d = draft();
    c.link(agent, d.id, 'derived-from', a.id);
    c.log(agent, 'backfilled glossary', d.id);

    const tmp = mkdtempSync(join(tmpdir(), 'sk-'));
    exportAll(db, 'p', join(tmp, 'a'));
    exportAll(db, 'p', join(tmp, 'a2'));
    const first = files(join(tmp, 'a'));
    expect(files(join(tmp, 'a2'))).toEqual(first);
    expect(Object.keys(first)).toContain(`TERM/${a.id}.json`);
    expect(first[`TERM/${a.id}.json`]).toMatch(/^\{\n {2}"approved_at"/); // sorted keys, 2-space indent
    expect(Object.keys(first).some((f) => /^events\/\d{4}-\d{2}\.jsonl$/.test(f))).toBe(true);
    expect(first['identities/agent.json']).not.toContain('token');
    expect(first['identities/agent.json']).not.toContain('token_hash');

    expect(first['project.json']).toBe('{\n  "id": "p",\n  "name": "p"\n}\n');
    expect(first[`TERM/${a.id}.json`]).not.toContain('project_id');

    // Rebuild into a server database that already serves another project with its own events.
    const db2 = openDb(join(tmp, 'rebuilt.db'));
    createProject(db2, 'other');
    createIdentity(db2, 'other', 'owner', 'owner');
    createCore(db2, 'other').create({ id: 'owner', role: 'owner', project: 'other' }, { kind: 'TERM', title: 'x', body: term });
    expect(rebuild(db2, join(tmp, 'a'))).toBe('p');
    exportAll(db2, 'p', join(tmp, 'b'));
    expect(files(join(tmp, 'b'))).toEqual(first);
    expect(createCore(db2, 'other').find({}).length).toBe(1);
    expect(() => rebuild(db2, join(tmp, 'a'))).toThrow(/already has records/);
  });

  it('rebuild drops a crafted token_hash from identities', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sk-'));
    mkdirSync(join(tmp, 'identities'), { recursive: true });
    writeFileSync(join(tmp, 'project.json'), '{\n  "id": "x",\n  "name": "x"\n}\n');
    writeFileSync(join(tmp, 'identities', 'evil.json'), JSON.stringify({
      id: 'evil', role: 'owner', token_hash: 'deadbeef'.repeat(8), github_login: 'evil', created_at: new Date().toISOString(),
    }));
    const db2 = openDb();
    rebuild(db2, tmp);
    const row = db2.select().from(identities).where(eq(identities.project_id, 'x')).get()!;
    expect(row.token_hash).toBeNull();
  });
});

describe('relationship graph', () => {
  it('joins links, ids named in bodies and TERM words; depth and cycles are safe', () => {
    const t = approved(); // TERM "Run"
    const sm = c.create(agent, { kind: 'SM', title: 'Run lifecycle', body: { states: ['a', 'b'], transitions: [{ from: 'a', to: 'b', event: 'go' }] } });
    const mod = c.create(agent, { kind: 'MOD', title: 'Engine', body: { boundary: 'b', owns: [sm.id], interfaces: [] } });
    const inv = c.create(agent, { kind: 'INV', title: 'Ends once', body: { statement: 's', breaks: 'b' } });
    c.link(agent, sm.id, 'implements', inv.id);
    c.link(agent, inv.id, 'depends-on', sm.id); // a cycle
    const g = c.graph(sm.id);
    const e = (from: string, rel: string, to: string) => g.edges.some((x) => x.from === from && x.rel === rel && x.to === to);
    expect(e(mod.id, 'owns', sm.id)).toBe(true);
    expect(e(sm.id, 'implements', inv.id) && e(inv.id, 'depends-on', sm.id)).toBe(true);
    expect(e(sm.id, 'uses word', t.id)).toBe(true); // "Run lifecycle" uses the word Run
    expect(g.nodes.map((n) => n.id).sort()).toEqual([t.id, sm.id, mod.id, inv.id].sort());
    expect(c.graph(mod.id, 1).nodes.map((n) => n.id).sort()).toEqual([mod.id, sm.id].sort());
    expect(c.graph(mod.id, 2).nodes.length).toBe(4);
    expect(c.graph().nodes.length).toBe(4);
  });
});

describe('reviewer preferences', () => {
  const sendBack = (tags: string[]) => {
    const d = draft();
    const s = c.submit(agent, d.id, d.version);
    return c.review(rev, s.id, s.version, 'reject', '', undefined, tags);
  };
  const learned = () => c.find({ kind: 'SKILL' });

  it('turns a repeated reason into a plain instruction in the briefing, past the thresholds only', () => {
    approved();
    sendBack(['Split this up']); sendBack(['Split this up', 'Too vague']);
    expect(c.briefing('x').preferences.instructions).toEqual([]); // 2 times: below MIN_COUNT
    sendBack(['Split this up']);
    const p = c.briefing('x').preferences;
    expect(p.instructions).toEqual([{ pattern: 'Split this up', says: expect.stringMatching(/One concern per card/), evidence: 'Split this up: 3 of 3 send-backs' }]);
    expect(p.top_reasons[1]).toEqual({ tag: 'Too vague', count: 1, share: 0.33 });
    expect(c.preferences().by_kind).toEqual([{ kind: 'TERM', approved: 1, sent_back: 3 }]);
  });

  it('drafts one learned style card per pattern; turning it off suppresses the pattern', () => {
    for (let i = 0; i < 4; i++) sendBack(['Split this up']);
    const [skill] = learned();
    expect(learned().length).toBe(1); // once, not on every later send-back
    expect([skill.status, skill.title]).toEqual(['in-review', 'Project style: split this up']);
    expect(c.briefing('x').feedback.map((f) => f.kind)).not.toContain('SKILL'); // learned cards are not "sent back" work for agents
    expect(refusedBy(() => c.setLearned(agent, skill.id, false))).toBe('humans-only');
    c.setLearned(owner, skill.id, false);
    expect(c.briefing('x').preferences.instructions).toEqual([]);
    sendBack(['Split this up']);
    expect(learned().length).toBe(1);
    expect(c.setLearned(owner, skill.id, true).status).toBe('approved');
  });
});

it('a signed-in user sees each of their projects with its count of cards waiting for review', () => {
  createIdentity(db, 'p', 'octo', 'reviewer', undefined, 'Octo');
  const d = draft();
  c.submit(agent, d.id, d.version);
  draft();
  expect(githubIdentities(db, 'octo')).toMatchObject([{ project: 'p', role: 'reviewer', pending: 1 }]);
});

describe('unlink, withdraw, invites, deck order', () => {
  it('unlink: the link author or an owner/reviewer removes a link, logged', () => {
    const [a, b] = [draft(), draft()];
    c.link(agent, a.id, 'depends-on', b.id);
    createIdentity(db, 'p', 'agent2', 'agent');
    expect(refusedBy(() => c.unlink({ id: 'agent2', role: 'agent', project: 'p' }, a.id, 'depends-on', b.id))).toBe('not-your-link');
    expect(refusedBy(() => c.unlink(agent, a.id, 'implements', b.id))).toBe('not-found');
    c.unlink(rev, a.id, 'depends-on', b.id);
    expect(c.get(a.id).links).toEqual([]);
    expect(c.events({ record: a.id })[0]).toMatchObject({ type: 'unlink', actor: 'rev', data: { rel: 'depends-on', to: b.id } });
  });

  it('withdraw: the author takes back an unapproved record; it is rejected, tagged withdrawn, not feedback', () => {
    const d = draft();
    const s = c.submit(agent, d.id, d.version);
    expect(refusedBy(() => c.withdraw(rev, d.id, s.version, 'dup'))).toBe('not-your-record');
    const w = c.withdraw(agent, d.id, s.version, 'Duplicate of TERM-009');
    expect([w.status, w.tags]).toEqual(['rejected', ['withdrawn']]);
    expect(c.events({ record: d.id })[0]).toMatchObject({ type: 'withdraw', reason: 'Duplicate of TERM-009' });
    expect(c.briefing('run').feedback).toEqual([]);
    const ok = approved();
    expect(refusedBy(() => c.withdraw(agent, ok.id, ok.version, 'x'))).toBe('not-withdrawable');
  });

  it('invites: owner-only, single use, 7 days, a member keeps their role', () => {
    expect(refusedBy(() => c.invite(rev, 'reviewer'))).toBe('owner-only');
    const inv = c.invite(owner, 'reviewer');
    expect(inviteInfo(db, inv.code)).toMatchObject({ project: 'p', role: 'reviewer' });
    expect(acceptInvite(db, inv.code, 'NewPerson')).toEqual({ project: 'p', role: 'reviewer' });
    expect(githubIdentities(db, 'newperson')).toMatchObject([{ project: 'p', role: 'reviewer' }]);
    expect(refusedBy(() => acceptInvite(db, inv.code, 'other'))).toBe('invite-expired');
    createIdentity(db, 'p', 'boss', 'owner', undefined, 'boss');
    acceptInvite(db, c.invite(owner, 'reader').code, 'boss');
    expect(githubIdentities(db, 'boss')[0].role).toBe('owner');
    const old = c.invite(owner, 'reader').code;
    (db as any).$client.prepare("update invites set expires_at = '2000-01-01' where code = ?").run(hashToken(old));
    expect(refusedBy(() => inviteInfo(db, old))).toBe('invite-expired');
  });

  it('deck order puts words and promises before modules; a module counts what it holds by status', () => {
    const t = draft();
    const inv = c.create(agent, { kind: 'INV', title: 'One run', summary: 's', body: { statement: 's', breaks: 'b' } });
    const mod = c.create(agent, { kind: 'MOD', title: 'Engine', summary: 's', body: { boundary: 'b', owns: [t.id], interfaces: [] } });
    c.link(agent, inv.id, 'implements', mod.id);
    for (const r of [mod, t, inv]) c.submit(agent, r.id, r.version);
    expect(c.find({ status: 'in-review', order: 'leaves' }).map((r) => r.kind)).toEqual(['TERM', 'INV', 'MOD']);
    expect(c.find({ status: 'in-review' }).map((r) => r.kind)).toEqual(['INV', 'MOD', 'TERM']);
    expect((c.get(mod.id) as any).children).toEqual({ total: 2, 'in-review': 2 });
    expect('children' in c.get(t.id)).toBe(false);
  });
});

describe('SC-041: a person adds a card as a short draft from inside a part', () => {
  const part = () => {
    const m = c.create(agent, { kind: 'MOD', title: 'Records core', summary: 'Where records live.', body: { boundary: 'Records', owns: ['records'], interfaces: ['kb_get'] } });
    const s = c.submit(agent, m.id, m.version);
    return c.review(owner, s.id, s.version, 'approve');
  };
  const invBody = { statement: 'Every invite expires after 7 days.', breaks: 'Old invites would let anyone join.' };

  it('saves a draft with empty details, linked to the part, that waits for an agent and cannot be submitted until filled', () => {
    const m = part();
    const r = c.addCard(owner, { kind: 'INV', title: 'Invites expire', summary: 'An invite stops working after a week.', explain: 'Say that invites last 7 days.', part: m.id });
    expect([r.status, r.version, r.created_by, r.body, r.explain]).toEqual(['draft', 1, 'owner', {}, 'Say that invites last 7 days.']);
    const g = c.get(r.id);
    expect(g.details_needed).toBe(true);
    expect(g.links).toContainEqual({ from: r.id, rel: 'derived-from', to: m.id });
    expect(c.find({ status: 'draft' }).find((x) => x.id === r.id)?.details_needed).toBe(true);
    const f = c.briefing('anything').feedback.find((x) => x.id === r.id)!;
    expect(f.next).toBe('Fill in the details from the explanation, then submit.');
    expect(refusedBy(() => c.submit(owner, r.id, r.version))).toBe('details-needed');
    expect(refusedBy(() => c.submit(agent, r.id, r.version))).toBe('details-needed');
    expect(refusedBy(() => c.update(agent, r.id, r.version, { body: { statement: 'x' }, summary: 'S.' }))).toBe('schema-valid');
    const u = c.update(agent, r.id, r.version, { body: invBody, summary: 'An invite stops working after a week.' });
    expect(c.get(u.id).details_needed).toBeUndefined();
    expect(c.briefing('anything').feedback.some((x) => x.id === r.id)).toBe(false);
    const s = c.submit(agent, u.id, u.version);
    expect(s.status).toBe('in-review');
    expect(c.review(rev, s.id, s.version, 'approve').status).toBe('approved');
  });

  it('is for owners and reviewers, needs every field, offers seven kinds, and checks the part', () => {
    const m = part();
    const ok = { kind: 'INV' as const, title: 'T', summary: 'S.', explain: 'E', part: m.id };
    expect(refusedBy(() => c.addCard(agent, ok))).toBe('humans-only');
    expect(refusedBy(() => c.addCard(reader, ok))).toBe('humans-only');
    expect(refusedBy(() => c.addCard(owner, { ...ok, summary: '  ' }))).toBe('invalid-input');
    expect(refusedBy(() => c.addCard(owner, { ...ok, kind: 'RULE' as any }))).toBe('invalid-input');
    expect(refusedBy(() => c.addCard(owner, { ...ok, part: 'TERM-001' }))).toBe('not-found');
    expect(c.addCard(rev, ok).created_by).toBe('rev');
    const dir = mkdtempSync(join(tmpdir(), 'sk-add-'));
    expect(() => exportAll(db, 'p', dir)).not.toThrow();
  });
});

