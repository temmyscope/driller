# Closed work

> An archive, not a planning surface. Everything driller has finished, and the
> handful of rules that finishing it taught. Read it to answer "was this already
> dealt with?" or "why is it like this?" — never to decide what to do next, which
> is [deferred-work.md](deferred-work.md)'s job, or what is true now, which is
> [status.md](status.md)'s.

The founder's standing ruling is that nothing is ever dropped. This file is how
that holds without the backlog carrying its own history: a closed item keeps its
identifier and its one-line record here, and stops competing for attention there.

**Nothing is added here except on closure.** If a row needs an argument rather
than a fact, it is not closed yet.

## Rules this project earned the hard way

These are the only part of this file that constrains new work, which is why they
are at the top. Each cost real debugging.

1. **A layout *shape* decision may never read a measurement.** `[2026-10-25]`
   `wrapToSquare` derived its wrap point from measured card pitches, so one
   measurement arriving in a different batch reshaped every block and changed
   every cluster id the canvas derives from card positions — the map silently
   rearranging itself, red on Linux CI, not reproducible on macOS. Shape
   decisions (where to wrap, what order to seat in) may read the structure and
   the card count; only final placement may read a measured size. Fixed in
   `92b2526`. `W-075` is the one place that still breaks this.
2. **Before blaming a change, push the revert and see whether CI notices.**
   `[2026-10-25]` A CI-only failure was diagnosed twice as a layout bug and two
   measured improvements were reverted for it. With the revert on `origin/main`
   CI failed identically. The cause was `FIND`, a `waitFor` budget that stayed
   flat while the budget beside it doubled for CI. Fixed in `4a1c48b`, then
   `e5baf13` for the sixteen other files with the same shape; confirmed green on
   `1148e5c`, 2026-10-26.
3. **For a transformed SVG label, the DOM's geometry is not evidence about what
   is painted.** `[2026-10-25]` Edge labels were painted full-size over specks
   below the LOD threshold while the DOM reported them 2px tall and
   `elementFromPoint` returned the empty pane over them. Both measurements said
   nothing was there. Hiding the element and re-capturing is what proved
   otherwise. Fixed in `78be46e`.
4. **A test should establish its premise, not assume it.** `[2026-10-25]`
   `CodeMap.sections.dom.test.tsx` picked a Node it *assumed* the first fit would
   cull, which tied it to one seating and cost three wrong diagnoses — because it
   times out rather than failing an assertion. It now picks a Node the fit
   actually culled. `W-081` is the sweep for the same shape elsewhere.
5. **A guard calibrated against a synthetic worst case is not calibrated.**
   `[2026-10-25]` `MIN_ZOOM_REAL` was a flat 0.1, set when driller's own map was
   ~155 Nodes. At 1,279 Nodes `fitView` was clamped, framed a sliver, and culling
   removed the rest — 1,251 Nodes represented by nothing — while the 10,000-Node
   dev fixture was never affected, because it had its own looser constant. Fixed
   in `eb9de68` and `ddb8340`.

## Closed by dogfooding driller on itself, 2026-10-25

One session on driller/app's own 1,279-Node map, which found and mostly fixed a
cluster of readability defects no test had reached. Kept because the measurements
are the baseline any further layout work argues against.

| What it was | Closed by |
| --- | --- |
| Plain edges could not be followed by eye; `--border-strong` was 1.72:1 on `--bg`, *dimmer* than React Flow's own default | `028b4fa` — `--border-control` at 3.16:1, with `contrast.test.ts` now reading the stroke off the rule so a restyle cannot quietly return to a decorative token |
| 425 edge crossings over 33 cards and 56 links — about fifteen per link, so no relation could be followed | `bc2adc4` (`relaxBlockSlots`): **425 → 69**, total link length −49%. Debt paid in `a87e057` at a stated price: seating moved to a nominal grid, which keeps 222 of the win. `W-025` is the rest |
| The Full map came out 2.62:1 taller than wide; one community's block was 1,800 × 22,412 and 72% of the layout height | `7763208` (`wrapToSquare`): **2.62:1 → 1.40:1**, packing 27% → 56%, worst block 12.5:1 → 0.8:1 |
| 11 of 34 community cards were named after an incidental helper — the three largest read `formatCount`, `isTestNode`, `jsonToolResult` | `c3b858b` — the modal test falls to the deepest common ancestor directory, and the fallback ranks by net outflow rather than in-degree. The community *id* is unchanged, so no frozen snapshot moved |
| All Nodes drew one cluster bubble for 28 Nodes while the panel read "Showing all 1279 Nodes" | `eb9de68` (the min-zoom guard) and `ddb8340` (All Nodes opens on the largest community at a readable zoom, and says so) |
| Edge labels stayed readable-size below the LOD threshold, painting over collapsed specks | `78be46e` — `edgeLabelsReadable` reuses the LOD threshold, so one idea of "too far out to read" governs cards and labels together |
| Switching Grouped → All Nodes did not re-fit the viewport | `ddb8340` — `pendingAllNodesOpenRef` places the view on every switch into All Nodes. The reverse direction is still unplaced — `W-026` |

## Former ranked entries

The P0–P5 backlog as it stood from 2026-09-23. Every one of these is closed; the
two that were not are now `W-146` (the release pipeline) and `W-001`'s remaining
holes. The specs cited no longer exist — the planning corpus was removed in
`b604a68` and `db40a6b` — so the commit is the record.

