import { describe, it, expect, beforeEach } from 'vitest';
import { createCore, createIdentity, createProject, exportFiles, openDb, Refused, type Actor, type Core, type DB } from '../src/index.ts';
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

describe('INV-034: rules about an entity live in promise cards', () => {
  const reviewer: Actor = { id: 'sara', role: 'reviewer', project: 'p' };
  beforeEach(() => createIdentity(db, 'p', reviewer.id, reviewer.role));
  const promise = () => c.create(agent, { kind: 'INV', title: 'Email used once', summary: 'An invite email is used once per project.',
    body: { statement: 'An invite email is used once per open invite in a project.', breaks: 'A second open invite for the same email.' } as any });

  it('refuses a free-text rule stored inside an entity', () => {
    const b = invite(); b.rules = ['email is unique per project'];
    expect(refusal(() => save(b)).rule).toBe('schema-valid');
    const b2 = invite(); b2.properties[1].rule = 'unique per project';
    expect(refusal(() => save(b2)).rule).toBe('schema-valid');
  });

  it('links a promise to an entity property, and refuses a property the entity does not have', () => {
    const e = save(invite()), p = promise();
    expect(c.link(agent, p.id, 'constrains', e.id, 'email')).toEqual({ from: p.id, rel: 'constrains', to: e.id, property: 'email' });
    expect((c.get(e.id) as any).links).toContainEqual({ from: p.id, rel: 'constrains', to: e.id, property: 'email' });
    const bad = refusal(() => c.link(agent, p.id, 'constrains', e.id, 'phone'));
    expect(bad.rule).toBe('constrains-unknown-property');
    expect(bad.message).toContain("no property 'phone'");
  });

  it('constrains goes only from a promise to an entity, and property goes only with constrains', () => {
    const e = save(invite()), p = promise();
    const term = c.create(agent, { kind: 'TERM', title: 'Run', summary: 'One run.', body: { definition: 'One run.' } as any });
    expect(refusal(() => c.link(agent, term.id, 'constrains', e.id)).rule).toBe('constrains-kinds');
    expect(refusal(() => c.link(agent, p.id, 'constrains', term.id)).rule).toBe('constrains-kinds');
    expect(refusal(() => c.link(agent, p.id, 'depends-on', e.id, 'email')).rule).toBe('invalid-input');
    expect(c.link(agent, p.id, 'constrains', e.id)).toEqual({ from: p.id, rel: 'constrains', to: e.id });
  });

  it('the briefing shows an entity with its approved promises', () => {
    const e = save(invite()), p = promise();
    c.link(agent, p.id, 'constrains', e.id, 'email');
    for (const id of [e.id, p.id]) {
      c.submit(agent, id, (c.get(id) as any).version);
      c.review(reviewer, id, (c.get(id) as any).version, 'approve');
    }
    const item = c.briefing('invite email').records.find((r: any) => r.id === e.id) as any;
    expect(item.promises).toEqual([{ id: p.id, title: 'Email used once', statement: 'An invite email is used once per open invite in a project.', property: 'email' }]);
  });

  it('exports a property only when the link names one', () => {
    const e = save(invite()), p = promise(), p2 = promise();
    c.link(agent, p.id, 'constrains', e.id, 'email');
    c.link(agent, p2.id, 'constrains', e.id);
    const files = exportFiles(db, 'p');
    expect(JSON.parse(files.get(`links/${p.id}.constrains.${e.id}.json`)!).property).toBe('email');
    expect(JSON.parse(files.get(`links/${p2.id}.constrains.${e.id}.json`)!)).not.toHaveProperty('property');
  });
});

