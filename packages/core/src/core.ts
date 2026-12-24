import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { and, desc, eq, gte, inArray, ne, or, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import * as schema from './schema.ts';
import { projects, records, links, events, identities, runs, invites, grants, grantProjects, shareLinks, buildMarks, wordingRequests, assignments, proposals, proposalRevisions, threads, replies, discussionSeen } from './schema.ts';
import { shareTokenHash } from './share.ts';
import { ADD_KINDS, BUILD_KINDS, diagram as diagramSchema, isHttpsUrl, KINDS, NEED_INFO, WORDING_FIELDS, type BuildState, type WordingType, SHARE_KINDS, SHARE_MAX_DAYS, SHARE_MAX_OPEN, SHARE_PREFIX, glossary as glossarySchema, type Kind, type Role, type ShareLevel, ruleBody } from './kinds.ts';
import { WORKFLOW, YOLO_WORKFLOW } from './skills.ts';
import { entityShapeProblems, type Entity } from './entity.ts';
import { fieldText, fingerprint, isNotAConflict, OPEN_STATES, readConflict, type Conflict, type ConflictState } from './conflict.ts';
import { flowPathProblems, flowShapeProblems, isNewShape, journeySchema, oldFlowSchema, parseRef, readJourney, REF_KINDS, stepName, toJourney } from './flow.ts';
import { ADVICE, allEdges, buildGraph, learnedTag, preferences } from './insight.ts';

export type DB = BetterSQLite3Database<typeof schema>;
export type Rec = typeof records.$inferSelect;
export type Actor = { id: string; role: Role; project: string };
type Op = 'create' | 'update' | 'propose' | 'submit' | 'review' | 'link';

/** A link as callers see it: property only when it names one (INV-034). */
const linkOut = ({ from, rel, to, property }: { from: string; rel: string; to: string; property?: string }) => ({ from, rel, to, ...(property && { property }) });

export class Refused extends Error {
  rule: string;
  status: number;
  constructor(rule: string, reason: string, status = 403) {
    super(reason);
    this.rule = rule;
    this.status = status;
  }
}
const refuse = (rule: string, reason: string, status = 403): never => { throw new Refused(rule, reason, status); };

export function openDb(path = ':memory:'): DB {
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  const db = drizzle(sqlite, { schema });
  // ../drizzle from src/ in the repo; ./drizzle next to the bundled CLI (dist/main.js).
  const migrationsFolder = ['../drizzle', './drizzle'].map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) => existsSync(p))!;
  migrate(db, { migrationsFolder });
  return db;
}

const now = () => new Date().toISOString();
// Review order for the deck: the words and promises a module is built from come before the module that sums them up.
const LEAVES = ['TERM', 'ENTITY', 'INV', 'SC', 'SM', 'FLOW', 'DEC', 'GAP', 'CONFLICT'];
const leafRank = (kind: string) => (kind === 'MOD' ? 99 : LEAVES.includes(kind) ? LEAVES.indexOf(kind) : LEAVES.length);
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
/** Records branch only: never the repo default branch (sync refuses that too). */
export const RECORDS_BRANCH = /^speckeel\/[\w.-]+$/;
const pick = (o: unknown, path: string) => path.split('.').reduce<any>((v, k) => v?.[k], o);

export type CreateInput = {
  kind: Kind; title: string; summary?: string; explain?: string; body: Record<string, unknown>;
  scope?: 'v1' | 'later'; source?: string; tags?: string[]; glossary?: Rec['glossary']; diagram?: string;
};
export type Fields = Partial<Pick<Rec, 'title' | 'summary' | 'explain' | 'body' | 'scope' | 'source' | 'tags' | 'glossary' | 'diagram'>>;
export type WordingRequest = Omit<typeof wordingRequests.$inferSelect, 'project_id' | 'state'> & { state: 'open' | 'answered' | 'done' | 'declined' | 'cancelled' | 'outdated' };

export function createProject(db: DB, id: string, name = id) {
  db.insert(projects).values({ id, name, created_at: now() }).onConflictDoNothing().run();
  return { id, name };
}

export const hasProject = (db: DB, id: string) => !!db.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).get();

type EventRow = Omit<typeof events.$inferInsert, 'at' | 'id' | 'project_id'>;
/** Appends one event to a project's timeline, inside the caller's transaction when there is one. */
export function logEvent(tx: DB, project: string, e: EventRow) {
  const { n } = tx.select({ n: sql<number>`coalesce(max(${events.id}), 0)` }).from(events).where(eq(events.project_id, project)).get()!;
  tx.insert(events).values({ project_id: project, id: n + 1, at: now(), ...e }).run();
}

// ---- MOD-016: yolo mode. One switch per agent identity per project; review() reads it (INV-045). ----
const identityRow = (db: DB, project: string, id: string) =>
  db.select().from(identities).where(and(eq(identities.project_id, project), eq(identities.id, id))).get();
/** The connections that let this agent into this project now: the person who made each may still connect agents here. */
const agentConnections = (db: DB, project: string, id: string) =>
  db.select({ client: grants.client_name, login: grants.login }).from(grantProjects).innerJoin(grants, eq(grants.id, grantProjects.grant_id))
    .where(and(eq(grantProjects.project_id, project), eq(grantProjects.identity_id, id))).all().filter((g) => mayConnect(db, g.login, project));
/** GAP-005: an agent has access with a token of its own or through a connection that covers this project. */
const hasAccess = (db: DB, project: string, i: { id: string; token_hash: string | null }) => i.token_hash !== null || agentConnections(db, project, i.id).length > 0;
/** SM-012, INV-044: turns one agent's switch off and logs why. Nothing happens when it is already off. */
function yoloOff(db: DB, project: string, id: string, by: string, cause: string) {
  if (!identityRow(db, project, id)?.yolo) return;
  db.transaction((tx) => {
    tx.update(identities).set({ yolo: false, yolo_by: by, yolo_at: now() }).where(and(eq(identities.project_id, project), eq(identities.id, id))).run();
    logEvent(tx as DB, project, { actor: by, type: 'yolo-off', reason: `${id} (${cause})`, data: { agent: id, cause } });
  });
}
/** INV-044: after a person's role changes, agents they connected may have lost their way in; their switches go off. */
function settleYolo(db: DB, project: string, by: string) {
  for (const i of db.select().from(identities).where(and(eq(identities.project_id, project), eq(identities.yolo, true))).all())
    if (!hasAccess(db, project, i)) yoloOff(db, project, i.id, by, 'the person who connected it can no longer connect agents');
}

/** Creates (or re-keys) an identity in a project and returns its token once. */
export function createIdentity(db: DB, project: string, id: string, role: Role, token = `sk_${randomBytes(24).toString('base64url')}`, github?: string, by = 'speckeel') {
  const github_login = github?.toLowerCase();
  // INV-044: a different token or role is a new start, so yolo mode goes off. A restart that re-applies the same token changes nothing.
  const old = identityRow(db, project, id);
  if (old?.yolo && old.role !== role) yoloOff(db, project, id, by, `its role changed to ${role}`);
  else if (old?.yolo && old.token_hash !== hashToken(token)) yoloOff(db, project, id, by, 'it was given a new token');
  db.insert(identities).values({ project_id: project, id, role, token_hash: hashToken(token), github_login, created_at: now() })
    .onConflictDoUpdate({ target: [identities.project_id, identities.id], set: { role, token_hash: hashToken(token), ...(github_login ? { github_login } : {}) } }).run();
  settleYolo(db, project, by);
  return { id, role, token };
}

/** The identities a GitHub login maps to: at most one per project. */
export function githubIdentities(db: DB, login: string) {
  return db.select({ project: identities.project_id, id: identities.id, role: identities.role, name: projects.name, repo: projects.repo, connected: projects.connected,
    pending: sql<number>`(select count(*) from records r where r.project_id = ${identities.project_id} and r.status = 'in-review')` })
    .from(identities).innerJoin(projects, eq(projects.id, identities.project_id))
    .where(eq(identities.github_login, login.toLowerCase())).all();
}

/** Signed-in web user: the identity their GitHub login has in the chosen project. */
export function authenticateGithub(db: DB, login: string, project: string): Actor | undefined {
  const row = githubIdentities(db, login).find((i) => i.project === project);
  return row && { id: row.id, role: row.role as Role, project: row.project };
}

/**
 * People sign in with GitHub or, when invited by email, with that email. Either way the identity's github_login column holds
 * what they sign in as: a GitHub login, or an email (GitHub logins never contain "@").
 */
export const isEmail = (login: string) => login.includes('@');

/** An invite's project, role and who sent it, if the code is live (unused, not expired). */
export function inviteInfo(db: DB, code: string) {
  const i = db.select().from(invites).where(eq(invites.code, hashToken(code))).get();
  if (!i || i.used_by || i.expires_at < now()) refuse('invite-expired', 'This invite was used or has expired. Ask the person who sent it for a new one.', 404);
  const p = db.select().from(projects).where(eq(projects.id, i!.project_id)).get()!;
  return { project: p.id, name: p.name, role: i!.role as Role, invited_by: i!.created_by, email: i!.email };
}

/** Someone opens an invite: they join the project with its role (a member keeps their role) and the code is spent. */
export function acceptInvite(db: DB, code: string, login: string) {
  const i = inviteInfo(db, code);
  const user = login.toLowerCase();
  db.transaction((tx) => {
    tx.update(invites).set({ used_by: user, used_at: now() }).where(eq(invites.code, hashToken(code))).run();
    if (!githubIdentities(tx as DB, user).some((m) => m.project === i.project)) createIdentity(tx as DB, i.project, user, i.role, undefined, user);
  });
  createCore(db, i.project).external(user, 'invite-accepted', `${user} joined as ${i.role}`, null);
  return { project: i.project, role: i.role };
}

/** Owners of the home project (env SPECKEEL_PROJECT on the hosted server) administer the server. */
const isAdmin = (a: Actor) => a.role === 'owner' && !!process.env.SPECKEEL_PROJECT && a.project === process.env.SPECKEEL_PROJECT;

export type ProjectCard = { project: string; name: string; repo: string | null };

const mayConnect = (db: DB, login: string, project: string) => {
  const role = authenticateGithub(db, login, project)?.role;
  return role === 'owner' || role === 'reviewer';
};

const grantByHash = (db: DB, tokenHash: string) => {
  const g = db.select().from(grants).where(eq(grants.token_hash, tokenHash)).get();
  if (!g) return;
  const rows = db.select({
    project: grantProjects.project_id, name: projects.name, repo: projects.repo, identity_id: grantProjects.identity_id,
  }).from(grantProjects).innerJoin(projects, eq(projects.id, grantProjects.project_id)).where(eq(grantProjects.grant_id, g.id)).all();
  return { ...g, allowed: rows.filter((r) => mayConnect(db, g.login, r.project)) };
};

/** Removes a connection. The agents it carried lose yolo mode in every project it covered (INV-044). */
const dropGrant = (db: DB, id: string, by: string, cause: string) => {
  for (const r of db.select().from(grantProjects).where(eq(grantProjects.grant_id, id)).all()) yoloOff(db, r.project_id, r.identity_id, by, cause);
  db.delete(grantProjects).where(eq(grantProjects.grant_id, id)).run();
  db.delete(grants).where(eq(grants.id, id)).run();
};

/** An agent identity with no token of its own: the grant is the credential. */
const ensureAgent = (db: DB, project: string, id: string) => {
  const row = identityRow(db, project, id);
  if (row?.role && row.role !== 'agent') refuse('exists', `${id} is already a ${row.role} in ${project}`, 409);
  if (!row) db.insert(identities).values({ project_id: project, id, role: 'agent', token_hash: null, created_at: now() }).run();
};

/** Projects a bearer token may work in. Undefined when the token is unknown. */
export function listProjects(db: DB, token: string): ProjectCard[] | undefined {
  const hash = hashToken(token);
  const ident = db.select().from(identities).where(eq(identities.token_hash, hash)).get();
  if (ident) {
    const p = db.select().from(projects).where(eq(projects.id, ident.project_id)).get();
    return p ? [{ project: p.id, name: p.name, repo: p.repo }] : [];
  }
  const g = grantByHash(db, hash);
  return g && g.allowed.map(({ project, name, repo }) => ({ project, name, repo }));
}

/**
 * Who a token acts as. A personal token is one identity in one project.
 * A grant with one project uses that project. A grant with several requires `project`.
 */
export function resolveActor(db: DB, token: string, project?: string): Actor | undefined {
  const hash = hashToken(token);
  const ident = db.select().from(identities).where(eq(identities.token_hash, hash)).get();
  if (ident) return !project || project === ident.project_id ? { id: ident.id, role: ident.role as Role, project: ident.project_id } : undefined;
  const g = grantByHash(db, hash);
  if (!g) return undefined;
  const names = g.allowed.map((p) => p.project).join(', ') || 'no projects';
  const only = g.allowed.length === 1 ? g.allowed[0].project : undefined;
  const asked = project || only || refuse('project-required', `This connection covers ${names}. Name one with project.`, 400);
  const row = g.allowed.find((p) => p.project === asked) ?? refuse('project-required', `This connection does not cover ${asked}. It covers ${names}.`, 400);
  return { id: row.identity_id, role: 'agent', project: row.project };
}

export function authenticate(db: DB, token: string, project?: string): Actor | undefined {
  try { return resolveActor(db, token, project); } catch (e) { if (e instanceof Refused) return undefined; throw e; }
}

/** Revokes a personal token or a whole agent connection. GitHub sign-in is unaffected. */
export function revokeToken(db: DB, token: string) {
  const hash = hashToken(token);
  const mine = db.select().from(identities).where(eq(identities.token_hash, hash)).get();
  if (mine) yoloOff(db, mine.project_id, mine.id, mine.id, 'its token was revoked');
  const ident = db.update(identities).set({ token_hash: null }).where(eq(identities.token_hash, hash)).run().changes > 0;
  const g = db.select().from(grants).where(eq(grants.token_hash, hash)).get();
  if (!g) return ident;
  dropGrant(db, g.id, g.login, 'its connection was revoked');
  return true;
}

/** Mints one connection covering every checked project, replacing an older connection from the same app. */
export function issueGrant(db: DB, spec: { login: string; clientName: string; clientId: string; identityId: string; projects: string[] }) {
  const login = spec.login.toLowerCase();
  const ids = [...new Set(spec.projects)];
  if (!ids.length) refuse('invalid-input', 'Choose at least one project', 400);
  for (const project of ids) if (!mayConnect(db, login, project)) refuse('owner-or-reviewer', 'Only an owner or reviewer of that project can connect an agent to it');
  const token = `sk_${randomBytes(24).toString('base64url')}`;
  const id = randomBytes(8).toString('base64url');
  db.transaction((tx) => {
    const d = tx as DB;
    for (const old of d.select().from(grants).where(and(eq(grants.login, login), eq(grants.client_id, spec.clientId))).all()) dropGrant(d, old.id, login, 'it signed in again');
    // INV-044: a new sign-in always starts with yolo mode off, also where the identity was already there another way.
    for (const project of ids) { ensureAgent(d, project, spec.identityId); yoloOff(d, project, spec.identityId, login, 'it signed in again'); }
    d.insert(grants).values({ id, token_hash: hashToken(token), login, client_name: spec.clientName, client_id: spec.clientId, created_at: now() }).run();
    for (const project of ids) d.insert(grantProjects).values({ grant_id: id, project_id: project, identity_id: spec.identityId }).run();
  });
  for (const project of ids) createCore(db, project).external(login, 'agent-connected', `${spec.clientName} as ${spec.identityId}`, { client: spec.clientName, identity: spec.identityId });
  return { id, token };
}

