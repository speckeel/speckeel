// A light-mode picture of one card, for posting and pasting. Always the sail-cream
// palette, even when the app is in the dark: a shared image has no theme switch.
import { useRef, useState } from 'react';
import { toBlob } from 'html-to-image';
import { readJourney } from '@speckeel/core/flow';
import type { Rec } from './api.ts';
import { kindOf } from './kinds.tsx';

export type PosterCard = {
  id: string;
  kind: string;
  title: string;
  summary: string;
  status: string;
  body: Record<string, unknown>;
};

export type PosterLine = { label?: string; text: string; tone?: 'chosen' };

const W = 1080;
const H = 1350;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const trim = (s: string, n = 700) => {
  const t = s.replace(/\s+\n/g, '\n').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
  return `${(at > n * 0.55 ? cut.slice(0, at) : cut).trimEnd()}…`;
};

/** The few lines under the title. Kind-specific, and short enough to stay a detail. */
export function posterLines(card: PosterCard): PosterLine[] {
  const b = card.body ?? {};
  const summary = card.summary.trim();
  let lines: PosterLine[] = [];
  switch (card.kind) {
    case 'TERM': {
      lines = [{ text: trim(str(b.definition)) }];
      const avoid = list(b.avoid).slice(0, 5);
      if (avoid.length) lines.push({ label: "Don't say", text: avoid.join(', ') });
      break;
    }
    case 'INV':
      lines = [
        { text: trim(str(b.statement), 420) },
        { label: 'Only when', text: str(b.condition) },
        { label: 'If it breaks', text: trim(str(b.breaks), 220) },
      ];
      break;
    case 'DEC': {
      const q = str(b.question);
      if (q && q !== card.title.trim()) lines.push({ text: q });
      const chosen = card.status === 'approved' ? str(b.chosen) : '';
      for (const o of (Array.isArray(b.options) ? b.options : []).slice(0, 4) as { id?: string; label?: string }[]) {
        const text = str(o.label);
        if (text) lines.push({ label: o.id && o.id === chosen ? 'Chosen' : undefined, text, tone: o.id && o.id === chosen ? 'chosen' : undefined });
      }
      break;
    }
    case 'SC': {
      const phrase = (v: unknown) => trim(list(v).join('; '), 220);
      lines = [
        { label: 'Given', text: phrase(b.given) },
        { label: 'When', text: phrase(b.when) },
        { label: 'Then', text: phrase(b.then) },
      ];
      break;
    }
    case 'SM':
      lines = [{ text: list(b.states).join('  →  ') }];
      break;
    case 'FLOW':
    {
      const j = readJourney(b);
      const name = new Map(j?.actors.map((a) => [a.id, a.name]));
      lines = (j?.steps ?? []).slice(0, 5).map((s, i) => ({ label: String(i + 1), text: [name.get(s.actor) ?? s.actor, s.action].filter(Boolean).join(': ') }));
    }
      break;
    case 'GAP':
      lines = [{ label: str(b.severity), text: trim(str(b.description)) }];
      break;
    case 'REQ':
      lines = [
        { text: [str(b.target), str(b.unit)].filter(Boolean).join(' ') },
        { text: str(b.metric) },
        { label: 'Measured by', text: trim(str(b.method), 240) },
      ];
      break;
    case 'RULE':
      lines = [{ text: trim(str(b.message) || summary) }];
      break;
    case 'SKILL':
      lines = [{ text: trim(str(b.instructions) || summary) }];
      break;
    case 'MOD':
      lines = [{ text: trim(str(b.boundary) || summary) }];
      break;
    case 'WORK':
      lines = [{ text: trim(str(b.task) || summary) }];
      break;
    case 'CR':
      lines = [{ text: trim(str(b.reason) || summary) }];
      break;
    default:
      lines = [{ text: trim(summary) }];
  }
  const kept = lines.filter((l) => l.text);
  return kept.length ? kept : summary ? [{ text: trim(summary) }] : [];
}

export type PosterHero =
  | { type: 'ask' }
  | { type: 'figure'; value: string; unit: string }
  | { type: 'icon' };

/** Choice gets a question mark, a short target gets its number, every other kind gets its icon. */
export function posterHero(card: PosterCard): PosterHero {
  if (card.kind === 'DEC') return { type: 'ask' };
  if (card.kind === 'REQ') {
    const value = str(card.body?.target);
    const unit = str(card.body?.unit);
    if (value && (value + unit).length <= 14) return { type: 'figure', value, unit };
  }
  return { type: 'icon' };
}

/** Headline size: a short title is large, a full 80-character title still reads as a title. */
export function titleSize(title: string): number {
  const n = title.trim().length;
  if (n <= 16) return 92;
  if (n <= 32) return 72;
  if (n <= 48) return 58;
  if (n <= 64) return 50;
  return 44;
}

