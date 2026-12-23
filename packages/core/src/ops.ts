import { z } from 'zod';
import { ADD_KINDS, BUILD_MARKS, BUILD_STATES, KIND_NAMES, RELS, ROLES, SHARE_KINDS, SHARE_LEVELS, SHARE_MAX_DAYS, STATUSES, WORDING_TYPES } from './kinds.ts';
import type { Kind } from './kinds.ts';
import type { Actor, Core } from './core.ts';

/**
 * The one operation list. HTTP routes, MCP tools and CLI commands are all generated from it,
 * so the three surfaces cannot drift. An op without `mcp` is not offered to agents.
 */
export type OpDef = {
  name: string;
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  mcp?: string;
  cli: string;
  args?: string[]; // CLI positional args, in order
  description: string;
  input: z.ZodObject<any>;
  run: (core: Core, a: Actor, i: any) => unknown;
};

const id = z.string().describe('Record id, e.g. TERM-001');
const version = z.coerce.number().int().describe('The version you read; stale versions are refused');
const fields = {
  title: z.string().min(1).max(80),
  summary: z.string().describe('Human layer: one plain sentence'),
  explain: z.string().describe('Human layer: up to 5 plain sentences'),
  body: z.record(z.string(), z.unknown()).describe('Agent layer: JSON matching the kind schema'),
  scope: z.enum(['v1', 'later']),
  source: z.string().describe('Where it came from, e.g. src/engine/run.ts:42'),
  tags: z.array(z.string()),
  glossary: z.array(z.object({ term: z.string().min(1).max(80), explanation: z.string().min(1).max(2000) }).strict()).max(30)
    .describe('Human layer: plain explanations of terms a reviewer asked about ("Need more info"). Send the whole list; one entry per term.'),
  diagram: z.string().max(8000).describe('Human layer: Mermaid text that helps people read the card, e.g. "stateDiagram-v2" then its lines. Empty string removes it.'),
};
const wordingRequest = z.coerce.number().int().optional()
  .describe('Id of an open wording request (from briefing feedback) that this rewrite answers. Only wording may change: title, summary, explain, glossary, diagram.');
const asks = z.array(z.string().min(1).max(200)).max(10).optional()
  .describe('With "Need more info": what the agent should explain, one ask each, e.g. "What is OIDC?"');
const optional = z.object(fields).partial();
// CLI flags arrive as text: "approved,in-review" is a list too.
const csv = <T extends z.ZodTypeAny>(item: T, min = 0) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v), z.array(item).min(min));

