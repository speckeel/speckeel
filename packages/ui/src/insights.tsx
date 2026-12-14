// Insights: what you keep approving and sending back, and the styles agents learned from it. Plain HTML bars.
import { useState } from 'react';
import { active, call } from './api.ts';
import { KindIcon, kindOf } from './kinds.tsx';
import { Failed, useLoad } from './shared.tsx';
import { Calm } from './tour.tsx';

type Prefs = {
  reviews: number; sent_back: number;
  by_kind: { kind: string; approved: number; sent_back: number }[];
  reasons: { tag: string; count: number; share: number }[];
  instructions: { pattern: string; says: string; evidence: string }[];
  weeks: { week: string; approved: number; sent_back: number }[];
  learned: { id: string; title: string; summary: string; status: string; tags: string[] }[];
};

const pct = (n: number) => `${Math.round(n * 100)}%`;
const shortWeek = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function Insights() {
  const [p, reload] = useLoad(() => call<Prefs>('preferences'), []);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  if (!p.data) return <Failed error={p.error} />;
  const d = p.data;
  const human = ['owner', 'reviewer'].includes(active()!.role);
  const flip = async (id: string, on: boolean) => {
    setBusy(id); setError(undefined);
    try { await call('learned', { id, on }); reload(); } catch (e: any) { setError(e.reason ?? e.message); } finally { setBusy(undefined); }
  };
  if (!d.reviews) return (
    <div className="empty-state"><Calm /><h1>Insights</h1><p className="lede">Review a few cards first. SpecKeel then shows what you approve, what you send back and why, and teaches your agents your style.</p><a className="button" href="#/review">Review cards</a></div>
  );
  const top = Math.max(...d.reasons.map((r) => r.count), 1);
  const peak = Math.max(...d.weeks.map((w) => w.approved + w.sent_back), 1);
  return (
    <section className="insights">
      <h1>Insights</h1>
      <p className="lede">From your last {d.reviews} reviews: {d.reviews - d.sent_back} approved, {d.sent_back} sent back.</p>

      <h2>What agents learned from you</h2>
      {!d.learned.length && !d.instructions.length && <p className="note">Nothing yet. When the same reason keeps coming back (3 times, and at least 30% of send-backs), it becomes a style card for you to approve.</p>}
      <ul className="learned">
        {d.learned.map((l) => {
          const on = l.status === 'approved';
          return (
            <li key={l.id}>
              <span><a href={`#/r/${l.id}`}><b>{l.title}</b></a><br />{l.summary}
                {l.status === 'in-review' && <small className="note"> Waiting for you: it is also in your deck.</small>}</span>
              {human && (
                <label className="switch">
                  <input type="checkbox" role="switch" aria-label={`Agents follow: ${l.title}`} checked={on} disabled={busy === l.id} onChange={() => flip(l.id, !on)} />
                  <span>{on ? 'On' : l.status === 'in-review' ? 'Not yet' : 'Off'}</span>
                </label>
              )}
            </li>
          );
        })}
      </ul>
      {d.instructions.filter((i) => !d.learned.some((l) => l.status === 'approved' && l.title.toLowerCase().endsWith(i.pattern.toLowerCase()))).length > 0 && (
        <p className="note">Agents already get these in every briefing, until you turn them off: {d.instructions.map((i) => i.pattern).join(', ')}.</p>
      )}
      {error && <p className="error">{error}</p>}

      <h2>Why you send cards back</h2>
      {!d.reasons.length ? <p className="note">You have not sent anything back with a reason yet.</p> : (
        <ul className="hbars" aria-label="Send-back reasons">
          {d.reasons.map((r) => (
            <li key={r.tag} title={`${r.tag}: ${r.count} of ${d.sent_back} send-backs`}>
              <span className="lbl">{r.tag}</span>
              <span className="hbar"><i style={{ width: `${(100 * r.count) / top}%` }} /></span>
              <span className="val">{r.count} <small>{pct(r.share)}</small></span>
            </li>
          ))}
        </ul>
      )}

      <h2>Approved first time, by kind</h2>
      <p className="legend-row"><span><i className="sw yes" />Approved</span><span><i className="sw no" />Sent back</span></p>
      <ul className="stack-bars" aria-label="Approved and sent back per kind">
        {d.by_kind.map((k) => {
          const n = k.approved + k.sent_back;
          return (
            <li key={k.kind} title={`${kindOf(k.kind).plural}: ${k.approved} approved, ${k.sent_back} sent back`}>
              <span className="lbl"><KindIcon kind={k.kind} size="s" />{kindOf(k.kind).plural}</span>
              <span className="hbar">
                {!!k.approved && <i className="yes" style={{ flexGrow: k.approved }} />}
                {!!k.sent_back && <i className="no" style={{ flexGrow: k.sent_back }} />}
              </span>
              <span className="val">{pct(k.approved / n)} <small>of {n}</small></span>
            </li>
          );
        })}
      </ul>

      {d.weeks.length > 1 && (
        <>
          <h2>Week by week</h2>
          <div className="cols" role="img" aria-label={d.weeks.map((w) => `Week of ${shortWeek(w.week)}: ${w.approved} approved, ${w.sent_back} sent back`).join('; ')}>
            {d.weeks.map((w) => (
              <div key={w.week} title={`Week of ${shortWeek(w.week)}: ${w.approved} approved, ${w.sent_back} sent back`}>
                <span className="col" style={{ height: `${(100 * (w.approved + w.sent_back)) / peak}%` }}>
                  {!!w.sent_back && <i className="no" style={{ flexGrow: w.sent_back }} />}
                  {!!w.approved && <i className="yes" style={{ flexGrow: w.approved }} />}
                </span>
                <small>{shortWeek(w.week)}</small>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
