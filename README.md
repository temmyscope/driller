# driller

driller is a desktop app for reviewing code that an AI agent wrote. Instead of
starting from a diff or a file tree, you open a **Code Map** of the codebase: a
browsable graph of its functions and how they call each other. On the map you
see what a change touches, how far its effects reach, and where the risk is.
The source is always one click away.

Everything runs on your machine. driller reads your local git, indexes the code
locally, and never sends code to a driller server.

## What it does

- **Code Map.** Each Node is a function or method, with its calls and callers
  as edges. You move around by following them, with back and forward history.
- **Summaries.** Each Node gets a plain-language summary of what it does. They
  come from a local model, or from your own cloud API key (Anthropic). A
  summary is marked stale as soon as its source changes.
- **PR Review.** Scope the map to a diff against any branch or commit. It
  highlights the changed Nodes and their Blast Radius: what they reach and what
  depends on them, expandable one hop at a time.
- **Health Audit.** A whole-repository view of the risk signals (complexity,
  hotspots, test coverage gaps), grouped and ranked by folder. You don't need
  to pick a diff first.
- **Path Trace.** Trace the call route from an entry point, or between two
  Nodes (`from -> to`). When nothing is found, it says so: "no route in indexed
  code" is never claimed as proof that none exists.
- **Honest coverage.** Files the indexer could only partly parse are flagged
  on the Nodes that depend on them.
- **A query surface for agents.** Coding agents can ask driller the same
  questions over MCP. The server listens on `http://127.0.0.1:39217/mcp`,
  bound to localhost only. Its tools:
  - `lookup_node`
  - `trace_path`
  - `expand_blast_radius`
  - `compute_diff_scope`
  - `list_entry_candidates`
  - `get_coverage_summary`

  The answers match what the app shows for the same Node.

Indexing is done by [codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp),
which installs with driller's dependencies and is bundled into packaged builds.

## Status

driller is early (0.1.0) and is used daily by its founder on real
repositories.

| Platform | How you get it |
| --- | --- |
| macOS | Build it yourself. |
| Windows x64 | Draft GitHub releases. Windows installs update themselves. |
| Linux x64 | Draft GitHub releases, as `.deb` and `.rpm`. |

No release has been published yet. [docs/status.md](docs/status.md) says what
is built and verified, and [docs/deferred-work.md](docs/deferred-work.md) says
what is still owed.

## Quick start

You need Node.js 24 (see `.nvmrc`), npm and git.

```bash
npm ci
```

```bash
npm start
```

Open a folder from the app, and driller indexes it and shows the map.

To package the app or build installers, and for what each platform needs, see
**[docs/BUILDING.md](docs/BUILDING.md)**.

## Checks

```bash
npm run -s typecheck; echo "exit $?"
```

```bash
npm run -s lint
```

```bash
npm test
```

For typecheck, read the exit code: the test runner doesn't type-check.

## Repository layout

| Folder | What's in it |
| --- | --- |
| `apps/desktop/` | The Electron app: main process, preload, React renderer, packaging. |
| `services/graph-service/` | The Graph Service, a subprocess. It talks to the indexer, builds the map, generates summaries and serves MCP. |
| `packages/graph-contracts/` | The result shapes for every Graph Service operation, declared once. |
| `packages/ipc-contracts/` | The messages between main, the renderer and the Graph Service. |
| `e2e/` | End-to-end journeys that drive the real app. |
| `fixtures/` | Small sample projects for tests. |
| `scripts/` | The test runner and repository tooling. Not shipped. |
| `docs/` | Requirements, architecture, status and the backlog. |

## Documentation

[docs/README.md](docs/README.md) is the index. Where to start:

- **[prd.md](docs/prd.md):** what driller is for and what it must do.
- **[arc42.md](docs/arc42.md):** how it's built, and the architecture
  decisions.
- **[agent.md](docs/agent.md):** the rules for anyone, human or agent, changing
  the code. Read it before your first change.
- **[BUILDING.md](docs/BUILDING.md):** setting up, packaging and releasing.

## License

driller is licensed under the [Apache License, Version 2.0](LICENSE).
Contributions are accepted under the same license (section 5 of the license).
