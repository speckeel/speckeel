import { describe, it, expect, vi, afterAll, beforeAll } from 'vitest';
import { createHash } from 'node:crypto';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { authenticate, createCore, createIdentity, createProject, openDb } from '@speckeel/core';
import { createMcpServer } from '@speckeel/mcp';
import { createApp } from '../src/index.ts';
import { agentId, okRedirect } from '../src/remote.ts';

const BASE = 'https://sk.example';
const ENV = { SPECKEEL_PUBLIC_URL: BASE, GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'cs', SESSION_SECRET: 's'.repeat(32) };
const noSync = { run: async () => {}, touch: () => {} };

// Fake GitHub OAuth: the code exchange returns a token naming the login that signs in next.
let loginFor = '';
const realFetch = globalThis.fetch;
vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(url instanceof Request ? url.url : String(url));
  if (u.hostname === 'github.com' && u.pathname === '/login/oauth/access_token') return Response.json({ access_token: `gho_${loginFor}` });
  if (u.hostname === 'api.github.com' && u.pathname === '/user') return Response.json({ login: new Headers(init?.headers).get('authorization')!.replace('Bearer gho_', '') });
  return realFetch(url, init);
});
afterAll(() => vi.unstubAllGlobals());

const db = openDb();
const app = createApp(db, undefined, ENV, noSync);
createProject(db, 'shop');
createIdentity(db, 'shop', 'alice', 'owner', undefined, 'alice');
createIdentity(db, 'shop', 'rita', 'reader', undefined, 'rita');
const ownerToken = createIdentity(db, 'shop', 'owner', 'owner').token;

async function signIn(login: string) {
  const state = new URL((await app.request('/auth/github')).headers.get('location')!).searchParams.get('state')!;
  loginFor = login;
  const res = await app.request(`/auth/github/callback?code=c&state=${state}`, { headers: { cookie: `sk_oauth=${state}|/` } });
  return res.headers.getSetCookie().find((c) => c.startsWith('sk_session='))!.split(';')[0];
}
const verifier = 'v'.repeat(50);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const REDIRECT = 'http://localhost:33418/callback';

