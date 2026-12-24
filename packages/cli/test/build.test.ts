import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SKILLS, VERSION } from '@speckeel/core';

const run = promisify(execFile);
const BUILD = fileURLToPath(new URL('../build.ts', import.meta.url));

describe('published CLI bundle', () => {
  it('builds to one file with migrations, runs, and init --local points agents at the bundled stdio MCP', async () => {
    // Inside the package, so the bundle resolves its external dependencies from packages/cli/node_modules as it would from npm.
    const cache = fileURLToPath(new URL('../node_modules/.cache', import.meta.url));
    mkdirSync(cache, { recursive: true });
    const tmp = mkdtempSync(join(cache, 'sk-build-'));
    const out = join(tmp, 'dist');
    try {
      await run(process.execPath, [BUILD, '--no-ui', '--out', out]);
      const main = join(out, 'main.js');
      expect(readFileSync(main, 'utf8')).toMatch(/^#!\/usr\/bin\/env node/);
      expect(existsSync(join(out, 'drizzle', 'meta', '_journal.json'))).toBe(true);
      expect((await run(process.execPath, [main, '--version'])).stdout.trim()).toBe(VERSION);

      const repo = mkdtempSync(join(tmpdir(), 'sk-npx-'));
      const data = mkdtempSync(join(tmpdir(), 'sk-data-'));
      await run(process.execPath, [main, 'init', '--local'], { cwd: repo, env: { ...process.env, XDG_DATA_HOME: data } });
      const mcp = JSON.parse(readFileSync(join(repo, '.mcp.json'), 'utf8')).mcpServers.speckeel;
      expect([mcp.command, ...mcp.args].join(' ')).toMatch(new RegExp(`npx -y @speckeel/cli@${VERSION} mcp$`));
      expect(readFileSync(join(repo, '.claude', 'skills', 'sk-workflow', 'SKILL.md'), 'utf8')).toBe(SKILLS['sk-workflow']);
      // The bundle opened the local database through the copied migrations.
      const { database } = JSON.parse(readFileSync(join(repo, '.speckeel', 'config.json'), 'utf8'));
      expect(existsSync(join(data, 'speckeel', `${database}.db`))).toBe(true);
      expect(existsSync(join(repo, '.speckeel', 'speckeel.db'))).toBe(false);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }, 60_000);
});
