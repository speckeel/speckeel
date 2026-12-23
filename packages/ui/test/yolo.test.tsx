import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AgentRow, yoloQuestion, type Ident } from '../src/project-settings.tsx';
import { YoloApproval } from '../src/record.tsx';
import { SpecEntry, toMarkdown } from '../src/specs.tsx';
import { yoloMark } from '../src/shared.tsx';
import type { Rec } from '../src/api.ts';

// MOD-016 on screen: the switch per agent (GAP-005, SC-049) and the marks (INV-049).
const AGENT = 'agent-bazokhan-claude-code-3f9a1c';
const text = (el: React.ReactElement) => renderToString(el).replace(/<!-- -->/g, '');
const ident = (over: Partial<Ident> = {}): Ident => ({ id: AGENT, role: 'agent', github: null, created_at: '2026-12-20T10:00:00Z', token: false, access: true, client: 'Claude Code', connected_by: 'bazokhan', yolo: { on: false, by: null, at: null }, ...over });
const row = (i: Ident) => text(<AgentRow i={i} onYolo={() => {}} onRevoke={() => {}} />);
const card = (approval: Rec['approval']) => ({
  id: 'INV-900', kind: 'INV', title: 'Invites last 7 days', summary: 'Seven days.', status: 'approved', version: 3, tags: [], explain: '', body: { statement: 's', breaks: 'b' }, scope: 'v1', source: '',
  created_by: 'x', updated_by: 'x', glossary: [], approved_by: approval!.by, approved_at: '2026-12-24T10:00:00Z', created_at: '', updated_at: '', links: [], approval,
}) as Rec;

describe('the yolo mode switch', () => {
  it('shows the tool, who connected it and the switch off', () => {
    const html = row(ident());
    for (const s of ['Claude Code', AGENT, 'Connected by bazokhan', 'Yolo mode off', 'role="switch"', `Yolo mode for ${AGENT}`, 'Revoke']) expect(html).toContain(s);
    expect(html).not.toContain('checked=""');
  });
  it('shows it on, since when and by whom', () => {
    const html = row(ident({ yolo: { on: true, by: 'baz', at: '2026-12-24T10:00:00Z' } }));
    expect(html).toContain('checked=""');
    expect(html).toMatch(/Yolo mode on.*Turned on by baz on .*2026/);
  });
  it('names an agent that uses its own token by its id', () => {
    expect(row(ident({ id: 'agent-ci', client: null, connected_by: null, token: true }))).toMatch(/<b>agent-ci<\/b>.*Uses its own token/);
  });
  it('asks before turning on, in the words of SC-049', () => {
    expect(yoloQuestion('Claude Code', 'speckeel')).toBe('Claude Code will be able to approve cards and decide choices in speckeel without you. You can turn this off at any time.');
  });
});

describe('the marks on what an agent approved', () => {
  const yolo = { by: AGENT, at: '2026-12-24T10:00:00Z', reason: 'Matches the code', yolo: true as const };
  it('the card says who, how and why', () => {
    expect(text(<YoloApproval a={yolo} />)).toMatch(new RegExp(`Approved by ${AGENT} \\(yolo mode\\).*Matches the code`));
    expect(text(<YoloApproval a={{ ...yolo, own_work: true }} />)).toContain(`Approved by ${AGENT} (yolo mode, own work)`);
  });
  it('the full export level says it, on the page and in Markdown; a person\'s approval has no mark', () => {
    const byId = new Map();
    const groups = (r: Rec) => [{ mod: null, recs: [r] }];
    expect(toMarkdown('p', groups(card(yolo)), 'full')).toContain(`approved by ${AGENT} (yolo mode) 2026-12-24`);
    expect(text(<SpecEntry r={card({ ...yolo, own_work: true })} level="full" byId={byId} />)).toContain(`Approved by ${AGENT} (yolo mode, own work) on 2026-12-24`);
    expect(toMarkdown('p', groups(card({ by: 'baz', at: '', reason: '' })), 'full')).toContain('approved by baz 2026-12-24');
    expect([yoloMark(null), yoloMark({}), yoloMark({ yolo: true })]).toEqual(['', '', ' (yolo mode)']);
  });
});
