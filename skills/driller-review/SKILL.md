---
name: driller-review
description: Review your own committed code change through driller's map of the project before handing it to the human. It finds which functions changed, what they can break, which are untested or risky, and what driller cannot see. Use when you finish a change on a branch, when the user asks for a review brief, a blast radius or "what could this break", or before opening a pull request. Needs the driller desktop app running with this project open. Read-only and local: no code leaves the machine.
---

# driller review

You review your own change the way the human would in driller: by which
functions changed and what they reach, not line by line. The human then
reads your brief instead of the diff, and opens driller's map to check it.

driller answers on the user's own machine, over MCP on localhost. Nothing in
this skill sends code anywhere, and nothing writes to the project. Keep it
that way: do not paste the brief, or the code it names, into any web tool.

## Setup (once)

1. The user installs driller (https://github.com/temmyscope/driller) and
   opens this project in it. The map must have finished loading.
2. Connect your agent to driller's MCP server, named `driller`, at
   `http://127.0.0.1:39217/mcp`. In Claude Code:

   ```bash
   claude mcp add --transport http driller http://127.0.0.1:39217/mcp
   ```

   Other agents: add an HTTP MCP server with that URL. This skill names the
   tools as Claude Code shows them (`mcp__driller__compute_diff_scope`);
   elsewhere they are the part after `mcp__driller__`.

If the tools are missing or the connection is refused, driller is not
running or the project is not open in it. Tell the user so and stop. Do not
guess a review from the diff and call it driller's.

## Before you start

- **Commit the change.** driller compares committed work only: what changed
  between the base branch and `HEAD`. Uncommitted edits are not in it. If
  you have not been told you may commit, ask the user first.
- **Use the project path driller has open**, as an absolute path. Every
  call but `lookup_node` takes it as `projectPath`. If a reply says the path
  is not the currently indexed project, ask the user to open this project in
  driller.

## The review

### 1. What changed

Call `mcp__driller__compute_diff_scope` with `projectPath`, and `baseRef` if
the user named the base. Leave it out for the default branch.

Read its `status`:

- `resolved`: `nodeIds` are the changed functions. `topLevelFiles` are files
  changed only outside any function. `changedContracts` are changed types
  and interfaces, each with the functions that use them (`dependentIds`);
  those are affected, not changed. `resolvedBaseRef` is the commit it
  compared against: where the branch left the base. Call the base by the
  branch the user named, or `main` / the default branch when none was
  named; the commit is only for reference.
- `no-changes`: nothing committed differs from the base. Say so, and check
  whether the change is still uncommitted.
- `error` saying the checkout moved since it was indexed, or "No project
  has finished indexing yet": driller is still indexing or loading the map.
  Wait about 15 seconds and call again, up to three times.
- `no-base-ref-resolvable`: ask the user which branch to compare against.
- `not-a-git-repo` or any other `error`: report its message and stop.

### 2. What driller cannot see

Call `mcp__driller__get_coverage_summary` with `projectPath`. Files it
skipped or could only partly parse are blind spots: the map has no calls
from them. If any changed file, or a file near the change, is among
`gapPaths`, say so in the brief. Never write "nothing else is affected" when
there are blind spots.

### 3. What it can break

Call `mcp__driller__expand_blast_radius` with `projectPath` and the changed
`nodeIds`, plus the `dependentIds` of any changed contract. `hopDistances`
gives each reached function's distance from the change: 1 is a direct
caller or callee, 2 is one further. The walk goes both ways (what the change
calls and what calls it), so treat distance 1 as "check this".

### 4. How risky each piece is

Call `mcp__driller__lookup_node` with `nodeId` for every changed function,
then for the distance-1 functions, at most 20 calls in all. From each:

- `summary`: what it does, in one line. If `summaryStatus` is not current or
  the Node is `stale`, say the summary may be out of date.
- `riskSignals`: report a deterministic signal only when its `severity` is
  `severe`. `moderate` only means "not severe" and covers trivial values.
  An `llm-judgment` signal is an AI opinion: quote it as one. An `ingested`
  signal is a finding from a review bot, with its `sourceTool`.
- `testedBy`: tests that provably call it. When it is absent, no test is
  known to exercise it. Say "no test found", not "untested".

A `folded` reply is a file's top-level code or a type, not a function: use
its `uses` or `usedBy` lists instead.

### 5. Optional: how it is reached

To show how a user reaches a changed function, call
`mcp__driller__list_entry_candidates` with `projectPath`, then
`mcp__driller__trace_path` with `projectPath`, the entry's id as `query`
and the changed function's id as `to`. `no-route` means no route in indexed
code, not proof that none exists.

## The brief

Keep it short enough to read in a minute. Name functions as
`name` (`file:line`), never paste their code.

```markdown
## Review: <branch> against <base> (<resolvedBaseRef, first 7 characters>)

**Changed:** <n> functions
- `name` (`file:line`): <one-line summary>

**Changed contracts:** `Type` (<dependentCount> functions use it)

**Can break (distance 1):** <n> functions
- `name` (`file:line`): <why it matters: severe signals, no test found>

**Risks:** <severe signals and review-bot findings, by function>

**No test found:** <changed functions without testedBy>

**driller cannot see:** <blind-spot files, or "nothing: full coverage">

Open driller in PR mode against <base> to see this on the map.
```

Report every result state as driller gave it. If a call failed, the brief
says which part is missing and why, never a guess in its place.
