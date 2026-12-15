// The spec as a document: approved cards grouped by the part of the app (MOD) they belong to, readable top to bottom,
// printable to PDF (print stylesheet) and downloadable as Markdown, each at a chosen level of detail.
import { useEffect, useState } from 'react';
import { active, call, type Rec, type Status } from './api.ts';
import { KindBody } from './cards.tsx';
import { KindTag, kindOf } from './kinds.tsx';
import { ShareButton } from './share.tsx';
import { Sheet } from './review.tsx';
import { Chip, Failed, useLoad } from './shared.tsx';

type Edge = { from: string; to: string; source: 'link' | 'body' | 'term' };
type Filter = 'approved' | 'in-review' | 'rejected' | 'all';
const FILTERS: [Filter, string][] = [['approved', 'Approved'], ['in-review', 'In review'], ['rejected', 'Sent back'], ['all', 'All']];
const HIDDEN = new Set(['CR', 'RULE', 'SKILL', 'WORK']); // how agents work, not what the app is
type Group = { mod: Rec | null; recs: Rec[] };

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
    const meta = [`${kindOf(r.kind).name} ${r.id}`, r.status, ...(full ? [`version ${r.version}`, r.approved_by && `approved by ${r.approved_by} ${date(r.approved_at)}`] : [])].filter(Boolean).join(', ');
    return [`### ${r.title}`, `*${meta}*`, dec ? `**${decisionText(dec)}**` : '', r.summary,
      ...(has(level, 'standard') ? [r.explain, mdValue(r.body).trim()] : []),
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
export function SpecEntry({ r, level, byId }: { r: Rec; level: Level; byId: Map<string, Rec> }) {
  const dec = decision(r);
  if (level === 'titles') return (
    <li className="entry-line"><span>{r.title}</span> <KindTag kind={r.kind} id={r.id} />{r.status !== 'approved' && <Chip status={r.status as Status} />}
      {dec && <span className={`entry-dec${dec === 'open' ? ' open' : ''}`}>{dec === 'open' ? 'Not decided yet' : <>Chose <b>{dec.label}</b></>}</span>}</li>
  );
  const full = level === 'full';
  return (
    <section className="entry">
      <p className="entry-meta"><KindTag kind={r.kind} id={r.id} />{r.status !== 'approved' && <Chip status={r.status as Status} />}</p>
      <h3><a href={`#/r/${r.id}`}>{r.title}</a></h3>
      {dec && (dec === 'open'
        ? <p className="entry-dec open">Not decided yet</p>
        : <p className="entry-dec">Chosen: <b>{dec.label}</b>{dec.reason && <> <span className="why">Why: {dec.reason}</span></>}</p>)}
      {r.summary && <p className="summary">{r.summary}</p>}
      {has(level, 'standard') && <>
        {r.explain && <p>{r.explain}</p>}
        {r.kind !== 'TERM' && <KindBody r={r} />}
        {r.kind === 'TERM' && <p>{(r.body as any).definition}</p>}
      </>}
      {full && <>
        {!!r.glossary?.length && <div className="entry-extra"><h4>Words explained</h4><dl>{r.glossary.map((g) => <div key={g.term}><dt>{g.term}</dt><dd>{g.explanation}</dd></div>)}</dl></div>}
        {!!r.links.length && <div className="entry-extra"><h4>Related</h4><ul>{related(r, byId).map((x) => <li key={x.rel + x.id}>{x.rel}: {x.title ?? x.id} <small>{x.id}</small></li>)}</ul></div>}
        <p className="entry-facts">
          <span>Version {r.version}</span>
          {r.approved_by && <span>Approved by {r.approved_by} on {date(r.approved_at)}</span>}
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

export function SpecDoc() {
  const me = active()!;
  const [filter, setFilter] = useState<Filter>('approved');
  const [exporting, setExporting] = useState(false);
  const [printing, setPrinting] = useState<Level>();
  // Render the chosen level, then open the print window; put the page back once it closes.
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(undefined);
    addEventListener('afterprint', done, { once: true });
    const t = setTimeout(() => print(), 50);
    return () => { clearTimeout(t); removeEventListener('afterprint', done); };
  }, [printing]);
  const [data] = useLoad(() => Promise.all([call<Rec[]>('find', { full: true, limit: 5000 }), call<{ edges: Edge[] }>('graph', {})]), []);
  if (!data.data) return <Failed error={data.error} />;
  const [all, { edges }] = data.data;
  const shown = all.filter((r) => !HIDDEN.has(r.kind) && r.status !== 'superseded' && (filter === 'all' || r.status === filter));
  const groups = groupByPart(shown, edges).filter((g) => g.recs.length || g.mod);
  const count = (f: Filter) => all.filter((r) => !HIDDEN.has(r.kind) && r.status !== 'superseded' && (f === 'all' || r.status === f)).length;
  const byId = new Map(all.map((r) => [r.id, r]));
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
  return (
    <article className="spec" data-level={level}>
      <header className="spec-head">
        <h1>{me.project.name}</h1>
        <div className="spec-tools no-print">
          <ShareButton className="button small secondary share-inline" />
          <button className="small secondary" onClick={() => setExporting(true)}>Download</button>
        </div>
      </header>
      {printing && <p className="print-only print-note">{LEVELS.find(([l]) => l === printing)![1]}, {FILTERS.find(([f]) => f === filter)![1].toLowerCase()} cards, {new Date().toISOString().slice(0, 10)}</p>}
      {exporting && <ExportSheet onClose={() => setExporting(false)} onMarkdown={download} onPdf={(l) => { setExporting(false); setPrinting(l); }} />}
      <fieldset className="filters no-print">
        <legend className="sr">Show</legend>
        {FILTERS.map(([f, label]) => (
          <label key={f} className="filter"><input type="radio" name="spec-filter" checked={filter === f} onChange={() => setFilter(f)} />{label} <b>{count(f)}</b></label>
        ))}
      </fieldset>
      {!shown.length ? <p className="empty">{filter === 'approved' ? 'Nothing approved yet. Approve cards in Review and they appear here as your spec.' : 'No cards here.'}</p> : (
        <>
          {groups.length > 1 && level !== 'titles' && (
            <nav className="toc" aria-label="Contents">
              <h2>Contents</h2>
              <ol>{groups.map((g) => <li key={slug(g)}><a href={`#${slug(g)}`} onClick={(e) => { e.preventDefault(); document.getElementById(slug(g))?.scrollIntoView(); }}>{g.mod?.title ?? 'Not in a part yet'}</a> <small>{g.recs.length}</small></li>)}</ol>
            </nav>
          )}
          {groups.map((g) => (
            <section key={slug(g)} id={slug(g)} className="part">
              <h2>{g.mod ? <a href={`#/r/${g.mod.id}`}>{g.mod.title}</a> : 'Not in a part yet'}</h2>
              {g.mod?.summary && level !== 'titles' && <p className="lede">{g.mod.summary}</p>}
              {level === 'titles'
                ? <ul className="outline">{g.recs.map((r) => <SpecEntry key={r.id} r={r} level={level} byId={byId} />)}</ul>
                : g.recs.map((r) => <SpecEntry key={r.id} r={r} level={level} byId={byId} />)}
              {!g.recs.length && <p className="note">Nothing in this part matches the filter.</p>}
            </section>
          ))}
        </>
      )}
    </article>
  );
}
