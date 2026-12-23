import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { projects, records, links, events, identities, runs } from './schema.ts';
import { KIND_NAMES } from './kinds.ts';
import { createProject, logEvent, type DB } from './core.ts';

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as any)[k])]))
    : v;
export const stableJson = (v: unknown) => JSON.stringify(sortKeys(v), null, 2) + '\n';

export const EXPORT_DIRS = [...KIND_NAMES, 'links', 'identities', 'events', 'runs'];
const strip = <T extends { project_id: string }>({ project_id, ...rest }: T) => rest;

/** One project's deterministic export as relative path (forward slashes) to text. Same database in, same bytes out. */
export function exportFiles(db: DB, project: string) {
  const p = db.select().from(projects).where(eq(projects.id, project)).get();
  if (!p) throw new Error(`Project ${project} does not exist`);
  const files = new Map<string, string>();
  const put = (path: string, text: string) => files.set(path, text);
  put('project.json', stableJson({ id: p.id, name: p.name }));

  // An empty glossary or diagram is left out, so records nobody asked about export byte for byte as before they existed.
  // A diagram also gets a Markdown file next to its card, so GitHub draws it (SC-045); rebuild reads only the JSON.
  for (const r of db.select().from(records).where(eq(records.project_id, project)).all()) {
    const { glossary, diagram, ...rest } = strip(r);
    put(`${r.kind}/${r.id}.json`, stableJson({ ...rest, ...(glossary.length && { glossary }), ...(diagram && { diagram }) }));
    if (diagram) put(`${r.kind}/${r.id}.diagram.md`, `# ${r.id}: ${r.title}\n\n\`\`\`mermaid\n${diagram.trimEnd()}\n\`\`\`\n`);
  }
  for (const l of db.select().from(links).where(eq(links.project_id, project)).all()) {
    const { property, ...rest } = strip(l); // a link that names no property is written as it was before INV-034
    put(`links/${l.from}.${l.rel}.${l.to}.json`, stableJson(property ? { ...rest, property } : rest));
  }
  // Yolo mode shows in the export only while it is on, so an identity without it is written as before the switch existed.
  for (const { token_hash, yolo, yolo_by, yolo_at, ...i } of db.select().from(identities).where(eq(identities.project_id, project)).all())
    put(`identities/${i.id}.json`, stableJson({ ...strip(i), ...(yolo && { yolo, yolo_by, yolo_at }) }));

  const months = new Map<string, string[]>();
  for (const e of db.select().from(events).where(eq(events.project_id, project)).orderBy(events.id).all()) {
    const m = e.at.slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), JSON.stringify(sortKeys(strip(e)))]);
  }
  for (const [m, lines] of months) put(`events/${m}.jsonl`, lines.join('\n') + '\n');

  // Runs: daily summaries only, per the spec.
  const days = new Map<string, Record<string, Record<string, Record<string, number>>>>();
  for (const r of db.select().from(runs).where(eq(runs.project_id, project)).all()) {
    const d = days.get(r.at.slice(0, 10)) ?? {};
    const t = ((d[r.scenario] ??= {})[r.target] ??= {});
    t[r.result] = (t[r.result] ?? 0) + 1;
    days.set(r.at.slice(0, 10), d);
  }
  for (const [d, summary] of days) put(`runs/${d}.json`, stableJson({ date: d, results: summary }));
  return files;
}

/** Writes one project's export to a folder, replacing what an earlier export left there. */
export function exportAll(db: DB, project: string, dir: string) {
  const files = exportFiles(db, project);
  for (const d of EXPORT_DIRS) rmSync(join(dir, d), { recursive: true, force: true });
  for (const [rel, text] of files) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
}

const readJsonDir = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))) : [];

/**
 * Rebuilds one project from its export into a database that may already hold other projects.
 * Tokens and per-run rows are not in the export and do not come back, and every agent's yolo mode is off whatever the
 * files say (INV-044). Returns the project id.
 */
export function rebuild(db: DB, dir: string, project?: string) {
  const meta = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
  const id: string = project ?? meta.id;
  if (db.select().from(records).where(eq(records.project_id, id)).limit(1).all().length) throw new Error(`Project ${id} already has records`);
  const project_id = id;
  db.transaction((tx) => {
    createProject(tx as DB, id, meta.name);
    const wasOn: string[] = [];
    for (const i of readJsonDir(join(dir, 'identities'))) {
      const row = i as { id?: string; role?: string; github_login?: string | null; created_at?: string; yolo?: unknown };
      if (typeof row.id !== 'string' || typeof row.role !== 'string') continue;
      tx.insert(identities).values({
        project_id, id: row.id, role: row.role, token_hash: null, yolo: false,
        github_login: typeof row.github_login === 'string' ? row.github_login : null,
        created_at: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
      }).run();
      if (row.yolo) wasOn.push(row.id);
    }
    for (const k of KIND_NAMES) for (const r of readJsonDir(join(dir, k))) tx.insert(records).values({ ...r, project_id }).run();
    for (const l of readJsonDir(join(dir, 'links'))) tx.insert(links).values({ ...l, project_id }).run();
    const evDir = join(dir, 'events');
    if (existsSync(evDir))
      for (const f of readdirSync(evDir).sort())
        for (const line of readFileSync(join(evDir, f), 'utf8').split('\n').filter(Boolean))
          tx.insert(events).values({ ...JSON.parse(line), project_id }).run();
    for (const agent of wasOn) logEvent(tx as DB, id, { actor: 'speckeel', type: 'yolo-off', reason: `${agent} (the project was rebuilt from its export)`, data: { agent, cause: 'the project was rebuilt from its export' } });
  });
  return id;
}
