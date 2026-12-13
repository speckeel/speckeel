# SpecKeel

Portable spec/governance kit: typed records (terms, invariants, state machines, scenarios, decisions, rules, skills, work) behind one guarded core, exposed over HTTP, MCP and CLI. Spec: "SpecKeel spec v0".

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

Packages: `core` (schema, guards, export, shared op list), `server` (Hono), `mcp` (stdio, agent token), `cli` (`speckeel` / `sk`). HTTP routes, MCP tools and CLI commands are all generated from `OPS` in `packages/core/src/ops.ts`.

Every row carries `project_id`; a token belongs to one identity in one project, and that project scopes every call. Solo mode: an owner with no other human (owner/reviewer) in the project may approve their own work; the event is logged with `self_approved: true`.