| Was | What it was | Closed by |
| --- | --- | --- |
| `P0-1` | UJ-1 unwalkable — Node Detail unreachable from any Node | `cc32ce7`, 2026-09-24 |
| `P0-2` | UJ-2 unwalkable — Health Audit rendered identically to Code Map | `36452db` + `f42643e` + `058bf63`, 2026-09-24 |
| `P0-3` | Unrecoverable session — any non-`indexed` status tore the map down | 2026-09-24 |
| `P0-4` | The agent surface lied — `lookup_node` served a fetch-time snapshot | `149000a`, 2026-09-24 |
| `P0-5` | Blast Radius was the same number for every Node (unbounded BFS) | 2026-09-25 |
| `P0-6` | driller deleted the user's `review.md` | `cc32ce7`, 2026-09-24 |
| `P1-1` | The severe (red) deterministic signal could never render | 2026-09-25 |
| `P1-2` | A summary could only be regenerated if already flagged stale | `e80cf93`, 2026-09-25 |
| `P1-3` | "Retry" under *Model unavailable* silently re-indexed the repository | `e80cf93`, 2026-09-25 |
| `P1-4` | Errors raised while a project was loaded rendered nowhere | via P0-3, 2026-09-24 |
| `P1-5` | Path Trace vanished in exactly the PR Review states that need it | 2026-09-25 |
| `P1-6` | A PR Review notice blanked map, trace and history together | 2026-09-25 |
| `P1-7` | No shared Actionable Notice shape; warning vs error by hue alone | 2026-09-25 |
| `P1-8` | No way to leave a loaded project without quitting | via P0-3 + P2-9 |
| `P2-1` | Indexing scope could not be applied without quitting | `8d765ef`, 2026-09-25 |
| `P2-2` | The mode switcher was live before any project was open | 2026-09-25 |
| `P2-3` | The pre-load screen lacked the loaded view's chrome | 2026-09-25 |
| `P2-4` | "Called by"/"calls" only re-centred instead of showing a trace | `bf4d6b3`, 2026-09-25 |
| `P2-5` | The empty-map state was a dead end | 2026-09-25 |
| `P2-6` | A stored cloud API key could never be removed | 2026-09-25 |
| `P2-7` | One Escape closed two layers | `dec9007`, 2026-09-26 |
| `P2-8` | Source and Node Detail had no click-outside, focus trap or restore | `dec9007`, 2026-09-26 |
| `P2-9` | px typography dropped OS/browser text-zoom respect | 2026-09-26 (founder: keep px, guarantee zoom) |
| `P2-10` | AD-4: the decrypted cloud key crossed IPC in plaintext | 2026-09-26 (founder: amend AD-4, harden the hop) |
| `P2-11` | The Settings mockup composition was never implemented | 2026-09-26 |
| `P2-12` | The Node Detail mockup composition was never implemented | 2026-09-26 |
| `P3-1` | arc42 documented six things that do not exist in the code | 2026-09-26 |
| `P3-2` | Four shipped mechanisms appeared nowhere in arc42 | 2026-09-26 |
| `P3-3` | arc42 §11 risk-register staleness | 2026-09-26 |
| `P3-4` | DESIGN.md was wrong where the code was right (glyphs, pill shell) | 2026-09-26 |
| `P3-5` | A failed backend switch showed a Retry that re-read config | `793cf14`, 2026-09-26 |
| `P3-6` | The "cloud selected, no key" notice rendered on the wrong surface | `793cf14`, 2026-09-26 |
| `P3-7` | The external-editor control lacked its non-parity copy | via P2-11, 2026-09-26 |
| `P3-8` | Path Trace's `trace>` prompt and block cursor were never built | 2026-09-26 |
| `P3-9` | Health Audit's clean-repo "healthy" state was unreachable | `f42643e`, 2026-09-24 |
| `P3-10` | The sync-status footer was never built | 2026-09-26 |
| `P3-11` | `changed-source` edge highlight missed Nodes inside a cluster | 2026-09-26 |
| `P3-12` | A changed + keyboard-focused Node stacked three accent treatments | 2026-09-26 |
| `P3-13` | `--border` hairline contrast sat under WCAG 1.4.11's 3:1 | 2026-09-26 |
| `P3-14` | The 237 legacy per-story findings were never scored | 2026-11-08, the dedicated scoring pass — 90 were already closed and never marked; the other 147 are in [deferred-work.md](deferred-work.md) |
| `P4-1` | No app icon existed anywhere in the repo | 2026-10-06, founder-supplied mark |
| `P4-2` | Were Module/Type/Interface useful as first-class map Nodes? | all phases 2026-09-27 |
| `P4-3` | The PR Review metrics table | all phases 2026-10-01 |
| `P4-4` | Indexing-scope folders as navigable top-bar sections | all phases 2026-10-04 |
| `P4-6` | AD-13: five operation shapes across three packages | 2026-09-27 |
| `P4-7` | Progressive entry-point drill-down reveal | all phases 2026-10-05 |
| `P4-8` | Test infrastructure, from zero | 2,631 tests across 634 suites, plus `.github/workflows/ci.yml` |
| `P5` | The nine founder decisions of 2026-10 (P5-a…i) | all nine shipped 2026-10-15…2026-10-19 (`1e1af7e`, `9406588`, `f3a9c69`, `102eaa8`, `42943e7`, `17836f3`) |

## Closed 2026-11-12

| Was | What it was | | Closed by |
| --- | --- | --- | --- |
| `W-032` | Close project was renderer-only. main's `currentProjectPath` was set on open and never cleared, so a window refocus could still find HEAD moved and re-index a project nobody had open, and a key save or backend switch was still relayed as a re-kick for it; and nothing told the Graph Service, so a summary run in flight carried on through every remaining Node — one paid request each, under Cloud. | ✅ | A `project:close` channel. main forgets the project (`apps/desktop/main/project-close.ts`), which stops the HEAD check and both relays through the gates they already had, and posts `graphService:projectClosed`; the Graph Service bumps the generation, so every queued summary, judgment and staleness job stops through its own `isSuperseded()` check and the one request in flight finishes. Reopening generates again. The indexed map stays served to agents — that is `W-167`, a product call. 9 tests, the service half against the real `index.ts` with a held cloud summarizer; three mutations each fail. |
| `W-031` | `expandBlastRadius` is never cancelled when superseded, so rapid re-triggers "pile up abandoned BFS computations with no back-pressure". | **S** | Measured, and there is nothing to pile up. The computation is synchronous, so Node runs each one to completion before it reads the next message — no two ever overlap — and it is small: the unbounded hop BFS takes **0.6 ms at 1,300 Nodes and 4.2 ms at 10,000** (three edges per Node, 50 and 500 seeds alike), with adjacency built in 5–8 ms. Ten abandoned re-triggers cost about 40 ms at target scale. The request-id guard that discards the stale replies is the right amount of machinery. |

## Closed 2026-11-10

| Was | What it was | | Closed by |
| --- | --- | --- | --- |
| `W-004` | The renderer held its own nodes and edges and asked no generation stamp. `refreshCodeMap` deliberately keeps the previous index's data drawn while its own fetch is in flight (P0-3, for viewport and history continuity), but availability flipped to `live` the moment `indexed` arrived — so for the length of that fetch, ~3.7 s on the e2e fixture, the app dropped the "the map shows the last completed index" notice and re-enabled every Graph-Service-backed action while still drawing the generation before, against a map the service would refuse to answer about. `sessionView.ts`'s own doc comment already said `live` meant "the map reflects the latest completed index"; the code did not enforce it. | ✅ | `CodeMap` reports which `dataVersion` the drawn map was fetched for, `mapShowsPreviousIndex` is the predicate over that, and `deriveSessionView` keeps the session `refreshing` until the map catches up — so the existing notice and the existing action gating now cover the whole window, with no new copy and no contract change. The service side was closed 2026-10-25 (`584d7fa`, `41faa8c`); this is the renderer's half, and completes Winston's "generation-checked across every outgoing UI result, renderer included". 9 tests; reverting the wiring fails one, neutering the predicate fails two. |
| `W-005` | `detectStaleness` ran after every real fetch, wrote each verdict into the Node record and told nobody. `lookup_node` derives live from those records, so after a re-index the agent surface reported `stale: true` while the human's card showed no Staleness Indicator until the next fetch — the agent and the human disagreeing about one Node, in the direction where the human is the stale one. The failure FR15 exists to prevent. | ✅ | A `graphService:stalenessProgress` stream, built the whole way through: the pass batches its verdicts (through the now-generic `createProgressBatcher`), the Graph Service posts them behind the same generation guard the summary stream uses, main relays, preload bridges, and `CodeMap.tsx` patches the drawn Nodes and the open Node Detail panel. Only *changed* verdicts are reported — the same condition the write already used — so an unchanged pass posts nothing. 14 tests across both halves, driven against the real record store and real files; dropping the path filter fails one, dropping the report fails two. |
| `W-002` | The same gap stated from the renderer's side: nothing let an already-rendered Code Map pick up a `stale` change without a full refetch. | ✅ | The same channel. Closed with `W-005`, which is where the record of it lives. |