/** The signed-in person's agent connections, and the projects they may add. */
export function grantConnections(db: DB, login: string) {
  const user = login.toLowerCase();
  const available = githubIdentities(db, user).filter((i) => i.role === 'owner' || i.role === 'reviewer').map(({ project, name, repo }) => ({ project, name, repo }));
  const connections = db.select().from(grants).where(eq(grants.login, user)).all().map((g) => ({
    id: g.id, client: g.client_name,
    projects: db.select().from(grantProjects).where(eq(grantProjects.grant_id, g.id)).all().map((r) => r.project_id),
  }));
  return { available, connections };
}

/** Changes which projects an existing connection covers. An empty list disconnects it. The token stays the same. */
export function setGrantProjects(db: DB, login: string, grantId: string, projectIds: string[]) {
  const user = login.toLowerCase();
  const g = db.select().from(grants).where(and(eq(grants.id, grantId), eq(grants.login, user))).get()
    ?? refuse('not-found', 'That connection does not exist', 404);
  const ids = [...new Set(projectIds)];
  for (const project of ids) if (!mayConnect(db, user, project)) refuse('owner-or-reviewer', 'Only an owner or reviewer of that project can connect an agent to it');
  const existing = db.select().from(grantProjects).where(eq(grantProjects.grant_id, g.id)).all();
  const identityId = existing[0]?.identity_id ?? refuse('not-found', 'That connection has no agent', 404);
  const prev = existing.map((r) => r.project_id);
  if (!ids.length) {
    dropGrant(db, g.id, user, 'it was disconnected');
    for (const project of prev) createCore(db, project).external(user, 'agent-disconnected', g.client_name, { client: g.client_name });
    return { id: g.id, client: g.client_name, projects: [] as string[] };
  }
  db.transaction((tx) => {
    const d = tx as DB;
    d.delete(grantProjects).where(eq(grantProjects.grant_id, g.id)).run();
    for (const r of existing) if (!ids.includes(r.project_id)) yoloOff(d, r.project_id, r.identity_id, user, 'its connection stopped covering this project');
    for (const project of ids) ensureAgent(d, project, identityId);
    // INV-044: a project added to the connection starts with yolo mode off, even when the agent was there before.
    for (const project of ids) if (!prev.includes(project)) yoloOff(d, project, identityId, user, 'its connection was added to this project again');
    for (const project of ids) d.insert(grantProjects).values({ grant_id: g.id, project_id: project, identity_id: identityId }).run();
  });
  for (const project of ids.filter((p) => !prev.includes(p))) createCore(db, project).external(user, 'agent-connected', `${g.client_name} as ${identityId}`, { client: g.client_name, identity: identityId });
  for (const project of prev.filter((p) => !ids.includes(p))) createCore(db, project).external(user, 'agent-disconnected', g.client_name, { client: g.client_name });
  return { id: g.id, client: g.client_name, projects: ids };
}

