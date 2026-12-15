import { describe, it, expect, vi, afterEach } from 'vitest';
import { createHash, createHmac, createVerify, generateKeyPairSync } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { serve } from '@hono/node-server';
import { authenticateGithub, createCore, createIdentity, createProject, openDb, type DB } from '@speckeel/core';
import { projects } from '@speckeel/core/schema';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/index.ts';
import { appJwt, commitMessage, createSync, syncProject, type Api } from '../src/github.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const ENV = {
  SPECKEEL_PUBLIC_URL: 'https://sk.example', GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csecret', SESSION_SECRET: 'x'.repeat(32),
  GITHUB_WEBHOOK_SECRET: 'whsecret',
};
const noSync = { run: async () => {}, touch: () => {} };

describe('GitHub sign-in', () => {
  const db = openDb();
  createProject(db, 'p');
  createProject(db, 'q');
  createIdentity(db, 'p', 'mo', 'owner', undefined, 'BazoKhan');
  const app = createApp(db, undefined, ENV, noSync);
  const cookies = (res: Response) => res.headers.getSetCookie();
  const github = (login: string) => vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith('https://github.com/login/oauth/access_token')) {
      expect(JSON.parse(String(init.body))).toMatchObject({ client_id: 'cid', client_secret: 'csecret', code: 'the-code' });
      return Response.json({ access_token: 'gho_x' });
    }
    if (url === 'https://api.github.com/user') return Response.json({ login });
    throw new Error(`unexpected ${url}`);
  }));
  const signIn = async (login: string) => {
    const start = await app.request('/auth/github');
    const loc = new URL(start.headers.get('location')!);
    const state = loc.searchParams.get('state')!;
    github(login);
    return app.request(`/auth/github/callback?code=the-code&state=${state}`, { headers: { cookie: `sk_oauth=${state}` } });
  };

  it('redirects to GitHub with the callback URL and a state cookie', async () => {
    const res = await app.request('/auth/github');
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(loc.searchParams.get('client_id')).toBe('cid');
    expect(loc.searchParams.get('redirect_uri')).toBe('https://sk.example/auth/github/callback');
    expect(cookies(res)[0]).toMatch(/^sk_oauth=.+HttpOnly; Secure; SameSite=Lax/);
  });

  it('refuses a callback whose state does not match', async () => {
    expect((await app.request('/auth/github/callback?code=c&state=forged', { headers: { cookie: 'sk_oauth=real' } })).status).toBe(400);
  });

  it('maps the GitHub login to its identity, case-insensitively, and signs in per project', async () => {
    const res = await signIn('BAZOKHAN');
    expect(res.status).toBe(302);
    const session = cookies(res).find((c) => c.startsWith('sk_session='))!;
    expect(session).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    const cookie = session.split(';')[0];
    const me = await app.request('/me', { headers: { cookie, 'x-speckeel-project': 'p' } });
    expect(await me.json()).toMatchObject({ id: 'mo', role: 'owner', project: { id: 'p' } });
    // The project header is required, and only projects the login has an identity in work.
    expect((await app.request('/me', { headers: { cookie } })).status).toBe(401);
    expect((await app.request('/me', { headers: { cookie, 'x-speckeel-project': 'q' } })).status).toBe(401);
    expect(await (await app.request('/auth/session', { headers: { cookie } })).json())
      .toMatchObject({ login: 'bazokhan', identities: [{ project: 'p', id: 'mo', role: 'owner' }] });
    // A tampered cookie is not a session.
    const flipped = cookie.slice(0, -3) + (cookie.at(-3) === 'A' ? 'B' : 'A') + cookie.slice(-2);
    expect((await app.request('/me', { headers: { cookie: flipped, 'x-speckeel-project': 'p' } })).status).toBe(401);
    expect(cookie).not.toContain('bazokhan'); // sealed, not just signed: the login and OAuth token are not readable
  });

  it('signs in any GitHub user (self-serve) but shows them only their own projects, and returns to `next`', async () => {
    const start = await app.request('/auth/github?next=' + encodeURIComponent('/#/cli/abc'));
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    github('stranger');
    const res = await app.request(`/auth/github/callback?code=the-code&state=${state}`, { headers: { cookie: `sk_oauth=${state}|/#/cli/abc` } });
    expect(res.headers.get('location')).toBe('/#/cli/abc');
    const cookie = cookies(res).find((c) => c.startsWith('sk_session='))!.split(';')[0];
    expect(await (await app.request('/auth/session', { headers: { cookie } })).json()).toMatchObject({ login: 'stranger', identities: [] });
    expect((await app.request('/me', { headers: { cookie, 'x-speckeel-project': 'p' } })).status).toBe(401);
    // next must be a UI route on this site
    const evil = await app.request('/auth/github?next=' + encodeURIComponent('https://evil.example'));
    expect(cookies(evil)[0]).toMatch(/^sk_oauth=[^%;]+%7C%2F;/);
  });
});

