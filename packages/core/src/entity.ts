import { z } from 'zod';

// Data entities (MOD-013). An ENTITY card describes one thing the product stores: its key, its properties with types and simple
// limits, and its relations to other entities. Rules that need words live in promise (INV) cards linked to it (INV-034), so the
// body has no free-text rule field. Kept free of server code so the web app can draw entities from the same reading.

const s = z.string().min(1);
/** TERM-050: the fixed list of property types. */
export const PROPERTY_TYPES = ['string', 'text', 'integer', 'number', 'boolean', 'date', 'datetime', 'duration', 'money', 'email', 'url', 'id', 'enum', 'json'] as const;
export const CARDINALITIES = ['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many'] as const;
export const ON_DELETE = ['cascade', 'keep', 'refuse'] as const;

const limits = z.object({
  min: z.union([z.number(), z.string()]).optional(), max: z.union([z.number(), z.string()]).optional(),
  min_length: z.number().int().nonnegative().optional(), max_length: z.number().int().nonnegative().optional(),
  pattern: z.string().optional(), values: z.array(s).optional(),
}).strict();

// The type is checked by entityShapeProblems, not here, so a type that is not on the list is refused as entity-shape (INV-032).
export const entitySchema = z.object({
  name: s,
  description: z.string().default(''),
  key: z.array(s),
  properties: z.array(z.object({
    name: s, type: s, required: z.boolean(), description: z.string().optional(), limits: limits.optional(), default: z.unknown().optional(),
    unique: z.boolean().optional(), // DEC-020: a plain 'unique' tick; uniqueness with a condition is a promise card
  }).strict()).min(1),
  relations: z.array(z.object({ name: s, to: s, cardinality: z.enum(CARDINALITIES), required: z.boolean(), on_delete: z.enum(ON_DELETE).optional() }).strict()).default([]),
}).strict();
export type Entity = z.infer<typeof entitySchema>;
export type Property = Entity['properties'][number];

const NUMBERS = ['integer', 'number', 'money', 'duration'];
const DATES = ['date', 'datetime'];
const STRINGS = ['string', 'text', 'email', 'url', 'id'];
const isDate = (t: string, v: unknown) => typeof v === 'string' && (t === 'date' ? /^\d{4}-\d{2}-\d{2}$/.test(v) : true) && !Number.isNaN(Date.parse(v));

/** Whether a value fits a property's type and limits (used for defaults). Returns the problem, or '' when it fits. */
function valueProblem(p: Property, v: unknown): string {
  const l = p.limits ?? {};
  if (NUMBERS.includes(p.type)) {
    if (typeof v !== 'number' || (p.type === 'integer' && !Number.isInteger(v))) return `is not ${p.type === 'integer' ? 'a whole number' : 'a number'}`;
    if (typeof l.min === 'number' && v < l.min) return `is below min ${l.min}`;
    if (typeof l.max === 'number' && v > l.max) return `is above max ${l.max}`;
  } else if (DATES.includes(p.type)) {
    if (!isDate(p.type, v)) return `is not a ${p.type}`;
    if (l.min !== undefined && Date.parse(v as string) < Date.parse(String(l.min))) return `is before min ${l.min}`;
    if (l.max !== undefined && Date.parse(v as string) > Date.parse(String(l.max))) return `is after max ${l.max}`;
  } else if (STRINGS.includes(p.type)) {
    if (typeof v !== 'string') return 'is not text';
    if (l.min_length !== undefined && v.length < l.min_length) return `is shorter than min_length ${l.min_length}`;
    if (l.max_length !== undefined && v.length > l.max_length) return `is longer than max_length ${l.max_length}`;
    if (l.pattern && !new RegExp(l.pattern).test(v)) return `does not match pattern ${l.pattern}`;
    if (p.type === 'email' && !/^[^@\s]+@[^@\s]+$/.test(v)) return 'is not an email address';
    if (p.type === 'url') try { new URL(v); } catch { return 'is not a URL'; }
  } else if (p.type === 'boolean') {
    if (typeof v !== 'boolean') return 'is not true or false';
  } else if (p.type === 'enum') {
    if (!l.values?.includes(v as string)) return 'is not one of its values';
  }
  return '';
}

/** INV-032: what is wrong with an entity's shape, one line per problem, each naming the property or relation. Empty when fine. */
export function entityShapeProblems(e: Entity): string[] {
  const out: string[] = [];
  const names = [...e.properties.map((p) => p.name), ...e.relations.map((r) => r.name)];
  for (const n of new Set(names.filter((x, i) => names.indexOf(x) !== i))) out.push(`the name '${n}' is used twice`);
  if (!e.key.length) out.push('key is empty: name the properties that identify one item');
  for (const k of e.key) if (!e.properties.some((p) => p.name === k)) out.push(`key names '${k}', which is not a property`);
  for (const p of e.properties) {
    const at = `property '${p.name}'`;
    if (!(PROPERTY_TYPES as readonly string[]).includes(p.type)) { out.push(`${at} has type '${p.type}', which is not on the list (${PROPERTY_TYPES.join(', ')})`); continue; }
    const l = p.limits ?? {};
    const has = (k: keyof typeof l) => l[k] !== undefined;
    const allowed = NUMBERS.includes(p.type) || DATES.includes(p.type) ? ['min', 'max'] : STRINGS.includes(p.type) ? ['min_length', 'max_length', 'pattern'] : p.type === 'enum' ? ['values'] : [];
    for (const k of Object.keys(l) as (keyof typeof l)[]) if (has(k) && !allowed.includes(k)) out.push(`${at} limit '${k}' does not fit type ${p.type}`);
    if (NUMBERS.includes(p.type)) for (const k of ['min', 'max'] as const) if (has(k) && typeof l[k] !== 'number') out.push(`${at} limit '${k}' must be a number`);
    if (DATES.includes(p.type)) for (const k of ['min', 'max'] as const) if (has(k) && !isDate(p.type, l[k])) out.push(`${at} limit '${k}' must be a ${p.type}`);
    if (typeof l.min === 'number' && typeof l.max === 'number' && l.min > l.max) out.push(`${at} min is above max`);
    if (l.min_length !== undefined && l.max_length !== undefined && l.min_length > l.max_length) out.push(`${at} min_length is above max_length`);
    if (l.pattern) try { new RegExp(l.pattern); } catch { out.push(`${at} pattern is not a valid pattern`); }
    if (p.type === 'enum' && !l.values?.length) out.push(`${at} is an enum, so it needs values`);
    if (p.default !== undefined) {
      const why = valueProblem(p, p.default);
      if (why) out.push(`${at} default ${why}`);
    }
  }
  return out;
}

/** Like entitySchema.parse, but undefined for a body that does not fit (a draft still waiting for its details). */
export function readEntity(body: unknown): Entity | undefined {
  const r = entitySchema.safeParse(body);
  return r.success ? r.data : undefined;
}
