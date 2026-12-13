import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { records, links, events, identities, runs } from './schema.ts';
import { KIND_NAMES } from './kinds.ts';
import { openDb, type DB } from './core.ts';

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as any)[k])]))
    : v;
export const stableJson = (v: unknown) => JSON.stringify(sortKeys(v), null, 2) + '\n';

const DIRS = [...KIND_NAMES, 'links', 'identities', 'events', 'runs'];

function put(path: string, text: string) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

/** Writes the deterministic export. Same database in, same bytes out. */
export function exportAll(db: DB, dir: string) {
  for (const d of DIRS) rmSync(join(dir, d), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  for (const r of db.select().from(records).all()) put(join(dir, r.kind, `${r.id}.json`), stableJson(r));
  for (const l of db.select().from(links).all()) put(join(dir, 'links', `${l.from}.${l.rel}.${l.to}.json`), stableJson(l));
  for (const { token_hash, ...i } of db.select().from(identities).all()) put(join(dir, 'identities', `${i.id}.json`), stableJson(i));

  const months = new Map<string, string[]>();
  for (const e of db.select().from(events).orderBy(events.id).all()) {
    const m = e.at.slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), JSON.stringify(sortKeys(e))]);
  }
  for (const [m, lines] of months) put(join(dir, 'events', `${m}.jsonl`), lines.join('\n') + '\n');

  // Runs: daily summaries only, per the spec.
  const days = new Map<string, Record<string, Record<string, Record<string, number>>>>();
  for (const r of db.select().from(runs).all()) {
    const d = days.get(r.at.slice(0, 10)) ?? {};
    const t = ((d[r.scenario] ??= {})[r.target] ??= {});
    t[r.result] = (t[r.result] ?? 0) + 1;
    days.set(r.at.slice(0, 10), d);
  }
  for (const [d, summary] of days) put(join(dir, 'runs', `${d}.json`), stableJson({ date: d, results: summary }));
}

const readJsonDir = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))) : [];

/** Rebuilds a fresh database from an export. Tokens and per-run rows are not in the export and do not come back. */
export function rebuild(dir: string, dbPath: string) {
  const db = openDb(dbPath);
  if (db.select().from(records).limit(1).all().length) throw new Error(`${dbPath} is not empty`);
  db.transaction((tx) => {
    for (const i of readJsonDir(join(dir, 'identities'))) tx.insert(identities).values(i).run();
    for (const k of KIND_NAMES) for (const r of readJsonDir(join(dir, k))) tx.insert(records).values(r).run();
    for (const l of readJsonDir(join(dir, 'links'))) tx.insert(links).values(l).run();
    const evDir = join(dir, 'events');
    if (existsSync(evDir))
      for (const f of readdirSync(evDir).sort())
        for (const line of readFileSync(join(evDir, f), 'utf8').split('\n').filter(Boolean)) tx.insert(events).values(JSON.parse(line)).run();
  });
  return db;
}
