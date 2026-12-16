import { useState } from 'react';
import type { Entity, Property } from '@speckeel/core/entity';

// TERM-052: the data diagram, drawn from the project's ENTITY cards alone. One box per entity with its key and required
// properties first, a line per relation with a crow's foot on each "many" end, and a mark on properties a promise rules over.
// Approved entities draw solid; draft or in-review ones draw dashed (SC-034). Tapping a mark shows the promises behind it.

type Link = { from: string; rel: string; to: string; property?: string };
export type EntityRec = { id: string; title: string; status: string; body: unknown; links?: Link[] };
export type PromiseInfo = { id: string; title: string; statement?: string };

const W = 210, HEAD = 30, ROW = 20, GAP_X = 90, GAP_Y = 70, PAD = 24;

/** Key properties first, then required ones, then the rest, each group in body order. */
export const propertyOrder = (e: Entity) => {
  const rank = (p: Property) => (e.key.includes(p.name) ? 0 : p.required ? 1 : 2);
  return e.properties.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
};

/** A line to an entity that is not approved yet is dashed and says why (SC-035); undefined when the target is approved. */
export const pendingTarget = (name: string, status: string) =>
  status === 'approved' ? undefined : status === 'rejected' ? `${name} was sent back` : status === 'draft' ? `${name} is a draft` : `${name} is in review`;

/** Which ends of a relation are "many", seen from the entity that holds it. */
export const manyEnds = (cardinality: string) => ({ from: cardinality.startsWith('many'), to: cardinality.endsWith('many') });

export function erdLayout(entities: { id: string; body: Entity }[]) {
  const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(entities.length))));
  const heights = entities.map((e) => HEAD + e.body.properties.length * ROW + 10);
  const rows = Math.ceil(entities.length / cols);
  const rowH = Array.from({ length: rows }, (_, r) => Math.max(...heights.slice(r * cols, r * cols + cols)));
  const box = new Map(entities.map((e, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    const y = PAD + rowH.slice(0, r).reduce((s, h) => s + h + GAP_Y, 0);
    return [e.id, { x: PAD + c * (W + GAP_X), y, w: W, h: heights[i] }];
  }));
  const width = PAD * 2 + cols * W + (cols - 1) * GAP_X + 40;
  const height = PAD * 2 + rowH.reduce((s, h) => s + h, 0) + (rows - 1) * GAP_Y;
  return { box, width, height };
}

type Box = { x: number; y: number; w: number; h: number };
/** Where the line from a box's centre toward a point leaves the box. */
function edge(b: Box, tx: number, ty: number) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min(dx ? (b.w / 2) / Math.abs(dx) : Infinity, dy ? (b.h / 2) / Math.abs(dy) : Infinity);
  return { x: cx + dx * s, y: cy + dy * s };
}

/** A crow's foot at (x, y), opening toward the box it touches; (ux, uy) points from the line into the box. */
function crowsFoot(x: number, y: number, ux: number, uy: number) {
  const bx = x - ux * 12, by = y - uy * 12, px = -uy * 7, py = ux * 7;
  return `M${bx} ${by} L${x + px} ${y + py} M${bx} ${by} L${x} ${y} M${bx} ${by} L${x - px} ${y - py}`;
}

