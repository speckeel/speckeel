#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, callOp, createCore, exportAll, localConn, openDb, rebuild, stableJson } from '@speckeel/core';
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

function init() {
  const dir = '.speckeel';
  const name = flag('name') ?? basename(process.cwd());
  const server = flag('server') ?? `http://localhost:${DEFAULT_PORT}`;
  if (existsSync(join(dir, 'config.json'))) throw new Error('.speckeel/config.json exists; already initialised');
  mkdirSync(join(dir, 'export'), { recursive: true });
  writeFileSync(join(dir, 'config.json'), stableJson({ project: name, server, export: { dir: '.speckeel/export', branch: 'speckeel/records' } }));
  writeFileSync(join(dir, 'export', '.gitkeep'), '');
  writeFileSync(join(dir, '.gitignore'), 'speckeel.db*\n.secrets.json\n');

  // Local mode: create the database with an owner and one agent identity. Tokens stay in the untracked secrets file.
  const core = createCore(openDb(join(dir, 'speckeel.db')));
  const owner = core.createIdentity(null, 'owner', 'owner');
  const agent = core.createIdentity(null, 'agent', 'agent');
  writeFileSync(join(dir, '.secrets.json'), stableJson({ owner: owner.token, agent: agent.token }));

  for (const [skill, text] of Object.entries(SKILLS)) {
    mkdirSync(join('.claude', 'skills', skill), { recursive: true });
    writeFileSync(join('.claude', 'skills', skill, 'SKILL.md'), text);
  }

  // ponytail: points at this checkout's MCP entry until @speckeel/mcp is published; then `npx -y @speckeel/mcp`.
  const mcp = existsSync('.mcp.json') ? JSON.parse(readFileSync('.mcp.json', 'utf8')) : {};
  (mcp.mcpServers ??= {}).speckeel = {
    command: 'node',
    args: [fileURLToPath(new URL('../../mcp/src/main.ts', import.meta.url)).replaceAll('\\', '/')],
    env: { SPECKEEL_TOKEN: '${SPECKEEL_AGENT_TOKEN:-}' },
  };
  writeFileSync('.mcp.json', JSON.stringify(mcp, null, 2) + '\n');
  console.log(`Initialised SpecKeel project "${name}". Start the server with: speckeel serve`);
}

const local: Record<string, () => unknown> = {
  init,
  serve: () => startServerLazy(),
  export: () => exportAll(openDb(db()), flag('out') ?? join('.speckeel', 'export')),
  rebuild: () => { const from = flag('from') ?? join('.speckeel', 'export'); rebuild(from, db()); console.log(`Rebuilt ${db()} from ${from}`); },
  mcp: () => import('@speckeel/mcp/main'),
};

async function startServerLazy() {
  const { startServer } = await import('@speckeel/server');
  startServer(db(), Number(flag('port') ?? DEFAULT_PORT));
}

async function main() {
  const [cmd] = positionals;
  if (cmd && local[cmd]) return local[cmd]();
  const op = OPS.find((o) => (positionals.join(' ') + ' ').startsWith(o.cli + ' '));
  if (!op) {
    console.log(['Usage: speckeel <command>  (alias: sk)', '  init [--name N] [--server URL]', '  serve [--db PATH] [--port N]',
      '  export [--db PATH] [--out DIR]', '  rebuild [--from DIR] [--db PATH]', '  mcp',
      ...OPS.map((o) => `  ${[o.cli, ...(o.args ?? []).map((a) => a.toUpperCase())].join(' ')} [--field value]   ${o.description}`)].join('\n'));
    process.exitCode = cmd ? 1 : 0;
    return;
  }
  const pos = positionals.slice(op.cli.split(' ').length);
  const input: Record<string, unknown> = Object.fromEntries((op.args ?? []).map((a, i) => [a, pos[i]]).filter(([, v]) => v !== undefined));
  for (const [k, v] of Object.entries(values)) input[k] = parse(v);
  print(await callOp(op, op.input.parse(input), localConn('owner')));
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
