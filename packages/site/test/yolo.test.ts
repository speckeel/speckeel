import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SKILLS } from '../../core/src/skills.ts';

// INV-052: nothing SpecKeel says still promises that agents can never approve.
const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), 'utf8');
const PAGES = ['agents', 'phone', 'security', 'day-to-day', 'standards', 'guards', 'cli'].map((p) => `packages/site/src/docs/${p}.html`).concat('packages/site/src/index.html', 'packages/ui/src/agents.tsx');

describe('INV-052 texts about who approves', () => {
  it('each place that says agents cannot approve also says an owner can turn on yolo mode', () => {
    for (const p of PAGES) expect(read(p), p).toMatch(/unless an owner turns on[^.]*yolo mode|until an owner turns on[^.]*yolo mode|only while its yolo mode is on/);
    expect(SKILLS['sk-workflow'].match(/^9\. .*$/m)![0]).toMatch(/unless an owner turns on yolo mode/);
  });
  it('no page keeps the old promise', () => {
    for (const p of [...PAGES, 'README.md', 'packages/cli/README.md']) expect(read(p), p).not.toMatch(/human-only|agents can never approve|agents never can|no approve tool|cannot approve anything\./i);
  });
  it('the security page says who, that it starts off, and what a person\'s token means', () => {
    const t = read('packages/site/src/docs/security.html');
    for (const s of [/only an owner of that project/, /It starts off/, /holds a person's token, or uses a browser signed in as a person, acts as that person/]) expect(t).toMatch(s);
  });
});
