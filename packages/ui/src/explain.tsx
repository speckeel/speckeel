// What each kind of card is, as a short looping picture (CSS + SVG, theme colours, still under reduced motion).
// Shown from the "?" next to a kind, and once on its own the first time a kind shows up in the deck.
import { useEffect, useRef, useState } from 'react';
import { KindIcon, kindOf } from './kinds.tsx';

// Each scene is a few "beats" that appear one after another (--i orders them), and maybe a dot that travels a path.
const B = ({ i, children }: { i: number; children: React.ReactNode }) => <g className="beat" style={{ '--i': i } as React.CSSProperties}>{children}</g>;
const Box = ({ x, y, w = 60, h = 30, t, on }: { x: number; y: number; w?: number; h?: number; t: string; on?: boolean }) => (
  <g className={on ? 'on' : ''}><rect x={x} y={y} width={w} height={h} rx="8" /><text x={x + w / 2} y={y + h / 2 + 5}>{t}</text></g>
);
const Mover = ({ d }: { d: string }) => <circle className="mover" r="6" style={{ offsetPath: `path('${d}')` } as React.CSSProperties} />;

const SCENES: Record<string, { line: string; art: React.ReactNode }> = {
  TERM: { line: 'One word, one meaning. Agents use the word you approved and stop using the ones you crossed out.', art: <>
    <B i={0}><Box x={70} y={20} w={100} h={36} t="run" on /></B>
    <B i={1}><Box x={20} y={84} w={80} t="job" /><path className="strike" d="M24 99h72" /></B>
    <B i={2}><Box x={140} y={84} w={80} t="execution" /><path className="strike" d="M144 99h72" /></B>
  </> },
  INV: { line: 'A promise holds every time, whatever happens. If code ever breaks it, that is a bug.', art: <>
    <B i={0}><path className="shield" d="M120 14l44 16v32c0 28-19 46-44 56-25-10-44-28-44-56V30z" /></B>
    <B i={1}><path className="tick" d="M102 66l12 12 26-28" /></B>
    <B i={2}><circle className="hit" cx="40" cy="40" r="7" /><circle className="hit" cx="200" cy="96" r="7" /><circle className="hit" cx="34" cy="104" r="7" /></B>
  </> },
  SC: { line: 'A story: given a situation, when someone acts, then this must happen. Tests check it.', art: <>
    <B i={0}><Box x={8} y={50} w={68} h={40} t="Given" /></B>
    <B i={1}><path className="arrow" d="M80 70h10" /><Box x={94} y={50} w={60} h={40} t="When" on /></B>
    <B i={2}><path className="arrow" d="M158 70h10" /><Box x={172} y={50} w={60} h={40} t="Then" /></B>
  </> },
  SM: { line: 'A life cycle: the stages one thing moves through, and what moves it on.', art: <>
    <B i={0}><Box x={10} y={54} t="placed" /></B><B i={1}><Box x={90} y={54} t="paid" on /></B><B i={2}><Box x={170} y={54} t="shipped" /></B>
    <path className="arrow" d="M70 69h20M150 69h20" /><Mover d="M40 69 L120 69 L200 69" />
  </> },
  FLOW: { line: 'A journey: the steps a person takes, in order, across screens and people.', art: <>
    <path className="track" d="M20 110 C60 110 60 30 120 30 S180 110 220 110" />
    <B i={0}><circle className="stop" cx="20" cy="110" r="9" /></B><B i={1}><circle className="stop" cx="120" cy="30" r="9" /></B><B i={2}><circle className="stop" cx="220" cy="110" r="9" /></B>
    <Mover d="M20 110 C60 110 60 30 120 30 S180 110 220 110" />
  </> },
  ENTITY: { line: 'A kind of thing the app stores: what it holds, and how it belongs to other things.', art: <>
    <B i={0}><rect className="part-box" x="20" y="40" width="80" height="70" rx="8" /><text x="60" y="58">Project</text></B>
    <B i={1}><rect className="part-box" x="140" y="40" width="80" height="70" rx="8" /><text x="180" y="58">Invite</text></B>
    <B i={2}><path className="arrow" d="M100 75h40M132 67l8 8-8 8" /></B>
  </> },
  CONFLICT: { line: 'Two approved cards that say different things. An agent quotes both; you decide which one changes on its choice card.', art: <>
    <B i={0}><Box x={14} y={30} w={90} h={36} t="7 days" /></B>
    <B i={1}><Box x={136} y={74} w={90} h={36} t="day 10" /></B>
    <B i={2}><path className="strike" d="M108 48l24 30" /><path className="tick" d="M48 82l8 8 14-16" /></B>
  </> },
  DEC: { line: 'A choice only you can make. Pick an option; agents build what you chose and remember why.', art: <>
    <B i={0}><path className="post" d="M120 20v110" /></B>
    <B i={1}><Box x={40} y={30} w={76} t="Option A" /></B>
    <B i={2}><Box x={124} y={74} w={76} t="Option B" on /><path className="tick" d="M206 82l6 6 12-14" /></B>
  </> },
  GAP: { line: 'A gap: something missing or broken that an agent found. Approve it and it gets fixed.', art: <>
    <B i={0}><path className="track" d="M10 80h80M150 80h80" /></B>
    <B i={1}><path className="hole" d="M96 80h48" /></B>
    <B i={2}><rect className="plank" x="96" y="72" width="48" height="16" rx="4" /></B>
  </> },
  MOD: { line: 'A part of the app and what it owns. Review the cards inside it first, then approve its outline.', art: <>
    <B i={0}><rect className="part-box" x="70" y="40" width="100" height="84" rx="12" /></B>
    <B i={1}><rect className="mini-card" x="84" y="56" width="32" height="22" rx="4" /><rect className="mini-card" x="124" y="56" width="32" height="22" rx="4" /></B>
    <B i={2}><rect className="mini-card" x="84" y="88" width="32" height="22" rx="4" /><rect className="mini-card on" x="124" y="88" width="32" height="22" rx="4" /></B>
  </> },
  REQ: { line: 'A target: how fast or how much, as a number you can measure.', art: <>
    <B i={0}><path className="track" d="M50 110a70 70 0 0 1 140 0" /></B>
    <B i={1}><path className="needle" d="M120 110l40-48" /></B>
    <B i={2}><text x="120" y="134">under 2 s</text></B>
  </> },
};

