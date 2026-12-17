import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { serve } from '@hono/node-server';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, Refused, publicSpec, acceptInvite, inviteInfo, isEmail, authenticateGithub, createCore, githubIdentities, hashToken, listProjects, openDb, resolveActor, type Actor, type DB } from '@speckeel/core';
import { createSync, installUrl, projectsForRepo, verifySignature, webhookEvent, type Env, type Sync } from './github.ts';
import { mountRemote } from './remote.ts';
import { sealer } from './seal.ts';
import { canMail, inviteLetter, mailer, signInLetter } from './mail.ts';
import { loginLinks, projects } from '@speckeel/core/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { cliLinks, ensureProject, installationChange, linkRepo, mintAgent, newCliLink, repoStatus, userRepos, validRepo } from './onboard.ts';

// From source: the sibling packages' builds. In the published CLI bundle: ui/ next to dist/main.js (no site there).
const dist = (...paths: string[]) => paths.map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) => existsSync(p)) ?? '';
const UI_DIST = dist('../../ui/dist', './ui');
const SITE_DIST = dist('../../site/dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4',
};

/** A video is served in byte ranges: Safari will not play one from a server that answers a Range request with the whole file. */
function mediaResponse(path: string, type: string, range: string | undefined) {
  const size = statSync(path).size;
  const headers = { 'content-type': type, 'accept-ranges': 'bytes' };
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return new Response(readFileSync(path), { headers: { ...headers, 'content-length': String(size) } });
  // bytes=a-b, bytes=a- (to the end), bytes=-n (the last n bytes).
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
  const body = readFileSync(path).subarray(start, end + 1);
  return new Response(body, { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(body.length) } });
}
// TruGraph (Umami). Inserted only when this process is serving the hosted site, so a self-hosted server never loads them.
// The recorder (heatmaps and replays) is public pages only: the app holds other people's records.
const HOSTED_HOST = 'speckeel.trugraph.io';
// SRI pins: recompute with sha384 of the live scripts when analytics.trugraph.io is updated.
const TRACKER = '<script defer src="https://analytics.trugraph.io/script.js" data-website-id="9513b9fe-f3d5-41ab-8f6b-0810bf50d310" integrity="sha384-+H+S8+IXyIdeFwBwUTznPUVuSEJt013iJV58K+BGWyDH6mYOXHjf8vcN8xS+4Atg" crossorigin="anonymous"></script>';
const RECORDER = '<script defer src="https://analytics.trugraph.io/recorder.js" data-website-id="9513b9fe-f3d5-41ab-8f6b-0810bf50d310" integrity="sha384-ZMYh11D3vombFceQuGRgemQEPEb6juB0gU4GhjYAoRbpZVWQzA2weQ6Ztb5nLavb" crossorigin="anonymous"></script>';
const SESSION_DAYS = 30;

