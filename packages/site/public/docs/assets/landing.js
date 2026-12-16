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
