# Deferred work: the ranked backlog

> Everything driller still owes, ranked, grouped by the mechanism it shares.
> Companion to [status.md](status.md), which says what is *true now*, and
> [closed-work.md](closed-work.md), which holds what is already done. Those three
> are the whole record: nothing else in `docs/` should assert a priority or a
> state. Requirements live in [prd.md](prd.md), architecture in [arc42.md](arc42.md).

**3 open items**, last reconciled against the code on 2026-11-23; `W-186` closed 2026-12-30, leaving `W-187`. `W-164` (a packaged build could not index) was closed on 2026-11-15, leaving `W-168` and `W-169` behind it. `W-075` was closed on 2026-11-17, found already fixed, and the same day `W-001`, `W-050` and `W-135` closed when PR-Agent's review moved out of the repository. On 2026-11-18 thirteen of the sixteen P2 items closed; the three left need a live run or a layout decision. On 2026-11-20 the founder settled every open decision: `W-142` and `W-145` were dropped, `W-166` closed as not reproduced, and the rest carry a dated **Decided** note — driller ships for macOS, Windows and Linux, with a release pipeline for Windows and Linux and macOS packaged locally; all four feature requests are to be built. On 2026-11-23 and 24 every open item was read against the code: 22 closed and 4 were dropped with their measurements. Three of the four feature requests were built; `W-150` is blocked on the indexing backend. Every e2e journey then passed, on the dev app and on a packaged build. On 2026-11-24 a live pass with the founder closed `W-154`, ran `W-163`'s macOS half and found `W-174` (Path Trace re-fetching the graph, closed 2026-11-26), `W-175` (closed 2026-11-26: the lag was `W-174`'s) and `W-176` (closed 2026-11-27: thinking is now off in cloud calls). On 2026-11-27 the founder ran the VoiceOver pass (`W-152`, closed): it found `W-177`, `W-178` and `W-179`, fixed and rechecked live the same day. The same day `W-155`'s benchmark ran on macOS and `W-150`'s two index modes were timed; on 2026-12-05 the founder dropped `W-150` on that timing and raised the warm re-index budget to 7 s. The same day a live run with the founder's key closed `W-162`, took `W-153` as far as Anthropic's billing check, and found and fixed `W-180`. On 2026-12-15 `W-155`'s benchmark ran on Linux in CI; its Windows run first failed in the harness's own git setup, was fixed, and ran the same day: the warm re-index misses its 7 s budget on Windows (9.8 s) and by 20 ms on Linux. The founder then raised that budget to 10 s and `W-155` closed. On 2026-12-23 `W-181`, the driller-review agent skill, was built and its calls run live. On 2026-12-31 its first real agent run found `W-188`, investigated the same day and rescored P1: the backend's name-matched USAGE edges reach the blast radius, entry candidates and load-time callers. On 2026-12-28 `W-182` added architecture tests for the decisions arc42 §9 had no structural test for (AD-1, AD-4, AD-11, AD-12, AD-17, AD-21); nothing broke one. On 2026-12-14, with API credit on the key's account, `W-153` passed live and closed. What is left needs Windows and Linux machines.

## How this is prioritized

*Founder ruling, 2026-09-23, amended 2026-11-17: nothing is ever dropped
silently. An item is either addressed or dropped with a reason — and a dropped
item keeps its identifier and a one-line record under "Dropped" in
[closed-work.md](closed-work.md), so nothing is lost by dropping it. What
changes is the order, and the order is decided by the metric below, not by who
shouted loudest in the room.*

Every item scores on three axes, 0–3 each:

| Axis | 3 | 2 | 1 | 0 |
|---|---|---|---|---|
| **B — Blocks the core job** (can a Supervising Engineer complete UJ-1 "approve an agent's change without reading the diff" or UJ-2 "audit an inherited codebase"?) | Blocks a reference journey outright | Feature exists but gives wrong or meaningless answers | Friction; a workaround exists | No effect on the job |
| **H — Harm** (worst realistic outcome) | Destroys user data, or makes the session unrecoverable | User acts on wrong information | User is confused or wastes time | Cosmetic, or internal only |
| **R — Reach** (who actually hits it) | Every user, every session | Every user, some sessions | Some users, or a specific config | Maintainers only |

**Score = B + H + R** (0–9), and the tier follows it: **P0** (7–9) not usable or
not safe · **P1** (5–6) a core promise is broken · **P2** (3–4) real friction with
a workaround · **P3** (1–2) correctness and documentation debt · **P4** (0)
strategy, investigation and infrastructure.

**Escalation override.** Any item scoring **H=3** is forced to P0 regardless of
total. You do not ship something that eats a user's file or strands their session,
however rarely it fires. That is why `W-001` sat in P0 at a total of 5, until it closed on 2026-11-17.

**Ordering.** Inside a tier, smaller effort first, so a tier clears fast and the
backlog visibly shrinks — except in the bottom tier, where the largest item goes
last overall, so big low-value work never crowds out small low-value work.
Inside P0, journey blockers rank above everything else and reach breaks ties
(founder, 2026-09-23).

**Effort:** S = hours · M = about a day · L = multi-day · XL = a week or more.

## How this is organised

Items are grouped by **the mechanism they share**, not by the story that found
them, because the mechanism is the unit of work. Fixing a group together is
most of the leverage in this file — a missing cancel channel and a missing
generation stamp closed that way in November 2026, nine items across five
commits, and the two missing legends (`W-021`, `W-022`) closed in one.
Groups are ordered by their highest-tier member; inside a group, by tier then
effort. The **tier index** at the end lists every ID by tier, for when you want
that view instead.

`W-nnn` is the item's only identifier and it never changes. *(was …)* carries the
ID the item had in one of the five documents this file replaced — a legacy
per-story finding (`1-3p2b`), a gap-assessment row (`G1-1`), or a former ranked
entry — so an older reference still resolves. **Where** names the code that proves
the item is still real; each was read against the tree on 2026-11-08 or 2026-11-09.

## The backlog

### Founder feature requests

None open. `[2026-12-05]` `W-150`, the last, was dropped (see [closed-work.md](closed-work.md#dropped)).

### Calls the index cannot see

| ID | Work | Tier · B·H·R | Effort | Needs |
| --- | --- | --- | --- | --- |
| **W-187** | Read package uses in languages other than JavaScript and TypeScript. `[2026-12-30]` What `W-186` left: a Go, Python, Java or other Node still says nothing about the packages it calls, because the backend records none and driller's reader is TypeScript's own parser. Each language needs its own way to read imports, tell a package from project code, and settle shadowing. Also left, in JavaScript and TypeScript: a package reached through another variable of the file (`const schema = z.object()` at the top, `schema.parse()` in the function) is not traced back to it; and a bare name that is neither declared in a `package.json` nor installed is left out, since only a bundler's config could say what it is. | P3 · 0·1·1 | M per language | a founder choice of which language first; a parser for it, which may be a new dependency |
| **W-188** | The backend links functions across files by name alone, and driller counts those links everywhere. Found 2026-12-31 in the first real agent run of the `driller-review` skill (`W-181`): `lookup_node` gave `computeDiffScope` (`services/graph-service/git-diff-scope.ts`) `calledAtLoadBy: ['packages/ipc-contracts/src/index.ts']`, a file that only declares an interface member and a string of that name, and the agent's brief called it "a load-time entry point" with wide reach. `[2026-12-31]` **Investigated** on driller/app's own index (codebase-memory-mcp 0.10.8, the bundled version; its SQLite store read directly): the edge is a **USAGE** edge, and a USAGE edge carries only the name it matched (`callee`), no `strategy` or `confidence`, unlike a CALLS edge. Across production files, cross-file edges whose source file never imports the target's file (directly or through one barrel): USAGE from a function 164 of 299, USAGE from a file's top-level code 118 of 132, CALLS resolved by name (`unique_name`, `suffix_match`) 34 of 82; CALLS resolved through an import (`import_map`, `lsp_ts_import`, `lsp_ts_jsx_import`) 0 of 574. A sample of 24 unimported USAGE edges were all false: a property, parameter, local or JSX attribute sharing a function's name (`error.code`, `lines.size`, `onClick={…}`, a parameter `currentProjectPath`, `const update`). driller counts every edge kind in the blast radius (`computeBlastRadius`), USAGE as a caller for entry candidates (`ENTRY_CALLER_EDGE_KINDS`), and a file's top-level uses as `calledAtLoadBy` (`fold-modules.ts`). An estimate over driller/app's 1,517 production functions (two hops each way, CALLS, USAGE and IMPORTS): 298 change blast radius without these 197 edges; 17 are in the top 10% only because of them, and 9 are kept out of it by them; `code` (`map-markdown.ts`) goes from 80 to 7, `size` (`graph-contracts`) from 68 to 51. Proposed fix: on intake, drop a cross-file USAGE edge, or a CALLS edge resolved by name, when the source file does not import the target's file (relative paths, workspace packages, re-exports), for JavaScript and TypeScript, where driller can read imports (`W-186`); other languages unchanged. And report the USAGE resolution upstream. Rescored from P2 1·2·1: the map's own numbers are wrong, not only one field. | P1 · 2·2·2 | M–L | a founder go-ahead on the fix; a module resolver for imports and re-exports |

### Needs a run, not a reader

These cannot be settled by reading — each names the kind of run it needs. No
verdict is guessed. This section is the register of owed live checks: an e2e
`--report` line goes into the item's row here, or its closing row in
[closed-work.md](closed-work.md). (It once pointed at a separate tracker that
never existed; `W-132` folded that pointer in here.)

| ID | Work | Tier · B·H·R | Effort | Needs |
| --- | --- | --- | --- | --- |
| **W-163** | Owed in-app check (P2-9): every matrix row; both screens at 80% and 200%; Ctrl+Plus and the numpad keys on Windows/Linux; Ctrl+wheel and pinch staying within the clamp; Cmd+O with no window open on macOS. *(was p2-9a)* `[2026-11-20]` Not run: Ctrl+Plus and the numpad keys are Windows/Linux paths, and Cmd+O with no window needs the only window closed, which ends an e2e journey. The 640 × 480 clamp runs live in the smoke journey. `[2026-11-24]` **macOS run live, all as expected:** Cmd+= / Cmd+- stop at 200% and 80% on both the map and the landing; Cmd+Plus and Cmd+0; Ctrl+scroll steps the app zoom within the same clamp; a trackpad pinch zooms only the map, never the app; Cmd+O with the window closed opens one with the folder picker; the zoom is saved (`zoomFactor` 1.25). Left: Ctrl+Plus and the numpad keys on Windows and Linux. | P3 · 0·0·1 | S | needs a run on Windows and Linux |

## Tier index

| Tier | Count | IDs |
| --- | --- | --- |
| **P0** | 0 | — |
| **P1** | 1 | `W-188` |
| **P2** | 0 | — |
| **P3** | 2 | `W-163`, `W-187` |
| **P4** | 0 | — |
| **Unscored (needs a run)** | 0 | — |

## Where this came from

Five overlapping documents became three on 2026-11-09. This is the backlog of
the three; it absorbed the old `deferred-work.md` (266 entries, of which 2 were
marked open), `gap-assessment-2026-11.md`, `legacy-findings-scored-2026-11.md`,
and the backlog half of `usefulness-assessment-2026-10.md`. Every item they held
that is still open is above; everything they held that is closed is in
[closed-work.md](closed-work.md); everything they said about the current state of
the build is in [status.md](status.md). What was dropped, deliberately: each
item's original reviewer-persona provenance prose, the per-persona recommendation
essays, and the three documents' overlapping "what this says overall" sections.
The items themselves were not dropped, per the founder's standing ruling.

## Keeping this current

Close an item by moving its row to [closed-work.md](closed-work.md) in the same
change as the work, with what closed it. Don't delete it and don't leave a struck-
through row here. Add an item with the next free `W-nnn`, in the group whose
mechanism it shares — and if it shares none, that is worth noticing before you
add a group for it. Re-score freely: the tier is a reading of today's code, not a
promise, and an item's ID survives any re-score.
