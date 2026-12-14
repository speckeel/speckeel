import { useState } from 'react';
import { active, call, type Ev, type Rec } from './api.ts';
import { AllFields, CardBody, DiffView, changeList } from './cards.tsx';
import { KindTag } from './kinds.tsx';
import { Feedback, loadStaged, remaining, stageOne } from './review.tsx';
import { Glossed, MapView } from './graph.tsx';
import { Chip, Failed, time, day, useLoad, useRows, verb } from './shared.tsx';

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
  const [comment, setComment] = useState('');
  const [tab, setTab] = useState<'card' | 'map'>(location.hash.includes('tab=map') ? 'map' : 'card');

  if (!rec.data) return <Failed error={rec.error} />;
  const r = rec.data;
  const titles = new Map((rows.data ?? []).map((x) => [x.id, x.title]));

  const act = async (op: string, input: Record<string, unknown>, done: string) => {
    setBusy(true);
    setNotice(undefined);
    try {
      await call(op, input);
      setNotice({ ok: true, text: done, next: op === 'review' });
      setTimeout(() => setNotice((n) => n?.text === done ? undefined : n), 4000);
      setRejecting(false);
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
  const editable = r.kind === 'RULE' && me.role === 'owner' && r.status !== 'superseded';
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
        <KindTag kind={r.kind} id={r.id} />
        <Chip status={r.status} />
        <span className="ver">version {r.version}</span>
      </p>
      <h1>{r.title}</h1>
      <p className="summary">{r.summary ? <Glossed text={r.summary} terms={terms} /> : <em>No summary yet. A record needs one before it can be reviewed.</em>}</p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'card'} onClick={() => setTab('card')}>Card</button>
        <button role="tab" aria-selected={tab === 'map'} onClick={() => setTab('map')}>Map</button>
      </div>
      {tab === 'map' ? <MapView id={r.id} /> : <>
        {r.explain && <p className="explain"><Glossed text={r.explain} terms={terms} /></p>}
        <CardBody r={r} picked={option} onPick={reviewable ? setOption : undefined} />
      </>}
      {r.status === 'rejected' && human && (
        <p className="callout">Sent back to the agent. <button className="quiet" disabled={busy} onClick={() => act('reopen', { id, version: r.version }, 'Reopened as a draft')}>Reopen as draft</button></p>
      )}
      {r.status === 'approved' && human && r.kind !== 'CR' && !rejecting && (
        <p className="callout">Approved. <button className="quiet" onClick={() => setRejecting('revisit')}>Changed my mind</button></p>
      )}
      {rejecting === 'revisit' && (
        <Feedback verb="Ask for a change" busy={busy} onCancel={() => setRejecting(false)}
          onSend={(tags, text) => act('comment', { id, text: text || tags.join(', '), revisit: true, tags }, 'The agent will propose a change')} />
      )}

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
              <span><b>{e.actor}</b> {e.type === 'comment' ? (e.data?.revisit ? 'changed their mind:' : 'said') : verb(e.type)}{e.data?.self_approved ? ' (self-approved, solo mode)' : ''}</span>
              {e.reason && e.reason !== e.data?.tags?.join(', ') && <q>{e.reason}</q>}
              {!!e.data?.tags?.length && <ul className="chips">{e.data.tags.map((t: string) => <li key={t}>{t}</li>)}</ul>}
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
        {r.approved_by && <>, approved by {r.approved_by}</>}.{' '}
        <a href={`#/r/${r.id}/raw`}>Raw</a>
        {editable && <> <a href={`#/r/${r.id}/edit`}>Edit rule</a></>}
      </p>

      {notice && (
        <p className={`toast ${notice.ok ? 'notice' : 'error'}${reviewable || submittable ? ' above' : ''}`} role="status" onClick={() => setNotice(undefined)}>
          {notice.text}
          {notice.next && nextCard && <> <a href="#/review">Back to deck</a> <a href={`#/r/${nextCard.id}`}>Next card</a></>}
        </p>
      )}

      {(reviewable || submittable) && (
        <div className="actions">
          {rejecting === 'reject' ? (
            <Feedback verb="Send back" busy={busy} onCancel={() => setRejecting(false)}
              onSend={(tags, text) => fromDeck ? stageBack('reject', { tags, comment: text })
                : act('review', { id, version: r.version, decision: 'reject', comment: text, tags }, 'Sent back')} />
          ) : fromDeck ? (
            <div className="row three">
              <button className="secondary" onClick={() => setRejecting('reject')}>Send back</button>
              <button className="secondary" onClick={() => stageBack('skip')}>Later</button>
              {r.kind === 'DEC'
                ? <button disabled={!picked} onClick={() => stageBack('approve', { option })}>{picked ? 'Decide' : 'Pick one'}</button>
                : <button onClick={() => stageBack('approve')}>Approve</button>}
            </div>
          ) : reviewable ? (
            <div className="row">
              <button className="secondary" onClick={() => setRejecting('reject')} disabled={busy}>Send back</button>
              {r.kind === 'DEC'
                ? <button disabled={busy || !picked} onClick={() => act('review', { id, version: r.version, decision: 'approve', option }, `Decided: ${picked!.label}`)}>
                    {picked ? 'Decide' : 'Pick an option'}
                  </button>
                : <button disabled={busy} onClick={() => act('review', { id, version: r.version, decision: 'approve' }, r.kind === 'CR' ? 'Change approved and applied' : 'Approved')}>
                    {r.kind === 'CR' ? 'Approve change' : 'Approve'}
                  </button>}
            </div>
          ) : (
            <button disabled={busy || !r.summary.trim()} onClick={() => act('submit', { id, version: r.version }, 'Sent for review')}>
              {r.summary.trim() ? 'Send for review' : 'Add a summary first'}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

const Chevron = () => <svg className="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;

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
          <h3>Version {e.from_version} to {e.to_version} ({e.type} by {e.actor}, {day(e.at)} {time(e.at)})</h3>
          <DiffView changes={changeList(e.data.changes)} />
        </section>
      ))}
      <h2>Event log</h2>
      <pre>{(events.data ?? []).map((e) => JSON.stringify(e)).join('\n')}</pre>
    </article>
  );
}

