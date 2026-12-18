// The review deck: in-review cards one at a time. Swipe right to approve, left to send back, up for later.
// Decisions are staged in this browser (undo, change any of them) and only sent when you press Send.
import { useEffect, useRef, useState } from 'react';
import { active, call, type Rec, type Row } from './api.ts';
import { track } from './track.ts';
import { PartProgress } from './cards.tsx';
import { KindIcon, KindTag, hueStyle } from './kinds.tsx';
import { Chip, Failed, useLoad } from './shared.tsx';
import { Calm } from './tour.tsx';
import { Explainer, KindHelp, firstSighting } from './explain.tsx';
import { ListViews, ViewPick, loadView, saveView, type View } from './review-views.tsx';
import { WordingNote } from './wording.tsx';

export type Verdict = 'approve' | 'reject' | 'skip';
export type Staged = {
  id: string; version: number; kind: string; title: string; verdict: Verdict;
  option?: string; tags?: string[]; comment?: string; asks?: string[]; error?: string; rule?: string;
};

/** Choice cards (DEC) are decided with a pick; a conflict is decided on its choice card (DEC-010). Neither has a plain Approve. */
export const picks = (kind: string) => kind === 'DEC' || kind === 'CONFLICT';
/** A plain approval of a conflict card: never sendable, its choice card decides it. */
export const stuck = (d: Staged) => d.verdict === 'approve' && d.kind === 'CONFLICT';
/** A failed send in plain words, with where to go next (SM-006: back to the summary with those errors). */
export function failure(d: Staged): { text: string; open?: { href: string; label: string } } {
  const choice = d.error?.match(/\bDEC-\d+\b/)?.[0];
  switch (d.rule) {
    case 'decide-on-choice': return { text: 'A conflict is settled on its choice card, not by approving the conflict itself.', open: { href: `#/r/${choice ?? d.id}?from=review`, label: choice ? `Decide on ${choice}` : 'Open the card' } };
    case 'decision-needs-option': return { text: 'Pick one of the options first.', open: { href: `#/r/${d.id}?from=review`, label: 'Pick an option' } };
    case 'stale-version': case 'not-in-review': return { text: 'This card changed since you looked at it. Open it again before deciding.', open: { href: `#/r/${d.id}?from=review`, label: 'Open the card' } };
    case 'internal': return { text: 'Something went wrong on our side and this card was not saved. Press Send to try again.' };
    default: return { text: d.error ?? 'Not saved.', open: { href: `#/r/${d.id}?from=review`, label: 'Open the card' } };
  }
}

// Pure staging rules, kept apart from the screen so they can be tested.
export const stage = (list: Staged[], d: Staged) => [...list.filter((x) => x.id !== d.id), d];
export const unstage = (list: Staged[], id: string) => list.filter((x) => x.id !== id);
export const undo = (list: Staged[]) => list.slice(0, -1);
/** Cards still to look at, in queue order. */
export const remaining = (rows: Row[], list: Staged[]) => rows.filter((r) => !list.some((d) => d.id === r.id));
/** Drops decisions on cards that left review or changed since they were staged: those need a fresh look. */
export const fresh = (list: Staged[], rows: Row[]) => list.filter((d) => rows.some((r) => r.id === d.id && r.version === d.version));
export const tally = (list: Staged[]) => ({
  approve: list.filter((d) => d.verdict === 'approve').length,
  reject: list.filter((d) => d.verdict === 'reject').length,
  skip: list.filter((d) => d.verdict === 'skip').length,
});

export const NEED_INFO = 'Need more info';
export const PRESETS = ['Too vague', 'Wrong', 'Split this up', 'Missing a case', 'Confusing words', NEED_INFO, 'Duplicate', 'Not now (later)'];
/** One ask per line, blanks dropped: "What is OIDC?" */
export const splitAsks = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 10);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const buzz = () => navigator.vibrate?.(12);

/**
 * Preset reasons plus an optional note. Used by the deck, the record page and "changed my mind".
 * "Need more info" opens a box for what to explain (one per line); the agent answers in the card's glossary.
 */
