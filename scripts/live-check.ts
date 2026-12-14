// Checks a deployed SpecKeel from the outside: MCP sign-in discovery, the remote MCP itself, the site and the app.
// Usage: node scripts/live-check.ts [https://speckeel.trugraph.io]
// Optional: set SPECKEEL_AGENT_TOKEN to an agent token to also call kb_briefing over /mcp (the token is never printed).
const base = (process.argv[2] ?? 'https://speckeel.trugraph.io').replace(/\/$/, '');
let failed = 0;
const check = async (name: string, fn: () => Promise<string | void>) => {
  try { const note = await fn(); console.log(`ok    ${name}${note ? `: ${note}` : ''}`); } catch (e: any) { failed++; console.log(`FAIL  ${name}: ${e.message}`); }
};
const must = (cond: unknown, why: string) => { if (!cond) throw new Error(why); };
const json = async (path: string, init?: RequestInit) => {
  const r = await fetch(base + path, init);
  must(r.ok, `${path} answered ${r.status}`);
  return r.json() as Promise<any>;
};
const text = async (path: string) => {
  const r = await fetch(base + path);
  must(r.ok, `${path} answered ${r.status}`);
  return r.text();
};
const rpc = (body: object, token?: string) => fetch(`${base}/mcp`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token && { authorization: `Bearer ${token}` }) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
});

await check('/mcp without a token asks for sign-in', async () => {
  const r = await rpc({ method: 'tools/list' });
  must(r.status === 401, `status ${r.status}`);
  must(r.headers.get('www-authenticate')?.includes(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`), `WWW-Authenticate: ${r.headers.get('www-authenticate')}`);
});
await check('protected resource metadata', async () => {
  const m = await json('/.well-known/oauth-protected-resource/mcp');
  must(m.resource === `${base}/mcp` && m.authorization_servers?.[0] === base, JSON.stringify(m));
});
await check('authorization server metadata', async () => {
  const m = await json('/.well-known/oauth-authorization-server');
  must(m.issuer === base && m.registration_endpoint && m.code_challenge_methods_supported?.includes('S256'), JSON.stringify(m));
});
await check('client registration (needs SESSION_SECRET)', async () => {
  const m = await json('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'live-check', redirect_uris: ['http://127.0.0.1:9/callback'] }) });
  must(m.client_id, JSON.stringify(m));
});
await check('authorize sends you to the consent page', async () => {
  const { client_id } = await json('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'live-check', redirect_uris: ['http://127.0.0.1:9/callback'] }) });
  const q = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: 'http://127.0.0.1:9/callback', code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256', state: 'x', resource: `${base}/mcp` });
  const r = await fetch(`${base}/oauth/authorize?${q}`, { redirect: 'manual' });
  must(r.status === 302 && r.headers.get('location')?.includes('/app#/connect/'), `${r.status} ${r.headers.get('location')}`);
});
await check('landing page loads the animated hero', async () => {
  must((await text('/')).includes('/docs/assets/hero.js'), 'no hero.js on /');
  must((await text('/docs/assets/hero.js')).includes('export function mount'), 'hero.js not served');
});
await check('docs: phone page, no clone-and-node', async () => {
  await text('/docs/phone/');
  const q = await text('/docs/quick-start/');
  must(q.includes('claude mcp add --transport http') && !q.includes('node ~/'), 'quick start is the old one');
});
await check('app has the agent sign-in page', async () => {
  const html = await text('/app');
  const js = html.match(/src="([^"]+\.js)"/)?.[1];
  must(js && (await text(js.startsWith('/') ? js : `/app/${js}`)).includes('Connect any agent'), 'UI bundle is the old one');
});
if (process.env.SPECKEEL_AGENT_TOKEN) {
  await check('kb_briefing over /mcp with your agent token', async () => {
    const r = await rpc({ method: 'tools/call', params: { name: 'kb_briefing', arguments: { task: 'live check' } } }, process.env.SPECKEEL_AGENT_TOKEN);
    const body = await r.text();
    must(r.ok && body.includes('workflow'), `${r.status} ${body.slice(0, 200)}`);
  });
} else console.log('skip  kb_briefing over /mcp (set SPECKEEL_AGENT_TOKEN to run it)');
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exitCode = failed ? 1 : 0;
