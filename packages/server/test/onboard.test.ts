import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { authenticate, authenticateGithub, createCore, createProject, openDb } from '@speckeel/core';
import { createApp } from '../src/index.ts';
import { cliLinks } from '../src/onboard.ts';

const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const ENV = {
  SPECKEEL_PUBLIC_URL: 'https://sk.example', GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'cs', SESSION_SECRET: 's'.repeat(32),
  GITHUB_APP_ID: 'Iv23test', GITHUB_APP_PRIVATE_KEY: key, GITHUB_WEBHOOK_SECRET: 'wh',
};
const noSync = { run: async () => {}, touch: () => {} };

/** Fake GitHub: which repos have the app, and each user's permission per repo. */
const gh = { installed: new Set<string>(), perms: {} as Record<string, string>, loginFor: '', expired: false, down: false };
const json = (v: unknown, status = 200) => Response.json(v, { status });
const realFetch = globalThis.fetch;
vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
  const u = new URL(String(url));
  if (u.hostname !== 'github.com' && u.hostname !== 'api.github.com') return realFetch(url, init);
  const auth = new Headers(init?.headers).get('authorization') ?? '';
  let m;
  if (u.pathname === '/login/oauth/access_token') return json({ access_token: `gho_${gh.loginFor}` });
  if (u.pathname === '/user') return json({ login: auth.replace('Bearer gho_', '') });
  if (gh.down) return json({ message: 'Server Error' }, 500);
  if (u.pathname === '/user/repos' && gh.expired) return json({ message: 'Bad credentials' }, 401);
  if (u.pathname === '/user/repos') return json([
    { full_name: 'org/repo', private: true, permissions: { admin: true, push: true } },
    { full_name: 'other/readonly', private: false, permissions: { admin: false, push: false } },
  ]);
  if ((m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/installation$/))) {
    expect(auth).toMatch(/^Bearer eyJ/); // app JWT
    return gh.installed.has(m[1]) ? json({ id: 42 }) : json({ message: 'Not Found' }, 404);
  }
  if (u.pathname === '/app/installations/42/access_tokens') return json({ token: 'ghs_inst', expires_at: new Date(Date.now() + 3600e3).toISOString() });
  if ((m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/))) {
    expect(auth).toBe('Bearer ghs_inst');
    return json({ permission: gh.perms[`${m[1]}:${m[2]}`] ?? 'none' });
  }
  throw new Error(`unexpected GitHub call ${u}`);
});
afterAll(() => vi.unstubAllGlobals());

const db = openDb();
const app = createApp(db, undefined, ENV, noSync);
async function signIn(login: string) {
  const state = new URL((await app.request('/auth/github')).headers.get('location')!).searchParams.get('state')!;
  gh.loginFor = login;
  const res = await app.request(`/auth/github/callback?code=c&state=${state}`, { headers: { cookie: `sk_oauth=${state}|/` } });
  return res.headers.getSetCookie().find((c) => c.startsWith('sk_session='))!.split(';')[0];
}
const as = (cookie: string, path: string, method = 'GET') => app.request(path, { method, headers: { cookie } });

