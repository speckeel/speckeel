import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from 'hono/cookie';
import { z } from 'zod';
import { serve } from '@hono/node-server';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, Refused, authenticate, authenticateGithub, createCore, githubIdentities, openDb, type Actor, type DB } from '@speckeel/core';
import { createSync, projectsForRepo, verifySignature, webhookEvent, type Env, type Sync } from './github.ts';

const UI_DIST = fileURLToPath(new URL('../../ui/dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const SESSION_DAYS = 30;

/** One process, many projects: the bearer token (or the signed-in GitHub user plus a project header) picks the identity and project. */
export function createApp(db: DB, ui = UI_DIST, env: Env = process.env, sync: Sync = createSync(db, env)) {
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

  // The web UI (built by `pnpm build`): hash-routed, so only the index and hashed assets are served, without a token.
  const file = (rel: string) => {
    const path = normalize(join(ui, rel));
    if (!path.startsWith(normalize(ui)) || !existsSync(path)) return null;
    return new Response(readFileSync(path), { headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } });
  };
  app.get('/', (c) => file('index.html') ?? c.text('UI not built: run `pnpm build`', 404));
  app.get('/assets/*', (c) => file(c.req.path) ?? c.notFound());
  app.get('/favicon.ico', (c) => file('favicon.ico') ?? c.notFound());

  // GitHub OAuth sign-in for the web UI. The session cookie holds only the GitHub login and an expiry, signed with SESSION_SECRET.
  const sessionLogin = async (c: Context) => {
    if (!env.SESSION_SECRET) return null;
    const v = await getSignedCookie(c, env.SESSION_SECRET, 'sk_session');
    const [login, exp] = v ? v.split(':') : [];
    return login && Number(exp) > Date.now() ? login : null;
  };
  app.get('/auth/github', (c) => {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET || !publicUrl) return c.text('GitHub sign-in is not configured on this server', 503);
    const state = randomBytes(16).toString('base64url');
    setCookie(c, 'sk_oauth', state, { ...cookie, path: '/auth', maxAge: 600 });
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: `${publicUrl}/auth/github/callback`, state, allow_signup: 'false' }).toString();
    return c.redirect(url.toString());
  });
  app.get('/auth/github/callback', async (c) => {
    const { code, state } = c.req.query();
    const expected = getCookie(c, 'sk_oauth');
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
    if (!login || !githubIdentities(db, login).length) return c.text(`GitHub user ${user.login} has no SpecKeel identity yet. Ask a project owner to add you.`, 403);
    await setSignedCookie(c, 'sk_session', `${login}:${Date.now() + SESSION_DAYS * 864e5}`, env.SESSION_SECRET, { ...cookie, path: '/', maxAge: SESSION_DAYS * 86400 });
    return c.redirect('/');
  });
  app.get('/auth/session', async (c) => {
    const login = await sessionLogin(c);
    return c.json({ login, identities: login ? githubIdentities(db, login) : [], github: !!env.GITHUB_CLIENT_ID });
  });
  app.post('/auth/logout', (c) => {
    deleteCookie(c, 'sk_session', { path: '/' });
    return c.json({ ok: true });
  });

  // GitHub App webhooks: commits, PRs and CI results become timeline events of every project synced to that repo.
  app.post('/webhooks/github', async (c) => {
    const body = await c.req.text();
    if (!verifySignature(env.GITHUB_WEBHOOK_SECRET, body, c.req.header('x-hub-signature-256')))
      return c.json({ error: { rule: 'bad-signature', reason: 'Webhook signature does not match' } }, 401);
    const payload = JSON.parse(body);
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
    const login = !token && project ? await sessionLogin(c) : null;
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
