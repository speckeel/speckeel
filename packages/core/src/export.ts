import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { projects, records, links, events, identities, runs } from './schema.ts';
import { KIND_NAMES } from './kinds.ts';
import { createProject, type DB } from './core.ts';

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as any)[k])]))
    : v;
export const stableJson = (v: unknown) => JSON.stringify(sortKeys(v), null, 2) + '\n';

const DIRS = [...KIND_NAMES, 'links', 'identities', 'events', 'runs'];
const strip = <T extends { project_id: string }>({ project_id, ...rest }: T) => rest;

function put(path: string, text: string) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

/** Writes one project's deterministic export. Same database in, same bytes out. */
export function exportAll(db: DB, project: string, dir: string) {
  const p = db.select().from(projects).where(eq(projects.id, project)).get();
  if (!p) throw new Error(`Project ${project} does not exist`);
  for (const d of DIRS) rmSync(join(dir, d), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  put(join(dir, 'project.json'), stableJson({ id: p.id, name: p.name }));

  for (const r of db.select().from(records).where(eq(records.project_id, project)).all()) put(join(dir, r.kind, `${r.id}.json`), stableJson(strip(r)));
  for (const l of db.select().from(links).where(eq(links.project_id, project)).all()) put(join(dir, 'links', `${l.from}.${l.rel}.${l.to}.json`), stableJson(strip(l)));
  for (const { token_hash, ...i } of db.select().from(identities).where(eq(identities.project_id, project)).all())
    put(join(dir, 'identities', `${i.id}.json`), stableJson(strip(i)));

  const months = new Map<string, string[]>();
  for (const e of db.select().from(events).where(eq(events.project_id, project)).orderBy(events.id).all()) {
    const m = e.at.slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), JSON.stringify(sortKeys(strip(e)))]);
  }
  for (const [m, lines] of months) put(join(dir, 'events', `${m}.jsonl`), lines.join('\n') + '\n');

  // Runs: daily summaries only, per the spec.
  const days = new Map<string, Record<string, Record<string, Record<string, number>>>>();
  for (const r of db.select().from(runs).where(eq(runs.project_id, project)).all()) {
    const d = days.get(r.at.slice(0, 10)) ?? {};
    const t = ((d[r.scenario] ??= {})[r.target] ??= {});
    t[r.result] = (t[r.result] ?? 0) + 1;
    days.set(r.at.slice(0, 10), d);
  }
  for (const [d, summary] of days) put(join(dir, 'runs', `${d}.json`), stableJson({ date: d, results: summary }));
}

const readJsonDir = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))) : [];

/**
 * Rebuilds one project from its export into a database that may already hold other projects.
 * Tokens and per-run rows are not in the export and do not come back. Returns the project id.
 */
export function rebuild(db: DB, dir: string, project?: string) {
  const meta = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
  const id: string = project ?? meta.id;
  if (db.select().from(records).where(eq(records.project_id, id)).limit(1).all().length) throw new Error(`Project ${id} already has records`);
  const project_id = id;
  db.transaction((tx) => {
    createProject(tx as DB, id, meta.name);
    for (const i of readJsonDir(join(dir, 'identities'))) tx.insert(identities).values({ ...i, project_id }).run();
    for (const k of KIND_NAMES) for (const r of readJsonDir(join(dir, k))) tx.insert(records).values({ ...r, project_id }).run();
    for (const l of readJsonDir(join(dir, 'links'))) tx.insert(links).values({ ...l, project_id }).run();
    const evDir = join(dir, 'events');
    if (existsSync(evDir))
      for (const f of readdirSync(evDir).sort())
        for (const line of readFileSync(join(evDir, f), 'utf8').split('\n').filter(Boolean))
          tx.insert(events).values({ ...JSON.parse(line), project_id }).run();
  });
  return id;
}
