// Other ways through the same review queue: a list of cards and a compact table, both with search and filters.
// They share the deck's staged decisions, so you can switch views at any point and nothing is sent until you press Send.
import { useState } from 'react';
import type { Row } from './api.ts';
import { KIND, KindIcon, KindTag, hueStyle } from './kinds.tsx';
import { NEED_INFO, failure, picks, type Staged, type Verdict } from './review.tsx';
import { WordingNote } from './wording.tsx';

export type View = 'swipe' | 'list' | 'table';
export const VIEWS: [View, string, string][] = [
  ['swipe', 'Swipe', 'One card at a time'],
  ['list', 'List', 'Cards with buttons'],
  ['table', 'Table', 'Compact rows, select many'],
];
const VIEW_KEY = 'speckeel.review.view';
export const loadView = (): View => {
  const v = localStorage.getItem(VIEW_KEY);
  return v === 'list' || v === 'table' ? v : 'swipe';
};
export const saveView = (v: View) => localStorage.setItem(VIEW_KEY, v);

export type Decision = 'all' | 'open' | Verdict;
export type ListFilter = { q: string; kind: string; decision: Decision; sort: 'queue' | 'kind' | 'title' };
export const NO_FILTER: ListFilter = { q: '', kind: '', decision: 'all', sort: 'queue' };
const DECISIONS: [Decision, string][] = [['all', 'All'], ['open', 'Not decided'], ['approve', 'Approved'], ['reject', 'Sent back'], ['skip', 'Later']];
const MARK: Record<Verdict, string> = { approve: 'Approve', reject: 'Send back', skip: 'Later' };

/** Search (id, title, summary, tags), kind, decision so far, then order. Queue order is the deck's order. */
export function filterRows(rows: Row[], list: Staged[], f: ListFilter): Row[] {
  const q = f.q.trim().toLowerCase();
  const verdict = (id: string) => list.find((d) => d.id === id)?.verdict;
  const out = rows.filter((r) => (!f.kind || r.kind === f.kind)
    && (f.decision === 'all' || (f.decision === 'open' ? !verdict(r.id) : verdict(r.id) === f.decision))
    && (!q || [r.id, r.title, r.summary, ...r.tags].join(' ').toLowerCase().includes(q)));
  if (f.sort === 'title') return [...out].sort((a, b) => a.title.localeCompare(b.title));
  if (f.sort === 'kind') return [...out].sort((a, b) => a.kind.localeCompare(b.kind) || rows.indexOf(a) - rows.indexOf(b));
  return out;
}

const why = (d?: Staged) => d && [...(d.tags ?? []).map((t) => t === NEED_INFO && d.asks?.length ? `${t}: ${d.asks.join('; ')}` : t), d.comment].filter(Boolean).join(', ');

const ViewIcon = ({ v }: { v: View }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={v === 'swipe' ? 'M8 4h10a1 1 0 011 1v13M5 7h10a1 1 0 011 1v11a1 1 0 01-1 1H5a1 1 0 01-1-1V8a1 1 0 011-1z'
      : v === 'list' ? 'M4 5h16v5H4zM4 14h16v5H4z' : 'M4 5h16M4 10h16M4 15h16M4 20h16M9 5v15'} />
  </svg>
);

/** The view picker: one button that opens a small menu. It sits in the deck's top row, so the deck keeps its size. */
export function ViewPick({ view, onPick, compact }: { view: View; onPick: (v: View) => void; compact?: boolean }) {
  const current = VIEWS.find(([v]) => v === view)!;
  return (
    <>
      <button className={`quiet view-btn${compact ? ' compact' : ''}`} popoverTarget="review-views" aria-label={`View: ${current[1]}. Change view`}>
        <ViewIcon v={view} />{!compact && <span>{current[1]}</span>}
      </button>
      <div id="review-views" popover="auto" className="pop menu view-menu" aria-label="Review views">
        <p className="pop-title">Show cards as</p>
        {VIEWS.map(([v, label, says]) => (
          <button key={v} className="menu-item view-item" aria-pressed={v === view}
            onClick={() => { document.getElementById('review-views')?.hidePopover(); onPick(v); }}>
            <ViewIcon v={v} /><span><b>{label}</b><small>{says}</small></span>
          </button>
        ))}
      </div>
    </>
  );
}

