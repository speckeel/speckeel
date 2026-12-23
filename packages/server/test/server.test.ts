import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIdentity, createProject, openDb, OPS } from '@speckeel/core';
import { createApp } from '../src/index.ts';
import { createMcpServer } from '@speckeel/mcp';

describe('HTTP API', () => {
  const db = openDb();
  const app = createApp(db);
  createProject(db, 'p');
  createProject(db, 'q');
  const owner = createIdentity(db, 'p', 'owner', 'owner').token;
  createIdentity(db, 'p', 'rev', 'reviewer');
  const agent = createIdentity(db, 'p', 'agent', 'agent').token;
  const otherAgent = createIdentity(db, 'q', 'agent', 'agent').token;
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

  it('serves many projects from one process, scoped by token', async () => {
    await call(otherAgent, 'POST', '/records', { kind: 'TERM', title: 'Q only', body: { definition: 'd' } });
    const p = await (await call(agent, 'GET', '/records?q=Q%20only')).json();
    const q = await (await call(otherAgent, 'GET', '/records')).json();
    expect(p).toEqual([]);
    expect(q.map((x: { title: string }) => x.title)).toEqual(['Q only']);
  });

  it('serves me, comments and the event log the UI reads', async () => {
    const reader = createIdentity(db, 'p', 'ann', 'reader').token;
    expect(await (await call(reader, 'GET', '/me')).json()).toEqual({ id: 'ann', role: 'reader', project: { id: 'p', name: 'p', repo: null, branch: 'speckeel/records', connected: true } });
    expect((await call(reader, 'POST', '/records/TERM-001/comments', { text: 'Looks right' })).status).toBe(200);
    const [last] = await (await call(reader, 'GET', '/events?record=TERM-001')).json();
    expect(last).toMatchObject({ type: 'comment', actor: 'ann', reason: 'Looks right' });
  });

  it('serves the UI index and assets without a token, and nothing outside the build', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>SpecKeel</title>');
    writeFileSync(join(dir, 'assets', 'a.js'), 'x');
    const ui = createApp(db, dir, { SPECKEEL_PUBLIC_URL: 'https://sk.example' });
    const appRes = await ui.request('/app');
    expect(appRes.headers.get('content-type')).toContain('text/html');
    expect(appRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(appRes.headers.get('x-frame-options')).toBe('DENY');
    expect(appRes.headers.get('referrer-policy')).toBe('same-origin');
    expect(appRes.headers.get('content-security-policy')).toContain("script-src 'self' https://analytics.trugraph.io");
    expect(appRes.headers.get('strict-transport-security')).toContain('max-age=');
    expect((await ui.request('/assets/a.js')).headers.get('content-type')).toBe('text/javascript');
    expect((await ui.request('/assets/..%2f..%2fpackage.json')).status).not.toBe(200);
    expect((await ui.request('/records')).status).toBe(401);
  });

  it('serves the landing at /, the app at /app and docs under /docs/', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-')), site = mkdtempSync(join(tmpdir(), 'site-'));
    writeFileSync(join(dir, 'index.html'), 'app');
    mkdirSync(join(site, 'docs', 'cli'), { recursive: true });
    writeFileSync(join(site, 'index.html'), 'landing');
    writeFileSync(join(site, 'docs', 'cli', 'index.html'), 'cli docs');
    const web = createApp(db, dir, {}, undefined, site);
    expect(await (await web.request('/')).text()).toBe('landing');
    expect(await (await web.request('/app')).text()).toBe('app');
    expect(await (await web.request('/docs/cli/')).text()).toBe('cli docs');
    expect((await web.request('/docs')).headers.get('location')).toBe('/docs/');
    expect((await web.request('/docs/..%2f..%2fpackage.json')).status).toBe(404);
    // No site build: / falls back to the app.
    expect(await (await createApp(db, dir, {}, undefined, join(site, 'missing')).request('/')).text()).toBe('app');
  });

  it('serves a video in byte ranges, so Safari can play it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-')), site = mkdtempSync(join(tmpdir(), 'site-'));
    mkdirSync(join(site, 'docs', 'assets'), { recursive: true });
    writeFileSync(join(site, 'docs', 'assets', 'demo.mp4'), '0123456789');
    const web = createApp(db, dir, {}, undefined, site);
    const whole = await web.request('/docs/assets/demo.mp4');
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(await whole.text()).toBe('0123456789');
    const part = await web.request('/docs/assets/demo.mp4', { headers: { range: 'bytes=2-5' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await part.text()).toBe('2345');
    const open = await web.request('/docs/assets/demo.mp4', { headers: { range: 'bytes=7-' } });
    expect(await open.text()).toBe('789');
    const tail = await web.request('/docs/assets/demo.mp4', { headers: { range: 'bytes=-3' } });
    expect(await tail.text()).toBe('789');
    expect((await web.request('/docs/assets/demo.mp4', { headers: { range: 'bytes=20-' } })).status).toBe(416);
  });

  it('adds the tracker on the hosted site, and heatmaps only on public pages', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-')), site = mkdtempSync(join(tmpdir(), 'site-'));
    writeFileSync(join(dir, 'index.html'), '<head></head>app');
    mkdirSync(join(site, 'docs', 'cli'), { recursive: true });
    writeFileSync(join(site, 'index.html'), '<head></head>landing');
    writeFileSync(join(site, 'docs', 'cli', 'index.html'), '<head></head>docs');
    // Hosted detection uses SPECKEEL_PUBLIC_URL, not a caller-controlled Host header.
    const web = createApp(db, dir, { SPECKEEL_PUBLIC_URL: 'https://speckeel.trugraph.io' }, undefined, site);
    const other = createApp(db, dir, { SPECKEEL_PUBLIC_URL: 'https://specs.example.com' }, undefined, site);
    const tracker = '<script defer src="https://analytics.trugraph.io/script.js" data-website-id="9513b9fe-f3d5-41ab-8f6b-0810bf50d310" integrity="sha384-';
    const recorder = '<script defer src="https://analytics.trugraph.io/recorder.js" data-website-id="9513b9fe-f3d5-41ab-8f6b-0810bf50d310" integrity="sha384-';
    const landing = await (await web.request('/')).text();
    expect(landing).toContain(tracker);
    expect(landing).toContain(recorder);
    expect(landing).toContain('crossorigin="anonymous"');
    expect(landing.indexOf(tracker)).toBeLessThan(landing.indexOf('</head>'));
    expect(await (await web.request('/docs/cli/')).text()).toContain(recorder);
    const appHtml = await (await web.request('/app')).text();
    expect(appHtml).toContain(tracker);
    expect(appHtml).not.toContain('recorder.js');
    // Spoofed Host must not turn on analytics for a non-hosted server.
    expect(await (await other.request('/', { headers: { 'x-forwarded-host': 'speckeel.trugraph.io' } })).text()).toBe('<head></head>landing');
    expect(await (await other.request('/app')).text()).toBe('<head></head>app');
  });

  it('rejects invalid input', async () => {
    expect((await call(agent, 'POST', '/records', { kind: 'NOPE', title: 'x', body: {} })).status).toBe(400);
  });
});

describe('MCP surface', () => {
  it('exposes exactly the agent ops from the shared list, with spec names; kb_review is there and the yolo switch is not', () => {
    const server = createMcpServer({ url: 'http://unused', token: 'x' }) as any;
    const tools = Object.keys(server._registeredTools).sort();
    expect(tools).toEqual(OPS.flatMap((o) => o.mcp ?? []).sort());
    expect(tools).toEqual(['kb_briefing', 'kb_create', 'kb_discussion', 'kb_get', 'kb_graph', 'kb_link', 'kb_log', 'kb_mark_build', 'kb_projects', 'kb_propose_change', 'kb_propose_option', 'kb_record_run', 'kb_reply', 'kb_review', 'kb_revise_proposal', 'kb_search', 'kb_submit', 'kb_unlink', 'kb_update', 'kb_withdraw', 'kb_withdraw_proposal']);
    expect(tools.filter((t) => t.includes('yolo'))).toEqual([]); // INV-043
  });
});
