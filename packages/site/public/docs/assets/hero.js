// Landing hero: a 16-second loop of getting started with nothing to install, drawn in SVG.
// index.html imports this after the page has loaded and calls mount(), which replaces the screenshot inside .stage
// (same box, so nothing moves). Reduced motion gets a still storyboard of the six beats instead.
// scene() and BEATS also run in node with a stub document: scripts/hero-export.ts renders the loop to brand/.

const NS = 'http://www.w3.org/2000/svg';
export const LOOP = 16;
export const BEATS = [
  { at: 0, still: 1.5, caption: 'Sign in with GitHub' },
  { at: 2.4, still: 4.6, caption: 'Pick a repo, install the app' },
  { at: 5, still: 7.1, caption: 'Add SpecKeel to your agent' },
  { at: 7.5, still: 9.9, caption: 'Your agent drafts records' },
  { at: 10.3, still: 12.2, caption: 'They come to your phone' },
  { at: 12.5, still: 14.6, caption: 'You approve. Git keeps it.' },
];
export const DESCRIPTION = 'How SpecKeel starts: sign in with GitHub, pick a repository and install the app, add SpecKeel to your agent with one command, the agent drafts records, they arrive on your phone, and you approve one, which is committed to git.';

const clamp = (v) => Math.min(1, Math.max(0, v));
const lin = (t, a, b) => clamp((t - a) / (b - a));
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
const seg = (t, a, b) => ease(lin(t, a, b));
const lerp = (a, b, p) => a + (b - a) * p;
/** 1 between a and b, fading in and out over f seconds. */
const show = (t, a, b, f = 0.2) => Math.min(lin(t, a, a + f), 1 - lin(t, b - f, b));
/** A short 0 → 1 → 0 pulse centred on `at`, for presses. */
const bump = (t, at, d = 0.16) => Math.max(0, 1 - Math.abs(t - at) / d);

