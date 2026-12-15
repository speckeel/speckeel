// TruGraph analytics is Umami. The tracker script is inserted by the server on speckeel.trugraph.io only.
// Umami has no crash reporter; window errors are sent as a normal event named js-error.
// packages/site/build.ts writes this same key for Sign in with GitHub on the public site.
const PENDING = 'speckeel.analytics.pending-sign-in';
const PENDING_MS = 30 * 60 * 1000;

type Data = Record<string, string>;
type Umami = {
  track: (event: string | ((props: { url?: string }) => { url?: string }), data?: Data) => void;
};

declare global {
  interface Window { umami?: Umami }
}

const client = (): Umami | undefined => (typeof window === 'undefined' ? undefined : window.umami);

/** Never let analytics break the app. */
export function track(event: string, data?: Data) {
  try { client()?.track(event, data); } catch { /* ignore */ }
}

/**
 * Screen name safe to send. The app is one document, so the hash is the page.
 * Invite codes, connection ids and repository names are left out.
 */
export function pageUrl(pathname: string, hash: string): string {
  const bit = (s: string) => encodeURIComponent(s).slice(0, 40);
  const [route, a, b] = (hash || '#/').split('?')[0].replace(/^#\/?/, '').split('/').filter(Boolean);
  const path =
    !route ? '/' :
    route === 'r' ? (b === 'raw' ? '/r/raw' : '/r') :
    route === 'k' || route === 's' ? (a ? `/${route}/${bit(a)}` : `/${route}`) :
    route === 't' ? '/t' :
    route === 'map' ? (a ? '/map/card' : '/map') :
    route === 'project' ? (a ? `/project/${bit(a)}` : '/project') :
    route === 'rule' ? '/rule' :
    route === 'join' || route === 'cli' || route === 'connect' || route === 'link' || route === 'new' ? `/${route}` :
    `/${bit(route)}`;
  return `${pathname}#${path}`;
}

/** One pageview per screen. Umami's own hit only sees /app, because the route lives in the hash. */
export function trackPage() {
  try { client()?.track((props) => ({ ...props, url: pageUrl(location.pathname, location.hash) })); } catch { /* ignore */ }
}

/** Remember a sign-in attempt so the next signed-in page load can record that it worked. */
export function expectSignIn(method: 'github' | 'email' | 'token') {
  try { localStorage.setItem(PENDING, JSON.stringify({ method, at: Date.now() })); } catch { /* private mode */ }
  track('sign-in', { method });
}

/** Call once after the session is known. Records signed-in only for an attempt from the last half hour. */
export function noteSession(signedIn: string | null) {
  let raw: string | null = null;
  try { raw = localStorage.getItem(PENDING); } catch { return; }
  if (!raw) return;
  let saved: { method?: string; at?: number };
  try { saved = JSON.parse(raw); } catch { localStorage.removeItem(PENDING); return; }
  if (!saved.at || Date.now() - saved.at > PENDING_MS) { localStorage.removeItem(PENDING); return; }
  if (!signedIn) return;
  localStorage.removeItem(PENDING);
  const method = saved.method === 'email' || saved.method === 'token' ? saved.method : 'github';
  track('signed-in', { method });
}

/** GitHub sign-in is a normal link, on the site and in the app. */
export function rememberSignInClicks() {
  addEventListener('click', (e) => {
    const t = e.target;
    if (t instanceof Element && t.closest('a[href^="/auth/github"]')) expectSignIn('github');
  });
}

const clip = (s: string) => s.replace(/sk_[A-Za-z0-9_-]+/g, 'sk_').slice(0, 120);

/** Umami has no crash product. A js-error event is the closest it offers. */
export function watchCrashes() {
  const seen = new Set<string>();
  const send = (message: string, where: string) => {
    if (!message || message === 'Script error.' || message.includes('ResizeObserver')) return;
    if (/^(chrome|moz|safari)-extension:/.test(where)) return;
    const key = `${message}\n${where}`;
    if (seen.has(key)) return;
    seen.add(key);
    track('js-error', { message: clip(message), where: clip(where.replace(location.origin, '')) || 'script' });
  };
  addEventListener('error', (e) => send(e.message || '', e.filename || ''));
  addEventListener('unhandledrejection', (e) => {
    const reason = e.reason;
    const message = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Unhandled promise rejection';
    send(message, 'promise');
  });
}
