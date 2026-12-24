import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createCore, createIdentity, createProject, dataDir, openDb } from '@speckeel/core';
import { createApp } from '@speckeel/server';

const CLI = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const noSync = { run: async () => {}, touch: () => {} };
const DATA = mkdtempSync(join(tmpdir(), 'sk-data-'));
const cli = (args: string[], cwd: string, env: Record<string, string> = {}) => new Promise<{ code: number; out: string; err: string }>((done) =>
  execFile(process.execPath, [CLI, ...args], { cwd, env: { PATH: process.env.PATH!, XDG_DATA_HOME: DATA, ...env } }, (e, out, err) => done({ code: e ? 1 : 0, out, err })));

const db = openDb();
createProject(db, 'p');
const sara = createIdentity(db, 'p', 'sara', 'reviewer').token;
let url = '';
let server: ReturnType<typeof serve>;
beforeAll(async () => {
  server = serve({ fetch: createApp(db, undefined, {}, noSync).fetch, port: 0 });
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { server.close(); });

describe('GAP-006: a local setup never keeps a person\'s token in the project folder', () => {
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true, recursive: true } as any).filter((f: any) => f.isFile()).map((f: any) => join(f.parentPath, f.name));

  it('init --local shows the owner token once and saves only the agent\'s; commands act as the agent unless a person passes theirs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-local-'));
    const { out } = await cli(['init', '--local', '--name', 'demo'], dir);
    const owner = out.match(/sk_[\w-]+/)![0];
    expect(out).toMatch(/shown only this once/);
    const secrets = JSON.parse(readFileSync(join(dir, '.speckeel', '.secrets.json'), 'utf8'));
    expect(Object.keys(secrets)).toEqual(['agent']);
    expect(secrets.agent).not.toBe(owner);
    for (const f of walk(dir)) expect(readFileSync(f, 'utf8'), f).not.toContain(owner);
    // Serve that database here and point the folder at it.
    const { database } = JSON.parse(readFileSync(join(dir, '.speckeel', 'config.json'), 'utf8'));
    const local = openDb(join(DATA, 'speckeel', `${database}.db`));
    const s = serve({ fetch: createApp(local, undefined, {}, noSync).fetch, port: 0 });
    await new Promise((r) => s.once('listening', r));
    const at = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    writeFileSync(join(dir, '.speckeel', 'config.json'), JSON.stringify({ project: 'demo', server: at }));
    try {
      expect(JSON.parse((await cli(['whoami'], dir)).out)).toMatchObject({ id: 'agent', role: 'agent' });
      expect(JSON.parse((await cli(['whoami', '--token', owner], dir)).out)).toMatchObject({ id: 'owner', role: 'owner' });
      expect(JSON.parse((await cli(['whoami'], dir, { SPECKEEL_TOKEN: owner })).out)).toMatchObject({ role: 'owner' });
      // An agent with a terminal here cannot act as the owner.
      expect(await cli(['identity', 'list'], dir)).toMatchObject({ code: 1, err: expect.stringMatching(/owner-only[\s\S]*adding --token/) });
      expect(await cli(['identity', 'list', '--token', owner], dir)).toMatchObject({ code: 0 });
      // 'invite list' and 'invite change' are commands of their own, not an invite with the role "list".
      expect(JSON.parse((await cli(['invite', 'reader', '--token', owner], dir)).out)).toMatchObject({ role: 'reader' });
      const invites = JSON.parse((await cli(['invite', 'list', '--token', owner], dir)).out);
      expect(invites).toMatchObject([{ role: 'reader' }]);
      expect((await cli(['invite', 'change', String(invites[0].id), 'revoke', '--token', owner], dir)).code).toBe(0);
      expect(JSON.parse((await cli(['invite', 'list', '--token', owner], dir)).out)).toEqual([]);
      // --version after a command is the card's version, not a request for the CLI's own.
      expect((await cli(['submit', 'TERM-001', '--version', '1'], dir)).err).toMatch(/not-found/);
      expect((await cli(['whoami', '--server', at], dir)).err).toMatch(/Pass --token with --server/);
      // A folder set up before this fix: warned about, and no longer used.
      writeFileSync(join(dir, '.speckeel', '.secrets.json'), JSON.stringify({ owner, agent: secrets.agent }));
      const old = await cli(['whoami'], dir);
      expect(JSON.parse(old.out)).toMatchObject({ role: 'agent' });
      expect(old.err).toMatch(/still holds the owner's token/);
    } finally { s.close(); }
  }, 60_000);

  it('init --token with a person\'s token does not save it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-token-'));
    const { out, code } = await cli(['init', '--server', url, '--token', sara], dir);
    expect(code).toBe(0);
    expect(out).toMatch(/not saved in this folder/);
    for (const f of walk(dir)) expect(readFileSync(f, 'utf8'), f).not.toContain(sara);
    expect((await cli(['whoami'], dir)).err).toMatch(/No agent token/);
  }, 60_000);
});