const make = (doc) => (tag, attrs = {}, parent, text) => {
  const e = doc.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  parent?.appendChild(e);
  return e;
};
const op = (e, v) => e.setAttribute('opacity', v.toFixed(3));
const at = (e, x, y, s = 1) => e.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})${s === 1 ? '' : ` scale(${s.toFixed(3)})`}`);
/** Scale about a point, for a button being pressed. */
const press = (e, cx, cy, s) => e.setAttribute('transform', s === 1 ? '' : `translate(${cx} ${cy}) scale(${s.toFixed(3)}) translate(${-cx} ${-cy})`);

// Cursor path in the browser [time, x, y] and the clicks it makes [time, x, y].
const CURSOR = [[0, 330, 380], [0.5, 330, 380], [1.25, 186, 250], [2.5, 186, 250], [2.85, 186, 196], [3.5, 186, 196], [3.8, 150, 153], [4.05, 150, 153], [4.35, 190, 298], [5.4, 190, 298]];
const CLICKS = [[1.4, 186, 250], [3.0, 186, 196], [3.9, 150, 153], [4.5, 190, 298], [12.9, 290, 250], [14.0, 300, 372]];
const cursorAt = (t) => {
  const i = Math.max(0, CURSOR.findIndex(([k]) => k > t) - 1);
  const [t0, x0, y0] = CURSOR[i], [t1, x1, y1] = CURSOR[i + 1] ?? CURSOR[i];
  const p = t1 > t0 ? seg(t, t0, t1) : 1;
  return [lerp(x0, x1, p), lerp(y0, y1, p)];
};
const L1 = '$ claude mcp add --transport http \\';
const L2 = '  speckeel https://speckeel.trugraph.io/mcp';
const KINDS = [['TERM', 'ha-sky'], ['SC', 'ha-amber'], ['DEC', 'ha-signal']];

let uid = 0;
/** Draws one 360×420 scene into `root` and returns update(t), which poses it at t seconds into the loop. */
export function scene(doc, root) {
  const el = make(doc);
  const id = `ha${++uid}`;
  el('rect', { width: 360, height: 420 }, el('clipPath', { id }, el('defs', {}, root)));
  const g = el('g', { 'clip-path': `url(#${id})` }, root);

  // The SpecKeel site in a browser.
  const browser = el('g', {}, g);
  el('rect', { x: 10, y: 10, width: 340, height: 380, rx: 14, class: 'ha-sheet ha-edge' }, browser);
  const pages = el('g', { transform: 'translate(0 40)' }, browser);
  el('rect', { x: 22, y: 22, width: 316, height: 24, rx: 12, class: 'ha-paper' }, browser);
  el('text', { x: 38, y: 38.5, class: 'ha-small ha-muted' }, browser, 'speckeel.trugraph.io');

  const p0 = el('g', {}, pages);
  const mark = el('g', { transform: 'translate(180 118)' }, p0);
  el('path', { d: 'M-30 14 H30 L22 26 H-22 Z', class: 'ha-primary' }, mark);
  el('path', { d: 'M-2 -40 V10 H-26 Z', class: 'ha-cream ha-edge-ink' }, mark);
  el('path', { d: 'M2 -34 V10 H22 Z', class: 'ha-cream ha-edge-ink' }, mark);
  el('path', { d: 'M0 -40 L13 -45 L0 -50 Z', class: 'ha-signal' }, mark);
  el('text', { x: 180, y: 176, 'text-anchor': 'middle', class: 'ha-h ha-ink' }, p0, 'Specs your agents build from');
  const signBtn = el('g', {}, p0);
  el('rect', { x: 88, y: 192, width: 184, height: 40, rx: 20, class: 'ha-primary' }, signBtn);
  el('text', { x: 180, y: 216.5, 'text-anchor': 'middle', class: 'ha-btn ha-on-primary' }, signBtn, 'Sign in with GitHub');

  const p1a = el('g', {}, pages);
  el('text', { x: 30, y: 82, class: 'ha-h ha-ink' }, p1a, 'Your projects');
  el('text', { x: 30, y: 102, class: 'ha-small ha-muted' }, p1a, 'None yet. Start with a repository.');
  const newBtn = el('g', {}, p1a);
  el('rect', { x: 100, y: 134, width: 160, height: 42, rx: 21, class: 'ha-primary' }, newBtn);
  el('text', { x: 180, y: 160, 'text-anchor': 'middle', class: 'ha-btn ha-on-primary' }, newBtn, 'New project');

  const p1b = el('g', {}, pages);
  el('text', { x: 30, y: 78, class: 'ha-h ha-ink' }, p1b, 'Pick a repository');
  const rows = ['acme/shop', 'acme/api', 'acme/site'].map((name, i) => {
    const row = el('rect', { x: 30, y: 92 + 42 * i, width: 300, height: 34, rx: 8, class: 'ha-paper ha-edge' }, p1b);
    el('text', { x: 46, y: 114 + 42 * i, class: 'ha-txt ha-ink' }, p1b, name);
    return row;
  });
  const install = el('g', {}, p1b);
  const installBg = el('rect', { x: 30, y: 238, width: 300, height: 40, rx: 20 }, install);
  const installText = el('text', { x: 180, y: 262.5, 'text-anchor': 'middle', class: 'ha-btn ha-on-primary' }, install);

  // A terminal with the one command.
  const term = el('g', {}, g);
  el('rect', { x: 18, y: 226, width: 324, height: 150, rx: 12, class: 'ha-term' }, term);
  const t1 = el('text', { x: 32, y: 258, class: 'ha-mono ha-term-ink' }, term);
  const t2 = el('text', { x: 32, y: 280, class: 'ha-mono ha-term-ink' }, term);
  const t3 = el('text', { x: 32, y: 322, class: 'ha-mono ha-term-ok' }, term, '✓ Signed in. speckeel is connected.');
  const caret = el('rect', { width: 7, height: 14, class: 'ha-term-ink' }, term);

  // Agent, phone and the records branch.
  const c = el('g', {}, g);
  const branch = el('g', {}, c);
  el('line', { x1: 30, y1: 372, x2: 240, y2: 372, class: 'ha-branch' }, branch);
  const ext = el('line', { x1: 240, y1: 372, x2: 240, y2: 372, class: 'ha-branch' }, branch);
  for (const x of [60, 120, 180, 240]) el('circle', { cx: x, cy: 372, r: 6, class: 'ha-sheet ha-dot' }, branch);
  el('text', { x: 30, y: 400, class: 'ha-mono-s ha-muted' }, branch, 'speckeel/records');
  const commitMsg = el('text', { x: 330, y: 400, 'text-anchor': 'end', class: 'ha-mono-s ha-ok' }, branch, 'approve TERM-1');

  const phone = el('g', {}, c);
  el('rect', { x: 232, y: 64, width: 116, height: 236, rx: 20, class: 'ha-frame' }, phone);
  el('rect', { x: 238, y: 70, width: 104, height: 224, rx: 15, class: 'ha-paper' }, phone);
  el('text', { x: 248, y: 94, class: 'ha-kind ha-ink' }, phone, 'Needs you');
  const badge = el('g', { transform: 'translate(326 90)' }, phone);
  el('circle', { r: 9, class: 'ha-signal' }, badge);
  const count = el('text', { y: 4, 'text-anchor': 'middle', class: 'ha-kind ha-white' }, badge);
  const approve = el('g', {}, phone);
  el('rect', { x: 244, y: 236, width: 92, height: 28, rx: 14, class: 'ha-ok' }, approve);
  el('text', { x: 290, y: 254.5, 'text-anchor': 'middle', class: 'ha-kind ha-white' }, approve, 'Approve');

  const bot = el('g', {}, c);
  el('line', { x1: 0, y1: -30, x2: 0, y2: -52, class: 'ha-mast' }, bot);
  const pennant = el('path', { class: 'ha-signal' }, bot);
  for (const x of [-12, 12]) el('ellipse', { cx: x, cy: 32, rx: 9, ry: 5, class: 'ha-primary' }, bot);
  el('circle', { r: 32, class: 'ha-primary' }, bot);
  el('circle', { r: 23, class: 'ha-sheet' }, bot);
  for (const a of [0, 90, 180, 270]) el('rect', { x: -1.25, y: -21, width: 2.5, height: 5, class: 'ha-ink', transform: `rotate(${a})` }, bot);
  const needle = el('g', {}, bot);
  el('path', { d: 'M0 -16 L4.5 0 H-4.5 Z', class: 'ha-signal' }, needle);
  el('path', { d: 'M0 16 L4.5 0 H-4.5 Z', class: 'ha-muted' }, needle);
  el('circle', { r: 2.5, class: 'ha-ink' }, needle);
  el('text', { y: 60, 'text-anchor': 'middle', class: 'ha-small ha-muted' }, bot, 'Your agent');

  const cards = KINDS.map(([kind, color]) => {
    const card = el('g', {}, c);
    const bg = el('rect', { width: 96, height: 42, rx: 8 }, card);
    const stripe = el('rect', { width: 5, height: 42, rx: 2.5 }, card);
    el('text', { x: 13, y: 17, class: 'ha-kind ha-ink' }, card, kind);
    const b1 = el('rect', { x: 13, y: 24, height: 5, rx: 2.5, class: 'ha-line' }, card);
    const b2 = el('rect', { x: 13, y: 32, height: 5, rx: 2.5, class: 'ha-line' }, card);
    const tick = el('text', { x: 86, y: 17, 'text-anchor': 'end', class: 'ha-kind ha-ok' }, card, '✓');
    return { card, bg, stripe, b1, b2, tick, color };
  });

  const thumb = el('g', {}, g);
  const tilt = el('g', { transform: 'rotate(-24)' }, thumb);
  el('path', { d: 'M-16 10 C-16 -8 16 -8 16 10 L18 96 H-18 Z', class: 'ha-thumb' }, tilt);
  el('path', { d: 'M-9 5 C-9 -2 9 -2 9 5 V17 H-9 Z', class: 'ha-nail' }, tilt);
  const token = el('g', {}, g);
  el('circle', { r: 11, class: 'ha-ok' }, token);
  el('path', { d: 'M-5 0 L-1.5 3.5 L5.5 -4', class: 'ha-check' }, token);

  const ripples = CLICKS.map(() => el('circle', { class: 'ha-ripple' }, g));
  const cursor = el('path', { d: 'M0 0 V18 L4.6 13.8 L7.7 20.8 L10.7 19.5 L7.7 12.7 H14 Z', class: 'ha-cursor' }, g);

  return (t) => {
    op(browser, show(t, 0, 7.6, 0.3));
    op(p0, show(t, -1, 2.5));
    press(signBtn, 180, 212, 1 - 0.06 * bump(t, 1.42));
    op(p1a, show(t, 2.4, 3.3));
    press(newBtn, 180, 155, 1 - 0.06 * bump(t, 3.02));
    op(p1b, show(t, 3.2, 9));
    rows.forEach((r, i) => r.setAttribute('class', i === 0 && t >= 3.9 ? 'ha-sea ha-sel' : 'ha-paper ha-edge'));
    const installed = t >= 4.55;
    installBg.setAttribute('class', installed ? 'ha-ok' : 'ha-primary');
    installText.textContent = installed ? 'Installed ✓' : 'Install on GitHub';
    press(install, 180, 258, 1 - 0.04 * bump(t, 4.52));

    const [cx, cy] = cursorAt(t);
    at(cursor, cx, cy);
    op(cursor, show(t, 0.4, 5.4, 0.3));
    CLICKS.forEach(([ct, x, y], i) => {
      const p = lin(t, ct, ct + 0.45);
      ripples[i].setAttribute('cx', x);
      ripples[i].setAttribute('cy', y);
      ripples[i].setAttribute('r', lerp(5, 24, p).toFixed(1));
      op(ripples[i], p > 0 && p < 1 ? 0.7 * (1 - p) : 0);
    });

    const tin = seg(t, 5.0, 5.4);
    op(term, tin * (1 - lin(t, 7.3, 7.6)));
    at(term, 0, 24 * (1 - tin));
    const n = Math.round(lin(t, 5.4, 6.8) * (L1.length + L2.length));
    t1.textContent = L1.slice(0, n);
    t2.textContent = L2.slice(0, Math.max(0, n - L1.length));
    op(t3, t >= 7.0 ? 1 : 0);
    const second = n > L1.length;
    caret.setAttribute('x', (32 + 6.9 * (second ? n - L1.length : n)).toFixed(1));
    caret.setAttribute('y', second ? 269 : 247);
    op(caret, t >= 7.0 ? 0 : t < 6.8 || Math.floor(t * 3) % 2 ? 1 : 0.2);

    op(c, show(t, 7.4, 15.9, 0.4));
    at(bot, 70, 178 + 2.5 * Math.sin(t * 2.4), lerp(0.7, 1, seg(t, 7.4, 7.9)));
    const w = Math.sin(t * 6);
    pennant.setAttribute('d', `M0 -52 L${(20 + 2 * w).toFixed(1)} ${(-47 + 1.5 * w).toFixed(1)} L0 -41 Z`);
    needle.setAttribute('transform', `rotate(${(1080 * seg(t, 7.8, 9.8) + lerp(-30, 90, seg(t, 9.6, 10.3)) + 4 * Math.sin(t * 2)).toFixed(1)})`);

    cards.forEach(({ card, bg, stripe, b1, b2, tick, color }, i) => {
      const s0 = 7.9 + 0.55 * i;
      const pop = seg(t, s0, s0 + 0.4);
      const fly = seg(t, 10.3 + 0.18 * i, 11.1 + 0.18 * i);
      const hy = 86 + 52 * i, sy = 104 + 42 * i;
      const x = fly > 0 ? lerp(126, 248, fly) : lerp(96, 126, pop);
      const y = fly > 0 ? lerp(hy, sy, fly) - 46 * Math.sin(Math.PI * fly) : lerp(160, hy, pop);
      at(card, x, y, fly > 0 ? lerp(1, 0.92, fly) : lerp(0.3, 1, pop));
      op(card, Math.min(1, pop * 2));
      b1.setAttribute('width', (62 * seg(t, s0 + 0.3, s0 + 0.8)).toFixed(1));
      b2.setAttribute('width', (40 * seg(t, s0 + 0.5, s0 + 1)).toFixed(1));
      const done = i === 0 && t >= 12.95;
      bg.setAttribute('class', i === 0 && t >= 12.0 && !done ? 'ha-sheet ha-sel' : 'ha-sheet ha-edge');
      stripe.setAttribute('class', done ? 'ha-ok' : color);
      op(tick, done ? 1 : 0);
    });

    op(badge, seg(t, 11.5, 11.8));
    count.textContent = t >= 12.95 ? '2' : '3';
    op(approve, seg(t, 11.9, 12.2));
    press(approve, 290, 250, 1 - 0.06 * bump(t, 12.92));

    const tIn = seg(t, 12.2, 12.8), tOut = seg(t, 13.05, 13.6);
    at(thumb, lerp(330, 290, tIn) + 50 * tOut, lerp(470, 252, tIn) + 220 * tOut + 3 * bump(t, 12.9, 0.12));
    op(thumb, tIn > 0 && tOut < 1 ? 1 : 0);

    const f = seg(t, 13.15, 14.0);
    at(token, lerp(292, 300, f), lerp(123, 372, f) - 60 * Math.sin(Math.PI * f), lerp(1, 0.85, f));
    op(token, t >= 13.15 ? show(t, 13.15, 15.9, 0.2) : 0);
    ext.setAttribute('x2', (240 + 60 * seg(t, 13.6, 14.0)).toFixed(1));
    op(commitMsg, seg(t, 14.0, 14.4));
  };
}