describe('GitHub webhooks', () => {
  const db = openDb();
  createProject(db, 'p');
  db.update(projects).set({ repo: 'Org/Repo' }).where(eq(projects.id, 'p')).run();
  const app = createApp(db, undefined, ENV, noSync);
  const send = (body: object, sig?: string, event = 'push') => {
    const text = JSON.stringify(body);
    return app.request('/webhooks/github', {
      method: 'POST', body: text,
      headers: { 'x-github-event': event, 'x-hub-signature-256': sig ?? `sha256=${createHmac('sha256', 'whsecret').update(text).digest('hex')}` },
    });
  };
  const push = { ref: 'refs/heads/main', after: 'abc', compare: 'https://github.com/org/repo/compare/x', repository: { full_name: 'org/repo' }, sender: { login: 'mo' },
    head_commit: { message: 'Fix the engine\n\nbody' }, commits: [{ id: 'abc', message: 'Fix the engine' }] };

  it('refuses a bad signature and stores nothing', async () => {
    expect((await send(push, 'sha256=' + '0'.repeat(64))).status).toBe(401);
    expect((await send(push, 'garbage')).status).toBe(401);
    expect(createCore(db, 'p').events({}).filter((e) => e.type === 'git-push')).toEqual([]);
  });

  it('stores pushes, PRs and CI results as timeline events of the repo\'s projects', async () => {
    expect(await (await send(push)).json()).toEqual({ ok: true, projects: 1 });
    await send({ action: 'closed', number: 7, pull_request: { merged: true, title: 'SpecKeel records', html_url: 'u' }, repository: { full_name: 'org/repo' } }, undefined, 'pull_request');
    await send({ action: 'completed', workflow_run: { name: 'CI', conclusion: 'success', head_branch: 'main', head_sha: 'abc', html_url: 'u' }, repository: { full_name: 'org/repo' } }, undefined, 'workflow_run');
    const evs = createCore(db, 'p').events({}).filter((e) => e.type.startsWith('git-'));
    expect(evs.map((e) => [e.type, e.actor, e.reason])).toEqual([
      ['git-ci', 'github:unknown', 'CI success on main'],
      ['git-pr', 'github:unknown', 'PR #7 merged: SpecKeel records'],
      ['git-push', 'github:mo', '1 commit to main: Fix the engine'],
    ]);
  });
});

