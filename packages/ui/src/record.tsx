import { useState } from 'react';
import { active, call, type Ev, type Rec } from './api.ts';
import { FlowDiagram, StateDiagram, fieldDiff } from './diagram.tsx';
import { Chip, Failed, KIND_LABEL, time, day, useLoad, useRows, verb } from './shared.tsx';

// Plain values read as prose; only nested structures fall back to JSON.
const show = (v: unknown) =>
  v === undefined ? <i>none</i> : typeof v === 'string' ? (v || <i>empty</i>) :
  Array.isArray(v) && v.every((x) => typeof x !== 'object') ? (v.length ? v.join(', ') : <i>empty list</i>) :
  typeof v !== 'object' || v === null ? String(v) : <pre>{JSON.stringify(v, null, 2)}</pre>;

/** An event's stored {field: [before, after]} as diff rows, body broken out by key. */
const changeList = (changes: Record<string, [unknown, unknown]> = {}) =>
  Object.entries(changes).flatMap(([field, [before, after]]) => fieldDiff({ [field]: before }, { [field]: after }));

export function DiffView({ changes }: { changes: { field: string; before: unknown; after: unknown }[] }) {
  return (
    <dl className="diff">
      {changes.map((c) => (
        <div key={c.field}>
          <dt>{c.field}</dt>
          <dd className="before"><span className="sr">Before: </span>{show(c.before)}</dd>
          <dd className="after"><span className="sr">After: </span>{show(c.after)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RecordView({ id }: { id: string }) {
  const me = active()!;
  const human = me.role === 'owner' || me.role === 'reviewer';
  const [rec, reloadRec] = useLoad(() => call<Rec>('get', { id }), [id]);
  const [events, reloadEvents] = useLoad(() => call<Ev[]>('events', { record: id }), [id]);
  const [rows] = useRows();
  const target = rec.data?.kind === 'CR' ? rec.data.body.target as string : undefined;
  const [tgt] = useLoad(() => target ? call<Rec>('get', { id: target }) : Promise.resolve(undefined), [target, rec.data?.status]);
  // Once a CR is applied the target already holds the new values; the apply-change event keeps the before/after.
  const applied = rec.data?.kind === 'CR' && rec.data.status === 'approved' ? target : undefined;
  const [applyEv] = useLoad(() => applied ? call<Ev[]>('events', { record: applied }) : Promise.resolve([]), [applied]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const [option, setOption] = useState<string>();
  const [rejecting, setRejecting] = useState(false);
  const [why, setWhy] = useState('');
  const [comment, setComment] = useState('');

  if (!rec.data) return <Failed error={rec.error} />;
  const r = rec.data;
  const titles = new Map((rows.data ?? []).map((x) => [x.id, x.title]));

  const act = async (op: string, input: Record<string, unknown>, done: string) => {
    setBusy(true);
    setNotice(undefined);
    try {
      await call(op, input);
      setNotice({ ok: true, text: done });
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
  const options: { id: string; label: string; pros: string[]; cons: string[] }[] = r.kind === 'DEC' ? r.body.options : [];
  const picked = options.find((o) => o.id === option);

  return (
    <article className="record">
      <p className="meta">
        <span>{KIND_LABEL[r.kind]?.replace(/s$/, '')} <span className="rid">{r.id}</span></span>
        <Chip status={r.status} />
        <span className="ver">version {r.version}</span>
      </p>
      <h1>{r.title}</h1>
      <p className="summary">{r.summary || <em>No summary yet. A record needs one before it can be reviewed.</em>}</p>
      {r.explain && <p className="explain">{r.explain}</p>}

      {r.kind === 'SM' && <figure className="figure"><StateDiagram body={r.body as any} /></figure>}
      {r.kind === 'FLOW' && <figure className="figure"><FlowDiagram body={r.body as any} /></figure>}
      {r.kind === 'DEC' && (
        <section aria-labelledby="dec-h">
          <h2 id="dec-h">{r.body.question}</h2>
          <div className="options" role={reviewable ? 'radiogroup' : undefined}>
            {options.map((o) => {
              const chosen = r.body.chosen === o.id && r.status === 'approved';
              return (
                <label key={o.id} className={`option${chosen ? ' chosen' : ''}${option === o.id ? ' picked' : ''}`}>
                  {reviewable && <input type="radio" name="option" value={o.id} checked={option === o.id} onChange={() => setOption(o.id)} />}
                  <span className="opt-label">{o.label}{chosen && <span className="chosen-mark">Chosen</span>}</span>
                  {!!o.pros.length && <ul className="pros">{o.pros.map((p) => <li key={p}>{p}</li>)}</ul>}
                  {!!o.cons.length && <ul className="cons">{o.cons.map((p) => <li key={p}>{p}</li>)}</ul>}
                </label>
              );
            })}
          </div>
          {r.body.reason && r.status === 'approved' && <p className="explain">Why: {r.body.reason}</p>}
          <p className="note">{r.body.reversible ? 'Can be changed later.' : 'Hard to reverse once made.'}</p>
        </section>
      )}
      {r.kind === 'CR' && (
        <section aria-labelledby="cr-h">
          <h2 id="cr-h">Changes to <a href={`#/r/${target}`}>{tgt.data?.title ?? target}</a></h2>
          {r.body.reason !== r.summary && <p className="explain">{r.body.reason}</p>}
          {applied ? <DiffView changes={changeList((applyEv.data ?? []).find((e) => e.data?.change_request === r.id)?.data.changes)} />
            : tgt.data && <DiffView changes={fieldDiff(tgt.data, r.body.diff)} />}
          {tgt.data && tgt.data.version !== r.body.base_version && r.status === 'in-review' &&
            <p className="error">{target} changed since this request was made (now version {tgt.data.version}); approving will be refused.</p>}
        </section>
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
              <span><b>{e.actor}</b> {e.type === 'comment' ? 'said' : verb(e.type)}{e.data?.self_approved ? ' (self-approved, solo mode)' : ''}</span>
              {e.reason && <q>{e.reason}</q>}
            </li>
          ))}
        </ul>
        <form className="comment" onSubmit={(e) => { e.preventDefault(); act('comment', { id, text: comment }, 'Comment added'); }}>
          <label className="sr" htmlFor="c">Comment</label>
          <textarea id="c" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" required />
          <button className="secondary" disabled={busy || !comment.trim()}>Comment</button>
        </form>
      </section>

      <details className="agent">
        <summary>Show agent detail</summary>
        <pre>{JSON.stringify(r.body, null, 2)}</pre>
      </details>

      <p className="foot">
        {r.source && <>Source {r.source}. </>}Created by {r.created_by}, last changed by {r.updated_by}
        {r.approved_by && <>, approved by {r.approved_by}</>}.{' '}
        <a href={`#/r/${r.id}/raw`}>Raw</a>
        {editable && <> <a href={`#/r/${r.id}/edit`}>Edit rule</a></>}
      </p>

      {notice && <p className={`toast ${notice.ok ? 'notice' : 'error'}${reviewable || submittable ? ' above' : ''}`} role="status" onClick={() => setNotice(undefined)}>{notice.text}</p>}

      {(reviewable || submittable) && (
        <div className="actions">
          {rejecting ? (
            <form className="reject" onSubmit={(e) => { e.preventDefault(); act('review', { id, version: r.version, decision: 'reject', comment: why }, 'Sent back'); }}>
              <label className="sr" htmlFor="why">Why send it back?</label>
              <textarea id="why" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why send it back? (optional)" autoFocus />
              <div className="row">
                <button type="button" className="secondary" onClick={() => setRejecting(false)}>Cancel</button>
                <button className="danger" disabled={busy}>Send back</button>
              </div>
            </form>
          ) : reviewable ? (
            <div className="row">
              <button className="secondary" onClick={() => setRejecting(true)} disabled={busy}>Send back</button>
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
