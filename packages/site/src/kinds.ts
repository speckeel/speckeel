// The kinds of record, read from the docs page (src/docs/kinds.html), which is the one place their pictures are drawn.
// The landing page and the README's animated pictures (brand/kinds/*.svg) are both made from what this returns.

export type Kind = {
  id: string;
  hue: number;
  art: string; // the looping <svg class="kart"> picture
  icon: string; // the small kind icon, an <svg>
  name: string; // plain name, like "Word"
  code: string; // short technical name, like "TERM"
  says: string; // what it is, one sentence
  example: string;
};
export type KindGroup = { title: string; lede: string; kinds: Kind[] };

const GROUP = /<h2>(.*?)<\/h2>\s*<p>(.*?)<\/p>\s*<ul class="kinds">([\s\S]*?)<\/ul>/g;
const KIND =
  /<li class="kind" id="(\w+)" style="--h:(\d+)">\s*(<svg class="kart"[\s\S]*?<\/svg>)\s*<div>\s*<h3><span class="kicon" aria-hidden="true">(<svg[\s\S]*?<\/svg>)<\/span>(.*?) <code>(\w+)<\/code><\/h3>\s*<p>(.*?)<\/p>\s*<p class="eg">For example: (.*?)<\/p>/g;

export function parseKinds(html: string): KindGroup[] {
  const groups = [...html.matchAll(GROUP)].map(([, title, lede, list]) => ({
    title,
    lede,
    kinds: [...list.matchAll(KIND)].map(([, id, hue, art, icon, name, code, says, example]) => ({ id, hue: Number(hue), art, icon, name, code, says, example })),
  }));
  const count = groups.reduce((n, g) => n + g.kinds.length, 0);
  const items = html.match(/<li class="kind"/g)?.length ?? 0;
  if (!groups.length || count !== items) throw new Error(`kinds.html: read ${count} of ${items} kinds; its markup no longer matches parseKinds`);
  return groups;
}

// Landing page section: every kind as a tile with its moving picture, linking to its entry in the docs.
export function kindsSection(groups: KindGroup[]): string {
  const total = groups.reduce((n, g) => n + g.kinds.length, 0);
  // The sentence follows the picture in the tile, so the picture itself is hidden from screen readers.
  const tile = (k: Kind) => `<li class="ktile" style="--h:${k.hue}"><a href="/docs/kinds/#${k.id}">
  ${k.art.replace(/ role="img" aria-label="[^"]*"/, ' aria-hidden="true" focusable="false"')}
  <span class="kname"><span class="kicon" aria-hidden="true">${k.icon}</span>${k.name} <code>${k.code}</code></span>
  <span class="ksays">${k.says}</span>
</a></li>`;
  return `<section class="kinds-home" id="kinds">
    <div class="wrap">
      <h2>${total} kinds of record</h2>
      <p class="lede">Everything you approve is one of these. Each has its own picture, the same one the app plays when you tap <b>?</b> next to a kind.</p>
${groups
  .map(
    (g) => `      <h3 class="kgroup">${g.title}</h3>
      <ul class="ktiles" data-n="${g.kinds.length}">
${g.kinds.map(tile).join('\n')}
      </ul>`,
  )
  .join('\n')}
      <p><a href="/docs/kinds/">Every kind, with an example</a></p>
    </div>
  </section>`;
}

// One kind as a standalone animated SVG card, for places that can't run the site's CSS, like the README on GitHub.
// Same picture and timing as the site; colours are written out because an SVG shown as an image can't see the page's.
const PALETTE = {
  light: { sheet: '#fffaf2', line: '#e2d5bf', ink: '#1b2f48', muted: '#5a6677', signal: '#af3936', approved: '#2c7350', kLine: [45, 48], kFill: [60, 92], kInk: [50, 34] },
  dark: { sheet: '#16243a', line: '#2b3d55', ink: '#efe4d0', muted: '#a3b0c0', signal: '#e5726b', approved: '#63c494', kLine: [50, 62], kFill: [32, 24], kInk: [60, 76] },
};
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function kindCard(k: Kind): string {
  const hsl = ([s, l]: number[]) => `hsl(${k.hue} ${s}% ${l}%)`;
  const colours = (p: (typeof PALETTE)['light']) => `.card { fill: ${p.sheet}; stroke: ${p.line}; }
.art rect, .art .shield, .art .part-box { fill: ${p.sheet}; stroke: ${hsl(p.kLine)}; }
.art .on rect, .art rect.on, .badge { fill: ${hsl(p.kFill)}; }
.art text, .name { fill: ${p.ink}; }
.code { fill: ${p.muted}; }
.art .arrow, .art .track, .art .post { stroke: ${p.muted}; }
.art .strike, .art .stop-x, .art .hole { stroke: ${p.signal}; }
.art .tick { stroke: ${p.approved}; }
.art .plank { fill: ${p.approved}; }
.art .needle { stroke: ${hsl(p.kLine)}; }
.art .stop, .art .hit, .art .gate { fill: ${hsl(p.kLine)}; }
.art .mover { fill: ${p.signal}; }
.icon { stroke: ${hsl(p.kInk)}; }`;
  const inner = k.art.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const icon = k.icon.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const label = `${k.name} (${k.code}): ${k.says}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 196" width="260" height="196" role="img" aria-label="${attr(label)}">
<title>${attr(label)}</title>
<style>
* { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.card { stroke-width: 1.5; }
.art rect, .art .shield, .art .part-box { stroke-width: 2.5; }
.art text { font-size: 13px; font-weight: 700; text-anchor: middle; }
.art .strike, .art .stop-x { stroke-width: 3; stroke-linecap: round; fill: none; }
.art .tick { fill: none; stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; }
.art .arrow, .art .track, .art .post, .art .needle { fill: none; stroke-width: 3; stroke-linecap: round; }
.art .needle { stroke-width: 4; transform-box: view-box; transform-origin: 120px 110px; }
.art .hole { stroke-width: 3; stroke-dasharray: 4 6; }
.art .plank, .art .gate { stroke: none; }
.art .mini-card { stroke-width: 1.5; }
.art .mover { display: none; }
.icon { fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.name { font-size: 17px; font-weight: 700; }
.code { font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
${colours(PALETTE.light)}
@media (prefers-color-scheme: dark) {
${colours(PALETTE.dark)}
}
@media (prefers-reduced-motion: no-preference) {
.art .beat { animation: beat 7s calc(var(--i) * 1.1s) infinite both; }
@keyframes beat { 0% { opacity: 0; transform: translateY(8px); } 9%, 78% { opacity: 1; transform: none; } 90%, 100% { opacity: 0; } }
.art .mover { display: block; animation: move 3.5s 1s ease-in-out infinite alternate; }
@keyframes move { from { offset-distance: 0%; } to { offset-distance: 100%; } }
.art .needle { animation: needle 3.5s ease-in-out infinite alternate; }
@keyframes needle { from { rotate: -100deg; } to { rotate: 0deg; } }
}
</style>
<rect class="card" x="0.75" y="0.75" width="258.5" height="194.5" rx="14"/>
<svg class="art" x="10" y="8" width="240" height="140" viewBox="0 0 240 140">${inner}</svg>
<rect class="badge" x="16" y="156" width="28" height="28" rx="8"/>
<svg class="icon" x="19" y="159" width="22" height="22" viewBox="0 0 24 24">${icon}</svg>
<text x="54" y="176"><tspan class="name">${k.name}</tspan><tspan class="code" dx="8">${k.code}</tspan></text>
</svg>
`;
}
