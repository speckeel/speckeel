// The frame of every signed-in screen: header (logo, project switcher, main nav on desktop, account), and the bottom tab bar on phones.
import { useState } from 'react';
import { active, saved, session, signOut, use, type Saved } from './api.ts';
import { ShareButton } from './share.tsx';

/** Opens a project: the app remounts on the new token, so nothing from the last project lingers. */
export const openProject = (s: Saved) => { use(s.token); location.hash = '#/'; location.reload(); };
export const canSettle = (s?: Saved) => s?.role === 'owner' || s?.role === 'reviewer';

const hue = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export const ProjectTile = ({ name }: { name: string }) => (
  <span className="ptile" style={{ '--h': hue(name) } as React.CSSProperties} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
);
export const Waiting = ({ n, label }: { n?: number; label?: boolean }) => n ? <span className="waiting" aria-label={label ? undefined : `${n} waiting`}>{n}{label && ' waiting'}</span> : null;

const ICON: Record<string, string> = {
  specs: 'M7 3h7l5 5v12a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1zM14 3v5h5M9 13h7M9 17h5',
  review: 'M8 4h10a1 1 0 011 1v13M5 7h10a1 1 0 011 1v11a1 1 0 01-1 1H5a1 1 0 01-1-1V8a1 1 0 011-1z',
  map: 'M6 6a2 2 0 100 .1M18 18a2 2 0 100 .1M18 6a2 2 0 100 .1M8 6h8M18 8v8M7.5 7.5l9 9',
  insights: 'M5 20V12M12 20V5M19 20v-6',
};
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
const TABS = [['review', 'Review', 'review'], ['', 'Specs', 'specs'], ['map', 'Map', 'map'], ['insights', 'Insights', 'insights']] as const;
const GEAR = 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z';

/** The four destinations. Rendered twice (header and bottom bar); CSS shows one per screen size. */
function MainNav({ route, className }: { route: string; className: string }) {
  const me = active()!;
  return (
    <nav className={className} aria-label="Main">
      {TABS.map(([to, label, icon]) => {
        const here = route === to || (to === 'map' && route === 'kinds') || (to === '' && ['specs', 'browse', 'k', 't', 's'].includes(route));
        return (
          <a key={to} href={`#/${to}`} aria-current={here ? 'page' : undefined}>
            <Icon d={ICON[icon]} /><span>{label}</span>{to === 'review' && canSettle(me) && <Waiting n={me.pending} />}
          </a>
        );
      })}
    </nav>
  );
}

function Switcher() {
  const me = active();
  const all = saved();
  const [q, setQ] = useState('');
  const shown = all.filter((s) => `${s.project.name} ${s.project.repo ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const close = (e: React.MouseEvent) => (e.target as HTMLElement).closest('a') && document.getElementById('projects')?.hidePopover();
  return (
    <div id="projects" popover="auto" className="pop switch-pop" aria-label="Projects" onClick={close}>
      <p className="pop-title">Projects</p>
      {all.length > 3 && <input type="search" className="pop-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project…" aria-label="Find a project" autoComplete="off" />}
      <ul className="plist">
        {shown.map((s) => (
          <li key={s.token}>
            <button className="prow" aria-current={s.token === me?.token || undefined} onClick={() => s.token === me?.token ? document.getElementById('projects')?.hidePopover() : openProject(s)}>
              <ProjectTile name={s.project.name} />
              <span className="pname"><b>{s.project.name}</b><small>{s.project.repo ?? s.project.id}</small><small className="role">{s.role}</small></span>
              {canSettle(s) && <Waiting n={s.pending} />}
              {s.token === me?.token && <svg className="tick" viewBox="0 0 24 24" aria-label="Current"><path d="M5 12l5 5 9-10" /></svg>}
            </button>
          </li>
        ))}
        {!shown.length && <li className="note">No project matches.</li>}
      </ul>
      <div className="pop-foot">
        {canSettle(me) && <a href="#/project/settings">Settings for {me!.project.name}</a>}
        <a href="#/projects">All projects</a>
        <a className="button" href="#/new">+ New project</a>
      </div>
    </div>
  );
}

function Account() {
  const me = active();
  const name = session.login ?? me?.id ?? '';
  const close = (e: React.MouseEvent<HTMLElement>) => (e.target as HTMLElement).closest('a') && e.currentTarget.hidePopover();
  return (
    <>
      {me && <ShareButton />}
      {me && <a className="gear" href="#/project/settings" aria-label="Project settings" title="Project settings"><Icon d={GEAR} /></a>}
      <button className="avatar-btn" popoverTarget="account" aria-label="Account">
        {session.login && !session.login.includes('@')
          ? <img src={`https://github.com/${encodeURIComponent(session.login)}.png?size=64`} alt="" width="32" height="32" />
          : <span className="ptile" aria-hidden="true">{name.slice(0, 1).toUpperCase() || '?'}</span>}
      </button>
      <nav id="account" popover="auto" className="pop menu" aria-label="Account" onClick={close}>
        {session.login ? <p className="pop-title">Signed in as <b>{session.login}</b></p> : me && <p className="pop-title">Using a token as <b>{me.id}</b></p>}
        {me && <a href="#/project/settings">Project settings</a>}
        {me && <a href="#/project/settings?connect">Connect an AI tool</a>}
        <a href="#/projects">Your projects</a>
        {session.login && <a href="#/connections">Agent connections</a>}
        <a href="/docs/day-to-day/">Help and docs</a>
        <a href="#/appearance">Appearance</a>
        {me && <a href="#/tour">Take the tour</a>}
        <a href="/">SpecKeel home site</a>
        <hr />
        <a href="#/token" className="quiet-link">Advanced: use a token</a>
        {session.login && <button className="menu-item" onClick={signOut}>Sign out</button>}
      </nav>
    </>
  );
}

export function Shell({ route, children }: { route: string; children: React.ReactNode }) {
  const me = active();
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className="bar">
        <a className="mark" href="#/" aria-label="SpecKeel home">
          <img src="/assets/brand/mark-128.webp" alt="" width="36" height="36" /><span className="word">SpecKeel</span>
        </a>
        {me && (
          <button className="switcher" popoverTarget="projects" aria-label={`Project: ${me.project.name}. Switch project`}>
            <ProjectTile name={me.project.name} />
            <span className="pname"><b>{me.project.name}</b>{me.project.repo && <small>{me.project.repo}</small>}</span>
            <svg className="chev down" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
        )}
        {me && <MainNav route={route} className="nav-top" />}
        {(me || session.login) && <Account />}
        {me && <Switcher />}
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      {me && <MainNav route={route} className="tabbar" />}
    </>
  );
}
