import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const readJson = (p: string) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {});

/** Server URL and token: env vars win, then .speckeel/config.json and the untracked .speckeel/.secrets.json. */
export function localConn(who: 'owner' | 'agent', cwd = process.cwd()) {
  const config = readJson(join(cwd, '.speckeel', 'config.json'));
  const secrets = readJson(join(cwd, '.speckeel', '.secrets.json'));
  const url = process.env.SPECKEEL_URL || config.server;
  const token = process.env.SPECKEEL_TOKEN || secrets[who];
  if (!url || !token) throw new Error('No SpecKeel server/token: run `speckeel init` or set SPECKEEL_URL and SPECKEEL_TOKEN');
  return { url: url as string, token: token as string };
}
