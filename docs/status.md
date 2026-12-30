# Build status: driller

> What is actually built, what is open, and what has only been claimed rather
> than verified — each row with the date of its evidence. This is the repo's
> single authority on build status; [agent.md](agent.md) points here rather than
> carrying its own copy, and nothing else in `docs/` should assert that a
> capability shipped.
>
> Companion to [deferred-work.md](deferred-work.md), the ranked backlog of what
> is still owed, and [closed-work.md](closed-work.md), the archive of what is
> done. Requirements live in [prd.md](prd.md), architecture in
> [arc42.md](arc42.md); see [README.md](README.md) for how the set fits together.

## How to read this

A state is a claim about *the evidence*, not a promise about behaviour:

- **Shipped** — in the tree, with automated tests, and exercised live at least
  once on a real repository.
- **Shipped, live unverified** — in the tree with automated tests, but no
  recorded run against a real repository or real external service.
- **Open** — known to be incomplete or wrong, deliberately, with the
  [deferred-work.md](deferred-work.md) item that owns it.
- **Not built** — decided against or deferred for v1; not a gap to quietly fill.

When records disagree, prefer in this order: the current implementation plus its
verification; the newest commit; a founder decision for unresolved intent; older
summaries last. A green test suite does not establish usefulness, and neither
does a state in this table.

## Last verified

Measured, not carried forward from an earlier record. Each row is dated.

| Check | Result |
| --- | --- |
| `npm test` | **3,428 tests across 865 suites, 0 failures**, Node 25 (2026-12-30, branch `claude/w186-package-calls-d4f141` on main `f604935`, `W-186`). CI also runs the Node 22.x and `.nvmrc` (24) legs. |
| `npm run lint` | Clean (2026-12-30). |
| `npm run typecheck` | Clean across all five workspaces plus `e2e` and `architecture` (2026-12-30). |
| `npm run e2e` | **Every journey passed** (2026-11-24): all 15 on the dev app, and the 13 that run on a packaged build against a copy outside the repository. `p1-5-6` and `p5-a` need the dev app. `[2026-11-27]` Four new journeys (`w148`, `w085`, `w026`, `w039`) passed on the dev app, and `w026` on a packaged build; the other three use dev-only hooks, so they need the dev app too. `[2026-12-29]` `w184` passed on the dev app, twice in a row, with `skill` alongside it. `[2026-12-29]` `w185` (`W-185`) passed on the dev app. `[2026-12-30]` With main (`W-184`) merged into `W-185`'s branch, `w184` and `w185` passed in one run on the dev app. `[2026-12-30]` `w186` (`W-186`) passed on the dev app, with `w184` and `w185` in the same run. Run with no `codebase-memory-mcp` alive, which the preflight requires. |

## Capabilities