describe('INV-035: an entity cannot be removed while others point to it', () => {
  const reviewer: Actor = { id: 'sara', role: 'reviewer', project: 'p' };
  beforeEach(() => createIdentity(db, 'p', reviewer.id, reviewer.role));
  const ent = (name: string, relations: any[] = []) => c.create(agent, { kind: 'ENTITY', title: name, summary: `A ${name}.`, body: {
    name, key: ['id'], properties: [{ name: 'id', type: 'id', required: true }], relations } as any });
  const promise = (statement: string) => c.create(agent, { kind: 'INV', title: 'Rule', summary: 'A rule.', body: { statement, breaks: 'It breaks.' } as any });
  const withdraw = (id: string) => c.withdraw(agent, id, (c.get(id) as any).version, 'Not needed.');
  const approve = (id: string) => {
    c.submit(agent, id, (c.get(id) as any).version);
    return c.review(reviewer, id, (c.get(id) as any).version, 'approve');
  };

  it('refuses to withdraw an entity another entity relates to, until that one is withdrawn', () => {
    const p = ent('Project');
    const i = ent('Invite', [{ name: 'project', to: p.id, cardinality: 'many-to-one', required: true }]);
    const e = refusal(() => withdraw(p.id));
    expect(e.rule).toBe('entity-in-use');
    expect(e.message).toContain(i.id);
    withdraw(i.id);
    expect(withdraw(p.id).tags).toContain('withdrawn');
  });

  it('refuses to withdraw an entity a promise constrains, until it is unlinked', () => {
    const i = save(invite()), r = promise('An invite email is used once.');
    c.link(agent, r.id, 'constrains', i.id, 'email');
    expect(refusal(() => withdraw(i.id)).message).toContain(r.id);
    c.unlink(agent, r.id, 'constrains', i.id);
    expect(withdraw(i.id).status).toBe('rejected');
  });

  it('a relation to itself does not block withdrawing', () => {
    const r = ent('Person');
    const u = c.update(agent, r.id, r.version, { body: { ...(r.body as any), relations: [{ name: 'manager', to: r.id, cardinality: 'many-to-one', required: false }] }, summary: 'A person.' });
    expect(withdraw(u.id).status).toBe('rejected');
  });

  it('refuses a change request that renames a property a linked promise still names', () => {
    const i = save(invite()), r = promise('An invite email is used once per project.');
    c.link(agent, r.id, 'constrains', i.id, 'email');
    approve(i.id);
    const body = invite(); body.properties[1].name = 'address';
    const cr = c.proposeChange(agent, i.id, (c.get(i.id) as any).version, { body, summary: 'x' }, 'Rename email.');
    const e = refusal(() => c.review(reviewer, cr.id, cr.version, 'approve'));
    expect(e.rule).toBe('entity-in-use');
    expect(e.message).toContain(`${r.id} (email)`);
    expect(db.select().from(events).all().filter((x) => x.type === 'refused').map((x) => (x.data as any).rule)).toEqual(['entity-in-use']);
    // Changing other properties is fine.
    const keep = invite(); keep.properties[3].description = 'A week after it is made.';
    c.review(reviewer, cr.id, cr.version, 'reject', 'Not now.');
    const cr2 = c.proposeChange(agent, i.id, (c.get(i.id) as any).version, { body: keep, summary: 'x' }, 'Reword.');
    expect(c.review(reviewer, cr2.id, cr2.version, 'approve').status).toBe('approved');
  });
});

