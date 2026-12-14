import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FlowDiagram, StateDiagram, fieldDiff, smLayout } from '../src/diagram.tsx';

const sm = {
  states: ['queued', 'running', 'done', 'orphan'],
  transitions: [
    { from: 'queued', to: 'running', event: 'start' },
    { from: 'running', to: 'done', event: 'finish', guard: 'all steps ok' },
    { from: 'running', to: 'queued', event: 'retry' },
  ],
};

describe('state diagram', () => {
  it('layers states by distance from the first; unreachable states go last', () => {
    const { pos } = smLayout(sm);
    const y = (s: string) => pos.get(s)!.y;
    expect(y('queued')).toBeLessThan(y('running'));
    expect(y('running')).toBeLessThan(y('done'));
    expect(y('orphan')).toBeGreaterThan(y('done'));
  });

  it('renders every state, numbered edges and a matching legend', () => {
    const html = renderToString(<StateDiagram body={sm} />);
    for (const s of sm.states) expect(html).toContain(`>${s}</text>`);
    expect(html).toContain('>3</text>');
    expect(html).toContain('only if all steps ok');
  });
});

it('flow diagram renders steps in order with scenario links', () => {
  const html = renderToString(<FlowDiagram body={{ steps: [{ actor: 'user', action: 'Press retry' }, { actor: 'engine', action: 'Queue', scenario: 'SC-001' }] }} />);
  expect(html.indexOf('Press retry')).toBeLessThan(html.indexOf('Queue'));
  expect(html).toContain('href="#/r/SC-001"');
});

it('change-request diff lists replaced fields and only the body keys that changed', () => {
  const target = { title: 'Run', body: { definition: 'd', avoid: ['job'] } };
  expect(fieldDiff(target, { title: 'Run!', body: { definition: 'd', avoid: ['job', 'task'] } })).toEqual([
    { field: 'title', before: 'Run', after: 'Run!' },
    { field: 'body.avoid', before: ['job'], after: ['job', 'task'] },
  ]);
});

it('connect screen gives the remote MCP line and npx init, with nothing to clone', async () => {
  const { vi } = await import('vitest');
  vi.stubGlobal('location', { origin: 'https://keel.example' });
  const { HowToConnect } = await import('../src/agents.tsx');
  const html = renderToString(<HowToConnect project="acme" />);
  expect(html).toContain('claude mcp add --transport http speckeel https://keel.example/mcp/acme');
  expect(html).toContain('npx speckeel init');
  expect(html).not.toMatch(/git clone|node ~/);
  vi.unstubAllGlobals();
});

describe('review deck staging', async () => {
  const { stage, unstage, undo, remaining, fresh, tally } = await import('../src/review.tsx');
  const row = (id: string, version = 1) => ({ id, kind: 'TERM', title: id, summary: '', status: 'in-review' as const, version, tags: [] });
  const rows = [row('A'), row('B'), row('C')];
  const d = (id: string, verdict: 'approve' | 'reject' | 'skip', version = 1) => ({ id, version, kind: 'TERM', title: id, verdict });

  it('stages in order, replaces a changed decision, undoes the last and takes back any', () => {
    let l = stage(stage([], d('A', 'approve')), d('B', 'reject'));
    expect(remaining(rows, l).map((r) => r.id)).toEqual(['C']);
    l = stage(l, d('A', 'skip')); // changed my mind on A: moves to the end, still one entry
    expect(l.map((x) => `${x.id}:${x.verdict}`)).toEqual(['B:reject', 'A:skip']);
    expect(undo(l).map((x) => x.id)).toEqual(['B']);
    expect(remaining(rows, unstage(l, 'B')).map((r) => r.id)).toEqual(['B', 'C']); // back in queue order
    expect(tally(l)).toEqual({ approve: 0, reject: 1, skip: 1 });
  });

  it('forgets decisions on cards that left review or changed since', () => {
    const l = [d('A', 'approve'), d('B', 'approve'), d('Z', 'approve')];
    expect(fresh(l, [row('A'), row('B', 2)]).map((x) => x.id)).toEqual(['A']);
  });
});

it('kind pictures show nested bodies as readable text, never JSON', async () => {
  const { KindBody, Value } = await import('../src/cards.tsx');
  const rec = (kind: string, body: object) => ({ id: `${kind}-001`, kind, title: 'Run', summary: '', status: 'in-review', version: 1, tags: [], body } as any);
  const term = renderToString(<KindBody r={rec('TERM', { definition: 'One execution.', avoid: ['job'], examples: ['run 1'] })} />);
  expect(term).toContain('Don&#x27;t say');
  expect(term).toContain('job');
  const gap = renderToString(<KindBody r={rec('GAP', { description: 'd', evidence: ['src/a.ts:1'], severity: 'high' })} />);
  expect(gap).toContain('aria-valuenow="3"');
  const nested = renderToString(<Value v={{ when: { kind: 'INV', op: 'update' }, list: [{ a: 1 }] }} />);
  expect(nested.replace(/<[^>]+>/g, '')).not.toMatch(/[{}"]/);
  expect(nested).toContain('<dt>Kind</dt>');
});

it('glossary words in text link to their map, longest word first, plurals included', async () => {
  const { Glossed } = await import('../src/graph.tsx');
  const html = renderToString(<Glossed text="Retry runs after a run step fails." terms={[{ id: 'TERM-1', title: 'Run' }, { id: 'TERM-2', title: 'Run step' }]} />);
  expect(html).toMatch(/href="#\/map\/TERM-1"[^>]*>runs<\/a>/);
  expect(html).toMatch(/href="#\/map\/TERM-2"[^>]*>run step<\/a>/);
});

it('rule form leaves empty choices out and reads "equals" as JSON when it can', async () => {
  const { ruleBody } = await import('../src/record.tsx');
  const w = { op: '', kind: 'INV', status: '', tag: ' ', actor_role: 'agent', field: 'body.severity', equals: 'high' };
  expect(ruleBody(w, 'refuse', ' No. ')).toEqual({ when: { kind: 'INV', actor_role: 'agent', field: 'body.severity', equals: 'high' }, effect: 'refuse', message: 'No.' });
  expect(ruleBody({ ...w, equals: '3' }, 'notify', 'x').when.equals).toBe(3);
  expect(ruleBody({ ...w, field: '' }, 'notify', 'x').when).toEqual({ kind: 'INV', actor_role: 'agent' });
});

import { groupByPart, toMarkdown } from '../src/specs.tsx';
describe('Specs document', () => {
  const rec = (id: string, kind: string, extra = {}) => ({ id, kind, title: id, summary: '', explain: '', status: 'approved', body: {}, ...extra }) as any;
  it('puts each card under the first part that holds it, the rest last, and exports Markdown', () => {
    const recs = [rec('MOD-1', 'MOD'), rec('MOD-2', 'MOD'), rec('TERM-1', 'TERM', { body: { definition: 'A run' } }), rec('INV-1', 'INV')];
    const edges = [{ from: 'MOD-1', to: 'TERM-1', source: 'body' }, { from: 'MOD-2', to: 'TERM-1', source: 'link' }, { from: 'INV-1', to: 'TERM-1', source: 'term' }] as any;
    const g = groupByPart(recs, edges);
    expect(g.map((x) => [x.mod?.id ?? null, x.recs.map((r) => r.id)])).toEqual([['MOD-1', ['TERM-1']], ['MOD-2', []], [null, ['INV-1']]]);
    expect(toMarkdown('P', g)).toContain('## MOD-1\n\n### TERM-1\n\n*Word TERM-1, approved*\n\n- **definition**: A run');
  });
});
