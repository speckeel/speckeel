<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-mono-light-512.png">
    <img src="brand/logo-color-512.png" alt="SpecKeel logo: a galleon with SK on its sail" width="180">
  </picture>
</p>

<h1 align="center">SpecKeel</h1>

<p align="center">Keep your project's specs, decisions and rules as typed records: you approve from your phone, and agents build only from what you approved.</p>

<p align="center"><a href="https://speckeel.trugraph.io">speckeel.trugraph.io</a></p>

## Quick start

```sh
pnpm install && pnpm build
pnpm seed demo.db                                    # demo project; prints tokens
node packages/cli/src/main.ts serve --db demo.db     # open http://localhost:4545, paste the owner token
```

## How it works

Typed records (terms, invariants, state machines, scenarios, decisions, rules, skills, work) sit behind one guarded core, exposed over HTTP, MCP and CLI. Spec: "SpecKeel spec v0".

Phase 1 runs from source on Node ≥ 22.18 (native type stripping, no build step).

```sh
pnpm install
pnpm test                      # guards + export round-trip
cd ../your-repo
node ../speckeel/packages/cli/src/main.ts init     # .speckeel/, skills, .mcp.json, local db + tokens
node ../speckeel/packages/cli/src/main.ts serve    # http://localhost:4545
node ../speckeel/packages/cli/src/main.ts find --kind TERM
node ../speckeel/packages/cli/src/main.ts export   # .speckeel/export/<KIND>/<id>.json, events/<YYYY-MM>.jsonl
node ../speckeel/packages/cli/src/main.ts rebuild --from .speckeel/export --db fresh.db
node ../speckeel/packages/cli/src/main.ts project add other --db server.db   # one server, many projects; prints tokens
```

## Web UI


```sh
pnpm build                     # builds packages/ui into packages/ui/dist
pnpm seed demo.db              # demo project with SM, FLOW, DEC, CR, …; prints tokens
node packages/cli/src/main.ts serve --db demo.db   # UI + API on http://localhost:4545
```

Open the server URL and paste a token (kept in this browser's localStorage until real login lands). Several tokens give a project switcher. Home shows what needs you, a health strip and the last 7 days; areas, records (state machines and flows drawn from their bodies) and a raw view sit one tap deeper. Owners and reviewers approve, send back, decide and review change requests one-handed; owners edit rules. `pnpm --filter @speckeel/ui dev` runs Vite against a server on 4545.

Packages: `core` (schema, guards, export, shared op list), `server` (Hono; also serves the built UI), `ui` (React + Vite), `mcp` (stdio, agent token), `cli` (`speckeel` / `sk`). HTTP routes, MCP tools and CLI commands are all generated from `OPS` in `packages/core/src/ops.ts`.

Every row carries `project_id`; a token belongs to one identity in one project, and that project scopes every call. Solo mode: an owner with no other human (owner/reviewer) in the project may approve their own work; the event is logged with `self_approved: true`.

Brand assets (logo, icons, avatar, social preview) live in `brand/`.
