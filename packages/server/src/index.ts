import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { serve } from '@hono/node-server';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, Refused, authenticate, authenticateGithub, createCore, githubIdentities, openDb, type Actor, type DB } from '@speckeel/core';
import { createSync, installUrl, projectsForRepo, verifySignature, webhookEvent, type Env, type Sync } from './github.ts';
import { cliLinks, ensureProject, installationChange, mintAgent, newCliLink, repoStatus, userRepos, validRepo } from './onboard.ts';

const UI_DIST = fileURLToPath(new URL('../../ui/dist', import.meta.url));
const SITE_DIST = fileURLToPath(new URL('../../site/dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const SESSION_DAYS = 30;

/** One process, many projects: the bearer token (or the signed-in GitHub user plus a project header) picks the identity and project. */
export function createApp(db: DB, ui = UI_DIST, env: Env = process.env, sync: Sync = createSync(db, env), site = SITE_DIST) {
  const app = new Hono<{ Variables: { actor: Actor } }>();
  const publicUrl = (env.SPECKEEL_PUBLIC_URL ?? '').replace(/\/$/, '');
  const cookie = { httpOnly: true, secure: publicUrl.startsWith('https:'), sameSite: 'Lax' } as const;

  app.onError((err, c) => {
    if (err instanceof Refused) return c.json({ error: { rule: err.rule, reason: err.message } }, err.status as 400);
    if (err instanceof z.ZodError) return c.json({ error: { rule: 'invalid-input', reason: z.prettifyError(err) } }, 400);
    console.error(err);
    return c.json({ error: { rule: 'internal', reason: 'Internal error' } }, 500);
  });

  app.get('/health', (c) => c.json({ ok: true }));

  // The web UI (built by `pnpm build`) at /app: hash-routed, so only the index and hashed assets are served, without a token.
  // The landing page and docs (packages/site) at / and /docs/.
  const serveFrom = (root: string) => (rel: string) => {
    const path = normalize(join(root, rel.endsWith('/') ? rel + 'index.html' : rel));
    if (!path.startsWith(normalize(root)) || !existsSync(path)) return null;
    return new Response(readFileSync(path), { headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } });
  };
  const file = serveFrom(ui);
  const siteFile = serveFrom(site);
  const appIndex = () => file('index.html') ?? new Response('UI not built: run `pnpm build`', { status: 404 });
  app.get('/app', () => appIndex());
  app.get('/docs', (c) => c.redirect('/docs/'));
  app.get('/docs/*', (c) => siteFile(c.req.path) ?? c.notFound());
  app.get('/assets/*', (c) => file(c.req.path) ?? c.notFound());
  app.get('/favicon.ico', (c) => file('favicon.ico') ?? c.notFound());

  // GitHub OAuth sign-in for the web UI. The session cookie is sealed (AES-256-GCM, key from SESSION_SECRET): the GitHub login,
  // an expiry, and the user's OAuth token (no scopes; used only to list their repos), unreadable and unforgeable by the client.
  const key = () => createHash('sha256').update(env.SESSION_SECRET!).digest();
  const seal = (v: object) => {
    const iv = randomBytes(12);
    const ci = createCipheriv('aes-256-gcm', key(), iv);
    const enc = Buffer.concat([ci.update(JSON.stringify(v)), ci.final()]);
    return Buffer.concat([iv, ci.getAuthTag(), enc]).toString('base64url');
  };
  const session = (c: Context): { login: string; token: string } | null => {
    const raw = env.SESSION_SECRET && getCookie(c, 'sk_session');
    if (!raw) return null;
    try {
      const b = Buffer.from(raw, 'base64url');
      const de = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
      de.setAuthTag(b.subarray(12, 28));
      const v = JSON.parse(Buffer.concat([de.update(b.subarray(28)), de.final()]).toString());
      return v.e > Date.now() ? { login: v.l, token: v.t } : null;
    } catch { return null; }
  };
  const sessionLogin = (c: Context) => session(c)?.login ?? null;
  const signedIn = (c: Context) => session(c) ?? refuse401();
  const refuse401 = (): never => { throw new Refused('unauthenticated', 'Sign in with GitHub first', 401); };

  // Signed in: straight to the app (a 302 keeps any #/ route). Signed out: the landing page, which forwards #/ routes to /app.
  app.get('/', (c) => (session(c) ? c.redirect('/app') : siteFile('index.html') ?? appIndex()));

  // After sign-in, back to `next` (a UI hash route only, never another site).
  app.get('/auth/github', (c) => {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET || !publicUrl) return c.text('GitHub sign-in is not configured on this server', 503);
    const state = randomBytes(16).toString('base64url');
    const next = c.req.query('next') ?? '';
    setCookie(c, 'sk_oauth', `${state}|${/^\/(app)?#\/[\w\/%.-]*$/.test(next) ? next : '/'}`, { ...cookie, path: '/auth', maxAge: 600 });
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: `${publicUrl}/auth/github/callback`, state, allow_signup: 'false' }).toString();
    return c.redirect(url.toString());
  });
  app.get('/auth/github/callback', async (c) => {
    const { code, state } = c.req.query();
    const [expected, next = '/'] = getCookie(c, 'sk_oauth')?.split('|') ?? [];
    deleteCookie(c, 'sk_oauth', { path: '/auth' });
    if (!code || !state || !expected || state !== expected || !env.SESSION_SECRET) return c.text('Sign-in expired or was tampered with. Try again from the start page.', 400);
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${publicUrl}/auth/github/callback` }),
    }).then((r) => r.json()) as { access_token?: string };
    if (!res.access_token) return c.text('GitHub refused the sign-in. Try again.', 400);
    const user = await fetch('https://api.github.com/user', {
      headers: { authorization: `Bearer ${res.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'speckeel' },
    }).then((r) => r.json()) as { login?: string };
    const login = String(user.login ?? '').toLowerCase();
    // Any GitHub user may sign in (self-serve); what they see is limited to the projects their login has an identity in.
    if (!login) return c.text('GitHub did not return a user. Try again.', 400);
    setCookie(c, 'sk_session', seal({ l: login, e: Date.now() + SESSION_DAYS * 864e5, t: res.access_token }), { ...cookie, path: '/', maxAge: SESSION_DAYS * 86400 });
    return c.redirect(next);
  });
  app.get('/auth/session', (c) => {
    const login = sessionLogin(c);
    return c.json({ login, identities: login ? githubIdentities(db, login) : [], github: !!env.GITHUB_CLIENT_ID });
  });
  app.post('/auth/logout', (c) => {
    deleteCookie(c, 'sk_session', { path: '/' });
    return c.json({ ok: true });
  });

  // Self-serve onboarding: pick a repo, install the app on it, create (or join) its project.
  const repoParam = (c: Context) => {
    const repo = `${c.req.param('owner')}/${c.req.param('repo')}`;
    return validRepo(repo) ? repo : (() => { throw new Refused('invalid-input', 'repo must be owner/name', 400); })();
  };
  app.get('/github/repos', async (c) => c.json(await userRepos(signedIn(c).token)));
  app.get('/github/repos/:owner/:repo/status', async (c) => c.json(await repoStatus(db, env, signedIn(c).login, repoParam(c))));
  app.post('/github/repos/:owner/:repo/project', async (c) => {
    const { login } = signedIn(c);
    return c.json({ project: await ensureProject(db, env, login, repoParam(c)) });
  });
  // The app's Setup URL: GitHub sends the user here after installing (or changing) the app, with the state the flow started with.
  app.get('/github/installed', (c) => {
    const state = c.req.query('state') ?? '';
    if (state.startsWith('cli:')) return c.redirect(`/app#/cli/${encodeURIComponent(state.slice(4))}`);
    return c.redirect(validRepo(state) ? `/app#/new/${state}` : '/app#/new');
  });

  // CLI link: init (no token yet) opens a request; the signed-in user approves it in the browser; init polls for the agent token.
  app.post('/cli/links', async (c) => {
    const { repo, label } = await c.req.json().catch(() => ({})) as { repo?: unknown; label?: unknown };
    if (!validRepo(repo)) return c.json({ error: { rule: 'invalid-input', reason: 'repo must be owner/name' } }, 400);
    const l = newCliLink(repo, String(label ?? 'cli').slice(0, 40));
    return c.json({ id: l.id, secret: l.secret, code: l.code, url: `${publicUrl}/app#/cli/${l.id}`, installUrl: installUrl(env, `cli:${l.id}`) });
  });
  const link = (c: Context) => {
    const l = cliLinks.get(c.req.param('id') ?? '');
    return l && l.until > Date.now() ? l : (() => { throw new Refused('not-found', 'This sign-in link expired; run init again', 404); })();
  };
  app.get('/cli/links/:id', async (c) => {
    const l = link(c);
    if (c.req.query('secret') === l.secret) {
      if (l.token) { cliLinks.delete(l.id); return c.json({ status: 'done', project: l.project, token: l.token }); }
      return c.json({ status: (await repoStatus(db, env, '', l.repo)).installed ? 'waiting' : 'needs-install' });
    }
    // The browser page (signed in) sees what it is approving, never the secret or token.
    return c.json({ code: l.code, label: l.label, ...(await repoStatus(db, env, signedIn(c).login, l.repo, `cli:${l.id}`)) });
  });
  app.post('/cli/links/:id/approve', async (c) => {
    const l = link(c);
    const { login } = signedIn(c);
    l.project = await ensureProject(db, env, login, l.repo);
    l.token = mintAgent(db, l.project, login, l.label).token;
    return c.json({ project: l.project });
  });

  // GitHub App webhooks: commits, PRs and CI results become timeline events of every project synced to that repo.
  app.post('/webhooks/github', async (c) => {
    const body = await c.req.text();
    if (!verifySignature(env.GITHUB_WEBHOOK_SECRET, body, c.req.header('x-hub-signature-256')))
      return c.json({ error: { rule: 'bad-signature', reason: 'Webhook signature does not match' } }, 401);
    const payload = JSON.parse(body);
    installationChange(db, c.req.header('x-github-event'), payload);
    const ev = payload.repository && webhookEvent(c.req.header('x-github-event'), payload);
    const ids = ev ? projectsForRepo(db, payload.repository.full_name) : [];
    for (const p of ids) createCore(db, p).external(`github:${payload.sender?.login ?? 'unknown'}`, ev!.type, ev!.reason, ev!.data);
    return c.json({ ok: true, projects: ids.length });
  });

  // Bearer token first (agents, CLI). Without one, the session cookie plus x-speckeel-project; the custom header also means a
  // cross-site page cannot make the browser send a signed-in request without a CORS preflight, which this server never grants.
  app.use('*', async (c, next) => {
    const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '');
    const project = c.req.header('x-speckeel-project');
    const login = !token && project ? sessionLogin(c) : null;
    const actor = token ? authenticate(db, token) : login ? authenticateGithub(db, login, project!) : undefined;
    if (!actor) return c.json({ error: { rule: 'unauthenticated', reason: 'Send a valid bearer token, or sign in with GitHub' } }, 401);
    c.set('actor', actor);
    await next();
  });

  for (const op of OPS) {
    app.on(op.method, op.path, async (c) => {
      const raw = { ...(op.method === 'GET' ? c.req.query() : (await c.req.json().catch(() => ({})) as object)), ...c.req.param() };
      const actor = c.get('actor');
      const input = op.input.parse(raw);
      const out = await op.run(createCore(db, actor.project), actor, input);
      // Writes reach git in batches; an approval goes at once.
      if (op.method !== 'GET') sync.touch(actor.project, op.name === 'review' && input.decision === 'approve');
      return c.json(out as object);
    });
  }
  return app;
}

export function startServer(dbPath: string, port: number) {
  const server = serve({ fetch: createApp(openDb(dbPath)).fetch, port });
  console.error(`SpecKeel listening on http://localhost:${port} (db ${dbPath})`);
  return server;
}
