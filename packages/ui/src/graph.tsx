// Relationship maps, no library: one record in the middle, what it relies on to the left, what relies on it to the right.
// Tap a box to move it to the middle. Also the project map (records grouped by part) and tappable glossary words.
import { useState } from 'react';
import { call, type Row } from './api.ts';
import { KindIcon, KindTag, kindOf } from './kinds.tsx';
import { Chip, Failed, PageHead, useLoad } from './shared.tsx';

type Node = { id: string; kind: string; title: string; status: string };
type Edge = { from: string; rel: string; to: string; source: 'link' | 'body' | 'term' };
type Graph = { center: string | null; nodes: Node[]; edges: Edge[] };

const W = 360, BOX = 170, MID = 230, ROW = 60, H = 50, CAP = 8;

/** Up to two lines of about 16 characters, for text inside a box. */
const lines = (t: string, n = 16) => {
  const out = [''];
  for (const w of t.split(' ')) {
    if ((out.at(-1)! + ' ' + w).trim().length > n && out.at(-1)) out.push(w); else out[out.length - 1] = (out.at(-1)! + ' ' + w).trim();
  }
  return out.length > 2 ? [out[0], `${out[1].slice(0, n - 1)}…`] : out;
};

function Box({ n, x, y, w, sub, onTap, center }: { n: Node; x: number; y: number; w: number; sub?: string; onTap?: () => void; center?: boolean }) {
  const k = kindOf(n.kind);
  const t = lines(n.title, center ? 28 : 20);
  return (
    <g className={`node${center ? ' center' : ''}${n.status === 'rejected' ? ' dim' : ''}`} style={{ '--h': k.hue } as React.CSSProperties}
      transform={`translate(${x} ${y})`} {...(onTap && { role: 'button', tabIndex: 0, onClick: onTap, onKeyDown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onTap()) })}
      aria-label={`${k.name}: ${n.title}${sub ? `, ${sub}` : ''}`}>
      <rect width={w} height={H} rx="12" />
      <svg x="8" y="6" width="15" height="15" viewBox="0 0 24 24" className="ico">{k.icon}</svg>
      <text x="27" y="17.5" className="k">{k.name}</text>
      {t.map((l, i) => <text key={i} x="9" y={32 + i * 13} className="t">{l}</text>)}
      {sub && <text x={w - 8} y="17.5" textAnchor="end" className="rel">{sub}</text>}
    </g>
  );
}

/** One record's neighbourhood. Re-centres on tap; the details link follows the record in the middle. */
export function MapView({ id }: { id: string }) {
  const [center, setCenter] = useState(id);
  const [all, setAll] = useState(false);
  const [g] = useLoad(() => call<Graph>('graph', { id: center }), [center]);
  if (!g.data) return <Failed error={g.error} />;
  const by = new Map(g.data.nodes.map((n) => [n.id, n]));
  const side = (mine: (e: Edge) => boolean, other: (e: Edge) => string) => {
    const m = new Map<string, string[]>();
    for (const e of g.data!.edges.filter(mine)) m.set(other(e), [...new Set([...(m.get(other(e)) ?? []), e.rel])]);
    return [...m].map(([nid, rels]) => ({ n: by.get(nid)!, rel: rels.join(', ') })).filter((x) => x.n);
  };
  const out = side((e) => e.from === center && e.to !== center, (e) => e.to);   // it relies on
  const inc = side((e) => e.to === center && e.from !== center, (e) => e.from); // relied on by
  const cut = (xs: typeof out) => all ? xs : xs.slice(0, CAP);
  const L = cut(out), R = cut(inc);
  // Top: what the middle card relies on. Middle: the card. Bottom: what relies on it. Two boxes per row.
  const pos = (i: number, top: number) => ({ x: i % 2 ? W - BOX : 0, y: top + Math.floor(i / 2) * ROW });
  const topRows = Math.ceil(L.length / 2), botRows = Math.ceil(R.length / 2);
  const cy = 22 + topRows * ROW + (L.length ? 24 : 0);
  const botTop = cy + H + (R.length ? 46 : 10);
  const h = botTop + botRows * ROW + (R.length ? 0 : 0);
  const c = by.get(center)!;
  const cx = (W - MID) / 2;
  const more = out.length + inc.length - L.length - R.length;
  const curve = (x1: number, y1: number, x2: number, y2: number) => `M${x1} ${y1} C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
  return (
    <figure className="map">
      <svg viewBox={`0 0 ${W} ${h}`} role="group" aria-label={`Map of ${c.title}`}>
        <defs><marker id="map-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 z" /></marker></defs>
        {!!L.length && <text x="2" y="12" className="col">It relies on</text>}
        {!!R.length && <text x="2" y={botTop - 12} className="col">Relied on by</text>}
        {L.map((x, i) => { const p = pos(i, 22); return <path key={x.n.id} className={`link${x.rel === 'uses word' ? ' soft' : ''}`} d={curve(W / 2 + (p.x ? 30 : -30), cy, p.x + BOX / 2, p.y + H + 2)} markerEnd="url(#map-arrow)" />; })}
        {R.map((x, i) => { const p = pos(i, botTop); return <path key={x.n.id} className={`link${x.rel === 'uses word' ? ' soft' : ''}`} d={curve(p.x + BOX / 2, p.y, W / 2 + (p.x ? 30 : -30), cy + H + 2)} markerEnd="url(#map-arrow)" />; })}
        {L.map((x, i) => { const p = pos(i, 22); return <Box key={x.n.id} n={x.n} x={p.x} y={p.y} w={BOX} sub={x.rel} onTap={() => setCenter(x.n.id)} />; })}
        {R.map((x, i) => { const p = pos(i, botTop); return <Box key={x.n.id} n={x.n} x={p.x} y={p.y} w={BOX} sub={x.rel} onTap={() => setCenter(x.n.id)} />; })}
        <Box n={c} x={cx} y={cy} w={MID} center />
      </svg>
      <figcaption>
        {!out.length && !inc.length ? <span className="note">Nothing links to this card yet.</span> : <span className="note">Tap a card to move it to the middle.</span>}
        {more > 0 && <button className="quiet" onClick={() => setAll(true)}>Show {more} more</button>}
        <span className="map-actions">
          {center !== id && <button className="quiet" onClick={() => setCenter(id)}>Back to the start</button>}
          <a className="button small secondary" href={`#/r/${center}`}>Open details</a>
        </span>
      </figcaption>
    </figure>
  );
}