export function Feedback({ verb, busy, onSend, onCancel, initial }: {
  verb: string; busy?: boolean; onSend: (tags: string[], text: string, asks: string[]) => void; onCancel: () => void; initial?: Staged;
}) {
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [text, setText] = useState(initial?.comment ?? '');
  const [askText, setAskText] = useState((initial?.asks ?? []).join('\n'));
  const flip = (t: string) => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]);
  const needInfo = tags.includes(NEED_INFO);
  const asks = needInfo ? splitAsks(askText) : [];
  return (
    <form className="feedback" onSubmit={(e) => { e.preventDefault(); onSend(tags, text.trim(), asks); }}>
      <fieldset>
        <legend>What should the agent fix?</legend>
        <div className="presets">
          {PRESETS.map((t) => (
            <label key={t} className="preset"><input type="checkbox" checked={tags.includes(t)} onChange={() => flip(t)} />{t}</label>
          ))}
        </div>
      </fieldset>
      {needInfo && (
        <label className="asks">What should the agent explain?
          <textarea rows={2} value={askText} onChange={(e) => setAskText(e.target.value)} placeholder={'What is OIDC?\nWhat does "idempotent" mean here?'} autoFocus />
          <small>One per line. The agent adds a plain explanation to the card, under Words explained.</small>
        </label>
      )}
      <label className="sr" htmlFor="fb-text">Anything else</label>
      <textarea id="fb-text" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Anything else? (optional)" />
      <div className="row">
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
        <button className="danger" disabled={busy || (!tags.length && !text.trim()) || (needInfo && !asks.length && !text.trim())}>{verb}</button>
      </div>
    </form>
  );
}

/** A modal bottom sheet on the native dialog element: focus trap and Escape for free. */
export function Sheet({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="sheet" aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }}>{children}</dialog>;
}

const KEY = () => `speckeel.deck.${active()!.project.id}.${active()!.id}`;
/** Last queue for this project, so coming back from a card paints the list before the network answers. */
const queues = new Map<string, Row[]>();
/** The staged decisions, shared by the deck and a record opened from it. */
export const loadStaged = (): Staged[] => JSON.parse(localStorage.getItem(KEY()) ?? '[]');
export const saveStaged = (l: Staged[]) => localStorage.setItem(KEY(), JSON.stringify(l));
export const stageOne = (r: Pick<Row, 'id' | 'version' | 'kind' | 'title'>, verdict: Verdict, extra: Partial<Staged> = {}) => {
  buzz();
  saveStaged(stage(loadStaged(), { id: r.id, version: r.version, kind: r.kind, title: r.title, verdict, ...extra }));
};
const MARK: Record<Verdict, string> = { approve: 'Approve', reject: 'Send back', skip: 'Later' };

