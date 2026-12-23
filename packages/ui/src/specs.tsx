// The spec as a document: approved cards grouped by the part of the app (MOD) they belong to, readable top to bottom,
// printable to PDF (print stylesheet) and downloadable as Markdown, each at a chosen level of detail.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { active, call, type Build, type Rec, type Status } from './api.ts';
import { BUILD_LABELS, BuildBadge, BuildCounts } from './build.tsx';
import { Diagram } from './wording.tsx';
import { cardId, highlight, matches, words } from './search.ts';
import { KindBody } from './cards.tsx';
import { KindTag, kindOf } from './kinds.tsx';
import { ShareButton } from './share.tsx';
import { AddCard } from './add-card.tsx';
import { Sheet } from './review.tsx';
import { Chip, Failed, useLoad, yoloMark } from './shared.tsx';

type Edge = { from: string; to: string; source: 'link' | 'body' | 'term' };
type Filter = 'approved' | 'in-review' | 'rejected' | 'all';
const FILTERS: [Filter, string][] = [['approved', 'Approved'], ['in-review', 'In review'], ['rejected', 'Sent back'], ['all', 'All']];
const HIDDEN = new Set(['CR', 'RULE', 'SKILL', 'WORK']); // how agents work, not what the app is
type Group = { mod: Rec | null; recs: Rec[]; total?: number };

/** How much of each card goes into a PDF or Markdown export. The page on screen is always 'standard'. */
export type Level = 'titles' | 'summaries' | 'standard' | 'full';
export const LEVELS: [Level, string, string][] = [
  ['titles', 'Titles only', 'A short outline: each part and the names of its cards.'],
  ['summaries', 'Titles and summaries', 'One plain sentence under each card.'],
  ['standard', 'Standard', 'What this page shows: summary, explanation and details.'],
  ['full', 'Everything', 'Also words explained, related cards, tags, source and who approved it.'],
];
const LEVEL_KEY = 'speckeel.export.level';
const loadLevel = (): Level => (LEVELS.find(([l]) => l === localStorage.getItem(LEVEL_KEY))?.[0] ?? 'standard');
const has = (level: Level, at: Level) => LEVELS.findIndex(([l]) => l === level) >= LEVELS.findIndex(([l]) => l === at);
/** A choice's outcome, at every export level: the option picked and why, or that it is still open. */
export function decision(r: Pick<Rec, 'kind' | 'status' | 'body'>): { label: string; reason?: string } | 'open' | null {
  if (r.kind !== 'DEC') return null;
  const b = r.body as { options?: { id: string; label: string }[]; chosen?: string; reason?: string };
  const opt = r.status === 'approved' && b.chosen ? b.options?.find((o) => o.id === b.chosen) : undefined;
  return opt ? { label: opt.label, reason: b.reason || undefined } : 'open';
}
const decisionText = (d: ReturnType<typeof decision>) => (d === 'open' ? 'Not decided yet' : d ? `Chosen: ${d.label}${d.reason ? `. Why: ${d.reason}` : ''}` : '');
const date = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const related = (r: Rec, byId: Map<string, Rec>) => r.links.map((l) => {
  const other = l.from === r.id ? l.to : l.from;
  return { rel: l.rel.replace(/_/g, ' '), id: other, title: byId.get(other)?.title };
});

/** Parts first, each with what it holds (by links and ids named in bodies; a card sits under the first part that has it), then the rest. */
export function groupByPart(recs: Rec[], edges: Edge[]): Group[] {
  const mods = recs.filter((r) => r.kind === 'MOD');
  const placed = new Set<string>();
  const groups: Group[] = mods.map((m) => {
    const near = new Set(edges.filter((e) => e.source !== 'term' && (e.from === m.id || e.to === m.id)).map((e) => (e.from === m.id ? e.to : e.from)));
    const inside = recs.filter((r) => r.kind !== 'MOD' && near.has(r.id) && !placed.has(r.id));
    inside.forEach((r) => placed.add(r.id));
    return { mod: m, recs: inside };
  });
  const rest = recs.filter((r) => r.kind !== 'MOD' && !placed.has(r.id));
  return rest.length ? [...groups, { mod: null, recs: rest }] : groups;
}

