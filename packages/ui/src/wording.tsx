// Wording requests (TERM-053): a person asks the agent to reword a card without changing what it means or its status.
// Diagrams (DEC-031): Mermaid text on a card, drawn here; the library loads only when a card has one.
import { useEffect, useId, useState } from 'react';
import { call, type Me, type Rec, type Row, type WordingReq } from './api.ts';

export const WORDING_LABELS: Record<WordingReq['type'], string> = {
  shorter: 'Shorter', clearer: 'Clearer', diagram: 'Add a diagram', example: 'Add an example', complete: 'Complete the details', other: 'Something else',
};

/** The mark next to a card's status (DEC-033): what was asked, or that a rewrite waits for you. */
export function wordingText(w: Pick<WordingReq, 'type' | 'state'>) {
  if (w.state === 'answered') return 'Reworded: waiting for you';
  if (w.state === 'outdated') return 'The card changed; still want this?';
  return `Wording requested: ${WORDING_LABELS[w.type].toLowerCase()}`;
}
export function WordingMarks({ list }: { list?: Pick<WordingReq, 'id' | 'type' | 'state'>[] }) {
  if (!list?.length) return null;
  return <>{list.map((w) => <span key={w.id} className={`wording wording-${w.state}`} title="A wording request on this card">{wordingText(w)}</span>)}</>;
}

/** Review deck and lists: a one-line note when a card in review was reworded, or an Edit only rewords its card. */
export function WordingNote({ row }: { row: Row }) {
  if (row.kind === 'CR' && row.tags.includes('wording-only')) return <p className="wording-note">Same meaning, new wording. Details unchanged.</p>;
  if (row.status === 'in-review' && row.wording?.some((w) => w.state === 'answered')) return <p className="wording-note">Reworded since you last looked.</p>;
  return null;
}

/** Card page: requests waiting on this card, and the "Ask the agent" menu for owners and reviewers. */
export function WordingPanel({ r, me, onChange }: { r: Rec; me: { id: string; role: Me['role'] }; onChange: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<WordingReq['type']>('shorter');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<number>();
  const human = me.role === 'owner' || me.role === 'reviewer';
  const askable = human && r.kind !== 'CR' && ['draft', 'in-review', 'approved'].includes(r.status);
  const list = r.wording_requests ?? [];
  if (!askable && !list.length) return null;
  const run = async (op: string, input: Record<string, unknown>, done: string) => {
    setBusy(true);
    setError('');
    try { await call(op, input); setOpen(false); setNote(''); onChange(done); } catch (e: any) { setError(e.reason ?? e.message); }
    setBusy(false);
  };
  const mine = (w: WordingReq) => w.asked_by === me.id || me.role === 'owner';
  return (
    <section className="wording-panel" aria-labelledby="wording-h">
      <h2 id="wording-h">Wording</h2>
      {list.map((w) => (
        <div key={w.id} className="wording-item">
          <p><span className={`wording wording-${w.state}`}>{wordingText(w)}</span> <small>asked by {w.asked_by} on version {w.card_version}</small></p>
          {w.note && <q>{w.note}</q>}
          {w.state === 'answered' && w.cr_id && <p className="note">The agent proposed <a href={`#/r/${w.cr_id}`}>new wording</a>. Approve it in review to apply it.</p>}
          {w.state === 'answered' && !w.cr_id && <p className="note">The agent rewrote this card in place (now version {w.answered_version}). See the change in its history.</p>}
          {w.state === 'outdated' && <p className="note">The card changed some other way after you asked, so the agent will not pick this up. Renew it to ask about the card as it is now, or drop it.</p>}
          {mine(w) && retry === w.id && (
            <form className="stack wording-retry" onSubmit={(e) => { e.preventDefault(); run('wording_retry', { request: w.id, note: note.trim() }, 'Asked the agent to try again'); setRetry(undefined); }}>
              <label>What should change this time?
                <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} required placeholder="One sentence is enough…" />
              </label>
              <div className="row">
                <button type="button" className="secondary" onClick={() => setRetry(undefined)}>Cancel</button>
                <button disabled={busy || !note.trim()}>Send to the agent</button>
              </div>
            </form>
          )}
          {mine(w) && retry !== w.id && (
            <div className="row">
              {w.state === 'answered' && !w.cr_id && <button className="small" disabled={busy} onClick={() => run('wording_accept', { request: w.id }, 'Rewording accepted')}>Looks good</button>}
              {w.state === 'answered' && <button className="small secondary" disabled={busy} onClick={() => { setNote(''); setRetry(w.id); }}>Try again</button>}
              {w.state === 'answered' && <button className="small secondary" disabled={busy} onClick={() => run('wording_decline', { request: w.id }, 'Kept the old wording')}>Keep the old wording</button>}
              {w.state === 'outdated' && <button className="small" disabled={busy} onClick={() => run('wording_renew', { request: w.id }, 'Asked again about the card as it is now')}>Renew</button>}
              <button className="small quiet" disabled={busy} onClick={() => run('wording_cancel', { request: w.id }, 'Request cancelled')}>{w.state === 'outdated' ? 'Drop it' : 'Cancel request'}</button>
            </div>
          )}
        </div>
      ))}
      {askable && (open ? (
        <form className="stack wording-ask" onSubmit={(e) => { e.preventDefault(); run('wording_request', { id: r.id, type, note: note.trim() || undefined }, 'Asked the agent. It sees this in its next briefing.'); }}>
          <fieldset className="wording-types">
            <legend>What should the agent do? It keeps the meaning and the status.</legend>
            {Object.entries(WORDING_LABELS).map(([k, label]) => (
              <label key={k} className={`option${type === k ? ' picked' : ''}`}>
                <input type="radio" name="wording-type" checked={type === k} onChange={() => setType(k as WordingReq['type'])} />{label}
              </label>
            ))}
          </fieldset>
          <label>Note for the agent{type === 'other' ? '' : ' (optional)'}
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} required={type === 'other'} placeholder="One sentence is enough…" />
          </label>
          <div className="row">
            <button type="button" className="secondary" onClick={() => setOpen(false)}>Cancel</button>
            <button disabled={busy || (type === 'other' && !note.trim())}>Ask the agent</button>
          </div>
        </form>
      ) : <button className="secondary small" onClick={() => setOpen(true)}>Ask the agent to reword</button>)}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

let mermaidReady: Promise<typeof import('mermaid').default> | undefined;
const loadMermaid = () => (mermaidReady ??= import('mermaid').then((m) => {
  m.default.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' });
  return m.default;
}));

/** A card's Mermaid diagram, drawn above its details (SC-045). If it does not draw, the text shows instead. */
export function Diagram({ text }: { text?: string }) {
  const id = `mmd-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!text) return;
    let live = true;
    setFailed(false);
    loadMermaid().then((m) => m.render(id, text)).then((out) => live && setSvg(out.svg)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [text, id]);
  if (!text) return null;
  return (
    <figure className="card-diagram" aria-label="Diagram">
      {failed ? <pre>{text}</pre> : svg ? <div dangerouslySetInnerHTML={{ __html: svg }} /> : <p className="note">Drawing the diagram…</p>}
    </figure>
  );
}
