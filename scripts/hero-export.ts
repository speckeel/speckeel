// Renders the landing hero animation (packages/site/public/docs/assets/hero.js) to video for brand/: light and dark MP4s
// and a light GIF. Needs ffmpeg with librsvg. Usage: node scripts/hero-export.ts [--fps 24] [--out brand] [--stills DIR]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-ignore: plain JS served to browsers
import { BEATS, CSS, LOOP, scene } from '../packages/site/public/docs/assets/hero.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const fps = Number(arg('fps', '24')), out = arg('out', 'brand'), stills = arg('stills', '');

// Just enough DOM for hero.js: elements with attributes, children and text, serialised to SVG.
type N = { tag: string; attrs: Map<string, string>; children: N[]; textContent: string | null };
const doc = {
  createElementNS: (_: string, tag: string): N & Record<string, unknown> => {
    const n: any = { tag, attrs: new Map(), children: [], textContent: null };
    n.setAttribute = (k: string, v: string) => n.attrs.set(k, String(v));
    n.appendChild = (c: N) => (n.children.push(c), c);
    return n;
  },
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const xml = (n: N): string => `<${n.tag}${[...n.attrs].map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}>${n.textContent != null ? esc(n.textContent) : n.children.map(xml).join('')}</${n.tag}>`;

// The site's palette: light from :root, dark overrides from the prefers-color-scheme block.
const siteCss = readFileSync('packages/site/public/docs/assets/site.css', 'utf8');
const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]));
const light = vars(siteCss.slice(0, siteCss.indexOf('@media (prefers-color-scheme: dark)')));
const dark = { ...light, ...vars(siteCss.slice(siteCss.indexOf('@media (prefers-color-scheme: dark)')).split('}')[0] + '}') };
const themed = (v: Record<string, string>, isDark: boolean) => {
  let css = CSS.replace(/\.ha-pause[^}]*}/g, '');
  const darkRules = css.match(/@media \(prefers-color-scheme:dark\)\{(.*?\})\}/)?.[1] ?? '';
  css = css.replace(/@media \(prefers-color-scheme:dark\)\{.*?\}\}/, '') + (isDark ? darkRules : '');
  return css.replace(/var\(--([\w-]+)\)/g, (_: string, k: string) => (k === 'sans' ? 'Atkinson Hyperlegible Next, Inter, sans-serif' : k === 'mono' ? 'Atkinson Hyperlegible Mono, DejaVu Sans Mono, monospace' : v[k]));
};

function frames(isDark: boolean, dir: string) {
  const v = isDark ? dark : light;
  const root = doc.createElementNS('', 'svg') as any;
  for (const [k, val] of Object.entries({ xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 360 468', width: '720', height: '936', class: 'ha' })) root.setAttribute(k, val);
  const style = doc.createElementNS('', 'style') as any;
  style.textContent = themed(v, isDark);
  root.appendChild(style);
  const bg = doc.createElementNS('', 'rect') as any;
  for (const [k, val] of Object.entries({ width: '360', height: '468', fill: v.paper })) bg.setAttribute(k, val);
  root.appendChild(bg);
  const update = scene(doc, root);
  const caption = doc.createElementNS('', 'text') as any;
  for (const [k, val] of Object.entries({ x: '180', y: '444', 'text-anchor': 'middle', class: 'ha-cap ha-ink' })) caption.setAttribute(k, val);
  root.appendChild(caption);
  const render = (t: number, file: string) => {
    update(t);
    caption.textContent = BEATS[BEATS.findLastIndex((b: { at: number }) => b.at <= t)].caption;
    writeFileSync(file, xml(root));
  };
  return render;
}

const ff = (...a: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a], { stdio: 'inherit' });
if (stills) {
  mkdirSync(stills, { recursive: true });
  for (const isDark of [false, true]) {
    const render = frames(isDark, stills);
    BEATS.forEach((b: { still: number }, i: number) => {
      const svg = join(stills, `beat${i + 1}-${isDark ? 'dark' : 'light'}.svg`);
      render(b.still, svg);
      ff('-i', svg, svg.replace(/\.svg$/, '.png'));
    });
  }
} else {
  mkdirSync(out, { recursive: true });
  for (const isDark of [false, true]) {
    const dir = mkdtempSync(join(tmpdir(), 'sk-hero-'));
    const render = frames(isDark, dir);
    for (let i = 0; i < LOOP * fps; i++) render(i / fps, join(dir, `f${String(i).padStart(4, '0')}.svg`));
    const name = join(out, `hero-${isDark ? 'dark' : 'light'}`);
    ff('-framerate', String(fps), '-i', join(dir, 'f%04d.svg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', `${name}.mp4`);
    if (!isDark) ff('-i', `${name}.mp4`, '-vf', 'fps=10,scale=400:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=48[p];[b][p]paletteuse=dither=none', `${name}.gif`);
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Wrote ${out}/hero-light.mp4, hero-dark.mp4, hero-light.gif`);
}
