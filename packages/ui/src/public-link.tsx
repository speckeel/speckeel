// Read-only links for people who won't sign in: the owner picks what shows, how much of each card and for how long,
// copies the link once, and can turn it off. Lives in the Share sheet, under the people with access. Owners only.
import { useEffect, useState } from 'react';
import { SHARE_KINDS } from '@speckeel/core/kinds';
import { call } from './api.ts';
import { kindOf } from './kinds.tsx';
import { LEVELS, type Level } from './specs.tsx';
import { track } from './track.ts';
import { Failed } from './shared.tsx';

type Link = {
  id: string; label: string; statuses: string[]; kinds: string[] | null; level: Level; created_by: string; created_at: string;
  expires_at: string; revoked_at: string | null; opens: number; last_opened_at: string | null; working?: boolean; token?: string;
};
type Show = 'approved' | 'review' | 'all';
const SHOW: [Show, string, string, string[]][] = [
  ['approved', 'Approved cards only', 'The spec as agreed.', ['approved']],
  ['review', 'Approved and in review', 'Also cards still waiting for a decision.', ['approved', 'in-review']],
  ['all', 'Everything', 'Also drafts and cards that were sent back.', ['approved', 'in-review', 'draft', 'rejected']],
];
const DAYS: [number, string][] = [[1, '1 day'], [7, '7 days'], [30, '30 days'], [90, '90 days']];
export const viewUrl = (token: string) => `${location.origin}/view#${token}`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** One plain line for what a link shows: "Approved cards, all kinds, standard detail". */
export function linkSays(l: Pick<Link, 'statuses' | 'kinds' | 'level'>) {
  const show = SHOW.find(([, , , s]) => s.length === l.statuses.length && s.every((x) => l.statuses.includes(x)))?.[1] ?? l.statuses.join(', ');
  const kinds = l.kinds ? l.kinds.map((k) => kindOf(k).name).join(', ') : 'all kinds';
  return `${show}, ${kinds}, ${LEVELS.find(([x]) => x === l.level)?.[1].toLowerCase() ?? l.level}`;
}

export function PublicLinks() {
  const [links, setLinks] = useState<Link[]>([]);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<Link>();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();
  const fail = (e: any) => setError(e.reason ?? e.message);
  const reload = () => call<Link[]>('share_links').then((l) => setLinks(l.filter((x) => x.working)), fail);
  useEffect(() => { reload(); }, []);
  const copy = (url: string) => navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false));
  const off = (l: Link) => {
    if (!confirm('Turn this link off? Anyone who has it can no longer open the spec. This cannot be undone.')) return;
    call('share_revoke', { id: l.id }).then(() => { if (made?.id === l.id) setMade(undefined); setError(undefined); reload(); }, fail);
  };

  return (
    <section className="public-links" aria-labelledby="public-h">
      <h3 id="public-h">Anyone with the link</h3>
      <p className="note">A read-only page of the spec for people who won't sign in. You choose what it shows and how long it works.</p>
      {made?.token && (
        <div className="made-link" role="status">
          <label htmlFor="made-url"><b>Link ready.</b> Copy it now: SpecKeel keeps only a fingerprint of it, so it can't show this link again.</label>
          <div className="row">
            <input id="made-url" readOnly value={viewUrl(made.token)} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" onClick={() => copy(viewUrl(made.token!))}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
        </div>
      )}
      {making
        ? <NewLink onCancel={() => setMaking(false)} onMade={(l) => { setMade(l); setCopied(false); setMaking(false); copy(viewUrl(l.token!)); reload(); }} />
        : <button type="button" className="secondary" onClick={() => { setMaking(true); setMade(undefined); }}>Create a read-only link</button>}
      <Failed error={error} />
      {!!links.length && (
        <ul className="access links-list">
          {links.map((l) => (
            <li key={l.id}>
              <span className="ptile" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" /></svg>
              </span>
              <span className="who"><b>{l.label || 'Read-only link'}</b>
                <small>{linkSays(l)}. Works until {day(l.expires_at)}. Opened {l.opens === 1 ? 'once' : `${l.opens} times`}.</small></span>
              <button className="quiet" onClick={() => off(l)}>Turn off</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NewLink({ onMade, onCancel }: { onMade: (l: Link) => void; onCancel: () => void }) {
  const [show, setShow] = useState<Show>('approved');
  const [some, setSome] = useState(false);
  const [kinds, setKinds] = useState<string[]>([]);
  const [level, setLevel] = useState<Level>('standard');
  const [days, setDays] = useState(7);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const toggle = (k: string) => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k]));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (some && !kinds.length) return setError('Pick at least one kind of card, or choose All kinds.');
    setBusy(true);
    call<Link>('share_create', { statuses: SHOW.find(([s]) => s === show)![3], kinds: some ? kinds : null, level, days, label: label.trim() || undefined })
      .then((l) => { track('public-link-made', { show, level, days: String(days) }); onMade(l); }, (e) => { setError(e.reason ?? e.message); setBusy(false); });
  };
  return (
    <form className="new-link" onSubmit={submit}>
      <fieldset className="roles">
        <legend>What it shows</legend>
        {SHOW.map(([s, name, says]) => (
          <label key={s} className="role-pick"><input type="radio" name="link-show" checked={show === s} onChange={() => setShow(s)} /><b>{name}</b><small>{says}</small></label>
        ))}
      </fieldset>
      <fieldset className="roles">
        <legend>Which cards</legend>
        <label className="role-pick"><input type="radio" name="link-kinds" checked={!some} onChange={() => setSome(false)} /><b>All kinds</b><small>Every kind the spec shows.</small></label>
        <label className="role-pick"><input type="radio" name="link-kinds" checked={some} onChange={() => setSome(true)} /><b>Only some kinds</b><small>For example only words and decisions.</small></label>
        {some && (
          <div className="kind-picks">
            {SHARE_KINDS.map((k) => (
              <label key={k} className="kind-pick"><input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} />{kindOf(k).name}</label>
            ))}
          </div>
        )}
      </fieldset>
      <fieldset className="levels">
        <legend>How much detail</legend>
        {LEVELS.map(([l, name, says]) => (
          <label key={l} className="level"><input type="radio" name="link-level" checked={level === l} onChange={() => setLevel(l)} />
            <span><b>{name}</b><small>{l === 'full' ? 'Also words explained, related cards, tags and source. Never who approved it.' : says}</small></span></label>
        ))}
      </fieldset>
      <div className="row link-when">
        <label>Works for <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{DAYS.map(([d, t]) => <option key={d} value={d}>{t}</option>)}</select></label>
        <label>Note <input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="For the team (only you see it)" /></label>
      </div>
      <p className="note">Comments, history, people and other projects never show on the page.</p>
      <Failed error={error} />
      <div className="row share-actions">
        <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
        <button disabled={busy}>Create link</button>
      </div>
    </form>
  );
}
