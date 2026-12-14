import { StrictMode, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '@fontsource/atkinson-hyperlegible-next/400.css';
import '@fontsource/atkinson-hyperlegible-next/700.css';
import '@fontsource/atkinson-hyperlegible-next/800.css';
import '@fontsource/atkinson-hyperlegible-mono/400.css';
import './style.css';
import { active, addToken, call, forget, loadSession, saved, session, signOut, use, type Ev, type Rec, type Row } from './api.ts';
import { FlowDiagram, StateDiagram } from './diagram.tsx';
import { RecordView, Raw, RuleEdit } from './record.tsx';
import { CliApprove, NewProject } from './onboard.tsx';
import { Access, ConnectAgent, HowToConnect } from './agents.tsx';
import { Chip, Failed, Rows, day, time, useLoad, useRows, verb } from './shared.tsx';
import { KIND, KindIcon, KindTag, Legend, kindOf } from './kinds.tsx';
import { Deck } from './review.tsx';
import { MapPage, ProjectMap } from './graph.tsx';
import { Insights } from './insights.tsx';
import { Calm, Tour, toured } from './tour.tsx';

const useHash = () => {
  const [hash, set] = useState(location.hash);
  useEffect(() => {
    // Native View Transitions between pages, skipped when the user asks for less motion.
    const on = () => {
      document.querySelector<HTMLElement>('#menu:popover-open')?.hidePopover();
      const swap = () => { flushSync(() => set(location.hash)); scrollTo(0, 0); };
      if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(swap);
      else swap();
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash.replace(/^#\/?/, '').split('?')[0].split('/').map(decodeURIComponent);
};

export function App() {
  const [route, ...rest] = useHash();
  const [, rerender] = useState(0);
  const me = active();
  if (route === 'new') return <Shell home={false}><NewProject repo={rest.length === 2 ? rest.join('/') : undefined} /></Shell>;
  if (route === 'cli') return <Shell home={false}><CliApprove id={rest[0]} /></Shell>;
  if (route === 'connect') return <Shell home={false}><ConnectAgent id={rest[0]} /></Shell>;
  if (!me || route === 'settings') return <Shell home={!me}><Settings /></Shell>;
  const [a, b] = rest;
  const page =
    route === 'review' ? <Deck /> :
    route === 'kinds' ? <Legend /> :
    route === 'map' ? (a ? <MapPage id={a} /> : <ProjectMap />) :
    route === 'insights' ? <Insights /> :
    route === 'r' && b === 'raw' ? <Raw id={a} /> :
    route === 'r' && b === 'edit' ? <RuleEdit id={a} /> :
    route === 'r' ? <RecordView id={a} /> :
    route === 'new' ? <RuleEdit /> :
    route === 'k' || route === 't' || route === 's' ? <Area by={route} value={a} /> :
    route === 'browse' ? <Browse /> :
    <Home />;
  // key: a project switch remounts everything so no data from the other project lingers.
  const tour = route === 'tour' || !toured();
  return (
    <Shell home={!route} key={me.token}>
      {page}
      {tour && <Tour onDone={() => { if (route === 'tour') location.hash = '#/'; else rerender((n) => n + 1); }} />}
    </Shell>
  );
}

function Shell({ home, children }: { home: boolean; children: React.ReactNode }) {
  const me = active();
  const all = saved();
  return (
    <>
      <header className="bar">
        <a className="mark" href="#/" aria-label={home ? 'SpecKeel' : 'SpecKeel, back to home'}>
          <img src="/assets/brand/mark-128.webp" alt="" width="36" height="36" /><span className="word">SpecKeel</span>
        </a>
        {me && (all.length > 1
          ? <select className="project" aria-label="Project" value={me.token} onChange={(e) => { use(e.target.value); location.hash = '#/'; location.reload(); }}>
              {all.map((s) => <option key={s.token} value={s.token}>{s.project.name} as {s.id}</option>)}
            </select>
          : <span className="project">{me.project.name}</span>)}
        {me && <a className="who" href="#/settings" aria-label="Tokens and identity">{me.id}<small>{me.role}</small></a>}
        <button className="menu-btn" popoverTarget="menu" aria-label="Menu">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <nav id="menu" popover="auto" className="menu" aria-label="Menu" onClick={(e) => (e.target as HTMLElement).closest('a') && e.currentTarget.hidePopover()}>
          {me && <><a href="#/review">Review deck</a><a href="#/browse">Browse all cards</a><a href="#/map">Map</a><a href="#/insights">Insights</a><a href="#/kinds">What the cards mean</a><a href="#/tour">Take the tour</a><hr /></>}
          <a href="/docs/day-to-day/">Help and docs</a>
          <a href="/docs/review-deck/">How the deck works</a>
          <a href="/docs/map/">See how things connect</a>
          <a href="/docs/learning/">How agents learn your style</a>
          <a href="/">SpecKeel home site</a>
          <hr />
          <a href="#/settings">Tokens and settings</a>
        </nav>
      </header>
      <main>{children}</main>
    </>
  );
}

function Home() {
  const me = active()!;
  const human = me.role === 'owner' || me.role === 'reviewer';
  const [rows] = useRows();
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const [events] = useLoad(() => call<Ev[]>('events', { since, limit: 300 }), []);
  const [mine] = useLoad(() => call<{ project: { repo: string | null; connected: boolean } }>('me'), []);
  if (!rows.data) return <Failed error={rows.error} />;
  const all = rows.data;
  const needs = all.filter((r) => human ? r.status === 'in-review' : r.status === 'rejected');
  const count = (f: (r: Row) => boolean) => all.filter(f).length;
  const open = (r: Row) => !['rejected', 'superseded'].includes(r.status);
  const health = [
    { n: count((r) => r.status === 'draft'), label: 'drafts', href: '#/s/draft' },
    { n: count((r) => r.status === 'in-review'), label: 'in review', href: '#/s/in-review' },
    { n: count((r) => r.kind === 'DEC' && open(r) && r.status !== 'approved'), label: 'open decisions', href: '#/k/DEC' },
    { n: count((r) => r.kind === 'GAP' && open(r)), label: 'open gaps', href: '#/k/GAP' },
  ];
  const titles = new Map(all.map((r) => [r.id, r.title]));
  const days = new Map<string, Ev[]>();
  for (const e of events.data ?? []) days.set(day(e.at), [...(days.get(day(e.at)) ?? []), e]);

  const lost = mine.data?.project.repo && !mine.data.project.connected ? mine.data.project.repo : null;
  return (
    <>
      {lost && (
        <p className="error" role="alert">
          The SpecKeel app is no longer installed on {lost}, so records are not reaching git. <a href={`#/new/${lost}`}>Reinstall</a>
        </p>
      )}
      <section className="needs" aria-labelledby="needs-h">
        <h1 id="needs-h">{needs.length ? `${needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} you` : 'Nothing needs you'}</h1>
        {human && needs.length > 0 && (
          <a className="button deck-cta" href="#/review">
            <span className="fanned" aria-hidden="true">{[...new Set(needs.map((r) => r.kind))].slice(0, 3).map((k) => <KindIcon key={k} kind={k} size="s" />)}</span>
            Review {needs.length} {needs.length === 1 ? 'card' : 'cards'}
          </a>
        )}
        {needs.length ? <NeedsList rows={needs} /> : (
          <div className="empty-state">
            <Calm />
            <p className="lede">{human ? 'Calm waters. Agents send cards here when they are ready for you.' : 'None of your records were sent back.'}</p>
          </div>
        )}
      </section>

      <nav className="health" aria-label="Health">
        {health.map((h) => <a key={h.label} href={h.href} className={h.n ? '' : 'zero'}><b>{h.n}</b>{h.label}</a>)}
      </nav>

      <section className="timeline" aria-labelledby="tl-h">
        <div className="section-head"><h2 id="tl-h">Last 7 days</h2><a href="#/browse">Browse all</a></div>
        {!days.size && <p className="empty">No activity this week.</p>}
        {[...days].map(([d, evs]) => (
          <div key={d} className="day">
            <h3>{d}</h3>
            <ul>
              {evs.map((e) => (
                <li key={e.id}>
                  <time>{time(e.at)}</time>
                  <span>
                    <b>{e.actor}</b> {verb(e.type)}{' '}
                    {e.record_id ? <a href={`#/r/${e.record_id}`}>{titles.get(e.record_id) ?? e.record_id}</a> : null}
                    {(e.type === 'comment' || e.type === 'log' || e.type === 'reject') && e.reason && <q>{e.reason}</q>}
                    {(e.type === 'agent-connected' || e.type === 'token-revoked') && e.reason}
                    {e.type.startsWith('git-') && (e.data?.url ? <a href={e.data.url} target="_blank" rel="noreferrer">{e.reason}</a> : e.reason)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </>
  );
}

const ACTION: Record<string, string> = { DEC: 'Decide', CR: 'Review change' };

function NeedsList({ rows }: { rows: Row[] }) {
  return (
    <ul className="queue">
      {rows.map((r) => (
        <li key={r.id} className={`k-${r.kind}`}>
          <a href={`#/r/${r.id}`}>
            <span className="q-kind"><KindTag kind={r.kind} id={r.id} /></span>
            <span className="q-title">{r.title}</span>
            {r.summary && <span className="q-summary">{r.summary}</span>}
            <span className="q-cta">{r.status === 'rejected' ? 'Rework' : ACTION[r.kind] ?? 'Review'}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Browse() {
  const [rows] = useRows();
  if (!rows.data) return <Failed error={rows.error} />;
  const kinds = Object.keys(KIND).map((k) => ({ k, n: rows.data!.filter((r) => r.kind === k).length })).filter((x) => x.n);
  const tags = [...new Set(rows.data.flatMap((r) => r.tags))].sort();
  return (
    <>
      <div className="section-head"><h1>Browse</h1><a href="#/kinds">What do these mean?</a></div>
      {!kinds.length && <div className="empty-state"><Calm /><p className="lede">No cards yet. Connect an agent and ask it to backfill your repo.</p><a className="button" href="#/settings">Connect an agent</a></div>}
      <ul className="kinds">
        {kinds.map(({ k, n }) => <li key={k}><a href={`#/k/${k}`}><KindIcon kind={k} /><span>{KIND[k].plural}<small>{KIND[k].says}</small></span><b>{n}</b></a></li>)}
      </ul>
      {!!tags.length && (<><h2>Tags</h2><p className="tags">{tags.map((t) => <a key={t} href={`#/t/${t}`}>{t}</a>)}</p></>)}
    </>
  );
}

const BY_LABEL = { k: (v: string) => kindOf(v).plural, t: (v: string) => `Tagged ${v}`, s: (v: string) => ({ draft: 'Drafts', 'in-review': 'In review' }[v] ?? v) };

function Area({ by, value }: { by: 'k' | 't' | 's'; value: string }) {
  const [rows] = useLoad(() => call<Row[]>('find', { [{ k: 'kind', t: 'tag', s: 'status' }[by]]: value, limit: 2000 }), [by, value]);
  const visual = by === 'k' && (value === 'SM' || value === 'FLOW');
  // Diagrams need bodies, which find leaves out; areas are small, so read each record.
  const [full] = useLoad(() => visual && rows.data ? Promise.all(rows.data.filter((r) => r.status !== 'rejected').map((r) => call<Rec>('get', { id: r.id }))) : Promise.resolve([]), [visual, rows.data]);
  if (!rows.data) return <Failed error={rows.error} />;
  const owner = active()!.role === 'owner';
  return (
    <>
      <div className="section-head">
        <h1 className="area-h">{by === 'k' && <KindIcon kind={value} size="l" />}{BY_LABEL[by](value)}</h1>
        {by === 'k' && value === 'RULE' && owner && <a className="button small" href="#/new">New rule</a>}
      </div>
      {visual ? (full.data ?? []).map((r) => (
        <figure key={r.id} className="figure">
          <figcaption><a href={`#/r/${r.id}`}>{r.title}</a> <Chip status={r.status} /></figcaption>
          {r.kind === 'SM' ? <StateDiagram body={r.body as any} /> : <FlowDiagram body={r.body as any} />}
        </figure>
      )) : <StatusBar rows={rows.data} />}
      <Rows rows={rows.data} empty="No records here yet." />
    </>
  );
}

/** The visual for kinds without a diagram: how much of this area is settled. */
function StatusBar({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  const order = ['approved', 'in-review', 'draft', 'rejected', 'superseded'] as const;
  const parts = order.map((s) => ({ s, n: rows.filter((r) => r.status === s).length })).filter((p) => p.n);
  return (
    <figure className="statusbar" aria-label={parts.map((p) => `${p.n} ${p.s}`).join(', ')}>
      <div>{parts.map((p) => <span key={p.s} className={p.s} style={{ flexGrow: p.n }} />)}</div>
      <figcaption>{parts.map((p) => <span key={p.s}><i className={p.s} />{p.n} {p.s.replace('-', ' ')}</span>)}</figcaption>
    </figure>
  );
}

function Settings() {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string>();
  const me = active();
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await addToken(token.trim()); location.hash = '#/'; location.reload(); } catch (err: any) { setError(err.reason ?? err.message); }
  };
  return (
    <>
      {me ? <h1>Tokens</h1> : (
        <div className="hero">
          <img src="/assets/brand/logo-320.webp" alt="SpecKeel logo: a galleon with SK on its sail" width="132" height="132" />
          <h1>SpecKeel</h1>
          <p>Approve the specs and decisions your agents build from.</p>
        </div>
      )}
      {session.login
        ? <p className="lede">Signed in with GitHub as <b>{session.login}</b>. <a href="#/new">New project</a> <button className="quiet" onClick={signOut}>Sign out</button></p>
        : session.github && <p><a className="button" href="/auth/github">Sign in with GitHub</a></p>}
      <p className="lede">{session.github ? 'Or paste' : 'Paste'} the token for your identity. It is kept in this browser only.</p>
      <form onSubmit={add} className="stack">
        <label>Token<input value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} placeholder="sk_…" required /></label>
        <button type="submit">Connect</button>
        <Failed error={error} />
      </form>
      {saved().length > 0 && (
        <ul className="rows tokens">
          {saved().map((s) => (
            <li key={s.token}>
              <span><b>{s.id}</b> {s.role} in {s.project.name}{s.token === me?.token && ' (active)'}</span>
              {!s.token.startsWith('gh:') && <button className="quiet" onClick={() => { forget(s.token); location.reload(); }}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {me && <HowToConnect project={me.project.id} />}
      {me?.role === 'owner' && <Access />}
    </>
  );
}

const root = document.getElementById('root');
if (root) loadSession().then(() => createRoot(root).render(<StrictMode><App /></StrictMode>));
