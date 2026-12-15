// Share, the way people already know it from docs: one field (name, GitHub username or email), a role with a plain meaning,
// and everyone who has access, with their role changeable in place; then read-only links for people who won't sign in. Owners only.
import { useEffect, useState } from 'react';
import { active, call, session, web } from './api.ts';
import { track } from './track.ts';
import { Sheet } from './review.tsx';
import { Failed } from './shared.tsx';
import { PublicLinks } from './public-link.tsx';

type Role = 'reader' | 'reviewer' | 'owner';
export const ROLE: Record<Role, { label: string; says: string }> = {
  reader: { label: 'Can read', says: 'Sees the approved spec and the map.' },
  reviewer: { label: 'Can review', says: 'Approves cards, sends them back, makes choices.' },
  owner: { label: 'Owner', says: 'Also settings, people and rules.' },
};
type Person = { id: string; role: string; github: string | null };
type Invite = { id: string; role: Role; email: string | null; expires_at: string };
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const avatar = (login: string) => `https://github.com/${encodeURIComponent(login)}.png?size=64`;
export const joinUrl = (code: string) => `${location.origin}/app#/join/${code}`;

/** The header (and Specs) button. Renders nothing for non-owners: only owners share. */
export function ShareButton({ className = 'share-btn' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  if (active()?.role !== 'owner') return null;
  return (
    <>
      <button className={className} onClick={() => setOpen(true)} aria-label="Share: invite people">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11a4 4 0 100-8 4 4 0 000 8zM2 21v-1a6 6 0 016-6h2a6 6 0 016 6v1M19 8v6M16 11h6" /></svg><span>Share</span>
      </button>
      {open && <Share onClose={() => setOpen(false)} />}
    </>
  );
}

export function Share({ onClose }: { onClose: () => void }) {
  const me = active()!;
  const [q, setQ] = useState('');
  const [role, setRole] = useState<Role>('reviewer');
  const [found, setFound] = useState<{ login: string; avatar: string }[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [said, setSaid] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const fail = (e: any) => { setError(e.reason ?? e.message); setBusy(false); };
  const reload = () => Promise.all([call<Person[]>('identities'), call<Invite[]>('invites')])
    .then(([p, i]) => { setPeople(p.filter((x) => x.role !== 'agent')); setInvites(i); }, fail);
  useEffect(() => { reload(); setTimeout(() => document.getElementById('share-q')?.focus()); }, []);

  // Search as you type, 250 ms after the last key; emails and very short text skip GitHub.
  const text = q.trim().replace(/^@/, '').toLowerCase();
  useEffect(() => {
    if (text.length < 2 || text.includes('@')) return setFound([]);
    const t = setTimeout(() => web<typeof found>('GET', `/github/users?q=${encodeURIComponent(text)}`).then(setFound, () => setFound([])), 250);
    return () => clearTimeout(t);
  }, [text]);
  const members = people.filter((p) => text && `${p.id} ${p.github ?? ''}`.toLowerCase().includes(text));
  const memberIds = new Set(people.map((p) => p.github ?? p.id));
  const results = found.filter((u) => !memberIds.has(u.login));

  const done = (msg: string) => { setSaid(msg); setQ(''); setBusy(false); setError(undefined); reload(); };
  const sent = (how: 'github' | 'email' | 'link', msg: string) => { track('invite-sent', { role, how }); done(msg); };
  const add = (login: string) => { setBusy(true); call('identity_add', { id: login, role, github: login }).then(() => sent('github', `${login} can now ${ROLE[role].label.toLowerCase().replace('can ', '')} ${me.project.name}. They see it next time they sign in with GitHub.`), fail); };
  const mail = (email: string) => {
    setBusy(true);
    call<{ code: string; mailed?: boolean }>('invite', { role, email }).then((r) => r.mailed
      ? sent('email', `Invite sent to ${email}.`)
      : navigator.clipboard?.writeText(joinUrl(r.code)).then(() => sent('email', `Email isn't set up on this server, so the invite link is copied: send it to ${email} yourself.`)), fail);
  };
  const copyLink = () => {
    setBusy(true);
    call<{ code: string }>('invite', { role }).then((r) => navigator.clipboard.writeText(joinUrl(r.code)))
      .then(() => sent('link', `Link copied. It works once, for 7 days, and lets one person ${ROLE[role].label.toLowerCase().replace('can ', '')}.`), fail);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isEmail(text)) return session.email ? mail(text) : setError('Email is not set up on this server. Use Copy invite link instead.');
    if (/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(text)) return add(text);
    setError('Type a GitHub username or an email address.');
  };
  const change = (p: Person, to: string) => {
    if (to === 'remove' && !confirm(`Remove ${p.github ?? p.id} from ${me.project.name}? Their access stops at once.`)) return;
    call('member', { id: p.id, role: to }).then(() => done(to === 'remove' ? `${p.github ?? p.id} removed.` : `${p.github ?? p.id}: ${ROLE[to as Role].label}.`), fail);
  };
  const inviteChange = (i: Invite, action: 'revoke' | 'resend') =>
    call('invite_change', { id: i.id, action }).then(() => done(action === 'revoke' ? 'Invite cancelled.' : `Invite sent again to ${i.email}.`), fail);

  return (
    <Sheet label={`Share ${me.project.name}`} onClose={onClose}>
      <div className="share">
        <div className="share-head"><h2>Share {me.project.name}</h2><button className="quiet" onClick={onClose}>Done</button></div>
        <form onSubmit={submit} className="share-form">
          <label htmlFor="share-q" className="sr">Name, GitHub username or email</label>
          <input id="share-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, GitHub username or email…"
            autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="send" />
          {(!!results.length || !!members.length) && (
            <ul className="found" aria-label="Matches">
              {members.map((p) => <li key={p.id} className="note">{p.github ?? p.id} already has access ({ROLE[p.role as Role]?.label ?? p.role})</li>)}
              {results.map((u) => (
                <li key={u.login}><button type="button" className="person" onClick={() => add(u.login)} disabled={busy}>
                  <img src={u.avatar} alt="" width="32" height="32" loading="lazy" /><b>{u.login}</b><span>Add as {ROLE[role].label.toLowerCase()}</span>
                </button></li>
              ))}
            </ul>
          )}
          <fieldset className="roles">
            <legend>What they can do</legend>
            {(Object.keys(ROLE) as Role[]).map((r) => (
              <label key={r} className="role-pick"><input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} /><b>{ROLE[r].label}</b><small>{ROLE[r].says}</small></label>
            ))}
          </fieldset>
          <div className="row share-actions">
            <button type="button" className="secondary" onClick={copyLink} disabled={busy}>Copy invite link</button>
            <button disabled={busy || !text}>{isEmail(text) ? 'Send invite' : 'Add'}</button>
          </div>
          {!session.email && <p className="note">This server can't send email, so invite people by GitHub username or with a copied link.</p>}
        </form>
        {said && <p className="notice" role="status">{said}</p>}
        <Failed error={error} />
        <h3>People with access</h3>
        <ul className="access">
          {people.map((p) => {
            const who = p.github ?? p.id;
            return (
              <li key={p.id}>
                {who.includes('@') ? <span className="ptile" aria-hidden="true">{who[0].toUpperCase()}</span> : <img src={avatar(who)} alt="" width="32" height="32" loading="lazy" />}
                <span className="who"><b>{who}</b>{p.id === me.id && <small>you</small>}</span>
                <select aria-label={`Role for ${who}`} value={p.role} onChange={(e) => change(p, e.target.value)}>
                  {(Object.keys(ROLE) as Role[]).map((r) => <option key={r} value={r}>{ROLE[r].label}</option>)}
                  <option value="remove">Remove</option>
                </select>
              </li>
            );
          })}
          {invites.map((i) => (
            <li key={i.id} className="pending">
              <span className="ptile" aria-hidden="true">{(i.email ?? '?')[0].toUpperCase()}</span>
              <span className="who"><b>{i.email ?? 'Invite link'}</b><small>Invited, {ROLE[i.role].label.toLowerCase()}, until {new Date(i.expires_at).toLocaleDateString()}</small></span>
              <span className="row">
                {i.email && session.email && <button className="quiet" onClick={() => inviteChange(i, 'resend')}>Resend</button>}
                <button className="quiet" onClick={() => inviteChange(i, 'revoke')}>Cancel</button>
              </span>
            </li>
          ))}
        </ul>
        <PublicLinks />
      </div>
    </Sheet>
  );
}
