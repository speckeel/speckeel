import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FlowDiagram, StateDiagram, fieldDiff, smLayout } from '../src/diagram.tsx';
import { pageUrl } from '../src/track.ts';

const sm = {
  states: ['queued', 'running', 'done', 'orphan'],
  transitions: [
    { from: 'queued', to: 'running', event: 'start' },
    { from: 'running', to: 'done', event: 'finish', guard: 'all steps ok' },
    { from: 'running', to: 'queued', event: 'retry' },
  ],
};

describe('analytics page names', () => {
  it('keeps the screen and drops invite codes, repos and card ids', () => {
    expect(pageUrl('/app', '#/review')).toBe('/app#/review');
    expect(pageUrl('/app', '#/')).toBe('/app#/');
    expect(pageUrl('/app', '#/r/TERM-001')).toBe('/app#/r');
    expect(pageUrl('/app', '#/r/TERM-001/raw')).toBe('/app#/r/raw');
    expect(pageUrl('/app', '#/k/DEC')).toBe('/app#/k/DEC');
    expect(pageUrl('/app', '#/join/secret-code')).toBe('/app#/join');
    expect(pageUrl('/app', '#/new/acme/app')).toBe('/app#/new');
    expect(pageUrl('/app', '#/link/proj/acme/app')).toBe('/app#/link');
    expect(pageUrl('/app', '#/connect/req-id')).toBe('/app#/connect');
    expect(pageUrl('/app', '#/project/settings?connect')).toBe('/app#/project/settings');
  });
});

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

it('journey list reads the new shape: actor names, step links and labelled branches (INV-028)', () => {
  const html = renderToString(<FlowDiagram body={{
    actors: [{ id: 'a', name: 'Agent', kind: 'agent' }, { id: 'r', name: 'Reviewer', kind: 'person' }], start: 's1',
    steps: [
      { id: 's1', actor: 'r', action: 'Reviewer looks', refs: ['SM-001:in-review>approved'], next: [{ to: 's2', when: 'approves' }, { to: 's3', when: 'sends back' }] },
      { id: 's2', actor: 'a', action: 'Done', end: 'success' },
      { id: 's3', actor: 'a', action: 'Agent revises', next: [{ to: 's1' }] },
    ],
  }} />);
  expect(html).toContain('Reviewer');
  expect(html).toContain('href="#/r/SM-001"');
  expect(html).toMatch(/approves(<!-- -->)?: (<!-- -->)?Done/);
  expect(renderToString(<FlowDiagram body={{}} />)).toBe('');
});

