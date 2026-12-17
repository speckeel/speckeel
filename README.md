<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-mono-light-512.png">
    <img src="brand/logo-color-512.png" alt="SpecKeel logo: a galleon with SK on its sail" width="160">
  </picture>
</p>

<h1 align="center">SpecKeel</h1>

<p align="center"><strong>Your AI agents build only what you approved.</strong></p>

<p align="center">
  Keep your project's specs, decisions and rules as short typed records.<br>
  Agents draft them, you approve from your phone, and every agent builds from what you approved.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/speckeel"><img alt="npm" src="https://img.shields.io/npm/v/speckeel?color=233d5d"></a>
  <a href="https://github.com/speckeel/speckeel/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/speckeel/speckeel/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-233d5d"></a>
  <a href="https://speckeel.trugraph.io/docs/"><img alt="Docs" src="https://img.shields.io/badge/docs-speckeel.trugraph.io-af3936"></a>
</p>

<p align="center">
  <a href="https://speckeel.trugraph.io/docs/quick-start/">Quick start</a> ·
  <a href="https://speckeel.trugraph.io/docs/">Docs</a> ·
  <a href="https://speckeel.trugraph.io/docs/self-hosting/">Self-hosting</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://speckeel.trugraph.io/?from=readme-speckeel#demo"><img src="brand/demo-poster.jpg" alt="Play the 55-second SpecKeel demo: an agent drafts spec cards, you approve them on your phone, and it builds what you approved" width="320"></a>
  <img src="brand/hero-light.gif" alt="Signing in, picking a repository and adding SpecKeel to an agent" width="320">
</p>

<p align="center"><a href="https://speckeel.trugraph.io/?from=readme-speckeel#demo"><strong>▶ Watch the 55-second demo</strong></a></p>

## Why

Coding agents are fast, and they guess. Whatever doesn't fit in their context, they make up again each session, and the docs drift away from the code.

- **Agents ask, then follow.** Every task starts with a briefing of the records you approved. Open questions reach you as decisions with options.
- **One source, two layers.** Each record has a plain sentence for you and precise detail for agents, versioned together.
- **Review a sentence, not a diff.** You approve short records from any device. Approved records are frozen until you say yes to a change.
- **Git remembers.** Every approval is committed to your repo as readable files under `.speckeel/export/`.

## Fifteen kinds of record

Everything you approve is one of these, each with its own picture in the app.

<p align="center">
  <a href="https://speckeel.trugraph.io/docs/kinds/#term"><img src="brand/kinds/term.svg" width="250" alt="Word (TERM): One word, one meaning. Agents use the word you approved and stop using the ones you crossed out."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#inv"><img src="brand/kinds/inv.svg" width="250" alt="Promise (INV): A promise holds every time, whatever happens. If code ever breaks it, that is a bug."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#sm"><img src="brand/kinds/sm.svg" width="250" alt="Life cycle (SM): A life cycle: the stages one thing moves through, and what moves it on."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#sc"><img src="brand/kinds/sc.svg" width="250" alt="Story (SC): A story: given a situation, when someone acts, then this must happen. Tests check it."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#flow"><img src="brand/kinds/flow.svg" width="250" alt="Journey (FLOW): A journey: the steps a person takes, in order, across screens and people."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#req"><img src="brand/kinds/req.svg" width="250" alt="Target (REQ): A target: how fast or how much, as a number you can measure."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#entity"><img src="brand/kinds/entity.svg" width="250" alt="Entity (ENTITY): A kind of thing the app stores: what it holds, and how it belongs to other things."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#dec"><img src="brand/kinds/dec.svg" width="250" alt="Choice (DEC): A choice only you can make. Pick an option; agents build what you chose and remember why."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#cr"><img src="brand/kinds/cr.svg" width="250" alt="Edit (CR): An edit to something you approved. You see the old words crossed out and the new ones below; approve it and the card changes in place."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#gap"><img src="brand/kinds/gap.svg" width="250" alt="Gap (GAP): A gap: something missing or broken that an agent found. Approve it and it gets fixed."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#conflict"><img src="brand/kinds/conflict.svg" width="250" alt="Conflict (CONFLICT): Two approved cards that say different things. An agent quotes both; you decide which one changes on its choice card."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#mod"><img src="brand/kinds/mod.svg" width="250" alt="Part (MOD): A part of the app and what it owns. Review the cards inside it first, then approve its outline."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#skill"><img src="brand/kinds/skill.svg" width="250" alt="Skill (SKILL): How agents should work: instructions they follow, and when to use them."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#rule"><img src="brand/kinds/rule.svg" width="250" alt="Rule (RULE): A rule the server checks on every write. A write that breaks it is refused, sent to review, or logged."></a>
  <a href="https://speckeel.trugraph.io/docs/kinds/#work"><img src="brand/kinds/work.svg" width="250" alt="Task (WORK): A piece of work for an agent: what to do, the cards it touches, and its pull request."></a>
