// Static site: landing at /, docs at /docs/<slug>/. Pages are HTML fragments wrapped in one layout here; no dependencies.
// Every site file lives at / (index.html) or under /docs/, so the app server can mount it with two routes.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src');
const out = join(root, 'dist');

// Docs navigation, layered by audience: plain language first, depth further down.
const NAV: { group: string; who: string; pages: [slug: string, title: string][] }[] = [
  { group: 'Start here', who: 'Anyone, no code needed', pages: [['', 'Pick your path'], ['quick-start', 'Quick start in 3 steps'], ['connect-ai', 'Connect your AI tool in one click'], ['link-repo', 'Link your project to GitHub'], ['invite', 'Invite someone to review'], ['read-export', 'Read and export your spec'], ['phone', 'Use SpecKeel from your phone'], ['records', 'What SpecKeel keeps'], ['kinds', 'The kinds of record'], ['change-cycle', 'How an approved card changes']] },
  { group: 'Day to day', who: 'Owners and reviewers', pages: [['day-to-day', 'Approve and decide from your phone'], ['review-deck', 'Review with the deck'], ['map', 'See how things connect'], ['learning', 'How agents learn your style'], ['team', 'Roles and your team']] },
  { group: 'For developers', who: 'You run commands and wire up agents', pages: [['agents', 'Connect Claude Code and other agents'], ['existing-repo', 'Add SpecKeel to an existing repo'], ['cli', 'CLI reference'], ['github-app', 'The GitHub App']] },
  { group: 'For experts', who: 'You need to know exactly what you adopt', pages: [['architecture', 'Architecture and data model'], ['guards', 'Guards, roles and rules'], ['export', 'Git export format'], ['security', 'Security model'], ['self-hosting', 'Self-hosting'], ['standards', 'SpecKeel and the standards']] },
];
const FLAT = NAV.flatMap((g) => g.pages.map(([slug, title]) => ({ slug, title, group: g.group })));
const href = (slug: string) => (slug ? `/docs/${slug}/` : '/docs/');

// Cache-buster: the stylesheet URL changes whenever its content does.
const cssVersion = createHash('sha256').update(readFileSync(join(root, 'public/docs/assets/site.css'))).digest('hex').slice(0, 10);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
// Pages start with <!-- title: ... --> and <!-- description: ... --> lines.
const meta = (html: string, key: string) => html.match(new RegExp(`<!--\\s*${key}:\\s*(.*?)\\s*-->`))?.[1] ?? '';

const header = `<header class="bar">
  <a class="brand" href="/"><img src="/docs/assets/mark-128.webp" alt="" width="36" height="36">SpecKeel</a>
  <nav class="bar-links" aria-label="Site">
    <a href="/docs/">Docs</a>
    <a class="bar-cta" href="/auth/github?next=%2Fapp%23%2Fnew">Sign in<span class="wide"> with GitHub</span></a>
  </nav>
</header>`;

const footer = `<footer class="foot">
  <p><img src="/docs/assets/mark-128.webp" alt="" width="28" height="28"> SpecKeel keeps the specs your agents build from.</p>
  <p><a href="/docs/">Docs</a> <a href="/docs/quick-start/">Quick start</a> <a href="/docs/self-hosting/">Self-hosting</a> <a href="https://github.com/speckeel/speckeel">Source on GitHub</a> <a href="https://www.npmjs.com/package/speckeel">CLI on npm</a></p>
</footer>`;

