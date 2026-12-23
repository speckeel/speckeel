import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const readJson = (p: string) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {});
const secretsIn = (cwd: string): Record<string, string | undefined> => readJson(join(cwd, '.speckeel', '.secrets.json'));

/** GAP-006: setups made before 0.1.8 saved the owner's token here, where an agent with a terminal can read it. */
export const ownerTokenSaved = (cwd = process.cwd()) => !!secretsIn(cwd).owner;

/**
 * Server URL and token: what the caller passed wins, then env vars, then .speckeel/config.json and the agent's token in the
 * untracked .speckeel/.secrets.json. Without a token of their own, everything run in the project folder acts as the agent.
 */
export function localConn(given: { url?: string; token?: string } = {}, cwd = process.cwd()) {
  const url = given.url || process.env.SPECKEEL_URL || readJson(join(cwd, '.speckeel', 'config.json')).server;
  const token = given.token || process.env.SPECKEEL_TOKEN || secretsIn(cwd).agent;
  if (!url) throw new Error('No SpecKeel server: run `speckeel init` or set SPECKEEL_URL and SPECKEEL_TOKEN');
  if (!token) throw new Error('No agent token in .speckeel/.secrets.json: run `speckeel init`, pass --token, or set SPECKEEL_TOKEN');
  return { url: url as string, token: token as string };
}