/** An in-memory GitHub repo behind the REST paths the sync uses. */
function fakeGithub() {
  const blob = (t: string) => createHash('sha1').update(`blob ${Buffer.byteLength(t)}\0`).update(t).digest('hex');
  const trees = new Map<string, Map<string, string>>([['t0', new Map([['README.md', 'r']])]]);
  const commits = new Map<string, { tree: string; message: string; parents: string[] }>([['c0', { tree: 't0', message: 'init', parents: [] }]]);
  const refs = new Map([['main', 'c0']]);
  const pulls: object[] = [];
  const calls: string[] = [];
  let n = 0;
  const api: Api = async (method, path, body: any) => {
    calls.push(`${method} ${path}`);
    const p = path.replace('/repos/org/repo', '');
    if (p === '') return { default_branch: 'main' };
    let m;
    if ((m = p.match(/^\/git\/ref\/heads\/(.+)$/)) && method === 'GET') {
      if (!refs.has(m[1])) throw Object.assign(new Error('404'), { status: 404 });
      return { object: { sha: refs.get(m[1]) } };
    }
    if (p === '/git/refs') { refs.set(body.ref.replace('refs/heads/', ''), body.sha); return {}; }
    if ((m = p.match(/^\/git\/refs\/heads\/(.+)$/))) { refs.set(m[1], body.sha); return {}; }
    if ((m = p.match(/^\/git\/commits\/(.+)$/))) return { tree: { sha: commits.get(m[1])!.tree } };
    if ((m = p.match(/^\/git\/trees\/([^?]+)/)) && method === 'GET') return { tree: [...trees.get(m[1])!].map(([path, sha]) => ({ path, sha, type: 'blob' })) };
    if (p === '/git/trees') {
      const t = new Map(trees.get(body.base_tree));
      for (const e of body.tree) e.sha === null ? t.delete(e.path) : t.set(e.path, blob(e.content));
      trees.set(`t${++n}`, t);
      return { sha: `t${n}` };
    }
    if (p === '/git/commits') { commits.set(`c${++n}`, body); return { sha: `c${n}` }; }
    if (p.startsWith('/pulls') && method === 'GET') return pulls;
    if (p === '/pulls') { pulls.push(body); return {}; }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const files = (branch: string) => trees.get(commits.get(refs.get(branch)!)!.tree)!;
  return { api, calls, refs, commits, pulls, files };
}

describe('git sync', () => {
  const setup = () => {
    const db = openDb();
    createProject(db, 'p');
    const owner = { id: 'mo', role: 'owner' as const, project: 'p' };
    createIdentity(db, 'p', 'mo', 'owner');
    db.update(projects).set({ repo: 'org/repo' }).where(eq(projects.id, 'p')).run();
    const c = createCore(db, 'p');
    return { db, c, owner };
  };

  it('signs the GitHub App JWT with RS256', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString().replace(/\n/g, '\\n'); // as pasted into an env var
    const [h, b, sig] = appJwt('123', pem, 1000).split('.');
    expect(JSON.parse(Buffer.from(b, 'base64url').toString())).toEqual({ iat: 940, exp: 1540, iss: '123' });
    expect(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
  });

  it('names the records in the commit message', () => {
    expect(commitMessage([{ type: 'approve', record_id: 'INV-012' }, { type: 'approve', record_id: 'SC-044' }, { type: 'git-push', record_id: null }]))
      .toBe('approve INV-012, SC-044');
    expect(commitMessage([])).toBe('update export');
  });

  it('commits only changed export files to speckeel/records and opens one rolling PR', async () => {
    const { db, c, owner } = setup();
    const gh = fakeGithub();
    const t = c.create(owner, { kind: 'TERM', title: 'Run', summary: 'One run.', body: { definition: 'd' } });
    const first = await syncProject(db, 'p', gh.api);
    expect(gh.refs.get('main')).toBe('c0');
    const commit = gh.commits.get(gh.refs.get('speckeel/records')!)!;
    expect(commit).toMatchObject({ message: 'create TERM-001', parents: ['c0'] });
    expect([...gh.files('speckeel/records').keys()]).toEqual(expect.arrayContaining(['README.md', '.speckeel/export/TERM/TERM-001.json', '.speckeel/export/project.json']));
    expect(gh.pulls).toEqual([expect.objectContaining({ head: 'speckeel/records', base: 'main' })]);
    expect(first?.files).toBeGreaterThan(2);

    expect(await syncProject(db, 'p', gh.api)).toBeNull(); // nothing changed: no commit, no second PR
    expect(gh.pulls).toHaveLength(1);

    c.submit(owner, t.id, 1);
    c.review(owner, t.id, 2, 'approve');
    const second = await syncProject(db, 'p', gh.api);
    expect(second?.message).toBe('submit TERM-001; approve TERM-001');
    expect(second?.files).toBe(2); // the record and this month's events file
    expect(gh.pulls).toHaveLength(1);
  });

  it('batches writes, commits an approval at once, and never overlaps runs', async () => {
    vi.useFakeTimers();
    const { db } = setup();
    const gh = fakeGithub();
    const apiFor = vi.fn(async () => gh.api);
    const sync = createSync(db, { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k' }, 1000, apiFor);
    sync.touch('p');
    sync.touch('p');
    await vi.advanceTimersByTimeAsync(999);
    expect(apiFor).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(apiFor).toHaveBeenCalledTimes(1);
    sync.touch('p');
    sync.touch('p', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(apiFor).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000); // the approval cancelled the pending batch
    expect(apiFor).toHaveBeenCalledTimes(2);
    expect(createSync(db, {}, 1000, apiFor).touch('p')).toBeUndefined(); // no GitHub App configured: off
  });

  it('logs a failed sync on the timeline', async () => {
    const { db, c } = setup();
    const sync = createSync(db, { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k' }, 1000, async () => { throw new Error('no installation'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await sync.run('p');
    expect(c.events({})[0]).toMatchObject({ type: 'git-sync-failed', reason: 'no installation' });
  });

  it('skips sync when disconnected or when the branch is the default branch', async () => {
    const { db, c, owner } = setup();
    const gh = fakeGithub();
    db.update(projects).set({ connected: false }).where(eq(projects.id, 'p')).run();
    expect(await syncProject(db, 'p', gh.api)).toBeNull();
    expect(gh.calls).toEqual([]);
    db.update(projects).set({ connected: true, branch: 'main' }).where(eq(projects.id, 'p')).run();
    expect(await syncProject(db, 'p', gh.api)).toBeNull(); // not under speckeel/
    expect(gh.calls).toEqual([]);
    expect(() => c.configure(owner, { repo: 'evil/repo' })).toThrow(/cannot set repo/);
    expect(() => c.configure(owner, { branch: 'main' })).toThrow(/speckeel/);
    c.configure(owner, { branch: 'speckeel/records' });
  });
});

describe('hosted init and admin', () => {
  const CLI = fileURLToPath(new URL('../../cli/src/main.ts', import.meta.url));
  const run = promisify(execFile);

  it('init --server --token points the repo at the server without a local database; the home owner adds projects', async () => {
    const db: DB = openDb();
    createProject(db, 'home');
    const admin = createIdentity(db, 'home', 'mo', 'owner', undefined, 'bazokhan').token;
    process.env.SPECKEEL_PROJECT = 'home';
    const server = serve({ fetch: createApp(db, undefined, {}, noSync).fetch, port: 0 });
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const { stdout } = await run(process.execPath, [CLI, 'project', 'add', 'we', '--server', url, '--token', admin]);
      const made = JSON.parse(stdout);
      expect(made).toMatchObject({ project: 'we', owner: expect.stringMatching(/^sk_/), agent: expect.stringMatching(/^sk_/) });
      // The new owner signs in with the admin's GitHub login; a non-admin owner cannot add projects.
      expect(createCore(db, "we").find({})).toEqual([]);
      expect(authenticateGithub(db, "bazokhan", "we")).toMatchObject({ id: "owner", role: "owner" });
      await expect(run(process.execPath, [CLI, 'project', 'add', 'x', '--server', url, '--token', made.owner])).rejects.toThrow(/admin-only/);

      const dir = mkdtempSync(join(tmpdir(), 'sk-init-'));
      await run(process.execPath, [CLI, 'init', '--server', url + '/', '--token', made.agent], { cwd: dir });
      expect(JSON.parse(readFileSync(join(dir, '.speckeel', 'config.json'), 'utf8'))).toMatchObject({ project: 'we', server: url });
      expect(JSON.parse(readFileSync(join(dir, '.speckeel', '.secrets.json'), 'utf8'))).toEqual({ agent: made.agent });
      expect(existsSync(join(dir, '.speckeel', 'speckeel.db'))).toBe(false);
      const mcp = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')).mcpServers.speckeel;
      expect(mcp).toEqual({ type: 'http', url: `${url}/mcp/we` }); // the remote MCP: no token in the repo
      // The repo's CLI now talks to the hosted project.
      await run(process.execPath, [CLI, 'log', 'hello from init', '--token', made.agent, '--server', url], { cwd: dir });
      expect(createCore(db, 'we').events({})[0]).toMatchObject({ type: 'log', actor: 'agent', reason: 'hello from init' });
    } finally {
      delete process.env.SPECKEEL_PROJECT;
      server.close();
    }
  }, 60_000);
});
