# @speckeel/site

Landing page and docs. Plain HTML fragments in `src/`, wrapped in one layout by `build.ts` (no dependencies), output to `dist/`.

```sh
node packages/site/build.ts            # or: pnpm --filter @speckeel/site build
python -m http.server 4600 -d packages/site/dist   # preview at http://localhost:4600
```

- `src/index.html` is the landing page; `src/docs/<slug>.html` are docs pages. Each starts with `<!-- title: … -->` and `<!-- description: … -->`.
- The kinds of record are drawn once, in `src/docs/kinds.html`. `src/kinds.ts` reads them for the landing page's kinds section (the `<!-- kinds -->` line in `src/index.html`) and for the README's cards in `brand/kinds/` (`node scripts/kinds-art.ts`).
- The docs menu (audience layers) is `NAV` in `build.ts`; add a page there and as a file.
- The build fails on any broken internal link or asset (except `/auth/*` and `/app*`, which the server owns).
- Everything is served from `/` (landing) and `/docs/…` (docs pages and `/docs/assets/…`), so the app keeps `/assets/*` and its API paths.

## How it's served

`packages/server` serves `dist/index.html` at `/` to signed-out visitors (signed-in ones get a 302 to `/app`, which keeps any `#/` route) and `dist/docs/**` under `/docs/`. The app is at `/app`. The landing page forwards `#/…` links to `/app#/…`, so old deep links keep working. If `dist/` is missing, `/` serves the app. Root `pnpm build` builds both packages.
