// The public read-only spec: what someone sees when an owner sends them a link. No sign-in, no navigation, nothing to change.
// The token comes after the # in /view#<token>, so it never reaches the server in the path; it goes to /public/spec in a header.
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/atkinson-hyperlegible-next/400.css';
import '@fontsource/atkinson-hyperlegible-next/700.css';
import '@fontsource/atkinson-hyperlegible-next/800.css';
import '@fontsource/atkinson-hyperlegible-mono/400.css';
import './style.css';
import { applyTheme, loadTheme } from './theme.tsx';
import type { Rec } from './api.ts';
import { LEVELS, SpecEntry, groupByPart, type Level } from './specs.tsx';
import { kindOf } from './kinds.tsx';


type Shared = {
  project: { name: string };
  link: { level: Level; statuses: string[]; kinds: string[] | null; expires_at: string };
  records: Partial<Rec>[];
  edges: { from: string; to: string; source: 'link' | 'body' | 'term' }[];
};

/** The server sends only what the link allows; fill the rest with empties so the shared spec components can draw it. */
const asRec = (r: Partial<Rec>): Rec => ({
  summary: '', explain: '', body: {}, scope: 'v1', source: '', created_by: '', updated_by: '', glossary: [], approved_by: null,
  approved_at: null, created_at: '', updated_at: '', links: [], tags: [], version: 0, ...r,
} as Rec);

const STATUS_WORDS: Record<string, string> = { approved: 'approved', 'in-review': 'in review', rejected: 'sent back', draft: 'draft' };
export const describeLink = (l: Shared['link']) => {
  const which = l.statuses.length === 1 && l.statuses[0] === 'approved' ? 'Approved cards' : `Cards ${l.statuses.map((s) => STATUS_WORDS[s] ?? s).join(', ')}`;
  const kinds = l.kinds ? `: ${l.kinds.map((k) => kindOf(k).name.toLowerCase()).join(', ')}` : '';
  return `${which}${kinds}`;
};

export function SharedSpec({ data }: { data: Shared }) {
  const recs = data.records.map(asRec);
  const byId = new Map(recs.map((r) => [r.id, r]));
  const groups = groupByPart(recs, data.edges).filter((g) => g.recs.length || g.mod);
  const level = data.link.level;
  const until = new Date(data.link.expires_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const slug = (id?: string) => `part-${id ?? 'rest'}`;
  // Cards point at each other with #/r/ID: here that scrolls to the card on this page, and keeps the link's # intact.
  const jump = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    const id = a?.getAttribute('href')?.match(/^#\/r\/(.+)$/)?.[1];
    if (!id) return;
    e.preventDefault();
    document.getElementById(`card-${id}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  return (
    <main className="shared" onClick={jump}>
      <article className="spec" data-level={level}>
        <p className="shared-bar no-print"><span className="shared-badge">Read only</span> Shared from SpecKeel until {until}</p>
        <header className="spec-head">
          <h1>{data.project.name}</h1>
          <div className="spec-tools no-print"><button className="small secondary" onClick={() => print()}>Print or save as PDF</button></div>
        </header>
        <p className="lede">{describeLink(data.link)}. {LEVELS.find(([l]) => l === level)![1]}.</p>
        {!recs.length ? <p className="empty">Nothing to show yet: no card matches what this link shares.</p> : (
          <>
            {groups.length > 1 && level !== 'titles' && (
              <nav className="toc no-print" aria-label="Contents">
                <h2>Contents</h2>
                <ol>{groups.map((g) => <li key={slug(g.mod?.id)}><a href={`#/r/${g.mod?.id ?? ''}`} onClick={(e) => { e.preventDefault(); document.getElementById(slug(g.mod?.id))?.scrollIntoView(); }}>{g.mod?.title ?? 'Not in a part yet'}</a> <small>{g.recs.length}</small></li>)}</ol>
              </nav>
            )}
            {groups.map((g) => (
              <section key={slug(g.mod?.id)} id={slug(g.mod?.id)} className="part">
                <h2 id={g.mod ? `card-${g.mod.id}` : undefined}>{g.mod?.title ?? 'Not in a part yet'}</h2>
                {g.mod?.summary && level !== 'titles' && <p className="lede">{g.mod.summary}</p>}
                {level === 'titles'
                  ? <ul className="outline">{g.recs.map((r) => <SpecEntry key={r.id} anchor={`card-${r.id}`} r={r} level={level} byId={byId} />)}</ul>
                  : g.recs.map((r) => <SpecEntry key={r.id} anchor={`card-${r.id}`} r={r} level={level} byId={byId} />)}
              </section>
            ))}
          </>
        )}
        <p className="foot shared-foot">Made with <a href="/" rel="noreferrer">SpecKeel</a>: specs people approve before agents build.</p>
      </article>
    </main>
  );
}

function View() {
  const [state, set] = useState<{ data?: Shared; error?: string }>({});
  useEffect(() => {
    const token = decodeURIComponent(location.hash.slice(1));
    if (!token) return set({ error: 'This link is missing its key. Ask the person who shared it to send it again.' });
    fetch('/public/spec', { headers: { 'x-speckeel-share': token }, referrerPolicy: 'no-referrer', cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error?.reason ?? 'This link could not be opened. Try again in a minute.');
        document.title = `${body.project.name} · shared spec`;
        set({ data: body });
      })
      .catch((e) => set({ error: e.message }));
  }, []);
  if (state.error) return <main className="shared"><h1>Can't open this spec</h1><p className="error" role="alert">{state.error}</p></main>;
  if (!state.data) return <main className="shared"><p className="note" role="status">Loading the spec…</p></main>;
  return <SharedSpec data={state.data} />;
}

// Boot only in a browser, so tests can import the page's parts.
if (typeof document !== 'undefined' && document.getElementById('root')) {
  applyTheme(loadTheme());
  createRoot(document.getElementById('root')!).render(<StrictMode><View /></StrictMode>);
}