/** A map page for one record: #/map/:id. */
export function MapPage({ id }: { id: string }) {
  const [rec] = useLoad(() => call<Row>('get', { id }), [id]);
  return (
    <>
      <h1 className="area-h">{rec.data && <KindIcon kind={rec.data.kind} size="l" />}{rec.data?.title ?? id}</h1>
      <MapView id={id} key={id} />
      <p className="note"><a href="#/map">Whole project map</a></p>
    </>
  );
}

/** The project at a glance: each part (MOD) with the cards connected to it, then the rest by kind. */
export function ProjectMap() {
  const [g] = useLoad(() => call<Graph>('graph', {}), []);
  if (!g.data) return <Failed error={g.error} />;
  const { nodes, edges } = g.data;
  const near = (id: string) => new Set(edges.flatMap((e) => e.from === id ? [e.to] : e.to === id ? [e.from] : []));
  const mods = nodes.filter((n) => n.kind === 'MOD' && n.status !== 'rejected');
  const placed = new Set(mods.flatMap((m) => [m.id, ...near(m.id)]));
  const rest = nodes.filter((n) => !placed.has(n.id) && n.status !== 'rejected');
  const kinds = [...new Set(rest.map((n) => n.kind))];
  const chip = (n: Node) => <li key={n.id}><a href={`#/map/${n.id}`}><KindIcon kind={n.kind} size="s" />{n.title}</a></li>;
  return (
    <>
      <PageHead title="Map" lede={<>How your cards connect: each part of the app with what belongs to it. Tap a card to see its own map. <a href="#/kinds">What the cards mean</a></>} />
      {!nodes.length && <p className="empty">No cards yet.</p>}
      <div className="clusters">
        {mods.map((m) => {
          const members = nodes.filter((n) => n.id !== m.id && near(m.id).has(n.id));
          return (
            <section key={m.id} className="cluster" style={{ '--h': kindOf('MOD').hue } as React.CSSProperties}>
              <h2><a href={`#/map/${m.id}`}><KindTag kind="MOD" />{m.title}</a> <Chip status={m.status as any} /></h2>
              {members.length ? <ul className="node-chips">{members.map(chip)}</ul> : <p className="note">Nothing linked to this part yet.</p>}
            </section>
          );
        })}
        {!!rest.length && (
          <section className="cluster loose">
            <h2>{mods.length ? 'Not in a part yet' : 'All cards'}</h2>
            {kinds.map((k) => <div key={k}><h3>{kindOf(k).plural}</h3><ul className="node-chips">{rest.filter((n) => n.kind === k).map(chip)}</ul></div>)}
          </section>
        )}
      </div>
    </>
  );
}

/** Text with approved words (TERM titles) turned into links to their map. */
export function Glossed({ text, terms }: { text: string; terms: Pick<Row, 'id' | 'title'>[] }) {
  const usable = terms.filter((t) => t.title.length > 2).sort((a, b) => b.title.length - a.title.length);
  if (!usable.length) return <>{text}</>;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b(${usable.map((t) => esc(t.title)).join('|')})s?\\b`, 'gi');
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const t = usable.find((x) => x.title.toLowerCase() === m[1].toLowerCase())!;
    parts.push(text.slice(last, m.index), <a key={m.index} className="gloss" href={`#/map/${t.id}`} title={`The word "${t.title}": see its map`}>{m[0]}</a>);
    last = m.index! + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}
