import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, openDb, Refused, type Actor, type Core, type DB } from '../src/index.ts';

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
