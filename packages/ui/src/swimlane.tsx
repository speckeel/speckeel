import { useState } from 'react';
import { parseRef, readJourney, type Journey, type JourneyStep } from '@speckeel/core/flow';

// TERM-048: a journey drawn as swimlanes from its body alone. One lane per actor in actors order, steps left to right in reach
// order from the start, arrows labelled with their branch conditions, success ends green and failure ends red. The drawing keeps
// its size and scrolls sideways on a phone. Tapping a step shows the cards it points to (SC-030).

const LABEL = 96, COL = 150, LANE = 78, BOX_W = 124, BOX_H = 46, PAD = 18;

/** Reach order from the start (breadth first, next entries in order); steps no path reaches come last, in body order. */
export function swimlaneLayout(j: Journey) {
  const byId = new Map(j.steps.map((s) => [s.id, s]));
  const order: string[] = [];
  for (const queue = [j.start]; queue.length;) {
    const id = queue.shift()!;
    if (order.includes(id) || !byId.has(id)) continue;
    order.push(id);
    queue.push(...byId.get(id)!.next.map((n) => n.to));
  }
  for (const s of j.steps) if (!order.includes(s.id)) order.push(s.id);
  const lane = new Map(j.actors.map((a, i) => [a.id, i]));
  const pos = new Map(order.map((id, col) => {
    const row = lane.get(byId.get(id)!.actor) ?? 0;
    return [id, { x: LABEL + PAD + col * COL, y: PAD + row * LANE + (LANE - BOX_H) / 2, col, row }];
  }));
  return { order, pos, width: LABEL + PAD * 2 + order.length * COL - (COL - BOX_W), height: PAD * 2 + j.actors.length * LANE };
}

/** Up to two lines of about 18 characters; the full text stays in the step's title. */
function lines(text: string) {
  const out: string[] = [''];
  for (const w of text.split(/\s+/)) {
    const cur = out[out.length - 1];
    if (!cur || (cur + ' ' + w).length <= 18) out[out.length - 1] = cur ? `${cur} ${w}` : w;
    else if (out.length < 2) out.push(w);
    else { out[1] = `${out[1].replace(/…$/, '')}…`; break; }
  }
  return out;
}

/** A life cycle move reads as words: "SM-001: in-review to approved". */
export const refLabel = (ref: string) => {
  const p = parseRef(ref);
  return p?.move ? `${p.id}: ${p.move.from} to ${p.move.to}` : ref;
};

export function SwimlaneDiagram({ body }: { body: unknown }) {
  const j = readJourney(body);
  const [open, setOpen] = useState<string>();
  if (!j) return null;
  const { pos, width, height } = swimlaneLayout(j);
  const actor = new Map(j.actors.map((a) => [a.id, a.name]));
  const step = (id: string) => j.steps.find((s) => s.id === id);

  const arrows = j.steps.flatMap((s) => s.next.map((n, i) => {
    const a = pos.get(s.id), b = pos.get(n.to);
    if (!a || !b) return null;
    let d: string, lx: number, ly: number;
    if (b.col > a.col) {
      const [x1, y1, x2, y2] = [a.x + BOX_W, a.y + BOX_H / 2, b.x, b.y + BOX_H / 2];
      const mx = (x1 + x2) / 2;
      d = `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2 - 2} ${y2}`;
      [lx, ly] = [mx, (y1 + y2) / 2];
    } else {
      // Back to an earlier step: loop under both boxes.
      const [x1, x2] = [a.x + BOX_W / 2, b.x + BOX_W / 2];
      const low = Math.max(a.y, b.y) + BOX_H + 22 + i * 6;
      d = `M${x1} ${a.y + BOX_H} C${x1} ${low} ${x2} ${low} ${x2} ${b.y + BOX_H + 2}`;
      [lx, ly] = [(x1 + x2) / 2, low - 5];
    }
    const label = s.next.length > 1 ? n.when ?? '' : '';
    return (
      <g key={`${s.id}-${n.to}-${i}`} className="lane-arrow">
        <path d={d} markerEnd="url(#lane-arrow)" />
        {label && <text x={lx} y={ly} textAnchor="middle" dy="-0.3em">{label}</text>}
      </g>
    );
  }));

  const chosen = open ? step(open) : undefined;
  return (
    <div className="swimlane">
      <div className="swimlane-scroll">
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
          aria-label={`Journey in ${j.actors.length} lanes: ${j.actors.map((a) => a.name).join(', ')}`}>
          <defs>
            <marker id="lane-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" />
            </marker>
          </defs>
          {j.actors.map((a, i) => (
            <g key={a.id} className="lane">
              <rect x={0} y={PAD + i * LANE} width={width} height={LANE} />
              <text x={10} y={PAD + i * LANE + LANE / 2} dy="0.35em">{a.name}</text>
            </g>
          ))}
          {arrows}
          {j.steps.map((s) => {
            const p = pos.get(s.id)!;
            const ls = lines(s.action);
            return (
              <g key={s.id} className={`lane-step${s.end ? ` end-${s.end}` : ''}${s.id === j.start ? ' start' : ''}${open === s.id ? ' focus' : ''}`}
                role="button" tabIndex={0} aria-pressed={open === s.id} aria-label={`${actor.get(s.actor) ?? s.actor}: ${s.action}${s.end ? ` (ends in ${s.end})` : ''}`}
                onClick={() => setOpen(open === s.id ? undefined : s.id)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen(open === s.id ? undefined : s.id))}>
                <title>{s.action}</title>
                <rect x={p.x} y={p.y} width={BOX_W} height={BOX_H} rx={8} />
                {ls.map((l, k) => <text key={k} x={p.x + BOX_W / 2} y={p.y + BOX_H / 2 + (k - (ls.length - 1) / 2) * 14} textAnchor="middle" dy="0.35em">{l}</text>)}
              </g>
            );
          })}
        </svg>
      </div>
      {chosen ? <StepDetail s={chosen} actor={actor.get(chosen.actor) ?? chosen.actor} step={step} onClose={() => setOpen(undefined)} />
        : <p className="note">Tap a step to see the cards behind it.</p>}
    </div>
  );
}

function StepDetail({ s, actor, step, onClose }: { s: JourneyStep; actor: string; step: (id: string) => JourneyStep | undefined; onClose: () => void }) {
  return (
    <div className="lane-detail" aria-live="polite">
      <p><b>{actor}</b>: {s.action}{s.end && <span className={`lane-end ${s.end}`}> Ends in {s.end}.</span>}</p>
      {s.refs.length ? (
        <ul className="lane-refs">
          {s.refs.map((r) => <li key={r}><a href={`#/r/${parseRef(r)?.id ?? r}`}>{refLabel(r)}</a></li>)}
        </ul>
      ) : <p className="note">This step points to no cards.</p>}
      {!!s.next.length && (
        <p className="note">Next: {s.next.map((n) => `${n.when ? `${n.when}: ` : ''}${step(n.to)?.action ?? n.to}`).join('; ')}</p>
      )}
      <button type="button" className="quiet" onClick={onClose}>Close</button>
    </div>
  );
}
