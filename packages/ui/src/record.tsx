import { useState } from 'react';
import { BuildPanel } from './build.tsx';
import { Diagram, WordingMarks, WordingPanel } from './wording.tsx';
import { active, call, type Ev, type Rec } from './api.ts';
import { track } from './track.ts';
import { AllFields, CardBody, DiffView, changeList } from './cards.tsx';
import { KindHelp } from './explain.tsx';
import { KIND, KindTag } from './kinds.tsx';
import { ShareImage } from './poster.tsx';
import { Feedback, loadStaged, remaining, stageOne } from './review.tsx';
import { Glossed, MapView } from './graph.tsx';
import { Discussion } from './discussion.tsx';
import { Chevron, Chip, Failed, PageHead, time, day, useLoad, useRows, verb, yoloMark } from './shared.tsx';

export function RecordView({ id }: { id: string }) {
  const me = active()!;
  const human = me.role === 'owner' || me.role === 'reviewer';
  const [rec, reloadRec] = useLoad(() => call<Rec>('get', { id }), [id]);
  const [events, reloadEvents] = useLoad(() => call<Ev[]>('events', { record: id }), [id]);
  const [rows] = useRows();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string; next?: boolean }>();
  const [option, setOption] = useState<string>();
  const [rejecting, setRejecting] = useState<false | 'reject' | 'revisit'>(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [comment, setComment] = useState('');
  const [why, setWhy] = useState('');
  const [tab, setTab] = useState<'card' | 'map'>(location.hash.includes('tab=map') ? 'map' : 'card');

  if (!rec.data) return <Failed error={rec.error} />;
  const r = rec.data;
  const titles = new Map((rows.data ?? []).map((x) => [x.id, x.title]));

  const act = async (op: string, input: Record<string, unknown>, done: string) => {
    setBusy(true);
    setNotice(undefined);
    try {
      await call(op, input);
      if (op === 'review' && (input.decision === 'approve' || input.decision === 'reject')) track('review', { decision: input.decision });
      else if (op === 'submit' || op === 'withdraw') track(op);
      setNotice({ ok: true, text: done, next: op === 'review' });
      setTimeout(() => setNotice((n) => n?.text === done ? undefined : n), 4000);
      setRejecting(false);
      setWithdrawing(false);
      setComment('');
      reloadRec();
      reloadEvents();
    } catch (e: any) {
      setNotice({ ok: false, text: e.reason ?? e.message });
    } finally {
      setBusy(false);
    }
  };

  const reviewable = human && r.status === 'in-review';
  const submittable = r.status === 'draft' && me.role !== 'reader' && (r.kind !== 'RULE' || me.role === 'owner');
  // The author or an owner can take a draft (or a card still in review) back. It stays in the history as rejected.
  const canWithdraw = (r.status === 'draft' || r.status === 'in-review') && me.role !== 'reader' && (me.role === 'owner' || r.created_by === me.id);
  const editable = r.kind === 'RULE' && me.role === 'owner';
  const options: { id: string; label: string }[] = r.kind === 'DEC' ? r.body.options : [];
  const picked = options.find((o) => o.id === option);
  // Opened from the deck: decisions stage into the deck and you land back on its next card.
  const fromDeck = reviewable && location.hash.includes('from=review');
  const inReview = (rows.data ?? []).filter((x) => x.status === 'in-review');
  const left = remaining(inReview, loadStaged()).length;
  const nextCard = inReview.find((x) => x.id !== id);
  const stageBack = (verdict: 'approve' | 'reject' | 'skip', extra = {}) => { stageOne(r, verdict, extra); location.hash = '#/review'; };
  const back = () => history.length > 1 ? history.back() : (location.hash = `#/k/${r.kind}`);
  const terms = (rows.data ?? []).filter((x) => x.kind === 'TERM' && x.id !== r.id && x.status !== 'rejected');

  return (
    <article className="record">
      {fromDeck
        ? <nav className="backbar" aria-label="Review deck"><a href="#/review"><Chevron />Back to deck</a><span>{left} left</span></nav>
        : <button className="quiet back" onClick={back}><Chevron />Back</button>}
      <p className="meta">
        <KindTag kind={r.kind} id={r.id} /><KindHelp kind={r.kind} />
        <Chip status={r.status} />
        <span className="ver">version {r.version}</span>
        <WordingMarks list={r.wording_requests} />
        {r.details_needed && <span className="details-needed" title="An agent fills in the details from the explanation">Details needed</span>}
        <ShareImage card={r} project={me.project.name} onDone={(text) => { setNotice({ ok: !/could not/i.test(text), text }); setTimeout(() => setNotice((n) => n?.text === text ? undefined : n), 4000); }} />
      </p>
      <h1>{r.title}</h1>
      <p className="summary">{r.summary ? <Glossed text={r.summary} terms={terms} /> : <em>No summary yet. A record needs one before it can be reviewed.</em>}</p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'card'} onClick={() => setTab('card')}>Card</button>
        <button role="tab" aria-selected={tab === 'map'} onClick={() => setTab('map')}>Map</button>
      </div>
      {tab === 'map' ? <MapView id={r.id} /> : <>
        {r.explain && <p className="explain"><Glossed text={r.explain} terms={terms} /></p>}
        <Diagram text={r.diagram} />
        <CardBody r={r} picked={option} onPick={reviewable ? setOption : undefined} />
      </>}
      {r.kind === 'DEC' && <Discussion r={r} onChange={() => { reloadRec(); reloadEvents(); }} />}
      {tab === 'card' && <Glossary items={r.glossary} />}
      {r.status === 'rejected' && human && (
        <p className="callout">Sent back to the agent. <button className="quiet" disabled={busy} onClick={() => act('reopen', { id, version: r.version }, 'Reopened as a draft')}>Reopen as draft</button></p>
      )}
      {r.status === 'approved' && r.approval?.yolo && <YoloApproval a={r.approval} />}
      {r.status === 'approved' && human && r.kind !== 'CR' && !rejecting && (
        <p className="callout">{r.approval?.yolo ? 'Not what you want?' : 'Approved.'} <button className="quiet" onClick={() => setRejecting('revisit')}>Changed my mind</button></p>
      )}
      {rejecting === 'revisit' && (
        <Feedback verb="Ask for a change" busy={busy} onCancel={() => setRejecting(false)}
          onSend={(tags, text, asks) => act('comment', { id, text: text || [...tags, ...asks].join(', '), revisit: true, tags, asks }, 'The agent will propose a change')} />
      )}

      <WordingPanel r={r} me={me} onChange={(text) => { setNotice({ ok: true, text }); setTimeout(() => setNotice((n) => n?.text === text ? undefined : n), 4000); reloadRec(); reloadEvents(); }} />

      {r.build && <BuildPanel id={r.id} version={r.version} b={r.build} role={me.role} onChange={() => { reloadRec(); reloadEvents(); }} />}

      {!!r.links.length && (
        <section aria-labelledby="links-h">
          <h2 id="links-h">Links</h2>
          <ul className="links">
            {r.links.map((l) => {
              const other = l.from === r.id ? l.to : l.from;
              return (
                <li key={`${l.from}${l.rel}${l.to}`}>
                  <span className="rel">{l.from === r.id ? l.rel : `${l.rel} (from)`}</span>
                  <a href={`#/r/${other}`}>{titles.get(other) ?? other}</a>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="hist-h">
        <h2 id="hist-h">History and comments</h2>
        <ul className="history">
          {(events.data ?? []).map((e) => (
            <li key={e.id} className={e.type}>
              <span className="when">{day(e.at)}, {time(e.at)}</span>
              <span><b>{e.actor}</b> {e.type === 'comment' ? (e.data?.revisit ? 'changed their mind:' : 'said') : verb(e.type)}{e.data?.self_approved ? ' (self-approved, solo mode)' : ''}{yoloMark(e.data)}</span>
              {e.reason && e.reason !== e.data?.tags?.join(', ') && <q>{e.reason}</q>}
              {!!e.data?.tags?.length && <ul className="chips">{e.data.tags.map((t: string) => <li key={t}>{t}</li>)}</ul>}
              {!!e.data?.asks?.length && <ul className="asked">{e.data.asks.map((q: string) => <li key={q}>{q}</li>)}</ul>}
            </li>
          ))}
        </ul>
        <form className="comment" onSubmit={(e) => { e.preventDefault(); act('comment', { id, text: comment }, 'Comment added'); }}>
          <label className="sr" htmlFor="c">Comment</label>
          <textarea id="c" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" required />
          <button className="secondary" disabled={busy || !comment.trim()}>Comment</button>
        </form>
      </section>

      <AllFields r={r} />

      <p className="foot">
        {r.source && <>Source {r.source}. </>}Created by {r.created_by}, last changed by {r.updated_by}
        {r.approved_by && <>, approved by {r.approved_by}{yoloMark(r.approval)}</>}.{' '}
        <a href={`#/r/${r.id}/raw`}>Raw</a>
        {editable && <> <a href={`#/rule/${r.id}`}>Edit rule</a></>}
      </p>

      {notice && (
        <p className={`toast ${notice.ok ? 'notice' : 'error'}${reviewable || submittable || canWithdraw ? ' above' : ''}`} role="status" onClick={() => setNotice(undefined)}>
          {notice.text}
          {notice.next && nextCard && <> <a href="#/review">Back to deck</a> <a href={`#/r/${nextCard.id}`}>Next card</a></>}
        </p>
      )}

      {(reviewable || submittable || canWithdraw) && (
        <div className="actions">
          {reviewable && r.kind === 'DEC' && picked && !withdrawing && !rejecting && (
            <label className="why">Why {picked.label}? (optional)
              <textarea rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="A reason is kept in the record with your choice" />
            </label>
          )}
          {withdrawing ? (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); act('withdraw', { id, version: r.version, reason: comment.trim() }, 'Withdrawn'); }}>
              <label>Why take this card back?<textarea value={comment} onChange={(e) => setComment(e.target.value)} required rows={3} /></label>
              <div className="row">
                <button type="button" className="secondary" onClick={() => { setWithdrawing(false); setComment(''); }}>Cancel</button>
                <button disabled={busy || !comment.trim()}>Withdraw</button>
              </div>
            </form>
          ) : rejecting === 'reject' ? (
            <Feedback verb="Send back" busy={busy} onCancel={() => setRejecting(false)}
              onSend={(tags, text, asks) => fromDeck ? stageBack('reject', { tags, comment: text, asks })
                : act('review', { id, version: r.version, decision: 'reject', comment: text, tags, asks }, 'Sent back')} />
          ) : fromDeck ? (
            <div className="row three">
              <button className="secondary" onClick={() => setRejecting('reject')}>Send back</button>
              <button className="secondary" onClick={() => stageBack('skip')}>Later</button>
              {r.kind === 'CONFLICT' ? <DecideOnChoice r={r} />
                : r.kind === 'DEC'
                ? <button disabled={!picked} onClick={() => stageBack('approve', { option, ...(why.trim() && { comment: why.trim() }) })}>{picked ? 'Decide' : 'Pick one'}</button>
                : <button onClick={() => stageBack('approve')}>Approve</button>}
            </div>
          ) : reviewable ? (
            <div className="row">
              {canWithdraw && <button className="secondary" disabled={busy} onClick={() => setWithdrawing(true)}>Withdraw</button>}
              <button className="secondary" onClick={() => setRejecting('reject')} disabled={busy}>Send back</button>
              {r.kind === 'CONFLICT' ? <DecideOnChoice r={r} />
                : r.kind === 'DEC'
                ? <button disabled={busy || !picked} onClick={() => act('review', { id, version: r.version, decision: 'approve', option, ...(why.trim() && { comment: why.trim() }) }, `Decided: ${picked!.label}`)}>
                    {picked ? 'Decide' : 'Pick an option'}
                  </button>
                : <button disabled={busy} onClick={() => act('review', { id, version: r.version, decision: 'approve' }, r.kind === 'CR' ? 'Change approved and applied' : 'Approved')}>
                    {r.kind === 'CR' ? 'Approve change' : 'Approve'}
                  </button>}
            </div>
          ) : submittable ? (
            <div className="row">
              {canWithdraw && <button type="button" className="secondary" disabled={busy} onClick={() => setWithdrawing(true)}>Withdraw</button>}
              <button disabled={busy || !r.summary.trim()} onClick={() => act('submit', { id, version: r.version }, 'Sent for review')}>
                {r.summary.trim() ? 'Send for review' : 'Add a summary first'}
              </button>
            </div>
          ) : (
            <div className="row">
              <button type="button" className="secondary" disabled={busy} onClick={() => setWithdrawing(true)}>Withdraw</button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/** INV-049: a card an agent approved says so at the top, with the agent's reason, so nobody takes it for one a person checked. */
export function YoloApproval({ a }: { a: NonNullable<Rec['approval']> }) {
  return (
    <div className="callout yolo-approval">
      <p><b>Approved by {a.by}{yoloMark(a)}</b><span className="when">{day(a.at)}, {time(a.at)}</span></p>
      {a.reason && <q>{a.reason}</q>}
    </div>
  );
}

/** Terms the reviewer asked about ("Need more info"), explained by the agent in plain words. */
export function Glossary({ items }: { items?: Rec['glossary'] }) {
  if (!items?.length) return null;
  return (
    <section className="glossary" aria-labelledby="gloss-h">
      <h2 id="gloss-h">Words explained</h2>
      <dl>{items.map((g) => <div key={g.term}><dt>{g.term}</dt><dd>{g.explanation}</dd></div>)}</dl>
    </section>
  );
}

export function Raw({ id }: { id: string }) {
  const [rec] = useLoad(() => call<Rec>('get', { id }), [id]);
  const [events] = useLoad(() => call<Ev[]>('events', { record: id }), [id]);
  if (!rec.data) return <Failed error={rec.error} />;
  const versions = (events.data ?? []).filter((e) => e.data?.changes);
  return (
    <article className="raw">
      <h1><a href={`#/r/${id}`}>{rec.data.title}</a>, raw</h1>
      <h2>Record</h2>
      <pre>{JSON.stringify(rec.data, null, 2)}</pre>
      <h2>Version changes</h2>
      {!versions.length && <p className="empty">No edits since it was created.</p>}
      {versions.map((e) => (
        <section key={e.id}>
          <h3>Version {e.from_version} to {e.to_version} ({e.type} by {e.actor}{yoloMark(e.data)}, {day(e.at)} {time(e.at)})</h3>
          <DiffView changes={changeList(e.data.changes)} />
        </section>
      ))}
      <h2>Event log</h2>
      <pre>{(events.data ?? []).map((e) => JSON.stringify(e)).join('\n')}</pre>
    </article>
  );
}

type When = { op?: string; kind?: string; status?: string; tag?: string; actor_role?: string; field?: string; equals?: unknown };
type RuleBody = { when: When; effect: 'refuse' | 'require-review' | 'notify'; message: string };
const NEW_RULE: RuleBody = { when: { kind: 'INV' }, effect: 'notify', message: '' };
const OPS = { create: 'drafts', update: 'edits', propose: 'proposes a change to', submit: 'sends for review', review: 'reviews', link: 'links' };
const STATUSES = { draft: 'a draft', 'in-review': 'in review', approved: 'approved', rejected: 'sent back' };
const ROLES = { agent: 'an agent', reviewer: 'a reviewer', owner: 'the owner', reader: 'a reader' };
export const EFFECTS = { refuse: ['Block it', 'The action fails with your message.'], 'require-review': ['Ask for a review', 'It goes to the deck even if it would not.'], notify: ['Just note it', 'It shows on the timeline.'] } as const;

/** Form fields to the strict rule body: empty choices are left out, "equals" is JSON when it parses, text otherwise. */
export function ruleBody(w: Record<keyof When, string>, effect: RuleBody['effect'], message: string): RuleBody {
  const when: When = {};
  for (const k of ['op', 'kind', 'status', 'tag', 'actor_role', 'field'] as const) if (w[k].trim()) when[k] = w[k].trim();
  if (when.field && w.equals.trim()) { try { when.equals = JSON.parse(w.equals); } catch { when.equals = w.equals.trim(); } }
  return { when, effect, message: message.trim() };
}

/** Owner-only RULE editing: drafts are edited in place, approved rules change through a change request. */
export function RuleEdit({ id }: { id?: string }) {
  const [rec] = useLoad(() => id ? call<Rec>('get', { id }) : Promise.resolve(undefined), [id]);
  if (id && !rec.data) return <Failed error={rec.error} />;
  return <RuleForm rec={rec.data} key={rec.data?.version} />;
}

function Pick({ label, value, set, options, any }: { label: string; value: string; set: (v: string) => void; options: Record<string, string>; any: string }) {
  return (
    <label>{label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">{any}</option>
        {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}

function RuleForm({ rec }: { rec?: Rec }) {
  const b: RuleBody = (rec?.body as RuleBody) ?? NEW_RULE;
  const str = (v: unknown) => v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  const [w, setW] = useState(Object.fromEntries((['op', 'kind', 'status', 'tag', 'actor_role', 'field', 'equals'] as const).map((k) => [k, str(b.when[k])])) as Record<keyof When, string>);
  const [effect, setEffect] = useState(b.effect);
  const [f, setF] = useState({ title: rec?.title ?? '', summary: rec?.summary ?? '', message: b.message, reason: '' });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (active()!.role !== 'owner') return <p className="error">Only the project owner edits rules.</p>;
  const approved = rec?.status === 'approved';
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const setWhen = (k: keyof When) => (v: string) => setW({ ...w, [k]: v });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    const body = ruleBody(w, effect, f.message);
    const fields = { title: f.title, summary: f.summary || f.message, body };
    setBusy(true);
    try {
      let out: Rec;
      if (!rec) out = await call<Rec>('create', { kind: 'RULE', ...fields });
      else if (approved) {
        const diff = Object.fromEntries(Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((rec as any)[k])));
        if (!Object.keys(diff).length) throw new Error('Nothing changed yet. Change a field, then propose.');
        out = await call<Rec>('propose', { id: rec.id, version: rec.version, diff, reason: f.reason });
      } else out = await call<Rec>('update', { id: rec.id, version: rec.version, ...fields });
      location.hash = `#/r/${out.id}`;
    } catch (err: any) {
      setError(err.reason ?? err.message);
      setBusy(false);
    }
  };

  return (
    <form className="stack edit" onSubmit={save}>
      <PageHead back={['#/project/settings', 'Project settings']} title={rec ? `Edit ${rec.title}` : 'New rule'}
        lede={approved ? 'This rule is approved, so saving proposes a change. It applies once approved.' : rec?.status === 'in-review' ? 'Saving sends this rule back to draft.' : 'Rules check what agents and people do, every time.'} />
      <label>Name<input name="title" value={f.title} onChange={set('title')} maxLength={80} required placeholder="Invariants need the owner…" autoComplete="off" /></label>
      <fieldset className="rule-part">
        <legend>When</legend>
        <Pick label="Someone" value={w.op} set={setWhen('op')} options={OPS} any="does anything to" />
        <Pick label="A card of kind" value={w.kind} set={setWhen('kind')} options={Object.fromEntries(Object.entries(KIND).map(([k, v]) => [k, v.name]))} any="any kind" />
        <details open={!!(w.status || w.tag || w.actor_role || w.field)}>
          <summary>Only if…</summary>
          <div className="stack">
            <Pick label="The card is" value={w.status} set={setWhen('status')} options={STATUSES} any="in any state" />
            <Pick label="Done by" value={w.actor_role} set={setWhen('actor_role')} options={ROLES} any="anyone" />
            <label>Tagged<input value={w.tag} onChange={(e) => setWhen('tag')(e.target.value)} placeholder="security…" autoComplete="off" spellCheck={false} /></label>
            <label>Field<input value={w.field} onChange={(e) => setWhen('field')(e.target.value)} placeholder="body.severity…" autoComplete="off" spellCheck={false} /><small>A path into the card. Empty: any.</small></label>
            {w.field && <label>Equals<input value={w.equals} onChange={(e) => setWhen('equals')(e.target.value)} placeholder="high…" autoComplete="off" spellCheck={false} /><small>Empty: the field just has to be there.</small></label>}
          </div>
        </details>
      </fieldset>
      <fieldset className="rule-part options">
        <legend>Then</legend>
        {Object.entries(EFFECTS).map(([k, [label, says]]) => (
          <label key={k} className={`option${effect === k ? ' picked' : ''}`}>
            <input type="radio" name="effect" checked={effect === k} onChange={() => setEffect(k as RuleBody['effect'])} />
            <span className="opt-label">{label}</span><small>{says}</small>
          </label>
        ))}
      </fieldset>
      <label>Message<input name="message" value={f.message} onChange={set('message')} required placeholder="Only the owner changes invariants…" autoComplete="off" /><small>What people and agents see when it fires.</small></label>
      {approved && <label>Why change it?<input value={f.reason} onChange={set('reason')} required autoComplete="off" /></label>}
      <Failed error={error} />
      <button disabled={busy}>{busy ? 'Saving…' : approved ? 'Propose change' : rec ? 'Save rule' : 'Create rule'}</button>
    </form>
  );
}

/** DEC-010: a conflict is decided on its choice card, so its page sends you there instead of offering Approve. */
function DecideOnChoice({ r }: { r: { id: string; conflict?: { choice: string | null } } }) {
  const choice = r.conflict?.choice;
  return choice
    ? <a className="button" href={`#/r/${choice}?from=review`}>Decide on {choice}</a>
    : <button disabled title="An agent files a choice card for this conflict">No choice card yet</button>;
}