export function Deck() {
  const project = active()?.project.id ?? '';
  const [rows, reload] = useLoad(() => call<Row[]>('find', { status: 'in-review', order: 'leaves', limit: 2000 }), []);
  if (rows.data) queues.set(project, rows.data);
  const data = rows.data ?? queues.get(project);
  const [list, setList] = useState<Staged[]>(loadStaged);
  const [feedbackFor, setFeedbackFor] = useState<Row>();
  const [phase, setPhase] = useState<'deck' | 'summary' | 'sending' | 'done'>('deck');
  const [sent, setSent] = useState<ReturnType<typeof tally>>();
  const [view, setView] = useState<View>(loadView);
  const pickView = (v: View) => { setView(v); saveView(v); if (v === 'swipe') scrollTo(0, 0); };
  const save = (l: Staged[]) => { setList(l); saveStaged(l); };

  // Once the queue is known, forget decisions on cards that moved on without us.
  // An approval staged on a conflict cannot save (DEC-010): show it as not saved, with the way to its choice card, before sending.
  useEffect(() => { if (rows.data) save(fresh(list, rows.data).map((d) => stuck(d) && !d.error ? { ...d, error: 'A conflict is decided on its choice card', rule: 'decide-on-choice' } : d)); }, [rows.data]);

  const left = data ? remaining(data, list) : [];
  const current = left[0];
  // The first card of a kind this browser has not seen: explain the kind once, before deciding.
  const [explain, setExplain] = useState<string>();
  useEffect(() => { if (current && phase === 'deck' && view === 'swipe' && firstSighting(current.kind)) setExplain(current.kind); }, [current?.kind, phase, view]);
  const decide = (r: Row, verdict: Verdict, extra: Partial<Staged> = {}) => {
    buzz();
    save(stage(list, { id: r.id, version: r.version, kind: r.kind, title: r.title, verdict, ...extra }));
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (phase !== 'deck' || view !== 'swipe' || feedbackFor || explain || (e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); save(undo(list)); return; }
      if (!current) return;
      if (e.key === 'ArrowRight' && !picks(current.kind)) decide(current, 'approve');
      else if (e.key === 'ArrowLeft') setFeedbackFor(current);
      else if (e.key === 'ArrowUp') decide(current, 'skip');
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  if (!data) return <Failed error={rows.error} />;
  const total = data.length;
  const t = tally(list);
  const sendable = list.filter((d) => d.verdict !== 'skip' && !stuck(d));

  const send = async () => {
    setPhase('sending');
    let l = list;
    for (const d of sendable) {
      try {
        await call('review', d.verdict === 'approve'
          ? { id: d.id, version: d.version, decision: 'approve', option: d.option, ...(d.comment && { comment: d.comment }) }
          : { id: d.id, version: d.version, decision: 'reject', comment: d.comment ?? '', tags: d.tags ?? [], ...(d.asks?.length && { asks: d.asks }) });
        l = unstage(l, d.id);
      } catch (e: any) {
        l = stage(l, { ...d, error: e.reason ?? e.message, rule: e.rule });
      }
      save(l);
    }
    const failed = l.filter((d) => d.error);
    const sentTally = tally(sendable.filter((d) => !failed.some((f) => f.id === d.id)));
    if (sentTally.approve || sentTally.reject) track('review-sent', { approved: String(sentTally.approve), sent_back: String(sentTally.reject) });
    setSent({ ...sentTally, skip: 0 });
    if (!failed.length) save([]); // skipped cards come back next time
    reload();
    setPhase(failed.length ? 'summary' : 'done');
  };

  if (phase === 'done' && sent && rows.data) return (
    <section className="deck-done">
      <Calm sailing />
      <h1>Sent</h1>
      <p className="tally"><span className="t-yes">{sent.approve} approved</span> <span className="t-no">{sent.reject} sent back</span></p>
      <p className="lede">Agents see what you sent back the next time they start a task.</p>
      <p className="row"><a className="button" href="#/">Home</a>{!!remaining(rows.data, []).length && <button className="secondary" onClick={() => setPhase('deck')}>Keep reviewing</button>}</p>
    </section>
  );

  const sendBackSheet = feedbackFor && (
    <Sheet label="Send back" onClose={() => setFeedbackFor(undefined)}>
      <p className="sheet-title"><KindTag kind={feedbackFor.kind} /> {feedbackFor.title}</p>
      <Feedback verb="Send back" onCancel={() => setFeedbackFor(undefined)} initial={list.find((d) => d.id === feedbackFor.id && d.verdict === 'reject')}
        onSend={(tags, comment, asks) => { decide(feedbackFor, 'reject', { tags, comment, asks }); setFeedbackFor(undefined); }} />
    </Sheet>
  );

  // List and table: the same queue and staged decisions, all cards at once, with search and filters.
  if (phase === 'deck' && view !== 'swipe' && total) return (
    <section className="review-list" aria-label="Review list">
      <div className="deck-top list-top">
        <h1>Review</h1>
        <span className="count">{list.length} of {total} decided</span>
        <ViewPick view={view} onPick={pickView} />
      </div>
      <ListViews view={view} rows={data} list={list} onSendBack={setFeedbackFor}
        onDecide={(r, v) => decide(r, v)} onUndecide={(id) => save(unstage(list, id))} />
      {!!list.length && <button className="send-bar sticky" onClick={() => setPhase('summary')}>Review and send {sendable.length || ''}</button>}
      {sendBackSheet}
    </section>
  );

  if (phase !== 'deck' || !current) return (
    <section className="deck-summary">
      {!total && !list.length ? (
        <div className="empty-state"><Calm /><h1>All caught up</h1><p className="lede">Nothing is waiting for review. Agents send cards here when they are ready.</p><a className="button" href="#/">Home</a></div>
      ) : (
        <>
          <h1>{sendable.length ? `Send ${sendable.length} ${sendable.length === 1 ? 'review' : 'reviews'}?` : 'Nothing to send yet'}</h1>
          <p className="tally"><span className="t-yes">{t.approve} approved</span> <span className="t-no">{t.reject} sent back</span> <span className="t-later">{t.skip} for later</span></p>
          <p className="lede">Tap any card to change your mind before sending.</p>
          <Trail list={list} onPick={(id) => { save(unstage(list, id)); setPhase('deck'); }} long />
          <div className="actions"><div className="row">
            {(current || view !== 'swipe') && <button className="secondary" onClick={() => setPhase('deck')}>Back to cards</button>}
            <button disabled={!sendable.length || phase === 'sending'} onClick={send}>
              {phase === 'sending' ? 'Sending' : `Send ${sendable.length || ''}`.trim()}
            </button>
          </div></div>
        </>
      )}
    </section>
  );

  const next = left[1];
  return (
    <section className="deck" aria-label="Review deck">
      <div className="deck-top">
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={list.length} aria-label="Reviewed">
          <span style={{ width: `${(100 * list.length) / Math.max(1, total)}%` }} />
        </div>
        <span className="count">{list.length + 1} of {total}</span>
        <button className="quiet" disabled={!list.length} onClick={() => save(undo(list))}>Undo</button>
        <ViewPick view={view} onPick={pickView} compact />
      </div>
      <div className="pile">
        {next && <div className="card behind" style={hueStyle(next.kind)} aria-hidden="true"><CardHead row={next} /></div>}
        <SwipeCard key={current.id} row={current} onVerdict={(v) => v === 'reject' ? setFeedbackFor(current) : decide(current, v)} />
      </div>
      <div className="deck-buttons">
        <button className="round no" onClick={() => setFeedbackFor(current)} aria-label="Send back"><Glyph d="M15 6l-6 6 6 6" /><span>Send back</span></button>
        <button className="round later" onClick={() => decide(current, 'skip')} aria-label="Later"><Glyph d="M6 15l6-6 6 6" /><span>Later</span></button>
        {picks(current.kind)
          ? <a className="button round yes" href={`#/r/${current.id}?from=review`} aria-label="Decide in the details"><Glyph d="M5 12.5l4.5 4.5L19 7.5" /><span>Decide</span></a>
          : <button className="round yes" onClick={() => decide(current, 'approve')} aria-label={current.kind === 'MOD' ? "Approve this module's outline" : 'Approve'}><Glyph d="M5 12.5l4.5 4.5L19 7.5" /><span>{current.kind === 'MOD' ? 'Approve outline' : 'Approve'}</span></button>}
      </div>
      {!!list.length && (
        <>
          <Trail list={list} onPick={(id) => save(unstage(list, id))} />
          <button className="send-bar" onClick={() => setPhase('summary')}>Review and send {sendable.length || ''}</button>
        </>
      )}
      {explain && <Explainer kind={explain} onClose={() => setExplain(undefined)} />}
      {sendBackSheet}
    </section>
  );
}

const Glyph = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

/** A card that did not save: why, in plain words, and what to do about it. */
function Failure({ d, onTakeBack }: { d: Staged; onTakeBack: () => void }) {
  const f = failure(d);
  return (
    <div className="failure" role="alert">
      <p><b>Not saved.</b> {f.text}</p>
      <p className="row">
        {f.open && <a className="button small" href={f.open.href}>{f.open.label}</a>}
        <button className="small secondary" onClick={onTakeBack}>Take it back</button>
      </p>
    </div>
  );
}

/** Decisions so far, newest last; tap one to take it back and look again. */
function Trail({ list, onPick, long }: { list: Staged[]; onPick: (id: string) => void; long?: boolean }) {
  return (
    <ol className={`trail${long ? ' long' : ''}`} aria-label="Your decisions">
      {list.map((d) => (
        <li key={d.id}>
          <button className={`v-${d.verdict}${d.error ? ' failed' : ''}`} onClick={() => onPick(d.id)} aria-label={`${MARK[d.verdict]}: ${d.title}. Change`}>
            <KindIcon kind={d.kind} size="s" />
            <span className="t-title">{d.title}</span>
            <span className="t-mark">{d.error ? 'Not saved' : MARK[d.verdict]}</span>
            {long && !!(d.tags?.length || d.comment || d.asks?.length) && <span className="t-why">{[...(d.tags ?? []).map((t) => t === NEED_INFO && d.asks?.length ? `${t}: ${d.asks.join('; ')}` : t), d.comment].filter(Boolean).join(', ')}</span>}
          </button>
          {d.error && <Failure d={d} onTakeBack={() => onPick(d.id)} />}
        </li>
      ))}
    </ol>
  );
}

const CardHead = ({ row }: { row: Row }) => (
  <header className="card-head">
    <span className="card-meta"><KindTag kind={row.kind} id={row.id} /><KindHelp kind={row.kind} /><Chip status={row.status} /></span>
    <h2>{row.title}</h2>
    {row.summary && <p className="summary">{row.summary}</p>}
    <WordingNote row={row} />
  </header>
);

const ModInside = ({ id }: { id: string }) => {
  const [r] = useLoad(() => call<Rec & { children?: Record<string, number> }>('get', { id }), [id]);
  return r.data?.children ? <PartProgress c={r.data.children} /> : null;
};

const T = 96; // px past which a drag counts as a swipe

/** Only what you need to decide: kind, title, the one-line summary, and a way into the details. Swipe from anywhere. */
function SwipeCard({ row, onVerdict }: { row: Row; onVerdict: (v: Verdict) => void }) {
  const [drag, setDrag] = useState({ x: 0, y: 0, on: false });
  const [leaving, setLeaving] = useState<Verdict>();
  const start = useRef<{ x: number; y: number }>(undefined);
  const dec = picks(row.kind);
  const details = `#/r/${row.id}?from=review`;

  const fling = (v: Verdict) => {
    setLeaving(v);
    setTimeout(() => onVerdict(v), reduced() ? 0 : 230);
  };
  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('a, button') || e.button > 0) return;
    start.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!start.current) return;
    setDrag({ x: e.clientX - start.current.x, y: Math.min(0, e.clientY - start.current.y), on: true });
  };
  const up = () => {
    if (!start.current) return;
    start.current = undefined;
    const { x, y } = drag;
    setDrag({ x: 0, y: 0, on: false });
    if (Math.hypot(x, y) < 6) location.hash = details; // a tap opens the details
    else if (x > T && !dec) fling('approve');
    else if (x < -T) onVerdict('reject');
    else if (y < -T && Math.abs(x) < T) fling('skip');
  };
  const p = (n: number) => Math.max(0, Math.min(1, n / T));
  const style = leaving ? hueStyle(row.kind) : {
    ...hueStyle(row.kind),
    transform: `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x / 18}deg)`,
    transition: drag.on ? 'none' : undefined,
  };

  return (
    <article className={`card top${leaving ? ` leaving-${leaving}` : ''}`} style={style}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = undefined; setDrag({ x: 0, y: 0, on: false }); }}>
      <span className="stamp yes" style={{ opacity: dec ? 0 : p(drag.x) }} aria-hidden="true">Approve</span>
      <span className="stamp no" style={{ opacity: p(-drag.x) }} aria-hidden="true">Send back</span>
      <span className="stamp later" style={{ opacity: p(-drag.y) * (Math.abs(drag.x) < T ? 1 : 0) }} aria-hidden="true">Later</span>
      <CardHead row={row} />
      {row.kind === 'MOD' && <ModInside id={row.id} />}
      <div className="card-foot">
        {dec && <p className="note">A choice: open the details to pick an option.</p>}
        <a className="button secondary open-details" href={details}>Open details</a>
      </div>
    </article>
  );
}
