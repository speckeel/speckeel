import { useState } from 'react';
import { readJourney } from '@speckeel/core/flow';

// Diagrams generated from agent bodies (spec: "Generated only in v1"). Small hand-rolled SVG, no diagram library.

type Transition = { from: string; to: string; event: string; guard?: string };
export type SmBody = { states: string[]; transitions: Transition[] };
/** A FLOW body in either shape (INV-031); readJourney turns it into one journey. */
export type FlowBody = unknown;

const W = 340, ROW = 92, NODE_H = 34;

/** Lays states out top-down in layers by distance from the first state (unreachable last), each layer ordered under its parents. */
export function smLayout({ states, transitions }: SmBody) {
  const layer = new Map<string, number>([[states[0], 0]]);
  for (let queue = [states[0]]; queue.length;) {
    const s = queue.shift()!;
    for (const t of transitions) if (t.from === s && !layer.has(t.to)) { layer.set(t.to, layer.get(s)! + 1); queue.push(t.to); }
  }
  const depth = Math.max(...layer.values()) + 1;
  for (const s of states) if (!layer.has(s)) layer.set(s, depth);
  const rows: string[][] = [];
  for (const s of states) (rows[layer.get(s)!] ??= []).push(s);
  const pos = new Map<string, { x: number; y: number; w: number }>();
  rows.forEach((row, r) => {
    const parentX = (s: string) => {
      const xs = transitions.filter((t) => t.to === s && pos.has(t.from)).map((t) => pos.get(t.from)!.x);
      return xs.length ? xs.reduce((a, b) => a + b) / xs.length : W / 2;
    };
    row.sort((a, b) => parentX(a) - parentX(b)).forEach((s, i) => {
      pos.set(s, { x: ((i + 0.5) * W) / row.length, y: 16 + r * ROW, w: Math.min(120, W / row.length - 14) });
    });
  });
  return { pos, height: 16 + (rows.length - 1) * ROW + NODE_H + 16 };
}

/** Edges carry numbers that match the legend below: labels never collide, and the words stay readable on a phone. */
export function StateDiagram({ body }: { body: SmBody }) {
  const { pos, height } = smLayout(body);
  // Tap a state to see only its ways in and out.
  const [focus, setFocus] = useState<string>();
  const dim = (t: Transition) => !!focus && t.from !== focus && t.to !== focus;
  const seen = new Map<string, number>();
  const edges = body.transitions.map((t, i) => {
    const a = pos.get(t.from), b = pos.get(t.to);
    if (!a || !b) return null;
    const pair = [t.from, t.to].sort().join('|');
    const n = seen.get(pair) ?? 0;
    seen.set(pair, n + 1);
    const bend = (n % 2 ? -1 : 1) * Math.ceil(n / 2) * 30;
    let d: string, lx: number, ly: number;
    if (t.from === t.to) {
      const x = a.x + a.w / 2, y = a.y + NODE_H / 2;
      d = `M${x} ${y - 8} C${x + 34} ${y - 30} ${x + 34} ${y + 30} ${x} ${y + 8}`;
      [lx, ly] = [x + 26, y];
    } else if (a.y === b.y) {
      const cy = a.y - 30 - Math.abs(bend);
      d = `M${a.x} ${a.y} Q${(a.x + b.x) / 2} ${cy} ${b.x} ${b.y - 2}`;
      [lx, ly] = [(a.x + b.x) / 2, (a.y + cy) / 2];
    } else {
      const down = b.y > a.y;
      const [x1, y1, x2, y2] = [a.x, down ? a.y + NODE_H : a.y, b.x, down ? b.y : b.y + NODE_H];
      const cx = (x1 + x2) / 2 + bend, cy = (y1 + y2) / 2;
      d = `M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2 + (down ? -2 : 2)}`;
      [lx, ly] = [(x1 + 2 * cx + x2) / 4, cy];
    }
    return (
      <g key={i} className={dim(t) ? 'edge dim' : 'edge'}>
        <path d={d} markerEnd="url(#arrow)" />
        <circle cx={lx} cy={ly} r="9" />
        <text x={lx} y={ly} textAnchor="middle" dy="0.35em">{i + 1}</text>
      </g>
    );
  });
  return (
    <>
      <svg className="diagram" viewBox={`-10 0 ${W + 20} ${height}`} role="img" aria-label={`State diagram of ${body.states.join(', ')}`}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" />
          </marker>
        </defs>
        {edges}
        {body.states.map((s, i) => {
          const p = pos.get(s)!;
          return (
            <g key={s} className={`state${i === 0 ? ' start' : ''}${focus === s ? ' focus' : ''}${focus && focus !== s ? ' dim' : ''}`}
              role="button" tabIndex={0} aria-pressed={focus === s} aria-label={`${s}: show its transitions`}
              onClick={() => setFocus(focus === s ? undefined : s)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setFocus(focus === s ? undefined : s))}>
              <rect x={p.x - p.w / 2} y={p.y} width={p.w} height={NODE_H} rx={NODE_H / 2} />
              <text x={p.x} y={p.y + NODE_H / 2} textAnchor="middle" dy="0.35em">{s}</text>
            </g>
          );
        })}
      </svg>
      <ol className="transitions">
        {body.transitions.map((t, i) => (
          <li key={i} className={dim(t) ? 'dim' : undefined}><b>{t.event}</b> <span>{t.from} to {t.to}{t.guard ? `, only if ${t.guard}` : ''}</span></li>
        ))}
      </ol>
    </>
  );
}

const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

export function FlowDiagram({ body, onScenario }: { body: FlowBody; onScenario?: (id: string) => void }) {
  const j = readJourney(body);
  if (!j) return null;
  const name = new Map(j.actors.map((a) => [a.id, a.name]));
  const action = new Map(j.steps.map((s) => [s.id, s.action]));
  return (
    <ol className="flow" aria-label="Journey steps">
      {j.steps.map((s) => {
        const actor = name.get(s.actor) ?? s.actor;
        return (
          <li key={s.id}>
            <span className="actor" style={{ '--h': hue(actor) } as React.CSSProperties}>{actor}</span>
            <span className="action">{s.action}</span>
            {s.refs.map((r) => {
              const id = r.split(':')[0];
              return <a key={r} className="ref" href={`#/r/${id}`} onClick={() => onScenario?.(id)}>{r}</a>;
            })}
            {s.next.length > 1 && s.next.map((n) => <span key={n.to} className="branch">{n.when}: {action.get(n.to) ?? n.to}</span>)}
          </li>
        );
      })}
    </ol>
  );
}

/** Field-level diff for a change request: one entry per field it replaces; body is broken out by key, unchanged keys left out. */
export function fieldDiff(target: Record<string, any>, diff: Record<string, any>) {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return Object.entries(diff).flatMap(([field, after]) => field !== 'body'
    ? [{ field, before: target[field], after }]
    : [...new Set([...Object.keys(target.body ?? {}), ...Object.keys(after)])]
        .filter((k) => !same(target.body?.[k], after[k]))
        .map((k) => ({ field: `body.${k}`, before: target.body?.[k], after: after[k] })));
}
