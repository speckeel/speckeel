import { DataDiagram } from './erd.tsx';
import { StrictMode, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '@fontsource/atkinson-hyperlegible-next/400.css';
import '@fontsource/atkinson-hyperlegible-next/700.css';
import '@fontsource/atkinson-hyperlegible-next/800.css';
import '@fontsource/atkinson-hyperlegible-mono/400.css';
import './style.css';
import { Appearance, applyTheme, loadTheme } from './theme.tsx';
import { active, call, chosen, loadSession, saved, session, type Ev, type Rec, type Row } from './api.ts';
import { noteSession, rememberSignInClicks, trackPage, watchCrashes } from './track.ts';
import { StateDiagram } from './diagram.tsx';
import { SwimlaneDiagram } from './swimlane.tsx';
import { RecordView, Raw, RuleEdit } from './record.tsx';
import { Shell } from './nav.tsx';
import { Projects } from './projects.tsx';
import { SignIn, UseToken } from './account.tsx';
import { ProjectSettings } from './project-settings.tsx';
import { CliApprove, Join, NewProject } from './onboard.tsx';
import { ConnectAgent, Connections } from './agents.tsx';
import { Chip, Failed, PageHead, Rows, day, time, useLoad, useRows, verb, yoloMark } from './shared.tsx';
import { KIND, KindIcon, KindTag, Legend, kindOf } from './kinds.tsx';
import { Deck } from './review.tsx';
import { loadView, peekReviewScroll } from './review-views.tsx';
import { MapPage, ProjectMap } from './graph.tsx';
import { Insights } from './insights.tsx';
import { SpecDoc } from './specs.tsx';
import { Calm, Tour, toured } from './tour.tsx';
import { WaitingOnYou } from './discussion.tsx';

applyTheme(loadTheme());

const useHash = () => {
  const [hash, set] = useState(location.hash);
  useEffect(() => {
    // Native View Transitions between pages, skipped when the user asks for less motion.
    const on = () => {
      document.querySelectorAll<HTMLElement>('[popover]:popover-open').forEach((p) => p.hidePopover());
      const swap = () => {
        flushSync(() => set(location.hash));
        // The review list remembers where you were. Every other page still opens at the top.
        const route = location.hash.replace(/^#\/?/, '').split('?')[0];
        const y = route === 'review' && loadView() !== 'swipe' ? peekReviewScroll() : null;
        scrollTo(0, y ?? 0);
      };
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
  useEffect(() => { trackPage(); }, [location.hash]);
  const [, rerender] = useState(0);
  // Waiting counts (Review badge, switcher) come from the session: refresh it on each move.
  useEffect(() => { if (session.login) loadSession().then(() => rerender((n) => n + 1)); }, [location.hash]);
  const me = active();
  const frame = (page: React.ReactNode, at = route) => <Shell route={at}>{page}</Shell>;
  if (route === 'new') return frame(<NewProject repo={rest.length === 2 ? rest.join('/') : undefined} />);
  if (route === 'link') return frame(<NewProject link={rest[0]} repo={rest.length === 3 ? rest.slice(1).join('/') : undefined} />);
  if (route === 'join') return frame(<Join code={rest[0]} />);
  if (route === 'cli') return frame(<CliApprove id={rest[0]} />);
  if (route === 'connect') return frame(<ConnectAgent id={rest[0]} />);
  if (route === 'connections') return frame(<Connections />);
  if (route === 'token') return frame(<UseToken />);
  if (route === 'appearance') return frame(<Appearance />);
  if (!me) return frame(session.login ? <Projects /> : <SignIn />);
  if (route === 'projects' || (!route && saved().length > 1 && !chosen())) return frame(<Projects />, 'projects');
  const [a, b] = rest;
  const page =
    route === 'review' ? <Deck /> :
    route === 'kinds' ? <Legend /> :
    route === 'map' ? (a ? <MapPage id={a} /> : <ProjectMap />) :
    route === 'insights' ? <Insights /> :
    route === 'project' ? <ProjectSettings /> :
    route === 'rule' ? <RuleEdit id={a} /> :
    route === 'r' && b === 'raw' ? <Raw id={a} /> :
    route === 'r' ? <RecordView id={a} /> :
    route === 'k' || route === 't' || route === 's' ? <Area by={route} value={a} /> :
    route === 'browse' ? <Browse /> :
    route === 'activity' ? <Activity /> :
    <Home />;
  // key: a project switch remounts everything so no data from the other project lingers.
  const tour = route === 'tour' || !toured();
  return (
    <Shell route={route} key={me.token}>
      {page}
      {tour && <Tour onDone={() => { if (route === 'tour') location.hash = '#/'; else rerender((n) => n + 1); }} />}
    </Shell>
  );
}

function Home() {
  const me = active()!;
  const human = me.role === 'owner' || me.role === 'reviewer';
  const [rows] = useRows();
  const [mine] = useLoad(() => call<{ project: { repo: string | null; connected: boolean } }>('me'), []);
  if (!rows.data) return <Failed error={rows.error} />;
  const all = rows.data;
  const needs = all.filter((r) => human ? r.status === 'in-review' : r.status === 'rejected');
  const count = (f: (r: Row) => boolean) => all.filter(f).length;
  const open = (r: Row) => r.status !== 'rejected';
  const health = [
    { n: count((r) => r.status === 'draft'), label: 'drafts', href: '#/s/draft' },
    { n: count((r) => r.status === 'in-review'), label: 'in review', href: '#/s/in-review' },
    { n: count((r) => r.kind === 'DEC' && open(r) && r.status !== 'approved'), label: 'open decisions', href: '#/k/DEC' },
    // DEC-035: a gap marked built is fixed, so it is no longer open.
    { n: count((r) => r.kind === 'GAP' && open(r) && r.build?.state !== 'built'), label: 'open gaps', href: '#/k/GAP' },
  ];
  const lost = mine.data?.project.repo && !mine.data.project.connected ? mine.data.project.repo : null;
  const unlinked = mine.data && !mine.data.project.repo;
  return (
    <>
      {lost && (
        <p className="banner" role="alert">
          <span>The SpecKeel app is no longer installed on <b>{lost}</b>, so cards are not reaching git.</span>
          {me.role === 'owner' && <a className="button small" href={`#/link/${me.project.id}/${lost}`}>Reinstall</a>}
        </p>
      )}
      {unlinked && (
        <p className="banner">
          <span><b>Cards are not saved to GitHub yet.</b> Installing the app only gives SpecKeel permission. Choose the repository this project should save its cards to.</span>
          {me.role === 'owner' ? <a className="button small" href={`#/link/${me.project.id}`}>Choose repository</a> : <a className="button small secondary" href="#/project/settings">Settings</a>}
        </p>
      )}
      {human && needs.length > 0 && (
        <section className="needs compact" aria-labelledby="needs-h">
          <h2 id="needs-h">{needs.length} {needs.length === 1 ? 'card waits' : 'cards wait'} for you</h2>
          <a className="button deck-cta" href="#/review">
            <span className="fanned" aria-hidden="true">{[...new Set(needs.map((r) => r.kind))].slice(0, 3).map((k) => <KindIcon key={k} kind={k} size="s" />)}</span>
            Review {needs.length} {needs.length === 1 ? 'card' : 'cards'}
          </a>
        </section>
      )}
      <WaitingOnYou />
      {!human && needs.length > 0 && <section className="needs"><h2>Sent back to you</h2><NeedsList rows={needs} /></section>}
      {/* Above the spec document: below it, they showed for a moment and then dropped out of sight once it loaded. */}
      <nav className="health no-print" aria-label="More">
        {health.map((h) => <a key={h.label} href={h.href} className={h.n ? '' : 'zero'}><b>{h.n}</b>{h.label}</a>)}
      </nav>
      <p className="no-print spec-more"><a href="#/browse">Browse all cards</a> <a href="#/activity">Recent activity</a></p>
      <SpecDoc />
    </>
  );
}

function Activity() {
  const [rows] = useRows();
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const [events] = useLoad(() => call<Ev[]>('events', { since, limit: 300 }), []);
  const titles = new Map((rows.data ?? []).map((r) => [r.id, r.title]));
  const days = new Map<string, Ev[]>();
  for (const e of events.data ?? []) days.set(day(e.at), [...(days.get(day(e.at)) ?? []), e]);
  return (
    <>
      <PageHead back={['#/', 'Specs']} title="Last 7 days" />
      <section className="timeline">
        {!days.size && <p className="empty">No activity this week.</p>}
        {[...days].map(([d, evs]) => (
          <div key={d} className="day">
            <h3>{d}</h3>
            <ul>
              {evs.map((e) => (
                <li key={e.id}>
                  <time>{time(e.at)}</time>
                  <span>
                    <b>{e.actor}</b> {verb(e.type)}{yoloMark(e.data)}{' '}
                    {e.record_id ? <a href={`#/r/${e.record_id}`}>{titles.get(e.record_id) ?? e.record_id}</a> : null}
                    {(e.type === 'comment' || e.type === 'log' || e.type === 'reject' || e.type === 'withdraw' || e.data?.yolo) && e.reason && <q>{e.reason}</q>}
                    {(e.type === 'agent-connected' || e.type === 'token-revoked' || e.type === 'invite-accepted' || e.type === 'configure' || e.type === 'yolo-on' || e.type === 'yolo-off') && ` ${e.reason}`}
                    {e.type.startsWith('git-') && (typeof e.data?.url === 'string' && /^https:\/\/github\.com\//i.test(e.data.url)
                      ? <a href={e.data.url} target="_blank" rel="noreferrer">{e.reason}</a>
                      : e.reason)}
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
      <PageHead back={['#/', 'Home']} title="Browse" lede={<>Every card, by kind and tag. <a href="#/kinds">What the kinds mean</a></>} />
      {!kinds.length && <div className="empty-state"><Calm /><p className="lede">No cards yet. Connect an agent and ask it to backfill your repo.</p><a className="button" href="#/project/settings">Connect an agent</a></div>}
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
  const entities = by === 'k' && value === 'ENTITY';
  const visual = by === 'k' && (value === 'SM' || value === 'FLOW' || entities);
  // Diagrams need bodies, which find leaves out; areas are small, so read each record.
  // The data diagram keeps sent-back entities (not withdrawn ones), so a line to one still shows (SC-035).
  const [full] = useLoad(() => visual && rows.data ? Promise.all(rows.data.filter((r) => entities ? !r.tags?.includes('withdrawn') : r.status !== 'rejected')
    .map((r) => call<Rec>('get', { id: r.id }))) : Promise.resolve([]), [visual, rows.data]);
  // The promises behind the data diagram's marks, read once for their titles.
  const [promises] = useLoad(async () => {
    const ids = [...new Set((entities ? full.data ?? [] : []).flatMap((r) => r.links.filter((l) => l.rel === 'constrains' && l.to === r.id).map((l) => l.from)))];
    const got = await Promise.all(ids.map((id) => call<Rec>('get', { id }).catch(() => undefined)));
    return new Map(got.filter((x): x is Rec => !!x).map((x) => [x.id, { id: x.id, title: x.title, statement: (x.body as { statement?: string }).statement }]));
  }, [entities, full.data]);
  if (!rows.data) return <Failed error={rows.error} />;
  const owner = active()!.role === 'owner';
  return (
    <>
      <PageHead back={['#/browse', 'Browse']} title={<span className="area-h">{by === 'k' && <KindIcon kind={value} size="l" />}{BY_LABEL[by](value)}</span>}
        action={by === 'k' && value === 'RULE' && owner && <a className="button small" href="#/rule">New rule</a>} />
      {entities ? <figure className="figure"><DataDiagram entities={full.data ?? []} promises={promises.data ?? undefined} /></figure>
      : visual ? (full.data ?? []).map((r) => (
        <figure key={r.id} className="figure">
          <figcaption><a href={`#/r/${r.id}`}>{r.title}</a> <Chip status={r.status} /></figcaption>
          {r.kind === 'SM' ? <StateDiagram body={r.body as any} /> : <SwimlaneDiagram body={r.body} />}
        </figure>
      )) : <StatusBar rows={rows.data} />}
      <Rows rows={rows.data} empty="No records here yet." />
    </>
  );
}

/** The visual for kinds without a diagram: how much of this area is settled. */
function StatusBar({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  const order = ['approved', 'in-review', 'draft', 'rejected'] as const;
  const parts = order.map((s) => ({ s, n: rows.filter((r) => r.status === s).length })).filter((p) => p.n);
  return (
    <figure className="statusbar" aria-label={parts.map((p) => `${p.n} ${p.s}`).join(', ')}>
      <div>{parts.map((p) => <span key={p.s} className={p.s} style={{ flexGrow: p.n }} />)}</div>
      <figcaption>{parts.map((p) => <span key={p.s}><i className={p.s} />{p.n} {p.s.replace('-', ' ')}</span>)}</figcaption>
    </figure>
  );
}

const root = document.getElementById('root');
watchCrashes();
rememberSignInClicks();
if (root) loadSession().then(() => {
  noteSession(session.login ?? active()?.id ?? null);
  createRoot(root).render(<StrictMode><App /></StrictMode>);
});