export function figureSize(value: string): number {
  const n = value.trim().length;
  if (n <= 3) return 168;
  if (n <= 6) return 128;
  if (n <= 9) return 96;
  return 76;
}

const charsAcross = (fontPx: number) => Math.max(8, Math.floor(912 / (fontPx * 0.5)));

const wrapped = (text: string, fontPx: number) => Math.max(1, Math.ceil(text.trim().length / charsAcross(fontPx)));

/** How tall the mark can be without pushing the footer off the card. Short text gets a bigger mark. */
export function posterMeasure(card: PosterCard): { hero: number; mark: number } {
  const titlePx = titleSize(card.title);
  const hero = posterHero(card);
  const lines = posterLines(card).filter((l) => hero.type !== 'figure' || l.text !== [hero.value, hero.unit].filter(Boolean).join(' '));
  const titleLines = wrapped(card.title, titlePx);
  const detailLines = Math.min(6, lines.reduce((n, l) => n + wrapped(`${l.label ? l.label + ' ' : ''}${l.text}`, 32), 0));
  const chrome = 146 + 76 + 30 + 96;
  const text = titleLines * titlePx * 1.12 + (detailLines ? 26 + detailLines * 32 * 1.4 : 0);
  const heroPx = Math.max(220, Math.min(500, H - chrome - text));
  const mark = hero.type === 'ask' ? Math.round(heroPx * 0.9) : hero.type === 'figure' ? Math.round(Math.min(figureSize(hero.value) * (heroPx / 280), heroPx * 0.62)) : Math.round(heroPx * 0.78);
  return { hero: heroPx, mark };
}

export function posterFileName(id: string, title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return `${id}${slug ? `-${slug}` : ''}.png`;
}

const inkOf = (kind: string) => `hsl(${kindOf(kind).hue} 48% 32%)`;

const STATUS: Record<string, string> = {
  draft: 'Draft',
  'in-review': 'In review',
  approved: 'Approved',
  rejected: 'Sent back',
  superseded: 'Superseded',
};

/** The picture itself, at the exact pixel size that gets saved. */
export function CardPoster({ card, project }: { card: PosterCard; project: string }) {
  const kind = kindOf(card.kind);
  const hero = posterHero(card);
  const lines = posterLines(card);
  const ink = inkOf(card.kind);
  const box = posterMeasure(card);
  const showProject = project.trim() && project.trim().toLowerCase() !== 'speckeel';
  // A target shown as the big number should not be repeated in the small print.
  const detail = hero.type === 'figure' ? lines.filter((l) => l.text !== [hero.value, hero.unit].filter(Boolean).join(' ')) : lines;

  return (
    <article className="card-poster" style={{ width: W, height: H, background: '#f6efe3', color: '#1b2f48' }}>
      <div className="poster-frame" aria-hidden="true"><i /></div>
      <header className="poster-head">
        <span className="poster-kind">{kind.name}<i style={{ background: ink }} /></span>
        <span className="poster-id">{card.id}</span>
      </header>
      <div className="poster-hero" style={{ color: ink, height: box.hero }}>
        {hero.type === 'ask' && <span className="poster-ask" style={{ fontSize: box.mark }}>?</span>}
        {hero.type === 'figure' && (
          <span className="poster-figure" style={{ fontSize: box.mark }}>
            {hero.value}{hero.unit && <small>{hero.unit}</small>}
          </span>
        )}
        {hero.type === 'icon' && (
          <svg viewBox="0 0 24 24" width={box.mark} height={box.mark} fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {kind.icon}
          </svg>
        )}
      </div>
      <h1 style={{ fontSize: titleSize(card.title) }}>{card.title}</h1>
      {!!detail.length && (
        <div className="poster-detail">
          {detail.map((l, i) => (
            <p key={i}>{l.label ? <><b className={l.tone ?? ''}>{l.label}</b> </> : null}{l.text}</p>
          ))}
        </div>
      )}
      <footer className="poster-foot">
        <span className="poster-brand">
          <img src="/assets/brand/mark-128.webp" alt="" width="52" height="52" />
          <span>SpecKeel{showProject && <small>{project}</small>}</span>
        </span>
        <span className={`poster-status ${card.status}`}>{STATUS[card.status] ?? card.status}</span>
      </footer>
    </article>
  );
}

const download = (file: File) => {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};

const copyImage = async (blob: Blob) => {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
};

export async function posterBlob(node: HTMLElement): Promise<Blob> {
  await document.fonts.ready;
  const blob = await toBlob(node, {
    width: W,
    height: H,
    pixelRatio: 2,
    backgroundColor: '#f6efe3',
    cacheBust: true,
    style: { left: '0', top: '0', transform: 'none', margin: '0' },
  });
  if (!blob) throw new Error('Could not make the image');
  return blob;
}