| Was | What it was | | Closed by |
| --- | --- | --- | --- |
| `W-003` | Nothing in the renderer subscribed to `llmJudgmentProgress`, although the channel was built end to end — so a Node whose judgment finished after its fetch carried no `'llm-judgment'` signal for the rest of the session. The Risk Overlay missed its callout and `riskCountForNode` undercounted, which is what Health Audit ranks and bands by, on the one surface a first-ever project open lands on. | ✅ | `CodeMap.tsx` patches each batch onto the already-rendered Nodes, the same shape `onSummaryProgress` has used since Story 1.5 Phase 2, including the open Node Detail panel's own copy. `applyLlmJudgment` (`riskSignals.tsx`) decides where the signal goes: after the deterministic signals and before the ingested findings, which is the order `buildRiskSignals` produces and `lookup_node` rebuilds — appending instead would have left the human UI and the agent surface ordering differently, the divergence P0-4 closed. 11 tests; dropping the path filter fails one, appending instead of ordering fails three. |

## Closed 2026-11-09

| Was | What it was | | Closed by |
| --- | --- | --- | --- |
| `W-114` | `formatHardwareAdvisory`'s switch had no arm for an unrecognised `reason`, and the relay's guard checked only the message `type` — so a reason outside the union rendered an empty advisory footer: a warning strip with nothing in it. | ✅ | Main now refuses to relay an advisory it cannot word (`apps/desktop/main/hardware-advisory.ts`, `toRelayableHardwareAdvisory`) and logs the drop; `HARDWARE_ADVISORY_REASONS` is the one runtime list, `satisfies`-checked against the union; the renderer's switch gained the house `never` arm. Six tests in `hardware-advisory.test.ts`; weakening the guard fails three of them. |
| `W-113` | `statusLineText`'s switch over `GraphServiceState` had no `default`, so an unrecognised state would render `undefined`. | **S** | The premise is wrong: `deriveSessionView` switches over the same union with the house `never` arm and **throws** (`apps/desktop/renderer/src/sessionView.ts:77`), and `App.tsx:932` calls it in the component body before any JSX renders. An unrecognised state is loud, not silent, and a `default` in `statusLineText` would be unreachable. |
| `W-115` | `formatDiffScopeNotice`'s switch had no `default`, so an unrecognised diff-scope status would leave the state stuck with no feedback. | **S** | Validated at the main boundary instead: `apps/desktop/main/code-map-reply.ts:528-532` checks the status against the three known notice values and turns anything else into `MALFORMED_DIFF_SCOPE`, counted as dropped. The renderer cannot be reached with an unrecognised status. |

