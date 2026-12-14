// Bundles the CLI (with core, mcp and server) into dist/main.js for npm, plus the migrations and the web UI it serves.
// Third-party packages stay external and must be listed in this package's dependencies. Tests pass --no-ui and --out DIR.
import { build } from 'esbuild';
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '@speckeel/core';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const pkg = JSON.parse(readFileSync(here('package.json'), 'utf8'));
if (pkg.version !== VERSION) throw new Error(`@speckeel/cli is ${pkg.version} but core VERSION is ${VERSION}; bump both`);
const deps = Object.keys(pkg.dependencies);
const missing = new Set<string>();
const at = process.argv.indexOf('--out');
const out = at > 0 ? process.argv[at + 1] : here('dist');

rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: [here('src/main.ts')],
  outfile: `${out}/main.js`,
  bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning',
  plugins: [{
    name: 'external-deps',
    setup: (b) => b.onResolve({ filter: /^[^./]/ }, ({ path, kind }) => {
      // On Windows the entry point is an absolute path like D:\..., which this filter would otherwise mark external.
      if (kind === 'entry-point' || isAbsolute(path) || path.startsWith('@speckeel/') || path.startsWith('node:')) return undefined;
      const name = path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/');
      if (!deps.includes(name)) missing.add(name);
      return { external: true };
    }),
  }],
});
if (missing.size) throw new Error(`Add to @speckeel/cli dependencies: ${[...missing].join(', ')}`);
cpSync(here('../core/drizzle'), `${out}/drizzle`, { recursive: true });
if (!process.argv.includes('--no-ui')) {
  if (!existsSync(here('../ui/dist/index.html'))) throw new Error('Build the UI first: pnpm --filter @speckeel/ui build');
  cpSync(here('../ui/dist'), `${out}/ui`, { recursive: true });
}
console.log(`Built @speckeel/cli ${VERSION} into ${out}`);
