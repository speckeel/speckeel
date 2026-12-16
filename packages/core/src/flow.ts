import { z } from 'zod';

// Journeys (MOD-012). A FLOW body has one shape (DEC-017): actors, steps with branches, a start step and end markers.
// Cards saved in the old shape (a plain list of actor, action and story) are read as a journey with no branches (INV-031).
// Kept free of server code so the web app draws journeys from the same reading.

const s = z.string().min(1);
export const ACTOR_KINDS = ['person', 'system', 'agent'] as const;
export const END_KINDS = ['success', 'failure'] as const;

/** TERM-045 actor, TERM-046 step, TERM-047 branch (a step with two or more next entries). */
export const journeySchema = z.object({
  actors: z.array(z.object({ id: s, name: s, kind: z.enum(ACTOR_KINDS) }).strict()).min(1),
  start: s,
  steps: z.array(z.object({
    id: s,
    actor: s,
    action: s,
    refs: z.array(s).default([]),
    next: z.array(z.object({ to: s, when: z.string().optional() }).strict()).default([]),
    end: z.enum(END_KINDS).optional(),
  }).strict()).min(1),
}).strict();
export type Journey = z.infer<typeof journeySchema>;
export type JourneyStep = Journey['steps'][number];

/** Today's simple shape, still read (INV-031). */
export const oldFlowSchema = z.object({ steps: z.array(z.object({ actor: s, action: s, scenario: z.string().optional() }).strict()).min(1) }).strict();
export type OldFlow = z.infer<typeof oldFlowSchema>;

export const flowSchema = z.union([journeySchema, oldFlowSchema]);
/** A body written in the new shape names its actors or its start; anything else is checked as the old shape. */
export const isNewShape = (b: unknown) => !!b && typeof b === 'object' && ('actors' in b || 'start' in b);

/**
 * INV-031: an old-shape body read as a journey. Actors come from the distinct actor names in order, steps are s1..sN each pointing
 * to the next, a step's story becomes its refs, and the last step ends in success. A new-shape body comes back as it is.
 */
export function toJourney(body: unknown): Journey {
  if (isNewShape(body)) return journeySchema.parse(body);
  const { steps } = oldFlowSchema.parse(body);
  const names = [...new Set(steps.map((x) => x.actor))];
  const actorId = (n: string) => `a${names.indexOf(n) + 1}`;
  return {
    actors: names.map((name, i) => ({ id: `a${i + 1}`, name, kind: 'person' as const })),
    start: 's1',
    steps: steps.map((x, i) => ({
      id: `s${i + 1}`, actor: actorId(x.actor), action: x.action, refs: x.scenario ? [x.scenario] : [],
      next: i < steps.length - 1 ? [{ to: `s${i + 2}` }] : [], ...(i === steps.length - 1 && { end: 'success' as const }),
    })),
  };
}

/** Like toJourney, but returns undefined for a body that fits neither shape (a draft still waiting for its details). */
export function readJourney(body: unknown): Journey | undefined {
  try { return toJourney(body); } catch { return undefined; }
}

/** INV-028: what is wrong with a journey's shape, one line per problem, each naming the step or actor. Empty when it is fine. */
export function flowShapeProblems(j: Journey): string[] {
  const out: string[] = [];
  const dupes = (ids: string[]) => [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];
  for (const d of dupes(j.actors.map((x) => x.id))) out.push(`actor id '${d}' is used twice`);
  for (const d of dupes(j.steps.map((x) => x.id))) out.push(`step id '${d}' is used twice`);
  const actors = new Set(j.actors.map((x) => x.id));
  const steps = new Set(j.steps.map((x) => x.id));
  if (!steps.has(j.start)) out.push(`start '${j.start}' is not a step`);
  for (const st of j.steps) {
    if (!actors.has(st.actor)) out.push(`step '${st.id}' names actor '${st.actor}', which is not in actors`);
    for (const n of st.next) if (!steps.has(n.to)) out.push(`step '${st.id}' points to '${n.to}', which is not a step`);
    if (st.next.length > 1) for (const n of st.next) if (!n.when?.trim()) out.push(`step '${st.id}' branches to '${n.to}' without a condition (when)`);
  }
  return out;
}

/** INV-029: the submit checks. Steps not reachable from start, and steps that neither go on nor end; plus whether any path ends well. */
export function flowPathProblems(j: Journey) {
  const byId = new Map(j.steps.map((x) => [x.id, x]));
  const seen = new Set<string>();
  for (const queue = [j.start]; queue.length;) {
    const id = queue.shift()!;
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    queue.push(...byId.get(id)!.next.map((n) => n.to));
  }
  return {
    unreachable: j.steps.filter((x) => !seen.has(x.id)),
    deadEnds: j.steps.filter((x) => !x.next.length && !x.end),
    noSuccess: !j.steps.some((x) => x.end === 'success'),
  };
}
/** How a refusal names a step: its id and what happens in it. */
export const stepName = (x: JourneyStep) => `'${x.id}' (${x.action})`;

/** A step ref: a card id, or a life cycle move written SM-id:from>to (TERM-046). */
export function parseRef(ref: string) {
  const m = /^([A-Z]+-\d+)(?::(.+)>(.+))?$/.exec(ref);
  return m ? { id: m[1], kind: m[1].split('-')[0], move: m[2] !== undefined ? { from: m[2], to: m[3] } : undefined } : undefined;
}
export const REF_KINDS: readonly string[] = ['SC', 'SM', 'REQ'];