| `W-126` | The `fix-7` e2e journey asserted `--border-strong` for the plain canvas edge while the stylesheet had repainted it `--border-control` on 2026-10-25, so the e2e leg could not go green — and nothing under `npm test` noticed, because the only check that reads that rule reads the stylesheet and never the journey. | ✅ | Journey updated at all three sites (the assertion, the step name, the file's own summary). The loop is closed from the other side too: `e2e/harness.test.ts`'s W-126 guard derives the expected token from `styles.css` and fails if either side moves — verified both ways by mutation. **The leg itself is still unrun** here: `decidePreflight` refuses while an ambient backend is alive (`W-086`). |

Closing those three emptied the *Switches with no exhaustiveness arm* group.
Its fourth member was misfiled — `W-116` is the "No project has finished
indexing yet." message conflating two states, which is a notice-precision
item — and moved to *Notices, affordances and recovery actions*.

## Closed per-story findings

The 90 of P3-14's 237 legacy findings that the 2026-11-08 scoring pass found
already closed and never marked — **38% of the bucket**. `✅` means fixed; **S**
means the premise is gone (the feature was replaced, or the decision was taken
the other way). The other 147 are open, and make up most of
[deferred-work.md](deferred-work.md).

| Was | What it was | | Closed by |
| --- | --- | --- | --- |
| `1-1d` | The Graph Service subprocess has no concept of which project it's servicing if a user opens a different project without quitting the app first. | ✅ | Project-scoped: `activeProject`/`activeProjectPath` are paired and committed on the index success branch — `services/graph-service/index.ts:313-321`; a request for another project is refused (`index.ts:789`, `index.ts:900`). |
| `1-2p1b` | Backend connection failures surface as the generic MCP-transport-level "Connection closed" rather than the backend's own more descriptive stderr… | ✅ | FIX-6, `45a4a92` — stderr is piped and the backend's own last line is folded into the error: `services/graph-service/mcp-client.ts:376,388` (`withBackendExplanation(error, stderr.lastLine())`), pinned by `mcp-client.index.test.ts:84,123`. |
| `1-2p2c` | This story's new logic (`formatCoverage`, `hasCoverageGap`, `fetchCoverage`'s three best-effort failure branches, the live-ticking `useEffect`) has… | ✅ | `formatCoverage` (and `hasCoverageGap` through it) pinned at `apps/desktop/renderer/src/statusLine.test.ts:107`; `fetchCoverage`'s failure branch at `services/graph-service/mcp-client.index.test.ts:212` (`coverage: undefined`). Residue: the ticking interval's cleanup is still only indirectly pinned. |
| `1-3p1a` | `fetchCodeMap`'s two `query_graph` calls fetch the entire node/edge set in one shot with no `LIMIT`/pagination, despite the backend's own tool… | **S** | Truncation is now detected and disclosed instead of paged: `queryGraphTruncation` — `services/graph-service/mcp-client.ts:946,967-978`. The backend exposes no offset to page with. Same finding the 2026-11-08 gap assessment sampled. |
| `1-3p2a` | The real `app` repo's own Code Map default view sits only ≈1.46x above `LOD_ZOOM_THRESHOLD` (measured `fitView` zoom ≈0.293 vs. | **S** | The fit-zoom-vs-one-threshold margin no longer governs the first view: `initialViewport` clamps the opening zoom to `minReadableZoom` so the first thing drawn is real cards (`apps/desktop/renderer/src/CodeMap.tsx:1372-1390`), and LOD now follows the live viewport (`liveLODView`, `CodeMap.tsx:905`; `CodeMap.lodBounds.test.ts`). |
| `1-3p2c` | No automated regression tests exist for `computeLOD`'s threshold/bucketing logic or `expandCluster`'s `CLUSTER_EXPAND_MAX` cap guard — both are pure… | ✅ | `computeLOD` pinned by `apps/desktop/renderer/src/CodeMap.lodBounds.test.ts:38-82` and `CodeMap.initialViewport.test.ts`; cluster expansion by `CodeMap.revealed.dom.test.tsx:1048`. Residue: the `CLUSTER_EXPAND_MAX` over-cap branch (`CodeMap.tsx:6639`) has no direct test. |
| `1-4a` | Only the first caller/callee is reachable via a Node's affordance — when a Node has 2+ callers or callees, there's no way to cycle to or pick the… | ✅ | P2-4, `bf4d6b3` — the pills now draw a 1-hop trace of every caller or callee: `neighborTrace` (`apps/desktop/renderer/src/CodeMap.tsx:1654`) with its own step panel (`neighborTraceHeading`, `CodeMap.tsx:1752`). |
| `1-4d` | No automated regression tests exist for `resolveEdgeClickTarget`, the adjacency map's caller/callee construction, `resolveZoomToRevealNode`'s… | ✅ | `edgeClickTarget` pinned at `apps/desktop/renderer/src/CodeMap.changedCluster.test.ts:306`; history append/forward-truncation/dedupe at `CodeMap.revealHistory.test.ts:96-125`; adjacency through `CodeMap.neighborTrace.test.ts`. Residue: `resolveZoomToRevealNode`'s halving-loop convergence rests on its own termination guard (`CodeMap.tsx:944`), untested. |
| `1-5p2d` | No lighter-weight, dedicated way to retry a failed local-model download beyond Phase 1's existing "restart the whole Graph Service" path (triggered… | ✅ | P1-3, `e80cf93` — a dedicated model retry exists end to end: `IpcChannels.modelRetry` (`packages/ipc-contracts/src/index.ts:1535`), `graphService:retryModel` (`:933`), handler at `apps/desktop/main/index.ts:1923-1928`, pinned by `services/graph-service/model-download-gating.test.ts:166`. |
| `1-6p1d` | No request-sequencing guard against rapid backend-toggle races in the Settings panel (an earlier in-flight `setActiveBackend`/`refetchConfig` can… | ✅ | P3-5, `793cf14` — each switch attempt carries a sequence number and a settle from anything but the newest is dropped: `apps/desktop/renderer/src/Settings.tsx:346-349,374-379,708`. |
| `1-6p1e` | The Settings overlay has no click-outside dismissal or focus trap (only the explicit × button and, after this round's fix, Escape close it) — focus… | ✅ | P2-8, `dec9007` — Settings goes through the shared modal layer (focus trap, scrim click, focus restore): `apps/desktop/renderer/src/Settings.tsx:58,1067` (`useModalLayer`). |
| `1-6p1h` | A successful key save followed by a failing `refetchConfig()` call shows an inconsistent error message ("Saved, but failed to refresh status")… | ✅ | That message no longer exists; the save path sets `idle` and refetches separately, so a refetch failure cannot overwrite the success — `apps/desktop/renderer/src/Settings.tsx:1254-1259`. |
| `1-6p2a` | After a backend switch, `CodeMap.tsx` doesn't re-fetch/re-classify already-rendered `'ready'` Nodes, so they keep showing stale (but not incorrect)… | ✅ | P0-4, `149000a` — a backend switch bumps `dataVersion` and refetches the loaded map through the same path as a scope save: `apps/desktop/renderer/src/sessionView.ts:198-216` (`applyBackendSwitchedToSessionMap` → `refetchLoadedMap`), wired at `App.tsx:444-449`. |
| `1-7a` | `services/graph-service/index.ts`'s index-request dedup guard (`if (event.data.path === activeIndexPath) return;` in the… | ✅ | Fixed 2026-09-23, `dcec63b` — `activeIndexInFlight` separates "an index is running" from "the last project indexed", so a repeat request for an already-indexed project is served: `services/graph-service/index.ts:260-276`. |
| `1-8p1d` | `sourceMtimeMs`/`sourceSize` describe the whole source file, while `sourceHash` describes only the Node's specific summarized line range — a… | ✅ | Story 1.8 Phase 2 implemented exactly the hybrid AD-7 specifies: mtime+size as the fast pre-check, the range hash as ground truth on any mismatch — `services/graph-service/summary-generator.ts:562-574`. |
| `1-9p1b` | `traceCallPath`'s BFS cycle-termination, fan-in dedup, and entry-resolution tie-break, plus the new request/settle concurrency plumbing in… | ✅ | The BFS is pinned in full — cycle termination, fan-in first-discovery, determinism: `packages/graph-contracts/src/pathTrace.test.ts:47,62,93,119`; main's request/settle concurrency (overlap, exit, timeout, late reply) by `apps/desktop/main/graph-service-requests.test.ts:302-336`. Residue: `resolveEntryNode`'s tie-break — see `W-123`. |
| `1-9p2a` | The `renderedNodes`/`renderedEdges` `useMemo` in `CodeMap.tsx` — the single rendering path for every Node/edge on every Code Map, used on every load… | ✅ | The highlight gate is pinned at the render path: `apps/desktop/renderer/src/CodeMap.sharedReach.test.ts:259`, `CodeMap.pathTraceSearch.test.ts`, and the DOM-level case in `CodeMap.sharedReach.dom.test.tsx:237`. |
| `1-9p2c` | No explicit "clear search" affordance exists once a search resolves (`found`/`no-path-found`/`error`) — the only way back to a plain map is… | ✅ | Dismiss exists as a shared control and resets the panel — `apps/desktop/renderer/src/pathTraceSteps.tsx:292-294` (and `CodeMap.tsx:1905`), pinned by `pathTraceSteps.test.ts`. Residue: the input still gives no cue that its text may no longer match the shown result. |
| `2-1p3b` | `.code-map__signal-chip` uses `white-space: nowrap` with no `max-width`, and `RiskSignal.value` renders as a raw, unformatted `number` — a Node with… | **S** | P5-f capped the card and made its text wrap: `max-width: 320px` plus `overflow-wrap: anywhere` — `apps/desktop/renderer/src/styles.css:1240-1248`. A long chip can no longer stretch a card past its neighbours; the chip's own `nowrap` (`:1562`) is now harmless. |
| `3-1p2b` | The changed-Node treatment reuses `var(--warning)` for both the border and the "Changed" badge — the same token already used elsewhere in the Code… | ✅ | The changed treatment is `--accent`, not `--warning`: `apps/desktop/renderer/src/styles.css:1288-1289`, with the rule's own comment naming the "means changed" token rather than `--risk-amber` (`:1279`). Closed by the terminal-native restyle and P3-11/P3-12. |
| `5-1p1c` | driller's first-ever network listener — its Origin/Host validation gate, `lookupNode`'s three-way result state, and the live-getter wiring to… | ✅ | All three are closed. The repo has a runner (2,631 tests); `lookupNode`'s three-way result and the live-getter are pinned by `services/graph-service/scoped-code-map.agent.test.ts:199,299,328,365` and `live-node.test.ts`; and Origin/Host validation is now SDK-maintained, imported from `@modelcontextprotocol/server` (`mcp-server.ts:55-62`), so an in-house fallthrough is no longer the mechanism. |
| `5-2b` | `docs/arc42.md` documents the Agent-Facing Query Surface and NFR4's "no silent failures" requirement in detail, but was not updated to mention the… | ✅ | P3-1 closed it: arc42 now documents the `McpServerStatusMessage` stream, its independence from `GraphServiceStatusMessage` and the forced-respawn recovery — `docs/arc42.md:138` and AD-24 (`:230`). |
| `4-1e` | Investigate a fundamentally different default disclosure strategy for the Code Map in Health Audit Mode (not PR Review Mode) — rather than… | ✅ | Built as P4-7, all phases 2026-10-05: entry-candidate ranking plus a layer-at-a-time reveal — `apps/desktop/renderer/src/revealView.ts`, `entryPins.ts`, `packages/graph-contracts/src/entryCandidates.ts`, with `CodeMap.revealed.dom.test.tsx` and `e2e/journeys/p4-7de.e2e.ts`. |
| `NONE-02` | Build the "PR Review metrics table" component (DESIGN.md `components.pr-review-metrics-table`, EXPERIENCE.md § Component Patterns) — a new, additive… | ✅ | Built as P4-3, all phases 2026-10-01 — `apps/desktop/renderer/src/prReviewMetrics.tsx`, pinned by `CodeMap.prReviewMetrics.test.ts` and `e2e/journeys/p4-3c.e2e.ts`. |
| `NONE-03` | Build Health Audit Mode's "cluster card" layout (DESIGN.md `components.health-cluster-card`, EXPERIENCE.md § Component Patterns) — replaces its… | ✅ | Built as P0-2a/2b, `36452db`/`f42643e` — `apps/desktop/renderer/src/healthAudit.tsx` with the cluster-card surface, pinned by `CodeMap.healthClusters.test.ts` and `CodeMap.healthAuditSurface.test.ts`. |
| `NONE-04` | `docs/arc42.md`'s Stack table claims the renderer uses "shadcn/ui" — confirmed false by a bmad-build investigation subagent (2026-09-23): no Radix… | ✅ | P3-1 corrected the Stack table — `docs/arc42.md:237` ("shadcn/ui is not used"); AD-3 keeps its original text with a dated 2026-09-26 note (`:209`) pending the founder's drop-or-build call (see `W-135`). |
| `RSa` | The restyle's font-size values are hardcoded `px` throughout (matching DESIGN.md's own typography tokens, which specify literal px), replacing the… | **S** | Founder ruling under P2-9 (2026-09-26): keep px, guarantee zoom instead. The explicit app-zoom menu with clamped, persisted steps is built — `apps/desktop/main/app-menu.ts:2-7`, `apps/desktop/main/ui-settings.ts`. |
| `RSb` | A Node that is simultaneously "changed" (PR Review Mode) and keyboard-focused stacks three same-colored `--accent` treatments (border, box-shadow… | ✅ | P3-12 — keyboard focus is now a `--text` outline offset 3px, distinct from the accent changed ring: `apps/desktop/renderer/src/styles.css` focus rules against `:1288-1289`. |
| `RSc` | PR Review Mode's new "edge leaving a changed Node" accent highlight (`code-map__edge--changed-source`) keys off `changedNodeIds.has(edge.source)`… | ✅ | P3-11 — edges leaving a changed Node inside a collapsed cluster are now drawn from/to the cluster: `changedClusterEdges` / `ClusterEdgeData` — `apps/desktop/renderer/src/CodeMap.tsx:2531-2548,2748`, pinned by `CodeMap.changedCluster.test.ts`. |
| `RSd` | `--border` (#1e2b26) against `--panel`/`--bg` computes to ~1.25–1.31:1, under WCAG 1.4.11's 3:1 non-text-contrast minimum for UI component boundaries… | ✅ | P3-13 — `--border-control: 50675c` (≥3.01:1 on every surface) now carries every control whose edge is its only cue: `apps/desktop/renderer/src/styles.css:43,302`, enforced by `contrast.test.ts`. |
| `NONE-05` | No way to leave a loaded project and return to Recent Projects/Open Folder without quitting and relaunching the app — `currentProjectPath`… | ✅ | P0-3 added a header Close project control (pinned by `App.modelBadge.dom.test.tsx:49`, `App.headMove.dom.test.tsx:67,121`) and P2-9 added File ▸ Open Folder… `Cmd+O` (`apps/desktop/main/app-menu.ts`). |
| `RSe` | The new Settings composition shown in `mockups/settings.html` (this pass's UX synthesis) was never actually implemented — the restyle spec… | ✅ | Built as P2-11, 2026-09-26 — the centred 640px modal with titlebar, divided groups, legends and hints, pinned by `apps/desktop/renderer/src/Settings.composition.test.ts`. |
| `RSf` | The new Node Detail composition shown in `mockups/node-detail.html` (this pass's UX synthesis) was never actually implemented — same "tokens only… | ✅ | Built as P2-12, 2026-09-26 — `apps/desktop/renderer/src/nodeDetail.tsx` with the mockup's head + Summary / Risk Overlay / Staleness / Location sections and a pinned View source footer. |
| `NONE-06` | Clicking a Node's "called by"/"calls" affordance only re-centers the map on the connected Node (FR-4's documented "Traverse by edge" behavior… | ✅ | Built as P2-4, `bf4d6b3` — `neighborTrace` (`apps/desktop/renderer/src/CodeMap.tsx:1654`) draws a 1-hop trace of every caller or callee with its own step panel. Same as 1-4a. |
| `NONE-07` | The Blast Radius risk signal converges to near-identical values across most/all Nodes in a reasonably interconnected codebase, making it a poor risk… | ✅ | P0-5 — the signal is now bounded to `BLAST_RADIUS_DEFAULT_HOPS = 2` with each direction searched separately: `packages/graph-contracts/src/index.ts:282-297,354-376`. Residue: the founder's separate ask for a continuous gradient encoding is partly met by P1-1's two-band severity (`DeterministicRiskSeverity`, `:1804`), not a gradient. |
| `NONE-08` | Feature request — let the per-project indexing-scope allowlist (Settings > "Included subfolders"… | ✅ | Built as P4-4, all phases 2026-10-04 — `apps/desktop/renderer/src/SectionBar.tsx`, `apps/desktop/main/section-operations.ts`, `services/graph-service/scoped-code-map.ts`, with `e2e/journeys/p4-4i.e2e.ts`. |
| `NONE-09` | Open design question (founder-flagged as something the team may disagree on, not a decided direction): are `Module`/`Type`/`Interface` Nodes actually… | ✅ | Settled as P4-2, all phases 2026-09-27: Modules and Types/Interfaces are folded off the map into Node detail — `services/graph-service/fold-modules.ts`, `fold-types.ts`, read at `services/graph-service/index.ts:2301-2308`. |
| `NONE-10` | The richer chrome (a titlebar-style top area, a footer/status-line bar with counts) present once a project is loaded (`CodeMap`'s own internal… | ✅ | Built as P2-3, 2026-09-25 — one frame on both screens with a full-width titlebar and a footer bar: `apps/desktop/renderer/src/appFrame.ts` (`deriveFooterBar`), pinned by `appFrame.test.ts`. |
| `NONE-11` | The packaged/dev app still shows Electron's default icon — no custom driller icon/logo exists anywhere in the repo (`find` for `icon*` outside… | ✅ | P4-1, 2026-10-06 — the founder's mark ships at `apps/desktop/assets/icon/icon.icns`/`.ico`/`.png`, wired at `apps/desktop/forge.config.ts:183`. |
| `NONE-12` | UJ-1 step 4 is impossible to perform. Node Detail's only entry point is the \"Details\" affordance, gated by… | ✅ | P0-1, `cc32ce7` — a card click opens Node Detail for any Node (`apps/desktop/renderer/src/CodeMap.tsx:6507-6515`, `activateNode` → `openNodeDetail`); the `showDetailsAffordance` gate is gone (`:1522`) and the panel carries risk signals and a source action (`nodeDetail.tsx`). |
| `NONE-13` | UJ-2 step 3 is impossible to perform: Health Audit Mode renders pixel-identically to Code Map Mode at the default view. | ✅ | P0-2, 2026-09-24 (`36452db`/`f42643e`/`058bf63`) — Health Audit no longer mounts the canvas at all: it renders the cluster-card grid (`apps/desktop/renderer/src/CodeMap.tsx:3465-3468`, `healthAudit.tsx`), grouped by area rather than spatially. |
| `NONE-14` | Any Graph Service status other than `indexed` tears the entire map down to the pre-load screen, and the `exited` case is unrecoverable. | ✅ | P0-3, 2026-09-24 — the map stays mounted through a degraded Graph Service, refetches on each new `indexed`, disables backend-backed actions and adds Close project: `apps/desktop/renderer/src/sessionView.ts`, pinned by `sessionView.test.ts` and `CodeMap.retryForce.dom.test.tsx`. |
| `5-2c` | Story 5.2's central guarantee is false in three independently reachable ways. | ✅ | P0-4, `149000a` — `lookup_node` derives summary state and record-backed signals live through the same code the fetch uses (`services/graph-service/live-node.ts`, `deriveLiveNode`), pinned by `live-node.test.ts` and `scoped-code-map.agent.test.ts:299`. The one residue is staleness, logged separately as `W-005`. |
| `NONE-15` | driller deletes files out of the user's repository. `runQodoIngestion` unconditionally `unlink`s any pre-existing `review.md` at the project root… | ✅ | P0-6, `cc32ce7` — a pre-existing `review.md` is now refused, never deleted: `services/graph-service/qodo-adapter.ts:28-39,81,124-128`. The two remaining holes are `W-001`. |
| `NONE-16` | The severe (red) deterministic risk signal can never render. `.code-map__signal-chip` is unconditionally `background: var(--risk-amber)`… | ✅ | P1-1 — `DeterministicRiskSeverity = 'moderate' \| 'severe'` (`packages/graph-contracts/src/index.ts:1804`) with a red chip carrying `!` and "(severe)" (`apps/desktop/renderer/src/styles.css:1568`). |
| `NONE-17` | A summary can only be regenerated if it is already flagged stale. `showDetailsAffordance = node.summaryStatus === 'ready' && node.stale === true`… | ✅ | P1-2, `e80cf93` — Regenerate for any `ready` Node and "Generate summary" for a pending one: `apps/desktop/renderer/src/CodeMap.tsx:4106-4119`. |
| `NONE-18` | The \"Retry\" link under *Model unavailable* silently re-indexes the entire repository. | ✅ | P1-3, `e80cf93` — the model Retry retries only the download/verify then resumes generation: `apps/desktop/main/index.ts:1923-1928`, pinned by `services/graph-service/model-download-gating.test.ts:166`. |
| `NONE-19` | Errors raised while a project is loaded are never displayed anywhere. | ✅ | P1-4, via P0-3 — the loaded view renders `notice` errors too: `apps/desktop/renderer/src/App.tsx:1219`. |
| `NONE-20` | Path Trace is not the persistent, mode-independent affordance the spec requires. | ✅ | P1-5 — search stays available under every PR Review notice: `apps/desktop/renderer/src/CodeMap.prReviewNotice.test.ts`, `CodeMap.prReview.dom.test.tsx`, `e2e/journeys/p1-5-6.e2e.ts`. |
| `NONE-21` | A PR Review result notice blanks the map, Path Trace and Back/Forward history together. | ✅ | P1-6 — the notice sits in the PR Review toolbar above the map; canvas and Back/Forward stay: same tests as NONE-20. |
| `NONE-22` | The Actionable Notice shared shape does not exist. EXPERIENCE.md specifies \"three fixed parts, no exceptions\" (an indicator distinguished by… | ✅ | P1-7 — one shared `ActionableNotice` with a per-tone glyph and a spoken tone prefix: `apps/desktop/renderer/src/ActionableNotice.tsx`, pinned by `ActionableNotice.test.ts`. |
| `NONE-23` | The per-project indexing-scope allowlist cannot be applied without quitting the app, and saving it gives no confirmation. | ✅ | P2-1, `8d765ef` — Save hands the scope to the running Graph Service and confirms in one sentence: `apps/desktop/renderer/src/Settings.tsx:245-262`, `apps/desktop/main/project-scope-save.ts`, `e2e/journeys/p2-1.e2e.ts`. |
| `NONE-24` | The mode switcher is fully interactive before any project is open. It always renders (`App.tsx:499-535`) while only the Open Folder screen exists… | ✅ | P2-2 — the switcher is `aria-disabled` with a reachable hint until a project is open: `apps/desktop/renderer/src/ModeSwitcher.tsx`, pinned by `ModeSwitcher.test.ts`. |
| `NONE-25` | The empty-map state is a dead end. \"This project has no map-eligible Nodes\" (`CodeMap.tsx:3123`) has no Retry or re-index control, unlike the… | ✅ | P2-5 — the empty map now says which case it is and offers Edit indexing scope or Re-index: `chooseEmptyMapCase` (`apps/desktop/renderer/src/CodeMap.tsx:4962`), pinned by `CodeMap.emptyMap.test.ts` and `e2e/journeys/p2-5.e2e.ts`. |
| `NONE-26` | A stored cloud API key can never be removed. An empty input is rejected client-side (`Settings.tsx:696`) and the IPC surface exposes no clear/delete… | ✅ | P2-6 — `clearCloudApiKey` exists end to end: `apps/desktop/preload/index.ts:171`, `apps/desktop/main/cloud-key-store.ts:31-37` (`removeCloudKey`), pinned by `cloud-key-store.test.ts:31-55`. |
| `NONE-27` | One Escape press closes two layers. The Settings Escape listener is window-scoped and active for its whole mount (`Settings.tsx:522-530`), as are… | ✅ | P2-7, `dec9007` — one modal stack, one Escape per layer: `apps/desktop/renderer/src/modalStack.ts`, pinned by `modalStack.test.ts`. |
| `NONE-28` | The source viewer and Node Detail overlays have no click-outside dismissal, no focus trap, and no focus restore, despite full-inset scrims… | ✅ | P2-8, `dec9007` — both overlays go through `useModalLayer` (focus trap, scrim click, focus restore): `apps/desktop/renderer/src/CodeMap.tsx:8976,8982,8989`. |
| `NONE-29` | AD-4's \"never in an IPC payload\" is violated on the main→Graph Service channel. | **S** | Founder ruling under P2-10 (2026-09-26): AD-4 was amended to name the one main → Graph Service hop and its five conditions — `docs/arc42.md:177,210` — and three syntactic guard tests now pin it (`apps/desktop/main/key-boundary.test.ts:193`, `services/graph-service/key-boundary.test.ts`, `packages/ipc-contracts/src/key-boundary.test.ts`). |
| `NONE-30` | Doc-truth sweep — arc42 documents as shipped fact several things that do not exist anywhere in the code: **Ollama** (listed as a live external actor… | ✅ | P3-1 — each claim is now corrected in place: Ollama (`docs/arc42.md:61,224,244`), `p-retry`, AD-22, tree-sitter and the parity claim, with the residual founder calls split out as `W-135`. |
| `NONE-31` | Undocumented-but-shipped sweep — real mechanisms arc42 never mentions: the **per-project indexing-scope allowlist** (a whole feature… | ✅ | P3-2 — the indexing-scope allowlist, Electron Fuses, `stopCbmDaemon()` and the `afterCopy` hook are now in arc42 (P3-2, 2026-09-26). |
| `NONE-32` | arc42 §11 risk-register staleness: the \"Deferred visual synthesis — DESIGN.md's palette and non-code typography are explicitly deferred... | ✅ | P3-3 — arc42 §11's resolved visual-synthesis risk is closed and the Qodo entry now names the repo write/delete (2026-09-26). |
| `NONE-33` | DESIGN.md is wrong in two places where the code is right. (1) `components.badge-risk-deterministic.glyph: '◆'` gives all five deterministic signal… | ✅ | P3-4 — DESIGN.md corrected both ways: five distinct glyphs (`apps/desktop/renderer/src/riskSignals.tsx:37,49`) and the pill shell as a non-blanket rule. |
| `NONE-34` | A failed backend switch shows a Retry that retries the wrong thing. `handleBackendChange`'s catch writes into `loadError` (`Settings.tsx:541-547`)… | ✅ | P3-5, `793cf14` — a failed switch gets its own notice whose "Retry the switch" re-attempts the save: `apps/desktop/renderer/src/Settings.tsx:708`, pinned by `Settings.backendNotices.test.ts`. |
| `NONE-35` | The \"Cloud selected, no key entered\" Actionable Notice renders on the wrong surface. | ✅ | P3-6, `793cf14` — the backend group states the paused-summaries sentence once Cloud is confirmed; pinned by `Settings.backendNotices.test.ts`. |
| `NONE-36` | The External editor control is missing its required non-parity copy. | ✅ | P3-7, via P2-11 — the editor group carries the non-parity hint linked by `aria-describedby`; seen live 2026-09-26. |
| `NONE-37` | Path Trace's `trace>` prompt and blinking block cursor (DESIGN.md `components.path-trace-search`) were never implemented — `CodeMap.tsx:3312` uses… | ✅ | P3-8 — the accent `trace>` prompt and block cursor are built: `apps/desktop/renderer/src/styles.css:2537,2598`, `CodeMap.tsx:4829`. |
| `NONE-38` | Health Audit Mode's \"clean repo\" healthy state is unreachable. `riskCountBucket` returns `null` at zero signals (`CodeMap.tsx:1118-1129`), so a… | ✅ | P3-9, `f42643e` — a zero-signal cluster bands to `healthy` through the same path every cluster takes: `apps/desktop/renderer/src/healthAudit.tsx:50-54`. |
| `NONE-39` | The Sync status footer (\"Last synced N ago\" / \"Last full scan N ago\", EXPERIENCE.md § Component Patterns and DESIGN.md `components.sync-status`)… | ✅ | P3-10 — the PR Review footer reads "PR REVIEW · synced N min ago" after a diff-scope sync: `apps/desktop/renderer/src/CodeMap.tsx:4502-4503`. |
| `NONE-40` | AD-13's \"never define a Graph Service operation's shape more than once\" holds for one operation out of five. | ✅ | P4-6, 2026-09-27 — every operation result shape lives once in `packages/graph-contracts`, enforced repo-wide by `packages/graph-contracts/src/contractHome.test.ts:393-400`. |
| `NONE-42` | [Verified clean — recorded so the next audit doesn't re-litigate] Architecture invariants checked against code and found genuinely holding on… | **S** | Not a finding — a 2026-09-23 verified-clean record. Superseded as the repo's record of what holds by [status.md](status.md) and the test suite; the invariants it names are now pinned by tests rather than by a dated note (e.g. `key-boundary.test.ts`, `contrast.test.ts`, `contractHome.test.ts`). |
| `p0b1a` | [P0-3, respec required] Keeping the Code Map mounted through a degraded Graph Service was implemented and then withdrawn — the naive form is worse… | ✅ | P0-3's respec shipped 2026-09-24 and meets all three: the refetch on each new `indexed` (`apps/desktop/renderer/src/sessionView.ts`, `refetchLoadedMap`), Close project (NONE-05), and backend-backed actions disabled while degraded (`apps/desktop/renderer/src/actionAvailability.ts`), pinned by `sessionView.test.ts` and `CodeMap.retryForce.dom.test.tsx`. |
| `p0b1c` | Node Detail is a full-area modal (`inset: 0`, 50% scrim, `aria-modal=\"true\"`) and P0-1 just put it on the primary click path — every single-Node… | ✅ | P2-8, `dec9007` — Node Detail goes through the shared modal layer, so focus moves in, is trapped and is restored: `apps/desktop/renderer/src/CodeMap.tsx:8982` (`nodeDetailScrimProps = useModalLayer({...})`). Residue: the panel is still a full-area modal, so the founder's non-modal-docked-panel idea (comparing two Nodes) is unbuilt. |
| `p0b1e` | `handleRetryMcpServer` still fails silently — the exact failure mode the withdrawn P0-3 work identified and fixed for its sibling… | ✅ | P1-4, via P0-3 — a rejection now renders: `reportUnexpectedError` feeds the loaded view's error notice at `apps/desktop/renderer/src/App.tsx:1219`. Residue: `handleRetryMcpServer` still clears `mcpServerStatus` before the attempt (`App.tsx:854`), so the banner still disappears — the error notice is what tells the user now. |
| `p0-2aa` | `scripts/ts-test-loader.mjs` is now repo test infrastructure but is unhardened and untested: it stubs `.css` yet not `.json` (despite… | ✅ | P4-8 hardened and tested it: `scripts/ts-test-loader.mjs` with its own `scripts/ts-test-loader.test.mjs`, alongside `scripts/find-tests.mjs`/`find-tests.test.mjs` and `scripts/no-network-guard.mjs`. 634 suites now run through it. |
| `p0-2ab` | Nothing runs `npm test`, `npm run typecheck` or `npm run lint` automatically — there is no `.github/` or any other CI config. | ✅ | P4-8 added CI: `.github/workflows/ci.yml`. |
| `p0-2ad` | The ~70-line bespoke Node loader exists largely because the pure helpers live in a `.tsx` that side-effect-imports `@xyflow/react/dist/style.css`… | **S** | The loader is no longer a liability to retire: it is hardened, tested (`scripts/ts-test-loader.test.mjs`) and load-bearing for 634 suites, and the DOM environment (`apps/desktop/renderer/src/test/domEnv.ts`) was built on top of it. The CSS import it was blamed on is unchanged (`apps/desktop/renderer/src/CodeMap.tsx:86`). |
| `p0-2ca` | The Node detail overlay is `role=\"dialog\" aria-modal=\"true\"` but nothing moves focus into it on open or restores focus to the opener on close… | ✅ | P2-8, `dec9007` — `useModalLayer` moves focus in, traps it and restores it to the opener: `apps/desktop/renderer/src/CodeMap.tsx:8982`. Confirmed live 2026-09-26 ("Focus then returns to the Node card"). |
| `p0-2cd` | The repo has no DOM-capable test runner, so no automated test can reach any layout, focus-movement or scroll behavior. | ✅ | P4-8c built it: `apps/desktop/renderer/src/test/domEnv.ts` plus 19 `*.dom.test.tsx` suites and the Electron e2e layer (`e2e/journeys/`, 11 journeys). Two of the three gaps it names remain open for want of a test, not a runner — `W-127` and `W-128`. |
| `p0-5a` | P0-5's two real-app checks are owed — (1) the distinct Blast Radius value count from `getCodeMap()` on a fresh index of the real `driller/app` repo… | ✅ | Closed by the 2026-09-26 live run recorded in deferred-work.md itself — `lookup_node` over HTTP MCP returned the same severities as the renderer (hotspot 34 severe, blast radius 14 moderate), and PR Review's default highlight matched the badge — and now pinned by `e2e/journeys/p0-5.e2e.ts`. |
| `p0-5b` | Live verification of the app on a machine that also runs a `codebase-memory-mcp` daemon (e.g. for Claude Code) needs a proper, non-workaround design. | **S** | Replaced by a refusal rather than a connect mode: the e2e harness refuses to run while any `codebase-memory-mcp` process is alive — `decidePreflight` (`e2e/harness.test.ts:164-168`) — and that is deliberately not loosened (the e2e side of `W-083`, deliberately not loosened — `W-086`). The underlying "connect to a running daemon" design question stays open as `W-083`. |
| `p1-5-6a` | P1-5/P1-6's in-app checks are owed — the seven steps listed in the spec's Verification section (no-changes, trace under the notice, no base ref /… | ✅ | Closed by the 2026-09-26 live run (PR Review "No changes to review" as an ⓘ notice above the map, canvas, search and Back/Forward kept) and now pinned by `e2e/journeys/p1-5-6.e2e.ts`. Residue: the narrow-width overlap it also noted is `W-156`, still unmeasured, and VoiceOver is `W-160`. |
| `p2-1c` | Owed in-app check (P2-1): the Settings Save round trip refetches the map with the viewport kept and closes Node Detail when its Node falls out of… | ✅ | Closed by the 2026-09-26 live run (the `wbe` scope save, its notice, Edit focusing the field, clearing it bringing the map back) and now pinned by `e2e/journeys/p2-1.e2e.ts`. |
| `p2-2a` | Owed in-app check (P2-2): the muted look; the hint wrapping in a narrow window; an arrow key on a disabled radio leaving the selection unchanged… | ✅ | Closed by the 2026-09-26 live run — the landing switcher is `aria-disabled` with the hint linked, clicking PR Review there changes nothing, and it enables on open. |
| `p2-3a` | Owed in-app check (P2-3): both screens at default and minimum window size; a long Recent Projects list scrolling inside the frame; the open → loaded… | ✅ | Closed by the 2026-09-26 live run — the window title and titlebar, and the footer through "no project open" → "indexing app…" → "1,014 Nodes · 2,371 edges" → degraded → re-indexing. |
| `p2-5b` | Owed in-app check (P2-5): a typo scope shows the scope notice; Edit indexing scope opens Settings with the field focused; clearing the scope brings… | ✅ | Closed by the 2026-09-26 live run (the typo scope's notice, Edit focusing the field, clearing it, and Re-index) and now pinned by `e2e/journeys/p2-5.e2e.ts`. |
| `p2-7-8a` | Owed in-app check (P2-7/P2-8): every matrix row by keyboard and mouse (Settings over the source viewer, then Escape twice; Tab wrap; scrim click; the… | ✅ | Closed by the 2026-09-26 live run — Settings over Node Detail with two Escapes, Tab wrapping both ways, a scrim click closing, and focus returning to the gear. |
| `p2-11a` | Owed in-app check (P2-11): a side-by-side with `mockups/settings.html`; the matrix rows; each existing flow (backend switch, key save and remove… | ✅ | Closed by the 2026-09-26 live run — Settings is the centred 640px modal matching the mockup (legends, hints, the "[esc] close" titlebar), with the flows exercised in the same run. |
| `p2-10a` | AD-4 requires `safeStorage.encryptStringAsync`/`decryptStringAsync`, but `backend-settings.ts` uses the synchronous `encryptString`/`decryptString`. | **S** | AD-4 was amended by P2-10 (2026-09-25) and no longer names the async variants — `docs/arc42.md:177,210` state ciphertext-only storage and the one hop. The code's synchronous `encryptString`/`decryptString` (`apps/desktop/main/backend-settings.ts:176,239`) is what AD-4 now describes. |
| `p2-12a` | Owed in-app check (P2-12): a side-by-side with `mockups/node-detail.html`; the matrix rows; focus and Escape; VoiceOver announcing the staleness… | ✅ | Closed by the 2026-09-26 live run — head, the four sections (Summary / Risk Overlay / Staleness with Regenerate / Location), the pinned View source and focus starting on close. Residue: the VoiceOver announcement after a Regenerate is `W-160`'s family. |
| `p4-7ca` | PRE-EXISTING RACE — `computeBlastRadiusExpansionResult` (whole scope) can answer from a stale map. | ✅ | Closed 2026-10-25 — every operation that reads the cached Nodes now asks the raw cache's generation stamp first and answers `MAP_REFRESHING_RESULT` otherwise: `services/graph-service/index.ts:575-584,605,629` and the Blast Radius guard at `:913-914` (diff scope at `:3077`). The renderer side of the same class stays open as `W-004`. |

