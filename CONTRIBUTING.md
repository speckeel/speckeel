# Contributing to SpecKeel

Thanks for helping. Bug reports, ideas and pull requests are all welcome: open an [issue](https://github.com/speckeel/speckeel/issues) first for anything large, so we can agree on the shape before you build it.

## Run it from source

Needs Node.js 22.18 or newer (native type stripping) and pnpm.

```sh
pnpm install && pnpm build
pnpm test                                            # guards, export round-trip, remote MCP + OAuth, CLI bundle
pnpm seed demo.db                                    # demo project; prints tokens
node packages/cli/src/main.ts serve --db demo.db     # open http://localhost:4545, paste the owner token
```

`pnpm --filter @speckeel/ui dev` runs the web app with Vite against a server on port 4545. `pnpm typecheck` checks every package. CI runs typecheck, tests and build on every push and pull request.

## Where things live

| Package | What it is |
| --- | --- |
| `core` | Schema, guards, export, and the shared operation list `OPS` in `packages/core/src/ops.ts` |
| `server` | Hono server; also serves the built web app and site |
| `ui` | React + Vite web app; its structure is mapped in `packages/ui/IA.md` |
| `mcp` | MCP server, for stdio and the remote `/mcp` endpoint |
| `cli` | `speckeel` / `sk`, bundled for npm as `@speckeel/cli` |
| `speckeel` | One-line wrapper so `npx speckeel` works |
| `site` | Landing page and docs, plain HTML ([README](packages/site/README.md)) |

HTTP routes, MCP tools and CLI commands are all generated from `OPS`, so a new operation goes there first. Every row carries `project_id`, and the project scopes every call. Brand assets live in `brand/`. The README's animated kind cards in `brand/kinds/` are made from the kinds docs page by `node scripts/kinds-art.ts`; a test fails when they are out of date.

The [architecture](https://speckeel.trugraph.io/docs/architecture/), [guards](https://speckeel.trugraph.io/docs/guards/) and [self-hosting](https://speckeel.trugraph.io/docs/self-hosting/) docs go deeper, including every environment variable the server reads.

## Releasing the CLI

`@speckeel/cli` is the bundle (bins `speckeel` and `sk`); `speckeel` wraps it. Each package has its own README, which npm shows.

Bump `version` in both `package.json` files and `VERSION` in `packages/core/src/index.ts` together (the build checks they match), push, then push a matching tag:

```sh
git tag v0.1.4 && git push origin v0.1.4
```

`.github/workflows/publish.yml` then tests, builds and publishes both packages, the CLI first. It uses npm Trusted Publishing, so there is no npm token anywhere.

## License

By contributing you agree that your work is released under the project's [AGPL-3.0-only](LICENSE) licence.