/** Share sheet where the browser can hand a file to another app; otherwise save the PNG and copy it. */
export async function shareCardImage(node: HTMLElement, filename: string): Promise<'shared' | 'copied' | 'saved'> {
  const blob = await posterBlob(node);
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: filename.replace(/\.png$/, '') });
    return 'shared';
  }
  download(file);
  return (await copyImage(blob)) ? 'copied' : 'saved';
}

const sample = (card: PosterCard, project = 'Workflow engine'): { card: PosterCard; project: string } => ({ card, project });

/** Sample cards covering short text, long text, and the different marks. Used by tests. */
export const POSTER_SAMPLES = [
  sample({
    id: 'TERM-014', kind: 'TERM', title: 'Run', status: 'approved', summary: 'One try of a workflow.',
    body: { definition: 'One try of a workflow, from the start to a single end.', avoid: ['job', 'task'] },
  }),
  sample({
    id: 'TERM-088', kind: 'TERM', title: 'A run still waiting on a person, or on another system, before it can finish', status: 'approved',
    summary: 'A run paused for an outside answer.',
    body: {
      definition: 'A run that has started and has not ended, because it is paused until a person answers or another system sends a result. It is still the same run. Waiting is not a failure, and it is not a second run beside the first. The clock on it keeps going until it ends or someone stops it.',
      avoid: ['hung job', 'stuck task', 'zombie', 'ghost run'],
    },
  }),
  sample({
    id: 'DEC-004', kind: 'DEC', title: 'Retry failed runs automatically?', status: 'approved', summary: 'Whether a failed run starts again on its own.',
    body: {
      question: 'Retry failed runs automatically?', reversible: true, chosen: 'ask',
      options: [
        { id: 'auto', label: 'Start them again on their own' },
        { id: 'ask', label: 'Ask a person first' },
        { id: 'never', label: 'Leave them failed' },
      ],
    },
  }),
  sample({
    id: 'DEC-019', kind: 'DEC', title: 'What should happen to a waiting run that never hears back from the person it asked?', status: 'in-review',
    summary: 'A waiting run with no answer needs an ending.',
    body: {
      question: 'What should happen to a waiting run that never hears back from the person it asked?', reversible: true,
      options: [
        { id: 'stop', label: 'Stop it after the wait you set, and say it ended because nobody answered' },
        { id: 'keep', label: 'Keep it waiting until a person opens it and chooses' },
        { id: 'fail', label: 'Treat silence as a failure and follow the same path as any other failed run' },
      ],
    },
  }),
  sample({
    id: 'SC-022', kind: 'SC', title: 'Retry a failed run', status: 'approved', summary: 'A person starts a failed run again.',
    body: {
      given: ['a run that failed on the third step', 'the person who started it is signed in'],
      when: ['they press Retry on that run'],
      then: ['the same run starts again from the first step', 'the old failure stays in its history'],
    },
  }),
  sample({
    id: 'REQ-003', kind: 'REQ', title: 'A page is ready quickly', status: 'approved', summary: 'The slowest page in the tour.',
    body: { target: '2', unit: 'seconds', metric: 'Time until the page can be used', method: 'The slowest page in the tour, on a mid-range phone' },
  }),
  sample({
    id: 'INV-011', kind: 'INV', title: 'A run ends once', status: 'draft', summary: 'Every run reaches one end.',
    body: {
      statement: 'A run reaches exactly one end. That end is finished, failed, or stopped, and nothing about the run changes which end it was. A later retry is a new try of the same run, not a second end hiding behind the first one, and two people finishing the same run still leave it with the one end it already had.',
      condition: 'the run has started',
      breaks: 'a run shows two different ends, or it is still open after someone stopped it',
    },
  }),
  sample({
    id: 'GAP-002', kind: 'GAP', title: 'Silence', status: 'in-review', summary: 'Nothing ends a run that waits forever.',
    body: { severity: 'high', description: 'A run that asks a person can wait without a limit. Nothing in the life cycle moves it on when nobody answers, so the queue grows and the person who started it cannot tell a quiet run from a forgotten one.' },
  }),
];

const DONE = {
  shared: 'Image ready to share',
  copied: 'Image saved, and copied so you can paste it',
  saved: 'Image saved',
};

/** The button on a card. The picture is drawn off-screen at its real size, then saved from that. */
export function ShareImage({ card, project, onDone }: { card: Rec; project: string; onDone?: (text: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const node = ref.current?.querySelector('.card-poster');
    if (!(node instanceof HTMLElement)) return;
    setBusy(true);
    try {
      const how = await shareCardImage(node, posterFileName(card.id, card.title));
      onDone?.(DONE[how]);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) onDone?.('Could not make the image');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="secondary small share-image" onClick={save} disabled={busy}>
        {busy ? 'Preparing image…' : 'Share image'}
      </button>
      <div className="poster-off" aria-hidden="true" ref={ref}>
        <CardPoster card={card} project={project} />
      </div>
    </>
  );
}
