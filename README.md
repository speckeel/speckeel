<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-mono-light-512.png">
    <img src="brand/logo-color-512.png" alt="SpecKeel logo: a galleon with SK on its sail" width="180">
  </picture>
</p>

<h1 align="center">SpecKeel</h1>

<p align="center">Keep your project's specs, decisions and rules as typed records: you approve from your phone, and agents build only from what you approved.</p>

<p align="center"><a href="https://speckeel.trugraph.io">speckeel.trugraph.io</a></p>

<p align="center">
  <a href="https://cursor.com/en/install-mcp?name=speckeel&config=eyJ1cmwiOiJodHRwczovL3NwZWNrZWVsLnRydWdyYXBoLmlvL21jcCJ9"><img alt="Add to Cursor" src="https://img.shields.io/badge/Add_to-Cursor-233d5d?style=for-the-badge"></a>
  <a href="https://vscode.dev/redirect/mcp/install?name=speckeel&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fspeckeel.trugraph.io%2Fmcp%22%7D"><img alt="Add to VS Code" src="https://img.shields.io/badge/Add_to-VS_Code-22689f?style=for-the-badge"></a>
  <a href="https://speckeel.trugraph.io/docs/connect-ai/"><img alt="Add to Claude" src="https://img.shields.io/badge/Add_to-Claude-af3936?style=for-the-badge"></a>
</p>

## Quick start

Nothing to install. Sign in at [speckeel.trugraph.io](https://speckeel.trugraph.io), pick a repo, then connect any agent by one address; it signs in through the browser:

```sh
claude mcp add --transport http speckeel https://speckeel.trugraph.io/mcp
```

On claude.ai (web, phone, desktop): Settings, Connectors, Add custom connector, paste `https://speckeel.trugraph.io/mcp`. In a repo, `npx speckeel init` adds the skills and a `.mcp.json` for everyone who clones it. Docs: [speckeel.trugraph.io/docs](https://speckeel.trugraph.io/docs/).

## How it works

Typed records (terms, invariants, state machines, scenarios, decisions, rules, skills, work) sit behind one guarded core, exposed over HTTP, MCP (remote at `/mcp` with OAuth sign-in, or stdio) and CLI. Spec: "SpecKeel spec v0".

## Development

Runs from source on Node >= 22.18 (native type stripping). `pnpm build` also bundles the CLI for npm (`packages/cli/dist`).

```sh
pnpm install && pnpm build
pnpm test                                            # guards, export round-trip, remote MCP + OAuth, CLI bundle
pnpm seed demo.db                                    # demo project; prints tokens
node packages/cli/src/main.ts serve --db demo.db     # open http://localhost:4545, paste the owner token
```

In another repo, the published CLI: `npx speckeel init --local` (local db + tokens, stdio MCP), `npx speckeel serve`, `sk find --kind TERM`, `sk export`, `sk rebuild --from .speckeel/export --db fresh.db`, `sk project add other --db server.db`.

### Publishing the CLI

`@speckeel/cli` is the bundle (bin `speckeel` and `sk`); `speckeel` is a one-line wrapper so `npx speckeel` works. Each package has its own README, which npm shows.

To release, bump `version` in both package.json files and `VERSION` in `packages/core/src/index.ts` together (the build checks they match), push, then push a matching tag:

```sh
git tag v0.1.1 && git push origin v0.1.1
```

`.github/workflows/publish.yml` then tests, builds and publishes both packages, the CLI first. It uses npm Trusted Publishing, so there is no npm token anywhere: each package on npmjs.com trusts the `speckeel/speckeel` repo and the `publish.yml` workflow.

## Hosted

The hosted server (Coolify, `Dockerfile`) bootstraps its home project from env: `SPECKEEL_PROJECT`, `SPECKEEL_OWNER_TOKEN`, `SPECKEEL_AGENT_TOKEN`, `SPECKEEL_OWNER_GITHUB`. Owners of the home project are server admins.

Self-serve: anyone signs in with GitHub, picks a repo they can write to (web UI "New project", or `npx speckeel init` in a clone), installs the `speckeel-sync` GitHub App on it if needed, and gets a project linked to that repo. The creator owns it; other repo admins join as owners, writers as reviewers. A GitHub login can be in many projects.

```sh
cd my-repo && npx speckeel init      # hosted by default: opens the browser to approve (code shown in both), installs the app if needed,
                                     # mints a per-machine agent token for sk; writes config + .mcp.json (remote MCP), no local db
npx speckeel init --token $AGENT     # non-interactive (CI)
sk project add other --server … --token $HOME_OWNER   # admin path: project + tokens without GitHub
```

- **Sign-in**: GitHub OAuth (`/auth/github`) maps a GitHub login to the identities that carry it (`identity add ID ROLE --github LOGIN`). Session cookie, signed with `SESSION_SECRET`. Bearer tokens still work everywhere. Env: `SPECKEEL_PUBLIC_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`.
- **Git sync** (server → repo): through a GitHub App (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`). Writes are batched for 3 minutes, an approval commits at once; only changed files under `.speckeel/export/` are committed, the message names the records (`approve INV-012, SC-044`), and one rolling PR to the default branch is opened. Records are never read back from git.
- **Remote MCP** (`/mcp`, Streamable HTTP, stateless): OAuth 2.1 per the MCP authorization spec, SpecKeel as its own authorization server (protected-resource and AS metadata, dynamic client registration, PKCE, `/oauth/revoke`), GitHub sign-in as the login, a consent page at `/app#/connect/<id>` to check the projects this app may use. One token covers that set. Agent connections (`/app#/connections`) adds or removes projects later without installing again. Each call names the project when the set has more than one. Each person and app gets its own agent identity; existing bearer tokens are accepted. Same OPS-generated tools as stdio, plus server instructions, skills as prompts and resources. Needs `SESSION_SECRET`.
- **Webhooks** (repo → server): `/webhooks/github`, verified with `GITHUB_WEBHOOK_SECRET`; pushes, PRs and CI results show on the timeline.

## Web UI

Open the server URL and sign in with GitHub (a server without GitHub sign-in asks for a token; otherwise tokens live under the avatar menu, Advanced). The structure is mapped in `packages/ui/IA.md`: a project switcher in the header, four tabs (Home, Review, Map, Insights; bottom bar on phones), an avatar menu, a Projects page and one Project settings page. Home shows what needs you, a health strip and the last 7 days; areas, records (state machines and flows drawn from their bodies) and a raw view sit one tap deeper. Owners and reviewers approve, send back, decide and review change requests one-handed; owners edit rules with a form. `pnpm --filter @speckeel/ui dev` runs Vite against a server on 4545.

Packages: `core` (schema, guards, export, shared op list), `server` (Hono; also serves the built UI), `ui` (React + Vite), `mcp` (MCP server for stdio and `/mcp`), `cli` (`speckeel` / `sk`, bundled for npm), `speckeel` (npx wrapper). HTTP routes, MCP tools and CLI commands are all generated from `OPS` in `packages/core/src/ops.ts`.

Every row carries `project_id`. A personal token belongs to one identity in one project, and that project scopes every call. A remote agent token is a grant over the projects the person checked. Solo mode: an owner with no other human (owner/reviewer) in the project may approve their own work; the event is logged with `self_approved: true`.

Brand assets (logo, icons, avatar, social preview) live in `brand/`.

## License

SpecKeel is released under the [GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only).

Self-hosting is allowed under it: run your own instance, including as a network service, and share the source of any changes you make under the same licence.
