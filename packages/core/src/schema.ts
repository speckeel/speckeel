import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';

const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>();
const project_id = () => text('project_id').notNull().references(() => projects.id);

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  created_at: text('created_at').notNull(),
  // Git sync target: owner/name on GitHub and the branch the export is committed to.
  repo: text('repo'),
  branch: text('branch').notNull().default('speckeel/records'),
  synced_event: integer('synced_event').notNull().default(0),
  // False once the GitHub App is uninstalled from the repo (or the repo removed from the installation).
  connected: integer('connected', { mode: 'boolean' }).notNull().default(true),
});

export const records = sqliteTable('records', {
  project_id: project_id(),
  id: text('id').notNull(),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  explain: text('explain').notNull().default(''),
  body: json<Record<string, unknown>>('body').notNull(),
  status: text('status').notNull(),
  scope: text('scope').notNull().default('v1'),
  source: text('source').notNull().default(''),
  version: integer('version').notNull(),
  tags: json<string[]>('tags').notNull(),
  // Plain explanations of terms a reviewer asked about ("Need more info: what is OIDC?"), written by agents.
  glossary: json<{ term: string; explanation: string }[]>('glossary').notNull().default([]),
  // Human layer: an optional Mermaid diagram that helps people read the card (DEC-031). Agents build from body, not this.
  diagram: text('diagram').notNull().default(''),
  created_by: text('created_by').notNull(),
  updated_by: text('updated_by').notNull(),
  approved_by: text('approved_by'),
  approved_at: text('approved_at'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
}, (t) => [primaryKey({ columns: [t.project_id, t.id] })]);

export const links = sqliteTable('links', {
  project_id: project_id(),
  from: text('from').notNull(),
  rel: text('rel').notNull(),
  to: text('to').notNull(),
  // INV-034: a 'constrains' link may name the entity property a promise is about; '' when it names none.
  property: text('property').notNull().default(''),
  created_by: text('created_by').notNull(),
  created_at: text('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.project_id, t.from, t.rel, t.to] })]);

// id is a per-project sequence, so a project's events rebuild with the same ids next to other projects.
export const events = sqliteTable('events', {
  project_id: project_id(),
  id: integer('id').notNull(),
  at: text('at').notNull(),
  actor: text('actor').notNull(),
  type: text('type').notNull(),
  record_id: text('record_id'),
  from_version: integer('from_version'),
  to_version: integer('to_version'),
  reason: text('reason').notNull().default(''),
  data: json<unknown>('data'),
}, (t) => [primaryKey({ columns: [t.project_id, t.id] })]);

export const identities = sqliteTable('identities', {
  project_id: project_id(),
  id: text('id').notNull(),
  role: text('role').notNull(),
  token_hash: text('token_hash').unique(),
  github_login: text('github_login'),
  created_at: text('created_at').notNull(),
  // Yolo mode (TERM-057): while true, this agent may approve and decide in this project. Off by default; only the op yolo
  // turns it on (INV-043), and anything that changes the agent's access turns it off (INV-044). Read on every review (INV-045).
  yolo: integer('yolo', { mode: 'boolean' }).notNull().default(false),
  yolo_by: text('yolo_by'),
  yolo_at: text('yolo_at'),
}, (t) => [primaryKey({ columns: [t.project_id, t.id] })]);

// One remote agent connection: the bearer token is the grant, and it may cover several projects.
// Agent identities in those projects carry no token of their own; the grant is the credential.
export const grants = sqliteTable('grants', {
  id: text('id').primaryKey(),
  token_hash: text('token_hash').notNull().unique(),
  login: text('login').notNull(),
  client_name: text('client_name').notNull(),
  client_id: text('client_id').notNull(),
  created_at: text('created_at').notNull(),
});

export const grantProjects = sqliteTable('grant_projects', {
  grant_id: text('grant_id').notNull().references(() => grants.id),
  project_id: project_id(),
  identity_id: text('identity_id').notNull(),
}, (t) => [primaryKey({ columns: [t.grant_id, t.project_id] })]);

export const runs = sqliteTable('runs', {
  id: integer('id').primaryKey(),
  project_id: project_id(),
  at: text('at').notNull(),
  actor: text('actor').notNull(),
  scenario: text('scenario').notNull(),
  target: text('target').notNull(),
  commit: text('commit').notNull(),
  result: text('result').notNull(),
  details: text('details').notNull().default(''),
});

// Build marks: how far the code is with an approved behaviour card (TERM-055). Never edited or deleted; the latest counts.
// Kept apart from records so marking a card built never changes its review status or version (INV-040).
export const buildMarks = sqliteTable('build_marks', {
  id: integer('id').primaryKey(),
  project_id: project_id(),
  record_id: text('record_id').notNull(),
  state: text('state').notNull(),
  card_version: integer('card_version').notNull(),
  proof: json<{ commit?: string; pr?: string; run?: number }>('proof').notNull(),
  note: text('note').notNull().default(''),
  by: text('by').notNull(),
  at: text('at').notNull(),
});

// Wording requests (TERM-053): a person asks an agent to reword one card without changing what it means or its status.
// Kept apart from records so asking never changes the card (INV-036). state: open, answered, done, declined, cancelled, outdated (SM-011)
// (an open request also reads as outdated when the card's content changed some other way first).
export const wordingRequests = sqliteTable('wording_requests', {
  id: integer('id').primaryKey(),
  project_id: project_id(),
  record_id: text('record_id').notNull(),
  type: text('type').notNull(),
  note: text('note').notNull().default(''),
  asked_by: text('asked_by').notNull(),
  asked_at: text('asked_at').notNull(),
  card_version: integer('card_version').notNull(),
  state: text('state').notNull(),
  cr_id: text('cr_id'),
  answered_version: integer('answered_version'),
  updated_at: text('updated_at').notNull(),
});

// Invites: an owner hands out a code for a role (to an email, or as a link to share); the first person to open it joins the
// project. Single use, 7 days. `code` holds the sha256 of the code, never the code itself.
export const invites = sqliteTable('invites', {
  code: text('code').primaryKey(),
  email: text('email'),
  used_at: text('used_at'),
  project_id: project_id(),
  role: text('role').notNull(),
  created_by: text('created_by').notNull(),
  created_at: text('created_at').notNull(),
  expires_at: text('expires_at').notNull(),
  used_by: text('used_by'),
});

// Email sign-in links: the sealed token is shown once in the mail; only its hash is stored here so a second open is refused.
export const loginLinks = sqliteTable('login_links', {
  token_hash: text('token_hash').primaryKey(),
  email: text('email').notNull(),
  expires_at: text('expires_at').notNull(),
  used_at: text('used_at'),
});

// Public read-only links: an owner shares the spec with people who will not sign in. Anyone holding the link reads what the
// link's options allow, until it expires or the owner turns it off. `token_hash` holds the sha256 of the token, never the token.
export const shareLinks = sqliteTable('share_links', {
  id: text('id').primaryKey(),
  token_hash: text('token_hash').notNull().unique(),
  project_id: project_id(),
  label: text('label').notNull().default(''),
  // Which statuses and kinds show (kinds null = every kind the spec shows), and how much of each card.
  statuses: json<string[]>('statuses').notNull(),
  kinds: json<string[] | null>('kinds'),
  level: text('level').notNull(),
  created_by: text('created_by').notNull(),
  created_at: text('created_at').notNull(),
  expires_at: text('expires_at').notNull(),
  revoked_at: text('revoked_at'),
  opens: integer('opens').notNull().default(0),
  last_opened_at: text('last_opened_at'),
});

// Discussions on choice cards (MOD-010). Kept apart from records so a discussion never changes the card (INV-018).
// Assignment (TERM-033): a reviewer or owner asks someone to propose (or propose and approve) on one DEC.
// status: open, proposed, closed, cancelled (SM-009).
export const assignments = sqliteTable('assignments', {
  id: integer('id').primaryKey(),
  project_id: project_id(),
  record: text('record').notNull(),
  assigned_by: text('assigned_by').notNull(),
  assignee: text('assignee').notNull(),
  level: text('level').notNull(),
  note: text('note').notNull().default(''),
  status: text('status').notNull(),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
});
// Proposal (TERM-034): one option with a reason. status: open, accepted, set-aside, withdrawn (SM-008).
export const proposals = sqliteTable('proposals', {
  id: integer('id').primaryKey(),
  project_id: project_id(),
  record: text('record').notNull(),
  author: text('author').notNull(),
  option: text('option').notNull(),
  reason: text('reason').notNull(),
  revision: integer('revision').notNull(),
  status: text('status').notNull(),
  assignment: integer('assignment'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
});
// Proposal revision (TERM-035): never changed or deleted (INV-020).
export const proposalRevisions = sqliteTable('proposal_revisions', {
  proposal: integer('proposal').notNull(),
  revision: integer('revision').notNull(),
  option: text('option').notNull(),
  reason: text('reason').notNull(),
  created_at: text('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.proposal, t.revision] })]);
// Discussion thread (TERM-036): under a proposal or an option of one DEC.
export const threads = sqliteTable('threads', {
  id: integer('id').primaryKey(),
  project_id: project_id(),
  record: text('record').notNull(),
  proposal: integer('proposal'),
  option: text('option'),
  created_at: text('created_at').notNull(),
});
// A reply; editing keeps each earlier text with its time in history (INV-020).
export const replies = sqliteTable('replies', {
  id: integer('id').primaryKey(),
  thread: integer('thread').notNull(),
  author: text('author').notNull(),
  text: text('text').notNull(),
  proposal_revision: integer('proposal_revision'),
  history: json<{ text: string; at: string }[]>('history').notNull(),
  created_at: text('created_at').notNull(),
  edited_at: text('edited_at'),
});
// When a person last opened a choice card's discussion: what came after shows in their Waiting on you (TERM-038).
export const discussionSeen = sqliteTable('discussion_seen', {
  project_id: project_id(),
  who: text('who').notNull(),
  record: text('record').notNull(),
  at: text('at').notNull(),
}, (t) => [primaryKey({ columns: [t.project_id, t.who, t.record] })]);
