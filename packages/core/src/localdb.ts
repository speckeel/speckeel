import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { stableJson } from './export.ts';

// GAP-007: a local setup keeps its database in the user's data folder, not in the project folder where agents work.
// .speckeel/config.json names it ("database"), so moving the project folder does not lose it.

/** The user's data folder for SpecKeel. XDG_DATA_HOME moves it, on every system. */
export function dataDir(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform) {
  const base = env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME
    : platform === 'win32' ? env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    : platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
    : join(homedir(), '.local', 'share');
  return join(base, 'speckeel');
}

/** A name for a new local database: readable, and different for two projects with the same name. */
export const newDatabaseName = (project: string) =>
  `${project.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project'}-${randomBytes(6).toString('hex')}`;

/** Where a named local database lives. The name comes from a file in the project folder, so it may never be a path. */
export function databasePath(name: string) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error('"database" in .speckeel/config.json is not a database name; it is letters, digits and dashes, written by `speckeel init --local`');
  const dir = dataDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, `${name}.db`);
}

const inFolder = (cwd: string) => join(cwd, '.speckeel', 'speckeel.db');

/**
 * The database of the local setup in this folder. A setup made before GAP-007 was fixed has it in the project folder: it is
 * moved out, with everything in it, the first time a command opens it. `create` is for commands that may start an empty one.
 */
export function localDatabase({ create = false, cwd = process.cwd(), say = (s: string) => console.error(s) } = {}): string {
  const file = join(cwd, '.speckeel', 'config.json');
  const old = inFolder(cwd);
  if (!existsSync(file)) {
    // No setup made by init here, so nothing says whose database this is: use it where it is.
    if (existsSync(old)) return old;
    throw new Error('No local SpecKeel setup in this folder: run `speckeel init --local`, or pass --db PATH');
  }
  const config = JSON.parse(readFileSync(file, 'utf8')) as { project?: string; database?: string };
  const name = config.database ?? newDatabaseName(config.project ?? 'project');
  const path = databasePath(name);
  const remember = () => { if (config.database === undefined) writeFileSync(file, stableJson({ ...config, database: name })); };
  if (existsSync(path)) {
    if (existsSync(old)) say(`Note: .speckeel/speckeel.db is not used. This project's database is ${path}`);
    return path;
  }
  if (existsSync(old)) {
    moveDatabase(old, path, remember);
    say(`Moved this project's database out of the project folder, where agents could edit it. It is now ${path}`);
    return path;
  }
  if (!create) throw new Error(`No local database for this project on this computer${config.database ? ` (${path})` : ''}. Rebuild it with \`speckeel rebuild\`, or pass --db PATH`);
  remember();
  return path;
}

/** Copies a database whole, checks the copy, and only then removes the original. Any failure leaves the original as it was. */
function moveDatabase(from: string, to: string, done: () => void) {
  const db = new Database(from, { timeout: 1000 });
  try {
    try {
      // Leaving WAL needs every other connection closed, so this refuses while a server still has the database open.
      db.pragma('journal_mode = DELETE');
      db.exec('BEGIN EXCLUSIVE');
    } catch (e) {
      if (!String((e as { code?: string }).code).startsWith('SQLITE_BUSY')) throw e;
      throw new Error('This project\'s database has to move out of the project folder, but something still has it open. Stop the running `speckeel serve`, then run this again.');
    }
    let made = false;
    try {
      writeFileSync(to, db.serialize(), { flag: 'wx', mode: 0o600, flush: true });
      made = true;
      const copy = new Database(to, { readonly: true });
      try {
        if (copy.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error(`The copy of ${from} did not check out`);
      } finally { copy.close(); }
      done();
    } catch (e) {
      if (made) rmSync(to, { force: true });
      throw e;
    }
  } finally { db.close(); }
  for (const end of ['', '-wal', '-shm']) rmSync(from + end, { force: true });
}
