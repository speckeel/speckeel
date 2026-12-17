// MOD-011: conflicts between approved cards. A CONFLICT card quotes each side (clash points) and never says who wins;
// a separate choice card (DEC) decides it (DEC-010).
import { z } from 'zod';

/** TERM-041: what kind of disagreement it is. */
export const CONFLICT_TYPES = ['promise-clash', 'story-breaks-promise', 'story-breaks-lifecycle', 'word-clash', 'decision-ignored', 'number-clash', 'flow-order'] as const;
export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
/** SM-010: where a conflict stands, worked out on each read. */
export const CONFLICT_STATES = ['reported', 'outdated', 'dismissed', 'fixing', 'resolved'] as const;
export type ConflictState = (typeof CONFLICT_STATES)[number] | 'withdrawn';
/** States in which a conflict is still open: the briefing warns about its cards and a duplicate is refused. */
export const OPEN_STATES: readonly ConflictState[] = ['reported', 'outdated', 'fixing'];

const s = z.string().min(1);
/** TERM-040: one side of a conflict: which card, at which version, which field, and the exact words. */
export const clashPoint = z.object({ record: s, version: z.number().int().min(1), field: s.max(200), quote: s.max(2000) }).strict();
export const conflictSchema = z.object({
  type: z.enum(CONFLICT_TYPES),
  severity: z.enum(SEVERITIES),
  clash_points: z.array(clashPoint).min(2).max(12),
  explanation: s.max(4000),
}).strict();
export type ClashPoint = z.infer<typeof clashPoint>;
export type Conflict = z.infer<typeof conflictSchema>;

/** TERM-043: type plus the sorted (card, field) pairs; quotes and versions do not count. */
export const fingerprint = (c: Pick<Conflict, 'type' | 'clash_points'>) =>
  [c.type, ...[...new Set(c.clash_points.map((p) => `${p.record}:${p.field}`))].sort()].join('|');

/** Every piece of text in a card field (a dotted path such as body.statement or summary), joined by new lines. */
export function fieldText(card: Record<string, unknown>, path: string): string | undefined {
  let v: unknown = card;
  for (const part of path.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  if (v === undefined) return undefined;
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === 'string') out.push(x);
    else if (typeof x === 'number' || typeof x === 'boolean') out.push(String(x));
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') Object.values(x).forEach(walk);
  };
  walk(v);
  return out.join('\n');
}

/** The choice option that says the two cards do not really disagree (SM-010: it dismisses the conflict). */
export const isNotAConflict = (o: { id: string; label: string }) => o.id === 'not-a-conflict' || /^not a conflict\b/i.test(o.label.trim());

export const readConflict = (body: unknown): Conflict | undefined => {
  const r = conflictSchema.safeParse(body);
  return r.success ? r.data : undefined;
};