describe('self-serve onboarding', () => {
  beforeEach(() => { gh.installed.clear(); gh.perms = {}; gh.expired = false; gh.down = false; });
  it('reports install status for a repo, with an install URL that round-trips state', async () => {
    const alice = await signIn('alice');
    expect((await app.request('/github/repos/org/repo/status')).status).toBe(401);
    const s = await (await as(alice, '/github/repos/org/repo/status')).json();
    expect(s).toEqual({ repo: 'org/repo', installed: false, project: null, installUrl: 'https://github.com/apps/speckeel-sync/installations/new?state=org%2Frepo' });
    gh.installed.add('org/repo');
    expect((await (await as(alice, '/github/repos/org/repo/status')).json()).installed).toBe(true);
  });

  it('lists only repos the user can write to', async () => {
    expect(await (await as(await signIn('alice'), '/github/repos')).json()).toEqual([{ repo: 'org/repo', private: true }]);
  });

  it('creates the project for a repo once the app is installed; admins own, writers review, readers are refused', async () => {
    createProject(db, 'repo'); // id taken by someone else: the new one becomes org-repo
    const alice = await signIn('alice');
    expect((await as(alice, '/github/repos/org/repo/project', 'POST')).status).toBe(409);
    gh.installed.add('org/repo');
    gh.perms = { 'org/repo:alice': 'admin', 'org/repo:bob': 'write', 'org/repo:carol': 'read' };
    expect(await (await as(alice, '/github/repos/org/repo/project', 'POST')).json()).toEqual({ project: 'org-repo' });
    expect(authenticateGithub(db, 'alice', 'org-repo')).toMatchObject({ id: 'alice', role: 'owner' });
    expect(createCore(db, 'org-repo').me({ id: 'alice', role: 'owner', project: 'org-repo' }).project).toMatchObject({ repo: 'org/repo', connected: true });
    expect((await (await as(alice, '/github/repos/org/repo/status')).json()).project).toBe('org-repo');
    // Same repo again: joins the existing project instead of making another.
    expect(await (await as(await signIn('bob'), '/github/repos/org/repo/project', 'POST')).json()).toEqual({ project: 'org-repo' });
    expect(authenticateGithub(db, 'bob', 'org-repo')).toMatchObject({ role: 'reviewer' });
    expect((await as(await signIn('carol'), '/github/repos/org/repo/project', 'POST')).status).toBe(403);
    // One GitHub user, many projects.
    gh.installed.add('alice/two');
    gh.perms['alice/two:alice'] = 'admin';
    await as(alice, '/github/repos/alice/two/project', 'POST');
    expect((await (await as(alice, '/auth/session')).json()).identities.map((i: any) => i.project).sort()).toEqual(['org-repo', 'two']);
  });

  it('shows the landing page at / to signed-in visitors too', async () => {
    const res = await as(await signIn('alice'), '/');
    expect(res.headers.get('location')).toBeNull();
  });

  it('sends the app Setup URL back into the right UI flow', async () => {
    const loc = async (q: string) => (await app.request(`/github/installed?installation_id=42&setup_action=install&${q}`)).headers.get('location');
    expect(await loc('state=cli%3Aabc')).toBe('/app#/cli/abc');
    expect(await loc('state=org%2Frepo')).toBe('/app#/new/org/repo');
    expect(await loc('state=%3Cscript%3E')).toBe('/app#/new');
  });

  it('marks projects disconnected when the app or the repo is removed, and connected again when added', async () => {
    const send = (event: string, body: object) => {
      const text = JSON.stringify(body);
      return app.request('/webhooks/github', { method: 'POST', body: text, headers: { 'x-github-event': event, 'x-hub-signature-256': `sha256=${createHmac('sha256', 'wh').update(text).digest('hex')}` } });
    };
    const connected = () => createCore(db, 'org-repo').me({ id: 'alice', role: 'owner', project: 'org-repo' }).project.connected;
    await send('installation_repositories', { action: 'removed', repositories_removed: [{ full_name: 'org/repo' }], repositories_added: [], sender: { login: 'alice' } });
    expect(connected()).toBe(false);
    expect(createCore(db, 'org-repo').events({})[0]).toMatchObject({ type: 'git-disconnected', actor: 'github:alice' });
    await send('installation_repositories', { action: 'added', repositories_added: [{ full_name: 'Org/Repo' }], repositories_removed: [] });
    expect(connected()).toBe(true);
    await send('installation', { action: 'deleted', repositories: [{ full_name: 'org/repo' }] });
    expect(connected()).toBe(false);
  });

  it('init with no token links the terminal through the browser: install, approve, agent token', async () => {
    const CLI = fileURLToPath(new URL('../../cli/src/main.ts', import.meta.url));
    const server = serve({ fetch: app.fetch, port: 0 });
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const dir = mkdtempSync(join(tmpdir(), 'sk-link-'));
    try {
      cliLinks.clear();
      let stdout = '';
      const child = execFile(process.execPath, [CLI, 'init', '--server', url, '--repo', 'new/thing', '--no-open', '--poll-ms', '100'], { cwd: dir });
      child.stdout!.on('data', (d) => { stdout += d; });
      const exited = new Promise((res) => child.on('exit', res));
      await vi.waitFor(() => expect(stdout).toContain('is not installed on new/thing'), { timeout: 15000 });
      const [link] = cliLinks.values();
      const dan = await signIn('dan');
      // The page shows the code to compare and that the app is missing; nothing is approvable until it is installed.
      expect(await (await as(dan, `/cli/links/${link.id}`)).json()).toMatchObject({ repo: 'new/thing', code: link.code, installed: false, installUrl: expect.stringContaining(`state=cli%3A${link.id}`) });
      expect((await as(dan, `/cli/links/${link.id}/approve`, 'POST')).status).toBe(409);
      gh.installed.add('new/thing');
      gh.perms['new/thing:dan'] = 'admin';
      expect(await (await as(dan, `/cli/links/${link.id}/approve`, 'POST')).json()).toEqual({ project: 'thing' });
      expect(await exited).toBe(0);
      expect(stdout).toContain(link.code);
      expect(JSON.parse(readFileSync(join(dir, '.speckeel', 'config.json'), 'utf8'))).toMatchObject({ project: 'thing', server: url });
      const { agent } = JSON.parse(readFileSync(join(dir, '.speckeel', '.secrets.json'), 'utf8'));
      expect(authenticate(db, agent)).toMatchObject({ project: 'thing', role: 'agent', id: expect.stringMatching(/^agent-dan-/) });
      expect(existsSync(join(dir, '.speckeel', 'speckeel.db'))).toBe(false);
      expect(JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')).mcpServers.speckeel).toEqual({ type: 'http', url: `${url}/mcp/thing` });
      expect(cliLinks.size).toBe(0); // the token was handed out once
    } finally {
      server.close();
    }
  }, 60_000);


  // Live 500 on 2026-12-14: the session outlived the user's GitHub token (8 h), /user/repos answered 401, we said "Internal error".
  it('an expired GitHub sign-in or a GitHub outage is a plain refusal, not an internal error', async () => {
    const alice = await signIn('alice');
    gh.expired = true;
    const res = await as(alice, '/github/repos');
    expect([res.status, (await res.json()).error.rule]).toEqual([401, 'github-signin-expired']);
    gh.expired = false;
    gh.down = true;
    const down = await as(alice, '/github/repos/org/repo/status');
    expect([down.status, (await down.json()).error.reason]).toEqual([502, expect.stringContaining('Try again')]);
  });

  it('links an existing repo-less project to a repo: owner only, app installed, repo not taken; install round-trips', async () => {
    createProject(db, 'tok');
    const { createIdentity } = await import('@speckeel/core');
    createIdentity(db, 'tok', 'erin', 'owner', undefined, 'erin');
    createIdentity(db, 'tok', 'fay', 'reviewer', undefined, 'fay');
    const erin = await signIn('erin');
    const link = (who: string, repo: string) => app.request('/projects/tok/repo', { method: 'POST', headers: { cookie: who, 'content-type': 'application/json' }, body: JSON.stringify({ repo }) });
    expect((await link(await signIn('fay'), 'erin/we')).status).toBe(403);
    const st = await (await as(erin, '/projects/tok/repo/erin/we/status')).json();
    expect(st.installUrl).toContain(`state=${encodeURIComponent('link:tok:erin/we')}`);
    expect((await app.request('/github/installed?state=link%3Atok%3Aerin%2Fwe')).headers.get('location')).toBe('/app#/link/tok/erin/we');
    const notYet = await link(erin, 'erin/we');
    expect([notYet.status, (await notYet.json()).error.rule]).toEqual([409, 'not-installed']);
    gh.installed.add('erin/we');
    gh.perms['erin/we:erin'] = 'admin';
    expect(await (await link(erin, 'erin/we')).json()).toEqual({ project: 'tok', repo: 'erin/we' });
    expect(createCore(db, 'tok').me({ id: 'erin', role: 'owner', project: 'tok' }).project).toMatchObject({ repo: 'erin/we', connected: true });
    gh.installed.add('org/repo');
    gh.perms['org/repo:erin'] = 'admin';
    const taken = await link(erin, 'org/repo');
    expect([taken.status, (await taken.json()).error.rule]).toEqual([409, 'repo-taken']);
  });

  it('an invite link adds the GitHub user who opens it, once', async () => {
    const { code } = createCore(db, 'org-repo').invite({ id: 'alice', role: 'owner', project: 'org-repo' }, 'reviewer');
    const gus = await signIn('gus');
    expect((await app.request(`/invites/${code}`)).status).toBe(401);
    expect(await (await as(gus, `/invites/${code}`)).json()).toMatchObject({ project: 'org-repo', role: 'reviewer' });
    expect(await (await as(gus, `/invites/${code}/accept`, 'POST')).json()).toEqual({ project: 'org-repo', role: 'reviewer' });
    expect(authenticateGithub(db, 'gus', 'org-repo')).toMatchObject({ role: 'reviewer' });
    expect((await as(await signIn('hal'), `/invites/${code}/accept`, 'POST')).status).toBe(404);
  });
});