/** Search box, kind chips (only kinds in the queue, with counts), decision and order. */
function Toolbar({ rows, list, f, set }: { rows: Row[]; list: Staged[]; f: ListFilter; set: (f: ListFilter) => void }) {
  const kinds = [...new Set(rows.map((r) => r.kind))].sort((a, b) => Object.keys(KIND).indexOf(a) - Object.keys(KIND).indexOf(b));
  const n = (kind: string) => rows.filter((r) => r.kind === kind).length;
  const changed = f.q || f.kind || f.decision !== 'all' || f.sort !== 'queue';
  return (
    <div className="rtools">
      <label className="sr" htmlFor="rq">Search cards</label>
      <input id="rq" type="search" value={f.q} onChange={(e) => set({ ...f, q: e.target.value })} placeholder="Search title, summary, id…" autoComplete="off" />
      <fieldset className="filters kind-filters">
        <legend className="sr">Kind</legend>
        <label className="filter"><input type="radio" name="rk" checked={!f.kind} onChange={() => set({ ...f, kind: '' })} />All kinds <b>{rows.length}</b></label>
        {kinds.map((k) => (
          <label key={k} className="filter"><input type="radio" name="rk" checked={f.kind === k} onChange={() => set({ ...f, kind: k })} />
            <KindIcon kind={k} size="s" />{KIND[k]?.plural ?? k} <b>{n(k)}</b></label>
        ))}
      </fieldset>
      <div className="rtools-row">
        <label>Decision
          <select value={f.decision} onChange={(e) => set({ ...f, decision: e.target.value as Decision })}>
            {DECISIONS.map(([d, label]) => <option key={d} value={d}>{label}{d === 'open' ? ` (${rows.filter((r) => !list.some((x) => x.id === r.id)).length})` : ''}</option>)}
          </select>
        </label>
        <label>Order
          <select value={f.sort} onChange={(e) => set({ ...f, sort: e.target.value as ListFilter['sort'] })}>
            <option value="queue">Review order</option><option value="kind">By kind</option><option value="title">By title</option>
          </select>
        </label>
        {changed && <button type="button" className="quiet" onClick={() => set(NO_FILTER)}>Clear</button>}
      </div>
    </div>
  );
}

type Props = {
  rows: Row[]; list: Staged[];
  onDecide: (r: Row, v: Verdict) => void; onUndecide: (id: string) => void; onSendBack: (r: Row) => void;
};