const mdValue = (v: unknown, depth = 0): string => {
  const pad = '  '.repeat(depth);
  if (Array.isArray(v)) return v.map((x) => `\n${pad}- ${mdValue(x, depth + 1).trimStart()}`).join('');
  if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `\n${pad}- **${k.replace(/_/g, ' ')}**: ${mdValue(x, depth + 1).trimStart()}`).join('');
  return String(v ?? '');
};
export function toMarkdown(project: string, groups: Group[], level: Level = 'standard', byId = new Map<string, Rec>()) {
  const card = (r: Rec) => {
    const dec = decision(r);
    if (level === 'titles') return `- ${r.title} (${kindOf(r.kind).name} ${r.id})${dec ? `: ${dec === 'open' ? 'not decided yet' : `chose ${dec.label}`}` : ''}`;
    const full = has(level, 'full');
    const meta = [`${kindOf(r.kind).name} ${r.id}`, r.status, ...(full ? [`version ${r.version}`, r.approved_by && `approved by ${r.approved_by}${yoloMark(r.approval)} ${date(r.approved_at)}`] : [])].filter(Boolean).join(', ');
    return [`### ${r.title}`, `*${meta}*`, dec ? `**${decisionText(dec)}**` : '', r.summary,
      ...(has(level, 'standard') ? [r.explain, r.diagram ? '```mermaid\n' + r.diagram.trimEnd() + '\n```' : '', mdValue(r.body).trim()] : []),
      ...(full ? [
        r.glossary?.length ? `**Words explained**\n${r.glossary.map((g) => `- **${g.term}**: ${g.explanation}`).join('\n')}` : '',
        r.links.length ? `**Related**\n${related(r, byId).map((x) => `- ${x.rel}: ${x.title ?? x.id} (${x.id})`).join('\n')}` : '',
        r.tags.length ? `Tags: ${r.tags.join(', ')}` : '', r.source ? `Source: ${r.source}` : '',
      ] : [])].filter(Boolean).join('\n\n');
  };
  const sep = level === 'titles' ? '\n' : '\n\n';
  return [`# ${project}: spec`, ...groups.map((g) => [
    `## ${g.mod ? g.mod.title : 'Not in a part yet'}`, level !== 'titles' ? g.mod?.summary ?? '' : '', g.recs.map(card).join(sep)].filter(Boolean).join('\n\n'))].join('\n\n') + '\n';
}

/** One card in the document, at the given level of detail. */
export function SpecEntry({ r, level, byId, anchor }: { r: Rec; level: Level; byId: Map<string, Rec>; anchor?: string }) {
  const dec = decision(r);
  if (level === 'titles') return (
    <li className="entry-line" id={anchor}><span>{r.title}</span> <KindTag kind={r.kind} id={r.id} />{r.status !== 'approved' && <Chip status={r.status as Status} />}{r.build && <BuildBadge b={r.build} version={r.version} />}
      {dec && <span className={`entry-dec${dec === 'open' ? ' open' : ''}`}>{dec === 'open' ? 'Not decided yet' : <>Chose <b>{dec.label}</b></>}</span>}</li>
  );
  const full = level === 'full';
  return (
    <section className="entry" id={anchor}>
      <p className="entry-meta"><KindTag kind={r.kind} id={r.id} />{r.status !== 'approved' && <Chip status={r.status as Status} />}{r.build && <BuildBadge b={r.build} version={r.version} />}</p>
      <h3><a href={`#/r/${r.id}`}>{r.title}</a></h3>
      {dec && (dec === 'open'
        ? <p className="entry-dec open">Not decided yet</p>
        : <p className="entry-dec">Chosen: <b>{dec.label}</b>{dec.reason && <> <span className="why">Why: {dec.reason}</span></>}</p>)}
      {r.summary && <p className="summary">{r.summary}</p>}
      {has(level, 'standard') && <>
        {r.explain && <p>{r.explain}</p>}
        <Diagram text={r.diagram} />
        {r.kind !== 'TERM' && <KindBody r={r} />}
        {r.kind === 'TERM' && <p>{(r.body as any).definition}</p>}
      </>}
      {full && <>
        {!!r.glossary?.length && <div className="entry-extra"><h4>Words explained</h4><dl>{r.glossary.map((g) => <div key={g.term}><dt>{g.term}</dt><dd>{g.explanation}</dd></div>)}</dl></div>}
        {!!r.links.length && <div className="entry-extra"><h4>Related</h4><ul>{related(r, byId).map((x) => <li key={x.rel + x.id}>{x.rel}: {x.title ?? x.id} <small>{x.id}</small></li>)}</ul></div>}
        <p className="entry-facts">
          <span>Version {r.version}</span>
          {r.approved_by && <span>Approved by {r.approved_by}{yoloMark(r.approval)} on {date(r.approved_at)}</span>}
          {!!r.tags.length && <span>Tags: {r.tags.join(', ')}</span>}
          {r.source && <span>Source: {r.source}</span>}
        </p>
      </>}
    </section>
  );
}