export const CSS = `
.stage .ha{display:block;width:100%;height:100%;font-family:var(--sans)}
.ha .ha-h{font-size:15px;font-weight:700}.ha .ha-btn{font-size:13.5px;font-weight:700}.ha .ha-txt{font-size:13px}
.ha .ha-small{font-size:11.5px}.ha .ha-kind{font-size:11px;font-weight:700}.ha .ha-cap{font-size:17px;font-weight:700}.ha .ha-cap2{font-size:24px;font-weight:700}
.ha .ha-mono{font-family:var(--mono);font-size:11.5px;white-space:pre}.ha .ha-mono-s{font-family:var(--mono);font-size:10.5px}
.ha-sheet{fill:var(--sheet)}.ha-paper{fill:var(--paper)}.ha-sea{fill:var(--sea)}.ha-primary{fill:var(--primary)}.ha-on-primary{fill:var(--on-primary)}
.ha-ink{fill:var(--ink)}.ha-muted{fill:var(--muted)}.ha-line{fill:var(--line)}.ha-signal{fill:var(--signal)}.ha-ok{fill:var(--approved)}
.ha-sky{fill:var(--link)}.ha-amber{fill:var(--review)}.ha-white{fill:#fff}.ha-cream{fill:#fbe9cf}
.ha-edge{stroke:var(--line);stroke-width:1.5}.ha-edge-ink{stroke:#1b2f48;stroke-width:1.5;stroke-linejoin:round}.ha-sel{stroke:var(--primary);stroke-width:2}
.ha-ripple{fill:none;stroke:var(--primary);stroke-width:2}.ha-cursor{fill:var(--ink);stroke:var(--sheet);stroke-width:1.5;stroke-linejoin:round}
.ha-term{fill:#13233a}.ha-term-ink{fill:#f6efe3}.ha-term-ok{fill:#63c494}.ha-frame{fill:#1b2f48}
.ha-branch{stroke:var(--muted);stroke-width:3;stroke-linecap:round}.ha-dot{stroke:var(--muted);stroke-width:2.5}
.ha-mast{stroke:var(--primary);stroke-width:3;stroke-linecap:round}.ha-thumb{fill:#e6c9a8;stroke:#1b2f48;stroke-width:1.5}.ha-nail{fill:#f6e6d3}
.ha-check{fill:none;stroke:#fff;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}.ha-bar{fill:var(--line)}.ha-bar-on{fill:var(--primary)}
@media (prefers-color-scheme:dark){.ha-term{fill:#0a121d;stroke:var(--line)}.ha-frame{fill:#060d18;stroke:var(--line);stroke-width:1.5}.ha-white{fill:#0e1826}}
.ha-pause{position:absolute;top:4px;right:4px;width:40px;height:40px;border-radius:50%;border:1.5px solid var(--line);background:var(--sheet);color:var(--ink);display:grid;place-items:center;cursor:pointer;padding:0}
.ha-pause:focus-visible{outline:3px solid var(--link);outline-offset:2px}`;