/** Cards in a column, each with its three buttons. Pressing the chosen button again takes the decision back. */
function CardList({ rows, list, onDecide, onUndecide, onSendBack }: Props) {
  return (
    <ul className="lcards">
      {rows.map((r) => {
        const d = list.find((x) => x.id === r.id);
        const toggle = (v: Verdict) => (d?.verdict === v ? onUndecide(r.id) : v === 'reject' ? onSendBack(r) : onDecide(r, v));
        return (
          <li key={r.id} className={`lcard${d ? ` v-${d.verdict}` : ''}`} style={hueStyle(r.kind)}>
            <p className="lcard-meta"><KindTag kind={r.kind} id={r.id} />{d && <span className="lmark">{MARK[d.verdict]}</span>}</p>
            <a className="lcard-title" href={`#/r/${r.id}?from=review`}>{r.title}</a>
            {r.summary && <p className="lcard-summary">{r.summary}</p>}
            <WordingNote row={r} />
            {d?.verdict === 'reject' && why(d) && <p className="lcard-why">{why(d)}</p>}
            {d?.error && <p className="error">Not saved. {failure(d).text}{failure(d).open && <> <a href={failure(d).open!.href}>{failure(d).open!.label}</a></>}</p>}
            <div className="lcard-actions">
              <button className="small secondary no" aria-pressed={d?.verdict === 'reject'} onClick={() => toggle('reject')}>Send back</button>
              <button className="small secondary later" aria-pressed={d?.verdict === 'skip'} onClick={() => toggle('skip')}>Later</button>
              {picks(r.kind)
                ? <a className="button small yes" href={`#/r/${r.id}?from=review`} aria-pressed={d?.verdict === 'approve'}>{d?.verdict === 'approve' ? 'Decided' : 'Decide'}</a>
                : <button className="small yes" aria-pressed={d?.verdict === 'approve'} onClick={() => toggle('approve')}>Approve</button>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Compact rows: tick several to approve or set aside at once; each row has a plain dropdown for its decision. */
function Table({ rows, list, onDecide, onUndecide, onSendBack }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const shown = picked.filter((id) => rows.some((r) => r.id === id));
  const all = rows.length > 0 && shown.length === rows.length;
  const flip = (id: string) => setPicked(shown.includes(id) ? shown.filter((x) => x !== id) : [...shown, id]);
  const bulk = (v: Verdict) => {
    for (const r of rows) if (shown.includes(r.id) && !(v === 'approve' && picks(r.kind))) onDecide(r, v);
    setPicked([]);
  };
  const decs = rows.filter((r) => shown.includes(r.id) && picks(r.kind)).length;
  const choose = (r: Row, v: string) => {
    if (!v) onUndecide(r.id);
    else if (v === 'reject') onSendBack(r);
    else if (v === 'approve' && picks(r.kind)) location.hash = `#/r/${r.id}?from=review`;
    else onDecide(r, v as Verdict);
  };
  return (
    <>
      {!!shown.length && (
        <div className="bulk" role="region" aria-label="Selected cards">
          <span><b>{shown.length}</b> selected{decs ? `, ${decs} ${decs === 1 ? 'decision' : 'decisions'} need a pick` : ''}</span>
          <button className="small" onClick={() => bulk('approve')} disabled={decs === shown.length}>Approve</button>
          <button className="small secondary" onClick={() => bulk('skip')}>Later</button>
          <button className="quiet" onClick={() => setPicked([])}>Clear</button>
        </div>
      )}
      <table className="rtable">
        <thead>
          <tr>
            <th className="pick"><input type="checkbox" checked={all} onChange={() => setPicked(all ? [] : rows.map((r) => r.id))} aria-label="Select all shown" /></th>
            <th>Card</th>
            <th className="dec">Decision</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const d = list.find((x) => x.id === r.id);
            return (
              <tr key={r.id} className={d ? `v-${d.verdict}` : undefined}>
                <td className="pick"><input type="checkbox" checked={shown.includes(r.id)} onChange={() => flip(r.id)} aria-label={`Select ${r.title}`} /></td>
                <td>
                  <span className="rt-kind"><KindTag kind={r.kind} id={r.id} /></span>
                  <a className="rt-title" href={`#/r/${r.id}?from=review`}>{r.title}</a>
                  {r.summary && <span className="rt-summary">{r.summary}</span>}
                  {d?.verdict === 'reject' && why(d) && <span className="rt-why">{why(d)}</span>}
                  {d?.error && <span className="error">Not saved. {failure(d).text}{failure(d).open && <> <a href={failure(d).open!.href}>{failure(d).open!.label}</a></>}</span>}
                </td>
                <td className="dec">
                  <select value={d?.verdict ?? ''} onChange={(e) => choose(r, e.target.value)} aria-label={`Decision for ${r.title}`}>
                    <option value="">Not yet</option>
                    <option value="approve">{picks(r.kind) ? 'Decide…' : 'Approve'}</option>
                    <option value="reject">Send back…</option>
                    <option value="skip">Later</option>
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

/** The list and table views with their shared toolbar. Filters live for the visit; the chosen view is remembered. */
export function ListViews({ view, ...p }: Props & { view: 'list' | 'table' }) {
  const [f, setF] = useState<ListFilter>(NO_FILTER);
  const shown = filterRows(p.rows, p.list, f);
  return (
    <>
      <Toolbar rows={p.rows} list={p.list} f={f} set={setF} />
      <p className="rcount" aria-live="polite">{shown.length === p.rows.length ? `${p.rows.length} cards` : `${shown.length} of ${p.rows.length} cards`}</p>
      {!shown.length ? <p className="empty">No card matches. <button className="quiet" onClick={() => setF(NO_FILTER)}>Clear filters</button></p>
        : view === 'list' ? <CardList {...p} rows={shown} /> : <Table {...p} rows={shown} />}
    </>
  );
}