async function register(body: object = { client_name: 'Claude Code', redirect_uris: [REDIRECT] }) {
  return (await app.request('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
}
/** authorize → consent page → approve: returns the code sent back to the client. */
async function authorize(clientId: string, cookie: string, project: string | string[] = 'shop', extra: Record<string, string> = {}) {
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st', resource: `${BASE}/mcp`, ...extra });
  const loc = (await app.request(`/oauth/authorize?${q}`)).headers.get('location')!;
  const id = loc.match(/^\/app#\/connect\/(.+)$/)![1];
  const body = Array.isArray(project) ? { projects: project } : { project };
  const res = await app.request(`/oauth/requests/${id}/approve`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { res, id, back: res.ok ? new URL((await res.json()).redirect) : null };
}
const token = (body: Record<string, string>) => app.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
const mcpClient = async (bearer: string, path = '/mcp') => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(BASE + path), {
    requestInit: { headers: { authorization: `Bearer ${bearer}` } },
    fetch: async (u, init) => app.request(String(u), init),
  }));
  return client;
};

describe('remote MCP: OAuth discovery', () => {
  it('answers /mcp without a token with 401 pointing at the protected-resource metadata', async () => {
    const res = await app.request('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(`Bearer realm="speckeel", resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
    const bad = await app.request('/mcp/shop', { method: 'POST', headers: { authorization: 'Bearer nope' } });
    expect(bad.headers.get('www-authenticate')).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp/shop", error="invalid_token"`);
  });

  it('serves protected-resource and authorization-server metadata', async () => {
    const prm = await (await app.request('/.well-known/oauth-protected-resource/mcp/shop')).json();
    expect(prm).toMatchObject({ resource: `${BASE}/mcp/shop`, authorization_servers: [BASE] });
    expect((await (await app.request('/.well-known/oauth-protected-resource')).json()).resource).toBe(`${BASE}/mcp`);
    const as = await (await app.request('/.well-known/oauth-authorization-server')).json();
    expect(as).toMatchObject({
      issuer: BASE, authorization_endpoint: `${BASE}/oauth/authorize`, token_endpoint: `${BASE}/oauth/token`, registration_endpoint: `${BASE}/oauth/register`,
      code_challenge_methods_supported: ['S256'], response_types_supported: ['code'],
    });
    // Browser-based MCP clients can read it (no cookies are involved).
    expect((await app.request('/.well-known/oauth-authorization-server', { headers: { origin: 'https://claude.ai' } })).headers.get('access-control-allow-origin')).toBe('*');
  });

  it('registers clients statelessly and refuses unsafe redirect URIs', async () => {
    const c = await register();
    expect(c).toMatchObject({ client_name: 'Claude Code', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' });
    expect(c.client_secret).toBeUndefined();
    expect((await register({ client_name: 'web', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'client_secret_post' })).client_secret).toMatch(/^[\w-]{20,}$/);
    for (const u of ['javascript:alert(1)', 'http://evil.example/cb', 'https://a.example/cb#x', 'evilapp://cb', 'file:///etc/passwd']) expect(okRedirect(u)).toBe(false);
    for (const u of ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1:5000/cb', 'cursor://anysphere.cursor-retrieval/oauth/callback', 'vscode://vscode.github-authentication/callback']) expect(okRedirect(u)).toBe(true);
    expect((await app.request('/oauth/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) })).status).toBe(400);
  });
});

describe('remote MCP: sign-in and token issuance', () => {
  let alice: string;
  beforeAll(async () => { alice = await signIn('alice'); });

  it('sends an authorization request to the consent page, which lists the projects the user can connect', async () => {
    const { client_id } = await register();
    const q = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', resource: `${BASE}/mcp/shop` });
    const id = (await app.request(`/oauth/authorize?${q}`)).headers.get('location')!.split('/').pop()!;
    expect((await app.request(`/oauth/requests/${id}`)).status).toBe(401);
    expect(await (await app.request(`/oauth/requests/${id}`, { headers: { cookie: alice } })).json())
      .toEqual({ client: 'Claude Code', host: 'localhost:33418', hint: 'shop', projects: [{ project: 'shop', name: 'shop', repo: null }] });
    // Bad requests never reach consent.
    expect((await app.request(`/oauth/authorize?${new URLSearchParams({ client_id, redirect_uri: 'http://localhost:1/other', response_type: 'code' })}`)).status).toBe(400);
    const noPkce = (await app.request(`/oauth/authorize?${new URLSearchParams({ client_id, redirect_uri: REDIRECT, response_type: 'code', state: 'x' })}`)).headers.get('location')!;
    expect(new URL(noPkce).searchParams.get('error')).toBe('invalid_request');
  });

  it('exchanges a code (PKCE, once) for a per-user, per-client agent token scoped to the picked project', async () => {
    const { client_id } = await register();
    const { back } = await authorize(client_id, alice);
    expect(back!.searchParams.get('state')).toBe('st');
    expect(back!.searchParams.get('iss')).toBe(BASE);
    const code = back!.searchParams.get('code')!;
    expect((await token({ grant_type: 'authorization_code', code, client_id, redirect_uri: REDIRECT, code_verifier: 'wrong'.repeat(10) })).status).toBe(400);
    // A failed attempt burns the code too.
    const again = (await authorize(client_id, alice)).back!.searchParams.get('code')!;
    const res = await token({ grant_type: 'authorization_code', code: again, client_id, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${BASE}/mcp` });
    expect(res.headers.get('cache-control')).toBe('no-store');
    const t = await res.json();
    expect(t).toMatchObject({ token_type: 'Bearer', scope: 'speckeel' });
    expect(authenticate(db, t.access_token)).toEqual({ id: agentId('alice', 'Claude Code', client_id), role: 'agent', project: 'shop' });
    expect((await token({ grant_type: 'authorization_code', code: again, client_id, redirect_uri: REDIRECT, code_verifier: verifier })).status).toBe(400);
    expect(createCore(db, 'shop').events({})[0]).toMatchObject({ type: 'agent-connected', actor: 'alice' });
  });

  it('GAP-003: refuses a token request whose resource differs from the one asked at the start', async () => {
    const { client_id } = await register();
    const asked = (await authorize(client_id, alice, 'shop', { resource: `${BASE}/mcp/shop` })).back!.searchParams.get('code')!;
    const wrong = await token({ grant_type: 'authorization_code', code: asked, client_id, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${BASE}/mcp` });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toBe('invalid_target');
    const ok = (await authorize(client_id, alice, 'shop', { resource: `${BASE}/mcp/shop` })).back!.searchParams.get('code')!;
    expect((await token({ grant_type: 'authorization_code', code: ok, client_id, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${BASE}/mcp/shop/` })).status).toBe(200);
  });

  it('needs the client secret for confidential clients', async () => {
    const c = await register({ client_name: 'claude.ai', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' });
    const code = (await authorize(c.client_id, alice)).back!.searchParams.get('code')!;
    const body = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier };
    expect((await token({ ...body, client_id: c.client_id })).status).toBe(401);
    const basic = Buffer.from(`${encodeURIComponent(c.client_id)}:${c.client_secret}`).toString('base64');
    const res = await app.request('/oauth/token', { method: 'POST', headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
    expect(res.status).toBe(200);
  });

  it('lets only owners and reviewers connect agents, and sends denials back to the client', async () => {
    const { client_id } = await register();
    expect((await authorize(client_id, await signIn('rita'))).res.status).toBe(403);
    expect((await authorize(client_id, await signIn('nobody'))).res.status).toBe(403);
    const q = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'z' });
    const id = (await app.request(`/oauth/authorize?${q}`)).headers.get('location')!.split('/').pop()!;
    const deny = await (await app.request(`/oauth/requests/${id}/deny`, { method: 'POST', headers: { cookie: alice } })).json();
    expect(Object.fromEntries(new URL(deny.redirect).searchParams)).toMatchObject({ error: 'access_denied', state: 'z' });
  });

  it('serves the tools over MCP, kb_briefing first with the workflow, and writes show up for humans', async () => {
    const { client_id } = await register();
    const code = (await authorize(client_id, alice)).back!.searchParams.get('code')!;
    const { access_token } = await (await token({ grant_type: 'authorization_code', code, client_id, redirect_uri: REDIRECT, code_verifier: verifier })).json();
    const client = await mcpClient(access_token);
    expect(client.getInstructions()).toContain('kb_briefing');
    expect((await client.listTools()).tools[0].name).toBe('kb_briefing');
    const brief = JSON.parse(((await client.callTool({ name: 'kb_briefing', arguments: { task: 'add a glossary' } })).content as any)[0].text);
    expect(brief.workflow[0]).toMatch(/kb_briefing/);
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(['sk-workflow', 'sk-backfill']);
    expect(((await client.getPrompt({ name: 'sk-backfill' })).messages[0].content as any).text).toMatch(/^# SpecKeel backfill/);
    expect(((await client.readResource({ uri: 'speckeel://skills/sk-workflow' })).contents[0] as { text: string }).text).toContain('name: sk-workflow');
    const created = await client.callTool({ name: 'kb_create', arguments: { kind: 'TERM', title: 'Basket', summary: 'What a shopper holds.', body: { definition: 'd' } } });
    const rec = JSON.parse((created.content as any)[0].text);
    expect(createCore(db, 'shop').get(rec.id)).toMatchObject({ title: 'Basket', status: 'draft', created_by: agentId('alice', 'Claude Code', client_id) });
    const refused = await client.callTool({ name: 'kb_submit', arguments: { id: 'TERM-999', version: 1 } });
    expect(refused).toMatchObject({ isError: true, content: [{ text: 'not-found: TERM-999 does not exist' }] });
    await client.close();
  });

  it('accepts existing bearer tokens, and revoked ones stop working', async () => {
    const agent = createIdentity(db, 'shop', 'agent', 'agent').token;
    const client = await mcpClient(agent, '/mcp/shop');
    expect((await client.listTools()).tools.length).toBeGreaterThan(5);
    await client.close();
    expect((await app.request('/oauth/revoke', { method: 'POST', body: new URLSearchParams({ token: agent }) })).status).toBe(200);
    expect(authenticate(db, agent)).toBeUndefined();
    // Owners revoke connected agents from the project.
    const other = createIdentity(db, 'shop', 'agent-x', 'agent').token;
    const ids = await (await app.request('/identities', { headers: { authorization: `Bearer ${ownerToken}` } })).json();
    expect(ids.find((i: any) => i.id === 'agent')).toMatchObject({ token: false });
    expect((await app.request('/identities/agent-x/revoke', { method: 'POST', headers: { authorization: `Bearer ${ownerToken}` } })).status).toBe(200);
    expect(authenticate(db, other)).toBeUndefined();
    expect((await app.request('/identities', { headers: { authorization: `Bearer ${other}` } })).status).toBe(401);
  });

  it('one connection covers every checked project, and the same token gains or loses projects later', async () => {
    createProject(db, 'billing');
    createIdentity(db, 'billing', 'alice', 'owner', undefined, 'alice');
    const { client_id } = await register({ client_name: 'Cursor', redirect_uris: [REDIRECT] });
    const code = (await authorize(client_id, alice, ['shop', 'billing'])).back!.searchParams.get('code')!;
    const { access_token } = await (await token({ grant_type: 'authorization_code', code, client_id, redirect_uri: REDIRECT, code_verifier: verifier })).json();
    expect(authenticate(db, access_token)).toBeUndefined();
    expect(authenticate(db, access_token, 'billing')).toMatchObject({ role: 'agent', project: 'billing' });
    const client = await mcpClient(access_token);
    expect(client.getInstructions()).toContain('billing');
    const listed = JSON.parse(((await client.callTool({ name: 'kb_projects', arguments: {} })).content as any)[0].text);
    expect(listed.map((p: { project: string }) => p.project).sort()).toEqual(['billing', 'shop']);
    const missing = await client.callTool({ name: 'kb_create', arguments: { kind: 'TERM', title: 'Invoice', summary: 'A bill.', body: { definition: 'A bill.' } } });
    expect(missing).toMatchObject({ isError: true });
    expect((missing.content as any)[0].text).toContain('project-required');
    const created = JSON.parse(((await client.callTool({ name: 'kb_create', arguments: { project: 'billing', kind: 'TERM', title: 'Invoice', summary: 'A bill.', body: { definition: 'A bill.' } } })).content as any)[0].text);
    expect(createCore(db, 'billing').get(created.id)).toMatchObject({ title: 'Invoice' });
    expect(createCore(db, 'shop').find({ q: 'Invoice' })).toEqual([]);
    const conns = await (await app.request('/oauth/connections', { headers: { cookie: alice } })).json();
    const id = conns.connections.find((c: { client: string }) => c.client === 'Cursor').id;
    expect((await app.request(`/oauth/connections/${id}`, { method: 'POST', headers: { cookie: alice, 'content-type': 'application/json' }, body: JSON.stringify({ projects: ['shop', 'nope'] }) })).status).toBe(403);
    expect((await app.request(`/oauth/connections/${id}`, { method: 'POST', headers: { cookie: alice, 'content-type': 'application/json' }, body: JSON.stringify({ projects: ['shop'] }) })).status).toBe(200);
    const dropped = await client.callTool({ name: 'kb_create', arguments: { project: 'billing', kind: 'TERM', title: 'Nope', summary: 'No.', body: { definition: 'No.' } } });
    expect((dropped.content as any)[0].text).toContain('does not cover billing');
    const shop = JSON.parse(((await client.callTool({ name: 'kb_create', arguments: { kind: 'TERM', title: 'Cart', summary: 'A cart.', body: { definition: 'A cart.' } } })).content as any)[0].text);
    expect(createCore(db, 'shop').get(shop.id)).toMatchObject({ title: 'Cart' });
    expect((await app.request('/oauth/revoke', { method: 'POST', body: new URLSearchParams({ token: access_token }) })).status).toBe(200);
    expect(authenticate(db, access_token, 'shop')).toBeUndefined();
    await client.close();
  });
});

describe('remote MCP: parity with the stdio bridge', () => {
  it('offers the same tools, schemas, prompts and refusals as the stdio server', async () => {
    const server = serve({ fetch: app.fetch, port: 0 });
    await new Promise((r) => server.once('listening', r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const agent = createIdentity(db, 'shop', 'agent-parity', 'agent').token;
      const [a, b] = InMemoryTransport.createLinkedPair();
      await createMcpServer({ url, token: agent }).connect(a);
      const stdio = new Client({ name: 'stdio', version: '1' });
      await stdio.connect(b);
      const remote = await mcpClient(agent);
      expect((await remote.listTools()).tools).toEqual((await stdio.listTools()).tools);
      expect((await remote.listPrompts()).prompts).toEqual((await stdio.listPrompts()).prompts);
      expect((await remote.listResources()).resources).toEqual((await stdio.listResources()).resources);
      expect(remote.getInstructions()).toBe(stdio.getInstructions());
      const bad = { name: 'kb_update', arguments: { id: 'TERM-001', version: 99, title: 'x' } };
      expect(await remote.callTool(bad)).toEqual(await stdio.callTool(bad));
      await Promise.all([remote.close(), stdio.close()]);
    } finally {
      server.close();
    }
  });
});