const page = (title: string, description: string, body: string, bodyClass: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#233d5d">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0a121d">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<link rel="icon" href="/docs/assets/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/docs/assets/apple-touch-icon.png">
<link rel="preload" href="/docs/assets/fonts/atkinson-hyperlegible-next-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/docs/assets/site.css?v=${cssVersion}">
</head>
<body class="${bodyClass}">
<a class="skip" href="#main">Skip to content</a>
${header}
${body}
${footer}
<script>
  // Signed in? Sign-in buttons become "Open app" (the landing page stays visible to everyone).
  fetch('/auth/session').then((r) => r.ok ? r.json() : null).then((s) => {
    if (!s || !s.login) return;
    for (const a of document.querySelectorAll('a[href^="/auth/github"]')) { a.href = '/app'; a.textContent = 'Open app'; }
  }).catch(() => {});
  // The app reads this after GitHub sends the person back, and records that sign-in worked.
  addEventListener('click', (e) => {
    const a = e.target instanceof Element && e.target.closest('a[href^="/auth/github"]');
    if (!a) return;
    try { localStorage.setItem('speckeel.analytics.pending-sign-in', JSON.stringify({ method: 'github', at: Date.now() })); } catch (e) { /* storage off */ }
    try { if (window.umami) window.umami.track('sign-in', { method: 'github' }); } catch (e) { /* analytics must not block sign-in */ }
  });
  // Umami has no crash reporter. A short message is the event it can store.
  addEventListener('error', (e) => {
    if (!e.message || e.message === 'Script error.' || !window.umami) return;
    try { window.umami.track('js-error', { message: String(e.message).slice(0, 120) }); } catch (err) { /* ignore */ }
  });
</script>
</body>
</html>
`;

function docsNav(current: string) {
  const groups = NAV.map((g) => `<div class="nav-group">
    <p class="nav-title">${g.group}<span>${g.who}</span></p>
    <ul>${g.pages.map(([slug, t]) => `<li><a href="${href(slug)}"${slug === current ? ' aria-current="page"' : ''}>${t}</a></li>`).join('')}</ul>
  </div>`).join('\n');
  const here = FLAT.find((p) => p.slug === current)!;
  // One <details>: a sidebar on wide screens (summary hidden by CSS), a tap-to-open menu on phones. Open without JS.
  return `<details class="docs-nav" id="docs-nav" open><summary><span>Docs</span> ${here.title}</summary><nav aria-label="Docs">${groups}</nav></details>
<script>if (!matchMedia('(min-width: 960px)').matches) document.getElementById('docs-nav').open = false;</script>`;
}

function prevNext(current: string) {
  const i = FLAT.findIndex((p) => p.slug === current);
  const link = (p: (typeof FLAT)[number] | undefined, rel: string) =>
    p ? `<a class="pn-${rel}" href="${href(p.slug)}"><span>${rel === 'prev' ? 'Previous' : 'Next'}</span>${p.title}</a>` : '<span></span>';
  return `<nav class="prevnext" aria-label="Previous and next">${link(FLAT[i - 1], 'prev')}${link(FLAT[i + 1], 'next')}</nav>`;
}

rmSync(out, { recursive: true, force: true });
cpSync(join(root, 'public'), out, { recursive: true });
const write = (rel: string, html: string) => {
  mkdirSync(dirname(join(out, rel)), { recursive: true });
  writeFileSync(join(out, rel), html);
};

const landing = readFileSync(join(src, 'index.html'), 'utf8');
write('index.html', page(meta(landing, 'title'), meta(landing, 'description'), landing, 'landing'));

for (const { slug, group } of FLAT) {
  const file = join(src, 'docs', `${slug || 'index'}.html`);
  if (!existsSync(file)) throw new Error(`Missing docs page ${relative(root, file)}`);
  const html = readFileSync(file, 'utf8');
  const title = meta(html, 'title');
  const body = `<div class="docs">
${docsNav(slug)}
<main id="main" class="prose">
<p class="crumb">${group}</p>
${html}
${prevNext(slug)}
</main>
</div>`;
  write(join('docs', slug, 'index.html'), page(slug ? `${title} · SpecKeel docs` : title, meta(html, 'description'), body, 'docs-page'));
}

// Check: every internal link and asset resolves to a built file (server routes /auth/* and the app at /app are not ours).
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
const broken: string[] = [];
for (const f of files(out).filter((f) => f.endsWith('.html'))) {
  for (const [, url] of readFileSync(f, 'utf8').matchAll(/(?:href|src|srcset)="(\/[^"#?]*)/g)) {
    if (/^\/(auth|app)\b/.test(url)) continue;
    const target = join(out, url.endsWith('/') ? url + 'index.html' : url);
    if (!existsSync(target)) broken.push(`${relative(out, f)} -> ${url}`);
  }
}
if (broken.length) throw new Error(`Broken internal links:\n${broken.join('\n')}`);
console.log(`Built ${files(out).length} files into ${relative(process.cwd(), out) || '.'}`);
