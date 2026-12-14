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
