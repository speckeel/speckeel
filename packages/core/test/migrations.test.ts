import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/index.ts';

const folder = fileURLToPath(new URL('../drizzle', import.meta.url));
const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };
const tables = (db: ReturnType<typeof openDb>) =>
  db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`).map((t) => t.name).filter((n) => !n.startsWith('_') && !n.startsWith('sqlite_'));

const columns = (db: ReturnType<typeof openDb>) => Object.fromEntries(tables(db).map((t) =>
  [t, db.all<{ name: string }>(sql.raw(`select name from pragma_table_info('${t}') order by name`)).map((x) => x.name)]));

describe('database migrations', () => {
  // Drizzle runs a migration only when its time is later than the last one the database ran, so a migration dated
  // earlier than the one before it is skipped on every existing database (a fresh one still gets it, so tests pass).
  it('dates each migration after the one before it', () => {
    for (let i = 1; i < journal.entries.length; i++)
      expect(journal.entries[i].when, `${journal.entries[i].tag} must be dated after ${journal.entries[i - 1].tag}`).toBeGreaterThan(journal.entries[i - 1].when);
  });

  it('brings a database made at any earlier version up to every table and column', () => {
    const fresh = columns(openDb());
    for (let k = 1; k < journal.entries.length; k++) {
      const dir = mkdtempSync(join(tmpdir(), 'sk-migrate-'));
      const old = join(dir, 'drizzle');
      cpSync(folder, old, { recursive: true });
      writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, k) }));
      const path = join(dir, 'old.db');
      const sqlite = new Database(path);
      migrate(drizzle(sqlite), { migrationsFolder: old });
      sqlite.close();
      expect(columns(openDb(path)), `upgrading from ${journal.entries[k - 1].tag}`).toEqual(fresh);
    }
  });

  // INV-044: yolo mode is off for every agent that exists when the feature ships.
  it('turns yolo mode off for every identity a database had before 0013', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-migrate-'));
    const old = join(dir, 'drizzle');
    cpSync(folder, old, { recursive: true });
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 13) }));
    const path = join(dir, 'old.db');
    const sqlite = new Database(path);
    migrate(drizzle(sqlite), { migrationsFolder: old });
    sqlite.exec("insert into projects (id, name, created_at) values ('p', 'p', 'x'); insert into identities (project_id, id, role, token_hash, created_at) values ('p', 'agent', 'agent', 'h', 'x'), ('p', 'baz', 'owner', null, 'x')");
    sqlite.close();
    const db = openDb(path);
    expect(db.all(sql`select id, yolo, yolo_by, yolo_at from identities order by id`)).toEqual([
      { id: 'agent', yolo: 0, yolo_by: null, yolo_at: null }, { id: 'baz', yolo: 0, yolo_by: null, yolo_at: null }]);
  });
});