describe('GAP-007: a local setup keeps its database out of the project folder', () => {
  const config = (dir: string) => JSON.parse(readFileSync(join(dir, '.speckeel', 'config.json'), 'utf8'));
  const inFolder = (dir: string) => join(dir, '.speckeel', 'speckeel.db');
  const moved = (dir: string) => join(DATA, 'speckeel', `${config(dir).database}.db`);
  const tokenOf = (out: string) => out.match(/sk_[\w-]+/)![0];
  const whoami = async (path: string, token: string) => {
    const s = serve({ fetch: createApp(openDb(path), undefined, {}, noSync).fetch, port: 0 });
    await new Promise((r) => s.once('listening', r));
    try {
      const r = await fetch(`http://127.0.0.1:${(s.address() as { port: number }).port}/me`, { headers: { authorization: `Bearer ${token}` } });
      return { status: r.status, body: await r.json() as { id?: string; role?: string } };
    } finally { s.close(); }
  };
  /** Starts the real `speckeel serve` in a folder and waits until it answers or exits. */
  const running = (dir: string, args: string[] = [], env: Record<string, string> = {}) => new Promise<{ err: string; stop: () => Promise<void> }>((done, fail) => {
    const p = spawn(process.execPath, [CLI, 'serve', '--port', '0', ...args], { cwd: dir, env: { PATH: process.env.PATH!, XDG_DATA_HOME: DATA, ...env } });
    let err = '';
    const gone = new Promise<void>((r) => p.once('exit', () => r()));
    p.stderr.on('data', (d) => { err += d; if (/listening/.test(err)) done({ err, stop: () => { p.kill(); return gone; } }); });
    p.once('exit', () => fail(new Error(err)));
  });
  /** A folder as `init --local` left it up to 0.1.7: the database inside, no "database" in the config, records and yolo mode in use. */
  const oldSetup = (name = 'demo') => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-old-'));
    mkdirSync(join(dir, '.speckeel', 'export'), { recursive: true });
    const d = openDb(inFolder(dir));
    createProject(d, name);
    const owner = createIdentity(d, name, 'owner', 'owner').token;
    const agent = createIdentity(d, name, 'agent', 'agent').token;
    createCore(d, name).create({ id: 'agent', role: 'agent', project: name }, { kind: 'TERM', title: 'Kept word', summary: 'A word.', body: { definition: 'Something that must survive the move.' } });
    writeFileSync(join(dir, '.speckeel', 'config.json'), JSON.stringify({ project: name, server: 'http://localhost:4545', export: { dir: '.speckeel/export', branch: 'speckeel/records' } }));
    writeFileSync(join(dir, '.speckeel', '.secrets.json'), JSON.stringify({ agent }));
    return { dir, owner, agent, d, close: () => (d as any).$client.close() };
  };
  const titles = (path: string, project = 'demo') => createCore(openDb(path), project).find({}).map((r: any) => r.title);

  it('init --local puts it in the user data folder, says where, and leaves none in the project folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-new-'));
    const { out, code } = await cli(['init', '--local', '--name', 'My Shop'], dir);
    expect(code).toBe(0);
    expect(config(dir).database).toMatch(/^my-shop-[0-9a-f]{12}$/);
    expect(out).toContain(moved(dir));
    expect(existsSync(moved(dir))).toBe(true);
    expect(readdirSync(join(dir, '.speckeel')).filter((f) => f.includes('.db'))).toEqual([]);
    if (process.platform !== 'win32') expect(statSync(join(DATA, 'speckeel')).mode & 0o077).toBe(0);
    // The project folder can be renamed: its config names the database.
    renameSync(dir, `${dir}-renamed`);
    const s = await running(`${dir}-renamed`);
    await s.stop();
    expect(s.err).toContain(moved(`${dir}-renamed`));
    // A second project with the same name gets its own database.
    const twin = mkdtempSync(join(tmpdir(), 'sk-new-'));
    await cli(['init', '--local', '--name', 'My Shop'], twin);
    expect(config(twin).database).not.toBe(config(`${dir}-renamed`).database);
  }, 60_000);

  it('an earlier setup is moved out on the next serve, with its records and tokens', async () => {
    const o = oldSetup();
    o.close();
    const s = await running(o.dir);
    await s.stop();
    expect(s.err).toMatch(/Moved this project's database out of the project folder/);
    expect(readdirSync(join(o.dir, '.speckeel')).filter((f) => f.includes('.db'))).toEqual([]);
    expect(config(o.dir)).toMatchObject({ project: 'demo', server: 'http://localhost:4545', export: { branch: 'speckeel/records' } });
    expect(titles(moved(o.dir))).toEqual(['Kept word']);
    expect(await whoami(moved(o.dir), o.owner)).toMatchObject({ status: 200, body: { role: 'owner' } });
    expect(await whoami(moved(o.dir), o.agent)).toMatchObject({ status: 200, body: { role: 'agent' } });
    const again = await running(o.dir);
    await again.stop();
    expect(again.err).not.toMatch(/Moved/);
    expect(titles(moved(o.dir))).toEqual(['Kept word']);
  }, 60_000);

  it('export moves it too, and writes the same records', async () => {
    const o = oldSetup();
    o.close();
    expect(await cli(['export'], o.dir)).toMatchObject({ code: 0, err: expect.stringMatching(/Moved/) });
    expect(existsSync(join(o.dir, '.speckeel', 'export', 'project.json'))).toBe(true);
    expect(titles(moved(o.dir))).toEqual(['Kept word']);
  }, 60_000);

  it('nothing is moved while something has it open, and nothing is lost', async () => {
    const o = oldSetup();
    const r = await cli(['serve', '--port', '0'], o.dir);
    expect(r).toMatchObject({ code: 1, err: expect.stringMatching(/still has it open[\s\S]*Stop the running/) });
    expect(config(o.dir).database).toBeUndefined();
    expect(titles(inFolder(o.dir))).toEqual(['Kept word']);
    o.close();
  }, 60_000);

  it('a move that cannot be finished leaves the original in place', async () => {
    const o = oldSetup();
    o.close();
    const blocked = join(mkdtempSync(join(tmpdir(), 'sk-blocked-')), 'file');
    writeFileSync(blocked, 'not a folder');
    expect((await cli(['serve', '--port', '0'], o.dir, { XDG_DATA_HOME: blocked })).code).toBe(1);
    expect(config(o.dir).database).toBeUndefined();
    expect(titles(inFolder(o.dir))).toEqual(['Kept word']);
  }, 60_000);

  it('a config that names a database never reaches outside the data folder, and a missing one is not replaced by an empty one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-cfg-'));
    mkdirSync(join(dir, '.speckeel'));
    const set = (database?: unknown) => writeFileSync(join(dir, '.speckeel', 'config.json'), JSON.stringify({ project: 'demo', server: 'http://localhost:4545', database }));
    for (const bad of ['../../evil', '/tmp/evil', 'a/b', '', 7]) {
      set(bad);
      expect((await cli(['serve', '--port', '0'], dir)).err, String(bad)).toMatch(/not a database name/);
    }
    set('demo-gone');
    expect((await cli(['serve', '--port', '0'], dir)).err).toMatch(/No local database for this project on this computer/);
    expect(existsSync(join(DATA, 'speckeel', 'demo-gone.db'))).toBe(false);
  }, 60_000);

  it('rebuild makes the missing database from the export', async () => {
    const o = oldSetup();
    o.close();
    await cli(['export'], o.dir);
    writeFileSync(join(o.dir, '.speckeel', 'config.json'), JSON.stringify({ ...config(o.dir), database: 'demo-elsewhere' }));
    expect(await cli(['rebuild'], o.dir)).toMatchObject({ code: 0, out: expect.stringContaining('demo-elsewhere.db') });
    expect(titles(moved(o.dir))).toEqual(['Kept word']);
  }, 60_000);

  it('init --local refuses to start over beside an earlier database', async () => {
    const o = oldSetup();
    o.close();
    renameSync(join(o.dir, '.speckeel', 'config.json'), join(o.dir, 'config.bak'));
    expect(await cli(['init', '--local', '--name', 'demo'], o.dir)).toMatchObject({ code: 1, err: expect.stringMatching(/earlier setup/) });
    expect(titles(inFolder(o.dir))).toEqual(['Kept word']);
  }, 60_000);

  it('project add --db refuses a project that exists and changes no token; a new one still works', async () => {
    const o = oldSetup();
    o.close();
    const r = await cli(['project', 'add', 'demo', '--db', inFolder(o.dir)], o.dir);
    expect(r).toMatchObject({ code: 1, out: '', err: expect.stringMatching(/demo already exists/) });
    expect(await whoami(inFolder(o.dir), o.owner)).toMatchObject({ status: 200, body: { role: 'owner' } });
    const made = await cli(['project', 'add', 'other', '--db', inFolder(o.dir)], o.dir);
    expect(await whoami(inFolder(o.dir), tokenOf(made.out))).toMatchObject({ status: 200, body: { role: 'owner' } });
  }, 60_000);

  it('a lost owner token is replaced by starting the server with a new one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-lost-'));
    const old = tokenOf((await cli(['init', '--local', '--name', 'demo'], dir)).out);
    const fresh = `sk_${'n'.repeat(48)}`;
    const s = await running(dir, [], { SPECKEEL_PROJECT: 'demo', SPECKEEL_OWNER_TOKEN: fresh });
    await s.stop();
    expect(await whoami(moved(dir), fresh)).toMatchObject({ status: 200, body: { role: 'owner' } });
    expect((await whoami(moved(dir), old)).status).toBe(401);
  }, 60_000);

  it('knows the data folder of each system', () => {
    expect(dataDir({ LOCALAPPDATA: 'L' }, 'win32')).toBe(join('L', 'speckeel'));
    expect(dataDir({}, 'darwin')).toMatch(/Library.Application Support.speckeel$/);
    expect(dataDir({}, 'linux')).toMatch(/\.local.share.speckeel$/);
    expect(dataDir({ XDG_DATA_HOME: 'relative' }, 'linux')).toMatch(/\.local.share.speckeel$/);
  });
});
