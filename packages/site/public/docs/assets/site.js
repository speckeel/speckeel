// Signed in? Sign-in buttons become "Open app" (the landing page stays visible to everyone).
fetch('/auth/session').then((r) => r.ok ? r.json() : null).then((s) => {
  if (!s || !s.login) return;
  for (const a of document.querySelectorAll('a[href^="/auth/github"]')) { a.href = '/app'; a.textContent = 'Open app'; }
}).catch(() => {});

// The app reads this after GitHub sends the person back, and records that sign-in worked.
addEventListener('click', (e) => {
  const a = e.target instanceof Element && e.target.closest('a[href^="/auth/github"]');
  if (!a) return;
  try { localStorage.setItem('speckeel.analytics.pending-sign-in', JSON.stringify({ method: 'github', at: Date.now() })); } catch (err) { /* storage off */ }
  try { if (window.umami) window.umami.track('sign-in', { method: 'github' }); } catch (err) { /* analytics must not block sign-in */ }
});

// Umami has no crash reporter. A short message is the event it can store.
addEventListener('error', (e) => {
  if (!e.message || e.message === 'Script error.' || !window.umami) return;
  try { window.umami.track('js-error', { message: String(e.message).slice(0, 120) }); } catch (err) { /* ignore */ }
});