const ICON = { pause: 'M5 3h3v12H5zM10 3h3v12h-3z', play: 'M5 3l10 6-10 6z' };

/** Replaces the screenshot in `stage` with the animation, or with the storyboard when motion is reduced. */
export function mount(stage) {
  const el = make(document);
  document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const svg = el('svg', { viewBox: reduce ? '0 0 720 1500' : '0 0 360 468', class: 'ha', role: 'img', 'aria-label': DESCRIPTION });

  if (reduce) {
    BEATS.forEach((b, i) => {
      const cell = el('g', { transform: `translate(${(i % 2) * 360} ${Math.floor(i / 2) * 500})` }, svg);
      scene(document, cell)(b.still);
      el('text', { x: 180, y: 458, 'text-anchor': 'middle', class: 'ha-cap2 ha-ink' }, cell, `${i + 1}. ${b.caption}`);
    });
    stage.replaceChildren(svg);
    return;
  }

  const update = scene(document, svg);
  const caption = el('text', { x: 180, y: 440, 'text-anchor': 'middle', class: 'ha-cap ha-ink' }, svg);
  const bars = BEATS.map((_, i) => {
    el('rect', { x: 12 + i * 57, y: 454, width: 51, height: 4, rx: 2, class: 'ha-bar' }, svg);
    return el('rect', { x: 12 + i * 57, y: 454, width: 0, height: 4, rx: 2, class: 'ha-bar-on' }, svg);
  });
  const draw = (t) => {
    update(t);
    const k = BEATS.findLastIndex((b) => b.at <= t);
    caption.textContent = BEATS[k].caption;
    op(caption, show(t, 0, 15.9, 0.3));
    bars.forEach((bar, i) => {
      const end = BEATS[i + 1]?.at ?? LOOP - 0.3;
      bar.setAttribute('width', (51 * (i < k ? 1 : i > k ? 0 : lin(t, BEATS[i].at, end))).toFixed(1));
    });
  };

  const button = document.createElement('button');
  button.className = 'ha-pause';
  button.innerHTML = '<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" fill="currentColor"><path/></svg>';
  let playing = true, visible = true, t = 0, last = 0, frame = 0;
  const label = () => {
    button.setAttribute('aria-label', playing ? 'Pause animation' : 'Play animation');
    button.querySelector('path').setAttribute('d', playing ? ICON.pause : ICON.play);
  };
  const tick = (now) => {
    t = (t + Math.min(0.1, (now - last) / 1000)) % LOOP;
    last = now;
    draw(t);
    frame = requestAnimationFrame(tick);
  };
  const run = () => {
    cancelAnimationFrame(frame);
    if (playing && visible && !document.hidden) frame = requestAnimationFrame((now) => { last = now; tick(now); });
  };
  button.addEventListener('click', () => { playing = !playing; label(); run(); });
  document.addEventListener('visibilitychange', run);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; run(); }).observe(stage);
  label();
  draw(0);
  stage.replaceChildren(svg, button);
  run();
}
