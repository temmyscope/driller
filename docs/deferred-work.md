# Deferred work: the ranked backlog

> Everything driller still owes, ranked, grouped by the mechanism it shares.
> Companion to [status.md](status.md), which says what is *true now*, and
> [closed-work.md](closed-work.md), which holds what is already done. Those three
> are the whole record: nothing else in `docs/` should assert a priority or a
> state. Requirements live in [prd.md](prd.md), architecture in [arc42.md](arc42.md).

**2 open items**, last reconciled against the code on 2026-11-23. `W-164` (a packaged build could not index) was closed on 2026-11-15, leaving `W-168` and `W-169` behind it. `W-075` was closed on 2026-11-17, found already fixed, and the same day `W-001`, `W-050` and `W-135` closed when PR-Agent's review moved out of the repository. On 2026-11-18 thirteen of the sixteen P2 items closed; the three left need a live run or a layout decision. On 2026-11-20 the founder settled every open decision: `W-142` and `W-145` were dropped, `W-166` closed as not reproduced, and the rest carry a dated **Decided** note — driller ships for macOS, Windows and Linux, with a release pipeline for Windows and Linux and macOS packaged locally; all four feature requests are to be built. On 2026-11-23 and 24 every open item was read against the code: 22 closed and 4 were dropped with their measurements. Three of the four feature requests were built; `W-150` is blocked on the indexing backend. Every e2e journey then passed, on the dev app and on a packaged build. On 2026-11-24 a live pass with the founder closed `W-154`, ran `W-163`'s macOS half and found `W-174` (Path Trace re-fetching the graph, closed 2026-11-26), `W-175` (closed 2026-11-26: the lag was `W-174`'s) and `W-176` (closed 2026-11-27: thinking is now off in cloud calls). On 2026-11-27 the founder ran the VoiceOver pass (`W-152`, closed): it found `W-177`, `W-178` and `W-179`, fixed and rechecked live the same day. The same day `W-155`'s benchmark ran on macOS and `W-150`'s two index modes were timed; on 2026-12-05 the founder dropped `W-150` on that timing and raised the warm re-index budget to 7 s. The same day a live run with the founder's key closed `W-162`, took `W-153` as far as Anthropic's billing check, and found and fixed `W-180`. On 2026-12-15 `W-155`'s benchmark ran on Linux in CI; its Windows run first failed in the harness's own git setup, was fixed, and ran the same day: the warm re-index misses its 7 s budget on Windows (9.8 s) and by 20 ms on Linux. On 2026-12-14, with API credit on the key's account, `W-153` passed live and closed. What is left needs Windows and Linux machines.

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

### Needs a run, not a reader

These cannot be settled by reading — each names the kind of run it needs. No
verdict is guessed. This section is the register of owed live checks: an e2e
`--report` line goes into the item's row here, or its closing row in
[closed-work.md](closed-work.md). (It once pointed at a separate tracker that
never existed; `W-132` folded that pointer in here.)

| ID | Work | Tier · B·H·R | Effort | Needs |
| --- | --- | --- | --- | --- |
| **W-155** | AD-15 performance budgets, and packaged-build startup on the intended platforms. One live datum (2026-10-25): a *warm* re-index of driller/app reported 5,501 Nodes / 27,931 edges in 5 s with one file partially parsed — a single observation, not a benchmark. *(was G-P4-b)* `[2026-11-20]` **Decided (founder):** The benchmarks cover all three platforms: macOS, Windows and Linux. `[2026-11-27]` **Benchmark built:** `npm run e2e -- --bench [--samples 3]` (`e2e/journeys/bench.e2e.ts`, measuring in `e2e/bench.ts`), with `E2E_APP=<packaged executable>` for a packaged build. Each sample clones `BENCH_REPO` (default the checkout, driller/app) fresh, launches the app once, and times start → landing, open → "Indexing…" (≤ 5 s), the cold index (≤ 3 min, the app's own `elapsedMs`), the Code Map fetch, open → first map card, and two warm re-indexes after a one-function edit (≤ 5 s); results land in `e2e-artifacts/<run>/bench/` (`results.json`, `summary.md`). **Windows and Linux:** push the branch, then `gh workflow run ci.yml --ref <branch> -f bench=true` (the `bench` job packages, runs and uploads `bench-win32` / `bench-linux`); the harness's Windows path is unit-tested only until that run. Scale caveat: driller/app is 471 files / ~123k lines, below AD-15's 1,000–1,300-file target; point `BENCH_REPO` at a larger repository to test the 3-minute budget at scale. `[2026-11-27]` **macOS run (Apple silicon), 3 samples each, driller/app at 481 files / 162,806 lines, 7,212 Nodes / 36,700 edges:** packaged build: start → landing 328 ms median (2.25 s worst, the first launch); open → "Indexing…" 23 ms (≤ 5 s, within); cold index 6.12 s (≤ 180 s, within); Code Map fetch 4.11 s; open → first map card 10.8 s; **warm re-index after a one-file edit 6.16 s, over its 5 s budget**. The dev app gave the same index times (cold 6.13 s, warm 6.13 s). The warm re-index is barely faster than the cold one, and the cost is the backend's: driller sends the same single `index_repository` call either way (`mcp-client.ts`), and codebase-memory-mcp 0.10.8 run directly (`cli index_repository`, fresh clone and cache) took 6.0 s cold and 5.7 s after a one-file edit. Even its `fast` mode takes 5.6 s (`W-150`), so most of the time looks like a fixed per-call cost rather than work in proportion to the change. `[2026-12-05]` **Decided (founder):** the warm re-index budget is now 7 s (`e2e/bench.ts`, arc42 AD-15, PRD NFR1), so both macOS builds are within budget; no upstream request for an incremental index. `[2026-12-15]` **Linux run (CI `bench`, ubuntu-latest x64, packaged build), 3 samples, driller/app at 6b3fdef, 486 files / 163,097 lines, 7,239 Nodes / 36,794 edges:** start → landing 389 ms median (1.88 s worst, the first launch); open → "Indexing…" 41 ms (2.9 s worst, ≤ 5 s, within); cold index 6.88 s (10.2 s worst, ≤ 180 s, within); Code Map fetch 3.75 s; open → first map card 14.2 s; **warm re-index 6.97 s median, 10.1 s worst: over its 7 s budget**, which is judged by the worst sample. Five of the six warm re-indexes took 6.93–7.15 s; the 10.1 s one came in sample 2, whose cold index was also the slow one (10.2 s against 6.8–6.9 s), so it looks like a slow moment on the shared runner, and the median sits at the budget's edge. **Windows: not measured.** Every sample failed before the app started: `git clone` reported "unable to access '\\.\nul'", because the harness pointed `GIT_CONFIG_GLOBAL` at `os.devNull`, which Git for Windows cannot open as a config file. Fixed the same day (fd23ada: `isolatedGitEnv()` in `e2e/fixtureProject.ts` points it at a checked-in empty `e2e/empty.gitconfig`); the Windows run is owed again. `[2026-12-15]` **Rerun on both platforms (CI run 49581792044, packaged builds, 3 samples each, driller/app at c81b253, 487 files / 163,132 lines, 7,241 Nodes):** the fix worked and Windows ran. **Windows x64:** start → landing 401 ms median (1.76 s worst, the first launch); open → "Indexing…" 31 ms (204 ms worst, within); cold index 9.53 s (16.1 s worst, the first sample; within); Code Map fetch 5.45 s; open → first map card 15.8 s (22.3 s worst); **warm re-index 9.77 s median, 9.87 s worst: over the 7 s budget in every sample** (9.74–9.87 s), so not runner noise. **Linux x64 again:** cold index 6.72 s (7.24 s worst); Code Map fetch 3.71 s; open → first map card 10.9 s; warm re-index 6.88 s median, **7.02 s worst, over by 20 ms**; the earlier run's 10.1 s outlier did not recur. So every platform has now run: the warm re-index is within 7 s on macOS, at the edge on Linux, and about 40% over on Windows, and as on macOS the time is the backend's single `index_repository` call. | P4 · 0·0·0 | L | needs a founder decision: the warm re-index budget against Windows' 9.8 s and Linux's 7.0 s |
| **W-163** | Owed in-app check (P2-9): every matrix row; both screens at 80% and 200%; Ctrl+Plus and the numpad keys on Windows/Linux; Ctrl+wheel and pinch staying within the clamp; Cmd+O with no window open on macOS. *(was p2-9a)* `[2026-11-20]` Not run: Ctrl+Plus and the numpad keys are Windows/Linux paths, and Cmd+O with no window needs the only window closed, which ends an e2e journey. The 640 × 480 clamp runs live in the smoke journey. `[2026-11-24]` **macOS run live, all as expected:** Cmd+= / Cmd+- stop at 200% and 80% on both the map and the landing; Cmd+Plus and Cmd+0; Ctrl+scroll steps the app zoom within the same clamp; a trackpad pinch zooms only the map, never the app; Cmd+O with the window closed opens one with the folder picker; the zoom is saved (`zoomFactor` 1.25). Left: Ctrl+Plus and the numpad keys on Windows and Linux. | P3 · 0·0·1 | S | needs a run on Windows and Linux |

## Tier index

| Tier | Count | IDs |
| --- | --- | --- |
| **P0** | 0 | — |
| **P1** | 0 | — |
| **P2** | 0 | — |
| **P3** | 1 | `W-163` |
| **P4** | 1 | `W-155` |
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
