import { describe, it, expect } from 'vitest';
import { createCore, openDb, OPS } from '@speckeel/core';
import { createApp } from '../src/index.ts';
import { createMcpServer } from '@speckeel/mcp';

describe('HTTP API', () => {
  const core = createCore(openDb());
  const app = createApp(core);
  const owner = core.createIdentity(null, 'owner', 'owner').token;
  const agent = core.createIdentity(null, 'agent', 'agent').token;
  const call = (token: string, method: string, path: string, body?: object) =>
    app.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });

  it('needs a token', async () => {
    expect((await app.request('/records')).status).toBe(401);
  });

  it('runs the create → submit → review flow with guard errors as rule + reason', async () => {
    const r = await (await call(agent, 'POST', '/records', { kind: 'TERM', title: 'Run', summary: 'One run.', body: { definition: 'd' } })).json();
    expect(r.id).toBe('TERM-001');
    const s = await (await call(agent, 'POST', `/records/${r.id}/submit`, { version: 1 })).json();
    const denied = await call(agent, 'POST', `/records/${r.id}/review`, { version: s.version, decision: 'approve' });
    expect(denied.status).toBe(403);
    expect((await denied.json()).error.rule).toBe('agents-cannot-approve');
    const stale = await call(owner, 'POST', `/records/${r.id}/review`, { version: 1, decision: 'approve' });
    expect(stale.status).toBe(409);
    expect((await (await call(owner, 'POST', `/records/${r.id}/review`, { version: s.version, decision: 'approve' })).json()).status).toBe('approved');
    const found = await (await call(agent, 'GET', '/records?kind=TERM&status=approved')).json();
    expect(found.map((x: { id: string }) => x.id)).toEqual(['TERM-001']);
    const brief = await (await call(agent, 'GET', '/briefing?task=run')).json();
    expect(brief.records[0].id).toBe('TERM-001');
  });

  it('rejects invalid input', async () => {
    expect((await call(agent, 'POST', '/records', { kind: 'NOPE', title: 'x', body: {} })).status).toBe(400);
  });
});

describe('MCP surface', () => {
  it('exposes exactly the agent ops from the shared list, with spec names and no review tool', () => {
    const server = createMcpServer({ url: 'http://unused', token: 'x' }) as any;
    const tools = Object.keys(server._registeredTools).sort();
    expect(tools).toEqual(OPS.flatMap((o) => o.mcp ?? []).sort());
    expect(tools).toEqual(['kb_briefing', 'kb_create', 'kb_get', 'kb_link', 'kb_log', 'kb_propose_change', 'kb_record_run', 'kb_search', 'kb_submit', 'kb_update']);
  });
});