describe('SC-030: the review journey as swimlanes', async () => {
  const { SwimlaneDiagram, swimlaneLayout, refLabel } = await import('../src/swimlane.tsx');
  const { toJourney } = await import('@speckeel/core/flow');
  const review = {
    actors: [{ id: 'agent', name: 'Agent', kind: 'agent' }, { id: 'sk', name: 'SpecKeel', kind: 'system' }, { id: 'rev', name: 'Reviewer', kind: 'person' }],
    start: 's1',
    steps: [
      { id: 's1', actor: 'agent', action: 'Agent drafts', next: [{ to: 's2' }] },
      { id: 's2', actor: 'agent', action: 'Agent submits', next: [{ to: 's3' }] },
      { id: 's3', actor: 'rev', action: 'Reviewer looks', refs: ['SC-001', 'SM-001:in-review>approved'], next: [{ to: 's4', when: 'approves' }, { to: 's5', when: 'sends back' }] },
      { id: 's4', actor: 'sk', action: 'SpecKeel marks it approved', end: 'success' },
      { id: 's5', actor: 'agent', action: 'Agent revises', next: [{ to: 's2' }] },
    ],
  };

  it('draws three lanes, five boxes in reach order and arrows labelled approves and sends back', () => {
    const html = renderToString(<SwimlaneDiagram body={review} />);
    expect(html.match(/class="lane"/g)).toHaveLength(3);
    expect(html.match(/class="lane-step/g)).toHaveLength(5);
    for (const w of ['Agent', 'SpecKeel', 'Reviewer', '>approves<', '>sends back<']) expect(html).toContain(w);
    expect(html).toContain('lane-step end-success');
    const { order, pos } = swimlaneLayout(toJourney(review));
    expect(order).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(pos.get('s3')!.row).toBe(2);
  });

  it('says a life cycle move in words', () => {
    expect(refLabel('SM-001:in-review>approved')).toBe('SM-001: in-review to approved');
    expect(refLabel('SC-001')).toBe('SC-001');
  });
});

it('SC-033: an old journey opens as a straight row in its actors\' lanes, the second step ending in success with SC-010', async () => {
  const { SwimlaneDiagram } = await import('../src/swimlane.tsx');
  const old = { steps: [{ actor: 'Person', action: 'Signs up' }, { actor: 'Server', action: 'Sends email', scenario: 'SC-010' }] };
  const before = JSON.stringify(old);
  const html = renderToString(<SwimlaneDiagram body={old} />);
  expect(html.match(/class="lane"/g)).toHaveLength(2);
  expect(html).toContain('>Person<');
  expect(html).toContain('>Server<');
  expect(html.match(/class="lane-step/g)).toHaveLength(2);
  expect(html.match(/class="lane-arrow"/g)).toHaveLength(1);
  expect(html).toMatch(/lane-step end-success[^"]*" role="button"[^>]*aria-label="Server: Sends email/);
  expect(JSON.stringify(old)).toBe(before);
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

it('an entity card shows its properties as a table and its relations in words', async () => {
  const { KindBody } = await import('../src/cards.tsx');
  const body = { name: 'Invite', description: 'A way in.', key: ['id'], properties: [
    { name: 'id', type: 'id', required: true },
    { name: 'role', type: 'enum', required: true, limits: { values: ['owner', 'reader'] }, default: 'reader' },
  ], relations: [{ name: 'project', to: 'ENTITY-002', cardinality: 'many-to-one', required: true }] };
  const html = renderToString(<KindBody r={{ id: 'ENTITY-001', kind: 'ENTITY', title: 'Invite', summary: '', status: 'in-review', version: 1, tags: [], body } as any} />);
  const text = html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  expect(text).toContain('id (key)');
  expect(text).toContain('one of owner, reader; default &quot;reader&quot;');
  expect(text).toMatch(/project: many to one ENTITY-002/);
  expect(text).not.toMatch(/[{}]/);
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
import { renderToString as posterHtml } from 'react-dom/server';
import { POSTER_SAMPLES, figureSize, posterFileName, posterHero, posterLines, posterMeasure, titleSize, CardPoster } from '../src/poster.tsx';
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

describe('Need more info, review views and export levels', async () => {
  const { splitAsks } = await import('../src/review.tsx');
  const { filterRows, ListViews, NO_FILTER, START_FILTER, loadFilter, saveFilter, peekReviewScroll, rememberReviewScroll } = await import('../src/review-views.tsx');
  const { Glossary } = await import('../src/record.tsx');
  const row = (id: string, kind: string, title: string, summary = '', tags: string[] = []) => ({ id, kind, title, summary, status: 'in-review' as const, version: 1, tags });
  const rows = [row('TERM-1', 'TERM', 'Run', 'One execution'), row('INV-1', 'INV', 'Ends once', 'A run ends exactly once', ['engine']), row('DEC-1', 'DEC', 'Queue choice')];
  const staged = [{ id: 'INV-1', version: 1, kind: 'INV', title: 'Ends once', verdict: 'reject' as const, tags: ['Need more info'], asks: ['What is OIDC?'] }];

  it('splits asks one per line, drops blanks and keeps at most ten', () => {
    expect(splitAsks(' explain OIDC \n\n what is a run?\n')).toEqual(['explain OIDC', 'what is a run?']);
    expect(splitAsks(Array.from({ length: 12 }, (_, i) => `q${i}`).join('\n'))).toHaveLength(10);
  });

  it('filters by search, kind and decision, and orders by title', () => {
    expect(filterRows(rows, staged, { ...NO_FILTER, q: 'exactly' }).map((r) => r.id)).toEqual(['INV-1']);
    expect(filterRows(rows, staged, { ...NO_FILTER, q: 'engine' }).map((r) => r.id)).toEqual(['INV-1']);
    expect(filterRows(rows, staged, { ...NO_FILTER, kind: 'DEC' }).map((r) => r.id)).toEqual(['DEC-1']);
    expect(filterRows(rows, staged, { ...NO_FILTER, decision: 'open' }).map((r) => r.id)).toEqual(['TERM-1', 'DEC-1']);
    expect(filterRows(rows, staged, { ...NO_FILTER, decision: 'reject' }).map((r) => r.id)).toEqual(['INV-1']);
    expect(filterRows(rows, staged, { ...NO_FILTER, sort: 'title' }).map((r) => r.title)).toEqual(['Ends once', 'Queue choice', 'Run']);
  });

  it('list and table show every card with its decision; a DEC links to its options instead of a plain approve', () => {
    const noop = () => {};
    const list = renderToString(<ListViews view="list" rows={rows} list={staged} onDecide={noop} onUndecide={noop} onSendBack={noop} initial={NO_FILTER} />);
    expect(list).toContain('3 cards');
    expect(list).toContain('Need more info: What is OIDC?');
    expect(list).toMatch(/href="#\/r\/DEC-1\?from=review"[^>]*>Decide</);
    const table = renderToString(<ListViews view="table" rows={rows} list={staged} onDecide={noop} onUndecide={noop} onSendBack={noop} initial={NO_FILTER} />);
    expect(table).toContain('<table class="rtable">');
    expect(table).toContain('Decide…');
    expect((table.match(/<tr class="v-reject"/g) ?? []).length).toBe(1);
  });

  it('hides decided cards until asked, and keeps the filters for the return from a card', () => {
    const noop = () => {};
    expect(loadFilter()).toEqual(START_FILTER);
    const hidden = renderToString(<ListViews view="list" rows={rows} list={staged} onDecide={noop} onUndecide={noop} onSendBack={noop} />);
    expect(hidden).toContain('2 of 3 cards');
    expect(hidden).toContain('Hide approved, sent back and later');
    expect(hidden).not.toContain('Ends once');
    expect(hidden).toMatch(/href="#\/r\/DEC-1\?from=review"[^>]*>Decide</);
    const picked = { ...NO_FILTER, q: 'queue', kind: 'DEC', decision: 'all' as const, sort: 'title' as const };
    saveFilter(picked);
    expect(loadFilter()).toEqual(picked);
    rememberReviewScroll();
    expect(peekReviewScroll()).toBe(0);
    saveFilter(START_FILTER);
  });

  it('shows the words the agent explained', () => {
    const html = renderToString(<Glossary items={[{ term: 'OIDC', explanation: 'A standard way to sign in.' }]} />);
    expect(html).toContain('<dt>OIDC</dt><dd>A standard way to sign in.</dd>');
    expect(renderToString(<Glossary items={[]} />)).toBe('');
  });

  it('exports Markdown at four levels of detail', () => {
    const r = { id: 'TERM-1', kind: 'TERM', title: 'Run', summary: 'One execution.', explain: 'Every start makes one.', status: 'approved', version: 3, tags: ['engine'], source: 'src/run.ts',
      approved_by: 'mo', approved_at: '2026-12-01T10:00:00Z', body: { definition: 'A run' }, glossary: [{ term: 'OIDC', explanation: 'Sign-in standard.' }], links: [{ from: 'TERM-1', rel: 'depends_on', to: 'INV-1' }] } as any;
    const g = [{ mod: null, recs: [r] }];
    const byId = new Map([['INV-1', { id: 'INV-1', title: 'Ends once' } as any]]);
    expect(toMarkdown('P', g, 'titles')).toBe('# P: spec\n\n## Not in a part yet\n\n- Run (Word TERM-1)\n');
    const sum = toMarkdown('P', g, 'summaries');
    expect(sum).toContain('One execution.');
    expect(sum).not.toContain('Every start');
    const std = toMarkdown('P', g, 'standard', byId);
    expect(std).toContain('Every start makes one.');
    expect(std).not.toContain('OIDC');
    const full = toMarkdown('P', g, 'full', byId);
    expect(full).toContain('- **OIDC**: Sign-in standard.');
    expect(full).toContain('- depends on: Ends once (INV-1)');
    expect(full).toContain('approved by mo 2026-12-01');
    expect(full).toContain('Source: src/run.ts');
  });

  it('every export level carries a choice\'s outcome, or says it is still open', async () => {
    const { renderToString } = await import('react-dom/server');
    const { SpecEntry } = await import('../src/specs.tsx');
    const body = { question: 'Which queue?', options: [{ id: 'a', label: 'Postgres', pros: [], cons: [] }, { id: 'b', label: 'Redis', pros: [], cons: [] }], chosen: 'b', reason: 'Already running it', reversible: true };
    const dec = { id: 'DEC-1', kind: 'DEC', title: 'Queue choice', summary: 'Where jobs wait.', explain: '', status: 'approved', version: 1, tags: [], source: '', approved_by: 'mo', approved_at: null, body, glossary: [], links: [] } as any;
    const open = { ...dec, id: 'DEC-2', status: 'in-review', body: { ...body, chosen: undefined } };
    const g = [{ mod: null, recs: [dec, open] }];
    expect(toMarkdown('P', g, 'titles')).toContain('- Queue choice (Choice DEC-1): chose Redis\n- Queue choice (Choice DEC-2): not decided yet');
    for (const level of ['summaries', 'standard', 'full'] as const) {
      const md = toMarkdown('P', g, level);
      expect(md).toContain('**Chosen: Redis. Why: Already running it**');
      expect(md).toContain('**Not decided yet**');
    }
    for (const level of ['titles', 'summaries', 'standard', 'full'] as const) {
      const html = renderToString(<SpecEntry r={dec} level={level} byId={new Map()} />);
      expect(html).toMatch(/Chose.*<b>Redis<\/b>/);
      expect(renderToString(<SpecEntry r={open} level={level} byId={new Map()} />)).toContain('Not decided yet');
    }
  });
});

describe('share image', () => {
  const card = (over: Partial<(typeof POSTER_SAMPLES)[number]['card']> & { kind: string; title: string }) =>
    ({ id: 'X-1', summary: '', status: 'approved', body: {}, ...over });

  it('gives a choice a question mark, a short target its number, and a word its icon', () => {
    expect(posterHero(card({ kind: 'DEC', title: 'Which?' }))).toEqual({ type: 'ask' });
    expect(posterHero(card({ kind: 'REQ', title: 'Fast', body: { target: '2', unit: 'seconds' } }))).toEqual({ type: 'figure', value: '2', unit: 'seconds' });
    expect(posterHero(card({ kind: 'REQ', title: 'Fast', body: { target: 'under two seconds on a phone' } })).type).toBe('icon');
    expect(posterHero(card({ kind: 'TERM', title: 'Run' })).type).toBe('icon');
  });

  it('shrinks a long title and a long number, and keeps the detail to a few lines', () => {
    expect(titleSize('Run')).toBeGreaterThan(titleSize('A run still waiting on a person, or on another system, before it can finish'));
    const short = posterMeasure(POSTER_SAMPLES[0].card);
    const long = posterMeasure(POSTER_SAMPLES[1].card);
    expect(short.mark).toBeGreaterThanOrEqual(long.mark);
    expect(long.hero).toBeGreaterThan(200);
    expect(short.hero).toBeLessThanOrEqual(500);
    expect(figureSize('2')).toBeGreaterThan(figureSize('200 ms'));
    const lines = posterLines(card({
      kind: 'TERM', title: 'Run',
      body: { definition: 'One try.', avoid: ['job'] },
    }));
    expect(lines.map((l) => l.label ?? l.text)).toEqual(['One try.', "Don't say"]);
    const decided = posterLines(card({
      kind: 'DEC', title: 'Retry?', status: 'approved',
      body: { question: 'Retry?', chosen: 'ask', options: [{ id: 'ask', label: 'Ask first' }, { id: 'no', label: 'Never' }] },
    }));
    expect(decided.find((l) => l.text === 'Ask first')?.tone).toBe('chosen');
    expect(decided.find((l) => l.text === 'Never')?.label).toBeUndefined();
    const story = posterLines(card({
      kind: 'SC', title: 'Retry',
      body: { given: ['a failed run', 'you are signed in'], when: ['you press Retry'], then: ['it starts again'] },
    }));
    expect(story[0].text).toBe('a failed run; you are signed in');
  });

  it('draws a light poster with the kind name, the title and the mark', () => {
    const html = posterHtml(<CardPoster card={POSTER_SAMPLES[0].card} project="Workflow engine" />);
    expect(html).toContain('background:#f6efe3');
    expect(html).toContain('>Word<');
    expect(html).toContain('>Run<');
    expect(html).toContain('Workflow engine');
    expect(html).not.toContain('>?');
    const choice = posterHtml(<CardPoster card={POSTER_SAMPLES[2].card} project="speckeel" />);
    expect(choice).toContain('>?');
    expect(choice).toContain('>Chosen<');
    expect(choice).not.toContain('Workflow engine');
    expect(posterFileName('TERM-014', 'Run')).toBe('TERM-014-run.png');
  });
});

describe('public read-only links', async () => {
  const { SharedSpec, describeLink } = await import('../src/view.tsx');
  const { linkSays } = await import('../src/public-link.tsx');
  const data = (level: any) => ({
    project: { name: 'Payments' },
    link: { level, statuses: ['approved'], kinds: null, expires_at: '2027-01-01T00:00:00.000Z' },
    records: [
      { id: 'MOD-1', kind: 'MOD', title: 'Refunds', status: 'approved', summary: 'Money back.', body: { boundary: 'Money back.', owns: ['TERM-1'], interfaces: [] } },
      { id: 'TERM-1', kind: 'TERM', title: 'Refund', status: 'approved', summary: 'Money going back.', body: { definition: 'Money going back to the payer.' } },
      { id: 'DEC-1', kind: 'DEC', title: 'Which queue', status: 'approved', body: { options: [{ id: 'a', label: 'Postgres' }, { id: 'b', label: 'Kafka' }], chosen: 'a' } },
    ],
    edges: [{ from: 'MOD-1', to: 'TERM-1', source: 'body' as const }],
  });

  it('says in plain words what a link shows', () => {
    expect(linkSays({ statuses: ['approved'], kinds: null, level: 'standard' })).toBe('Approved cards only, all kinds, standard');
    expect(linkSays({ statuses: ['in-review', 'approved'], kinds: ['TERM', 'DEC'], level: 'titles' })).toBe('Approved and in review, Word, Choice, titles only');
    expect(describeLink({ statuses: ['approved'], kinds: null } as any)).toBe('Approved cards');
    expect(describeLink({ statuses: ['approved', 'in-review'], kinds: ['TERM'] } as any)).toBe('Cards approved, in review: word');
  });

  it('draws the shared spec by part, read only, with each card findable on the page', () => {
    const html = renderToString(<SharedSpec data={data('standard') as any} />);
    expect(html).toContain('Read only');
    expect(html).toContain('<h1>Payments</h1>');
    expect(html).toContain('id="card-TERM-1"');
    expect(html).toContain('Money going back to the payer.');
    expect(html).toContain('Chosen: <b>Postgres</b>');
    expect(html).not.toContain('Approved by');
    expect(html).not.toContain('Download');
    const titles = renderToString(<SharedSpec data={data('titles') as any} />);
    expect(titles).toContain('<li class="entry-line" id="card-TERM-1">');
    expect(titles).not.toContain('Money going back to the payer.');
  });
});

describe('SC-034: the data diagram', () => {
  const project = { id: 'ENTITY-001', title: 'Project', status: 'in-review', body: { name: 'Project', key: ['id'], properties: [{ name: 'name', type: 'string', required: true }, { name: 'id', type: 'id', required: true }], relations: [] }, links: [] };
  const invite = { id: 'ENTITY-002', title: 'Invite', status: 'in-review', body: { name: 'Invite', key: ['id'], properties: [
    { name: 'role', type: 'enum', required: false, limits: { values: ['owner', 'reviewer', 'reader'] } },
    { name: 'id', type: 'id', required: true }, { name: 'email', type: 'email', required: true }, { name: 'expires_at', type: 'datetime', required: true },
  ], relations: [{ name: 'project', to: 'ENTITY-001', cardinality: 'many-to-one', required: true, on_delete: 'cascade' }] },
  links: [{ from: 'INV-040', rel: 'constrains', to: 'ENTITY-002', property: 'email' }] };

  it('draws both entities dashed, joined by one line with many on the Invite side, and marks email', async () => {
    const { DataDiagram, erdLayout, propertyOrder, manyEnds } = await import('../src/erd.tsx');
    const html = renderToString(<DataDiagram entities={[project, invite] as any} promises={new Map([['INV-040', { id: 'INV-040', title: 'An invite email is used once per open invite in a project' }]])} />);
    expect(html.match(/class="erd-box pending"/g)).toHaveLength(2);
    expect(html.match(/class="erd-line pending"/g)).toHaveLength(1);
    expect(html.match(/class="many"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="1 promise about Invite email"');
    expect(html.match(/class="erd-mark/g)).toHaveLength(1);
    // The "many" end sits at the Invite box.
    const { box } = erdLayout([project, invite] as any);
    const m = html.match(/class="many" x="([\d.]+)" y="([\d.]+)"/)!;
    const [mx] = [Number(m[1])], inv = box.get('ENTITY-002')!, pro = box.get('ENTITY-001')!;
    expect(Math.abs(mx - (inv.x + inv.w / 2))).toBeLessThan(Math.abs(mx - (pro.x + pro.w / 2)));
    expect(manyEnds('many-to-one')).toEqual({ from: true, to: false });
    // Key, then required, then the rest.
    expect(propertyOrder(invite.body as any).map((p) => p.name)).toEqual(['id', 'email', 'expires_at', 'role']);
  });

  it('draws approved entities solid', async () => {
    const { DataDiagram } = await import('../src/erd.tsx');
    const html = renderToString(<DataDiagram entities={[{ ...project, status: 'approved' }] as any} />);
    expect(html).toContain('class="erd-box"');
    expect(html).not.toContain('pending');
  });
});

describe('SC-035: lines to entities that are not approved', () => {
  const ent = (id: string, name: string, status: string, to?: string) => ({ id, title: name, status, links: [], body: { name, key: ['id'],
    properties: [{ name: 'id', type: 'id', required: true }], relations: to ? [{ name: 'other', to, cardinality: 'many-to-one', required: true }] : [] } });

  it('draws a dashed line marked with why, and solid lines once both ends are approved', async () => {
    const { DataDiagram } = await import('../src/erd.tsx');
    const text = (h: string) => h.replace(/<!-- -->/g, '');
    const review = text(renderToString(<DataDiagram entities={[ent('ENTITY-1', 'Invite', 'approved', 'ENTITY-2'), ent('ENTITY-2', 'Project', 'in-review', 'ENTITY-1')] as any} />));
    expect(review.match(/class="erd-line pending"/g)).toHaveLength(1);
    expect(review).toContain('>Project is in review<');
    const back = text(renderToString(<DataDiagram entities={[ent('ENTITY-1', 'Invite', 'approved', 'ENTITY-2'), ent('ENTITY-2', 'Project', 'rejected')] as any} />));
    expect(back).toContain('>Project was sent back<');
    const solid = renderToString(<DataDiagram entities={[ent('ENTITY-1', 'Invite', 'approved', 'ENTITY-2'), ent('ENTITY-2', 'Project', 'approved', 'ENTITY-1')] as any} />);
    expect(solid.match(/class="erd-line"/g)).toHaveLength(2);
    expect(solid).not.toContain('pending');
  });
});

describe('review send failures', async () => {
  const { failure, picks, stuck } = await import('../src/review.tsx');
  const d = (kind: string, rule?: string, error?: string) => ({ id: 'CONFLICT-001', version: 2, kind, title: 'x', verdict: 'approve' as const, rule, error });
  it('a conflict is decided on its choice card, never approved by itself', () => {
    expect(picks('CONFLICT')).toBe(true);
    expect(picks('DEC')).toBe(true);
    expect(picks('INV')).toBe(false);
    expect(stuck(d('CONFLICT'))).toBe(true);
    expect(stuck(d('INV'))).toBe(false);
  });
  it('says why a card did not save and where to go next', () => {
    const f = failure(d('CONFLICT', 'decide-on-choice', 'CONFLICT-001 is decided on its choice card DEC-036: approve that with an option'));
    expect(f.text).toMatch(/choice card/);
    expect(f.open).toEqual({ href: '#/r/DEC-036?from=review', label: 'Decide on DEC-036' });
    expect(failure(d('DEC', 'internal', 'x')).text).toMatch(/not saved/);
    expect(failure(d('INV', 'stale-version', 'x')).open?.label).toBe('Open the card');
  });
});
