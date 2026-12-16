import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core, type DB } from '../src/index.ts';
import { events } from '../src/schema.ts';

// Entities (MOD-013): the ENTITY shape and its checks.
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

/** TERM-049's example: an Invite. */
export const invite = () => ({
  name: 'Invite',
  description: 'A link that lets someone join a project.',
  key: ['id'],
  properties: [
    { name: 'id', type: 'id', required: true },
    { name: 'email', type: 'email', required: true, limits: { max_length: 254 } },
    { name: 'role', type: 'enum', required: true, limits: { values: ['owner', 'reviewer', 'reader'] }, default: 'reader' },
    { name: 'expires_at', type: 'datetime', required: true, description: '7 days after it is made' },
    { name: 'uses', type: 'integer', required: false, limits: { min: 0, max: 1 }, default: 0 },
  ],
  relations: [],
}) as any;

const save = (body: unknown) => c.create(agent, { kind: 'ENTITY', title: 'Invite', summary: 'A link that lets someone join a project.', body: body as any });

const shapeRefusal = (body: any) => {
  const e = refusal(() => save(body));
  expect(e.rule).toBe('entity-shape');
  expect(e.status).toBe(400);
  return e.message;
};

describe('INV-032: an entity\'s shape is checked on every save', () => {
  it('saves a well-formed entity', () => {
    const r = save(invite());
    expect(r.kind).toBe('ENTITY');
    expect((r.body as any).properties).toHaveLength(5);
  });

  it('refuses two properties, or a property and a relation, with the same name', () => {
    const b = invite();
    b.properties.push({ name: 'email', type: 'text', required: false });
    expect(shapeRefusal(b)).toMatch(/'email'.*twice/);
    const b2 = invite();
    b2.relations.push({ name: 'role', to: 'ENTITY-001', cardinality: 'many-to-one', required: true });
    expect(shapeRefusal(b2)).toMatch(/'role'/);
  });

  it('refuses a type that is not on the list', () => {
    const b = invite();
    b.properties[1].type = 'varchar';
    expect(shapeRefusal(b)).toMatch(/'email'.*varchar/);
  });

  it('refuses an empty key or a key that names a missing property', () => {
    const b = invite(); b.key = [];
    expect(shapeRefusal(b)).toMatch(/key/);
    const b2 = invite(); b2.key = ['code'];
    expect(shapeRefusal(b2)).toMatch(/'code'/);
  });

  it('refuses limits that do not fit the type', () => {
    const b = invite(); b.properties[1].limits = { min: 3 };
    expect(shapeRefusal(b)).toMatch(/'email'.*min/);
    const b2 = invite(); b2.properties[4].limits = { max_length: 3 };
    expect(shapeRefusal(b2)).toMatch(/'uses'.*max_length/);
    const b3 = invite(); b3.properties[4].limits = { min: 5, max: 1 };
    expect(shapeRefusal(b3)).toMatch(/'uses'/);
  });

  it('refuses an enum without values', () => {
    const b = invite(); delete b.properties[2].limits; delete b.properties[2].default;
    expect(shapeRefusal(b)).toMatch(/'role'.*values/);
  });

  it('refuses a default that does not match its type or limits', () => {
    const b = invite(); b.properties[2].default = 'admin';
    expect(shapeRefusal(b)).toMatch(/'role'.*default/);
    const b2 = invite(); b2.properties[4].default = 7;
    expect(shapeRefusal(b2)).toMatch(/'uses'.*default/);
    const b3 = invite(); b3.properties[4].default = 'none';
    expect(shapeRefusal(b3)).toMatch(/'uses'.*default/);
  });

  it('checks the shape on update too', () => {
    const r = save(invite());
    const b = invite(); b.properties[0].type = 'uuid';
    const e = refusal(() => c.update(agent, r.id, r.version, { body: b, summary: 'x' }));
    expect(e.rule).toBe('entity-shape');
  });
});

describe('INV-033: relations point to entities in the same project', () => {
  const reviewer: Actor = { id: 'sara', role: 'reviewer', project: 'p' };
  beforeEach(() => createIdentity(db, 'p', reviewer.id, reviewer.role));
  const ent = (name: string, relations: any[] = []) => c.create(agent, { kind: 'ENTITY', title: name, summary: `A ${name}.`, body: {
    name, key: ['id'], properties: [{ name: 'id', type: 'id', required: true }], relations } as any });
  const toReview = (id: string) => { const r = c.get(id) as any; return c.submit(agent, id, r.version); };
  const approve = (id: string) => { const r = c.get(id) as any; return c.review(reviewer, id, r.version, 'approve'); };
  const rel = (to: string, name = 'other') => ({ name, to, cardinality: 'many-to-one', required: true });
  const refusals = () => db.select().from(events).all().filter((e) => e.type === 'refused');

  it('refuses a relation to a card that is not an entity, or to nothing, and logs it', () => {
    const term = c.create(agent, { kind: 'TERM', title: 'Run', summary: 'One run.', body: { definition: 'One run.' } as any });
    const e = refusal(() => ent('Invite', [rel(term.id, 'project')]));
    expect(e.rule).toBe('entity-bad-relation');
    expect(e.message).toContain(`'project' points to ${term.id}, which is a TERM`);
    expect(refusal(() => ent('Invite', [rel('ENTITY-099')])).message).toContain('does not exist');
    expect(refusals().map((x) => (x.data as any).rule)).toEqual(['entity-bad-relation', 'entity-bad-relation']);
  });

  it('checks relations on update and on a change request too', () => {
    const p = ent('Project');
    const term = c.create(agent, { kind: 'TERM', title: 'Run', summary: 'One run.', body: { definition: 'One run.' } as any });
    const i = ent('Invite', [rel(p.id)]);
    const body = { ...(i.body as any), relations: [rel(term.id)] };
    expect(refusal(() => c.update(agent, i.id, i.version, { body, summary: 'x' })).rule).toBe('entity-bad-relation');
    toReview(i.id); toReview(p.id); approve(p.id); approve(i.id);
    const now = c.get(i.id) as any;
    expect(refusal(() => c.proposeChange(agent, i.id, now.version, { body, summary: 'x' }, 'Point elsewhere.')).rule).toBe('entity-bad-relation');
  });

  it('allows a relation to itself', () => {
    const r = ent('Person');
    const u = c.update(agent, r.id, r.version, { body: { ...(r.body as any), relations: [rel(r.id, 'manager')] }, summary: 'A person and their manager.' });
    toReview(u.id);
    expect(approve(u.id).status).toBe('approved');
  });

  it('allows approving while a target is in review (DEC-023), and refuses while a target is a draft or sent back', () => {
    const p = ent('Project');
    const i = ent('Invite', [rel(p.id, 'project')]);
    toReview(i.id);
    const e = refusal(() => approve(i.id));
    expect(e.rule).toBe('entity-target-not-approved');
    expect(e.message).toContain(`'project' points to ${p.id}, which is a draft`);
    expect(refusals().map((x) => x.record_id)).toEqual([i.id]);
    toReview(p.id);
    c.review(reviewer, p.id, (c.get(p.id) as any).version, 'reject', 'Not yet.');
    expect(refusal(() => approve(i.id)).message).toContain('sent back');
    c.reopen(reviewer, p.id, (c.get(p.id) as any).version);
    toReview(p.id);
    expect(approve(i.id).status).toBe('approved');
    expect(approve(p.id).status).toBe('approved');
  });
});
