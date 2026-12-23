import { useEffect, useState } from 'react';
import { active, call, type Rec } from './api.ts';
import { day, time, useLoad, yoloMark } from './shared.tsx';

/** MOD-010: the discussion on a choice card. Proposals never change the card; only accepting one decides it. */
type Assignment = { id: number; record: string; assigned_by: string; assignee: string; level: 'propose' | 'approve'; note: string; status: string; created_at: string };
type Proposal = {
  id: number; record: string; author: string; author_role: string | null; option: string; reason: string; revision: number; status: string; created_at: string; updated_at: string;
  revisions: { revision: number; option: string; reason: string; created_at: string }[];
};
type Reply = { id: number; author: string; author_role: string | null; text: string; proposal_revision: number | null; history: { text: string; at: string }[]; created_at: string; edited_at: string | null };
type Thread = { id: number; proposal: number | null; option: string | null; replies: Reply[] };
type Disc = { record: string; assignments: Assignment[]; proposals: Proposal[]; threads: Thread[] };

const who = (name: string, role: string | null) => <><b>{name}</b>{role === 'agent' ? <span className="who-tag">agent</span> : role === 'reader' ? <span className="who-tag">reader</span> : null}</>;
const when = (at: string) => `${day(at)}, ${time(at)}`;

export function Discussion({ r, onChange }: { r: Rec; onChange: () => void }) {
  const me = active()!;
  const human = me.role === 'owner' || me.role === 'reviewer';
  const [d, reload] = useLoad(() => call<Disc>('discussion', { id: r.id }), [r.id, r.version]);
  const [people] = useLoad(() => me.role === 'owner' ? call<{ id: string; role: string }[]>('identities') : Promise.resolve([]), [me.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [form, setForm] = useState<null | 'assign' | 'propose' | { revise: number } | { reply: { proposal?: number; option?: string } } | { edit: number } | { accept: number }>(null);
  const [text, setText] = useState('');
  const [option, setOption] = useState('');
  const [assignee, setAssignee] = useState('');
  const [level, setLevel] = useState<'propose' | 'approve'>('propose');
  const [open, setOpen] = useState<Record<number, boolean>>({});

  useEffect(() => { call('discussion_seen', { id: r.id }).catch(() => {}); }, [r.id]);

  if (!d.data) return d.error ? <p className="empty">{d.error}</p> : null;
  const { assignments, proposals, threads } = d.data;
  const options: { id: string; label: string }[] = r.body.options ?? [];
  const label = (id: string | null) => options.find((o) => o.id === id)?.label ?? id ?? '';
  const inReview = r.status === 'in-review';
  const mine = assignments.find((a) => a.assignee === me.id && (a.status === 'open' || a.status === 'proposed'));
  const canPropose = inReview && (human || !!mine) && !proposals.some((p) => p.author === me.id && p.status === 'open');
  const canAccept = inReview && (human || mine?.level === 'approve');
  const canAssign = inReview && human;
  const canReply = inReview && (human || !!mine);
  const empty = !assignments.length && !proposals.length && !threads.length;

  const run = async (op: string, input: Record<string, unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await call(op, input);
      setForm(null); setText(''); setOption(''); setAssignee('');
      reload();
      if (op === 'accept_proposal') onChange();
    } catch (e: any) {
      setError(e.reason ?? e.message);
    } finally {
      setBusy(false);
    }
  };
  const start = (f: typeof form, t = '', o = '') => { setForm(f); setText(t); setOption(o); setError(undefined); };

  const threadOf = (q: { proposal?: number; option?: string }) => threads.find((t) => q.proposal !== undefined ? t.proposal === q.proposal : t.option === q.option && t.proposal === null);
  const replies = (on: { proposal?: number; option?: string }) => {
    const t = threadOf(on);
    const writing = form && typeof form === 'object' && 'reply' in form && form.reply.proposal === on.proposal && form.reply.option === on.option;
    return (
      <div className="replies">
        {t?.replies.map((x) => (
          <div key={x.id} className="reply">
            <p className="by">{who(x.author, x.author_role)} <span className="when">{when(x.created_at)}{x.edited_at && <> · edited {when(x.edited_at)}</>}</span>
              {x.author === me.id && <button className="quiet small" onClick={() => start({ edit: x.id }, x.text)}>Edit</button>}</p>
            {form && typeof form === 'object' && 'edit' in form && form.edit === x.id
              ? <TextForm label="Edit reply" text={text} setText={setText} busy={busy} onCancel={() => setForm(null)} onSend={() => run('reply_edit', { reply: x.id, text })} verb="Save" />
              : <p>{x.text}</p>}
          </div>
        ))}
        {writing
          ? <TextForm label="Reply" text={text} setText={setText} busy={busy} onCancel={() => setForm(null)} onSend={() => run('reply', { id: r.id, text, ...on })} verb="Reply" />
          : canReply && <button className="quiet small" onClick={() => start({ reply: on })}>Reply</button>}
      </div>
    );
  };

  return (
    <section className="discussion" aria-labelledby="disc-h">
      <h2 id="disc-h">Discussion</h2>
      {r.status === 'approved' && r.approval?.decision && (
        <p className="by decided">Decided: <b className="opt">{label(r.approval.decision.chosen)}</b>. Approved by {r.approval.decision.accepted_by}{yoloMark(r.approval)}
          {r.approval.decision.proposed_by && <>, proposed by {r.approval.decision.proposed_by}</>}.</p>
      )}
      {empty && <p className="empty">{inReview ? 'No proposals yet. Ask someone to propose an option, or propose one yourself.' : 'Nobody discussed this choice.'}</p>}

      {!!assignments.length && (
        <ul className="assignments">
          {assignments.map((a) => (
            <li key={a.id} className={a.status}>
              <span>{a.assigned_by} asked <b>{a.assignee}</b> to {a.level === 'approve' ? 'propose and approve' : 'propose'}</span>
              <span className="state">{a.status}</span>
              {a.note && <q>{a.note}</q>}
              {a.status === 'open' && (a.assigned_by === me.id || me.role === 'owner') && <button className="quiet small" disabled={busy} onClick={() => run('assignment_cancel', { assignment: a.id })}>Cancel</button>}
            </li>
          ))}
        </ul>
      )}

      {proposals.map((p) => (
        <article key={p.id} className={`proposal ${p.status}`}>
          <p className="by">{who(p.author, p.author_role)} proposes <b className="opt">{label(p.option)}</b>
            <span className="when">{p.revision > 1 ? `revision ${p.revision}, ` : ''}{when(p.updated_at)}</span>
            {p.status !== 'open' && <span className="state">{p.status}</span>}</p>
          {(p.status === 'open' || open[p.id]) && <p className="reason">{p.reason}</p>}
          {p.status !== 'open' && <button className="quiet small" onClick={() => setOpen({ ...open, [p.id]: !open[p.id] })}>{open[p.id] ? 'Fold' : 'Show reason'}</button>}
          {p.revisions.length > 1 && (
            <details className="revisions"><summary>Earlier revisions</summary>
              <ol>{p.revisions.slice(0, -1).map((v) => <li key={v.revision}><b>{label(v.option)}</b>: {v.reason} <span className="when">{when(v.created_at)}</span></li>)}</ol>
            </details>
          )}
          {p.status === 'open' && (
            <div className="row">
              {p.author === me.id && <>
                <button className="quiet small" onClick={() => start({ revise: p.id }, p.reason, p.option)}>Revise</button>
                <button className="quiet small" disabled={busy} onClick={() => run('proposal_withdraw', { proposal: p.id })}>Withdraw</button>
              </>}
              {canAccept && <button className="small" onClick={() => start({ accept: p.id })}>Accept</button>}
            </div>
          )}
          {form && typeof form === 'object' && 'revise' in form && form.revise === p.id && (
            <OptionForm options={options} option={option} setOption={setOption} text={text} setText={setText} busy={busy} verb="Save revision"
              onCancel={() => setForm(null)} onSend={() => run('proposal_revise', { proposal: p.id, option, reason: text })} />
          )}
          {form && typeof form === 'object' && 'accept' in form && form.accept === p.id && (
            <TextForm label={`Accept ${label(p.option)}: a one-line summary for the record (optional)`} text={text} setText={setText} busy={busy} optional verb="Accept and decide"
              onCancel={() => setForm(null)} onSend={() => run('accept_proposal', { proposal: p.id, version: r.version, ...(text.trim() && { summary: text.trim() }) })} />
          )}
          {replies({ proposal: p.id })}
        </article>
      ))}

      {threads.filter((t) => t.proposal === null && t.option).map((t) => (
        <article key={t.id} className="proposal option-thread">
          <p className="by">About <b className="opt">{label(t.option)}</b></p>
          {replies({ option: t.option! })}
        </article>
      ))}

      {form === 'assign' && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run('assign', { id: r.id, assignee: assignee.trim(), level, ...(text.trim() && { note: text.trim() }) }); }}>
          <label>Who?<input list="disc-people" value={assignee} onChange={(e) => setAssignee(e.target.value)} required /></label>
          <datalist id="disc-people">{(people.data ?? []).filter((p) => p.id !== me.id && p.role !== 'reader').map((p) => <option key={p.id} value={p.id}>{p.role}</option>)}</datalist>
          <label>Asked to<select value={level} onChange={(e) => setLevel(e.target.value as 'propose' | 'approve')}>
            <option value="propose">Propose an option</option><option value="approve">Propose and approve</option>
          </select></label>
          <label>Note (optional)<textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></label>
          {error && <p className="error">{error}</p>}
          <div className="row"><button type="button" className="secondary" onClick={() => setForm(null)}>Cancel</button><button disabled={busy || !assignee.trim()}>Ask</button></div>
        </form>
      )}
      {form === 'propose' && (
        <OptionForm options={options} option={option} setOption={setOption} text={text} setText={setText} busy={busy} verb="Propose"
          onCancel={() => setForm(null)} onSend={() => run('propose_option', { id: r.id, option, reason: text })} />
      )}
      {error && form !== 'assign' && <p className="error">{error}</p>}
      {!form && (canAssign || canPropose || canReply) && (
        <div className="row">
          {canAssign && <button className="secondary small" onClick={() => start('assign')}>Ask someone</button>}
          {canPropose && <button className="secondary small" onClick={() => start('propose')}>Propose an option</button>}
          {canReply && options.map((o) => !threadOf({ option: o.id }) && <button key={o.id} className="quiet small" onClick={() => start({ reply: { option: o.id } })}>Discuss {o.label}</button>)}
        </div>
      )}
      {form && typeof form === 'object' && 'reply' in form && form.reply.option && !threadOf({ option: form.reply.option }) && (
        <TextForm label={`About ${label(form.reply.option)}`} text={text} setText={setText} busy={busy} onCancel={() => setForm(null)} verb="Reply"
          onSend={() => run('reply', { id: r.id, text, option: (form as any).reply.option })} />
      )}
    </section>
  );
}

