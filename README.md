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
node ../speckeel/packages/cli/src/main.ts init --local   # .speckeel/, skills, .mcp.json, local db + tokens
node ../speckeel/packages/cli/src/main.ts serve    # http://localhost:4545
node ../speckeel/packages/cli/src/main.ts find --kind TERM
node ../speckeel/packages/cli/src/main.ts export   # .speckeel/export/<KIND>/<id>.json, events/<YYYY-MM>.jsonl
node ../speckeel/packages/cli/src/main.ts rebuild --from .speckeel/export --db fresh.db
node ../speckeel/packages/cli/src/main.ts project add other --db server.db   # one server, many projects; prints tokens
```

## Hosted

The hosted server (Coolify, `Dockerfile`) bootstraps its home project from env: `SPECKEEL_PROJECT`, `SPECKEEL_OWNER_TOKEN`, `SPECKEEL_AGENT_TOKEN`, `SPECKEEL_OWNER_GITHUB`. Owners of the home project are server admins.

Self-serve: anyone signs in with GitHub, picks a repo they can write to (web UI "New project", or `speckeel init` in a clone), installs the `speckeel-sync` GitHub App on it if needed, and gets a project linked to that repo. The creator owns it; other repo admins join as owners, writers as reviewers. A GitHub login can be in many projects.

```sh
cd my-repo && speckeel init          # hosted by default: opens the browser to approve (code shown in both), installs the app if needed,
                                     # mints a per-machine agent token; writes config + .mcp.json, no local db
speckeel init --token $AGENT         # non-interactive (CI)
sk project add other --server … --token $HOME_OWNER   # admin path: project + tokens without GitHub
```

- **Sign-in**: GitHub OAuth (`/auth/github`) maps a GitHub login to the identities that carry it (`identity add ID ROLE --github LOGIN`). Session cookie, signed with `SESSION_SECRET`. Bearer tokens still work everywhere. Env: `SPECKEEL_PUBLIC_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`.
- **Git sync** (server → repo): through a GitHub App (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`). Writes are batched for 3 minutes, an approval commits at once; only changed files under `.speckeel/export/` are committed, the message names the records (`approve INV-012, SC-044`), and one rolling PR to the default branch is opened. Records are never read back from git.
- **Webhooks** (repo → server): `/webhooks/github`, verified with `GITHUB_WEBHOOK_SECRET`; pushes, PRs and CI results show on the timeline.

## Web UI


```sh
pnpm build                     # builds packages/ui into packages/ui/dist
pnpm seed demo.db              # demo project with SM, FLOW, DEC, CR, …; prints tokens
node packages/cli/src/main.ts serve --db demo.db   # UI + API on http://localhost:4545
```

Open the server URL and sign in with GitHub, or paste a token (kept in this browser's localStorage). Several tokens give a project switcher. Home shows what needs you, a health strip and the last 7 days; areas, records (state machines and flows drawn from their bodies) and a raw view sit one tap deeper. Owners and reviewers approve, send back, decide and review change requests one-handed; owners edit rules. `pnpm --filter @speckeel/ui dev` runs Vite against a server on 4545.

Packages: `core` (schema, guards, export, shared op list), `server` (Hono; also serves the built UI), `ui` (React + Vite), `mcp` (stdio, agent token), `cli` (`speckeel` / `sk`). HTTP routes, MCP tools and CLI commands are all generated from `OPS` in `packages/core/src/ops.ts`.

Every row carries `project_id`; a token belongs to one identity in one project, and that project scopes every call. Solo mode: an owner with no other human (owner/reviewer) in the project may approve their own work; the event is logged with `self_approved: true`.

Brand assets (logo, icons, avatar, social preview) live in `brand/`.
