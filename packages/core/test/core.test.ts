import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createCore, openDb, exportAll, rebuild, Refused, type Actor, type Core } from '../src/index.ts';
import { events } from '../src/schema.ts';

const owner: Actor = { id: 'owner', role: 'owner' };
const rev: Actor = { id: 'rev', role: 'reviewer' };
const agent: Actor = { id: 'agent', role: 'agent' };
const reader: Actor = { id: 'reader', role: 'reader' };
const term = { definition: 'A unit of work.', avoid: ['job'], examples: ['run-1'] };

const refusedBy = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof Refused) return e.rule; throw e; }
  throw new Error('expected a refusal');
};

let c: Core;
beforeEach(() => { c = createCore(openDb()); });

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
    c.createIdentity(null, 'agent', 'agent');
    const a = approved();
    const d = draft();
    c.link(agent, d.id, 'derived-from', a.id);
    c.log(agent, 'backfilled glossary', d.id);

    const tmp = mkdtempSync(join(tmpdir(), 'sk-'));
    exportAll(c.db, join(tmp, 'a'));
    exportAll(c.db, join(tmp, 'a2'));
    const first = files(join(tmp, 'a'));
    expect(files(join(tmp, 'a2'))).toEqual(first);
    expect(Object.keys(first)).toContain(`TERM/${a.id}.json`);
    expect(first[`TERM/${a.id}.json`]).toMatch(/^\{\n {2}"approved_at"/); // sorted keys, 2-space indent
    expect(Object.keys(first).some((f) => /^events\/\d{4}-\d{2}\.jsonl$/.test(f))).toBe(true);
    expect(first['identities/agent.json']).not.toContain('token');

    const db2 = rebuild(join(tmp, 'a'), join(tmp, 'rebuilt.db'));
    exportAll(db2, join(tmp, 'b'));
    expect(files(join(tmp, 'b'))).toEqual(first);
  });
});