/** Everything a project can do. Every query is scoped to `project`. */
export function createCore(db: DB, project: string) {
  if (!db.select().from(projects).where(eq(projects.id, project)).get()) refuse('not-found', `Project ${project} does not exist`, 404);
  const inRecords = eq(records.project_id, project);
  const connectionProjects = () => {
    const p = db.select().from(projects).where(eq(projects.id, project)).get()!;
    return [{ project: p.id, name: p.name, repo: p.repo }];
  };
  const get = (id: string) => db.select().from(records).where(and(inRecords, eq(records.id, id))).get();
  const must = (id: string) => get(id) ?? refuse('not-found', `${id} does not exist`, 404);

  const isHuman = (role: string | undefined) => role === 'owner' || role === 'reviewer';
  // The role an identity holds in this project now (GAP-004: feedback trusts only owners' and reviewers' revisit comments).
  const roleOf = (id: string) => db.select({ role: identities.role }).from(identities)
    .where(and(eq(identities.project_id, project), eq(identities.id, id))).get()?.role;
  const ownerOnly = (a: Actor, what: string) => a.role !== 'owner' && refuse('owner-only', `Only an owner ${what}`);
  const canWrite = (a: Actor) => a.role === 'reader' && refuse('readers-read-only', 'Readers can read and comment only');
  const rulesOwnerOnly = (a: Actor, kind: string) =>
    kind === 'RULE' && a.role !== 'owner' && refuse('rules-owner-only', 'Only the owner edits RULE records');
  const checkVersion = (r: Rec, v: number) =>
    r.version !== v && refuse('stale-version', `${r.id} is at version ${r.version}, you sent ${v}; re-read it and retry`, 409);
  const validBody = (kind: string, body: unknown) => {
    // A journey is checked against the shape it is written in, so the error names the right fields.
    const schemaFor = kind === 'FLOW' ? (isNewShape(body) ? journeySchema : oldFlowSchema)
      : KINDS[kind as Kind] ?? refuse('schema-valid', `Unknown kind ${kind}`, 400);
    const r = schemaFor.safeParse(body);
    if (!r.success) refuse('schema-valid', `${kind} body invalid: ${z.prettifyError(r.error)}`, 400);
    const out = r.data as Record<string, unknown>;
    if (kind === 'ENTITY') {
      // INV-032: names are unique, types are on the list, the key names real properties, limits and defaults fit their type.
      const problems = entityShapeProblems(out as Entity);
      if (problems.length) refuse('entity-shape', `Entity shape: ${problems.join('; ')}`, 400);
    }
    if (kind === 'FLOW') {
      // INV-028: every step has a known actor and known next steps, and every branch says when.
      const j = toJourney(out);
      const problems = flowShapeProblems(j);
      if (problems.length) refuse('flow-shape', `Journey shape: ${problems.join('; ')}`, 400);
      // INV-030: every ref names an SC, SM or REQ card in this project, and a life cycle move is a real move of that SM now.
      for (const st of j.steps) for (const ref of st.refs) {
        const p = parseRef(ref);
        const card = p && get(p.id);
        const bad = !p ? 'is not a card id or SM-id:from>to'
          : !REF_KINDS.includes(p.kind) ? 'is not a story (SC), life cycle (SM) or target (REQ)'
          : !card ? 'does not exist in this project'
          : p.move && (p.kind !== 'SM' || !((card.body as { transitions?: { from: string; to: string }[] }).transitions ?? [])
            .some((x) => x.from === p.move!.from && x.to === p.move!.to)) ? `is not a move of ${p.id}: it has no transition from ${p.move.from} to ${p.move.to}`
          : '';
        if (bad) refuse('flow-bad-ref', `Step ${stepName(st)} ref '${ref}' ${bad}`, 400);
      }
      // DEC-017 (one shape): a body written in the old shape is saved as the journey it reads as.
      return j as Record<string, unknown>;
    }
    return out;
  };
  const validGlossary = (g: unknown) => {
    const r = glossarySchema.safeParse(g);
    return r.success ? r.data : refuse('schema-valid', `glossary invalid: ${z.prettifyError(r.error)}`, 400);
  };
  // DEC-031: a diagram is Mermaid text the app draws; one that does not look like Mermaid is refused (SC-045).
  const validDiagram = (d: unknown) => {
    const r = diagramSchema.safeParse(d);
    return r.success ? r.data : refuse('invalid-diagram', `diagram invalid: ${z.prettifyError(r.error)}`, 400);
  };
  // ---- MOD-011: conflicts ----
  type DecOption = { id: string; label: string; must_change?: string[] };
  /** The choice card that decides a conflict: a DEC linked derived-from it, newest first, withdrawn ones last. */
  const choiceOf = (conflictId: string) => db.select().from(links).where(and(eq(links.project_id, project), eq(links.rel, 'derived-from'), eq(links.to, conflictId))).all()
    .map((l) => get(l.from)).filter((r): r is Rec => r?.kind === 'DEC')
    .sort((x, y) => Number(x.tags.includes('withdrawn')) - Number(y.tags.includes('withdrawn')) || y.id.localeCompare(x.id, 'en', { numeric: true }))[0];
  /** The conflict a choice card decides, if it decides one. */
  const conflictOfChoice = (decId: string) => db.select().from(links).where(and(eq(links.project_id, project), eq(links.rel, 'derived-from'), eq(links.from, decId))).all()
    .map((l) => get(l.to)).find((r): r is Rec => r?.kind === 'CONFLICT');
  const chosenOption = (dec: Rec) => (dec.body.options as DecOption[]).find((o) => o.id === dec.body.chosen);
  /** INV-026: the must-change cards that still have no approved follow-up change naming this conflict. */
  function followUpsLeft(conflictId: string, mustChange: string[]) {
    const done = new Set(db.select().from(records).where(and(inRecords, eq(records.kind, 'CR'), eq(records.status, 'approved'))).all()
      .filter((cr) => (cr.body as { conflict?: string }).conflict === conflictId).map((cr) => (cr.body as { target: string }).target));
    return mustChange.filter((id) => !done.has(id));
  }
  /** SM-010, worked out on each read from the conflict card, its choice and the cards it names. */
  function conflictState(r: Rec): ConflictState {
    if (r.status === 'rejected' && r.tags.includes('dismissed')) return 'dismissed';
    if (r.status === 'rejected' && r.tags.includes('withdrawn')) return r.tags.includes('fixed-elsewhere') ? 'resolved' : 'withdrawn';
    const dec = choiceOf(r.id);
    const opt = dec?.status === 'approved' ? chosenOption(dec) : undefined;
    if (opt) {
      if (isNotAConflict(opt)) return 'dismissed';
      return followUpsLeft(r.id, opt.must_change ?? []).length ? 'fixing' : 'resolved';
    }
    const c = readConflict(r.body);
    return c?.clash_points.some((p) => get(p.record)?.version !== p.version) ? 'outdated' : 'reported';
  }
  const conflictRefused = (a: Actor, rule: string, reason: string, recordId: string | null, data: Record<string, unknown> = {}): never => {
    event(db, { actor: a.id, type: 'refused', record_id: recordId, reason, data: { rule, ...data } });
    return refuse(rule, reason, rule.startsWith('duplicate') || rule.startsWith('dismissed') ? 409 : 400);
  };
  /**
   * INV-022: every clash point names an approved card, at its current version, quoting the named field word for word.
   * INV-024: no other conflict with the same fingerprint is open, or was dismissed with every card still at that version.
   */
  function checkConflict(a: Actor, body: Conflict, self?: string) {
    body.clash_points.forEach((p, i) => {
      const at = `Clash point ${i + 1} (${p.record} ${p.field})`;
      const t = get(p.record);
      if (!t || t.status !== 'approved' || t.kind === 'CONFLICT')
        conflictRefused(a, 'conflict-not-approved', `${at}: ${!t ? `${p.record} does not exist in this project` : t.kind === 'CONFLICT' ? `${p.record} is a conflict` : `${p.record} is ${t.status}, not approved`}`, self ?? null, { clash_point: i + 1 });
      if (t!.version !== p.version)
        conflictRefused(a, 'conflict-stale-version', `${at}: ${p.record} is at version ${t!.version}, not ${p.version}; read it again`, self ?? null, { clash_point: i + 1 });
      const text = fieldText(t as unknown as Record<string, unknown>, p.field);
      if (text === undefined || !text.includes(p.quote))
        conflictRefused(a, 'conflict-quote-mismatch', `${at}: ${text === undefined ? `${p.record} has no field ${p.field}` : `the quote is not word for word in ${p.field} at version ${p.version}`}`, self ?? null, { clash_point: i + 1 });
    });
    const fp = fingerprint(body);
    for (const o of db.select().from(records).where(and(inRecords, eq(records.kind, 'CONFLICT'))).all()) {
      if (o.id === self) continue;
      const oc = readConflict(o.body);
      if (!oc || fingerprint(oc) !== fp) continue;
      const st = conflictState(o);
      if (OPEN_STATES.includes(st)) conflictRefused(a, 'duplicate-conflict', `${o.id} already reports this conflict and is ${st}`, o.id, { existing: o.id });
      if (st === 'dismissed') {
        const was = new Map(oc.clash_points.map((p) => [`${p.record}:${p.field}`, p.version]));
        if (body.clash_points.every((p) => was.get(`${p.record}:${p.field}`) === p.version))
          conflictRefused(a, 'dismissed-conflict', `${o.id} was dismissed as not a conflict, and none of its cards has changed since`, o.id, { existing: o.id });
      }
    }
  }
  /** INV-025: cards whose approval decides or closes a conflict. */
  const decidesConflict = (r: Rec) => r.kind === 'CONFLICT' || (r.kind === 'DEC' && !!conflictOfChoice(r.id)) || (r.kind === 'CR' && !!(r.body as { conflict?: string }).conflict);
  // INV-033: every relation names an ENTITY in this project (a relation to itself is allowed). Logged, then refused.
  const entityRelations = (a: Actor, body: unknown, self: string) => {
    for (const rel of (body as Entity).relations ?? []) {
      if (rel.to === self) continue;
      const t = get(rel.to);
      const why = !t ? `does not exist in this project` : t.kind !== 'ENTITY' ? `is a ${t.kind}, not an entity` : '';
      if (why) {
        const reason = `Relation '${rel.name}' points to ${rel.to}, which ${why}`;
        event(db, { actor: a.id, type: 'refused', record_id: get(self) ? self : null, reason, data: { rule: 'entity-bad-relation', target: rel.to } });
        refuse('entity-bad-relation', reason, 400);
      }
    }
  };
  // INV-033 and DEC-023: approving an entity needs every entity it points to in review or approved, itself aside.
  const entityTargetsReady = (a: Actor, id: string, body: unknown) => {
    for (const rel of (body as Entity).relations ?? []) {
      if (rel.to === id) continue;
      const t = get(rel.to);
      if (t && (t.status === 'draft' || t.status === 'rejected')) {
        const reason = `Relation '${rel.name}' points to ${rel.to}, which is ${t.status === 'draft' ? 'a draft' : 'sent back'}: submit it for review first`;
        event(db, { actor: a.id, type: 'refused', record_id: id, reason, data: { rule: 'entity-target-not-approved', target: rel.to } });
        refuse('entity-target-not-approved', `${id}: ${reason}`, 400);
      }
    }
  };
  // INV-035: what still points at an entity, or at some of its properties. Withdrawn cards no longer count.
  const live = (id: string) => { const x = get(id); return x && !x.tags.includes('withdrawn') ? x : undefined; };
  const entityUsers = (id: string) => {
    const others = db.select().from(records).where(and(inRecords, eq(records.kind, 'ENTITY'))).all()
      .filter((e) => e.id !== id && !e.tags.includes('withdrawn') && ((e.body as Entity).relations ?? []).some((x) => x.to === id)).map((e) => e.id);
    const promises = db.select().from(links).where(and(eq(links.project_id, project), eq(links.rel, 'constrains'), eq(links.to, id))).all()
      .filter((l) => live(l.from)).map((l) => l.from);
    return [...new Set([...others, ...promises])];
  };
  // A promise still names a property when its link names it and its own words still mention it (SC-036: change the promise, then remove).
  const promisesNaming = (id: string, gone: string[]) => db.select().from(links)
    .where(and(eq(links.project_id, project), eq(links.rel, 'constrains'), eq(links.to, id))).all()
    .flatMap((l) => {
      const p = live(l.from);
      if (!p || !gone.includes(l.property)) return [];
      const words = JSON.stringify(p.body).toLowerCase();
      return new RegExp(`\\b${l.property.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(words) ? [`${p.id} (${l.property})`] : [];
    });
  const inUse = (a: Actor, id: string, users: string[], what: string) => {
    if (!users.length) return;
    const reason = `${what} while ${users.join(', ')} still ${users.length === 1 ? 'points' : 'point'} to it`;
    event(db, { actor: a.id, type: 'refused', record_id: id, reason, data: { rule: 'entity-in-use', cards: users } });
    refuse('entity-in-use', `${id}: ${reason}`, 409);
  };
  const checkFields = (kind: string, f: Fields) => {
    if (f.body !== undefined) f.body = validBody(kind, f.body);
    if (f.glossary !== undefined) f.glossary = validGlossary(f.glossary);
    if (f.diagram !== undefined) f.diagram = validDiagram(f.diagram);
  };
  // SC-041: a draft a person added in the app keeps empty details until an agent fills them; any draft whose body does not match its kind needs details.
  const detailsNeeded = (r: Pick<Rec, 'kind' | 'status' | 'body'>) => r.status === 'draft' && !(KINDS[r.kind as Kind]?.safeParse(r.body).success ?? true);
  /** Send-back tags plus "Need more info" asks: a list of asks always carries the Need more info tag. */
  const askTags = (tags: string[], asks: string[]) => (asks.length && !tags.includes(NEED_INFO) ? [...tags, NEED_INFO] : tags);
  const staleSummary = (a: Actor, f: Fields, confirmed?: boolean) =>
    a.role === 'agent' && f.body !== undefined && f.summary === undefined && !confirmed &&
    refuse('summary-stale', 'You changed body: send an updated summary, or summary_confirmed: true if it still holds');

  const event = (tx: DB, e: EventRow) => logEvent(tx, project, e);

  // ---- MOD-016: yolo mode ----
  /** INV-045: an agent reviews only while its own switch is on in this project, read from the database at that moment. */
  function agentMayReview(tx: DB, a: Actor, r: Rec) {
    const row = identityRow(tx, project, a.id);
    if (row?.role === 'agent' && row.yolo) return;
    // INV-025: cards that decide or close a conflict name that in the refusal.
    refuse(decidesConflict(r) ? 'agents-cannot-decide' : 'agents-cannot-approve',
      'Yolo mode is off for this agent in this project. An owner can turn it on in Project settings.');
  }
  /** A learned style card. Agents may edit a card's source, so who wrote it counts too: SpecKeel itself writes these. */
  const learnedStyle = (r: Rec | undefined) => r?.kind === 'SKILL' && (r.source === 'learned' || r.created_by === 'speckeel');
  /** INV-047: rules, learned styles and changes to either wait for a person, whatever the switch says. */
  function yoloCovers(r: Rec) {
    const card = r.kind === 'CR' ? get((r.body as { target: string }).target) : r;
    const what = r.kind === 'CR' ? 'a change to ' : '';
    if (card?.kind === 'RULE') refuse('yolo-not-covered', `${r.id} is ${what}a custom rule: rules limit agents, so a person reviews it`);
    if (learnedStyle(card)) refuse('yolo-not-covered', `${r.id} is ${what}a learned style: it says what people prefer, so a person reviews it`);
  }

  // Custom RULE records: evaluated before any write, outside the transaction so a refusal is still logged.
  function applyRules(op: Op, a: Actor, rec: Rec) {
    const fired: Rec[] = [];
    const rules = db.select().from(records).where(and(inRecords, eq(records.kind, 'RULE'), eq(records.status, 'approved'))).all();
    for (const r of rules) {
      const { when: w, effect, message } = ruleBody.parse(r.body);
      const hit = (!w.op || w.op === op) && (!w.kind || w.kind === rec.kind) && (!w.status || w.status === rec.status) &&
        (!w.tag || rec.tags.includes(w.tag)) && (!w.actor_role || w.actor_role === a.role) &&
        (!w.field || (w.equals === undefined ? pick(rec, w.field) !== undefined : isDeepStrictEqual(pick(rec, w.field), w.equals)));
      if (!hit) continue;
      if (effect === 'refuse') {
        event(db, { actor: a.id, type: 'rule-fired', record_id: rec.id, reason: message, data: { rule: r.id, effect, op } });
        refuse(r.id, message);
      }
      fired.push(r);
    }
    return fired;
  }

  // The single write path: rules, then one transaction that saves records and appends events.
  function commit(op: Op, a: Actor, saves: { rec: Rec; isNew?: boolean; from?: number; type?: string; reason?: string; data?: unknown; then?: (tx: DB) => void }[]) {
    const plans = saves.map((s) => {
      const fired = applyRules(op, a, s.rec);
      if (fired.some((r) => (r.body as any).effect === 'require-review') && s.rec.status === 'draft') s.rec.status = 'in-review';
      return { ...s, fired };
    });
    db.transaction((tx) => {
      // INV-045: read again in the step that saves, so a switch turned off a moment ago stops this review.
      if (op === 'review' && a.role === 'agent') agentMayReview(tx as DB, a, saves[0].rec);
      for (const p of plans) {
        const changes = p.isNew ? null : fieldChanges(must(p.rec.id), p.rec);
        if (changes) p.data = { ...(p.data as object), changes };
        if (p.isNew) tx.insert(records).values(p.rec).run();
        else tx.update(records).set(p.rec).where(and(inRecords, eq(records.id, p.rec.id))).run();
        event(tx as DB, {
          actor: a.id, type: p.type ?? op, record_id: p.rec.id, from_version: p.from ?? null,
          to_version: p.rec.version, reason: p.reason ?? '', data: p.data ?? null,
        });
        for (const r of p.fired) {
          const { effect, message } = r.body as any;
          event(tx as DB, { actor: a.id, type: 'rule-fired', record_id: p.rec.id, reason: message, data: { rule: r.id, effect, op } });
        }
        if (p.rec.kind === 'FLOW' || p.rec.kind === 'CONFLICT') syncInvolves(tx as DB, a, p.rec);
        p.then?.(tx as DB);
      }
    });
    return saves.map((s) => s.rec);
  }

  /** INV-030: a journey's 'involves' links match the cards its steps point to, after every save. */
  function syncInvolves(tx: DB, a: Actor, rec: Rec) {
    // A journey involves the cards its steps point to (INV-030); a conflict involves the cards it quotes (SKILL-001).
    const j = rec.kind === 'FLOW' ? readJourney(rec.body) : undefined;
    const c = rec.kind === 'CONFLICT' ? readConflict(rec.body) : undefined;
    if (!j && !c) return;
    const want = new Set(j ? j.steps.flatMap((x) => x.refs.map((r) => parseRef(r)?.id).filter((id): id is string => !!id)) : c!.clash_points.map((p) => p.record));
    const mine = and(eq(links.project_id, project), eq(links.from, rec.id), eq(links.rel, 'involves'));
    const have = new Set(tx.select({ to: links.to }).from(links).where(mine).all().map((l) => l.to));
    for (const to of have) if (!want.has(to)) {
      tx.delete(links).where(and(mine, eq(links.to, to))).run();
      event(tx, { actor: a.id, type: 'unlink', record_id: rec.id, data: { rel: 'involves', to } });
    }
    for (const to of want) if (!have.has(to)) {
      tx.insert(links).values({ project_id: project, from: rec.id, rel: 'involves', to, created_by: a.id, created_at: now() }).onConflictDoNothing().run();
      event(tx, { actor: a.id, type: 'link', record_id: rec.id, data: { rel: 'involves', to } });
    }
  }

  function nextId(kind: string) {
    const n = db.select({ id: records.id }).from(records).where(and(inRecords, eq(records.kind, kind))).all()
      .reduce((m, r) => Math.max(m, Number(r.id.split('-').pop())), 0);
    return `${kind}-${String(n + 1).padStart(3, '0')}`;
  }

  // Before/after of the content fields an update touched, kept in the event so history can show a version diff.
  const fieldChanges = (before: Rec, after: Rec) => {
    const changes = Object.fromEntries((['title', 'summary', 'explain', 'body', 'scope', 'source', 'tags', 'glossary', 'diagram'] as const)
      .filter((k) => !isDeepStrictEqual(before[k], after[k])).map((k) => [k, [before[k], after[k]]]));
    return Object.keys(changes).length ? changes : null;
  };

  const bump = (r: Rec, a: Actor | null, patch: Partial<Rec>): Rec =>
    ({ ...r, ...patch, version: r.version + 1, updated_at: now(), ...(a ? { updated_by: a.id } : {}) });

  // ---- MOD-010: discussions on choice cards ----
  type Assignment = typeof assignments.$inferSelect;
  type Proposal = typeof proposals.$inferSelect;
  const ACTIVE = ['open', 'proposed'];
  const assignmentsOn = (record: string) => db.select().from(assignments).where(and(eq(assignments.project_id, project), eq(assignments.record, record))).all();
  /** The person's open (or proposed) assignment on this choice card, the approve level first. */
  const activeAssignment = (who: string, record: string) => assignmentsOn(record).filter((x) => x.assignee === who && ACTIVE.includes(x.status))
    .sort((x, y) => Number(y.level === 'approve') - Number(x.level === 'approve'))[0];
  const proposalsOn = (record: string) => db.select().from(proposals).where(and(eq(proposals.project_id, project), eq(proposals.record, record))).all();
  const proposalById = (pid: number) => db.select().from(proposals).where(and(eq(proposals.project_id, project), eq(proposals.id, pid))).get();
  /** DEC-009: discussions live on choice cards only. */
  const choiceCard = (id: string) => {
    const r = must(id);
    if (r.kind !== 'DEC') refuse('discussion-dec-only', `${id} is a ${r.kind}; discussions are on choice cards (DEC) only`, 400);
    return r;
  };
  /** INV-019: the discussion is open only while the choice is in review. */
  const discussionOpen = (r: Rec) => r.status !== 'in-review' && refuse('discussion-closed', `${r.id} is ${r.status}; its discussion is closed`, 409);
  /** INV-017: reviewers and owners, or someone assigned on this card. */
  const mayDiscuss = (a: Actor, r: Rec) => isHuman(a.role) || activeAssignment(a.id, r.id)
    || refuse('not-assigned', `Only reviewers, owners and people assigned on ${r.id} take part in its discussion`);
  const optionOf = (r: Rec, option: string) => (r.body.options as DecOption[]).some((o) => o.id === option)
    || refuse('unknown-option', `${r.id} has no option '${option}'`, 400);
  const validReason = (t: string, max: number, what = 'reason') => {
    t = (t ?? '').trim();
    if (!t || t.length > max) refuse('invalid-input', `${what} must be 1 to ${max} characters`, 400);
    return t;
  };
  /** Solo mode: an owner with no other owner or reviewer in the project. */
  const solo = (a: Actor) => a.role === 'owner' && !db.select().from(identities).where(and(eq(identities.project_id, project), ne(identities.id, a.id),
    inArray(identities.role, ['owner', 'reviewer']))).all().length;
  const setAssignment = (tx: DB, aid: number, status: string) => tx.update(assignments).set({ status, updated_at: now() }).where(eq(assignments.id, aid)).run();
  function discussionOf(record: string) {
    const roles = new Map(db.select().from(identities).where(eq(identities.project_id, project)).all().map((i) => [i.id, i.role]));
    const ths = db.select().from(threads).where(and(eq(threads.project_id, project), eq(threads.record, record))).all();
    const reps = ths.length ? db.select().from(replies).where(inArray(replies.thread, ths.map((t) => t.id))).all() : [];
    const ps = proposalsOn(record);
    const revs = ps.length ? db.select().from(proposalRevisions).where(inArray(proposalRevisions.proposal, ps.map((p) => p.id))).all() : [];
    return {
      record,
      assignments: assignmentsOn(record).map(({ project_id, ...x }) => x),
      proposals: ps.map(({ project_id, ...p }) => ({ ...p, author_role: roles.get(p.author) ?? null,
        revisions: revs.filter((v) => v.proposal === p.id).sort((x, y) => x.revision - y.revision).map(({ proposal, ...v }) => v) })),
      threads: ths.map(({ project_id, ...t }) => ({ ...t, replies: reps.filter((x) => x.thread === t.id).sort((x, y) => x.id - y.id)
        .map((x) => ({ ...x, author_role: roles.get(x.author) ?? null })) })),
    };
  }

  /**
   * What humans asked agents to redo: records sent back (or reopened) since their last submit, with the reasons and comments,
   * and approved records a human flagged "changed my mind" on that no change request has answered yet.
   */
  function feedback() {
    const evs = db.select().from(events).where(and(eq(events.project_id, project), sql`${events.record_id} is not null`)).orderBy(events.id).all();
    const recs = db.select().from(records).where(and(inRecords, inArray(records.status, ['rejected', 'draft', 'approved']))).all();
    const crs = db.select().from(records).where(and(inRecords, eq(records.kind, 'CR'))).all();
    const said = (e: typeof evs[number]) => ({ at: e.at, by: e.actor, said: e.reason, tags: (e.data as any)?.tags ?? [], ...((e.data as any)?.asks?.length && { asks: (e.data as any).asks as string[] }) });
    // "Need more info": the reviewer wants terms explained in the record's glossary, not a rewrite of the record.
    const answer = (items: ReturnType<typeof said>[]) => items.some((x) => x.asks?.length || x.tags.includes(NEED_INFO))
      ? ' Answer each ask in asks by adding { term, explanation } to the record\'s glossary: a plain explanation a newcomer understands, not a link.' : '';
    const out = [];
    for (const r of recs.filter((r) => r.source !== 'learned')) {
      const mine = evs.filter((e) => e.record_id === r.id);
      if (r.status === 'approved') {
        const since = mine.findLastIndex((e) => e.type === 'approve' || e.type === 'apply-change');
        const asks = mine.slice(since + 1).filter((e) => e.type === 'comment' && (e.data as any)?.revisit && isHuman(roleOf(e.actor)))
          .filter((e) => !crs.some((cr) => (cr.body as any).target === r.id && cr.created_at >= e.at));
        if (asks.length) out.push({ id: r.id, kind: r.kind, title: r.title, status: r.status, version: r.version, feedback: asks.map(said),
          next: 'A human changed their mind on this approved record: propose a change with kb_propose_change.' + answer(asks.map(said)) });
        continue;
      }
      if (detailsNeeded(r)) {
        out.push({ id: r.id, kind: r.kind, title: r.title, status: r.status, version: r.version, details_needed: true,
          feedback: [{ at: r.created_at, by: r.created_by, said: r.explain, tags: ['Details needed'] }],
          next: 'Fill in the details from the explanation, then submit.' });
        continue;
      }
      const since = mine.findLastIndex((e) => e.type === 'submit');
      const after = mine.slice(since + 1);
      if (!after.some((e) => e.type === 'reject')) continue;
      const items = after.filter((e) => e.type === 'reject' || e.type === 'comment' || e.type === 'reopen').filter((e) => e.reason || (e.data as any)?.tags || (e.data as any)?.asks).map(said);
      out.push({ id: r.id, kind: r.kind, title: r.title, status: r.status, version: r.version, feedback: items,
        next: ((after.findLast((e) => e.type === 'reject')!.data as any)?.yolo ? 'Sent back by an agent in yolo mode' : 'Sent back by a human') + ': revise it with kb_update (it returns to draft), then kb_submit.' + answer(items) });
    }
    // INV-039: open wording requests, each with what to do next; answered, done, cancelled and outdated ones are not listed.
    const byId = new Map(recs.map((r) => [r.id, r]));
    for (const w of wordings().filter((w) => w.state === 'open')) {
      const r = byId.get(w.record_id) ?? get(w.record_id);
      if (!r) continue;
      out.push({ id: r.id, kind: r.kind, title: r.title, status: r.status, version: r.version,
        wording_request: { id: w.id, type: w.type as WordingType, note: w.note, asked_by: w.asked_by, asked_at: w.asked_at, card_version: w.card_version },
        feedback: [{ at: w.asked_at, by: w.asked_by, said: w.note, tags: [`wording: ${w.type}`] }],
        next: r.status === 'approved' ? 'Rewrite the wording only and propose a change with kb_propose_change, passing wording_request.' : 'Rewrite the wording only with kb_update, passing wording_request.' });
    }
    // SM-010, INV-027: outdated conflicts need a recheck; decided ones list the cards still waiting for a follow-up change.
    for (const r of db.select().from(records).where(and(inRecords, eq(records.kind, 'CONFLICT'))).all()) {
      const st = conflictState(r);
      if (st === 'outdated') {
        const moved = (readConflict(r.body)?.clash_points ?? []).filter((p) => get(p.record)?.version !== p.version)
          .map((p) => `${p.record} is now version ${get(p.record)?.version ?? '?'} (was ${p.version})`);
        out.push({ id: r.id, kind: r.kind, title: r.title, status: r.status, version: r.version, conflict: { state: st },
          feedback: [{ at: r.updated_at, by: 'speckeel', said: `A card it names changed before it was decided: ${moved.join('; ')}.`, tags: ['Conflict outdated'] }],
          next: 'Recheck it. If the cards still disagree, update the clash points to the new versions and quotes with kb_update, then kb_submit. If they no longer disagree, kb_withdraw it with reason "fixed elsewhere".' });
      } else if (st === 'fixing') {
        const dec = choiceOf(r.id)!;
        const opt = chosenOption(dec)!;
        const left = followUpsLeft(r.id, opt.must_change ?? []);
        out.push({ id: r.id, kind: r.kind, title: r.title, status: r.status, version: r.version, conflict: { state: st, choice: dec.id, option: opt.label, must_change: left },
          feedback: [{ at: dec.approved_at ?? dec.updated_at, by: dec.approved_by ?? '', said: `Decided on ${dec.id}: ${opt.label}.`, tags: ['Conflict decided'] }],
          next: `Propose a change with kb_propose_change on each of ${left.join(', ')}, passing conflict: "${r.id}", so it says what the chosen option needs.` });
      }
    }
    return out;
  }

  /** INV-027: for each card, the open conflicts (reported, outdated, fixing) that name it. */
  function openConflicts() {
    const by = new Map<string, { conflict: string; state: ConflictState; field: string; other_cards: string[] }[]>();
    for (const r of db.select().from(records).where(and(inRecords, eq(records.kind, 'CONFLICT'))).all()) {
      const st = conflictState(r);
      const c = readConflict(r.body);
      if (!c || !OPEN_STATES.includes(st)) continue;
      for (const p of c.clash_points) {
        const others = [...new Set(c.clash_points.map((q) => q.record).filter((x) => x !== p.record))];
        by.set(p.record, [...(by.get(p.record) ?? []), { conflict: r.id, state: st, field: p.field, other_cards: others }]);
      }
    }
    return by;
  }

  const allRecs = () => db.select().from(records).where(inRecords).all();

  /** What a module holds: records it links or names, and records that link or name it (not other modules), counted by status. */
  function children(id: string) {
    const recs = allRecs();
    const kind = new Map(recs.map((r) => [r.id, r]));
    const ids = new Set(allEdges(recs, db.select().from(links).where(eq(links.project_id, project)).all())
      .filter((e) => e.source !== 'term' && (e.from === id || e.to === id)).map((e) => (e.from === id ? e.to : e.from))
      .filter((x) => kind.get(x)?.kind !== 'MOD'));
    const counts: Record<string, number> = { total: ids.size };
    for (const x of ids) counts[kind.get(x)!.status] = (counts[kind.get(x)!.status] ?? 0) + 1;
    return counts;
  }
  const briefPrefs = () => { const p = prefs(); return { instructions: p.instructions, top_reasons: p.reasons.slice(0, 5), reviews: p.reviews }; };
  const prefs = () => preferences(db.select().from(events).where(eq(events.project_id, project)).all(), allRecs());

  /** A send-back reason that keeps coming back becomes a "Project style" SKILL card in the reviewer's deck, once per pattern. */
  function learn() {
    const recs = allRecs();
    for (const i of prefs().instructions) {
      const tag = learnedTag(i.pattern);
      if (recs.some((r) => r.source === 'learned' && r.tags.includes(tag))) continue;
      const t = now();
      const rec: Rec = {
        project_id: project, id: nextId('SKILL'), kind: 'SKILL', title: `Project style: ${i.pattern.toLowerCase()}`.slice(0, 80),
        summary: ADVICE[i.pattern], explain: `Learned from your reviews (${i.evidence}). Approve it and every agent follows it; turn it down and SpecKeel stops suggesting it.`,
        body: validBody('SKILL', { name: tag.replace(':', '-'), instructions: `${ADVICE[i.pattern]}\n\nWhy: ${i.evidence}.`, triggers: ['drafting or revising records'], tools: ['kb_create', 'kb_update'] }),
        status: 'in-review', scope: 'v1', source: 'learned', version: 1, tags: ['learned', tag], glossary: [], diagram: '',
        created_by: 'speckeel', updated_by: 'speckeel', approved_by: null, approved_at: null, created_at: t, updated_at: t,
      };
      commit('create', { id: 'speckeel', role: 'agent', project }, [{ rec, isNew: true, type: 'learn', reason: i.evidence }]);
    }
  }

  /**
   * Wording requests (TERM-053) with their state worked out on read: an open request whose card's content was changed by a
   * write that did not carry it is outdated (the asker sees "The card changed"), and leaves the briefing (INV-039).
   */
  function wordings(recordId?: string): WordingRequest[] {
    const rows = db.select().from(wordingRequests).where(and(eq(wordingRequests.project_id, project), ...(recordId ? [eq(wordingRequests.record_id, recordId)] : []))).orderBy(wordingRequests.id).all();
    if (!rows.length) return [];
    const evs = db.select().from(events).where(and(eq(events.project_id, project), inArray(events.type, ['update', 'apply-change']), sql`${events.data} is not null`)).all();
    return rows.map(({ project_id, ...w }) => {
      const moved = w.state === 'open' && evs.some((e) => e.record_id === w.record_id && (e.to_version ?? 0) > w.card_version && (e.data as any)?.changes && (e.data as any)?.wording_request !== w.id);
      return { ...w, state: (moved ? 'outdated' : w.state) as WordingRequest['state'] };
    });
  }
  const wording = (id: number) => wordings().find((w) => w.id === id) ?? refuse('not-found', `Wording request ${id} does not exist`, 404);
  /** INV-037: a rewrite that answers a request needs that request open on this card, and may touch wording fields only. */
  function wordingRewrite(a: Actor, r: Rec, reqId: number, f: Fields) {
    const w = wordings(r.id).find((x) => x.id === reqId);
    if (!w || w.state !== 'open') refuse('request-not-open', `Wording request ${reqId} is ${w ? w.state : `not on ${r.id}`}; only an open request on this card can be answered`, 400);
    const bad = (Object.keys(f) as (keyof Fields)[]).filter((k) => f[k] !== undefined && !WORDING_FIELDS.includes(k) && !isDeepStrictEqual(f[k], r[k]))
      .flatMap((k) => k === 'body' ? [...new Set([...Object.keys(r.body), ...Object.keys(f.body!)])].filter((x) => !isDeepStrictEqual(r.body[x], f.body![x])).map((x) => `body.${x}`) : [k]);
    if (bad.length) {
      // SC-043: the refusal shows on the card's timeline, so the asker sees the agent tried.
      event(db, { actor: a.id, type: 'refused', record_id: r.id, reason: `Not wording only: ${bad.join(', ')}`, data: { rule: 'wording-only', wording_request: reqId, fields: bad } });
    }
    if (bad.length) refuse('wording-only', `A rewrite for a wording request may change only ${WORDING_FIELDS.join(', ')}; it also changes ${bad.join(', ')}. Send that as a normal change without wording_request.`, 400);
    return w!;
  }
  const setWording = (tx: DB, id: number, patch: Partial<typeof wordingRequests.$inferInsert>) =>
    tx.update(wordingRequests).set({ ...patch, updated_at: now() }).where(and(eq(wordingRequests.project_id, project), eq(wordingRequests.id, id))).run();
  const mineToAnswer = (a: Actor, w: WordingRequest, what: string) => {
    if (w.asked_by !== a.id && a.role !== 'owner') refuse('not-yours', `Only ${w.asked_by} (who asked) or an owner ${what}`);
  };
  const addNote = (old: string, more: string) => (more ? (old ? `${old}\nThen: ${more}` : more) : old).slice(0, 2000);
  /** SM-011: takes back the waiting wording-only Edit of a request (the change request stays readable, tagged withdrawn). */
  function withdrawEdit(a: Actor, w: WordingRequest, reason: string) {
    const cr = w.cr_id ? get(w.cr_id) : undefined;
    if (!cr || cr.status !== 'in-review') return;
    commit('update', a, [{ rec: bump(cr, a, { status: 'rejected', tags: cr.tags.includes('withdrawn') ? cr.tags : [...cr.tags, 'withdrawn'] }), from: cr.version, type: 'withdraw', reason }]);
  }
  /** Marks requests done once their rewrite is accepted, with a wording-done event for each. */
  function wordingDone(tx: DB, a: Actor, recordId: string, ids: number[], version: number) {
    for (const id of ids) {
      setWording(tx, id, { state: 'done' });
      event(tx, { actor: a.id, type: 'wording-done', record_id: recordId, from_version: version, to_version: version, reason: '', data: { wording_request: id } });
    }
  }

  /**
   * Build status of every approved behaviour card (TERM-055), worked out on each read from the latest build mark:
   * needs-update when an approved change after the marked version touched more than wording (INV-041), and a built
   * claim is confirmed once GitHub reports its pull request merged or its proof is a passing run (DEC-034).
   */
  type Build = { state: BuildState; card_version?: number; proof?: { commit?: string; pr?: string; run?: number }; confirmed?: boolean; note?: string; by?: string; at?: string };
  function builds(recs = allRecs()): Map<string, Build> {
    const latest = new Map<string, typeof buildMarks.$inferSelect>();
    for (const m of db.select().from(buildMarks).where(eq(buildMarks.project_id, project)).orderBy(buildMarks.id).all()) latest.set(m.record_id, m);
    const evs = db.select().from(events).where(and(eq(events.project_id, project), inArray(events.type, ['apply-change', 'git-pr']))).all();
    const merged = new Set(evs.filter((e) => e.type === 'git-pr' && (e.data as any)?.action === 'merged').map((e) => (e.data as any).url as string));
    const out = new Map<string, Build>();
    for (const r of recs) {
      if (r.status !== 'approved' || !BUILD_KINDS.includes(r.kind)) continue;
      const m = latest.get(r.id);
      if (!m || m.state === 'not-started') { out.set(r.id, { state: 'not-started', ...(m && { card_version: m.card_version, note: m.note, by: m.by, at: m.at }) }); continue; }
      const moved = m.state === 'built' && evs.some((e) => e.type === 'apply-change' && e.record_id === r.id && (e.to_version ?? 0) > m.card_version &&
        Object.keys((e.data as any)?.changes ?? { body: 1 }).some((k) => !WORDING_FIELDS.includes(k)));
      out.set(r.id, {
        state: moved ? 'needs-update' : (m.state as BuildState), card_version: m.card_version, proof: m.proof, note: m.note, by: m.by, at: m.at,
        ...(m.state === 'built' && { confirmed: m.proof.run !== undefined || (!!m.proof.pr && merged.has(m.proof.pr)) }),
      });
    }
    return out;
  }
  /** Cards a part (MOD) holds: linked to it or naming it, other parts left out, as children() counts them. */
  function inPart(mod: string, recs = allRecs()) {
    const kind = new Map(recs.map((r) => [r.id, r.kind]));
    return new Set(allEdges(recs, db.select().from(links).where(eq(links.project_id, project)).all())
      .filter((e) => e.source !== 'term' && (e.from === mod || e.to === mod)).map((e) => (e.from === mod ? e.to : e.from))
      .filter((x) => kind.get(x) !== 'MOD'));
  }

  /** INV-049: who approved each approved card and how, read from the saved events, never from the switch as it is now. */
  type Approval = { by: string; at: string; reason: string; yolo?: true; own_work?: true; decision?: Record<string, unknown> };
  function approvals(id?: string) {
    const out = new Map<string, Approval>();
    for (const e of db.select().from(events).where(and(eq(events.project_id, project), inArray(events.type, ['approve', 'apply-change', 'conflict-decided']),
      id ? eq(events.record_id, id) : undefined)).orderBy(events.id).all()) {
      const d = (e.data ?? {}) as { yolo?: true; own_work?: true; decision?: Record<string, unknown> };
      if (e.record_id) out.set(e.record_id, { by: e.actor, at: e.at, reason: e.reason, ...(d.yolo && { yolo: true }), ...(d.own_work && { own_work: true }), ...(d.decision && { decision: d.decision }) });
    }
    return out;
  }

  return {
    db,
    connectionProjects,

    /** Relationship map: links, ids named in bodies and TERM words, around one record or for the whole project. */
    graph(id?: string, depth = 1) {
      if (id) must(id);
      return buildGraph(allRecs(), db.select().from(links).where(eq(links.project_id, project)).all(), id, depth);
    },

    /** The reviewer's taste, for the Insights screen: stats, plain instructions and the learned style cards. */
    preferences() {
      return { ...prefs(), learned: allRecs().filter((r) => r.source === 'learned').map(({ id, title, summary, status, tags }) => ({ id, title, summary, status, tags })) };
    },

    /** Owner/reviewer switch for a learned style card: on = approved (agents follow it), off = rejected (pattern suppressed). */
    setLearned(a: Actor, id: string, on: boolean) {
      if (a.role !== 'owner' && a.role !== 'reviewer') refuse('humans-only', 'Only owners and reviewers switch learned styles');
      const r = must(id);
      if (r.source !== 'learned') refuse('not-learned', `${id} was not learned from reviews`, 400);
      const status = on ? 'approved' : 'rejected';
      if (r.status === status) return r;
      return commit('review', a, [{ rec: bump(r, null, { status, ...(on ? { approved_by: a.id, approved_at: now() } : {}) }), from: r.version, type: on ? 'approve' : 'reject', reason: on ? 'Style on' : 'Style off' }])[0];
    },

    find(q: { kind?: string; status?: string; tag?: string; q?: string; limit?: number; order?: 'id' | 'leaves'; full?: boolean; build?: BuildState; part?: string; wording?: boolean }) {
      const text = q.q?.toLowerCase();
      const recs = allRecs();
      const built = builds(recs);
      const yolo = q.full ? approvals() : undefined;
      const asked = new Map<string, { id: number; type: string; state: string }[]>();
      for (const w of wordings()) if (['open', 'answered', 'outdated'].includes(w.state)) asked.set(w.record_id, [...(asked.get(w.record_id) ?? []), { id: w.id, type: w.type, state: w.state }]);
      const part = q.part ? (recs.some((r) => r.id === q.part && r.kind === 'MOD') ? inPart(q.part, recs) : refuse('not-found', `${q.part} is not a part (MOD)`, 404)) : null;
      // ponytail: filters in JS over all rows; move tag/q into SQL (json_each, FTS5) when a project passes ~10k records.
      return recs
        .filter((r) => (!q.kind || r.kind === q.kind) && (!q.status || r.status === q.status) && (!q.tag || r.tags.includes(q.tag)) &&
          (!q.build || built.get(r.id)?.state === q.build) && (!part || part.has(r.id)) && (!q.wording || asked.has(r.id)) &&
          (!text || [r.id, r.title, r.summary, JSON.stringify(r.body)].join(' ').toLowerCase().includes(text)))
        .sort((x, y) => (q.order === 'leaves' ? leafRank(x.kind) - leafRank(y.kind) : 0) || x.id.localeCompare(y.id, 'en', { numeric: true }))
        .slice(0, q.limit ?? 200)
        .map(({ project_id, ...r }) => {
          const b = built.get(r.id);
          const row = q.full ? r : { id: r.id, kind: r.kind, title: r.title, summary: r.summary, status: r.status, version: r.version, tags: r.tags };
          const w = asked.get(r.id);
          const ap = r.status === 'approved' ? yolo?.get(r.id) : undefined;
          return { ...row, ...(ap?.yolo && { approval: ap }), ...(b && { build: b }), ...(w && { wording: w }), ...(detailsNeeded(r) && { details_needed: true }) };
        });
    },

    get(id: string) {
      const { project_id, ...rec } = must(id);
      return {
        ...rec,
        ...(rec.kind === 'MOD' && { children: children(id) }),
        ...(builds().has(id) && { build: builds().get(id) }),
        ...(rec.status === 'approved' && { approval: approvals(id).get(id) }),
        ...(detailsNeeded(rec) && { details_needed: true }),
        // SM-010: a conflict's life cycle is worked out on each read.
        ...(rec.kind === 'CONFLICT' && { conflict: { state: conflictState(must(id)), fingerprint: readConflict(rec.body) ? fingerprint(readConflict(rec.body)!) : '', choice: choiceOf(id)?.id ?? null } }),
        wording_requests: wordings(id).filter((w) => ['open', 'answered', 'outdated'].includes(w.state)),
        links: db.select().from(links).where(and(eq(links.project_id, project), or(eq(links.from, id), eq(links.to, id)))).all()
          .map(linkOut),
      };
    },

    create(a: Actor, i: CreateInput) {
      canWrite(a);
      rulesOwnerOnly(a, i.kind);
      if (i.kind === 'CR') refuse('use-propose', 'Change requests are made with propose change, not create', 400);
      const t = now();
      const rec: Rec = {
        project_id: project, id: nextId(i.kind), kind: i.kind, title: i.title, summary: i.summary ?? '', explain: i.explain ?? '',
        body: validBody(i.kind, i.body), status: 'draft', scope: i.scope ?? 'v1', source: i.source ?? '', version: 1,
        tags: i.tags ?? [], glossary: validGlossary(i.glossary ?? []), diagram: validDiagram(i.diagram ?? ''), created_by: a.id, updated_by: a.id, approved_by: null, approved_at: null, created_at: t, updated_at: t,
      };
      if (rec.kind === 'ENTITY') entityRelations(a, rec.body, rec.id);
      if (rec.kind === 'CONFLICT') checkConflict(a, rec.body as Conflict);
      return commit('create', a, [{ rec, isNew: true }])[0];
    },

    /**
     * SC-041 (DEC-024 simple form, DEC-028 lands as draft): a person adds a card from inside a part with a title, a summary and
     * plain text. Details stay empty until an agent fills them in; submit refuses until then.
     */
    addCard(a: Actor, i: { kind: Kind; title: string; summary: string; explain: string; part?: string }) {
      if (a.role !== 'owner' && a.role !== 'reviewer') refuse('humans-only', 'Only owners and reviewers add cards from the app; agents use create');
      if (!ADD_KINDS.includes(i.kind)) refuse('invalid-input', `Cards of kind ${i.kind} are not added here`, 400);
      const [title, summary, explain] = [i.title, i.summary, i.explain].map((x) => x.trim());
      if (!title || !summary || !explain) refuse('invalid-input', 'A title, a one-sentence summary and what the card should say are all needed', 400);
      if (i.part && get(i.part)?.kind !== 'MOD') refuse('not-found', `${i.part} is not a part (MOD)`, 404);
      const t = now();
      const rec: Rec = {
        project_id: project, id: nextId(i.kind), kind: i.kind, title, summary, explain, body: {}, status: 'draft', scope: 'v1', source: 'Added in the app',
        version: 1, tags: [], glossary: [], diagram: '', created_by: a.id, updated_by: a.id, approved_by: null, approved_at: null, created_at: t, updated_at: t,
      };
      return commit('create', a, [{ rec, isNew: true, data: { added_in_app: true }, then: (tx) => {
        if (!i.part) return;
        tx.insert(links).values({ project_id: project, from: rec.id, rel: 'derived-from', to: i.part, created_by: a.id, created_at: t }).onConflictDoNothing().run();
        event(tx, { actor: a.id, type: 'link', record_id: rec.id, data: { rel: 'derived-from', to: i.part } });
      } }])[0];
    },

    update(a: Actor, id: string, version: number, f: Fields, summary_confirmed?: boolean, wording_request?: number) {
      const r = must(id);
      canWrite(a);
      rulesOwnerOnly(a, r.kind);
      if (r.status === 'approved')
        refuse('approved-frozen', `${id} is ${r.status}; propose a change request instead`);
      checkVersion(r, version);
      staleSummary(a, f, summary_confirmed);
      checkFields(r.kind, f);
      if (r.kind === 'ENTITY' && f.body !== undefined) entityRelations(a, f.body, id);
      if (r.kind === 'CONFLICT') {
        const st = conflictState(r);
        if (st === 'dismissed' || st === 'withdrawn' || st === 'resolved') refuse('conflict-closed', `${id} is ${st}; file a new conflict if the cards still disagree`, 400);
        if (f.body !== undefined) checkConflict(a, f.body as Conflict, id);
      }
      if (wording_request !== undefined) {
        const w = wordingRewrite(a, r, wording_request, f);
        // DEC-030: a wording-only rewrite of a card in review stays in review at a new version; anything else goes to draft.
        const rec = bump(r, a, { ...f, status: r.status === 'in-review' ? 'in-review' : 'draft' });
        return commit('update', a, [{ rec, from: r.version, data: { wording_request: w.id, wording_only: true },
          then: (tx) => setWording(tx, w.id, { state: 'answered', answered_version: rec.version }) }])[0];
      }
      // Editing anything in review or rejected sends it back to draft.
      return commit('update', a, [{ rec: bump(r, a, { ...f, status: 'draft' }), from: r.version }])[0];
    },

    proposeChange(a: Actor, id: string, version: number, diff: Fields, reason: string, summary_confirmed?: boolean, wording_request?: number, conflict?: string) {
      const r = must(id);
      canWrite(a);
      rulesOwnerOnly(a, r.kind);
      // A conflict card is a report: it is withdrawn and filed again, never changed once decided.
      if (r.kind === 'CONFLICT') refuse('conflict-closed', `${id} is a conflict; withdraw it and file a new one instead of changing it`, 400);
      if (conflict !== undefined) {
        // INV-026: a follow-up change names a conflict in fixing, and a card its chosen option said must change.
        const cf = get(conflict);
        if (!cf || cf.kind !== 'CONFLICT') refuse('conflict-not-found', `${conflict} is not a conflict in this project`, 400);
        const st = conflictState(cf!);
        if (st !== 'fixing') refuse('conflict-not-fixing', `${conflict} is ${st}; follow-up changes go only to a conflict whose choice is approved and has cards left to change`, 400);
        const must_change = chosenOption(choiceOf(conflict)!)?.must_change ?? [];
        if (!must_change.includes(id)) refuse('conflict-not-must-change', `${conflict}'s chosen option does not name ${id} among the cards that must change (${must_change.join(', ')})`, 400);
      }
      if (r.status !== 'approved') refuse('not-approved', `${id} is ${r.status}; edit it directly`, 400);
      checkVersion(r, version);
      staleSummary(a, diff, summary_confirmed);
      if (diff.body !== undefined) {
        const body = validBody(r.kind, diff.body);
        if (r.kind === 'FLOW') diff = { ...diff, body }; // DEC-017: the change carries the journey shape it will save
        if (r.kind === 'ENTITY') entityRelations(a, body, id);
      }
      if (diff.glossary !== undefined) validGlossary(diff.glossary);
      if (diff.diagram !== undefined) validDiagram(diff.diagram);
      const w = wording_request !== undefined ? wordingRewrite(a, r, wording_request, diff) : undefined;
      const t = now();
      const rec: Rec = {
        project_id: project, id: nextId('CR'), kind: 'CR', title: `Change ${id}: ${r.title}`.slice(0, 80), summary: reason.split(/(?<=\.)\s/)[0],
        explain: '', body: validBody('CR', { target: id, base_version: r.version, diff, reason, ...(w && { wording_request: w.id }), ...(conflict && { conflict }) }), status: 'in-review',
        scope: r.scope, source: a.id, version: 1, tags: w ? [...r.tags.filter((x) => x !== 'wording-only'), 'wording-only'] : r.tags, glossary: [], diagram: '', created_by: a.id, updated_by: a.id,
        approved_by: null, approved_at: null, created_at: t, updated_at: t,
      };
      return commit('propose', a, [{ rec, isNew: true, reason, ...(w && { data: { wording_request: w.id }, then: (tx: DB) => setWording(tx, w.id, { state: 'answered', cr_id: rec.id }) }) }])[0];
    },

    submit(a: Actor, id: string, version: number) {
      const r = must(id);
      canWrite(a);
      rulesOwnerOnly(a, r.kind);
      if (r.status !== 'draft') refuse('not-draft', `${id} is ${r.status}; only drafts can be submitted`, 400);
      checkVersion(r, version);
      if (!r.summary.trim()) refuse('human-layer-present', `${id} needs a one-sentence summary before it leaves draft`);
      if (detailsNeeded(r)) refuse('details-needed', `${id} has no details yet: fill them in from its explanation with update, then submit`, 400);
      if (r.kind === 'FLOW') {
        // INV-029: a journey leaves draft only with no dead ends, no unreachable steps and at least one path that ends well.
        const { unreachable, deadEnds, noSuccess } = flowPathProblems(toJourney(r.body));
        const why = deadEnds.length ? ['flow-dead-end', `Nothing happens after ${deadEnds.map(stepName).join(', ')}: add a next step or mark it as an end`]
          : unreachable.length ? ['flow-unreachable', `No path from the start reaches ${unreachable.map(stepName).join(', ')}`]
          : noSuccess ? ['flow-dead-end', 'No step ends in success: mark the step where the journey ends well with end success'] : null;
        if (why) {
          event(db, { actor: a.id, type: 'refused', record_id: id, reason: why[1], data: { rule: why[0] } });
          refuse(why[0], `${id}: ${why[1]}`, 400);
        }
      }
      return commit('submit', a, [{ rec: bump(r, null, { status: 'in-review' }), from: r.version }])[0];
    },

    review(a: Actor, id: string, version: number, decision: 'approve' | 'reject', comment = '', option?: string, tags: string[] = [], asks: string[] = [],
      accept: { proposal?: number; summary?: string } = {}) {
      const r = must(id);
      canWrite(a);
      const agent = a.role === 'agent';
      if (agent) {
        // INV-045, INV-047, then DEC-041: the switch, the cards it never covers, and a reason every time.
        agentMayReview(db, a, r);
        yoloCovers(r);
        if (!comment.trim()) refuse('reason-required', 'An agent gives a reason with every approve, decide and send back: put it in comment', 400);
      }
      // INV-049: what an agent reviews is marked on the event for good; own_work when it last changed the card itself.
      const own = agent && r.updated_by === a.id;
      const mark = (own_work = own) => (agent ? { yolo: true, ...(own_work && { own_work }) } : {});
      if (r.status !== 'in-review') refuse('not-in-review', `${id} is ${r.status}; submit it first`, 400);
      checkVersion(r, version);
      if (decision === 'reject') {
        asks = asks.map((x) => x.trim()).filter(Boolean);
        tags = askTags(tags, asks);
        const data = tags.length || agent ? { ...mark(), ...(tags.length && { tags }), ...(asks.length && { asks }) } : null;
        // SM-011: sending back a wording-only Edit opens its request again, with the reason added to it for the next try.
        const wr = r.kind === 'CR' ? (r.body as { wording_request?: number }).wording_request : undefined;
        const back = wr !== undefined ? wordings().find((w) => w.id === wr && w.state === 'answered' && w.cr_id === id) : undefined;
        const out = commit('review', a, [{ rec: bump(r, null, { status: 'rejected' }), from: r.version, type: 'reject', reason: comment || tags.join(', '), data,
          ...(back && { then: (tx: DB) => setWording(tx, back.id, { state: 'open', cr_id: null, answered_version: null, note: addNote(back.note, comment || tags.join(', ')) }) }) }])[0];
        if (tags.length && !agent) learn(); // INV-050: agents never teach the reviewers' style
        return out;
      }

      // Solo mode: an owner with no other human (owner/reviewer) in the project may approve their own work, flagged in the log.
      // DEC-038: an agent in yolo mode may approve its own work, marked own_work.
      let self_approved = false;
      if (r.updated_by === a.id && !agent) {
        const others = db.select().from(identities).where(and(eq(identities.project_id, project), ne(identities.id, a.id),
          inArray(identities.role, ['owner', 'reviewer']))).all();
        if (a.role !== 'owner' || others.length) refuse('no-self-approval', `You last changed ${id}; someone else must approve it`);
        self_approved = true;
      }
      const flag = self_approved ? { self_approved } : {};
      const t = now();
      let body = r.body;
      let trail: Record<string, unknown> | undefined;
      let accepted: Proposal | undefined;
      if (r.kind !== 'DEC' && accept.proposal !== undefined) refuse('invalid-input', 'proposal goes only with approving a choice card', 400);
      if (r.kind === 'DEC') {
        // INV-021: the decision trail. With a proposal, its option is the one approved; without one, the reason is required.
        if (accept.proposal !== undefined) {
          accepted = proposalById(accept.proposal);
          if (!accepted || accepted.record !== id) refuse('proposal-not-found', `Proposal ${accept.proposal} is not on ${id}`, 400);
          if (accepted!.status !== 'open') refuse('proposal-not-open', `Proposal ${accept.proposal} is ${accepted!.status}`, 409);
          if (option !== undefined && option !== accepted!.option) refuse('proposal-option-mismatch', `Proposal ${accept.proposal} is for '${accepted!.option}', not '${option}'`, 400);
          option = accepted!.option;
          // DEC-005, DEC-025: someone else accepts a proposal, unless in solo mode or assigned at 'propose and approve' on this card.
          if (accepted!.author === a.id && !agent && !solo(a) && activeAssignment(a.id, id)?.level !== 'approve')
            refuse('own-proposal', `You wrote proposal ${accepted!.id}; another reviewer or owner accepts it`);
        }
        const chosen = option ?? (body.chosen as string | undefined);
        if (!(body.options as { id: string }[]).some((o) => o.id === chosen))
          refuse('decision-needs-option', `Approving ${id} needs option set to one of its option ids`, 400);
        const reason = accepted ? (comment.trim() || accepted.reason) : comment.trim();
        body = { ...body, chosen, reason: (body.reason as string | undefined) || reason };
        const rev = accepted && db.select().from(proposalRevisions).where(and(eq(proposalRevisions.proposal, accepted.id), eq(proposalRevisions.revision, accepted.revision))).get();
        const summary = (accept.summary ?? '').trim().slice(0, 400);
        trail = { chosen, proposal: accepted?.id ?? null, proposal_revision: accepted?.revision ?? null, proposed_by: accepted?.author ?? null,
          accepted_by: a.id, ...(agent && { yolo: true }), reason: (rev?.reason && !comment.trim() ? rev.reason : reason) || null, ...(summary && { summary }),
          assignment: activeAssignment(a.id, id)?.id ?? null, discussion: `#/r/${id}/discussion` };
      }
      // DEC-010: a conflict is decided on its choice card, never by approving the conflict card itself.
      if (r.kind === 'CONFLICT') refuse('decide-on-choice', `${id} is decided on its choice card${choiceOf(id) ? ` ${choiceOf(id)!.id}` : ''}: approve that with an option`, 400);
      const decided = r.kind === 'DEC' ? conflictOfChoice(id) : undefined;
      if (decided) {
        const st = conflictState(decided);
        if (st === 'outdated') refuse('conflict-outdated', `${decided.id} names a card that changed since it was filed: an agent rechecks it before it is decided`, 409);
        if (st !== 'reported') refuse('conflict-closed', `${decided.id} is ${st}`, 400);
      }
      if (r.kind === 'ENTITY') { entityRelations(a, body, id); entityTargetsReady(a, id, body); }
      const ownWork = own || (agent && accepted?.author === a.id);
      const flags = { ...flag, ...mark(ownWork) };
      const approvedRec = bump(r, null, { status: 'approved', body, approved_by: a.id, approved_at: t });
      // SC-044: approving a card at the version an in-place rewrite made also accepts that rewrite.
      const inPlace = wordings(id).filter((w) => w.state === 'answered' && !w.cr_id && w.answered_version === r.version).map((w) => w.id);
      const saves: Parameters<typeof commit>[2] = [{
        rec: approvedRec, from: r.version, type: 'approve', reason: comment, data: self_approved || agent || trail ? { ...flags, ...(trail && { decision: trail }) } : null,
        ...((inPlace.length || trail) && { then: (tx: DB) => {
          if (inPlace.length) wordingDone(tx, a, id, inPlace, approvedRec.version);
          if (trail) {
            // INV-021, SM-008, SM-009: assignments close, the accepted proposal is accepted and the other open ones are set aside.
            for (const x of assignmentsOn(id).filter((x) => ACTIVE.includes(x.status))) setAssignment(tx, x.id, 'closed');
            for (const p of proposalsOn(id).filter((p) => p.status === 'open'))
              tx.update(proposals).set({ status: p.id === accepted?.id ? 'accepted' : 'set-aside', updated_at: t }).where(eq(proposals.id, p.id)).run();
          }
        } }),
      }];
      if (decided) {
        // SM-010: 'not a conflict' sends the conflict card back tagged dismissed (its fingerprint and versions stay on it);
        // any other option approves the conflict card. INV-023: the cards it names do not change.
        const opt = (body.options as DecOption[]).find((o) => o.id === body.chosen)!;
        const dismiss = isNotAConflict(opt);
        const conflictRec = dismiss
          ? bump(decided, null, { status: 'rejected', tags: decided.tags.includes('dismissed') ? decided.tags : [...decided.tags, 'dismissed'] })
          : bump(decided, null, { status: 'approved', approved_by: a.id, approved_at: t });
        const resolved = !dismiss && !(opt.must_change ?? []).length;
        saves.push({ rec: conflictRec, from: decided.version, type: dismiss ? 'conflict-dismissed' : 'conflict-decided', reason: comment, data: { choice: id, option: opt.id, ...mark(ownWork || decided.updated_by === a.id) },
          ...(resolved && { then: (tx: DB) => event(tx, { actor: a.id, type: 'conflict-resolved', record_id: decided.id, reason: '', data: { choice: id } }) }) });
      }
      if (r.kind === 'CR') {
        const { target, base_version, diff, wording_request } = r.body as { target: string; base_version: number; diff: Fields; wording_request?: number };
        const tr = must(target);
        if (tr.version !== base_version) refuse('stale-version', `${target} moved to version ${tr.version} after this change request`, 409);
        if (diff.body) validBody(tr.kind, diff.body);
        if (diff.body && tr.kind === 'ENTITY') {
          entityRelations(a, diff.body, target); entityTargetsReady(a, target, diff.body);
          const kept = new Set(((diff.body as Entity).properties ?? []).map((x) => x.name));
          const gone = ((tr.body as Entity).properties ?? []).map((x) => x.name).filter((n) => !kept.has(n));
          inUse(a, target, promisesNaming(target, gone), `Cannot remove or rename ${gone.join(', ')}`);
        }
        const applied = { ...bump(tr, null, { ...diff, approved_by: a.id, approved_at: t }), updated_by: r.created_by };
        const answered = wording_request !== undefined && wordings(target).some((w) => w.id === wording_request && w.state === 'answered' && w.cr_id === id);
        saves.push({
          rec: applied, from: tr.version, type: 'apply-change', reason: comment,
          data: { change_request: id, ...flags, ...(wording_request !== undefined && { wording_request }) },
          ...(answered && { then: (tx: DB) => wordingDone(tx, a, target, [wording_request!], applied.version) }),
        });
      }
      const fixes = r.kind === 'CR' ? (r.body as { conflict?: string }).conflict : undefined;
      const wasFixing = fixes ? (get(fixes) && conflictState(get(fixes)!)) === 'fixing' : false;
      const out = commit('review', a, saves)[0];
      if (fixes && wasFixing) {
        // SM-010: the last follow-up change approved resolves the conflict.
        const cf = get(fixes);
        if (cf && conflictState(cf) === 'resolved') event(db, { actor: a.id, type: 'conflict-resolved', record_id: cf.id, reason: '', data: { change_request: id } });
      }
      if (r.kind === 'CR') {
        // SM-011: another change got to the card first, so waiting wording-only Edits on it can no longer apply.
        const { target } = r.body as { target: string };
        for (const w of wordings(target).filter((w) => w.state === 'answered' && w.cr_id && w.cr_id !== id)) {
          withdrawEdit(a, w, `${target} changed through ${id} first`);
          db.transaction((tx) => setWording(tx as DB, w.id, { state: 'outdated' }));
        }
      }
      return out;
    },

    /** A human takes back a send-back: rejected goes to draft so the agent revises it (the feedback stays in the briefing). */
    reopen(a: Actor, id: string, version: number, comment = '') {
      const r = must(id);
      if (a.role !== 'owner' && a.role !== 'reviewer') refuse('humans-only', 'Only owners and reviewers reopen records');
      if (r.status !== 'rejected') refuse('not-rejected', `${id} is ${r.status}; only rejected records reopen`, 400);
      checkVersion(r, version);
      return commit('review', a, [{ rec: bump(r, null, { status: 'draft' }), from: r.version, type: 'reopen', reason: comment }])[0];
    },

    link(a: Actor, from: string, rel: string, to: string, property = '') {
      canWrite(a);
      for (const id of [from, to]) if (!get(id)) refuse('links-resolve', `Cannot link: ${id} does not exist`, 400);
      property = property.trim();
      if (rel === 'constrains') {
        // INV-034: a promise rules over an entity, and the property it names must be one the entity has.
        const f = get(from)!, t = get(to)!;
        if (f.kind !== 'INV' || t.kind !== 'ENTITY') refuse('constrains-kinds', `constrains goes from a promise (INV) to an entity (ENTITY); ${from} is a ${f.kind} and ${to} is a ${t.kind}`, 400);
        if (property && !((t.body as Entity).properties ?? []).some((x) => x.name === property))
          refuse('constrains-unknown-property', `${to} has no property '${property}'`, 400);
      } else if (property) refuse('invalid-input', 'property goes only with rel constrains', 400);
      db.transaction((tx) => {
        tx.insert(links).values({ project_id: project, from, rel, to, property, created_by: a.id, created_at: now() })
          .onConflictDoUpdate({ target: [links.project_id, links.from, links.rel, links.to], set: { property } }).run();
        event(tx as DB, { actor: a.id, type: 'link', record_id: from, data: { rel, to, ...(property && { property }) } });
      });
      return { from, rel, to, ...(property && { property }) };
    },

    /** Remove a link: its author, or an owner or reviewer. */
    unlink(a: Actor, from: string, rel: string, to: string) {
      canWrite(a);
      const where = and(eq(links.project_id, project), eq(links.from, from), eq(links.rel, rel), eq(links.to, to));
      const l = db.select().from(links).where(where).get() ?? refuse('not-found', `No link ${from} ${rel} ${to}`, 404);
      if (l.created_by !== a.id && a.role !== 'owner' && a.role !== 'reviewer') refuse('not-your-link', 'Only who made a link, an owner or a reviewer removes it');
      db.transaction((tx) => {
        tx.delete(links).where(where).run();
        event(tx as DB, { actor: a.id, type: 'unlink', record_id: from, data: { rel, to } });
      });
      return { from, rel, to, removed: true };
    },

    /** The author takes back a record that is not approved yet (e.g. a duplicate): it becomes rejected, tagged withdrawn. */
    withdraw(a: Actor, id: string, version: number, reason: string) {
      const r = must(id);
      canWrite(a);
      if (r.created_by !== a.id && a.role !== 'owner') refuse('not-your-record', `Only ${r.created_by} (who wrote ${id}) or an owner withdraws it`);
      if (!['draft', 'in-review', 'rejected'].includes(r.status)) refuse('not-withdrawable', `${id} is ${r.status}; propose a change instead`, 400);
      checkVersion(r, version);
      if (r.kind === 'ENTITY') inUse(a, id, entityUsers(id), 'Cannot withdraw it');
      let tags = r.tags.includes('withdrawn') ? r.tags : [...r.tags, 'withdrawn'];
      const saves: Parameters<typeof commit>[2] = [];
      if (r.kind === 'CONFLICT') {
        // SM-010: an agent that rechecks and finds the disagreement gone withdraws it as 'fixed elsewhere': resolved, and its choice goes too.
        if (/fixed elsewhere/i.test(reason) && !tags.includes('fixed-elsewhere')) tags = [...tags, 'fixed-elsewhere'];
        const dec = choiceOf(id);
        if (dec && ['draft', 'in-review'].includes(dec.status))
          saves.push({ rec: bump(dec, a, { status: 'rejected', tags: dec.tags.includes('withdrawn') ? dec.tags : [...dec.tags, 'withdrawn'] }), from: dec.version, type: 'withdraw', reason: `${id} was withdrawn: ${reason}` });
      }
      return commit('update', a, [{ rec: bump(r, a, { status: 'rejected', tags }), from: r.version, type: 'withdraw', reason }, ...saves])[0];
    },

    /** Owner: a single-use invite for a role, valid 7 days: to an email (the server mails it), or a link to share. The code is returned once. */
    invite(a: Actor, role: Role, email?: string) {
      ownerOnly(a, 'invites people');
      if (role === 'agent') refuse('invalid-input', 'Agents connect with a token, not an invite', 400);
      const code = randomBytes(12).toString('base64url');
      const to = email?.trim().toLowerCase() || null;
      const row = { code: hashToken(code), project_id: project, role, email: to, created_by: a.id, created_at: now(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString() };
      db.insert(invites).values(row).run();
      event(db, { actor: a.id, type: 'invite', reason: to ? `${to} as ${role}` : `link as ${role}`, data: null });
      return { id: row.code, code, role, email: to, expires_at: row.expires_at };
    },

    /** Owner: invites nobody has opened yet. id is the code's hash, safe to show. */
    invites(a: Actor) {
      ownerOnly(a, 'sees invites');
      return db.select().from(invites).where(and(eq(invites.project_id, project), sql`${invites.used_by} is null`, gte(invites.expires_at, now()))).all()
        .map((i) => ({ id: i.code, role: i.role, email: i.email, invited_by: i.created_by, expires_at: i.expires_at }));
    },

    /** Owner: cancel an invite, or send it again (a new code, 7 more days; the old link stops working). */
    inviteChange(a: Actor, id: string, action: 'revoke' | 'resend') {
      ownerOnly(a, 'changes invites');
      const i = db.select().from(invites).where(and(eq(invites.project_id, project), eq(invites.code, id), sql`${invites.used_by} is null`)).get()
        ?? refuse('not-found', 'No such open invite', 404);
      db.delete(invites).where(eq(invites.code, id)).run();
      if (action === 'revoke') { event(db, { actor: a.id, type: 'invite-revoked', reason: i.email ?? 'link', data: null }); return { id, revoked: true }; }
      return this.invite(a, i.role as Role, i.email ?? undefined);
    },

    /**
     * Owner: a public read-only link to the spec, for people who will not sign in. The owner picks which statuses and kinds
     * show, how much of each card, and for how many days it works. The token is returned once; only its hash is kept.
     */
    shareCreate(a: Actor, i: { statuses: string[]; kinds?: string[] | null; level: ShareLevel; days: number; label?: string }) {
      ownerOnly(a, 'shares public links');
      const open = db.select().from(shareLinks).where(and(eq(shareLinks.project_id, project), sql`${shareLinks.revoked_at} is null`, gte(shareLinks.expires_at, now()))).all().length;
      if (open >= SHARE_MAX_OPEN) refuse('too-many-links', `This project has ${open} public links working. Turn some off first.`, 409);
      const kinds = i.kinds?.length ? [...new Set(i.kinds)].filter((k) => SHARE_KINDS.includes(k as Kind)) : null;
      if (i.kinds?.length && !kinds!.length) refuse('invalid-input', 'Pick at least one kind of card the spec shows', 400);
      const token = `${SHARE_PREFIX}${randomBytes(32).toString('base64url')}`;
      const row = {
        id: `sl_${randomBytes(9).toString('base64url')}`, token_hash: shareTokenHash(token), project_id: project, label: (i.label ?? '').trim().slice(0, 80),
        statuses: [...new Set(i.statuses)], kinds: kinds && kinds.length === SHARE_KINDS.length ? null : kinds, level: i.level, created_by: a.id, created_at: now(),
        expires_at: new Date(Date.now() + Math.min(SHARE_MAX_DAYS, i.days) * 864e5).toISOString(),
      };
      db.transaction((tx) => {
        tx.insert(shareLinks).values(row).run();
        event(tx as DB, { actor: a.id, type: 'share-link', reason: `public link: ${row.statuses.join(', ')}; ${row.kinds?.join(', ') ?? 'all kinds'}; ${row.level}; ${i.days} days`, data: { id: row.id } });
      });
      const { token_hash, project_id: _p, ...shown } = row;
      return { ...shown, token, opens: 0, last_opened_at: null, revoked_at: null };
    },

    /** Owner: the project's public links, working ones first; the token itself is never shown again. */
    shareLinks(a: Actor) {
      ownerOnly(a, 'sees public links');
      const t = now();
      return db.select().from(shareLinks).where(eq(shareLinks.project_id, project)).all()
        .map(({ token_hash, project_id: _p, ...l }) => ({ ...l, working: !l.revoked_at && l.expires_at > t }))
        .sort((x, y) => Number(y.working) - Number(x.working) || y.created_at.localeCompare(x.created_at));
    },

    /** Owner: turn a public link off. It stops working at once and cannot be turned back on. */
    shareRevoke(a: Actor, id: string) {
      ownerOnly(a, 'turns off public links');
      const l = db.select().from(shareLinks).where(and(eq(shareLinks.project_id, project), eq(shareLinks.id, id))).get() ?? refuse('not-found', 'No such public link', 404);
      if (!l.revoked_at) db.transaction((tx) => {
        tx.update(shareLinks).set({ revoked_at: now() }).where(eq(shareLinks.id, id)).run();
        event(tx as DB, { actor: a.id, type: 'share-link-off', reason: 'public link turned off', data: { id } });
      });
      return { id, revoked: true };
    },

    /** Owner: change a person's role or remove them. The last owner stays. */
    member(a: Actor, id: string, role: Role | 'remove') {
      ownerOnly(a, 'changes people');
      const m = db.select().from(identities).where(and(eq(identities.project_id, project), eq(identities.id, id))).get() ?? refuse('not-found', `${id} is not in this project`, 404);
      if (role === 'agent' || m!.role === 'agent') refuse('invalid-input', 'Agents are managed under Agent tokens', 400);
      const owners = db.select().from(identities).where(and(eq(identities.project_id, project), eq(identities.role, 'owner'))).all().length;
      if (m!.role === 'owner' && role !== 'owner' && owners <= 1) refuse('last-owner', 'A project needs an owner. Make someone else owner first.', 409);
      const where = and(eq(identities.project_id, project), eq(identities.id, id));
      if (role === 'remove') db.delete(identities).where(where).run();
      else db.update(identities).set({ role }).where(where).run();
      event(db, { actor: a.id, type: 'member', reason: `${id}: ${role}`, data: null });
      settleYolo(db, project, a.id);
      return { id, role };
    },

    log(a: Actor, message: string, record?: string) {
      canWrite(a);
      if (record) must(record);
      event(db, { actor: a.id, type: 'log', record_id: record ?? null, reason: message });
      return { ok: true };
    },

    recordRun(a: Actor, run: { scenario: string; target: 'old' | 'new'; commit: string; result: string; details?: string }) {
      canWrite(a);
      if (must(run.scenario).kind !== 'SC') refuse('links-resolve', `${run.scenario} is not a scenario`, 400);
      return db.transaction((tx) => {
        const row = tx.insert(runs).values({ project_id: project, at: now(), actor: a.id, details: '', ...run }).returning().get();
        event(tx as DB, { actor: a.id, type: 'run', record_id: run.scenario, reason: run.result, data: { run: row.id, target: run.target, commit: run.commit } });
        return row;
      });
    },

    /** Set how far the code is with an approved behaviour card (INV-040..042). Writes a build mark and an event, never the card. */
    buildMark(a: Actor, id: string, state: 'not-started' | 'in-progress' | 'built', proof: { commit?: string; pr?: string; run?: number } = {}, note = '') {
      canWrite(a);
      const r = must(id);
      if (r.status !== 'approved') refuse('not-approved', `${id} is ${r.status}: only approved cards get a build status`, 400);
      if (!BUILD_KINDS.includes(r.kind)) refuse('not-approved', `${r.kind} cards carry no build status; only ${BUILD_KINDS.join(', ')} do`, 400);
      if (state === 'not-started' && a.role !== 'owner' && a.role !== 'reviewer') refuse('humans-only', 'Only owners and reviewers set a card back to not started');
      const clean = Object.fromEntries(Object.entries(proof).filter(([, v]) => v !== undefined && v !== '')) as typeof proof;
      if (state === 'built') {
        if (!clean.commit && !clean.pr && clean.run === undefined) refuse('proof-required', 'A built mark needs proof: a commit, a pull request link or a passing run', 400);
        if (clean.commit && !/^[0-9a-f]{7,40}$/i.test(clean.commit)) refuse('invalid-proof', 'commit must be 7 to 40 hex characters', 400);
        if (clean.pr && !isHttpsUrl(clean.pr)) refuse('invalid-proof', 'pr must be an https link', 400);
        if (clean.run !== undefined) {
          const run = db.select().from(runs).where(and(eq(runs.project_id, project), eq(runs.id, clean.run))).get();
          const tied = run && (run.scenario === id || db.select().from(links).where(and(eq(links.project_id, project),
            or(and(eq(links.from, run.scenario), eq(links.to, id)), and(eq(links.from, id), eq(links.to, run.scenario))))).get());
          if (!run || run.result !== 'pass' || !tied) refuse('invalid-proof', `run ${clean.run} is not a passing run of a scenario linked to ${id}`, 400);
        }
      }
      return db.transaction((tx) => {
        const row = tx.insert(buildMarks).values({ project_id: project, record_id: id, state, card_version: r.version, proof: clean, note: note.slice(0, 500), by: a.id, at: now() }).returning().get();
        event(tx as DB, { actor: a.id, type: 'build', record_id: id, from_version: r.version, to_version: r.version, reason: note, data: { state, proof: clean } });
        return { id, ...builds().get(id)!, mark: row.id };
      });
    },

    /** A person asks an agent to reword a card (TERM-053). Writes a request row and an event, never the card (INV-036, INV-038). */
    wordingRequest(a: Actor, id: string, type: WordingType, note = '') {
      if (a.role !== 'owner' && a.role !== 'reviewer') refuse('reviewers-only', 'Only owners and reviewers ask an agent to reword a card');
      const r = must(id);
      if (!['draft', 'in-review', 'approved'].includes(r.status)) refuse('not-wordable', `${id} is ${r.status}; ask for wording on a draft, in-review or approved card`, 400);
      note = note.trim().slice(0, 1000);
      if (type === 'other' && !note) refuse('schema-valid', 'Say what you want in the note when the type is other', 400);
      return db.transaction((tx) => {
        const t = now();
        const row = tx.insert(wordingRequests).values({ project_id: project, record_id: id, type, note, asked_by: a.id, asked_at: t, card_version: r.version, state: 'open', updated_at: t }).returning().get();
        event(tx as DB, { actor: a.id, type: 'wording-request', record_id: id, from_version: r.version, to_version: r.version, reason: note, data: { wording_request: row.id, type } });
        const { project_id, ...w } = row;
        return w;
      });
    },

    /** The asker or an owner takes a wording request back (INV-038). The card does not change (INV-036). */
    wordingCancel(a: Actor, reqId: number) {
      const w = wording(reqId);
      if (w.asked_by !== a.id && a.role !== 'owner') refuse('not-yours', `Only ${w.asked_by} (who asked) or an owner cancels this request`);
      if (!['open', 'answered', 'outdated'].includes(w.state)) refuse('request-not-open', `Wording request ${reqId} is ${w.state}`, 400);
      if (w.state === 'answered') withdrawEdit(a, w, 'Wording request cancelled');
      db.transaction((tx) => {
        setWording(tx as DB, reqId, { state: 'cancelled' });
        event(tx as DB, { actor: a.id, type: 'wording-cancel', record_id: w.record_id, reason: '', data: { wording_request: reqId } });
      });
      return { ...w, state: 'cancelled' };
    },

    /** "Looks good": the asker (or an owner) accepts a rewrite made in place on a draft or in-review card (SC-044). */
    wordingAccept(a: Actor, reqId: number) {
      const w = wording(reqId);
      if (w.asked_by !== a.id && a.role !== 'owner') refuse('not-yours', `Only ${w.asked_by} (who asked) or an owner accepts this rewrite`);
      if (w.state !== 'answered') refuse('request-not-open', `Wording request ${reqId} is ${w.state}; only a rewrite waiting for you can be accepted`, 400);
      if (w.cr_id) refuse('use-review', `This rewrite is the change request ${w.cr_id}; approve it in review`, 400);
      db.transaction((tx) => wordingDone(tx as DB, a, w.record_id, [reqId], must(w.record_id).version));
      return { ...w, state: 'done' };
    },

    /** "Try again": the asker sends a rewrite back with a note; the request is open again and the note shows in the next briefing (SM-011). */
    wordingRetry(a: Actor, reqId: number, note: string) {
      const w = wording(reqId);
      mineToAnswer(a, w, 'asks for another try');
      if (w.state !== 'answered') refuse('request-not-open', `Wording request ${reqId} is ${w.state}; only a rewrite waiting for you can be tried again`, 400);
      note = note.trim().slice(0, 1000);
      if (!note) refuse('schema-valid', 'Say what to change in the note', 400);
      withdrawEdit(a, w, `Try again: ${note}`);
      db.transaction((tx) => {
        setWording(tx as DB, reqId, { state: 'open', cr_id: null, answered_version: null, note: addNote(w.note, note) });
        event(tx as DB, { actor: a.id, type: 'wording-retry', record_id: w.record_id, reason: note, data: { wording_request: reqId } });
      });
      return wording(reqId);
    },

    /** "Keep the old wording" (SM-011): a waiting Edit is withdrawn; a rewrite made in place is undone as a new version. */
    wordingDecline(a: Actor, reqId: number) {
      const w = wording(reqId);
      mineToAnswer(a, w, 'keeps the old wording');
      if (w.state !== 'answered') refuse('request-not-open', `Wording request ${reqId} is ${w.state}; only a rewrite waiting for you can be declined`, 400);
      if (w.cr_id) withdrawEdit(a, w, 'Kept the old wording');
      else {
        const r = must(w.record_id);
        const ev = db.select().from(events).where(and(eq(events.project_id, project), eq(events.record_id, r.id), eq(events.type, 'update'))).all()
          .reverse().find((e) => (e.data as any)?.wording_request === reqId);
        const changes = ((ev?.data as any)?.changes ?? {}) as Record<string, [unknown, unknown]>;
        const before = Object.fromEntries(Object.entries(changes).filter(([k]) => WORDING_FIELDS.includes(k)).map(([k, v]) => [k, v[0]]));
        if (Object.keys(before).length)
          commit('update', a, [{ rec: bump(r, a, before as Partial<Rec>), from: r.version, reason: 'Kept the old wording', data: { wording_request: reqId, wording_only: true } }]);
      }
      db.transaction((tx) => {
        setWording(tx as DB, reqId, { state: 'declined' });
        event(tx as DB, { actor: a.id, type: 'wording-decline', record_id: w.record_id, reason: '', data: { wording_request: reqId } });
      });
      return wording(reqId);
    },

    /** "Renew" (SM-011): an outdated request points at the card's current version and is open again. */
    wordingRenew(a: Actor, reqId: number) {
      const w = wording(reqId);
      mineToAnswer(a, w, 'renews this request');
      if (w.state !== 'outdated') refuse('request-not-outdated', `Wording request ${reqId} is ${w.state}; only a request whose card changed is renewed`, 400);
      const r = must(w.record_id);
      if (!['draft', 'in-review', 'approved'].includes(r.status)) refuse('not-wordable', `${r.id} is ${r.status}; ask for wording on a draft, in-review or approved card`, 400);
      db.transaction((tx) => {
        setWording(tx as DB, reqId, { state: 'open', card_version: r.version, cr_id: null, answered_version: null });
        event(tx as DB, { actor: a.id, type: 'wording-renew', record_id: r.id, from_version: r.version, to_version: r.version, reason: '', data: { wording_request: reqId } });
      });
      return wording(reqId);
    },

    // Approved truth for a task, agent layer only, sized to a character budget.
    feedback,

    // ---- MOD-010: discussions on choice cards. None of these writes the card itself (INV-018). ----
    /** Everything said on a choice card: assignments, proposals with every revision, threads with replies. Open to every role. */
    discussion(id: string) {
      choiceCard(id);
      return discussionOf(id);
    },

    /** A reviewer or owner asks someone to propose, or to propose and approve, on one choice card (TERM-033, SM-009). */
    assign(a: Actor, id: string, assignee: string, level: 'propose' | 'approve', note = '', replaces?: number) {
      if (!isHuman(a.role)) refuse('reviewers-only', 'Only reviewers and owners ask someone to decide');
      const r = choiceCard(id);
      discussionOpen(r);
      const role = roleOf(assignee);
      if (!role) refuse('unknown-person', `${assignee} is not a member of this project`, 400);
      if (level === 'approve' && role === 'agent') refuse('agents-never-approve', 'Agents are asked to propose only; an assignment never lets an agent approve');
      if (level === 'approve' && role === 'reader') refuse('readers-propose-only', 'Readers can be asked to propose, not to approve (DEC-026)');
      note = (note ?? '').trim();
      if (note.length > 500) refuse('invalid-input', 'note is up to 500 characters', 400);
      const old = replaces !== undefined ? assignmentsOn(id).find((x) => x.id === replaces) : undefined;
      if (replaces !== undefined) {
        if (!old || !ACTIVE.includes(old.status)) refuse('assignment-not-open', `Assignment ${replaces} is not open on ${id}`, 400);
        if (old!.assigned_by !== a.id && a.role !== 'owner') refuse('not-your-assignment', 'Only who assigned it, or an owner, reassigns it');
      }
      if (assignmentsOn(id).some((x) => x.assignee === assignee && ACTIVE.includes(x.status) && x.id !== replaces))
        refuse('already-assigned', `${assignee} is already assigned on ${id}; reassign it to change the level`, 409);
      const t = now();
      return db.transaction((tx) => {
        if (old) setAssignment(tx as DB, old.id, 'cancelled');
        const row = tx.insert(assignments).values({ project_id: project, record: id, assigned_by: a.id, assignee, level, note, status: 'open', created_at: t, updated_at: t }).returning().get();
        event(tx as DB, { actor: a.id, type: 'assign', record_id: id, reason: note, data: { assignment: row.id, assignee, level, ...(old && { replaces: old.id }) } });
        const { project_id, ...out } = row;
        return out;
      });
    },

    /** The assigner or an owner cancels an assignment nobody has answered yet (SM-009). */
    cancelAssignment(a: Actor, assignment: number) {
      if (!isHuman(a.role)) refuse('reviewers-only', 'Only reviewers and owners cancel an assignment');
      const x = db.select().from(assignments).where(and(eq(assignments.project_id, project), eq(assignments.id, assignment))).get();
      if (!x) refuse('not-found', `No assignment ${assignment}`, 404);
      if (x!.assigned_by !== a.id && a.role !== 'owner') refuse('not-your-assignment', 'Only who assigned it, or an owner, cancels it');
      if (x!.status !== 'open') refuse('assignment-not-open', `Assignment ${assignment} is ${x!.status}${x!.status === 'proposed' ? '; reassign it instead' : ''}`, 409);
      db.transaction((tx) => {
        setAssignment(tx as DB, x!.id, 'cancelled');
        event(tx as DB, { actor: a.id, type: 'assignment-cancel', record_id: x!.record, data: { assignment: x!.id, assignee: x!.assignee } });
      });
      return { ...x!, status: 'cancelled' };
    },

    /** Propose one option with a reason (TERM-034). One open proposal per person per card (DEC-006). */
    proposeOption(a: Actor, id: string, option: string, reason: string) {
      const r = choiceCard(id);
      mayDiscuss(a, r);
      discussionOpen(r);
      optionOf(r, option);
      reason = validReason(reason, 2000);
      const mine = proposalsOn(id).find((p) => p.author === a.id && p.status === 'open');
      if (mine) refuse('one-proposal-each', `You already have proposal ${mine.id} on ${id}; revise it instead`, 409);
      const asg = activeAssignment(a.id, id);
      const t = now();
      return db.transaction((tx) => {
        const p = tx.insert(proposals).values({ project_id: project, record: id, author: a.id, option, reason, revision: 1, status: 'open', assignment: asg?.id ?? null, created_at: t, updated_at: t }).returning().get();
        tx.insert(proposalRevisions).values({ proposal: p.id, revision: 1, option, reason, created_at: t }).run();
        if (asg?.status === 'open') setAssignment(tx as DB, asg.id, 'proposed');
        event(tx as DB, { actor: a.id, type: 'proposal', record_id: id, reason, data: { proposal: p.id, option, ...(asg && { assignment: asg.id }) } });
        const { project_id, ...out } = p;
        return out;
      });
    },

    /** The author revises their open proposal: a new revision; earlier ones stay readable (TERM-035, INV-020). */
    reviseProposal(a: Actor, proposal: number, option: string, reason: string) {
      const p = proposalById(proposal);
      if (!p) refuse('not-found', `No proposal ${proposal}`, 404);
      const r = choiceCard(p!.record);
      mayDiscuss(a, r);
      discussionOpen(r);
      if (p!.author !== a.id) refuse('not-your-proposal', `Only ${p!.author} revises proposal ${proposal}`);
      if (p!.status !== 'open') refuse('proposal-not-open', `Proposal ${proposal} is ${p!.status}`, 409);
      optionOf(r, option);
      reason = validReason(reason, 2000);
      const t = now();
      const revision = p!.revision + 1;
      db.transaction((tx) => {
        tx.insert(proposalRevisions).values({ proposal: p!.id, revision, option, reason, created_at: t }).run();
        tx.update(proposals).set({ option, reason, revision, updated_at: t }).where(eq(proposals.id, p!.id)).run();
        event(tx as DB, { actor: a.id, type: 'proposal-revise', record_id: p!.record, reason, data: { proposal: p!.id, revision, option } });
      });
      const { project_id, ...out } = proposalById(proposal)!;
      return out;
    },

    /** The author withdraws their open proposal; it stays on the card, folded (SM-008). */
    withdrawProposal(a: Actor, proposal: number) {
      const p = proposalById(proposal);
      if (!p) refuse('not-found', `No proposal ${proposal}`, 404);
      mayDiscuss(a, choiceCard(p!.record));
      if (p!.author !== a.id) refuse('not-your-proposal', `Only ${p!.author} withdraws proposal ${proposal}`);
      if (p!.status !== 'open') refuse('proposal-not-open', `Proposal ${proposal} is ${p!.status}`, 409);
      db.transaction((tx) => {
        tx.update(proposals).set({ status: 'withdrawn', updated_at: now() }).where(eq(proposals.id, p!.id)).run();
        event(tx as DB, { actor: a.id, type: 'proposal-withdraw', record_id: p!.record, data: { proposal: p!.id } });
      });
      return { ...p!, status: 'withdrawn' };
    },

    /** Reply in the thread under a proposal or an option (TERM-036); the thread starts with its first reply. */
    reply(a: Actor, id: string, anchor: { proposal?: number; option?: string }, text: string) {
      const r = choiceCard(id);
      mayDiscuss(a, r);
      discussionOpen(r);
      if ((anchor.proposal === undefined) === (anchor.option === undefined)) refuse('invalid-input', 'Reply under one proposal or one option', 400);
      const p = anchor.proposal !== undefined ? proposalById(anchor.proposal) : undefined;
      if (anchor.proposal !== undefined && (!p || p.record !== id)) refuse('proposal-not-found', `Proposal ${anchor.proposal} is not on ${id}`, 400);
      if (anchor.option !== undefined) optionOf(r, anchor.option);
      text = validReason(text, 4000, 'text');
      const t = now();
      return db.transaction((tx) => {
        let th = tx.select().from(threads).where(and(eq(threads.project_id, project), eq(threads.record, id),
          p ? eq(threads.proposal, p.id) : eq(threads.option, anchor.option!))).get();
        th ??= tx.insert(threads).values({ project_id: project, record: id, proposal: p?.id ?? null, option: p ? null : anchor.option!, created_at: t }).returning().get();
        const row = tx.insert(replies).values({ thread: th.id, author: a.id, text, proposal_revision: p?.revision ?? null, history: [], created_at: t }).returning().get();
        event(tx as DB, { actor: a.id, type: 'reply', record_id: id, reason: text.slice(0, 200), data: { thread: th.id, reply: row.id, ...(p ? { proposal: p.id } : { option: anchor.option }) } });
        return { ...row, record: id };
      });
    },

    /** The author edits a reply; the earlier text is kept with its time (INV-020). */
    editReply(a: Actor, reply: number, text: string) {
      const x = db.select().from(replies).where(eq(replies.id, reply)).get();
      const th = x && db.select().from(threads).where(and(eq(threads.project_id, project), eq(threads.id, x.thread))).get();
      if (!x || !th) refuse('not-found', `No reply ${reply}`, 404);
      if (x!.author !== a.id) refuse('not-your-reply', `Only ${x!.author} edits reply ${reply}`);
      text = validReason(text, 4000, 'text');
      const t = now();
      const history = [...x!.history, { text: x!.text, at: x!.edited_at ?? x!.created_at }];
      db.transaction((tx) => {
        tx.update(replies).set({ text, history, edited_at: t }).where(eq(replies.id, reply)).run();
        event(tx as DB, { actor: a.id, type: 'reply-edit', record_id: th!.record, data: { reply } });
      });
      return { ...x!, text, history, edited_at: t, record: th!.record };
    },

    /** Accept a proposal: approves the choice card with its option and writes the decision trail (INV-021, SM-008). */
    acceptProposal(a: Actor, proposal: number, version: number, comment = '', summary?: string) {
      const p = proposalById(proposal);
      if (!p) refuse('not-found', `No proposal ${proposal}`, 404);
      const r = choiceCard(p!.record);
      // INV-017: for an agent only its yolo switch counts, never an assignment; review() reads it.
      if (a.role !== 'agent' && !isHuman(a.role) && activeAssignment(a.id, r.id)?.level !== 'approve') refuse('not-assigned', `Only reviewers, owners and people asked to approve ${r.id} accept a proposal`);
      return this.review(a, r.id, version, 'approve', comment, undefined, [], [], { proposal, summary });
    },

    /** Mark a choice card's discussion as read: what came before stops showing in Waiting on you. */
    seenDiscussion(a: Actor, id: string) {
      choiceCard(id);
      const at = now();
      db.insert(discussionSeen).values({ project_id: project, who: a.id, record: id, at })
        .onConflictDoUpdate({ target: [discussionSeen.project_id, discussionSeen.who, discussionSeen.record], set: { at } }).run();
      return { record: id, at };
    },

    /**
     * Waiting on you (TERM-038): open assignments where you are asked, and activity by others since you last took part
     * or opened the card, on choice cards you assigned, proposed on or replied to.
     */
    waiting(a: Actor) {
      const items: { type: string; record: string; title: string; by: string; at: string; assignment?: number; level?: string; note?: string; proposal?: number; revision?: number; reply?: number; option?: string; text?: string }[] = [];
      const title = (id: string) => get(id)?.title ?? id;
      const mine = db.select().from(assignments).where(and(eq(assignments.project_id, project), eq(assignments.assignee, a.id), eq(assignments.status, 'open'))).all();
      for (const x of mine) items.push({ type: 'assigned', record: x.record, title: title(x.record), by: x.assigned_by, at: x.created_at, assignment: x.id, level: x.level, note: x.note });
      const evs = db.select().from(events).where(and(eq(events.project_id, project),
        inArray(events.type, ['assign', 'proposal', 'proposal-revise', 'reply', 'approve']))).orderBy(events.id).all();
      const cards = new Set(evs.filter((e) => e.actor === a.id && e.type !== 'approve').map((e) => e.record_id!).filter(Boolean));
      const seen = new Map(db.select().from(discussionSeen).where(and(eq(discussionSeen.project_id, project), eq(discussionSeen.who, a.id))).all().map((x) => [x.record, x.at]));
      for (const id of cards) {
        const rec = get(id);
        if (rec?.kind !== 'DEC') continue;
        const here = evs.filter((e) => e.record_id === id);
        // Compare by event id, not time: two events can share a millisecond. Opening the card counts up to the last event before it.
        const seenAt = seen.get(id);
        const last = Math.max(0, ...here.filter((e) => e.actor === a.id || (seenAt !== undefined && e.at <= seenAt)).map((e) => e.id));
        const assigned = here.some((e) => e.type === 'assign' && e.actor === a.id);
        for (const e of here.filter((e) => e.actor !== a.id && e.id > last)) {
          const d = (e.data ?? {}) as Record<string, any>;
          if (e.type === 'assign') continue; // an assignment to you shows above while it is open
          if (e.type === 'approve' && !assigned && !here.some((x) => x.actor === a.id && x.type === 'proposal')) continue;
          items.push({ type: e.type === 'approve' ? 'decided' : e.type, record: id, title: rec.title, by: e.actor, at: e.at,
            ...(d.proposal !== undefined && { proposal: d.proposal }), ...(d.revision !== undefined && { revision: d.revision }),
            ...(d.reply !== undefined && { reply: d.reply }), ...((d.option ?? d.decision?.chosen) && { option: d.option ?? d.decision?.chosen }),
            ...(e.reason && { text: e.reason }) });
        }
      }
      return items.sort((x, y) => y.at.localeCompare(x.at));
    },

    briefing(task: string, maxChars = 24_000, a?: Actor) {
      // INV-051: an agent learns here, each time, whether an owner lets it approve and decide right now.
      const yolo = a?.role === 'agent' ? { on: !!identityRow(db, project, a.id)?.yolo } : undefined;
      const words = [...new Set(task.toLowerCase().match(/[a-z0-9_-]{3,}/g) ?? [])];
      const approved = db.select().from(records).where(and(inRecords, eq(records.status, 'approved'))).all();
      const allLinks = db.select().from(links).where(eq(links.project_id, project)).all();
      const score = (r: Rec) => {
        if (r.kind === 'RULE' || r.kind === 'SKILL') return Infinity;
        const hay = [r.id, r.title, r.tags.join(' '), JSON.stringify(r.body)].join(' ').toLowerCase();
        return words.filter((w) => hay.includes(w)).length;
      };
      const built = builds(approved);
      const inConflict = openConflicts();
      const out = [];
      let used = 0;
      for (const r of approved.map((r) => ({ r, s: score(r) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s || x.r.id.localeCompare(y.r.id))) {
        const item = {
          id: r.r.id, kind: r.r.kind, title: r.r.title, version: r.r.version, tags: r.r.tags, body: r.r.body,
          links: allLinks.filter((l) => l.from === r.r.id || l.to === r.r.id).map(linkOut),
          // INV-034: an entity comes with the approved promises that rule over it, next to the property each names.
          ...(r.r.kind === 'ENTITY' && { promises: allLinks.filter((l) => l.rel === 'constrains' && l.to === r.r.id).flatMap((l) => {
            const p = approved.find((x) => x.id === l.from);
            return p ? [{ id: p.id, title: p.title, statement: (p.body as { statement?: string }).statement, ...(l.property && { property: l.property }) }] : [];
          }) }),
          ...(built.has(r.r.id) && { build: built.get(r.r.id)!.state }),
          ...(inConflict.has(r.r.id) && { conflicts: inConflict.get(r.r.id) }),
        };
        const size = JSON.stringify(item).length;
        if (used + size > maxChars) continue;
        used += size;
        out.push(item);
      }
      return {
        task, ...(yolo && { yolo }), workflow: yolo?.on ? YOLO_WORKFLOW : WORKFLOW, feedback: feedback(), preferences: briefPrefs(), records: out, truncated: out.length < approved.filter((r) => score(r) > 0).length,
        ...(approved.length ? {} : { note: 'No approved records yet. Draft what you learn (sk-backfill) and ask a human to approve it on the SpecKeel site.' }),
      };
    },

    me(a: Actor) {
      const p = db.select().from(projects).where(eq(projects.id, project)).get()!;
      return { id: a.id, role: a.role, project: { id: p.id, name: p.name, repo: p.repo, branch: p.branch, connected: p.connected } };
    },

    /**
     * Name and records branch (owner only). The GitHub repo is set only through the onboarding routes that check the
     * person can write there; a bare configure must never retarget sync onto someone else's installation.
     */
    configure(a: Actor, c: { branch?: string; name?: string; repo?: unknown }) {
      if (a.role !== 'owner') refuse('owner-only', 'Only the owner configures the project');
      if (c.repo !== undefined) refuse('repo-via-github', 'Link a repository from the project settings screen; configure cannot set repo', 400);
      if (c.branch !== undefined && !RECORDS_BRANCH.test(c.branch))
        refuse('invalid-input', 'branch must be under speckeel/ (for example speckeel/records), never the default branch', 400);
      const patch = { ...(c.name !== undefined ? { name: c.name } : {}), ...(c.branch !== undefined ? { branch: c.branch } : {}) };
      db.update(projects).set(patch).where(eq(projects.id, project)).run();
      event(db, { actor: a.id, type: 'configure', reason: '', data: patch });
      const { repo, branch, name } = db.select().from(projects).where(eq(projects.id, project)).get()!;
      return { id: project, name, repo, branch };
    },

    /** Events from outside (GitHub webhooks): shown on the timeline, never change records. */
    external(actor: string, type: string, reason: string, data: unknown) {
      event(db, { actor, type, reason, data });
    },

    /** Server admin: create another project with an owner (mapped to a GitHub login) and an agent; tokens are returned once. */
    createProject(a: Actor, id: string, name = id, owner_github?: string) {
      if (!isAdmin(a)) refuse('admin-only', 'Only an owner of the home project creates projects');
      if (hasProject(db, id)) refuse('exists', `Project ${id} already exists`, 409);
      const login = owner_github ?? db.select().from(identities).where(and(eq(identities.project_id, a.project), eq(identities.id, a.id))).get()?.github_login ?? undefined;
      createProject(db, id, name);
      return { project: id, owner: createIdentity(db, id, 'owner', 'owner', undefined, login).token, agent: createIdentity(db, id, 'agent', 'agent').token };
    },

    /** Event log, newest first, optionally for one record or since a time. */
    events(q: { record?: string; since?: string; limit?: number }) {
      return db.select().from(events).where(and(eq(events.project_id, project),
        q.record ? eq(events.record_id, q.record) : undefined, q.since ? gte(events.at, q.since) : undefined))
        .orderBy(desc(events.id)).limit(q.limit ?? 200).all().map(({ project_id, ...e }) => e);
    },

    // Comments are events: every role may comment, readers included; they never change a record.
    // revisit: a human's "changed my mind" on an approved record; it waits in the briefing until a change request answers it.
    // GAP-004: only owners and reviewers may flag "changed my mind" or ask for terms to be explained.
    comment(a: Actor, id: string, text: string, revisit = false, tags: string[] = [], asks: string[] = []) {
      must(id);
      asks = asks.map((x) => x.trim()).filter(Boolean);
      if ((revisit || asks.length) && !isHuman(a.role))
        refuse('reviewers-only', 'Only an owner or reviewer can flag "changed my mind" or ask for terms to be explained; plain comments are open to every role');
      tags = askTags(tags, asks);
      const data = revisit || tags.length ? { ...(revisit && { revisit }), ...(tags.length && { tags }), ...(asks.length && { asks }) } : null;
      event(db, { actor: a.id, type: 'comment', record_id: id, reason: text, data });
      return { ok: true };
    },

    createIdentity(a: Actor, id: string, role: Role, github?: string) {
      if (a.role !== 'owner') refuse('owner-only', 'Only the owner creates identities');
      return createIdentity(db, project, id, role, undefined, github, a.id);
    },

    /** Who can act in this project (owner only): agents connected over MCP show up here as agent-<login>-<client>. */
    identities(a: Actor) {
      if (a.role !== 'owner') refuse('owner-only', 'Only the owner lists identities');
      return db.select().from(identities).where(eq(identities.project_id, project)).orderBy(desc(identities.created_at)).all()
        .map((i) => {
          const base = { id: i.id, role: i.role, github: i.github_login, created_at: i.created_at, token: i.token_hash !== null };
          if (i.role !== 'agent') return base;
          // GAP-005: an agent that signed in holds no token of its own; its connection is what lets it in.
          const [c] = agentConnections(db, project, i.id);
          return { ...base, access: base.token || !!c, client: c?.client ?? null, connected_by: c?.login ?? null, yolo: { on: i.yolo, by: i.yolo_by, at: i.yolo_at } };
        });
    },

    /**
     * Owner only (INV-043): turns yolo mode on or off for one agent of this project. Off always works; on needs an agent
     * that can get in. Setting it to what it already is writes nothing.
     */
    setYolo(a: Actor, id: string, on: boolean) {
      ownerOnly(a, 'turns yolo mode on or off');
      const i = identityRow(db, project, id) ?? refuse('not-found', `${id} is not in this project`, 404);
      if (i.role !== 'agent') refuse('invalid-input', `${id} is not an agent: yolo mode is only for agents`, 400);
      if (on && !hasAccess(db, project, i)) refuse('invalid-input', `${id} has no working access to this project, so there is nothing to turn on. Connect it again first.`, 400);
      if (i.yolo !== on) db.transaction((tx) => {
        tx.update(identities).set({ yolo: on, yolo_by: a.id, yolo_at: now() }).where(and(eq(identities.project_id, project), eq(identities.id, id))).run();
        event(tx as DB, { actor: a.id, type: on ? 'yolo-on' : 'yolo-off', reason: id, data: { agent: id } });
      });
      const row = identityRow(db, project, id)!;
      return { id, yolo: { on: row.yolo, by: row.yolo_by, at: row.yolo_at } };
    },

    /** Owner only: the identity's token stops working at once (other identities and GitHub sign-in are unaffected). */
    revokeIdentity(a: Actor, id: string) {
      if (a.role !== 'owner') refuse('owner-only', 'Only the owner revokes tokens');
      if (id === a.id) refuse('not-yourself', 'You cannot revoke the token you are using', 400);
      yoloOff(db, project, id, a.id, 'it was revoked');
      const done = db.update(identities).set({ token_hash: null }).where(and(eq(identities.project_id, project), eq(identities.id, id))).run().changes;
      if (!done) refuse('not-found', `${id} does not exist`, 404);
      const rows = db.select().from(grantProjects).where(and(eq(grantProjects.project_id, project), eq(grantProjects.identity_id, id))).all();
      if (rows.length) {
        db.delete(grantProjects).where(and(eq(grantProjects.project_id, project), eq(grantProjects.identity_id, id))).run();
        for (const grant_id of new Set(rows.map((r) => r.grant_id))) {
          if (!db.select().from(grantProjects).where(eq(grantProjects.grant_id, grant_id)).get()) dropGrant(db, grant_id, a.id, 'it was revoked');
        }
      }
      event(db, { actor: a.id, type: 'token-revoked', reason: id, data: null });
      return { id, token: false };
    },
  };
}

export type Core = ReturnType<typeof createCore>;