/** Pick how much detail goes in, then the format. The choice is remembered on this device. */
function ExportSheet({ onPdf, onMarkdown, onClose }: { onPdf: (l: Level) => void; onMarkdown: (l: Level) => void; onClose: () => void }) {
  const [level, setLevel] = useState<Level>(loadLevel);
  const pick = (l: Level) => { setLevel(l); localStorage.setItem(LEVEL_KEY, l); };
  return (
    <Sheet label="Download the spec" onClose={onClose}>
      <p className="sheet-title">Download the spec</p>
      <fieldset className="levels">
        <legend>How much detail</legend>
        {LEVELS.map(([l, name, says]) => (
          <label key={l} className="level"><input type="radio" name="export-level" checked={level === l} onChange={() => pick(l)} /><span><b>{name}</b><small>{says}</small></span></label>
        ))}
      </fieldset>
      <div className="export-go">
        <button onClick={() => onPdf(level)}>PDF</button>
        <button className="secondary" onClick={() => onMarkdown(level)}>Markdown</button>
        <button className="quiet" onClick={onClose}>Cancel</button>
      </div>
      <p className="note">PDF opens your browser's print window: choose Save as PDF there.</p>
    </Sheet>
  );
}

/** Search words and filters, kept in the page address: #/specs?q=invite&kind=INV&part=MOD-001&build=not-started. */
type Find = { q: string; kind: string; part: string; build: string };
const NONE: Find = { q: '', kind: '', part: '', build: '' };
const readFind = (): Find => {
  const p = new URLSearchParams(location.hash.split('?')[1] ?? '');
  return { q: p.get('q') ?? '', kind: p.get('kind') ?? '', part: p.get('part') ?? '', build: p.get('build') ?? '' };
};
const writeFind = (f: Find) => {
  const p = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
  const route = location.hash.replace(/^#\/?/, '').split('?')[0];
  // replaceState: no hashchange, so the page neither scrolls to the top nor re-renders on every key.
  history.replaceState(null, '', `#/${route || (p.size ? 'specs' : '')}${p.size ? `?${p}` : ''}`);
};

export function SpecDoc() {
  const me = active()!;
  const [filter, setFilter] = useState<Filter>('approved');
  const [find, setFindState] = useState<Find>(readFind);
  const [filtersOpen, setFiltersOpen] = useState(() => !!(find.kind || find.part || find.build));
  const [exporting, setExporting] = useState(false);
  const [printing, setPrinting] = useState<Level>();
  const page = useRef<HTMLElement>(null);
  const setFind = (patch: Partial<Find>) => setFindState((f) => { const n = { ...f, ...patch }; writeFind(n); return n; });
  // Render the chosen level, then open the print window; put the page back once it closes.
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(undefined);
    addEventListener('afterprint', done, { once: true });
    const t = setTimeout(() => print(), 50);
    return () => { clearTimeout(t); removeEventListener('afterprint', done); };
  }, [printing]);
  const [data] = useLoad(() => Promise.all([call<Rec[]>('find', { full: true, limit: 5000 }), call<{ edges: Edge[] }>('graph', {})]), []);
  const ws = words(find.q);
  const id = cardId(find.q);
  useLayoutEffect(() => { highlight(page.current, id ? [] : ws); });
  useEffect(() => () => highlight(null, []), []);
  useEffect(() => { if (id) document.getElementById(`card-${id}`)?.scrollIntoView({ block: 'center' }); }, [id, data.data]);
  if (!data.data) return <Failed error={data.error} />;
  const [all, { edges }] = data.data;
  const visible = all.filter((r) => !HIDDEN.has(r.kind));
  const shown = visible.filter((r) => filter === 'all' || r.status === filter);
  const byId = new Map(all.map((r) => [r.id, r]));
  const searching = !!(ws.length || find.kind || find.part || find.build);
  const hit = (r: Rec) => (id && byId.has(id) ? r.id === id : !ws.length || matches(r, ws)) &&
    (!find.kind || r.kind === find.kind) && (!find.build || r.build?.state === find.build);
  const groups = groupByPart(shown, edges)
    .filter((g) => !find.part || g.mod?.id === find.part)
    .map((g) => ({ ...g, total: g.recs.length, recs: g.recs.filter(hit) }))
    .filter((g) => (searching ? g.recs.length : g.recs.length || g.mod));
  const found = groups.reduce((n, g) => n + g.recs.length, 0);
  const count = (f: Filter) => visible.filter((r) => f === 'all' || r.status === f).length;
  const level: Level = printing ?? 'standard';
  const download = (l: Level) => {
    setExporting(false);
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([toMarkdown(me.project.name, groups, l, byId)], { type: 'text/markdown' })),
      download: `${me.project.id}-spec${l === 'standard' ? '' : `-${l}`}.md`,
    });
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const slug = (g: Group) => `part-${g.mod?.id ?? 'rest'}`;
  const kinds = [...new Set(shown.map((r) => r.kind))].filter((k) => k !== 'MOD').sort();
  const parts = visible.filter((r) => r.kind === 'MOD');
  const buildable = shown.some((r) => r.build);
  const active_ = ([['kind', find.kind && kindOf(find.kind).name], ['part', find.part && (byId.get(find.part)?.title ?? find.part)],
    ['build', find.build && BUILD_LABELS[find.build as Build['state']]]] as [keyof Find, string][]).filter(([, v]) => v);
  const clear = () => { setFind(NONE); setFiltersOpen(false); };
  return (
    <article className="spec" data-level={level} ref={page}>
      <header className="spec-head">
        <h1>{me.project.name}</h1>
        <div className="spec-tools no-print">
          <ShareButton className="button small secondary share-inline" />
          <button className="small secondary" onClick={() => setExporting(true)}>Download</button>
        </div>
      </header>
      {printing && <p className="print-only print-note">{LEVELS.find(([l]) => l === printing)![1]}, {FILTERS.find(([f]) => f === filter)![1].toLowerCase()} cards{searching ? `, ${found} matching the search` : ''}, {new Date().toISOString().slice(0, 10)}</p>}
      {exporting && <ExportSheet onClose={() => setExporting(false)} onMarkdown={download} onPdf={(l) => { setExporting(false); setPrinting(l); }} />}
      <div className="spec-find no-print" role="search">
        <input type="search" aria-label="Search the spec" placeholder="Search words or a card id" value={find.q}
          onChange={(e) => setFind({ q: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') setFind({ q: '' }); }} />
        <button className={`small secondary${active_.length ? ' on' : ''}`} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((o) => !o)}>
          Filters{active_.length ? ` (${active_.length})` : ''}
        </button>
      </div>
      {filtersOpen && (
        <div className="spec-filter-panel no-print">
          <label>Kind<select value={find.kind} onChange={(e) => setFind({ kind: e.target.value })}>
            <option value="">Any kind</option>{kinds.map((k) => <option key={k} value={k}>{kindOf(k).name} ({k})</option>)}
          </select></label>
          <label>Part<select value={find.part} onChange={(e) => setFind({ part: e.target.value })}>
            <option value="">Any part</option>{parts.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select></label>
          {buildable && <label>Build status<select value={find.build} onChange={(e) => setFind({ build: e.target.value })}>
            <option value="">Any build status</option>{Object.entries(BUILD_LABELS).map(([s, l]) => <option key={s} value={s}>{l}</option>)}
          </select></label>}
        </div>
      )}
      {(active_.length > 0 || find.q) && (
        <p className="spec-chips no-print">
          {active_.map(([k, v]) => <button key={k} className="chip-x" onClick={() => setFind({ [k]: '' })} aria-label={`Remove filter ${v}`}>{v} ×</button>)}
          <button className="quiet small" onClick={clear}>Clear all</button>
        </p>
      )}
      <fieldset className="filters no-print">
        <legend className="sr">Show</legend>
        {FILTERS.map(([f, label]) => (
          <label key={f} className="filter"><input type="radio" name="spec-filter" checked={filter === f} onChange={() => setFilter(f)} />{label} <b>{count(f)}</b></label>
        ))}
      </fieldset>
      {searching && found > 0 && <p className="note no-print" aria-live="polite">{found} {found === 1 ? 'card matches' : 'cards match'}</p>}
      {!groups.length || (searching && !found) ? (
        searching ? (
          <div className="empty no-print" aria-live="polite">
            <p>{find.q ? `No cards match "${find.q}"` : 'No cards match these filters'}{filter !== 'all' ? ` in ${FILTERS.find(([f]) => f === filter)![1].toLowerCase()}` : ''}.</p>
            <p>{filter !== 'all' && <button className="small secondary" onClick={() => setFilter('all')}>Search all statuses</button>} <button className="small quiet" onClick={clear}>Clear search</button></p>
          </div>
        ) : <p className="empty">{filter === 'approved' ? 'Nothing approved yet. Approve cards in Review and they appear here as your spec.' : 'No cards here.'}</p>
      ) : (
        <>
          {groups.length > 1 && level !== 'titles' && (
            <nav className="toc" aria-label="Contents">
              <h2>Contents</h2>
              <ol>{groups.map((g) => <li key={slug(g)}><a href={`#${slug(g)}`} onClick={(e) => { e.preventDefault(); document.getElementById(slug(g))?.scrollIntoView(); }}>{g.mod?.title ?? 'Not in a part yet'}</a> <small>{searching ? `${g.recs.length} of ${g.total}` : g.recs.length}</small></li>)}</ol>
            </nav>
          )}
          {groups.map((g) => (
            <section key={slug(g)} id={slug(g)} className="part">
              <h2>{g.mod ? <a href={`#/r/${g.mod.id}`}>{g.mod.title}</a> : 'Not in a part yet'}</h2>
              {searching && <p className="note no-print">{g.recs.length} of {g.total} cards</p>}
              {g.mod?.summary && level !== 'titles' && <p className="lede">{g.mod.summary}</p>}
              {!searching && <BuildCounts builds={g.recs.flatMap((r) => (r.build ? [r.build] : []))} />}
              {g.mod && (me.role === 'owner' || me.role === 'reviewer') && !printing && <AddCard part={g.mod} />}
              {level === 'titles'
                ? <ul className="outline">{g.recs.map((r) => <SpecEntry key={r.id} r={r} level={level} byId={byId} anchor={`card-${r.id}`} />)}</ul>
                : g.recs.map((r) => <SpecEntry key={r.id} r={r} level={level} byId={byId} anchor={`card-${r.id}`} />)}
              {!g.recs.length && <p className="note">Nothing in this part matches the filter.</p>}
            </section>
          ))}
        </>
      )}
    </article>
  );
}