export const OPS: OpDef[] = [
  {
    name: 'briefing', method: 'GET', path: '/briefing', mcp: 'kb_briefing', cli: 'brief', args: ['task'],
    description: 'Call this first, at the start of every task: the workflow, feedback humans left on your records (handle it first), the reviewers\' preferences (follow them when drafting), plus the approved records, rules and skills relevant to the task (agent layer only).',
    input: z.object({ task: z.string().min(1), max_chars: z.coerce.number().int().optional() }),
    // DEC-007: an agent learns here which choice cards a person asked it to propose on.
    run: (c, a, i) => { const b = c.briefing(i.task, i.max_chars, a); const w = c.waiting(a); return w.length ? { ...b, waiting: w } : b; },
  },
  {
    name: 'projects', method: 'GET', path: '/projects', mcp: 'kb_projects', cli: 'projects',
    description: 'List every project this connection may work in. When the list has more than one, pass project on every other call.',
    input: z.object({}),
    run: (c) => c.connectionProjects(),
  },
  {
    name: 'find', method: 'GET', path: '/records', mcp: 'kb_search', cli: 'find',
    description: 'Find records by kind, status, tag, text, part or build status. Returns one-line summaries; approved behaviour cards also carry their build status.',
    input: z.object({ kind: z.enum(KIND_NAMES).optional(), status: z.enum(STATUSES).optional(), tag: z.string().optional(), q: z.string().optional(), build: z.enum(BUILD_STATES).optional().describe('Approved behaviour cards with this build status, e.g. not-started for what is left to build'), part: z.string().optional().describe('Only cards in this part (a MOD id)'), limit: z.coerce.number().int().optional(), order: z.enum(['id', 'leaves']).optional().describe('leaves: words and promises first, modules last'), full: z.preprocess((v) => v === 'true' || v === true, z.boolean()).optional().describe('Whole records, bodies included'), wording: z.preprocess((v) => v === 'true' || v === true, z.boolean()).optional().describe('Only cards with a wording request waiting') }),
    run: (c, _a, i) => c.find(i),
  },
  {
    name: 'get', method: 'GET', path: '/records/:id', mcp: 'kb_get', cli: 'show', args: ['id'],
    description: 'Read one record with its links. A MOD also gets children: what it holds, counted by status.',
    input: z.object({ id }),
    run: (c, _a, i) => c.get(i.id),
  },
  {
    name: 'create', method: 'POST', path: '/records', mcp: 'kb_create', cli: 'new', args: ['kind'],
    description: 'Create a draft record. Body must match the kind schema.',
    input: z.object({ kind: z.enum(KIND_NAMES), ...optional.shape, title: fields.title, body: fields.body }),
    run: (c, a, i) => c.create(a, i),
  },
  {
    name: 'add_card', method: 'POST', path: '/records/add', cli: 'add', args: ['kind', 'title'],
    description: 'Add a card as a short draft (owners and reviewers): title, one-sentence summary and what it should say; an agent fills in the details.',
    input: z.object({ kind: z.enum(ADD_KINDS as [Kind, ...Kind[]]), title: fields.title, summary: z.string().min(1).max(400), explain: z.string().min(1).max(4000), part: z.string().optional().describe('The part (MOD id) it belongs to') }),
    run: (c, a, i) => c.addCard(a, i),
  },
  {
    name: 'update', method: 'PATCH', path: '/records/:id', mcp: 'kb_update', cli: 'edit', args: ['id'],
    description: 'Edit a draft. Changing body needs an updated summary or summary_confirmed. Answer "Need more info" asks by sending glossary (the whole list) with one { term, explanation } per ask. Answer a wording request by passing wording_request and changing wording only; a card in review then stays in review.',
    input: z.object({ id, version, ...optional.shape, summary_confirmed: z.boolean().optional(), wording_request: wordingRequest }),
    run: (c, a, { id, version, summary_confirmed, wording_request, ...f }) => c.update(a, id, version, f, summary_confirmed, wording_request),
  },
  {
    name: 'propose', method: 'POST', path: '/records/:id/change-requests', mcp: 'kb_propose_change', cli: 'propose', args: ['id'],
    description: 'Propose a change to an approved record. Creates a CR in review; the record changes once it is approved. To answer "Need more info" on an approved record, put glossary in diff.',
    input: z.object({ id, version, diff: optional, reason: z.string().min(1), summary_confirmed: z.boolean().optional(), wording_request: wordingRequest,
      conflict: z.string().optional().describe('A follow-up change for a decided conflict: its CONFLICT id. The card must be one its chosen option says must change.') }),
    run: (c, a, i) => c.proposeChange(a, i.id, i.version, i.diff, i.reason, i.summary_confirmed, i.wording_request, i.conflict),
  },
  {
    name: 'submit', method: 'POST', path: '/records/:id/submit', mcp: 'kb_submit', cli: 'submit', args: ['id'],
    description: 'Submit a draft for review. Needs a summary.',
    input: z.object({ id, version }),
    run: (c, a, i) => c.submit(a, i.id, i.version),
  },
  {
    name: 'review', method: 'POST', path: '/records/:id/review', mcp: 'kb_review', cli: 'review', args: ['id', 'decision'],
    description: 'Approve, decide or send back a card in review. For owners and reviewers; an agent is refused unless an owner turned on yolo mode for this agent in this project (kb_briefing says whether it is on). An agent must give its reason in comment, and rules and learned styles always wait for a person. For a DEC, option picks the chosen option, and the comment is the reason.',
    input: z.object({ id, version, decision: z.enum(['approve', 'reject']), comment: z.string().optional(), option: z.string().optional(), tags: z.array(z.string().max(40)).max(10).optional().describe('Preset feedback on a reject, e.g. "Too vague"'), asks,
      proposal: z.coerce.number().int().optional().describe('For a DEC: the proposal being accepted'), summary: z.string().max(400).optional().describe('For a DEC: a short summary of the discussion for the decision trail') }),
    run: (c, a, i) => c.review(a, i.id, i.version, i.decision, i.comment, i.option, i.tags, i.asks, { proposal: i.proposal, summary: i.summary }),
  },
  {
    name: 'reopen', method: 'POST', path: '/records/:id/reopen', cli: 'reopen', args: ['id'],
    description: 'Take back a send-back: a rejected record returns to draft so the agent can revise it (humans only).',
    input: z.object({ id, version, comment: z.string().optional() }),
    run: (c, a, i) => c.reopen(a, i.id, i.version, i.comment),
  },
  {
    name: 'graph', method: 'GET', path: '/graph', mcp: 'kb_graph', cli: 'graph', args: ['id'],
    description: 'Relationship map: records linked to one record (links, ids named in bodies, words it uses), up to depth 2 hops; no id gives the whole project.',
    input: z.object({ id: z.string().optional(), depth: z.coerce.number().int().min(1).max(2).optional() }),
    run: (c, _a, i) => c.graph(i.id, i.depth),
  },
  {
    name: 'preferences', method: 'GET', path: '/preferences', cli: 'insights',
    description: 'What the reviewers keep approving and sending back, the plain instructions agents get from it, and the learned style cards.',
    input: z.object({}),
    run: (c) => c.preferences(),
  },
  {
    name: 'learned', method: 'POST', path: '/records/:id/learned', cli: 'learned', args: ['id'],
    description: 'Switch a learned style card on (approved, agents follow it) or off (rejected, the pattern is no longer suggested). Humans only.',
    input: z.object({ id, on: z.preprocess((v) => v === 'false' || v === '0' ? false : v, z.coerce.boolean()) }),
    run: (c, a, i) => c.setLearned(a, i.id, i.on),
  },
  {
    name: 'link', method: 'POST', path: '/links', mcp: 'kb_link', cli: 'link', args: ['from', 'rel', 'to'],
    description: 'Link two existing records. A promise (INV) constrains an entity (ENTITY); property names the one property it is about.',
    input: z.object({ from: z.string(), rel: z.enum(RELS), to: z.string(), property: z.string().optional().describe("Only with rel constrains: the entity property the promise is about") }),
    run: (c, a, i) => c.link(a, i.from, i.rel, i.to, i.property),
  },
  {
    name: 'unlink', method: 'POST', path: '/links/remove', mcp: 'kb_unlink', cli: 'unlink', args: ['from', 'rel', 'to'],
    description: 'Remove a wrong link between two records (the link\'s author, an owner or a reviewer).',
    input: z.object({ from: z.string(), rel: z.enum(RELS), to: z.string() }),
    run: (c, a, i) => c.unlink(a, i.from, i.rel, i.to),
  },
  {
    name: 'withdraw', method: 'POST', path: '/records/:id/withdraw', mcp: 'kb_withdraw', cli: 'withdraw', args: ['id'],
    description: 'Take back your own record before it is approved, e.g. a duplicate. It becomes rejected, tagged withdrawn, with your reason.',
    input: z.object({ id, version, reason: z.string().min(1) }),
    run: (c, a, i) => c.withdraw(a, i.id, i.version, i.reason),
  },
  {
    name: 'invite', method: 'POST', path: '/invites', cli: 'invite', args: ['role'],
    description: 'Invite someone for a role, single use, valid 7 days (owner only): with email the server mails it; the link is /app#/join/<code>.',
    input: z.object({ role: z.enum(ROLES), email: z.email().optional() }),
    run: (c, a, i) => c.invite(a, i.role, i.email),
  },
  {
    name: 'invites', method: 'GET', path: '/invites', cli: 'invite list',
    description: 'Open invites nobody has used yet (owner only).',
    input: z.object({}),
    run: (c, a) => c.invites(a),
  },
  {
    name: 'invite_change', method: 'POST', path: '/invites/:id/:action', cli: 'invite change', args: ['id', 'action'],
    description: 'Revoke an open invite, or resend it with a fresh code (owner only).',
    input: z.object({ id: z.string(), action: z.enum(['revoke', 'resend']) }),
    run: (c, a, i) => c.inviteChange(a, i.id, i.action),
  },
  {
    name: 'share_create', method: 'POST', path: '/share-links', cli: 'share create',
    description: 'Make a public read-only link to the spec that anyone holding it can open without signing in, for 1 to 90 days (owner only). Pick the statuses and kinds it shows and the detail level; the link is /view#<token>, shown once.',
    input: z.object({
      statuses: csv(z.enum(STATUSES), 1).describe('Which cards show, e.g. approved, or approved,in-review'),
      kinds: csv(z.enum(SHARE_KINDS)).nullable().optional().describe('Kinds to show; leave out for every kind the spec shows'),
      level: z.enum(SHARE_LEVELS).describe('titles, summaries, standard or full'),
      days: z.coerce.number().int().min(1).max(SHARE_MAX_DAYS).describe('How many days the link works'),
      label: z.string().max(80).optional().describe('A note to tell links apart, e.g. "for the team"'),
    }),
    run: (c, a, i) => c.shareCreate(a, i),
  },
  {
    name: 'share_links', method: 'GET', path: '/share-links', cli: 'share list',
    description: 'Public links to the spec, with what each shows, when it stops working and how often it was opened (owner only).',
    input: z.object({}),
    run: (c, a) => c.shareLinks(a),
  },
  {
    name: 'share_revoke', method: 'POST', path: '/share-links/:id/revoke', cli: 'share off', args: ['id'],
    description: 'Turn a public link off: it stops working at once (owner only).',
    input: z.object({ id: z.string().min(1).max(40) }),
    run: (c, a, i) => c.shareRevoke(a, i.id),
  },
  {
    name: 'member', method: 'POST', path: '/identities/:id/role', cli: 'member', args: ['id', 'role'],
    description: 'Change a person\'s role, or remove them with role "remove" (owner only). The last owner cannot be removed.',
    input: z.object({ id: z.string(), role: z.enum(['owner', 'reviewer', 'reader', 'remove']) }),
    run: (c, a, i) => c.member(a, i.id, i.role),
  },
  {
    name: 'log', method: 'POST', path: '/events', mcp: 'kb_log', cli: 'log', args: ['message'],
    description: 'Log work to the timeline, optionally against a record.',
    input: z.object({ message: z.string().min(1), record: z.string().optional() }),
    run: (c, a, i) => c.log(a, i.message, i.record),
  },
  {
    name: 'record_run', method: 'POST', path: '/runs', mcp: 'kb_record_run', cli: 'run report', args: ['scenario'],
    description: 'Record a scenario test result for a target system and commit.',
    input: z.object({ scenario: z.string(), target: z.enum(['old', 'new']), commit: z.string(), result: z.enum(['pass', 'fail', 'skip', 'error']), details: z.string().optional() }),
    run: (c, a, i) => c.recordRun(a, i),
  },
  {
    name: 'build_mark', method: 'POST', path: '/records/:id/build', mcp: 'kb_mark_build', cli: 'build', args: ['id', 'state'],
    description: 'Set how far the code is with an approved behaviour card: in-progress when you start, built with proof (commit, https pull request link or passing run id) when done. Never changes the card. Owners and reviewers may set not-started.',
    input: z.object({ id, state: z.enum(BUILD_MARKS), commit: z.string().optional(), pr: z.string().optional(), run: z.coerce.number().int().optional(), note: z.string().optional() }),
    run: (c, a, { id, state, note, ...proof }) => c.buildMark(a, id, state, proof, note),
  },
  // ---- MOD-010: discussions on choice cards ----
  {
    name: 'discussion', method: 'GET', path: '/records/:id/discussion', mcp: 'kb_discussion', cli: 'discussion', args: ['id'],
    description: 'Read the discussion on a choice card (DEC): who was asked, every proposal with its revisions, and the threads of replies.',
    input: z.object({ id }),
    run: (c, _a, i) => c.discussion(i.id),
  },
  {
    name: 'assign', method: 'POST', path: '/records/:id/assignments', cli: 'assign', args: ['id', 'assignee', 'level'],
    description: 'Ask someone to propose, or to propose and approve, on a choice card in review (reviewers and owners). replaces reassigns an open assignment.',
    input: z.object({ id, assignee: z.string().min(1), level: z.enum(['propose', 'approve']), note: z.string().max(500).optional(), replaces: z.coerce.number().int().optional() }),
    run: (c, a, i) => c.assign(a, i.id, i.assignee, i.level, i.note, i.replaces),
  },
  {
    name: 'assignment_cancel', method: 'POST', path: '/assignments/:assignment/cancel', cli: 'unassign', args: ['assignment'],
    description: 'Cancel an assignment nobody has answered yet (who assigned it, or an owner).',
    input: z.object({ assignment: z.coerce.number().int() }),
    run: (c, a, i) => c.cancelAssignment(a, i.assignment),
  },
  {
    name: 'propose_option', method: 'POST', path: '/records/:id/proposals', mcp: 'kb_propose_option', cli: 'propose-option', args: ['id', 'option', 'reason'],
    description: 'Propose one option of a choice card in review, with your reason. Agents only where a person assigned them on that card. One open proposal each; revise it to change it. A proposal never changes the card.',
    input: z.object({ id, option: z.string().min(1), reason: z.string().min(1).max(2000) }),
    run: (c, a, i) => c.proposeOption(a, i.id, i.option, i.reason),
  },
  {
    name: 'proposal_revise', method: 'POST', path: '/proposals/:proposal/revisions', mcp: 'kb_revise_proposal', cli: 'revise-proposal', args: ['proposal', 'option', 'reason'],
    description: 'Revise your open proposal: a new revision; earlier ones stay readable.',
    input: z.object({ proposal: z.coerce.number().int(), option: z.string().min(1), reason: z.string().min(1).max(2000) }),
    run: (c, a, i) => c.reviseProposal(a, i.proposal, i.option, i.reason),
  },
  {
    name: 'proposal_withdraw', method: 'POST', path: '/proposals/:proposal/withdraw', mcp: 'kb_withdraw_proposal', cli: 'withdraw-proposal', args: ['proposal'],
    description: 'Withdraw your open proposal. It stays on the card, folded.',
    input: z.object({ proposal: z.coerce.number().int() }),
    run: (c, a, i) => c.withdrawProposal(a, i.proposal),
  },
  {
    name: 'reply', method: 'POST', path: '/records/:id/replies', mcp: 'kb_reply', cli: 'reply', args: ['id', 'text'],
    description: 'Reply in a choice card\'s discussion, under one proposal or one option. Agents only where a person assigned them on that card.',
    input: z.object({ id, text: z.string().min(1).max(4000), proposal: z.coerce.number().int().optional(), option: z.string().optional() }),
    run: (c, a, i) => c.reply(a, i.id, { proposal: i.proposal, option: i.option }, i.text),
  },
  {
    name: 'reply_edit', method: 'PATCH', path: '/replies/:reply', cli: 'edit-reply', args: ['reply', 'text'],
    description: 'Edit your reply. The earlier text is kept with its time.',
    input: z.object({ reply: z.coerce.number().int(), text: z.string().min(1).max(4000) }),
    run: (c, a, i) => c.editReply(a, i.reply, i.text),
  },
  {
    name: 'accept_proposal', method: 'POST', path: '/proposals/:proposal/accept', cli: 'accept', args: ['proposal'],
    description: 'Accept a proposal: approves its choice card with that option and saves the decision trail (owners, reviewers, or someone asked to approve on that card). Someone else accepts your own proposal, unless you were asked to propose and approve.',
    input: z.object({ proposal: z.coerce.number().int(), version, comment: z.string().optional(), summary: z.string().max(400).optional() }),
    run: (c, a, i) => c.acceptProposal(a, i.proposal, i.version, i.comment, i.summary),
  },
  {
    name: 'discussion_seen', method: 'POST', path: '/records/:id/discussion/seen', cli: 'seen', args: ['id'],
    description: 'Mark a choice card\'s discussion as read, so earlier activity leaves Waiting on you.',
    input: z.object({ id }),
    run: (c, a, i) => c.seenDiscussion(a, i.id),
  },
  {
    name: 'waiting', method: 'GET', path: '/waiting', cli: 'waiting',
    description: 'Waiting on you: choice cards you were asked to decide, and new proposals, revisions, replies and decisions on choice cards you take part in.',
    input: z.object({}),
    run: (c, a) => c.waiting(a),
  },
  {
    name: 'wording_request', method: 'POST', path: '/records/:id/wording', cli: 'reword', args: ['id', 'type'],
    description: 'Ask an agent to reword a card without changing what it means or its status (owners and reviewers). The request shows in the next briefing.',
    input: z.object({ id, type: z.enum(WORDING_TYPES), note: z.string().max(1000).optional().describe('What you want; required for other') }),
    run: (c, a, i) => c.wordingRequest(a, i.id, i.type, i.note),
  },
  {
    name: 'wording_cancel', method: 'POST', path: '/wording/:request/cancel', cli: 'reword-cancel', args: ['request'],
    description: 'Take back a wording request (who asked, or an owner). The card does not change.',
    input: z.object({ request: z.coerce.number().int() }),
    run: (c, a, i) => c.wordingCancel(a, i.request),
  },
  {
    name: 'wording_accept', method: 'POST', path: '/wording/:request/accept', cli: 'reword-accept', args: ['request'],
    description: 'Looks good: accept a rewrite made in place on a draft or in-review card (who asked, or an owner).',
    input: z.object({ request: z.coerce.number().int() }),
    run: (c, a, i) => c.wordingAccept(a, i.request),
  },
  {
    name: 'wording_retry', method: 'POST', path: '/wording/:request/retry', cli: 'reword-retry', args: ['request', 'note'],
    description: 'Try again: send a rewrite back with a note (who asked, or an owner). The request is open again and the agent sees the note in its next briefing; a waiting Edit is withdrawn.',
    input: z.object({ request: z.coerce.number().int(), note: z.string().min(1).max(1000) }),
    run: (c, a, i) => c.wordingRetry(a, i.request, i.note),
  },
  {
    name: 'wording_decline', method: 'POST', path: '/wording/:request/decline', cli: 'reword-decline', args: ['request'],
    description: 'Keep the old wording (who asked, or an owner): a waiting Edit is withdrawn, and a rewrite made in place is undone as a new version.',
    input: z.object({ request: z.coerce.number().int() }),
    run: (c, a, i) => c.wordingDecline(a, i.request),
  },
  {
    name: 'wording_renew', method: 'POST', path: '/wording/:request/renew', cli: 'reword-renew', args: ['request'],
    description: 'Renew a request whose card changed since it was asked (who asked, or an owner): it points at the current version and is open again.',
    input: z.object({ request: z.coerce.number().int() }),
    run: (c, a, i) => c.wordingRenew(a, i.request),
  },
  {
    name: 'me', method: 'GET', path: '/me', cli: 'whoami',
    description: 'Who this token is: identity, role and project.',
    input: z.object({}),
    run: (c, a) => c.me(a),
  },
  {
    name: 'events', method: 'GET', path: '/events', cli: 'events',
    description: 'Event log, newest first; filter by record or since (ISO time).',
    input: z.object({ record: z.string().optional(), since: z.string().optional(), limit: z.coerce.number().int().optional() }),
    run: (c, _a, i) => c.events(i),
  },
  {
    name: 'comment', method: 'POST', path: '/records/:id/comments', cli: 'comment', args: ['id', 'text'],
    description: 'Comment on a record (any role, readers included). Stored as an event. Only owners and reviewers may set revisit or asks.',
    input: z.object({ id, text: z.string().min(1).max(2000), revisit: z.boolean().optional().describe('Changed my mind: ask the agent to propose a change to this approved record'), tags: z.array(z.string().max(40)).max(10).optional(), asks }),
    run: (c, a, i) => c.comment(a, i.id, i.text, i.revisit, i.tags, i.asks),
  },
  {
    name: 'identity_add', method: 'POST', path: '/identities', cli: 'identity add', args: ['id', 'role'],
    description: 'Create an identity and return its token once (owner only).',
    input: z.object({ id: z.string().min(1), role: z.enum(ROLES), github: z.string().optional().describe('GitHub login that signs in as this identity') }),
    run: (c, a, i) => c.createIdentity(a, i.id, i.role, i.github),
  },
  {
    name: 'identities', method: 'GET', path: '/identities', cli: 'identity list',
    description: 'List identities in the project (owner only): for each agent, whether it can still get in, the tool and person that connected it, and its yolo mode.',
    input: z.object({}),
    run: (c, a) => c.identities(a),
  },
  {
    name: 'identity_revoke', method: 'POST', path: '/identities/:id/revoke', cli: 'identity revoke', args: ['id'],
    description: 'Revoke an identity\'s token, e.g. a connected agent (owner only). It stops working at once.',
    input: z.object({ id: z.string().min(1) }),
    run: (c, a, i) => c.revokeIdentity(a, i.id),
  },
  {
    // MOD-016: not offered to agents as a tool (INV-043), and refused by role on every route.
    name: 'yolo', method: 'POST', path: '/identities/:id/yolo', cli: 'yolo', args: ['id', 'on'],
    description: 'Turn yolo mode on or off for one agent (owner only): while it is on, that agent may approve cards and decide choices in this project. on or off.',
    input: z.object({ id: z.string().min(1), on: z.preprocess((v) => (v === 'on' || v === 'true' ? true : v === 'off' || v === 'false' ? false : v), z.boolean()) }),
    run: (c, a, i) => c.setYolo(a, i.id, i.on),
  },
  {
    name: 'configure', method: 'PATCH', path: '/project', cli: 'project config',
    description: 'Set the project name and records branch (owner only; default branch speckeel/records). Link a repository from the web UI.',
    input: z.object({
      name: z.string().min(1).optional(),
      branch: z.string().regex(/^speckeel\/[\w.-]+$/, 'branch must be under speckeel/').optional(),
      // Kept so a clear refusal can say how to link; configure itself never sets repo.
      repo: z.unknown().optional(),
    }),
    run: (c, a, i) => c.configure(a, i),
  },
  {
    name: 'project_add', method: 'POST', path: '/projects', cli: 'project add', args: ['id'],
    description: 'Create a project with an owner and an agent identity; returns their tokens once (server admin only).',
    input: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), name: z.string().optional(), owner_github: z.string().optional() }),
    run: (c, a, i) => c.createProject(a, i.id, i.name, i.owner_github),
  },
];

/** Approvals reach git at once; every other write goes in the next batch. */
export const isApproval = (op: OpDef, input: Record<string, unknown>) => (op.name === 'review' && input.decision === 'approve') || op.name === 'accept_proposal';

/** HTTP client for one op: fills :params from input, GET sends the rest as query, others as JSON. */
export async function callOp(op: OpDef, input: Record<string, unknown>, conn: { url: string; token: string; project?: string }) {
  const rest = { ...input };
  const path = op.path.replace(/:(\w+)/g, (_, k) => { const v = rest[k]; delete rest[k]; return encodeURIComponent(String(v)); });
  const url = new URL(conn.url.replace(/\/$/, '') + path);
  if (op.method === 'GET') for (const [k, v] of Object.entries(rest)) if (v !== undefined) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method: op.method,
    // No token: the browser's session cookie signs in, and the project header picks which of the user's projects.
    headers: { 'content-type': 'application/json', ...(conn.token ? { authorization: `Bearer ${conn.token}` } : { 'x-speckeel-project': conn.project ?? '' }) },
    body: op.method === 'GET' ? undefined : JSON.stringify(rest),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(`${data.error?.rule}: ${data.error?.reason}`), data.error);
  return data;
}
