// What a record says, drawn per kind. No JSON here: unknown fields fall back to a readable list (Value).
import { useState } from 'react';
import { isHttpsUrl } from '@speckeel/core/kinds';
import { call, type Rec } from './api.ts';
import { StateDiagram, fieldDiff } from './diagram.tsx';
import { SwimlaneDiagram } from './swimlane.tsx';
import { useLoad } from './shared.tsx';

const human = (k: string) => (k.replace(/^body\./, '').replace(/[_.-]/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));

/** What a part (MOD) holds, by status: "12 inside: 8 approved, 3 waiting, 1 sent back", with a bar. */
export function PartProgress({ c }: { c: Record<string, number> }) {
  if (!c.total) return <p className="note">Nothing is linked to this part yet.</p>;
  const parts = [['approved', 'approved'], ['in-review', 'waiting'], ['draft', 'draft'], ['rejected', 'sent back']].filter(([s]) => c[s]);
  return (
    <figure className="statusbar part-progress" aria-label={`${c.total} inside`}>
      <figcaption><b>{c.total} inside:</b> {parts.map(([s, l]) => `${c[s]} ${l}`).join(', ')}</figcaption>
      <div>{parts.map(([s]) => <span key={s} className={s} style={{ flexGrow: c[s] }} />)}</div>
      {!!c['in-review'] && <p className="note">Review what is inside first: approving the part approves its outline, not each card.</p>}
    </figure>
  );
}

/** Any value as readable text: lists become lists, objects become labelled rows. */
export function Value({ v }: { v: unknown }) {
  if (v === undefined || v === null) return <i>none</i>;
  if (typeof v === 'string') return v ? <>{v}</> : <i>empty</i>;
  if (typeof v !== 'object') return <>{typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}</>;
  if (Array.isArray(v)) return v.length ? <ul className="vlist">{v.map((x, i) => <li key={i}><Value v={x} /></li>)}</ul> : <i>empty list</i>;
  return <Fields obj={v as Record<string, unknown>} />;
}

// Limits and a default, in plain words, for one entity property.
function limitText(x: { limits?: Record<string, unknown>; default?: unknown; unique?: boolean }) {
  const l = x.limits ?? {}, out: string[] = [];
  if (l.values) out.push(`one of ${(l.values as string[]).join(', ')}`);
  if (l.min !== undefined) out.push(`at least ${l.min}`);
  if (l.max !== undefined) out.push(`at most ${l.max}`);
  if (l.min_length !== undefined) out.push(`${l.min_length}+ characters`);
  if (l.max_length !== undefined) out.push(`up to ${l.max_length} characters`);
  if (l.pattern) out.push(`matches ${l.pattern}`);
  if (x.unique) out.push('unique');
  if (x.default !== undefined) out.push(`default ${JSON.stringify(x.default)}`);
  return out.join('; ');
}

export const Fields = ({ obj }: { obj: Record<string, unknown> }) => (
  <dl className="fields">
    {Object.entries(obj).map(([k, v]) => <div key={k}><dt>{human(k)}</dt><dd><Value v={v} /></dd></div>)}
  </dl>
);

const Chips = ({ items, className = '' }: { items: string[]; className?: string }) =>
  items.length ? <ul className={`chips ${className}`}>{items.map((x) => <li key={x}>{x}</li>)}</ul> : null;

const ref = (s: string) => /^[A-Z]+-\d+$/.test(s) ? <a href={`#/r/${s}`}>{s}</a> : s;

