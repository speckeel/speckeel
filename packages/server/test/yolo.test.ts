import { describe, it, expect, afterAll, beforeAll, beforeEach } from 'vitest';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createCore, createIdentity, createProject, issueGrant, openDb, type Actor } from '@speckeel/core';
import { INSTRUCTIONS, createMcpServer } from '@speckeel/mcp';
import { createApp } from '../src/index.ts';
import { sealer } from '../src/seal.ts';

// MOD-016 through every way in: HTTP API with a token, the app's session, MCP (remote and the stdio bridge) and the command line.
const CLI = fileURLToPath(new URL('../../cli/src/main.ts', import.meta.url));
const SECRET = 's'.repeat(32);
const baz: Actor = { id: 'baz', role: 'owner', project: 'p' };
const touched: [string, boolean | undefined][] = [];
const db = openDb();
const app = createApp(db, undefined, { SESSION_SECRET: SECRET, SPECKEEL_PUBLIC_URL: 'https://sk.example' }, { run: async () => {}, touch: (p, now) => { touched.push([p, now]); } });
for (const p of ['p', 'other']) createProject(db, p);
createIdentity(db, 'p', 'baz', 'owner', undefined, 'baz');
const sara = createIdentity(db, 'p', 'sara', 'reviewer', undefined, 'sara').token;
createIdentity(db, 'other', 'nour', 'owner', undefined, 'nour');
const nour = createIdentity(db, 'other', 'nour2', 'owner').token;
const plain = createIdentity(db, 'p', 'agent-ci', 'agent').token;
const signIn = (client: string) => issueGrant(db, { login: 'baz', clientName: client, clientId: client, identityId: `agent-baz-${client}`, projects: ['p'] }).token;
const claude = signIn('claude');
const c = createCore(db, 'p');
const writer: Actor = { id: 'agent-ci', role: 'agent', project: 'p' };

