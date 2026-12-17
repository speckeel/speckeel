import { z } from 'zod';
import { flowSchema } from './flow.ts';
import { entitySchema } from './entity.ts';
import { conflictSchema } from './conflict.ts';

const s = z.string().min(1);
const list = z.array(s).default([]);
/** https only, no credentials: safe to render as a clickable link in the app. */
export const isHttpsUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
};
const httpsUrl = z.string().refine(isHttpsUrl, 'must be an https URL with no username or password');

// 'constrains': from a promise (INV) to the entity (ENTITY) it rules over, optionally naming one property (INV-034).
// 'involves': from a journey to each card its steps point to, kept in step with the steps' refs (INV-030).
export const RELS = ['implements', 'verifies', 'depends-on', 'supersedes', 'derived-from', 'contradicts', 'involves', 'constrains'] as const;
// No 'superseded' (DEC-001): an approved change request updates the same card in place; older versions live on the timeline.
export const STATUSES = ['draft', 'in-review', 'approved', 'rejected'] as const;
export const ROLES = ['owner', 'reviewer', 'agent', 'reader'] as const;
export type Role = (typeof ROLES)[number];

/** Plain explanations of terms a reviewer did not know, answering "Need more info" send-backs. One entry per term. */
export const glossary = z.array(z.object({ term: s.max(80), explanation: s.max(2000) }).strict()).max(30);
export const NEED_INFO = 'Need more info';

/** Build status (TERM-055): only approved behaviour cards and gaps carry one (DEC-035). 'needs-update' is worked out, never set. */
export const BUILD_KINDS: readonly string[] = ['INV', 'SM', 'SC', 'FLOW', 'REQ', 'GAP'];
export const BUILD_MARKS = ['not-started', 'in-progress', 'built'] as const;
export const BUILD_STATES = [...BUILD_MARKS, 'needs-update'] as const;
export type BuildState = (typeof BUILD_STATES)[number];
/** Fields a wording-only change may touch (TERM-054): changing them leaves a built card built. */
export const WORDING_FIELDS: readonly string[] = ['title', 'summary', 'explain', 'glossary', 'diagram'];

/** Wording request types (TERM-053). */
export const WORDING_TYPES = ['shorter', 'clearer', 'diagram', 'example', 'complete', 'other'] as const;
export type WordingType = (typeof WORDING_TYPES)[number];

/** Mermaid diagram types the app draws: a diagram must start with one of these (after optional %% comments or front matter). */
const MERMAID = /^(flowchart|graph|sequenceDiagram|stateDiagram(-v2)?|classDiagram|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|block-beta|sankey-beta|xychart-beta|C4Context)\b/;
export const isMermaid = (text: string) => {
  const lines = text.replace(/^---[\s\S]*?\n---\s*\n/, '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  return lines.length > 1 && MERMAID.test(lines[0]);
};
export const diagram = z.string().max(8000).refine((d) => d === '' || isMermaid(d), 'must be Mermaid text starting with a diagram type, e.g. "flowchart LR" or "stateDiagram-v2"');

const diff = z.object({
  title: s.max(80), summary: z.string(), explain: z.string(), body: z.record(z.string(), z.unknown()),
  tags: z.array(s), scope: z.enum(['v1', 'later']), source: z.string(), glossary, diagram,
}).partial().strict();

export const ruleBody = z.object({
  when: z.object({
    op: z.enum(['create', 'update', 'propose', 'submit', 'review', 'link']).optional(),
    kind: s.optional(),
    status: z.enum(STATUSES).optional(),
    tag: s.optional(),
    actor_role: z.enum(ROLES).optional(),
    field: s.optional(), // dotted path into the record, e.g. "body.severity"
    equals: z.unknown().optional(),
  }).strict(),
  effect: z.enum(['refuse', 'require-review', 'notify']),
  message: s,
}).strict();

// Agent-layer body schema per kind. Keys mirror the spec's "Agent body holds" column.
export const KINDS = {
  TERM: z.object({ definition: s, avoid: list, examples: list }).strict(),
  INV: z.object({ statement: s, condition: z.string().optional(), breaks: s }).strict(),
  SM: z.object({
    states: z.array(s).min(1),
    transitions: z.array(z.object({ from: s, to: s, event: s, guard: z.string().optional(), effects: list }).strict()),
  }).strict(),
  SC: z.object({ level: z.enum(['engine', 'user']), given: list, when: z.array(s).min(1), then: z.array(s).min(1), effects: list }).strict(),
  FLOW: flowSchema, // MOD-012: the journey shape, or today's simple shape (INV-031)
  REQ: z.object({ metric: s, target: z.number(), unit: z.string().optional(), method: s }).strict(),
  DEC: z.object({
    question: s,
    options: z.array(z.object({ id: s, label: s, pros: list, cons: list, must_change: z.array(s).optional() }).strict()).min(2), // must_change: cards a conflict's option would change (DEC-010)
    chosen: z.string().optional(),
    reason: z.string().optional(),
    reversible: z.boolean(),
  }).strict(),
  CR: z.object({ target: s, base_version: z.number().int(), diff, reason: s, wording_request: z.number().int().optional(), conflict: s.optional() }).strict(), // conflict: the CONFLICT this follow-up change fixes (TERM-044)
  GAP: z.object({ description: s, evidence: list, severity: z.enum(['low', 'medium', 'high', 'critical']) }).strict(),
  MOD: z.object({ boundary: s, owns: list, interfaces: list }).strict(),
  SKILL: z.object({ name: s, instructions: s, triggers: list, tools: list }).strict(),
  RULE: ruleBody,
  WORK: z.object({ task: s, assignee: z.string().optional(), records: list, pr: httpsUrl.optional() }).strict(),
  ENTITY: entitySchema, // MOD-013: one thing the product stores, with its properties and relations
  CONFLICT: conflictSchema, // MOD-011: approved cards that cannot all be true, with a quote from each side
} as const;

export type Kind = keyof typeof KINDS;
export const KIND_NAMES = Object.keys(KINDS) as Kind[];
/** SC-041: kinds a person may add from a part on the Specs page (word, promise, story, choice, gap, journey, part). */
export const ADD_KINDS: readonly Kind[] = ['TERM', 'INV', 'SC', 'DEC', 'GAP', 'FLOW', 'MOD'];

// Public read-only links (share.ts): what a link may show. Kept here, free of server code, so the web app can use them too.
/** How much of each card a link shows: the spec export's levels. */
export const SHARE_LEVELS = ['titles', 'summaries', 'standard', 'full'] as const;
export type ShareLevel = (typeof SHARE_LEVELS)[number];
/** Kinds about how agents work, not what the app is: never on a shared spec (the spec page hides them too). */
export const SHARE_HIDDEN_KINDS: readonly string[] = ['CR', 'RULE', 'SKILL', 'WORK'];
export const SHARE_KINDS = KIND_NAMES.filter((k) => !SHARE_HIDDEN_KINDS.includes(k)) as Kind[];
export const SHARE_MAX_DAYS = 90;
export const SHARE_MAX_OPEN = 20;
export const SHARE_PREFIX = 'skv_';