/** The kind's own picture of the body. DEC and CR have interactive or loaded parts, see DecOptions and CrChanges. */
export function KindBody({ r }: { r: Rec }) {
  if (r.details_needed) return null;
  const b = r.body as any;
  switch (r.kind) {
    case 'TERM': return (
      <div className="v-term">
        <p className="word">{r.title}</p>
        <p className="definition">{b.definition}</p>
        {!!b.avoid?.length && <div className="avoid"><span>Don't say</span><Chips items={b.avoid} className="struck" /></div>}
        {!!b.examples?.length && <div className="examples"><span>For example</span>{b.examples.map((e: string) => <q key={e}>{e}</q>)}</div>}
      </div>
    );
    case 'INV': return (
      <div className="v-inv">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l8 3.2v5.8c0 5-3.3 8.4-8 10.2-4.7-1.8-8-5.2-8-10.2V5.7z" /></svg>
        <p className="statement">{b.statement}</p>
        {b.condition && <p><b>Only when</b> {b.condition}</p>}
        <p className="breaks"><b>If it ever breaks</b> {b.breaks}</p>
      </div>
    );
    case 'SC': {
      const panel = (label: string, items: string[], cls: string) => !!items?.length && (
        <li className={cls}><b>{label}</b><ul>{items.map((x) => <li key={x}>{x}</li>)}</ul></li>
      );
      return (
        <>
          <ol className="v-sc" aria-label="Story in three panels">
            {panel('Given', b.given, 'given')}{panel('When', b.when, 'when')}{panel('Then', b.then, 'then')}
          </ol>
          {!!b.effects?.length && <p className="note">Also happens: {b.effects.join(', ')}</p>}
          <p className="note">{b.level === 'engine' ? 'Checked inside the engine.' : 'Seen by a user.'}</p>
        </>
      );
    }
    case 'SM': return <figure className="figure big"><StateDiagram body={b} /></figure>;
    case 'FLOW': return <figure className="figure big"><SwimlaneDiagram body={b} /></figure>;
    case 'MOD': return (
      <div className="v-mod">
        {(r as any).children && <PartProgress c={(r as any).children} />}
        <p>{b.boundary}</p>
        {!!b.owns?.length && <><h3>Owns</h3><ul className="chips">{b.owns.map((x: string) => <li key={x}>{ref(x)}</li>)}</ul></>}
        {!!b.interfaces?.length && <><h3>Talks to the rest through</h3><ul className="ports">{b.interfaces.map((x: string) => <li key={x}>{x}</li>)}</ul></>}
      </div>
    );
    case 'GAP': {
      const levels = ['low', 'medium', 'high', 'critical'];
      const n = levels.indexOf(b.severity) + 1;
      return (
        <div className="v-gap">
          <div className="meter" role="meter" aria-valuemin={1} aria-valuemax={4} aria-valuenow={n} aria-label={`Severity: ${b.severity}`}>
            {levels.map((l, i) => <span key={l} className={i < n ? 'on' : ''} />)}<b>{b.severity}</b>
          </div>
          <p>{b.description}</p>
          {!!b.evidence?.length && <><h3>Where it shows</h3>{b.evidence.map((e: string) => <blockquote key={e}>{e}</blockquote>)}</>}
        </div>
      );
    }
    case 'REQ': return (
      <div className="v-req">
        <svg viewBox="0 0 120 70" aria-hidden="true">
          <path d="M10 64a50 50 0 0 1 100 0" className="track" /><path d="M10 64a50 50 0 0 1 85.4-35.4" className="fill" />
        </svg>
        <p className="target"><b>{b.target}</b>{b.unit && <span>{b.unit}</span>}</p>
        <p className="metric">{b.metric}</p>
        <p className="note">Measured by {b.method}</p>
      </div>
    );
    case 'RULE': {
      const w = b.when ?? {};
      const parts = [w.actor_role && `a ${w.actor_role}`, w.op ? `tries to ${w.op}` : 'changes', w.kind ? `a ${w.kind} card` : 'any card',
        w.status && `that is ${w.status}`, w.tag && `tagged ${w.tag}`, w.field && (w.equals === undefined ? `with ${human(w.field)} set` : `where ${human(w.field)} is ${JSON.stringify(w.equals)}`)].filter(Boolean);
      const effect = { refuse: 'Stop it', 'require-review': 'Send it to review', notify: 'Tell the owner' }[b.effect as string] ?? b.effect;
      return (
        <div className="v-rule">
          <p><b>When</b> {parts.join(' ')}</p>
          <p><b>{effect}</b>: {b.message}</p>
        </div>
      );
    }
    case 'SKILL': return (
      <div className="v-skill">
        <p className="rid">{b.name}</p>
        {!!b.triggers?.length && <><h3>Used when</h3><Chips items={b.triggers} /></>}
        <p className="instructions">{b.instructions}</p>
        {!!b.tools?.length && <><h3>Tools</h3><Chips items={b.tools} /></>}
      </div>
    );
    case 'WORK': return (
      <div className="v-work">
        <p>{b.task}</p>
        {b.assignee && <p className="note">For {b.assignee}</p>}
        {!!b.records?.length && <ul className="chips">{b.records.map((x: string) => <li key={x}>{ref(x)}</li>)}</ul>}
        {b.pr && (isHttpsUrl(b.pr)
          ? <p><a href={b.pr} target="_blank" rel="noreferrer">Pull request</a></p>
          : <p className="note">Pull request: {b.pr}</p>)}
      </div>
    );
    case 'ENTITY': {
      // INV-034: promises that rule over this entity show next to the property they name.
      const ruled = (r.links ?? []).filter((l) => l.rel === 'constrains' && l.to === r.id);
      const about = (p?: string) => ruled.filter((l) => (l.property ?? '') === (p ?? '')).map((l) => l.from);
      return (
      <div className="v-entity">
        {b.description && <p>{b.description}</p>}
        {!!b.properties?.length && <table className="props">
          <thead><tr><th>Property</th><th>Type</th><th>Required</th><th>Limits</th></tr></thead>
          <tbody>{b.properties.map((x: any) => (
            <tr key={x.name}>
              <td>{x.name}{b.key?.includes(x.name) && <span className="note"> (key)</span>}{x.description && <div className="note">{x.description}</div>}
                {about(x.name).length > 0 && <div className="promises">{about(x.name).map((id) => <span key={id}>{ref(id)} </span>)}</div>}</td>
              <td>{x.type}</td>
              <td>{x.required ? 'yes' : 'no'}</td>
              <td>{limitText(x)}</td>
            </tr>))}</tbody>
        </table>}
        {!!b.relations?.length && <><h3>Belongs with</h3><ul className="relations">{b.relations.map((x: any) => (
          <li key={x.name}>{x.name}: {x.cardinality.replace(/-/g, ' ')} {ref(x.to)}{x.required ? '' : ' (optional)'}</li>))}</ul></>}
        {about().length > 0 && <><h3>Promises about it</h3><ul className="chips">{about().map((id) => <li key={id}>{ref(id)}</li>)}</ul></>}
      </div>
    ); }
    case 'CONFLICT': {
      // MOD-011: the conflict quotes each side; who wins is decided on its choice card.
      const c = (r as Rec & { conflict?: { state: string; choice: string | null } }).conflict;
      const state = c && ({ reported: 'Reported', outdated: 'Outdated: a card changed, an agent rechecks it', dismissed: 'Dismissed: not a conflict', fixing: 'Decided: waiting for the follow-up changes', resolved: 'Resolved', withdrawn: 'Withdrawn' } as Record<string, string>)[c.state];
      return (
        <div className="v-conflict">
          <p className="note">{String(b.type).replace(/-/g, ' ')}, {b.severity} severity{state && <> · <b>{state}</b></>}</p>
          <p>{b.explanation}</p>
          <h3>Where they disagree</h3>
          {(b.clash_points ?? []).map((p: { record: string; version: number; field: string; quote: string }) => (
            <div key={`${p.record}:${p.field}`} className="clash"><p className="note">{ref(p.record)} version {p.version}, {human(p.field)}</p><blockquote>{p.quote}</blockquote></div>))}
          {c?.choice && <p className="note">Decide it on {ref(c.choice)}.</p>}
        </div>
      );
    }
    case 'DEC': case 'CR': return null;
    default: return <Fields obj={b} />;
  }
}

type Option = { id: string; label: string; pros: string[]; cons: string[]; must_change?: string[] };

/** Decision options as cards side by side; tap one to choose when `onPick` is given. */
export function DecOptions({ r, picked, onPick }: { r: Rec; picked?: string; onPick?: (id: string) => void }) {
  const b = r.body as { question: string; options: Option[]; chosen?: string; reason?: string; reversible: boolean };
  return (
    <section className="v-dec" aria-label={b.question}>
      <p className="question">{b.question}</p>
      <div className="options" role={onPick ? 'radiogroup' : undefined}>
        {b.options.map((o) => {
          const chosen = b.chosen === o.id && r.status === 'approved';
          return (
            <label key={o.id} className={`option${chosen ? ' chosen' : ''}${picked === o.id ? ' picked' : ''}`}>
              {onPick && <input type="radio" name={`opt-${r.id}`} value={o.id} checked={picked === o.id} onChange={() => onPick(o.id)} />}
              <span className="opt-label">{o.label}{chosen && <span className="chosen-mark">Chosen</span>}</span>
              {!!o.pros.length && <ul className="pros">{o.pros.map((p) => <li key={p}>{p}</li>)}</ul>}
              {!!o.cons.length && <ul className="cons">{o.cons.map((p) => <li key={p}>{p}</li>)}</ul>}
              {!!o.must_change?.length && <p className="note">Changes {o.must_change.join(', ')}</p>}
            </label>
          );
        })}
      </div>
      {b.reason && r.status === 'approved' && <p className="explain">Why: {b.reason}</p>}
      <p className="note">{b.reversible ? 'Can be changed later.' : 'Hard to reverse once made.'}</p>
    </section>
  );
}

export function DiffView({ changes }: { changes: { field: string; before: unknown; after: unknown }[] }) {
  return (
    <dl className="diff">
      {changes.map((c) => (
        <div key={c.field}>
          <dt>{human(c.field)}</dt>
          <dd className="before"><span className="sr">Before: </span><Value v={c.before} /></dd>
          <dd className="after"><span className="sr">After: </span><Value v={c.after} /></dd>
        </div>
      ))}
    </dl>
  );
}

/** An event's stored {field: [before, after]} as diff rows, body broken out by key. */
export const changeList = (changes: Record<string, [unknown, unknown]> = {}) =>
  Object.entries(changes).flatMap(([field, [before, after]]) => fieldDiff({ [field]: before }, { [field]: after }));

/** A change request: old crossed out, new below. Once applied, the before/after comes from the apply-change event. */
export function CrChanges({ r }: { r: Rec }) {
  const target = r.body.target as string;
  const [tgt] = useLoad(() => call<Rec>('get', { id: target }), [target, r.status]);
  const applied = r.status === 'approved';
  const [evs] = useLoad(() => applied ? call<any[]>('events', { record: target }) : Promise.resolve([]), [applied]);
  return (
    <section className="v-cr" aria-label="Proposed changes">
      <p>Changes to <a href={`#/r/${target}`}>{tgt.data?.title ?? target}</a></p>
      {r.body.wording_request !== undefined && <p className="wording-note">Same meaning, new wording. Details unchanged: agents build from the same card.</p>}
      {r.body.reason !== r.summary && <p className="explain">{r.body.reason}</p>}
      {applied ? <DiffView changes={changeList((evs.data ?? []).find((e) => e.data?.change_request === r.id)?.data.changes)} />
        : tgt.data && <DiffView changes={fieldDiff(tgt.data, r.body.diff)} />}
      {tgt.data && tgt.data.version !== r.body.base_version && r.status === 'in-review' &&
        <p className="error">{target} changed since this edit was proposed (now version {tgt.data.version}); approving will be refused.</p>}
    </section>
  );
}

/** Everything a card says beyond its summary: the kind picture, DEC options, CR changes. */
export function CardBody({ r, picked, onPick }: { r: Rec; picked?: string; onPick?: (id: string) => void }) {
  if (r.details_needed) return <p className="note details-needed-note">Details needed: an agent fills them in from the explanation above, then submits the card for review.</p>;
  if (r.kind === 'DEC') return <DecOptions r={r} picked={picked} onPick={onPick} />;
  if (r.kind === 'CR') return <CrChanges r={r} />;
  return <KindBody r={r} />;
}

/** Folded "all fields" view for people who want every detail, still without JSON. */
export function AllFields({ r }: { r: Rec }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="agent" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Every field the agent sees</summary>
      {open && <Fields obj={r.body} />}
    </details>
  );
}
