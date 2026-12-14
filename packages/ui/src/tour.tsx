// First-run tour: four illustrated slides, swiped with native scroll snapping. Replay from the menu.
import { useEffect, useRef, useState } from 'react';
import { active } from './api.ts';
import { KindTag } from './kinds.tsx';

export const TOURED = 'speckeel.toured';
export const toured = () => !!localStorage.getItem(TOURED);

/** Calm water with the SpecKeel ship: empty states and the "sent" moment. */
export const Calm = ({ sailing }: { sailing?: boolean }) => (
  <div className={`calm${sailing ? ' sailing' : ''}`} aria-hidden="true">
    <img src="/assets/brand/mark-128.webp" alt="" width="72" height="72" />
    <svg viewBox="0 0 240 28" preserveAspectRatio="none">
      <path d="M0 10 Q 15 2 30 10 T 60 10 T 90 10 T 120 10 T 150 10 T 180 10 T 210 10 T 240 10" />
      <path d="M0 22 Q 20 14 40 22 T 80 22 T 120 22 T 160 22 T 200 22 T 240 22" />
    </svg>
  </div>
);

const Mini = ({ kind, title, tilt, stamp }: { kind: string; title: string; tilt?: number; stamp?: 'yes' | 'no' }) => (
  <div className="mini" style={{ transform: `rotate(${tilt ?? 0}deg)` }}>
    <KindTag kind={kind} />
    <b>{title}</b>
    <i /><i />
    {stamp && <span className={`stamp ${stamp}`}>{stamp === 'yes' ? 'Approve' : 'Send back'}</span>}
  </div>
);

const SLIDES: { title: string; text: string; art: React.ReactNode }[] = [
  {
    title: 'Agents write cards',
    text: 'While they work, your agents write down what they learn about your app: words, promises, choices, gaps. Each kind has its own picture.',
    art: <div className="fan"><Mini kind="TERM" title="Run" tilt={-8} /><Mini kind="INV" title="A run ends once" tilt={2} /><Mini kind="DEC" title="Retry or ask?" tilt={10} /></div>,
  },
  {
    title: 'Swipe to review',
    text: 'Swipe right to approve, left to send a card back, up to look later. Choices ask you to tap an option instead.',
    art: <div className="fan swipe"><Mini kind="SC" title="Retry after failure" tilt={-12} stamp="no" /><Mini kind="TERM" title="Step" tilt={12} stamp="yes" /></div>,
  },
  {
    title: 'Say what is off in one tap',
    text: 'Sending back? Tap a reason like "Too vague" or "Split this up". Nothing is sent until you press Send, so you can undo or change any card first.',
    art: <div className="chips-art"><span className="on">Too vague</span><span>Wrong</span><span className="on">Split this up</span><span>Missing a case</span><span>Duplicate</span></div>,
  },
  {
    title: 'Agents build from what you approved',
    text: 'Approved cards are the truth your agents follow. What you sent back is the first thing they fix next time.',
    art: <Calm sailing />,
  },
];

export function Tour({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  useEffect(() => { ref.current?.showModal(); }, []);
  const done = () => { localStorage.setItem(TOURED, '1'); onDone(); };
  const go = (i: number) => track.current?.scrollTo({ left: i * track.current.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const last = at === SLIDES.length - 1;
  const human = ['owner', 'reviewer'].includes(active()?.role ?? '');
  return (
    <dialog ref={ref} className="tour" aria-label="How SpecKeel works" onCancel={(e) => { e.preventDefault(); done(); }}>
      <button className="quiet skip" onClick={done}>Skip</button>
      <div className="track" ref={track} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {SLIDES.map((s, i) => (
          <section key={s.title} className="slide" aria-label={`${i + 1} of ${SLIDES.length}`}>
            <div className="art">{s.art}</div>
            <h2>{s.title}</h2>
            <p>{s.text}</p>
          </section>
        ))}
      </div>
      <div className="tour-foot">
        <span className="dots">{SLIDES.map((s, i) => <button key={s.title} className={i === at ? 'on' : ''} onClick={() => go(i)} aria-label={`Slide ${i + 1}`} aria-current={i === at} />)}</span>
        {last
          ? <button onClick={() => { done(); if (human) location.hash = '#/review'; }}>{human ? 'Start reviewing' : 'Got it'}</button>
          : <button onClick={() => go(at + 1)}>Next</button>}
      </div>
    </dialog>
  );
}