/** One process, many projects: the bearer token (or the signed-in GitHub user plus a project header) picks the identity and project. */
export function createApp(db: DB, ui = UI_DIST, env: Env = process.env, sync: Sync = createSync(db, env), site = SITE_DIST) {
  const app = new Hono<{ Variables: { actor: Actor } }>();
  const publicUrl = (env.SPECKEEL_PUBLIC_URL ?? '').replace(/\/$/, '');
  const cookie = { httpOnly: true, secure: publicUrl.startsWith('https:'), sameSite: 'Lax' } as const;
  // Hosted analytics only when this process is the real hosted site (env), never from a caller-controlled Host header.
  const isHosted = () => publicUrl.replace(/^https?:\/\//, '').split('/')[0].toLowerCase() === HOSTED_HOST;

  app.onError((err, c) => {
    if (err instanceof Refused) return c.json({ error: { rule: err.rule, reason: err.message } }, err.status as 400);
    if (err instanceof z.ZodError) return c.json({ error: { rule: 'invalid-input', reason: z.prettifyError(err) } }, 400);
    console.error(err);
    // GitHub said no or did not answer: say so plainly instead of "internal error".
    if ((err as any).github) return c.json({ error: { rule: 'github-unavailable', reason: `GitHub didn't answer as expected (${(err as any).status}). Try again in a minute.` } }, 502);
    // Anything else is a bug: say plainly that nothing was saved, and put the cause on the project's timeline so it can be found and fixed.
    const actor = c.get('actor') as Actor | undefined;
    const cause = String((err as Error)?.message ?? err).split('\n')[0].slice(0, 300);
    if (actor) try { createCore(db, actor.project).external('speckeel', 'server-error', `${c.req.method} ${c.req.path}: ${cause}`, { method: c.req.method, path: c.req.path }); } catch { /* the log is best effort */ }
    return c.json({ error: { rule: 'internal', reason: 'Something went wrong on our side, and nothing was saved. Try again; if it fails again, the cause is on the project timeline.' } }, 500);
  });

  // Cap request bodies before anything else reads them. Webhooks may be larger (push payloads).
  app.use('/webhooks/github', bodyLimit({ maxSize: 5 * 1024 * 1024 }));
  app.use('*', bodyLimit({ maxSize: 1024 * 1024 }));

  // Browser hardening on every response. HSTS only when the public URL is https (self-host over http stays usable).
  // Share pages keep no-referrer so the token after # never leaks via Referer.
  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('x-content-type-options', 'nosniff');
    c.res.headers.set('x-frame-options', 'DENY');
    c.res.headers.set('referrer-policy', c.req.path === '/view' || c.req.path === '/public/spec' ? 'no-referrer' : 'same-origin');
    c.res.headers.set('content-security-policy',
      "default-src 'self'; script-src 'self' https://analytics.trugraph.io; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' https://analytics.trugraph.io; frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
    if (publicUrl.startsWith('https:')) c.res.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });

  app.get('/health', (c) => c.json({ ok: true }));

  // The web UI (built by `pnpm build`) at /app: hash-routed, so only the index and hashed assets are served, without a token.
  // The landing page and docs (packages/site) at / and /docs/.
  // The landing page's star count comes from GitHub here, not from the browser: unauthenticated calls are 60 an hour per IP,
  // so the answer is cached for ten minutes and the button still reads "Star on GitHub" without it. A failed call (rate limit,
  // GitHub down, or the repo still private) is tried again after five minutes, not an hour, so the count shows up soon after.
  const REPO_API = 'https://api.github.com/repos/speckeel/speckeel';
  const STAR_SLOT = '<span class="gh-count" hidden></span>';
  const STAR_TTL = 10 * 60_000;
  const STAR_RETRY = 5 * 60_000;
  let stars: { html: string; at: number; ttl: number } | null = null;
  let starsFetching = false;
  const refreshStars = () => {
    if (starsFetching) return;
    starsFetching = true;
    fetch(REPO_API, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'speckeel-site' } })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as { stargazers_count?: unknown };
        if (!r.ok || typeof body.stargazers_count !== 'number') throw new Error(`GitHub ${r.status}`);
        stars = { html: `<span class="gh-count">${body.stargazers_count.toLocaleString('en-US')}</span>`, at: Date.now(), ttl: STAR_TTL };
      })
      .catch(() => { stars = { html: stars?.html ?? '', at: Date.now(), ttl: STAR_RETRY }; }) // keep the last count we had
      .finally(() => { starsFetching = false; });
  };
  const withStars = (html: string) => {
    if (!html.includes(STAR_SLOT)) return html;
    if (!stars || Date.now() - stars.at > stars.ttl) refreshStars();
    return html.replace(STAR_SLOT, stars?.html ?? STAR_SLOT);
  };
  const serveFrom = (root: string, replay: boolean) => (rel: string, inject = false, range?: string) => {
    const path = normalize(join(root, rel.endsWith('/') ? rel + 'index.html' : rel));
    if (!path.startsWith(normalize(root)) || !existsSync(path)) return null;
    const type = TYPES[extname(path)] ?? 'application/octet-stream';
    if (type.startsWith('video/')) return mediaResponse(path, type, range);
    if (!inject || extname(path) !== '.html') return new Response(readFileSync(path), { headers: { 'content-type': type } });
    const tags = replay ? `${TRACKER}\n${RECORDER}` : TRACKER;
    let html = readFileSync(path, 'utf8');
    html = html.includes('</head>') ? html.replace('</head>', `${tags}\n</head>`) : `${tags}\n${html}`;
    if (rel.endsWith('index.html')) html = withStars(html);
    return new Response(html, { headers: { 'content-type': type } });
  };
  const file = serveFrom(ui, false);
  const siteFile = serveFrom(site, true);
  const missing = () => new Response('UI not built: run `pnpm build`', { status: 404 });
  app.get('/app', (c) => file('index.html', isHosted()) ?? missing());
  app.get('/docs', (c) => c.redirect('/docs/'));
  app.get('/docs/*', (c) => siteFile(c.req.path, isHosted(), c.req.header('range')) ?? c.notFound());
  app.get('/assets/*', (c) => file(c.req.path) ?? c.notFound());
  app.get('/favicon.ico', (c) => file('favicon.ico') ?? c.notFound());

  // GitHub OAuth sign-in for the web UI. The session cookie is sealed (AES-256-GCM, key from SESSION_SECRET): the GitHub login,
  // an expiry, and the user's OAuth token (no scopes; used only to list their repos), unreadable and unforgeable by the client.
  const sealed = () => sealer(env.SESSION_SECRET!);
  const seal = (v: object) => sealed().seal(v);
  const session = (c: Context): { login: string; token: string } | null => {
    const raw = env.SESSION_SECRET && getCookie(c, 'sk_session');
    const v = raw ? sealed().open<{ l: string; e: number; t: string }>(raw) : null;
    return v && v.e > Date.now() ? { login: v.l, token: v.t } : null;
  };
  const sessionLogin = (c: Context) => session(c)?.login ?? null;
  const startSession = (c: Context, login: string, token = '') =>
    setCookie(c, 'sk_session', seal({ l: login, e: Date.now() + SESSION_DAYS * 864e5, t: token }), { ...cookie, path: '/', maxAge: SESSION_DAYS * 86400 });
  /** GitHub-only routes: people who signed in with an email link have no GitHub token. */
  const githubUser = (c: Context) => {
    const s = signedIn(c);
    if (isEmail(s.login)) throw new Refused('github-only', 'Sign in with GitHub for this. You are signed in with your email.', 403);
    return s;
  };
  const signedIn = (c: Context) => session(c) ?? refuse401();
  const refuse401 = (): never => { throw new Refused('unauthenticated', 'Sign in with GitHub first', 401); };

  // Signed in: straight to the app (a 302 keeps any #/ route). Signed out: the landing page, which forwards #/ routes to /app.
  app.get('/', (c) => siteFile('index.html', isHosted()) ?? file('index.html', isHosted()) ?? missing());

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
    startSession(c, login, res.access_token);
    return c.redirect(next);
  });
  app.get('/auth/session', (c) => {
    const login = sessionLogin(c);
    return c.json({ login, identities: login ? githubIdentities(db, login) : [], github: !!env.GITHUB_CLIENT_ID, email: canMail(env) });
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
  // The user's GitHub token can expire before our session does (GitHub App user tokens last 8 hours): ask them to sign in again.
  app.get('/github/repos', async (c) => c.json(await userRepos(githubUser(c).token, c.req.query('q') ?? '').catch((e) => {
    throw e.status === 401 ? new Refused('github-signin-expired', 'Your GitHub sign-in expired. Sign in again to see your repositories.', 401) : e;
  })));
  app.get('/github/repos/:owner/:repo/status', async (c) => c.json(await repoStatus(db, env, signedIn(c).login, repoParam(c))));
  app.post('/github/repos/:owner/:repo/project', async (c) => {
    const { login } = signedIn(c);
    return c.json({ project: await ensureProject(db, env, login, repoParam(c)) });
  });
  // Link the project the user has open (made without a repo, e.g. with a token) to a repo.
  app.post('/projects/:id/repo', async (c) => {
    const { repo } = await c.req.json().catch(() => ({})) as { repo?: unknown };
    if (!validRepo(repo)) throw new Refused('invalid-input', 'repo must be owner/name', 400);
    return c.json(await linkRepo(db, env, signedIn(c).login, c.req.param('id'), repo));
  });
  app.get('/projects/:id/repo/:owner/:repo/status', async (c) =>
    c.json(await repoStatus(db, env, signedIn(c).login, repoParam(c), `link:${c.req.param('id')}:${repoParam(c)}`)));
  // People search for the Share dialog, with the user's own GitHub token (GitHub's search, as they would see it).
  app.get('/github/users', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    const s = session(c) ?? refuse401();
    if (q.length < 2 || isEmail(s.login) || isEmail(q)) return c.json([]);
    const res = await fetch(`https://api.github.com/search/users?per_page=8&q=${encodeURIComponent(`${q} in:login in:name`)}`, {
      headers: { authorization: `Bearer ${s.token}`, accept: 'application/vnd.github+json', 'user-agent': 'speckeel' },
    });
    if (res.status === 401) throw new Refused('github-signin-expired', 'Your GitHub sign-in expired. Sign in again.', 401);
    if (!res.ok) return c.json([]); // rate limited or down: the dialog still takes a login or an email as typed
    const { items = [] } = await res.json() as { items?: { login: string; avatar_url: string }[] };
    return c.json(items.map((u) => ({ login: u.login.toLowerCase(), avatar: u.avatar_url })));
  });

  // Invites: anyone with the link sees who invited them to what. An email invite must be accepted as that email (or with no
  // session, which signs them in as it). A link invite (no email) uses the signed-in GitHub user. Accepting spends it.
  app.get('/join/:code', (c) => c.json(inviteInfo(db, c.req.param('code'))));
  app.post('/join/:code', (c) => {
    const code = c.req.param('code');
    const i = inviteInfo(db, code);
    const session = sessionLogin(c);
    if (i.email && session && session !== i.email) throw new Refused('invite-wrong-account', `This invite was sent to ${i.email}. Sign out, then open the link again.`, 403);
    const login = i.email && !session ? i.email : session;
    if (!login) throw new Refused('unauthenticated', 'Sign in with GitHub to accept this invite', 401);
    if (!session && !env.SESSION_SECRET) throw new Refused('unauthenticated', 'This server has no sign-in set up (SESSION_SECRET)', 503);
    const out = acceptInvite(db, code, login);
    if (!session) startSession(c, login);
    return c.json(out);
  });

  // Public read-only links. The page is /view#<token>: the token sits after the #, so browsers never send it to this server in
  // the path, in Referer headers or to analytics; the page reads it and asks /public/spec with it in a header. Neither is indexed,
  // neither carries the tracker, and the API answers only GET: nothing a link holder sends can change anything.
  const privatePage = (res: Response) => {
    res.headers.set('x-robots-tag', 'noindex, nofollow, noarchive');
    res.headers.set('referrer-policy', 'no-referrer');
    res.headers.set('cache-control', 'no-store');
    res.headers.set('x-frame-options', 'DENY');
    return res;
  };
  app.get('/view', () => privatePage(file('view.html') ?? missing()));
  app.get('/public/spec', (c) => {
    try {
      return privatePage(c.json(publicSpec(db, c.req.header('x-speckeel-share') ?? '')));
    } catch (e: any) {
      if (e.rule === 'share-link-gone') return privatePage(c.json({ error: { rule: e.rule, reason: e.message } }, 404));
      throw e;
    }
  });

  // Email sign-in for people invited by email: a single-use link valid 15 minutes, sent only to emails that are in a project.
  // ponytail: in-memory rate limit (one mail a minute per address, 20 an hour per IP); per-instance, fine for one server.
  const sent = new Map<string, number[]>();
  const SENT_CAP = 10_000;
  const limited = (key: string, max: number, ms: number) => {
    const now = Date.now();
    for (const [k, times] of sent) {
      const keep = times.filter((x) => x > now - ms);
      if (!keep.length) sent.delete(k); else sent.set(k, keep);
    }
    if (sent.size >= SENT_CAP) return true;
    const t = sent.get(key) ?? [];
    sent.set(key, [...t, now]);
    return t.length >= max;
  };
  // Last hop is what the reverse proxy saw; the first hop is client-controlled.
  const clientIp = (c: Context) => {
    const xff = c.req.header('x-forwarded-for');
    if (!xff) return c.req.header('x-real-ip') ?? 'ip';
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    return parts[parts.length - 1] || 'ip';
  };
  app.post('/auth/email', async (c) => {
    const { email } = await c.req.json().catch(() => ({})) as { email?: unknown };
    const to = String(email ?? '').trim().toLowerCase();
    if (!isEmail(to) || !canMail(env) || !env.SESSION_SECRET) throw new Refused('invalid-input', 'Type the email your invite was sent to', 400);
    if (limited(`ip:${clientIp(c)}`, 20, 3600e3) || limited(to, 1, 60e3)) throw new Refused('slow-down', 'A link was just sent. Check your inbox, or try again in a minute.', 429);
    // Same answer whether or not the email is in a project, so the form tells nobody who uses SpecKeel.
    if (githubIdentities(db, to).length) {
      const token = seal({ m: to, x: Date.now() + 15 * 60e3 });
      db.insert(loginLinks).values({ token_hash: hashToken(token), email: to, expires_at: new Date(Date.now() + 15 * 60e3).toISOString() }).run();
      await mailer.send(env, { to, ...signInLetter(`${publicUrl}/auth/email/${token}`) });
    }
    return c.json({ ok: true });
  });
  app.get('/auth/email/:token', (c) => {
    const token = c.req.param('token');
    const v = sealed().open<{ m: string; x: number }>(token);
    if (!v || v.x < Date.now()) return c.text('This sign-in link expired. Ask for a new one on the sign-in page.', 400);
    const row = db.select().from(loginLinks).where(and(eq(loginLinks.token_hash, hashToken(token)), isNull(loginLinks.used_at))).get();
    if (!row || row.expires_at < new Date().toISOString()) return c.text('This sign-in link was already used or expired. Ask for a new one on the sign-in page.', 400);
    db.update(loginLinks).set({ used_at: new Date().toISOString() }).where(eq(loginLinks.token_hash, row.token_hash)).run();
    startSession(c, v.m);
    return c.redirect('/app#/');
  });
  // The app's Setup URL: GitHub sends the user here after installing (or changing) the app, with the state the flow started with.
  app.get('/github/installed', (c) => {
    const state = c.req.query('state') ?? '';
    if (state.startsWith('cli:')) return c.redirect(`/app#/cli/${encodeURIComponent(state.slice(4))}`);
    const link = state.match(/^link:([a-z0-9][a-z0-9-]*):(.+)$/);
    if (link && validRepo(link[2])) return c.redirect(`/app#/link/${link[1]}/${link[2]}`);
    return c.redirect(validRepo(state) ? `/app#/new/${state}` : '/app#/new');
  });

  // CLI link: init (no token yet) opens a request; the signed-in user approves it in the browser (typing the matching code);
  // init polls with the secret in the body for the agent token.
  const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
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
    // The browser page (signed in) sees what it is approving, never the secret or token.
    const l = link(c);
    return c.json({ code: l.code, label: l.label, ...(await repoStatus(db, env, signedIn(c).login, l.repo, `cli:${l.id}`)) });
  });
  app.post('/cli/links/:id/poll', async (c) => {
    const l = link(c);
    const { secret } = await c.req.json().catch(() => ({})) as { secret?: unknown };
    if (typeof secret !== 'string' || !sameText(secret, l.secret)) throw new Refused('unauthenticated', 'Wrong sign-in secret', 401);
    if (l.token) { cliLinks.delete(l.id); return c.json({ status: 'done', project: l.project, token: l.token }); }
    return c.json({ status: (await repoStatus(db, env, '', l.repo)).installed ? 'waiting' : 'needs-install' });
  });
  app.post('/cli/links/:id/approve', async (c) => {
    const l = link(c);
    const { login } = signedIn(c);
    const { code } = await c.req.json().catch(() => ({})) as { code?: unknown };
    const typed = String(code ?? '').trim().toUpperCase();
    if (!sameText(typed, l.code)) throw new Refused('wrong-code', 'The code does not match the terminal. Check both screens.', 400);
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

  // Remote MCP at /mcp with its own OAuth 2.1 authorization server (GitHub sign-in is the login step).
  mountRemote(app, { db, env, sync, publicUrl, login: sessionLogin });

  // Bearer token first (agents, CLI). Without one, the session cookie plus x-speckeel-project; the custom header also means a
  // cross-site page cannot make the browser send a signed-in request without a CORS preflight, which this server never grants.
  app.use('*', async (c, next) => {
    const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '');
    const header = c.req.header('x-speckeel-project') || undefined;
    // A grant lists every project it covers, with no project picked yet.
    if (token && c.req.method === 'GET' && c.req.path === '/projects') {
      const list = listProjects(db, token);
      if (list) return c.json(list);
    }
    const login = !token && header ? sessionLogin(c) : null;
    const actor = token ? resolveActor(db, token, header) : login ? authenticateGithub(db, login, header!) : undefined;
    if (!actor) return c.json({ error: { rule: 'unauthenticated', reason: 'Send a valid bearer token, or sign in with GitHub' } }, 401);
    c.set('actor', actor);
    await next();
  });

  for (const op of OPS) {
    app.on(op.method, op.path, async (c) => {
      const raw = { ...(op.method === 'GET' ? c.req.query() : (await c.req.json().catch(() => ({})) as object)), ...c.req.param() };
      const actor = c.get('actor');
      const input = op.input.parse(raw);
      const out = await op.run(createCore(db, actor.project), actor, input) as any;
      // An email invite (new or resent) goes out by mail; the code still comes back once for "Copy link".
      if (out?.code && out.email && canMail(env)) {
        const project = db.select().from(projects).where(eq(projects.id, actor.project)).get()!.name;
        out.mailed = await mailer.send(env, { to: out.email, ...inviteLetter({ by: actor.id, project, role: out.role, url: `${publicUrl}/app#/join/${out.code}` }) })
          .then(() => true, (e) => { console.error('invite mail:', e.message); return false; });
      }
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
