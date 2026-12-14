// The spec as a document: approved cards grouped by the part of the app (MOD) they belong to, readable top to bottom,
// printable to PDF (print stylesheet) and downloadable as Markdown.
import { useState } from 'react';
import { active, call, type Rec, type Status } from './api.ts';
import { KindBody } from './cards.tsx';
import { KindTag, kindOf } from './kinds.tsx';
import { ShareButton } from './share.tsx';
import { Chip, Failed, useLoad } from './shared.tsx';

type Edge = { from: string; to: string; source: 'link' | 'body' | 'term' };
type Filter = 'approved' | 'in-review' | 'rejected' | 'all';
const FILTERS: [Filter, string][] = [['approved', 'Approved'], ['in-review', 'In review'], ['rejected', 'Sent back'], ['all', 'All']];
const HIDDEN = new Set(['CR', 'RULE', 'SKILL', 'WORK']); // how agents work, not what the app is
type Group = { mod: Rec | null; recs: Rec[] };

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
export function toMarkdown(project: string, groups: Group[]) {
  const card = (r: Rec) => [`### ${r.title}`, `*${kindOf(r.kind).name} ${r.id}, ${r.status}*`, r.summary, r.explain, mdValue(r.body).trim()].filter(Boolean).join('\n\n');
  return [`# ${project}: spec`, ...groups.map((g) => [
    `## ${g.mod ? g.mod.title : 'Not in a part yet'}`, g.mod?.summary ?? '', ...g.recs.map(card)].filter(Boolean).join('\n\n'))].join('\n\n') + '\n';
}

export function SpecDoc() {
  const me = active()!;
  const [filter, setFilter] = useState<Filter>('approved');
  const [data] = useLoad(() => Promise.all([call<Rec[]>('find', { full: true, limit: 5000 }), call<{ edges: Edge[] }>('graph', {})]), []);
  if (!data.data) return <Failed error={data.error} />;
  const [all, { edges }] = data.data;
  const shown = all.filter((r) => !HIDDEN.has(r.kind) && r.status !== 'superseded' && (filter === 'all' || r.status === filter));
  const groups = groupByPart(shown, edges).filter((g) => g.recs.length || g.mod);
  const count = (f: Filter) => all.filter((r) => !HIDDEN.has(r.kind) && r.status !== 'superseded' && (f === 'all' || r.status === f)).length;
  const download = () => {
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([toMarkdown(me.project.name, groups)], { type: 'text/markdown' })), download: `${me.project.id}-spec.md`,
    });
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const slug = (g: Group) => `part-${g.mod?.id ?? 'rest'}`;
  return (
    <article className="spec">
      <header className="spec-head">
        <h1>{me.project.name}</h1>
        <div className="spec-tools no-print">
          <ShareButton className="button small secondary share-inline" />
          <button className="small secondary" onClick={() => print()}>Download PDF</button>
          <button className="small secondary" onClick={download}>Download Markdown</button>
        </div>
      </header>
      <fieldset className="filters no-print">
        <legend className="sr">Show</legend>
        {FILTERS.map(([f, label]) => (
          <label key={f} className="filter"><input type="radio" name="spec-filter" checked={filter === f} onChange={() => setFilter(f)} />{label} <b>{count(f)}</b></label>
        ))}
      </fieldset>
      {!shown.length ? <p className="empty">{filter === 'approved' ? 'Nothing approved yet. Approve cards in Review and they appear here as your spec.' : 'No cards here.'}</p> : (
        <>
          {groups.length > 1 && (
            <nav className="toc" aria-label="Contents">
              <h2>Contents</h2>
              <ol>{groups.map((g) => <li key={slug(g)}><a href={`#${slug(g)}`} onClick={(e) => { e.preventDefault(); document.getElementById(slug(g))?.scrollIntoView(); }}>{g.mod?.title ?? 'Not in a part yet'}</a> <small>{g.recs.length}</small></li>)}</ol>
            </nav>
          )}
          {groups.map((g) => (
            <section key={slug(g)} id={slug(g)} className="part">
              <h2>{g.mod ? <a href={`#/r/${g.mod.id}`}>{g.mod.title}</a> : 'Not in a part yet'}</h2>
              {g.mod?.summary && <p className="lede">{g.mod.summary}</p>}
              {g.recs.map((r) => (
                <section key={r.id} className="entry">
                  <p className="entry-meta"><KindTag kind={r.kind} id={r.id} />{r.status !== 'approved' && <Chip status={r.status as Status} />}</p>
                  <h3><a href={`#/r/${r.id}`}>{r.title}</a></h3>
                  {r.summary && <p className="summary">{r.summary}</p>}
                  {r.explain && <p>{r.explain}</p>}
                  {r.kind !== 'TERM' && <KindBody r={r} />}
                  {r.kind === 'TERM' && <p>{(r.body as any).definition}</p>}
                </section>
              ))}
              {!g.recs.length && <p className="note">Nothing in this part matches the filter.</p>}
            </section>
          ))}
        </>
      )}
    </article>
  );
}