| Capability | State | Evidence |
| --- | --- | --- |
| **Open a project and explore its Code Map** (FR1–FR6, FR10, FR16, FR17) | Shipped | Folder and recent-project entry, indexing progress, explicit degraded states, retry and close-project recovery. Live 2026-10-13 and 2026-09-26. `[2026-11-23]` A summary that could not be generated says why on its card and in Node Detail, instead of reading "pending" (`W-039`; live 2026-11-27). `[2026-12-29]` Class methods are Nodes, named `Type.method` everywhere but the card, with what their type implements (`W-184`; live 2026-12-29). A first-ever open is judged against every project opened, not only the ten Recent ones (`W-085`; live 2026-11-27). `[2026-12-29]` Vendored code (`third_party/`, `extern/`, `deps/`, `*.min.js` and the like) is off the map, Path Trace and the metrics, except the functions project code calls, which stay as cards marked "Third-party implementation" with nothing below them, no summary and no signals; a caller's Node detail lists them (`W-185`; live 2026-12-29). `[2026-12-30]` Calls into packages leave no trace in the index, so Node detail lists the names a JavaScript or TypeScript Node uses from them, read from its file's imports and labelled so, or says why they could not be read (`W-186`; live 2026-12-30). Other languages are not read (`W-187`). |
| **See where the risk is** (FR7–FR9) | Shipped | Deterministic complexity, hotspot and bounded blast-radius signals; LCOV gaps and function hits; separate AI judgments; opt-in bot findings. Pairwise co-change added 2026-10-22 (`6f44910`, `52b6802`) as a sixth deterministic signal. |
| **Audit a PR before merging** (FR11, FR12) | Shipped | Local-git diff scope, changed and affected rows, contract dependents, sortable metrics table. Checkout-move detection added 2026-10-15 (`1e1af7e`). |
| **Audit an entire codebase** (FR13) | Shipped | Directory-grouped, risk-ranked cards on their own surface, not a tinted canvas. |
| **Let agents query what humans see** (FR14, FR15) | Shipped | Six MCP tools — entry candidates is the sixth, with relations capped at 50 plus a total (disclosed, not parity drift). AD-24 listener-liveness monitoring is in. `[2026-12-30]` MCP server 1.24.0: a Node carries `packageUses`, or `packageUsesUnread` when its file could not be read (`W-186`). `[2026-12-29]` MCP server 1.23.0: a third-party Node carries `thirdParty` and summaryStatus `'third-party'`, a caller `thirdPartyCalls` (`W-185`). `[2026-12-29]` MCP server 1.22.0: a method's `displayName` (`Type.method`) and `memberOf` on `lookup_node`, `trace_path` and `list_entry_candidates` (`W-184`). `[2026-12-05]` MCP server 1.21.0: a cloud call's `summaryFailure` reason is a sentence (`W-180`). `[2026-11-23]` MCP server 1.20.0: every reply also carries its result as `structuredContent`; `get_coverage_summary` pages its gap files (500 a reply); the listener answers at most 16 requests at once and refuses the rest with HTTP 429. |
| **Indexing-scope sections** | Shipped | Section-local map and operations, outgoing cross-section awareness, remembered section. |
| **Revealed view / progressive exploration** | Shipped | Heuristic entry candidates, layered drill-down, history, persistent pins, shared-reach relations. Harness and fixture files excluded as roots (`102eaa8`). |
| **Full map laid out by the call graph** | Shipped | `ba062d8` (2026-10-20). `communities.ts` partitions Nodes by who calls whom; `communityLayout.ts` draws each community as its own block by hop depth. Renderer-local only — a community id never reaches a Graph Service call (AD-2). Below 40 connected Nodes the map is not partitioned. Dogfooded on driller/app 2026-10-25: 34 communities over 1,279 Nodes, summing exactly. Readability of the result was `W-023` and `W-025`, both closed: the collapsed overview reads at fit and has 23 link crossings (2026-11-20). |
| **Collapsed community cards** | Shipped | `72f72af` (2026-10-21). One card per community with counts, cohesion as two real counts and "↗ N out"; a Grouped / All Nodes toggle, pooled islands, generated names. Known limit by design: a link edge draws only between two *collapsed* cards. Verified live 2026-10-25. |
| **Local model download gating** | Shipped | `f3a9c69` (2026-10-18). Cloud never downloads the local model; e2e asserts no Hugging Face host is contacted. |
| **Node 24 LTS / engines** | Shipped | `17836f3` (2026-10-18). `.nvmrc` 24; `engines.node` `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`; CI gates on 22.x and the `.nvmrc` 24 leg. |
| **Verification suite** | Shipped | 3,274 unit and DOM tests across 831 suites, clean typecheck and lint (2026-11-27). DOM test waits stretch with machine load, within the runner's per-test limit (`W-172`). All 15 Electron e2e journeys passed on the dev app on 2026-11-24, and the 13 that can run on a packaged build passed there too. Running the leg still needs every `codebase-memory-mcp` stopped first (`W-086`, by decision). |
| **Section-switch latency** | Shipped, live unverified | `9406588` (2026-10-18) serves a same-generation request from the raw cache; the bench reports ~11 ms at 2k Nodes and ~59 ms at 10k. The ~5 s switch recorded on driller/app 2026-10-13 has not been re-measured live. |
| **Cloud backend path** | Shipped, live 2026-12-14 | Key handling (AD-4) and switch-failure messaging are in and tested. `[2026-12-05]` Run live with the founder's key: saving, removing and re-saving it (encrypted at rest, gone on removal) and the paused notice all passed (`W-162`, closed). `[2026-12-14]` Real paid summaries and AI judgments for all 7 fixture Nodes (`W-153`, closed). The first attempts were refused for lack of API credit; the cards showed the raw API error, which now reads as a sentence (`W-180`, closed). Choosing Cloud now discloses that each function's source goes to Anthropic's API, before the switch and for as long as it is chosen (`W-049`, 2026-11-13). `[2026-11-27]` Cloud summary and judgment calls turn thinking off, so their small token cap cannot be spent thinking with no answer left (`W-176`; tested against a stand-in API, not a paid call). |
| **PR-bot ingestion (CodeRabbit, Qodo)** | Shipped, live unverified | The FR9 path exists; no recorded installed-bot run. Its only P0, `W-001`, closed 2026-11-17: PR-Agent's review no longer goes into the repository. |
| **Packaged build** | Shipped, both paths run live | `W-164` closed 2026-11-15, and run live on 2026-11-16 from a copy of a packaged build of `28fed23` outside the repo (a build left in `apps/desktop/out/` resolves into the repo's own `node_modules` and proves nothing). With a CBM already running, which is this machine's normal state: the packaged Graph Service spawned the bundled binary from `app.asar.unpacked`, the running daemon refused it with the same-version build conflict, driller attached (`W-083`), and `my-cafe-preorder/api` opened to a Code Map. `[2026-11-20]` And the other path: a package of `7499471`, copied outside the repo, with no CBM running — its bundled binary started its own daemon and index worker and served the map (`W-168`, closed; e2e journeys now run against a packaged build with `E2E_APP`). The binary is the build machine's own architecture — `W-169`. `[2026-11-24]` The 13 e2e journeys that run on a packaged build all passed against a copy of one outside the repository. |
| **PR size for one review** (FR11) | Shipped | `[2026-11-23]` Under the diff's change count, PR Review Mode gives the change's size in changed Nodes and files, and past 25 Nodes or 15 files suggests opening the PR and putting further changes in the next one (`W-149`; the thresholds are stated defaults). Live 2026-11-24 (e2e `nov23`). |
| **Export the Code Map as Markdown** | Shipped | `[2026-11-23]` File ▸ Export Code Map as Markdown… saves the whole-scope map, with summaries and who calls whom, to a file the user chooses (`driller-map.md` in the project offered first). The text is deterministic and carries no timestamp, so a committed copy diffs only real change (`W-148`). Live 2026-11-27 on the dev app: e2e journey `w148` runs the menu item and answers the save dialog through dev-only hooks (`main/e2e-hooks.ts`), so it cannot run on a packaged build. |
| **Local usage log** (SM-1, SM-2) | Shipped | `[2026-11-23]` Off until switched on in Settings. Then it records, on this computer only, each launch and each stretch in PR Review Mode of 10 s or more, and shows opens over 7 and 30 days and the month's reviews with their median. Clearable; nothing is sent (`W-151`, AD-21). Live 2026-11-24 (e2e `nov23`). |

## Open and unverified

Every row here is owned by an item in [deferred-work.md](deferred-work.md); this
section says what it means for the build, not what to do about it.

- ~~**One P0, open since September.**~~ **Closed 2026-11-17** (`W-001`). Qodo
  ingestion no longer writes into or deletes from the user's repository:
  PR-Agent's review goes to a temp directory driller owns
  (`LOCAL__REVIEW_PATH`). Pinned by tests against a real git repo; not yet run
  against a real PR-Agent install. No P0 is open.
- ~~**A held answer goes quietly out of date.**~~ **Closed 2026-11-10.** All
  four were the same promise broken four ways, and all four are now shut: the
  renderer is generation-checked (`W-004`, completing the service-side work of
  2026-10-25), and judgment progress (`W-003`) and staleness (`W-005`,
  `W-002`) are both patched in place as they arrive. Winston's original
  item — "generation-checked across every operation *and every outgoing UI
  result, renderer included*" — is met.
- ~~**PR Review reads 0 changed Nodes for a subfolder of its git repository.**~~
  **Closed 2026-11-13** (`W-012`): the diff now names files from the opened
  folder, so a project opened inside a monorepo diffs like one at its root.
  No P1 remains open.
- ~~**The only overview driller offers cannot be read at fit**~~ **Closed
  2026-11-18** (`W-023`): collapsed community cards get their own gaps and a
  16:9 shelf. And the edge-crossing win is back, stable (`W-025`, closed
  2026-11-20): seated over its real shelves, the overview of driller's own map
  has 23 link crossings, against 121 before and 388 unseated.
- **The accessibility pass over the review journey is owed** (`W-152`). NFR5's
  two floors hold — nothing distinguished by colour alone, a keyboard path
  exists. Real speech output, focus under clustering and culling, and zoom have
  not been checked live; live-region text and fixture assertions do not
  establish that the spoken experience is understandable.
- **AD-15 performance budgets: measured on all three platforms** (`W-155`,
  closed 2026-12-15). `npm run e2e -- --bench` on packaged builds of
  driller/app (~485 files): cold index 6.12 s on macOS, 6.72 s on Linux,
  9.53 s on Windows (budget 180 s); warm re-index after a one-file edit
  6.16 s, 6.88 s and 9.77 s (worst 9.87 s). The warm cost is
  codebase-memory-mcp's own index call, so its budget was raised from 5 s to
  7 s (2026-12-05) and then to 10 s (2026-12-15, founder). driller/app is
  still below AD-15's 1,000-file scale, so the 3-minute budget is untested
  at that size.
- ~~**Node records are never pruned, and `diagnostic.log` has no rotation or
  size cap.**~~ **Closed** (`W-090`, 2026-11-18; `W-096`, 2026-11-21): records of
  Nodes the backend no longer has are pruned, and the log is size-capped with
  one rotated file.
- **Light mode is not designed.** `[2026-11-17]` Dark mode is the only
  designed target today. This was written into DESIGN.md as a rule; it is a
  state of the work, so it lives here.

## What the record itself cannot tell you

Two gaps are about *knowing* rather than *doing*, and both keep costing
measurement:

1. **Nothing watches whether the e2e leg has been *run*.** The narrower
   problem is fixed: a guard in `e2e/harness.test.ts` now derives the plain-edge
   token from `styles.css`, so a journey assertion cannot drift from the
   stylesheet unnoticed again (`W-126`, closed 2026-11-09). What remains is that
   the leg's last green run — every journey, on 2026-11-24 — is recorded only in
   this file's *Last verified* table. It runs only by hand, and only once every
   `codebase-memory-mcp` is stopped.
2. **Owed live checks are registered in the backlog itself.** The old
   pointer to a `live-ui-test-tracker.md` that never existed is gone (`W-132`,
   closed 2026-11-23): an owed run is a row under *Needs a run, not a reader*
   in [deferred-work.md](deferred-work.md), and an e2e `--report` line is
   copied into that row, or into its closing row in
   [closed-work.md](closed-work.md).

## Not built, deliberately

Decided against, not deferred, each with what would re-open it.

- **Progressive / partial-index rendering for an oversized repo.** A
  too-large-to-index project fails whole, with an honest timeout, error and
  Retry, not a partial map. arc42 §11 retains all-or-nothing structural
  indexing, and PRD UJ-2 no longer promises progressive indexing (`W-134`,
  closed). `[2026-12-05]` Dropped (`W-150`): codebase-memory-mcp 0.10.8 returns
  no partial or streamed index, and its quicker `fast` mode, timed on
  driller/app, gives a first map only 0.4 s sooner with less than half the
  Nodes. Re-opens if the backend gains a partial index, or for a repository
  where a full index takes minutes.
- **An IPC channel for `lookup_node` and `get_coverage_summary`.** `[2026-11-23]`
  Dropped (`W-073`): the renderer would never call it. The human UI gets the
  same facts from the map fetch and the `indexed` status, and parity rests on
  shared derivation, pinned by `live-node.test.ts`.
- **Outer per-job retry around summary generation.** `p-retry` was planned in an
  early draft and never built; SDK-level retry is all there is (AD-8).
- **Revealed as the default Code Map view.** `[2026-10-22]` Proposed when Full's
  card positions carried no meaning. That premise is gone — Full is laid out by
  the call graph and opens on community cards — so the default it would have
  replaced no longer exists. Re-opens if Full stops working as an overview.
- **A cycle / recursion risk signal.** `[2026-10-25]` The backend carries the
  data; it does not survive being measured on driller/app's 2,870 functions. All
  37 CALLS self-edges come from the weakest resolver at 0.50 confidence, so the
  call graph holds no trustworthy 2-cycle; `recursive` (68) contradicts the
  AST-derived `self_recursive` (25) by exactly those artifacts;
  `unguarded_recursion` (11) flags structural recursion with explicit base cases,
  8 of the 11 test helpers or tree walkers; `transitive_loop_depth` saturates
  because it is a reachability maximum not gated on the callee being in a loop
  (24 of the 25 at depth 10 are harnesses whose own `loop_depth` is 0); and
  genuine non-test self-recursion is three functions out of 2,870, all
  deliberate. A signal here would paint a warning on safe code — the same
  fabricated alarm this project has removed twice. Re-opens if the backend
  resolves self-calls with a real strategy, or `unguarded_recursion`
  distinguishes a missing base case from a missing depth counter.
- **shadcn/ui.** Never adopted, and dropped from AD-3 on 2026-11-17 (`W-135`). The
  renderer is plain React styled by hand-written CSS tokenized from DESIGN.md.
- **Ollama as a local backend.** Planned in AD-18 as a secondary opt-in, never
  built, and dropped on 2026-11-17 (`W-135`). Local inference is `node-llama-cpp`
  only.

## Whether driller works as a product

Everything above is whether driller works as *software*. The product bar is
separate and unmet: a supervising engineer must reach a sound approve-or-reject
decision at least as quickly and as confidently as with their prior diff
workflow. Daily founder use, that speed-and-confidence comparison, and
independent organic adoption are jointly required. A passing test suite cannot
establish any of them.

`[2026-11-23]` One part can now be measured. The local usage log (`W-151`),
once switched on, counts how often driller is opened (SM-1) and how long each
stretch in PR Review Mode takes (the speed half of SM-2), on the user's machine
only. Nothing measures confidence, the prior diff-reading baseline, or adoption
beyond the founder (SM-3), and the log measures nothing until someone switches
it on and uses driller for real.

There is also a standing interpretation hazard: a trace shows structural
evidence *within the indexed scope*. A best-effort, section-bounded index cannot
prove the absence of a path to a sensitive boundary, and the reference review
journey should not be read as if it could.

## Keeping this current

Update this file in the same change as the work it describes, the way
[prd.md](prd.md) and [arc42.md](arc42.md) are updated. Prefer demoting a row to
*live unverified* over deleting it: "we never checked" is information. Date every
claim — a state with no date behind it is the drift this file exists to prevent.
Per-change detail below this level lives in the git history, not in a tracker.
