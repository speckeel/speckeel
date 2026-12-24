#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS, callOp, createIdentity, createProject, databasePath, exportAll, hasProject, localConn, localDatabase, newDatabaseName, openDb, ownerTokenSaved, rebuild, SKILLS, stableJson, VERSION, type DB } from '@speckeel/core';

const DEFAULT_PORT = 4545;
const HOSTED = 'https://speckeel.trugraph.io';
/** Running from the published bundle (npx speckeel) rather than this repo's source. */
const BUNDLED = import.meta.url.endsWith('/dist/main.js');
const positionals: string[] = [];
const values: Record<string, unknown> = {};
for (let i = 0, a = process.argv.slice(2); i < a.length; i++) {
  const m = a[i].match(/^--([^=]+)(?:=(.*))?$/);
  if (!m) positionals.push(a[i]);
  else values[m[1]] = m[2] ?? (a[i + 1] !== undefined && !a[i + 1].startsWith('--') ? a[++i] : true);
}
const flag = (k: string) => values[k] as string | undefined;
/** The database a command works on: --db, or the one of the local setup in this folder. */
const db = (create = false) => flag('db') ?? localDatabase({ create });
const parse = (v: unknown) => { try { return JSON.parse(String(v)); } catch { return v; } };
const print = (v: unknown) => console.log(JSON.stringify(v, null, 2));

const openBrowser = (url: string) => {
  if (flag('no-open')) return;
  const [cmd, ...args] = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
};