describe('SC-036: a property a promise depends on cannot be removed first', () => {
  const reviewer: Actor = { id: 'sara', role: 'reviewer', project: 'p' };
  beforeEach(() => createIdentity(db, 'p', reviewer.id, reviewer.role));
  const approve = (id: string) => {
    c.submit(agent, id, (c.get(id) as any).version);
    return c.review(reviewer, id, (c.get(id) as any).version, 'approve');
  };

  it('refuses removing email while the promise names it, then allows it once the promise changes', () => {
    const i = save(invite());
    const p = c.create(agent, { kind: 'INV', title: 'Email used once', summary: 'An invite email is used once per project.',
      body: { statement: 'An invite email is used once per open invite in a project.', breaks: 'A second open invite for the same email.' } as any });
    c.link(agent, p.id, 'constrains', i.id, 'email');
    approve(i.id); approve(p.id);

    const noEmail = invite(); noEmail.properties.splice(1, 1);
    const cr = c.proposeChange(agent, i.id, (c.get(i.id) as any).version, { body: noEmail, summary: 'An invite without an email.' }, 'Invites are links only.');
    const e = refusal(() => c.review(reviewer, cr.id, cr.version, 'approve'));
    expect(e.rule).toBe('entity-in-use');
    expect(e.message).toContain(p.id);

    // The promise changes through its own approved change request to stop naming email.
    const pv = c.get(p.id) as any;
    const pcr = c.proposeChange(agent, p.id, pv.version, { body: { statement: 'An open invite link is used once.', breaks: 'A link used twice.' }, summary: 'An open invite link is used once.' }, 'Invites are links only.');
    c.review(reviewer, pcr.id, pcr.version, 'approve');

    const before = (c.get(i.id) as any).version;
    expect(c.review(reviewer, cr.id, cr.version, 'approve').status).toBe('approved');
    const after = c.get(i.id) as any;
    expect(after.version).toBe(before + 1);
    expect(after.body.properties.map((x: any) => x.name)).not.toContain('email');
  });
});

describe('SC-035: an entity may point to an entity in review, never to a draft or non-entity', () => {
  const reviewer: Actor = { id: 'sara', role: 'reviewer', project: 'p' };
  beforeEach(() => createIdentity(db, 'p', reviewer.id, reviewer.role));
  const ent = (name: string, relations: any[] = []) => c.create(agent, { kind: 'ENTITY', title: name, summary: `A ${name}.`, body: {
    name, key: ['id'], properties: [{ name: 'id', type: 'id', required: true }], relations } as any });
  const rel = (name: string, to: string, cardinality = 'many-to-one') => ({ name, to, cardinality, required: true });
  const v = (id: string) => (c.get(id) as any).version;
  const submit = (id: string) => c.submit(agent, id, v(id));
  const approve = (id: string) => c.review(reviewer, id, v(id), 'approve');
  const refused = () => db.select().from(events).all().filter((e) => e.type === 'refused').map((e) => (e.data as any).rule);

  /** Invite and Project point to each other and are both in review; Session points to Token, a draft. */
  const given = () => {
    const project = ent('Project'), invite = ent('Invite', [rel('project', project.id)]);
    c.update(agent, project.id, project.version, { body: { ...(project.body as any), relations: [rel('invites', invite.id, 'one-to-many')] }, summary: 'A project.' });
    submit(project.id); submit(invite.id);
    const token = ent('Token'), session = ent('Session', [rel('token', token.id)]);
    submit(session.id);
    return { project: project.id, invite: invite.id, token: token.id, session: session.id };
  };

  it('runs the story: a bad save, a loop approved in any order, a draft target blocked', () => {
    const g = given();
    const term = c.create(agent, { kind: 'TERM', title: 'Run', summary: 'One run.', body: { definition: 'One run.' } as any });
    const inv = c.get(g.invite) as any;
    const bad = refusal(() => c.update(agent, g.invite, inv.version, { body: { ...inv.body, relations: [rel('project', term.id)] }, summary: 'x' }));
    expect(bad.rule).toBe('entity-bad-relation');
    expect(bad.message).toContain(term.id);
    expect(c.get(g.invite)!.status).toBe('in-review');

    expect(approve(g.invite).status).toBe('approved');
    const blocked = refusal(() => approve(g.session));
    expect(blocked.rule).toBe('entity-target-not-approved');
    expect(blocked.message).toContain(`'token' points to ${g.token}, which is a draft`);
    expect(approve(g.project).status).toBe('approved');
    expect(refused()).toEqual(['entity-bad-relation', 'entity-target-not-approved']);
  });

  it('in a second run, sending Project back leaves Invite approved', () => {
    const g = given();
    approve(g.invite);
    c.review(reviewer, g.project, v(g.project), 'reject', 'Not yet.');
    expect(c.get(g.invite)!.status).toBe('approved');
    expect(c.get(g.project)!.status).toBe('rejected');
  });
});
