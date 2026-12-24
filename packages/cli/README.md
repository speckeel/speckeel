<p align="center"><a href="https://github.com/speckeel/speckeel"><img src="https://img.shields.io/github/stars/speckeel/speckeel?label=Star%20on%20GitHub&amp;color=233d5d" alt="GitHub stars"></a></p>
<p align="center"><img src="https://speckeel.trugraph.io/docs/assets/logo-512.png" alt="SpecKeel logo: a galleon with SK on its sail" width="160"></p>

<h1 align="center">SpecKeel</h1>

<p align="center">Keep your project's specs, decisions and rules as typed records. You approve them from any device, and your coding agents build only from what you approved.</p>

<p align="center"><a href="https://speckeel.trugraph.io">speckeel.trugraph.io</a> · <a href="https://speckeel.trugraph.io/docs/">Docs</a> · <a href="https://github.com/speckeel/speckeel">GitHub</a></p>

## You may not need this package

Agents connect to SpecKeel with nothing installed. Sign in at [speckeel.trugraph.io](https://speckeel.trugraph.io), create a project, then add one address to your agent; it signs in through the browser:

```sh
claude mcp add --transport http speckeel https://speckeel.trugraph.io/mcp
```

On claude.ai (web, phone or desktop): Settings, Connectors, Add custom connector, paste `https://speckeel.trugraph.io/mcp`.

## Put SpecKeel in a repo

Run this in the repo (Node.js 22 or newer):

```sh
npx speckeel init
```

It links the repo to a SpecKeel project, adds the agent skills, and writes a `.mcp.json` that points at the remote server, with no token in it. Everyone who clones the repo gets the same setup, and each person's agent signs in for itself.

## Commands

The package installs `speckeel` and the short alias `sk`.

| Command | What it does |
| --- | --- |
| `sk init` | Link this repo to a project and write the agent setup |
| `sk init --local` | Run everything on this machine: a local database in your user data folder and a stdio MCP server. Shows your owner token once |
| `sk brief "task"` | Show what an agent should know before a task |
| `sk find --kind TERM` | Search records |
| `sk show ID` | Show one record with its links |
| `sk new KIND` | Start a draft |
| `sk review ID approve --version N --token T` | Approve (or `reject`) a record in review, as yourself |
| `sk export` | Write approved records to `.speckeel/export/` |
| `sk serve` | Run your own SpecKeel server and web app |
| `sk mcp` | Run the MCP server over stdio |
| `sk --version` | Print the version |

Full reference: [CLI docs](https://speckeel.trugraph.io/docs/cli/).

## Links

- [Quick start](https://speckeel.trugraph.io/docs/quick-start/)
- [Use it from your phone](https://speckeel.trugraph.io/docs/phone/)
- [Connect agents](https://speckeel.trugraph.io/docs/agents/)
- [Security](https://speckeel.trugraph.io/docs/security/)