/** owner/name of this checkout's GitHub remote (origin). */
function githubRepo() {
  const url = (() => { try { return execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
  const m = url.match(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (!m) throw new Error('No GitHub remote "origin" here; pass --repo owner/name');
  return `${m[1]}/${m[2]}`;
}

/**
 * Browser sign-in: the server opens a link request for this repo, the user approves it on the web (signing in with GitHub,
 * installing the app if needed), and the server hands this process a fresh agent token for the repo's project.
 */
async function linkViaBrowser(server: string) {
  const repo = flag('repo') ?? githubRepo();
  const res = await fetch(`${server}/cli/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo, label: hostname() }) });
  if (!res.ok) throw new Error(`${server} refused: ${(await res.json().catch(() => ({}))).error?.reason ?? res.status}`);
  const link = await res.json() as { id: string; secret: string; code: string; url: string; installUrl: string };
  console.log(`Connect ${repo} to SpecKeel in your browser: ${link.url}\nConfirm the code there matches: ${link.code}`);
  for (let opened = false; ; await sleep(Number(flag('poll-ms') ?? 2000))) {
    const r = await fetch(`${server}/cli/links/${link.id}/poll`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: link.secret }),
    });
    const s = await r.json() as { status?: string; project?: string; token?: string; error?: { reason: string } };
    if (!r.ok) throw new Error(s.error?.reason ?? `link failed (${r.status})`);
    if (s.status === 'done') return { token: s.token!, me: { role: 'agent', project: { id: s.project! } } };
    if (opened) continue;
    opened = true;
    if (s.status === 'needs-install') console.log(`The SpecKeel app is not installed on ${repo}. Install it: ${link.installUrl}`);
    openBrowser(s.status === 'needs-install' ? link.installUrl : link.url);
  }
}

/**
 * Hosted (default): signs in through the browser and writes config for the server; no database here. --token T skips the
 * browser (CI). --local creates a local database with the project, an owner and an agent, in the user's data folder: agents work
 * in the project folder, so it is not kept there (GAP-007). Only an agent's token is saved, in the untracked secrets file: a
 * person's token is never written into the project folder, where agents can read it (GAP-006).
 */
async function init() {
  const dir = '.speckeel';
  const local = !!flag('local');
  const server = (flag('server') ?? (local ? `http://localhost:${DEFAULT_PORT}` : HOSTED)).replace(/\/$/, '');
  if (existsSync(join(dir, 'config.json'))) throw new Error('.speckeel/config.json exists; already initialised');
  // A database with no config beside it belongs to an earlier setup: starting over would leave its records behind.
  if (local && !flag('token') && existsSync(join(dir, 'speckeel.db'))) throw new Error('.speckeel/speckeel.db is here from an earlier setup, but .speckeel/config.json is gone. Put config.json back to keep using that database, or move the file somewhere else to start a new one.');
  let token = flag('token');
  let me = token ? await callOp(OPS.find((o) => o.name === 'me')!, {}, { url: server, token }) as { role: string; project: { id: string } } : null;
  if (!me && !local) ({ token, me } = await linkViaBrowser(server));
  const name = me?.project.id ?? flag('name') ?? basename(process.cwd());
  // The database first: if it cannot be made, this folder is left as it was.
  const database = me ? undefined : newDatabaseName(name);
  const made = database ? addProject(openDb(databasePath(database)), name) : null;
  mkdirSync(join(dir, 'export'), { recursive: true });
  writeFileSync(join(dir, 'config.json'), stableJson({ project: name, server, ...(database && { database }), export: { dir: '.speckeel/export', branch: 'speckeel/records' } }));
  writeFileSync(join(dir, 'export', '.gitkeep'), '');
  writeFileSync(join(dir, '.gitignore'), 'speckeel.db*\n.secrets.json\n');
  const agent = made ? made.agent : me!.role === 'agent' ? token : undefined;
  writeFileSync(join(dir, '.secrets.json'), stableJson(agent ? { agent } : {}));

  for (const [skill, text] of Object.entries(SKILLS)) {
    mkdirSync(join('.claude', 'skills', skill), { recursive: true });
    writeFileSync(join('.claude', 'skills', skill, 'SKILL.md'), text);
  }

  // Hosted: the server's remote MCP; the agent signs in through the browser on first use, so no token lives in the repo.
  // --local: a stdio MCP against the local server, reading the agent token from .speckeel/.secrets.json.
  const stdio = BUNDLED ? ['npx', '-y', `@speckeel/cli@${VERSION}`, 'mcp'] : ['node', fileURLToPath(new URL('../../mcp/src/main.ts', import.meta.url)).replaceAll('\\', '/')];
  if (process.platform === 'win32' && stdio[0] === 'npx') stdio.unshift('cmd', '/c');
  const mcp = existsSync('.mcp.json') ? JSON.parse(readFileSync('.mcp.json', 'utf8')) : {};
  (mcp.mcpServers ??= {}).speckeel = local
    ? { command: stdio[0], args: stdio.slice(1), env: { ...(me ? { SPECKEEL_URL: server } : {}), SPECKEEL_TOKEN: '${SPECKEEL_AGENT_TOKEN:-}' } }
    : { type: 'http', url: `${server}/mcp/${encodeURIComponent(name)}` };
  writeFileSync('.mcp.json', JSON.stringify(mcp, null, 2) + '\n');
  console.log(local
    ? `Initialised SpecKeel project "${name}"${me ? ` on ${server}.` : '. Start the server with: speckeel serve'}`
    : `Initialised SpecKeel project "${name}" on ${server}. Your agent signs in to ${server}/mcp the first time it uses SpecKeel.`);
  if (made) console.log(`Its database is ${databasePath(database!)}, outside this folder. Back that file up to keep your records.`);
  if (made) console.log(`\nYour owner token, shown only this once:\n\n  ${made.owner}\n\nIt approves cards as you, so keep it outside this folder (a password manager is best). Paste it to sign in to the app at ${server}/app.\nCommands you run here act as the agent. To run one as yourself, add --token with your token.`);
  if (me && me.role !== 'agent') console.log(`\nThe token you passed is a person's (${me.role}), so it was not saved in this folder. Commands here need --token, or SPECKEEL_TOKEN in your own terminal.`);
}

/** A new project only. An id that exists is refused: giving its owner a new token here would hand the project to whoever ran this (GAP-007). */
function addProject(d: DB, id: string) {
  if (hasProject(d, id)) throw new Error(`Project ${id} already exists in this database, so nothing was changed. Lost the owner's token? See ${HOSTED}/docs/self-hosting/#lost-token`);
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
    const path = db(true);
    console.log(`Rebuilt project ${rebuild(openDb(path), from, flag('project'))} in ${path} from ${from}`);
  },
  // With --db: add a project straight to a server database. Without: the project_add / configure ops against the server.
  project: () => flag('db') && positionals[1] === 'add' && positionals[2] ? print(addProject(openDb(db()), positionals[2])) : runOp(),
  mcp: () => import('@speckeel/mcp').then((m) => m.runStdio()),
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
  warnOwnerToken();
  const { startServer } = await import('@speckeel/server');
  startServer(db(), Number(flag('port') ?? DEFAULT_PORT));
}

async function main() {
  const [cmd] = positionals;
  // On its own --version prints the CLI's version; after a command it is the card version the command needs (sk review ID approve --version 3).
  if ((values.version && !cmd) || cmd === 'version') return console.log(VERSION);
  if (cmd && local[cmd]) return local[cmd]();
  return runOp();
}

async function runOp() {
  const [cmd] = positionals;
  // The longest name wins: 'invite list' is its own command, not 'invite' with the role "list".
  const op = OPS.filter((o) => (positionals.join(' ') + ' ').startsWith(o.cli + ' ')).sort((a, b) => b.cli.length - a.cli.length)[0];
  if (!op) {
    console.log(['Usage: speckeel <command>  (alias: sk)', '  init [--server URL] [--repo owner/name] [--token T] [--local [--name N]]   (hosted by default, browser sign-in)', '  --version', '  serve [--db PATH] [--port N]',
      '  export [--db PATH] [--out DIR] [--project ID]', '  rebuild [--from DIR] [--db PATH] [--project ID]', '  project add ID --db PATH   (local db; without --db it calls the server)', '  mcp',
      ...OPS.map((o) => `  ${[o.cli, ...(o.args ?? []).map((a) => a.toUpperCase())].join(' ')} [--field value]   ${o.description}`)].join('\n'));
    process.exitCode = cmd ? 1 : 0;
    return;
  }
  const pos = positionals.slice(op.cli.split(' ').length);
  const input: Record<string, unknown> = Object.fromEntries((op.args ?? []).map((a, i) => [a, pos[i]]).filter(([, v]) => v !== undefined));
  const { server, token, ...rest } = values;
  warnOwnerToken();
  for (const [k, v] of Object.entries(rest)) input[k] = parse(v);
  const own = !!token || !!process.env.SPECKEEL_TOKEN;
  if (server && !own) throw new Error('Pass --token with --server: the token saved in this folder belongs to its own server');
  const conn = localConn({ ...(server ? { url: String(server) } : {}), ...(token ? { token: String(token) } : {}) });
  print(await callOp(op, op.input.parse(input), conn).catch((e) => {
    if (!own && PERSON_RULES.includes(e.rule)) e.message += '\nThis ran as the agent this folder is set up for. A person acts as themselves by adding --token with their own token.';
    throw e;
  }));
}
const PERSON_RULES = ['owner-only', 'humans-only', 'reviewers-only', 'agents-cannot-approve', 'agents-cannot-decide', 'rules-owner-only'];

/** Setups made before GAP-006 was fixed: say so on every command until the person moves their token out. */
function warnOwnerToken() {
  if (ownerTokenSaved()) console.error('Warning: .speckeel/.secrets.json still holds the owner\'s token from an earlier version, so any agent with a terminal here can approve as you.\nCopy it somewhere outside this folder, then delete the "owner" line from that file. Commands here no longer use it.');
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
