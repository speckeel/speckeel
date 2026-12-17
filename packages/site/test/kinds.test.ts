import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KIND_NAMES } from '../../core/src/kinds.ts';
import { kindCard, kindsSection, parseKinds } from '../src/kinds.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const groups = parseKinds(readFileSync(join(root, 'packages/site/src/docs/kinds.html'), 'utf8'));
const kinds = groups.flatMap((g) => g.kinds);

describe('kinds of record', () => {
  it('reads all fifteen kinds, each with a picture, from the docs page', () => {
    expect(kinds.map((k) => k.code)).toEqual(['TERM', 'INV', 'SM', 'SC', 'FLOW', 'REQ', 'ENTITY', 'DEC', 'CR', 'GAP', 'CONFLICT', 'MOD', 'SKILL', 'RULE', 'WORK']);
    for (const k of kinds) expect(k.art).toMatch(/class="beat"/);
  });

  it('lists every kind the server knows', () => {
    expect([...kinds.map((k) => k.code)].sort()).toEqual([...KIND_NAMES].sort());
  });

  it('puts every kind on the landing page, linking to its docs entry', () => {
    const html = kindsSection(groups);
    expect(html).toContain('<h2>15 kinds of record</h2>');
    for (const k of kinds) expect(html).toContain(`href="/docs/kinds/#${k.id}"`);
    expect(html).not.toContain('role="img"');
  });

  it('keeps the README cards in brand/kinds up to date (run node scripts/kinds-art.ts)', () => {
    for (const k of kinds) expect(readFileSync(join(root, 'brand/kinds', `${k.id}.svg`), 'utf8')).toBe(kindCard(k));
  });

  it('shows every README card in the README', () => {
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    for (const k of kinds) expect(readme).toContain(`brand/kinds/${k.id}.svg`);
  });
});
