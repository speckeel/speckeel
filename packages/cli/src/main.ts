#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, callOp, createIdentity, createProject, exportAll, localConn, openDb, rebuild, stableJson, type DB } from '@speckeel/core';
import { SKILLS } from './skills.ts';

const DEFAULT_PORT = 4545;
const positionals: string[] = [];
const values: Record<string, unknown> = {};
for (let i = 0, a = process.argv.slice(2); i < a.length; i++) {
  const m = a[i].match(/^--([^=]+)(?:=(.*))?$/);
  if (!m) positionals.push(a[i]);
  else values[m[1]] = m[2] ?? (a[i + 1] !== undefined && !a[i + 1].startsWith('--') ? a[++i] : true);
}
const flag = (k: string) => values[k] as string | undefined;
const db = () => flag('db') ?? join('.speckeel', 'speckeel.db');
const parse = (v: unknown) => { try { return JSON.parse(String(v)); } catch { return v; } };
const print = (v: unknown) => console.log(JSON.stringify(v, null, 2));

/**
 * Local mode (no --token): creates a database with the project, an owner and an agent. Hosted mode (--server URL --token T):
 * asks the server who the token is, takes its project, and creates no database. Tokens stay in the untracked secrets file.
 */
async function init() {
  const dir = '.speckeel';
  const token = flag('token');
  const server = (flag('server') ?? `http://localhost:${DEFAULT_PORT}`).replace(/\/$/, '');
  if (existsSync(join(dir, 'config.json'))) throw new Error('.speckeel/config.json exists; already initialised');
  const me = token ? await callOp(OPS.find((o) => o.name === 'me')!, {}, { url: server, token }) as { role: string; project: { id: string } } : null;
  const name = me?.project.id ?? flag('name') ?? basename(process.cwd());
  mkdirSync(join(dir, 'export'), { recursive: true });
  writeFileSync(join(dir, 'config.json'), stableJson({ project: name, server, export: { dir: '.speckeel/export', branch: 'speckeel/records' } }));
  writeFileSync(join(dir, 'export', '.gitkeep'), '');
  writeFileSync(join(dir, '.gitignore'), 'speckeel.db*\n.secrets.json\n');
  writeFileSync(join(dir, '.secrets.json'), stableJson(me ? { [me.role === 'agent' ? 'agent' : 'owner']: token } : addProject(openDb(join(dir, 'speckeel.db')), name)));

  for (const [skill, text] of Object.entries(SKILLS)) {
    mkdirSync(join('.claude', 'skills', skill), { recursive: true });
    writeFileSync(join('.claude', 'skills', skill, 'SKILL.md'), text);
  }

  // ponytail: points at this checkout's MCP entry until @speckeel/mcp is published; then `npx -y @speckeel/mcp`.
  const mcp = existsSync('.mcp.json') ? JSON.parse(readFileSync('.mcp.json', 'utf8')) : {};
  (mcp.mcpServers ??= {}).speckeel = {
    command: 'node',
    args: [fileURLToPath(new URL('../../mcp/src/main.ts', import.meta.url)).replaceAll('\\', '/')],
    // Empty token falls back to .speckeel/.secrets.json.
    env: { ...(me ? { SPECKEEL_URL: server } : {}), SPECKEEL_TOKEN: '${SPECKEEL_AGENT_TOKEN:-}' },
  };
  writeFileSync('.mcp.json', JSON.stringify(mcp, null, 2) + '\n');
  console.log(me
    ? `Initialised SpecKeel project "${name}" on ${server} as ${me.role}.${me.role === 'agent' ? '' : ' MCP needs an agent token: set SPECKEEL_AGENT_TOKEN.'}`
    : `Initialised SpecKeel project "${name}". Start the server with: speckeel serve`);
}

function addProject(d: DB, id: string) {
  createProject(d, id);
  return { owner: createIdentity(d, id, 'owner', 'owner').token, agent: createIdentity(d, id, 'agent', 'agent').token };
}
const configProject = () => flag('project') ?? JSON.parse(readFileSync(join('.speckeel', 'config.json'), 'utf8')).project;

const local: Record<string, () => unknown> = {
  init,
  serve: () => startServerLazy(),
  export: () => exportAll(openDb(db()), configProject(), flag('out') ?? join('.speckeel', 'export')),
  rebuild: () => {
    const from = flag('from') ?? join('.speckeel', 'export');
    console.log(`Rebuilt project ${rebuild(openDb(db()), from, flag('project'))} in ${db()} from ${from}`);
  },
  // With --db: add a project straight to a server database. Without: the project_add / configure ops against the server.
  project: () => flag('db') && positionals[1] === 'add' && positionals[2] ? print(addProject(openDb(db()), positionals[2])) : runOp(),
  mcp: () => import('@speckeel/mcp/main'),
};

// Hosted bootstrap: SPECKEEL_PROJECT plus owner/agent tokens from env (set as secrets in the host). Re-applied on every
// start, so changing a token env and restarting rotates it.
function bootstrapFromEnv() {
  const { SPECKEEL_PROJECT: p, SPECKEEL_OWNER_TOKEN: owner, SPECKEEL_AGENT_TOKEN: agent } = process.env;
  if (!p) return;
  if (!owner) throw new Error('SPECKEEL_PROJECT is set but SPECKEEL_OWNER_TOKEN is not');
  const d = openDb(db());
  createProject(d, p);
  createIdentity(d, p, 'owner', 'owner', owner, process.env.SPECKEEL_OWNER_GITHUB);
  if (agent) createIdentity(d, p, 'agent', 'agent', agent);
}

async function startServerLazy() {
  bootstrapFromEnv();
  const { startServer } = await import('@speckeel/server');
  startServer(db(), Number(flag('port') ?? DEFAULT_PORT));
}

async function main() {
  const [cmd] = positionals;
  if (cmd && local[cmd]) return local[cmd]();
  return runOp();
}

async function runOp() {
  const [cmd] = positionals;
  const op = OPS.find((o) => (positionals.join(' ') + ' ').startsWith(o.cli + ' '));
  if (!op) {
    console.log(['Usage: speckeel <command>  (alias: sk)', '  init [--name N] [--server URL] [--token T]   (--token: use a hosted server, no local db)', '  serve [--db PATH] [--port N]',
      '  export [--db PATH] [--out DIR] [--project ID]', '  rebuild [--from DIR] [--db PATH] [--project ID]', '  project add ID --db PATH   (local db; without --db it calls the server)', '  mcp',
      ...OPS.map((o) => `  ${[o.cli, ...(o.args ?? []).map((a) => a.toUpperCase())].join(' ')} [--field value]   ${o.description}`)].join('\n'));
    process.exitCode = cmd ? 1 : 0;
    return;
  }
  const pos = positionals.slice(op.cli.split(' ').length);
  const input: Record<string, unknown> = Object.fromEntries((op.args ?? []).map((a, i) => [a, pos[i]]).filter(([, v]) => v !== undefined));
  const { server, token, ...rest } = values;
  for (const [k, v] of Object.entries(rest)) input[k] = parse(v);
  const conn = server && token ? { url: String(server), token: String(token) } : localConn('owner');
  print(await callOp(op, op.input.parse(input), conn));
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