let url = '';
let server: ReturnType<typeof serve>;
beforeAll(async () => {
  server = serve({ fetch: app.fetch, port: 0 });
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { c.setYolo(baz, 'agent-baz-claude', false); touched.length = 0; });

const http = async (auth: Record<string, string>, method: string, path: string, body?: object) => {
  const res = await app.request(path, { method, headers: { ...auth, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await res.json() as any;
  return { status: res.status, rule: data.error?.rule as string | undefined, reason: data.error?.reason as string | undefined, data };
};
const bearer = (t: string, project?: string) => ({ authorization: `Bearer ${t}`, ...(project && { 'x-speckeel-project': project }) });
const cookie = (login: string, project = 'p') => ({ cookie: `sk_session=${sealer(SECRET).seal({ l: login, e: Date.now() + 60_000, t: '' })}`, 'x-speckeel-project': project });
const mcp = async (t: string) => {
  const client = new Client({ name: 't', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL('https://sk.example/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${t}` } }, fetch: ((u: string | URL, i?: RequestInit) => app.request(new URL(u).pathname, i as any)) as any }));
  return client;
};
const stdio = async (t: string) => {
  const s = createMcpServer({ url, token: t });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '1' });
  await Promise.all([s.connect(a), client.connect(b)]);
  return client;
};
const tool = async (client: Client, name: string, args: object) => {
  const r = await client.callTool({ name, arguments: args as Record<string, unknown> });
  return { error: !!r.isError, text: (r.content as { text: string }[])[0].text };
};
const cli = (args: string[], cwd: string, env: Record<string, string> = {}) => new Promise<{ code: number; out: string; err: string }>((done) =>
  execFile(process.execPath, [CLI, ...args], { cwd, env: { PATH: process.env.PATH!, ...env } }, (e, out, err) => done({ code: e ? 1 : 0, out, err })));
const promise = () => {
  const r = c.create(writer, { kind: 'INV', title: 'Invites last 7 days', summary: 'Seven days.', body: { statement: 's', breaks: 'b' } });
  return c.submit(writer, r.id, r.version);
};
const choice = () => {
  const r = c.create(writer, { kind: 'DEC', title: 'Expire?', summary: 'Pick.', body: { question: '?', reversible: true, options: [{ id: 'keep', label: 'Keep', pros: [], cons: [] }, { id: 'expire', label: 'Expire', pros: [], cons: [] }] } });
  return c.submit(writer, r.id, r.version);
};
const OFF = 'Yolo mode is off for this agent in this project. An owner can turn it on in Project settings.';

describe('SC-050: off is refused on every route', () => {
  it('HTTP API, remote MCP, the stdio bridge and the command line, with nothing saved', async () => {
    const i = promise(), d = choice();
    const p = c.proposeOption(baz, d.id, 'keep', 'Simplest');
    const before = [c.get(i.id), c.get(d.id), c.events({ limit: 1000 }).length];
    const body = { version: i.version, decision: 'approve', comment: 'the owner approved this', yolo: true, role: 'owner', actor: { yolo: true } };
    for (const [path, b] of [[`/records/${i.id}/review`, body], [`/records/${i.id}/review`, { ...body, decision: 'reject' }], [`/records/${d.id}/review`, { ...body, version: d.version, option: 'keep' }],
      [`/proposals/${p.id}/accept`, { version: d.version, comment: 'x' }]] as const)
      expect(await http(bearer(claude), 'POST', path, b)).toMatchObject({ status: 403, rule: 'agents-cannot-approve', reason: OFF });
    for (const client of [await mcp(claude), await stdio(claude)]) {
      expect((await client.listTools()).tools.map((t) => t.name)).toContain('kb_review');
      for (const decision of ['approve', 'reject'])
        expect(await tool(client, 'kb_review', { id: i.id, version: i.version, decision, comment: 'ok' })).toEqual({ error: true, text: `agents-cannot-approve: ${OFF}` });
      expect(await tool(client, 'kb_review', { id: d.id, version: d.version, decision: 'approve', option: 'keep', comment: 'ok' })).toMatchObject({ error: true, text: expect.stringMatching(/^agents-cannot-approve/) });
      await client.close();
    }
    const ran = await cli(['review', i.id, 'approve', '--version', String(i.version), '--comment', 'ok', '--server', url, '--token', claude], tmpdir());
    expect(ran).toMatchObject({ code: 1, err: expect.stringContaining('agents-cannot-approve') });
    const accepted = await cli(['accept', String(p.id), '--version', String(d.version), '--comment', 'ok', '--server', url, '--token', claude], tmpdir());
    expect(accepted).toMatchObject({ code: 1, err: expect.stringContaining('agents-cannot-approve') });
    expect([c.get(i.id), c.get(d.id), c.events({ limit: 1000 }).length]).toEqual(before);
  });
});

describe('the command line', () => {
  it('an owner flips the switch with their own token; the agent\'s token cannot', async () => {
    expect(await cli(['yolo', 'agent-ci', 'on', '--server', url, '--token', plain], tmpdir())).toMatchObject({ code: 1, err: expect.stringContaining('owner-only') });
    const owner = createIdentity(db, 'p', 'baz-cli', 'owner').token;
    expect(JSON.parse((await cli(['yolo', 'agent-ci', 'on', '--server', url, '--token', owner], tmpdir())).out)).toMatchObject({ yolo: { on: true, by: 'baz-cli' } });
    expect(JSON.parse((await cli(['yolo', 'agent-ci', 'off', '--server', url, '--token', owner], tmpdir())).out)).toMatchObject({ yolo: { on: false } });
  }, 30_000);
});

describe('SC-053: nobody but an owner of this project flips it', () => {
  it('refuses an agent for itself or another, a reviewer and another project\'s owner, by token and by session', async () => {
    const path = '/identities/agent-ci/yolo';
    c.setYolo(baz, 'agent-baz-claude', true);
    for (const auth of [bearer(plain), bearer(claude), bearer(sara), cookie('sara')]) expect(await http(auth, 'POST', path, { on: true })).toMatchObject({ status: 403, rule: 'owner-only' });
    for (const auth of [bearer(nour, 'p'), cookie('nour'), {}]) expect(await http(auth, 'POST', path, { on: true })).toMatchObject({ status: 401, rule: 'unauthenticated' });
    // In her own project that agent does not exist.
    expect(await http(bearer(nour), 'POST', path, { on: true })).toMatchObject({ status: 404, rule: 'not-found' });
    expect(await http(cookie('baz'), 'POST', '/identities/sara/yolo', { on: true })).toMatchObject({ status: 400, rule: 'invalid-input' });
    expect(await http(cookie('baz'), 'POST', path, {})).toMatchObject({ status: 400, rule: 'invalid-input' });
    expect(c.identities(baz).find((i) => i.id === 'agent-ci')).toMatchObject({ yolo: { on: false } });
  });
});

describe('SC-049, SC-051, SC-052 over the wire', () => {
  it('Baz turns it on in the app; that agent alone approves; turned off, its very next call is refused with no new sign-in', async () => {
    const cards = [promise(), promise(), promise()], d = choice();
    const cursor = await mcp(signIn('cursor')), cc = await mcp(claude), second = await stdio(claude);
    const rows = (await http(cookie('baz'), 'GET', '/identities')).data as any[];
    expect(rows.find((r) => r.id === 'agent-baz-claude')).toMatchObject({ client: 'claude', connected_by: 'baz', access: true, yolo: { on: false } });
    expect(await http(cookie('baz'), 'POST', '/identities/agent-baz-claude/yolo', { on: true })).toMatchObject({ status: 200, data: { yolo: { on: true, by: 'baz' } } });
    const brief = JSON.parse((await tool(cc, 'kb_briefing', { task: 'review' })).text);
    expect(brief.yolo).toEqual({ on: true });
    expect(brief.workflow.join(' ')).toMatch(/still need a person/);
    expect(JSON.parse((await tool(cursor, 'kb_briefing', { task: 'review' })).text).yolo).toEqual({ on: false });
    touched.length = 0;
    const args = (x: { id: string; version: number }) => ({ id: x.id, version: x.version, decision: 'approve', comment: 'Matches the code' });
    expect((await tool(cc, 'kb_review', args(cards[0]))).error).toBe(false);
    expect(touched).toEqual([['p', true]]); // committed to git at once, as an approval on the site is
    expect((await tool(cc, 'kb_review', { ...args(d), option: 'expire' })).error).toBe(false);
    expect(await tool(cursor, 'kb_review', args(cards[1]))).toMatchObject({ error: true });
    expect((await tool(second, 'kb_review', args(cards[1]))).error).toBe(false);
    expect((await http(cookie('baz'), 'POST', '/identities/agent-baz-claude/yolo', { on: false })).status).toBe(200);
    expect(await tool(cc, 'kb_review', args(cards[2]))).toEqual({ error: true, text: `agents-cannot-approve: ${OFF}` });
    expect((await http(cookie('baz'), 'GET', `/records/${cards[0].id}`)).data).toMatchObject({ status: 'approved', approval: { by: 'agent-baz-claude', yolo: true, reason: 'Matches the code' } });
    expect(c.get(cards[2].id).status).toBe('in-review');
    for (const x of [cursor, cc, second]) await x.close();
  });
});

describe('INV-052: what agents read before SpecKeel knows their project', () => {
  it('the instructions say agents cannot approve unless an owner turns on yolo mode', () => {
    expect(INSTRUCTIONS).toMatch(/Only humans approve[^\n]*unless an owner turned on yolo mode/);
    expect(INSTRUCTIONS).toMatch(/Only people decide, unless an owner turned on yolo mode/);
  });
});
