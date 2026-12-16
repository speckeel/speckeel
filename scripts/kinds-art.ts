// Writes brand/kinds/<id>.svg, one animated card per kind, from the kinds docs page. The README shows them.
// Run after changing a picture in packages/site/src/docs/kinds.html: node scripts/kinds-art.ts
// A test fails while the files are out of date.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kindCard, parseKinds } from '../packages/site/src/kinds.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'brand', 'kinds');
mkdirSync(out, { recursive: true });
const kinds = parseKinds(readFileSync(join(root, 'packages/site/src/docs/kinds.html'), 'utf8')).flatMap((g) => g.kinds);
for (const k of kinds) writeFileSync(join(out, `${k.id}.svg`), kindCard(k));
console.log(`Wrote ${kinds.length} cards to brand/kinds/`);
