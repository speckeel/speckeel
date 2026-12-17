// Old app links (/#/record/...) still open the app.
if (location.hash.startsWith('#/')) location.replace('/app' + location.hash);

// The animated hero loads after the page, so it costs nothing up front; without JS the screenshot stays.
addEventListener('load', () => {
  const stage = document.getElementById('hero-stage');
  if (!stage) return;
  const go = () => import('/docs/assets/hero.js').then((m) => m.mount(stage));
  'requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 2000 }) : setTimeout(go, 200);
});

// The kinds' pictures only move while they are on screen.
const tiles = document.querySelectorAll('.ktile');
if (tiles.length && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle('off', !e.isIntersecting)), { rootMargin: '100px' });
  tiles.forEach((t) => io.observe(t));
}

// The demo video: one Umami event the first time it starts playing on this page view.
// A README links here with ?from=readme-<repo>#demo; that visit starts the (silent) video by itself and says where it came from.
const demo = document.getElementById('demo-video');
if (demo) {
  const from = (new URLSearchParams(location.search).get('from') || 'page').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'page';
  let counted = false;
  demo.addEventListener('play', () => {
    if (counted) return;
    counted = true;
    try { if (window.umami) window.umami.track('demo-video-play', { from }); } catch (err) { /* analytics must not stop the video */ }
  });
  if (location.hash === '#demo' && from !== 'page') {
    demo.preload = 'auto';
    demo.play().catch(() => { /* the browser wants a press first; the controls are there */ });
  }
}