export function DataDiagram({ entities, promises = new Map() }: { entities: EntityRec[]; promises?: Map<string, PromiseInfo> }) {
  const [open, setOpen] = useState<{ id: string; property: string }>();
  const items = entities.filter((e) => e.body && Array.isArray((e.body as Entity).properties)).map((e) => ({ ...e, body: e.body as Entity }));
  if (!items.length) return null;
  const { box, width, height } = erdLayout(items);
  const byId = new Map(items.map((e) => [e.id, e]));
  const ruling = (e: EntityRec, property = '') => (e.links ?? [])
    .filter((l) => l.rel === 'constrains' && l.to === e.id && (l.property ?? '') === property).map((l) => l.from);

  // Relations between the same two boxes spread apart so both stay visible.
  const pairs = new Map<string, number>();
  const lines = items.flatMap((e) => e.body.relations.map((rel) => {
    const a = box.get(e.id)!, b = box.get(rel.to);
    const many = manyEnds(rel.cardinality);
    const key = `${e.id}>${rel.to}`;
    if (!b) return null;
    if (rel.to === e.id) {
      const x = a.x + a.w, y = a.y + HEAD / 2;
      return (
        <g key={key + rel.name} className="erd-line">
          <path d={`M${x} ${y} C${x + 40} ${y - 10} ${x + 40} ${y + 34} ${x} ${y + 24}`} />
          <text x={x + 36} y={y + 12} dy="0.35em">{rel.name}</text>
        </g>
      );
    }
    const pk = [e.id, rel.to].sort().join('|'), n = pairs.get(pk) ?? 0;
    pairs.set(pk, n + 1);
    const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1, ux = (cb.x - ca.x) / len, uy = (cb.y - ca.y) / len;
    const off = n * 14 - 7 * (n > 0 ? 1 : 0), ox = -uy * off, oy = ux * off;
    const p1 = edge(a, cb.x + ox, cb.y + oy), p2 = edge(b, ca.x + ox, ca.y + oy);
    const [x1, y1, x2, y2] = [p1.x + ox, p1.y + oy, p2.x + ox, p2.y + oy];
    const target = byId.get(rel.to)!;
    const why = pendingTarget(target.body.name, target.status);
    return (
      <g key={key + rel.name} className={`erd-line${why ? ' pending' : ''}`}>
        <title>{`${e.body.name} ${rel.name}: ${rel.cardinality.replace(/-/g, ' ')} ${byId.get(rel.to)?.body.name ?? rel.to}`}</title>
        <path d={`M${x1} ${y1} L${x2} ${y2}`} />
        {many.from && <><path className="foot" d={crowsFoot(x1, y1, -ux, -uy)} /><text className="many" x={x1 + ux * 22} y={y1 + uy * 22 - 6} textAnchor="middle">many</text></>}
        {many.to && <><path className="foot" d={crowsFoot(x2, y2, ux, uy)} /><text className="many" x={x2 - ux * 22} y={y2 - uy * 22 - 6} textAnchor="middle">many</text></>}
        <text className="rel" x={(x1 + x2) / 2} y={(y1 + y2) / 2} textAnchor="middle" dy="1.1em">{rel.name}</text>
        {why && <text className="why" x={(x1 + x2) / 2} y={(y1 + y2) / 2} textAnchor="middle" dy="-0.5em">{why}</text>}
      </g>
    );
  }));

  const mark = (e: EntityRec, property: string, x: number, y: number, label: string) => {
    const ids = ruling(e, property);
    if (!ids.length) return null;
    const on = open?.id === e.id && open.property === property;
    const toggle = () => setOpen(on ? undefined : { id: e.id, property });
    return (
      <g className={`erd-mark${on ? ' focus' : ''}`} role="button" tabIndex={0} aria-pressed={on}
        aria-label={`${ids.length} ${ids.length === 1 ? 'promise' : 'promises'} about ${label}`}
        onClick={toggle} onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && (ev.preventDefault(), toggle())}>
        <circle cx={x} cy={y} r={7} /><text x={x} y={y} textAnchor="middle" dy="0.35em">{ids.length}</text>
      </g>
    );
  };

  const chosen = open && byId.get(open.id);
  const chosenIds = chosen ? ruling(chosen, open!.property) : [];
  return (
    <div className="erd">
      <div className="swimlane-scroll">
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
          aria-label={`Data diagram: ${items.map((e) => e.body.name).join(', ')}`}>
          {lines}
          {items.map((e) => {
            const b = box.get(e.id)!;
            const pending = e.status !== 'approved';
            return (
              <g key={e.id} className={`erd-box${pending ? ' pending' : ''}`}>
                <title>{`${e.body.name} (${e.status.replace('-', ' ')})`}</title>
                <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={8} />
                <a href={`#/r/${e.id}`}><text className="name" x={b.x + 10} y={b.y + HEAD / 2} dy="0.35em">{e.body.name}</text></a>
                <path className="rule" d={`M${b.x} ${b.y + HEAD} h${b.w}`} />
                {mark(e, '', b.x + b.w - 14, b.y + HEAD / 2, e.body.name)}
                {propertyOrder(e.body).map((p, i) => {
                  const y = b.y + HEAD + 6 + i * ROW + ROW / 2;
                  return (
                    <g key={p.name} className={`erd-prop${e.body.key.includes(p.name) ? ' key' : ''}`}>
                      <text x={b.x + 10} y={y} dy="0.35em">{p.name}{p.required ? '' : '?'}</text>
                      <text className="type" x={b.x + b.w - 28} y={y} dy="0.35em" textAnchor="end">{p.type}</text>
                      {mark(e, p.name, b.x + b.w - 14, y, `${e.body.name} ${p.name}`)}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
      {chosen ? (
        <div className="lane-detail" aria-live="polite">
          <p><b>{chosen.body.name}{open!.property && ` ${open!.property}`}</b></p>
          <ul className="erd-promises">
            {chosenIds.map((id) => <li key={id}><a href={`#/r/${id}`}>{promises.get(id)?.title ?? id}</a>{promises.get(id)?.statement && <span className="note"> {promises.get(id)!.statement}</span>}</li>)}
          </ul>
          <button type="button" className="quiet" onClick={() => setOpen(undefined)}>Close</button>
        </div>
      ) : <p className="note">Dashed boxes and lines are not approved yet. Tap a number to see the promises about a property.</p>}
    </div>
  );
}