</p>

[What each kind holds, with an example](https://speckeel.trugraph.io/docs/kinds/)

## Quick start

Nothing to install. [Sign in with GitHub](https://speckeel.trugraph.io), pick a repo, then add SpecKeel to your agent by its address. It signs in through the browser.

```sh
claude mcp add --transport http speckeel https://speckeel.trugraph.io/mcp
```

<p>
  <a href="https://cursor.com/en/install-mcp?name=speckeel&config=eyJ1cmwiOiJodHRwczovL3NwZWNrZWVsLnRydWdyYXBoLmlvL21jcCJ9"><img alt="Add to Cursor" src="https://img.shields.io/badge/Add_to-Cursor-233d5d?style=for-the-badge"></a>
  <a href="https://vscode.dev/redirect/mcp/install?name=speckeel&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fspeckeel.trugraph.io%2Fmcp%22%7D"><img alt="Add to VS Code" src="https://img.shields.io/badge/Add_to-VS_Code-22689f?style=for-the-badge"></a>
  <a href="https://speckeel.trugraph.io/docs/connect-ai/"><img alt="Add to Claude" src="https://img.shields.io/badge/Add_to-Claude-af3936?style=for-the-badge"></a>
</p>

To set up a repo for everyone who clones it (Node.js 22+):

```sh
npx speckeel init
```

It adds the agent skills and a `.mcp.json` with no token in it. Prefer to keep it all on your machine? `npx speckeel init --local` runs a local database and a stdio MCP server.

## What's inside

- **Typed records:** terms, invariants, state machines, scenarios, decisions, rules, skills and work, all behind one guarded core.
- **Every interface from one list:** HTTP routes, MCP tools (remote with OAuth, or stdio) and CLI commands are generated from the same operations.
- **A web app built for phones:** a review deck, a map of how records connect, and insights.
- **Git sync through a GitHub App:** approvals land in your repo as one rolling pull request, with the record IDs in each commit message.
- **Self-hostable:** one Node process and one SQLite file, in a Docker image.

## Docs

| If you want to | Read |
| --- | --- |
| Get going in five minutes | [Quick start](https://speckeel.trugraph.io/docs/quick-start/) · [Connect your AI tool](https://speckeel.trugraph.io/docs/connect-ai/) |
| Understand the records | [What SpecKeel keeps](https://speckeel.trugraph.io/docs/records/) · [Kinds of record](https://speckeel.trugraph.io/docs/kinds/) · [How an approved card changes](https://speckeel.trugraph.io/docs/change-cycle/) |
| Wire up agents and repos | [Agents](https://speckeel.trugraph.io/docs/agents/) · [Existing repo](https://speckeel.trugraph.io/docs/existing-repo/) · [CLI](https://speckeel.trugraph.io/docs/cli/) |
| Vet it before you adopt it | [Architecture](https://speckeel.trugraph.io/docs/architecture/) · [Security](https://speckeel.trugraph.io/docs/security/) · [Standards](https://speckeel.trugraph.io/docs/standards/) · [Self-hosting](https://speckeel.trugraph.io/docs/self-hosting/) |

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers running it from source, the tests and how releases are published.

## License

[AGPL-3.0-only](LICENSE). You can self-host it, including as a network service, as long as you share your changes under the same licence.
