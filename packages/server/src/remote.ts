import type { Context, Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { INSTRUCTIONS, createMcpServer } from '@speckeel/mcp';
import { Refused, isApproval, authenticateGithub, createCore, githubIdentities, grantConnections, issueGrant, listProjects, resolveActor, revokeToken, setGrantProjects, type DB } from '@speckeel/core';
import type { Env, Sync } from './github.ts';
import { slug } from './onboard.ts';
import { sealer } from './seal.ts';

/**
 * Remote MCP (Streamable HTTP, stateless) at /mcp, and the OAuth 2.1 authorization server that MCP clients sign in with:
 * protected-resource and authorization-server metadata, dynamic client registration, PKCE (S256), consent in the web UI.
 * GitHub sign-in is the login step. A finished sign-in mints a per-user, per-client agent identity in the project the user
 * picks; its access token is an ordinary SpecKeel agent token, so existing bearer tokens work at /mcp too.
 *
 * Client registrations are stateless (the client_id is the sealed registration), so they survive restarts and deploys.
 * Pending consents and authorization codes live in memory for a few minutes: a restart mid-sign-in means signing in again.
 */
type Client = { r: string[]; n: string; m: 'none' | 'client_secret_post' | 'client_secret_basic' };
type Pending = { clientId: string; client: Client; redirectUri: string; state?: string; challenge: string; hint?: string; resource?: string; until: number };
type Code = Pending & { login: string; projects: string[] };

export const pending = new Map<string, Pending>();
export const codes = new Map<string, Code>();
const PENDING = 30 * 60e3; // long enough to create a project (and install the GitHub App) mid-sign-in
const sweep = <T extends { until: number }>(m: Map<string, T>) => { for (const [k, v] of m) if (v.until < Date.now()) m.delete(k); };
const take = <T extends { until: number }>(m: Map<string, T>, k: string) => { const v = m.get(k); m.delete(k); return v && v.until > Date.now() ? v : undefined; };

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
/** App schemes MCP clients actually use. Everything else (custom schemes included) is refused. */
const APP_SCHEMES = new Set(['cursor:', 'vscode:']);
/** https anywhere, http on loopback only, or cursor:// / vscode://; never a fragment. */
export function okRedirect(u: string) {
  try {
    const x = new URL(u);
    if (x.hash) return false;
    if (x.protocol === 'https:') return true;
    if (x.protocol === 'http:') return LOOPBACK.includes(x.hostname);
    return APP_SCHEMES.has(x.protocol);
  } catch { return false; }
}
const PENDING_CAP = 500;
const CODE_CAP = 500;
const refuseCap = (c: Context) => c.text('Too many sign-in requests in flight. Try again in a few minutes.', 503);
// Loopback redirects may change port between runs (RFC 8252 §7.3); everything else must match exactly.
const sameRedirect = (registered: string, given: string) => {
  if (registered === given) return true;
  try {
    const a = new URL(registered), b = new URL(given);
    return a.protocol === 'http:' && LOOPBACK.includes(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch { return false; }
};
const withParams = (uri: string, p: Record<string, string | undefined>) => {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(p)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
};
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');
const sameSecret = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** One agent identity per GitHub user and MCP client registration, e.g. agent-alice-claude-code-3f9a1c. */
export const agentId = (login: string, clientName: string, clientId: string) =>
  `agent-${slug(login)}-${slug(clientName).slice(0, 24)}-${createHash('sha256').update(clientId).digest('hex').slice(0, 6)}`;

/** Humans who may connect agents to a project: its owners and reviewers. */
const canConnect = (db: DB, login: string, project: string) => ['owner', 'reviewer'].includes(authenticateGithub(db, login, project)?.role ?? '');

export function mountRemote(app: Hono<any>, d: { db: DB; env: Env; sync: Sync; publicUrl: string; login: (c: Context) => string | null }) {
  const { db, env, sync } = d;
  const base = (c: Context) => d.publicUrl || new URL(c.req.url).origin;
  const box = () => (env.SESSION_SECRET ? sealer(env.SESSION_SECRET) : null);
  const secretFor = (clientId: string) => createHmac('sha256', env.SESSION_SECRET!).update(`client:${clientId}`).digest('base64url');
  const openClient = (id: unknown) => (typeof id === 'string' && id ? box()?.open<Client>(id) ?? null : null);
  const oauthError = (c: Context, error: string, description: string, status = 400) =>
    c.json({ error, error_description: description }, status as 400, { 'cache-control': 'no-store' });
  // The resource an agent asks a token for must be this server's MCP endpoint; /mcp/<project> only preselects the project.
  const resourceHint = (c: Context, resource: string | undefined): string | false | undefined => {
    if (!resource) return undefined;
    const m = resource.replace(/\/$/, '').match(/^(.*)\/mcp(?:\/([\w.-]+))?$/);
    return m && m[1] === base(c) ? m[2] : false;
  };

  // Machine-to-machine endpoints: open to any origin, no cookies involved (cookie routes stay same-origin only).
  const open = cors({ origin: '*', allowHeaders: ['authorization', 'content-type', 'mcp-protocol-version', 'mcp-session-id', 'last-event-id'], exposeHeaders: ['www-authenticate', 'mcp-session-id'] });
  for (const p of ['/.well-known/*', '/oauth/register', '/oauth/token', '/oauth/revoke', '/mcp', '/mcp/*']) app.use(p, open);

  const prm = (c: Context) => {
    const suffix = c.req.path.replace(/^\/\.well-known\/oauth-protected-resource/, '');
    return c.json({
      resource: `${base(c)}${/^\/mcp(\/[\w.-]+)?$/.test(suffix) ? suffix : '/mcp'}`,
      authorization_servers: [base(c)],
      scopes_supported: ['speckeel'],
      bearer_methods_supported: ['header'],
      resource_name: 'SpecKeel',
      resource_documentation: `${base(c)}/docs/agents/`,
    });
  };
  app.get('/.well-known/oauth-protected-resource', prm);
  app.get('/.well-known/oauth-protected-resource/*', prm);
  const asMeta = (c: Context) => c.json({
    issuer: base(c),
    authorization_endpoint: `${base(c)}/oauth/authorize`,
    token_endpoint: `${base(c)}/oauth/token`,
    registration_endpoint: `${base(c)}/oauth/register`,
    revocation_endpoint: `${base(c)}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['speckeel'],
    service_documentation: `${base(c)}/docs/security/`,
  });
  app.get('/.well-known/oauth-authorization-server', asMeta);
  app.get('/.well-known/openid-configuration', asMeta);

  // RFC 7591 dynamic client registration. Public clients (PKCE, no secret) are the norm; confidential ones get a derived secret.
  app.post('/oauth/register', async (c) => {
    const b = box();
    if (!b) return oauthError(c, 'temporarily_unavailable', 'Sign-in is not configured on this server', 503);
    const req = await c.req.json().catch(() => ({})) as { redirect_uris?: unknown; client_name?: unknown; token_endpoint_auth_method?: unknown };
    const uris = Array.isArray(req.redirect_uris) ? req.redirect_uris.filter((u): u is string => typeof u === 'string') : [];
    if (!uris.length || uris.length > 10 || !uris.every(okRedirect)) return oauthError(c, 'invalid_redirect_uri', 'redirect_uris must be https, http on localhost, or cursor:// / vscode://, without a fragment');
    const m = (req.token_endpoint_auth_method ?? 'none') as Client['m'];
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(m)) return oauthError(c, 'invalid_client_metadata', 'Unsupported token_endpoint_auth_method');
    const n = (typeof req.client_name === 'string' && req.client_name.trim() ? req.client_name.trim() : 'MCP client').slice(0, 60);
    const client_id = b.seal({ r: uris, n, m } satisfies Client);
    return c.json({
      client_id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: n, redirect_uris: uris,
      token_endpoint_auth_method: m, grant_types: ['authorization_code'], response_types: ['code'], scope: 'speckeel',
      ...(m === 'none' ? {} : { client_secret: secretFor(client_id), client_secret_expires_at: 0 }),
    }, 201);
  });

  // Authorization request: checked here, then the user signs in and picks a project at /app#/connect/<id>.
  app.get('/oauth/authorize', (c) => {
    const q = c.req.query();
    const client = openClient(q.client_id);
    if (!client) return c.text('This app is not registered with SpecKeel (or was registered with another server). Remove it and add it again.', 400);
    const redirectUri = q.redirect_uri ?? (client.r.length === 1 ? client.r[0] : '');
    if (!redirectUri || !client.r.some((r) => sameRedirect(r, redirectUri))) return c.text('The redirect address does not match this app\'s registration.', 400);
    const back = (p: Record<string, string>) => c.redirect(withParams(redirectUri, { ...p, state: q.state, iss: base(c) }));
    if (q.response_type !== 'code') return back({ error: 'unsupported_response_type' });
    if (!q.code_challenge || q.code_challenge_method !== 'S256') return back({ error: 'invalid_request', error_description: 'PKCE with S256 is required' });
    const hint = resourceHint(c, q.resource);
    if (hint === false) return back({ error: 'invalid_target', error_description: `resource must be ${base(c)}/mcp` });
    sweep(pending);
    if (pending.size >= PENDING_CAP) return refuseCap(c);
    const id = randomBytes(12).toString('base64url');
    pending.set(id, { clientId: q.client_id!, client, redirectUri, state: q.state, challenge: q.code_challenge, hint, resource: q.resource ? q.resource.replace(/\/$/, '') : undefined, until: Date.now() + PENDING });
    return c.redirect(`/app#/connect/${id}`);
  });

  const signedIn = (c: Context) => d.login(c) ?? (() => { throw new Refused('unauthenticated', 'Sign in with GitHub first', 401); })();
  const request = (c: Context) => {
    const p = pending.get(c.req.param('id') ?? '');
    return p && p.until > Date.now() ? p : (() => { throw new Refused('not-found', 'This sign-in request expired. Start connecting again from your agent.', 404); })();
  };
  const host = (uri: string) => { const u = new URL(uri); return u.host || u.protocol.replace(/:$/, ''); };
  // What the consent page shows: which app, where it sends you back, and the projects you may connect it to.
  app.get('/oauth/requests/:id', (c) => {
    const p = request(c);
    const login = signedIn(c);
    const projects = githubIdentities(db, login).filter((i) => ['owner', 'reviewer'].includes(i.role)).map(({ project, name, repo }) => ({ project, name, repo }));
    return c.json({ client: p.client.n, host: host(p.redirectUri), hint: p.hint ?? null, projects });
  });
  app.post('/oauth/requests/:id/approve', async (c) => {
    const p = request(c);
    const login = signedIn(c);
    const body = await c.req.json().catch(() => ({})) as { project?: unknown; projects?: unknown };
    const projects = [...new Set((Array.isArray(body.projects) ? body.projects : typeof body.project === 'string' ? [body.project] : []).filter((id): id is string => typeof id === 'string' && id.length > 0))];
    if (!projects.length || projects.some((project) => !canConnect(db, login, project))) throw new Refused('owner-or-reviewer', 'Only an owner or reviewer of that project can connect an agent to it');
    pending.delete(c.req.param('id') ?? '');
    sweep(codes);
    if (codes.size >= CODE_CAP) throw new Refused('slow-down', 'Too many sign-in requests in flight. Try again in a few minutes.', 503);
    const code = randomBytes(24).toString('base64url');
    codes.set(code, { ...p, login, projects, until: Date.now() + 5 * 60e3 });
    return c.json({ redirect: withParams(p.redirectUri, { code, state: p.state, iss: base(c) }) });
  });
  app.post('/oauth/requests/:id/deny', (c) => {
    const p = request(c);
    signedIn(c);
    pending.delete(c.req.param('id') ?? '');
    return c.json({ redirect: withParams(p.redirectUri, { error: 'access_denied', state: p.state, iss: base(c) }) });
  });

  const formOrJson = async (c: Context): Promise<Record<string, string>> =>
    (c.req.header('content-type') ?? '').includes('json') ? await c.req.json<Record<string, string>>().catch(() => ({})) : Object.fromEntries(Object.entries(await c.req.parseBody().catch(() => ({}))).map(([k, v]) => [k, String(v)]));

  app.post('/oauth/token', async (c) => {
    const b = await formOrJson(c);
    if (b.grant_type !== 'authorization_code') return oauthError(c, 'unsupported_grant_type', 'Only authorization_code is supported');
    const basic = c.req.header('authorization')?.match(/^Basic\s+(.+)$/i)?.[1];
    const [basicId, basicSecret] = basic ? Buffer.from(basic, 'base64').toString().split(':').map(decodeURIComponent) : [];
    const clientId = b.client_id ?? basicId;
    const client = openClient(clientId);
    if (!client) return oauthError(c, 'invalid_client', 'Unknown client', 401);
    if (client.m !== 'none' && !sameSecret(b.client_secret ?? basicSecret ?? '', secretFor(clientId))) return oauthError(c, 'invalid_client', 'Wrong client secret', 401);
    const code = take(codes, b.code ?? '');
    if (!code || code.clientId !== clientId) return oauthError(c, 'invalid_grant', 'The code is unknown, used or expired');
    if (b.redirect_uri && b.redirect_uri !== code.redirectUri) return oauthError(c, 'invalid_grant', 'redirect_uri does not match the authorization request');
    if (!b.code_verifier || s256(b.code_verifier) !== code.challenge) return oauthError(c, 'invalid_grant', 'PKCE verification failed');
    if (resourceHint(c, b.resource) === false) return oauthError(c, 'invalid_target', `resource must be ${base(c)}/mcp`);
    // GAP-003: the code is bound to the resource asked for at the start; a different one at the token step is refused.
    if (b.resource && code.resource && b.resource.replace(/\/$/, '') !== code.resource) return oauthError(c, 'invalid_target', `resource must be ${code.resource}, as asked when signing in`);
    // The consent may have been given minutes ago: re-check that the user still may connect agents there.
    if (code.projects.some((project) => !canConnect(db, code.login, project))) return oauthError(c, 'invalid_grant', 'You can no longer connect agents to that project');
    const id = agentId(code.login, client.n, clientId);
    const { token } = issueGrant(db, { login: code.login, clientName: client.n, clientId, identityId: id, projects: code.projects });
    return c.json({ access_token: token, token_type: 'Bearer', scope: 'speckeel' }, 200, { 'cache-control': 'no-store', pragma: 'no-cache' });
  });

  // RFC 7009: whoever holds a token may revoke it. Always 200, so it reveals nothing.
  app.post('/oauth/revoke', async (c) => {
    const { token } = await formOrJson(c);
    if (token) revokeToken(db, token);
    return c.body(null, 200);
  });

  // The same token, edited later: add or remove projects without installing the app again. An empty list disconnects it.
  app.get('/oauth/connections', (c) => c.json(grantConnections(db, signedIn(c))));
  app.post('/oauth/connections/:id', async (c) => {
    const { projects } = await c.req.json().catch(() => ({})) as { projects?: unknown };
    if (!Array.isArray(projects) || projects.some((p) => typeof p !== 'string')) throw new Refused('invalid-input', 'projects must be a list of project ids', 400);
    return c.json(setGrantProjects(db, signedIn(c), c.req.param('id'), projects));
  });

  // The MCP endpoint itself. Stateless: each POST gets a fresh server. A grant names its project on the call.
  const mcp = async (c: Context) => {
    if (c.req.method !== 'POST') return c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Use POST (stateless Streamable HTTP)' }, id: null }, 405, { allow: 'POST' });
    const token = c.req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    const covered = token ? listProjects(db, token) : undefined;
    if (!token || !covered?.length) {
      const meta = `${base(c)}/.well-known/oauth-protected-resource${c.req.path}`;
      return c.json({ error: { rule: 'unauthenticated', reason: 'Sign in: connect this server as a remote MCP server and follow the browser sign-in' } }, 401,
        { 'www-authenticate': `Bearer realm="speckeel", resource_metadata="${meta}"${token ? ', error="invalid_token"' : ''}` });
    }
    const instructions = covered.length > 1
      ? `${INSTRUCTIONS}\n\nThis connection covers these projects: ${covered.map((p) => `${p.name} (${p.project})`).join(', ')}. kb_projects lists them. Every other call passes project with one of those ids.`
      : undefined;
    const server = createMcpServer(async (op, input) => {
      try {
        const asked = typeof input.project === 'string' && input.project ? input.project : undefined;
        delete input.project;
        if (op.name === 'projects') {
          const list = listProjects(db, token);
          if (!list) throw new Refused('unauthenticated', 'This connection is no longer valid', 401);
          return list;
        }
        const actor = resolveActor(db, token, asked) ?? (() => { throw new Refused('unauthenticated', 'This connection is no longer valid', 401); })();
        const parsed = op.input.parse(input);
        const out = await op.run(createCore(db, actor.project), actor, parsed);
        if (op.method !== 'GET') sync.touch(actor.project, isApproval(op, parsed));
        return out;
      } catch (e) {
        // Same "rule: reason" text the stdio bridge shows.
        if (e instanceof Refused) throw new Error(`${e.rule}: ${e.message}`);
        if (e instanceof z.ZodError) throw new Error(`invalid-input: ${z.prettifyError(e)}`);
        throw e;
      }
    }, { instructions });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(c.req.raw);
  };
  app.all('/mcp', mcp);
  app.all('/mcp/:project', mcp);
}