export function Explainer({ kind, onClose }: { kind: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const k = kindOf(kind);
  const s = SCENES[kind] ?? { line: `${k.says}.`, art: <B i={0}><text x="120" y="76">{k.example}</text></B> };
  return (
    <dialog ref={ref} className="sheet explainer" aria-label={`What is a ${k.name}?`} onCancel={(e) => { e.preventDefault(); onClose(); }} style={{ '--h': k.hue } as React.CSSProperties}>
      <p className="sheet-title"><KindIcon kind={kind} /> What is a {k.name.toLowerCase()}?</p>
      <svg className="ex-art" viewBox="0 0 240 140" role="img" aria-label={s.line}>{s.art}</svg>
      <p>{s.line}</p>
      <p className="note">For example: {k.example}</p>
      <button onClick={onClose}>Got it</button>
    </dialog>
  );
}

const SEEN = 'speckeel.explained';
/** The first time a kind shows up in the deck: true once per kind per browser. */
export function firstSighting(kind: string) {
  const seen: string[] = JSON.parse(localStorage.getItem(SEEN) ?? '[]');
  if (seen.includes(kind)) return false;
  localStorage.setItem(SEEN, JSON.stringify([...seen, kind]));
  return true;
}

/** The "?" next to a kind: plays its explainer. */
export function KindHelp({ kind }: { kind: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="kq" onClick={() => setOpen(true)} aria-label={`What is a ${kindOf(kind).name.toLowerCase()}?`}>?</button>
      {open && <Explainer kind={kind} onClose={() => setOpen(false)} />}
    </>
  );
}