function TextForm({ label, text, setText, busy, onSend, onCancel, verb, optional }: { label: string; text: string; setText: (t: string) => void; busy: boolean; onSend: () => void; onCancel: () => void; verb: string; optional?: boolean }) {
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
      <label>{label}<textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} required={!optional} /></label>
      <div className="row"><button type="button" className="secondary" onClick={onCancel}>Cancel</button><button disabled={busy || (!optional && !text.trim())}>{verb}</button></div>
    </form>
  );
}

function OptionForm({ options, option, setOption, text, setText, busy, onSend, onCancel, verb }: {
  options: { id: string; label: string }[]; option: string; setOption: (o: string) => void; text: string; setText: (t: string) => void; busy: boolean; onSend: () => void; onCancel: () => void; verb: string;
}) {
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
      <label>Option<select value={option} onChange={(e) => setOption(e.target.value)} required>
        <option value="">Pick one</option>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select></label>
      <label>Why this option?<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} required /></label>
      <div className="row"><button type="button" className="secondary" onClick={onCancel}>Cancel</button><button disabled={busy || !option || !text.trim()}>{verb}</button></div>
    </form>
  );
}

/** "Waiting on you" (SC-019, SC-038): choice cards you were asked about, and new activity on ones you take part in. */
type Wait = { type: string; record: string; title: string; by: string; at: string; level?: string; note?: string; option?: string; text?: string };
const WHAT: Record<string, (w: Wait) => string> = {
  assigned: (w) => `${w.by} asked you to ${w.level === 'approve' ? 'propose and approve' : 'propose'}`,
  proposal: (w) => `${w.by} proposed an option`,
  'proposal-revise': (w) => `${w.by} revised a proposal`,
  reply: (w) => `${w.by} replied`,
  decided: (w) => `${w.by} decided`,
};
export function WaitingOnYou() {
  const [w] = useLoad(() => call<Wait[]>('waiting'), []);
  const list = w.data ?? [];
  if (!list.length) return null;
  const cards = [...new Map(list.map((x) => [x.record, x])).values()];
  return (
    <section className="needs waiting" aria-labelledby="wait-h">
      <h2 id="wait-h">Waiting on you</h2>
      <ul className="links">
        {cards.map((x) => (
          <li key={x.record}>
            <a href={`#/r/${x.record}`}>{x.title}</a>
            <span className="rel">{list.filter((y) => y.record === x.record).map((y) => (WHAT[y.type] ?? ((z: Wait) => `${z.by}: ${z.type}`))(y)).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