const NEW_RULE = { when: { kind: 'INV' }, effect: 'notify', message: 'Any change to an invariant notifies the owner' };

/** Owner-only RULE editing: drafts are edited in place, approved rules change through a change request. */
export function RuleEdit({ id }: { id?: string }) {
  const [rec] = useLoad(() => id ? call<Rec>('get', { id }) : Promise.resolve(undefined), [id]);
  if (id && !rec.data) return <Failed error={rec.error} />;
  return <RuleForm rec={rec.data} key={rec.data?.version} />;
}

function RuleForm({ rec }: { rec?: Rec }) {
  const [f, setF] = useState({ title: rec?.title ?? '', summary: rec?.summary ?? '', explain: rec?.explain ?? '', body: JSON.stringify(rec?.body ?? NEW_RULE, null, 2), reason: '' });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (active()!.role !== 'owner') return <p className="error">Only the owner edits rules.</p>;
  const approved = rec?.status === 'approved';
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const long = f.summary.length > 160 || (f.summary.match(/[.!?](\s|$)/g)?.length ?? 0) > 1;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    let body: Record<string, unknown>;
    try { body = JSON.parse(f.body); } catch { return setError('The rule body is not valid JSON.'); }
    const fields = { title: f.title, summary: f.summary, explain: f.explain, body };
    setBusy(true);
    try {
      let out: Rec;
      if (!rec) out = await call<Rec>('create', { kind: 'RULE', ...fields });
      else if (approved) {
        const diff = Object.fromEntries(Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((rec as any)[k])));
        if (!Object.keys(diff).length) throw new Error('Nothing changed.');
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
      <h1>{rec ? `Edit ${rec.id}` : 'New rule'}</h1>
      {approved && <p className="lede">This rule is approved, so saving creates a change request. The rule changes once it is approved.</p>}
      {rec?.status === 'in-review' && <p className="lede">Saving sends this rule back to draft.</p>}
      <label>Title<input value={f.title} onChange={set('title')} maxLength={80} required /></label>
      <label>Summary<textarea rows={2} value={f.summary} onChange={set('summary')} />
        <small className={long ? 'warn' : ''}>{long ? 'Keep it to one plain sentence.' : 'One plain sentence.'} {f.summary.length} characters</small></label>
      <label>Explain<textarea rows={3} value={f.explain} onChange={set('explain')} /></label>
      <label>Rule (when, effect, message)<textarea className="code" rows={10} value={f.body} onChange={set('body')} spellCheck={false} /></label>
      {approved && <label>Why change it?<input value={f.reason} onChange={set('reason')} required /></label>}
      <Failed error={error} />
      <button disabled={busy}>{approved ? 'Propose change' : rec ? 'Save' : 'Create draft'}</button>
    </form>
  );
}
