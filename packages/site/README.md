# @speckeel/site

Landing page and docs. Plain HTML fragments in `src/`, wrapped in one layout by `build.ts` (no dependencies), output to `dist/`.

```sh
node packages/site/build.ts            # or: pnpm --filter @speckeel/site build
python -m http.server 4600 -d packages/site/dist   # preview at http://localhost:4600
```

- `src/index.html` is the landing page; `src/docs/<slug>.html` are docs pages. Each starts with `<!-- title: … -->` and `<!-- description: … -->`.
- The docs menu (audience layers) is `NAV` in `build.ts`; add a page there and as a file.
- The build fails on any broken internal link or asset (except `/auth/*` and `/app*`, which the server owns).
- Everything is served from `/` (landing) and `/docs/…` (docs pages and `/docs/assets/…`), so the app keeps `/assets/*` and its API paths.

## Serving it from the app server (to do after phase 4 lands)

Plan: landing at `/` for signed-out visitors, the app at `/app`, docs at `/docs/`. Signed-in visitors to `/` go straight to the app.
Old links like `/#/r/INV-012` still work: the landing page sends any `#/…` hash on to `/app#/…`, and a 302 from `/` keeps the fragment.

1. Root `package.json`: build both, so the Docker image and CI have `packages/site/dist`:

   ```json
   "build": "pnpm --filter @speckeel/ui --filter @speckeel/site build"
   ```

2. `packages/server/src/index.ts`, replacing the `app.get('/', …)` line:

   ```ts
   const SITE_DIST = fileURLToPath(new URL('../../site/dist', import.meta.url));
   // in createApp, next to file():
   const siteFile = (rel: string) => {
     const path = normalize(join(SITE_DIST, rel.endsWith('/') ? rel + 'index.html' : rel));
     if (!path.startsWith(normalize(SITE_DIST)) || !existsSync(path)) return null;
     return new Response(readFileSync(path), { headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } });
   };
   app.get('/', (c) => (session(c) ? c.redirect('/app') : siteFile('/index.html') ?? c.redirect('/app')));
   app.get('/app', (c) => file('index.html') ?? c.text('UI not built: run `pnpm build`', 404));
   app.get('/docs', (c) => c.redirect('/docs/'));
   app.get('/docs/*', (c) => siteFile(c.req.path) ?? c.notFound());
   ```

   Add `'.jpg': 'image/jpeg'` to `TYPES`. `session` is declared below the static routes today; move these three routes after it (they stay ahead of the auth middleware).

3. Sign-in return: unchanged. `next` stays a `/#/…` route; after the callback, `/` sees the session and redirects to `/app`, and the browser keeps `#/…`.

4. UI (optional): set `start_url` in `packages/ui/public/assets/manifest.webmanifest` to `/app`, and point any in-app link to `/` at `/app`.

Without these steps nothing changes: the server keeps serving the app at `/` and ignores `packages/site`.
