import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createIdentity, createProject, openDb } from '@speckeel/core';
import { createApp } from '@speckeel/server';

const CLI = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const noSync = { run: async () => {}, touch: () => {} };
const cli = (args: string[], cwd: string, env: Record<string, string> = {}) => new Promise<{ code: number; out: string; err: string }>((done) =>
  execFile(process.execPath, [CLI, ...args], { cwd, env: { PATH: process.env.PATH!, ...env } }, (e, out, err) => done({ code: e ? 1 : 0, out, err })));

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
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true, recursive: true } as any).filter((f: any) => f.isFile() && !f.name.startsWith('speckeel.db')).map((f: any) => join(f.parentPath, f.name));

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
    const local = openDb(join(dir, '.speckeel', 'speckeel.db'));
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
