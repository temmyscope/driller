# Deferred work: the ranked backlog

> Everything driller still owes, ranked, grouped by the mechanism it shares.
> Companion to [status.md](status.md), which says what is *true now*, and
> [closed-work.md](closed-work.md), which holds what is already done. Those three
> are the whole record: nothing else in `docs/` should assert a priority or a
> state. Requirements live in [prd.md](prd.md), architecture in [arc42.md](arc42.md).

**166 open items**, last reconciled against the code on 2026-11-09.

## How this is prioritized

*Founder ruling, 2026-09-23: nothing is ever dropped — everything here gets
addressed eventually. What changes is the order, and the order is decided by the
metric below, not by who shouted loudest in the room.*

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
however rarely it fires. That is why `W-001` sits in P0 at a total of 5.

**Ordering.** Inside a tier, smaller effort first, so a tier clears fast and the
backlog visibly shrinks — except in the bottom tier, where the largest item goes
last overall, so big low-value work never crowds out small low-value work.
Inside P0, journey blockers rank above everything else and reach breaks ties
(founder, 2026-09-23).

**Effort:** S = hours · M = about a day · L = multi-day · XL = a week or more.

## How this is organised

Items are grouped by **the mechanism they share**, not by the story that found
them, because the mechanism is the unit of work: six of the items below are one
missing cancel channel, three are one missing generation stamp, three are one
file-granular diff. Fixing a group together is most of the leverage in this file.
Groups are ordered by their highest-tier member; inside a group, by tier then
effort. The **tier index** at the end lists every ID by tier, for when you want
that view instead.

`W-nnn` is the item's only identifier and it never changes. *(was …)* carries the
ID the item had in one of the five documents this file replaced — a legacy
per-story finding (`1-3p2b`), a gap-assessment row (`G1-1`), or a former ranked
entry — so an older reference still resolves. **Where** names the code that proves
the item is still real; each was read against the tree on 2026-11-08 or 2026-11-09.

## The backlog

### Qodo ingestion writes into the user's repo

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-001** | Qodo ingestion cannot tell its own leftover `review.md` from the user's, so two holes stay open: a file the user or another tool writes *during* a run is still unlinked by the post-run cleanup, and a run killed between PR-Agent's write and that cleanup leaves driller's own file behind, so every later run refuses with no in-app way out. Needs recorded ownership — an mtime/inode re-checked before the delete, a sidecar marker, or running PR-Agent against a temp cwd. *(was p0b1b)* | P0 · 1·3·1 | M | `services/graph-service/qodo-adapter.ts:39` |

### A held answer goes quietly out of date

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-002** | Nothing lets an already-rendered Code Map pick up a `stale` value a later background `detectStaleness` pass computed; the UI reflects staleness as of the last `getCodeMap` reply. Same missing channel as `W-005`. *(was 1-8p3a)* | P1 · 1·2·2 | M | `packages/ipc-contracts/src/index.ts:732` |
| **W-003** | Nothing in the renderer subscribes to `llmJudgmentProgress`, so a Node whose judgment finished after the fetch is never counted again for the rest of the session and the Health Audit heatmap under-counts — on the surface a first-ever project open lands on. The channel is built end to end; only the subscription is missing. *(was 4-1a)* | P1 · 2·1·2 | M | `apps/desktop/preload/index.ts:108` |
| **W-004** | The renderer holds its own nodes and edges and asks no generation stamp, so a re-index landing while the map is open leaves the human UI describing the previous generation. The service side was closed 2026-10-25 (`584d7fa`, `41faa8c`); this is the other half. *(was G1-1)* | P1 · 2·2·2 | M | `apps/desktop/renderer/src/CodeMap.tsx` (map state), against `services/graph-service/index.ts:605` |
| **W-005** | `detectStaleness` runs after the `getCodeMap` reply and nothing pushes its result, so after a re-index `lookup_node` reports `stale: true` while the Node card shows no Staleness Indicator until the next fetch. The agent surface and the human surface disagree, which is what FR15 exists to prevent. Fix shape: a staleness-progress message patched in place like `summaryProgress`. *(was p0-4a)* | P1 · 2·2·2 | M | `packages/ipc-contracts/src/index.ts:732` |
| **W-006** | `handleGetCodeMapRequest` posts its reply after the fetch `await` without re-checking the active project, so a project switch racing an in-flight fetch can post a map for a project that is no longer open. Main drops a reply only on a section mismatch, never a project one. *(was 1-7d)* | P2 · 1·2·1 | S | `services/graph-service/index.ts:2144-2146` |
| **W-007** | `captureSourceBaseline` re-reads the source independently from `summarize()`'s own internal read rather than reusing the exact text fed to the model, so in a narrow window (wider for cloud generation given multi-second/minute API… *(was 1-8p1a)* | P3 · 0·1·1 | S | `services/graph-service/summary-generator.ts:473` |
| **W-008** | Inside `captureSourceBaseline`, `stat()` and the source re-read run concurrently (`Promise.all`), so `sourceMtimeMs`/`sourceSize` and `sourceHash` aren't guaranteed to describe the exact same instant of the file if it changes between… *(was 1-8p1b)* | P3 · 0·1·1 | S | `services/graph-service/summary-generator.ts:473` |
| **W-009** | `detectStaleness` and `generateSummaries`/`captureSourceBaseline` are two independent fire-and-forget passes that can read/write the same `NodeRecord`s concurrently — `detectStaleness` could compare against a `summary` baseline that… *(was 1-8p2a)* | P3 · 0·1·1 | S | `services/graph-service/index.ts:432` |
| **W-010** | A summary-progress patch applied during a refresh's in-flight window can be overwritten by the refresh's node set if the Graph Service built that response before the summary was persisted — the Node then shows pending until the next… *(was p0-3c)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:6093-6099` |
| **W-011** | On the pre-load screen of a project that's still indexing, Close project and the Recent Projects buttons are visible together — a Recent open started and then followed by Close can have its late result re-open a project after the user… *(was p0-3e)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/App.tsx:444-449` |

### Diff scope is file-granular

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-012** | PR Review silently reads 0 changed Nodes when the opened folder is a subfolder of its git repository: `git diff --name-only` prints repo-root-relative paths, which never match the Nodes' project-relative `file`. Makes UJ-1 unwalkable for that layout, silently. Founder accepted root-level diffing for now (§2.13) and asked that it be tracked. *(was G1-2)* | P1 · 3·2·1 | S | `services/graph-service/git-diff-scope.ts:269` — fix is `--relative`, or strip the repo-to-project prefix |
| **W-013** | A renamed file silently drops out of the diff-scoped Node set: `git diff --name-only` reports the new path while a cached Node still holds the old one, and the match is exact-string. No diagnostic is raised. Needs `--find-renames` plus old→new tracking. *(was 3-1p1a)* | P2 · 1·2·1 | M | `services/graph-service/git-diff-scope.ts:269` |
| **W-014** | Diff scope matches whole files, so a top-level-only edit in a file that also holds functions marks every one of that file's Nodes changed; the top-level notice only covers files with no map Nodes at all. Line-level attribution of top-level ranges would separate the two. *(was p4-2ca)* | P2 · 1·1·2 | M | `packages/graph-contracts/src/index.ts:1276,1296` |
| **W-015** | Changed contracts use line ranges while diff scope still matches by whole file, so editing one type marks all the file's functions changed too. Separately, type line numbers come from the working-tree index while the diff is against committed HEAD, so uncommitted edits shift contract matching by a few lines. *(was p4-2ea)* | P2 · 1·1·2 | M | `services/graph-service/git-diff-scope.ts:269` |

### What the map hides without saying so

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-016** | Submitting a Path Trace from Health Audit switches to Code Map before the trace resolves, so an `ambiguous`, `no-path-found` or `error` outcome throws the user off the grid they were reading, with no return path but the mode switcher and no memory of where they were. *(was p0-2ba)* | P2 · 1·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:3465` |
| **W-017** | Submitting a search in Health Audit replaces the whole content region with a canvas, with no `aria-live` announcement and no focus move — for a screen-reader user the surface changes completely with nothing spoken to say it did. *(was p0-2bc)* | P2 · 1·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:3465-3468` |
| **W-018** | A non-empty map never says how many Nodes the indexing scope hides, although `hiddenByScope` already reaches the renderer: a scope hiding 95% of a project gives no hint. The footer bar is where it would go. *(was p2-5a)* | P2 · 1·1·2 | S | `apps/desktop/renderer/src/CodeMap.tsx:324,4962` |
| **W-019** | An edge whose two ends fall in two different still-collapsed clusters is dropped from the rendered view with no cluster-to-cluster aggregate line, so structural information disappears with nothing saying it did. The synthetic cluster edges that would carry it are built in PR Review only. *(was 1-3p2b)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/CodeMap.tsx:2717` |
| **W-020** | A Node inside a still-collapsed cluster never picks up the blast-radius highlight, so a meaningful share of "how far the change reaches" is invisible with no badge or count hinting it is there. Cluster cards already carry a changed count and a contract-dependents count; a blast-radius count would follow the same path. *(was 3-2p2b)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/CodeMap.tsx:7964-7971` |
| **W-021** | No legend exists for the three highlight treatments on the map — changed, path-trace and blast-radius — so a user has to infer the encoding rather than read it. There is a Revealed edge legend to copy. *(was 3-2p2d)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/CodeMap.tsx:2886` |
| **W-022** | A cluster's risk-signal count and what the light/medium/strong tint buckets mean are exposed only through `aria-label`: no on-card text, tooltip or legend. Same missing legend as `W-021`. *(was 4-1c)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/healthAudit.tsx` (count in `aria-label` only) |
| **W-023** | The only overview driller offers cannot be read at fit: fitting 34 community cards shrinks every label past readability, and at a readable zoom roughly a quarter of the cards are off screen. *(was G2-4)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/communityLayout.ts` |
| **W-024** | Every Code Map → Health Audit → Code Map round trip unmounts and remounts `<ReactFlow>`, so pan and zoom reset to the whole-map fit. Health Audit replaces the canvas rather than hiding it, and no viewport is persisted across the swap. *(was p0-2bb)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/CodeMap.tsx:3465-3468` |
| **W-025** | Half the edge-crossing win is unrealized and the stable version cannot get it back: measured seating 69 crossings, the shipped partition-only seating 222, none 425. Shaping the nominal grid like the real packer was tried 2026-10-25 and made it worse (260). Needs a different idea, not a better proxy. *(was G2-3)* | P2 · 1·1·2 | L | `apps/desktop/renderer/src/communityLayout.ts` (`relaxBlockSlots`) |
| **W-026** | No viewport placement for the reverse switch (All Nodes → Grouped), so that direction keeps whatever viewport All Nodes left. Reasoned from the code, not seen. *(was G-P3-3r)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:7752` (`pendingAllNodesOpenRef` places only the forward switch) |

### Nothing cancels, and nothing applies back-pressure

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-027** | Removing or replacing the cloud key doesn't cancel summary or judgment requests already in flight, so they finish, and are billed, with the old key. *(was p2-6a)* | P2 · 0·2·1 | S | `services/graph-service/index.ts:2619` |
| **W-028** | No cancel or abort affordance exists for an in-flight index, now that a legitimate run can take up to 30 minutes: opening another project discards the stale result client-side without stopping the backend call. *(was 1-2p2a)* | P2 · 1·1·1 | M | `services/graph-service/index.ts:249` |
| **W-029** | No cancellation channel exists for an in-flight diff-scope computation: once main's timeout gives up waiting, the git subprocess work keeps running and its result is merely ignored. *(was 3-1p1b)* | P2 · 1·1·1 | M | `services/graph-service/index.ts:249` |
| **W-030** | The PR Review trigger makes the missing cancel channel reachable in ordinary use — a user can start a slow diff-scope computation and only wait out the ~70 s outer timeout. *(was 3-1p2a)* | P2 · 1·1·1 | M | `apps/desktop/renderer/src/CodeMap.tsx` (the PR Review trigger), against `services/graph-service/index.ts:249` |
| **W-031** | `expandBlastRadius` is never cancelled when superseded; only its reply is discarded by the request-id guard, so rapid diff-scope re-triggers pile up abandoned BFS computations with no back-pressure. *(was 3-2p2c)* | P2 · 1·1·1 | M | `services/graph-service/index.ts:913` (the guard exists; the compute does not stop) |
| **W-032** | Close project is renderer-only — main and the Graph Service keep indexing or serving the closed project. *(was p0-3f)* | P3 · 0·1·1 | S | `packages/ipc-contracts/src/index.ts` |

### Summary and judgment generation: honesty and queueing

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-033** | An existing summary becomes invisible if its file later re-enters the coverage-gap set, because `classifyNode` returns `coverage-gap` before it ever looks at the record. The persisted summary is never cleared, so this is a display decision, not data loss — hide it, or show it with a gap warning. *(was 1-5p2c)* | P2 · 1·1·1 | S | `services/graph-service/summary-generator.ts:325-326` |
| **W-034** | Local unusable + a cloud key stored + Local still selected fires no notice at all, because `noSummaryBackendAvailable` requires no key and `cloudSelectedNoKey` requires Cloud to be active. The Node reads "Summary pending…" forever, against this story's own "never a silent empty summary" constraint. *(was 1-6p2b)* | P2 · 2·1·1 | S | `apps/desktop/renderer/src/App.tsx:965,971` |
| **W-035** | A backend switch clears every persisted summary but keeps `llmJudgment`, even though judgments come from the same backend — so both the map and `lookup_node` show judgments from the backend the user deliberately abandoned. Parity holds; the switch semantics need a product decision. *(was p0-4c)* | P2 · 1·1·1 | S | `services/graph-service/index.ts:3851` |
| **W-036** | A widening scope save does not re-queue newly in-scope pending Nodes while a generation run for the current index is still going, because a scope change does not bump the generation and nothing restarts generation when that run ends. They fill in on the next fetch. *(was p2-1a)* | P2 · 1·1·1 | S | `services/graph-service/project-scope.ts:55` |
| **W-037** | An invalid or expired cloud key fails every Node with its own `AuthenticationError` and shows no distinct notice: the run short-circuits after the first one and the UI reads "Summary pending…" forever, since the "cloud selected, no key" notice needs the key to be absent. Needs a new signal from the Graph Service to the renderer. *(was 1-6p2c)* | P2 · 2·1·1 | M | `services/graph-service/cloud-summary-generator.ts:201,220-223` |
| **W-038** | Health Audit's cluster ranking still ignores signal severity, so a cluster with one severe signal can rank below a cluster with several moderate ones. *(was p1-1b)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/healthAudit.tsx:11-17,50-54` |
| **W-039** | A Node whose generation genuinely fails (unreadable file, a model call that throws or returns empty) stays `'pending'` forever with no distinct error state, error counter, or manual retry — indistinguishable in the UI from a Node… *(was 1-5p2a)* | P3 · 1·1·1 | S | `packages/graph-contracts/src/index.ts:1696` |
| **W-040** | A non-timeout error during summary generation (e.g. a native binding crash) is logged and skipped without ever calling `recordOutcome`, excluding it from the degenerate-rate calculation that drives the reactive advisory. *(was 1-5p3b)* | P3 · 0·1·1 | S | `services/graph-service/summary-generator.ts:897-902` |
| **W-041** | `MIN_COMPLETED_FOR_ADVISORY` (5) and `DEGENERATE_RATE_THRESHOLD` (0.3) together mean as few as 2 degenerate outcomes out of 5 completed Nodes trips the reactive advisory — a small, noise-prone sample that could be caused by a couple… *(was 1-5p3d)* | P3 · 0·1·1 | S | `services/graph-service/summary-generator.ts:152-153,867-868` |
| **W-042** | No dismiss/acknowledge affordance exists for the hardware advisory — once shown, it persists for the rest of the project session even if the triggering condition (e.g. an early transient burst of timeouts) doesn't recur. *(was 1-5p3e)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/App.tsx:1349-1350` |
| **W-043** | The advisory notice uses `color: var(--warning)` for text explicitly documented as "purely informational," which may overstate its severity to the user relative to a genuine warning/error state. *(was 1-5p3f)* | P3 · 0·0·1 | S | `apps/desktop/renderer/src/styles.css:1061` |
| **W-044** | On an invalid/revoked cloud API key, `createCloudSummarizer` and `createCloudJudge` each build their own Anthropic client and their own closure-local `authenticationFailed` flag from the same `backendConfig.cloudApiKey` — judgment… *(was 2-2p2b)* | P3 · 0·0·1 | S | `services/graph-service/judgment-generator.ts:318,326,337` |
| **W-045** | The inclusive-tie rule for percentile severity can mark far more than 10% of Nodes severe when many share the cut value (a test shows 18 of 20), weakening "top 10%" as a meaning. *(was p1-1a)* | P3 · 0·1·1 | S | `services/graph-service/risk-signals.ts:187,193` |
| **W-046** | `startSummaryGenerationForProject` and `startJudgmentGenerationForProject` both enqueue their full node batch onto the same `sharedSummaryQueue`, with `startSummaryGenerationForProject` called (and typically reaching its own enqueue… *(was 2-2p2a)* | P3 · 0·1·1 | M | `services/graph-service/index.ts:116,409` |

### Settings surfaces: backend, key, editor, bot

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-047** | JetBrains always targets IntelliJ IDEA's `idea://` scheme regardless of which JetBrains product is installed, so a WebStorm- or PyCharm-only user falls through to "Editor not found". A product sub-selector in Settings is the asked-for fix. *(was 1-10p2a)* | P2 · 1·1·1 | S | `apps/desktop/main/index.ts:1694,1744` |
| **W-048** | `getBackendConfig()` never surfaces whether `safeStorage` encryption is available, so the UI only learns it is not when a save fails — after the user has typed a key. `BackendConfig` has no field for it. *(was 1-6p1a)* | P2 · 1·1·1 | S | `packages/ipc-contracts/src/index.ts:850-856` |
| **W-049** | Choosing the Cloud backend carries no disclosure that source code leaves the machine: the radio reads only "Cloud · bring your own key" while each Node's full source goes to the Anthropic API. AD-16 is not violated — it promises about *driller-operated* servers — but the PR-bot opt-in two groups above has the full disclosure-then-confirm flow to copy. *(was 1-6p2d)* | P2 · 0·2·2 | S | `apps/desktop/renderer/src/Settings.tsx:290` |
| **W-050** | The `review-md-present` refusal renders as neutral `role="status"` text, indistinguishable from "Ran — no findings.", although it is the one ingestion state that needs user action before ingestion can ever work. It is also Settings-local, so dismissing the panel discards it, and it offers no resolution action. *(was p0b1i)* | P2 · 1·1·1 | S | `apps/desktop/renderer/src/Settings.tsx` |
| **W-051** | The new editor-preference radio group's optimistic-update-plus-rollback flow has a rapid-double-click race (a first request's late rejection can roll back over a second, already-succeeded selection), no `disabled` guard on the radios… *(was 1-10p1a)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/Settings.tsx:1173-1190` |
| **W-052** | `requestOpenInEditor` doesn't validate `startLine` against the file's actual line count the way `handleReadSourceRange` does (a stale Node whose source shrank since indexing could hand a past-EOF line number straight into the… *(was 1-10p2b)* | P3 · 0·1·1 | S | `apps/desktop/main/index.ts:1687-1700` |
| **W-053** | No length/shape bounds on the API key before it reaches `safeStorage.encryptString` — an arbitrarily large pasted string is accepted and persisted with no upper bound, unlike e.g. `MAX_RECENT_PROJECTS` in the sibling `settings.ts`. *(was 1-6p1b)* | P3 · 0·1·1 | S | `apps/desktop/main/backend-settings.ts:239` |
| **W-054** | Unsaved key input and stale warning/error state persist in the Settings panel when toggling the backend radio away from and back to "cloud" without saving, since the panel component itself doesn't unmount. *(was 1-6p1f)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/Settings.tsx:1257` |
| **W-055** | The "Local model" radio in Settings gives no indication of whether the local model is actually downloaded/verified (Story 1.5's `modelStatus`/hardware-advisory state), so a user could select it without knowing it isn't ready yet. *(was 1-6p1g)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/Settings.tsx:288` |
| **W-056** | `cloud-summary-generator.ts` sends a Node's full source to `messages.create` with no size/token bound or truncation/chunking guard, unlike any explicit handling for an oversized Node. *(was 1-6p2e)* | P3 · 0·1·1 | S | `services/graph-service/cloud-summary-generator.ts:154` |
| **W-057** | If the settings store falls back to in-memory (corrupted file / unwritable `userData`), a "saved" cloud API key only lives for the current process lifetime, but `getBackendConfig()` still reports `hasCloudKey: true` with no signal to… *(was 1-6p1c)* | P3 · 0·1·1 | M | `apps/desktop/main/backend-settings.ts:89-101` |

### Notices, affordances and recovery actions

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-058** | Nothing shows which Node is currently "focused" for resolving an edge click's endpoint, so the same edge can route to different endpoints with no visible cue why. The anchor is a ref written on activation, and a click now opens Node Detail, so after closing it the anchor is invisible. *(was 1-4b)* | P2 · 1·1·2 | S | `apps/desktop/renderer/src/CodeMap.tsx:6510` |
| **W-059** | The "re-indexed; compute the diff again" notice fires about 3.7 s before a diff can answer: it appears as soon as `indexed` arrives, but the Graph Service only caches the Nodes a diff reads when the renderer's refetch lands. A Compute in that window returns "No project has finished indexing yet." right under a notice telling the user to compute. Founder call on wording vs timing. *(was G2-2)* | P2 · 1·1·2 | S | `apps/desktop/renderer/src/App.tsx` (head-move notice) against `services/graph-service/index.ts:2117` |
| **W-060** | A map refresh after a new `indexed` deliberately clears Path Trace, diff scope and blast radius — they were computed against the old index — and nothing on screen explains why they vanished. *(was p0-3a)* | P2 · 1·1·2 | S | `apps/desktop/renderer/src/sessionView.ts` |
| **W-061** | A refresh keeps Back/Forward history and the focus anchor but never prunes ids for Nodes the re-index deleted, so Back/Forward or an edge click can resolve to a Node no longer on the map. Prune to surviving ids. *(was p0-3b)* | P2 · 1·1·1 | S | `CodeMap.tsx:5762` |
| **W-062** | Node Detail inherits the card's space-constrained truncations on the one surface that exists to show the full picture: ingested findings still cap at 3 with a "+N more" line that is a dead end there, and deterministic chips still render icon+number with the label only in `aria-label`. The renderer is rightly shared; it needs a density or verbosity option. *(was p0b1d)* | P2 · 1·1·2 | S | `apps/desktop/renderer/src/riskSignals.tsx:124` |
| **W-063** | A `graphService:hardwareAdvisory` posted while the window does not exist or its `webContents` is destroyed is dropped with no retry, and the subprocess's own posted-once guard has already flipped, so that advisory is lost for the session. Every status message in the app shares the pattern, so this is the family, not the one message. *(was 1-5p3a)* | P2 · 1·1·1 | M | `apps/desktop/main/index.ts:437,450,461,473,484,495` |
| **W-064** | The live-ticking "Indexing…" badge shows no visual escalation once elapsed time clearly blows past the ~3min target-scale budget (e.g. it looks identical at 25 minutes as at 30 seconds). *(was 1-2p2b)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/App.tsx:1497-1517` |
| **W-065** | No retry affordance exists once `blastRadiusState` lands on `'error'` — the only way to retry is one of the existing reset points (resubmit the base ref, switch project, or reload), even though the failure could be a transient Graph… *(was 3-2p2e)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:9557-9561` |
| **W-066** | The PR-bot disclosure's Enable action sits beside its sentence, not below it as in the mockup, because `ActionableNotice` has no stacked-action layout. A `layout="stacked"` option on the shared notice would close it. *(was p2-11b)* | P3 · 0·0·1 | S | `apps/desktop/renderer/src/ActionableNotice.tsx` |

### The agent (MCP) surface

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-067** | The project-scoped MCP tools compare the caller's `projectPath` to the active one with a raw `!==`, with no normalization for trailing separators, symlinks or case-insensitive filesystems, so a legitimate caller using an equivalent path gets a spurious "not the currently active project". A safe failure mode, but a wrong one. *(was 5-1p2b)* | P2 · 1·1·1 | S | `services/graph-service/index.ts:900` |
| **W-068** | `trace_path` is the only MCP tool that takes no `projectPath`, checking merely that some project is active — so a change of active project between an agent's calls can return a different project's trace instead of an explicit mismatch error. Fixing it means extending the Path Trace IPC contract too. *(was 5-1p2a)* | P2 · 1·2·1 | M | `services/graph-service/mcp-server.ts:389-394` |
| **W-069** | `get_coverage_summary` returns the full `gapPaths` array (potentially large for a big repo) as a single unbounded JSON response with no pagination or truncation. *(was 5-1p2c)* | P3 · 0·1·1 | S | `services/graph-service/index.ts:1993` |
| **W-070** | A third MCP failure mode — `server.connect(transport)`'s own `.catch()` inside `startMcpServer` — still only `console.error`s and never posts an `McpServerStatusMessage`, leaving SDK/transport-construction failures invisible in the UI… *(was 5-2a)* | P3 · 0·1·1 | S | `services/graph-service/mcp-server.ts:656-670` |
| **W-071** | The `lookup_node` MCP tool returns only `content: [{type:'text', text: JSON.stringify(result)}]` — no `outputSchema`/`structuredContent` declared, so clients must parse the JSON string themselves rather than getting schema-validated… *(was 5-1p1a)* | P3 · 0·1·1 | M | `services/graph-service/mcp-server.ts` |
| **W-072** | No rate limiting or concurrency cap exists on the MCP server's HTTP listener — unbounded concurrent/rapid local requests are accepted as-is. *(was 5-1p1b)* | P3 · 0·1·1 | M | `services/graph-service/mcp-server.ts` |
| **W-073** | `lookup_node` and `get_coverage_summary` have no IPC channel: the contracts exist and the agent surface uses them, while the human UI reaches the same facts another way. Parity rests on shared derivation, not a shared call. *(was G-P3-7)* | P3 · 1·0·1 | M | `packages/ipc-contracts/src/index.ts` (`IpcChannels` has no lookup or coverage channel) |
| **W-074** | `mcp-server.ts` and `index.ts` import each other and `index.ts` has load-time side effects (initialises the record store, binds the MCP port), so `lookupNode` and `startMcpServer` can't be imported by a unit test at all. *(was p0-4b)* | P3 · 0·1·0 | M | `services/graph-service/index.ts:221` |

### Layout and render timing, and tests that assume it

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-075** | `relaxBlockSlots` still breaks the rule the project wrote for itself: seating reads the packed slot positions, so it is a function of measured card sizes, bounded only by never swapping blocks of different size. A size-independent attempt was reverted after it hung `CodeMap.sections.dom.test.tsx`. *(was G2-5)* | P2 · 1·1·1 | M | `apps/desktop/renderer/src/communityLayout.ts` |
| **W-076** | P5-f's 320 px card cap wraps long lines, so cards get taller while Full keeps its fixed 110 px row pitch: on the e2e fixture the next row covers the affordance row above it and a mouse cannot reach the pill (the keyboard can). Needs a founder call — Full spacing by measured card size, or a larger Full pitch; both change Full's golden layout. *(was P5-f-pitch)* | P2 · 1·1·2 | M | `apps/desktop/renderer/src/styles.css:1245` against Full's pitch in `CodeMap.tsx` |
| **W-077** | The `onSummaryProgress` handler rebuilds the entire rendered-nodes array via `.map()` on every ~1s progress batch, even when the batch touches only a handful of nodes — an O(n) rebuild plus a fresh Map construction every tick for the… *(was 1-5p2b)* | P3 · 0·0·2 | S | `apps/desktop/renderer/src/CodeMap.tsx:6088,6099` |
| **W-078** | Toggling the new "Risk signals" checkbox forces a full `layoutNodes` recompute (column/row grid math, every field, for every Node) via the `flowNodes` `useMemo`'s dependency array, even though `showDeterministicSignals` is a… *(was 2-1p3a)* | P3 · 0·0·2 | S | `apps/desktop/renderer/src/CodeMap.tsx:7407,7462` |
| **W-079** | `onInit` is not synchronous with mount — `@xyflow/react` fires it via `setTimeout(..., 1)` once `viewportInitialized` flips. *(was p0-2bd)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:1912` |
| **W-080** | `NodeRiskSignalSections` computes all three signal selections and then calls `hasVisibleRiskSignals`, which recomputes and re-sorts all three; the Node Detail panel's wrapper gate calls it a third time. *(was p0b1f)* | P3 · 0·0·1 | S | `apps/desktop/renderer/src/riskSignals.tsx:243` |
| **W-081** | Sweep for other tests that assume a layout premise rather than establish one — the shape that cost three wrong diagnoses on 2026-10-25, and which times out instead of failing an assertion. *(was G-P4-e)* | P4 · 0·0·0 | M | `apps/desktop/renderer/src/*.dom.test.tsx` |

### Opening a project, and the backend's lifecycle

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-082** | Symlinked directories are invisible to the child-repo search in `findGitRootDownward` (uses `entry.isDirectory()`, which is false for symlinks). *(was 1-1a)* | P2 · 1·1·1 | S | `apps/desktop/main/git-detect.ts:81,91` |
| **W-083** | The indexing backend holds a machine-wide single-instance lock, so driller's Graph Service collides with any `codebase-memory-mcp` already running — a developer's own editor tooling, typically — and the session cannot index until that one is stopped. driller always spawns and never detects-and-connects; `stopCbmDaemon` only retires a daemon on shutdown. *(was 1-2p1a)* | P2 · 1·1·1 | M | `services/graph-service/mcp-client.ts:358` |
| **W-084** | `findGitRootDownward`'s child-repo search is DFS, not BFS, so the "nearest" descendant repo isn't guaranteed when multiple candidates exist at different depths. *(was 1-1b)* | P3 · 0·1·1 | S | `apps/desktop/main/git-detect.ts:94` |
| **W-085** | The Recent Projects list's existing 10-item cap (`MAX_RECENT_PROJECTS`) undermines the first-open detection proxy — a well-worn project not opened in the last 10 distinct projects falls off the list, so reopening it via "Open a… *(was 4-1b)* | P3 · 0·1·1 | M | `apps/desktop/main/settings.ts:19,79` |
| **W-086** | An e2e run cannot coexist with an ambient backend, the editor's included: `decidePreflight` refuses while any `codebase-memory-mcp` process is alive. Maintainer friction, deliberately not loosened — loosening a safety check to make a run go green is the wrong way round. *(was G-P4-d)* | P4 · 0·0·0 | M | `e2e/harness.ts` (`decidePreflight`) |

### Path Trace behaviour

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-087** | Path Trace's substring tier matches a Node's `name` only, never its `id`, so a plausible partial-file-path query returns `no-path-found` even though ids follow a path+symbol scheme and that is a reasonable query shape. *(was 1-9p1c)* | P2 · 1·1·1 | S | `packages/graph-contracts/src/index.ts:260` |
| **W-088** | After picking a disambiguation candidate the search input still shows the original ambiguous text and nothing says which candidate was chosen — so re-submitting silently re-runs the ambiguous query rather than anything to do with the pick. *(was 1-9p3b)* | P2 · 1·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx` |
| **W-089** | When parallel `CALLS` edges exist between the same two Nodes (acknowledged as possible by `toFlowEdges`'s own comment: "(source, target, kind) can repeat if the graph has parallel edges"), the highlight logic keys only by… *(was 1-9p2b)* | P3 · 0·1·1 | M | `apps/desktop/renderer/src/CodeMap.tsx:2558-2567` |

### Unbounded inputs, stores and logs

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-090** | Node records only accumulate: nothing prunes an entry when the Node it describes disappears on a later re-index (a deleted or renamed function), so the store grows for the life of a project. There is no prune, evict or delete path at all. *(was 1-5p1b)* | P2 · 0·1·2 | S–M | `services/graph-service/node-record-store.ts` |
| **W-091** | `handleReadSourceRange` reads files as UTF-8 with no encoding detection — a binary or non-UTF-8-encoded source file renders as garbled/replacement-character text with no error surfaced. *(was 1-3p1d)* | P3 · 0·1·1 | S | `apps/desktop/main/index.ts:1629` |
| **W-092** | The relaxed CSP (`style-src 'self' 'unsafe-inline'`, added to unblock Vite's dev-server HMR style injection) ships unconditionally in `index.html`, including in production builds that don't actually need it (Vite extracts CSS to a… *(was 1-3p2d)* | P3 · 0·1·2 | S | `apps/desktop/renderer/index.html:20` |
| **W-093** | `toProjectRelativePosixPath`'s escape-outside-project-root detection only fires for an absolute input path; an already-relative path containing `../` traversal segments (e.g. *(was 1-7b)* | P3 · 0·0·1 | S | `services/graph-service/project-path.ts:72` |
| **W-094** | `toProjectRelativePosixPath` doesn't special-case an empty-string or whitespace-only path — it silently normalizes to `''` with no diagnostic, rather than flagging the degenerate input. *(was 1-7c)* | P3 · 0·1·1 | S | `services/graph-service/project-path.ts:65-82` |
| **W-095** | `traceCallPath`'s Graph Service handler has no cap or pagination on the returned `path` array size for a large or densely connected reachable subgraph before it's serialized across the `utilityProcess` boundary and… *(was 1-9p1d)* | P3 · 0·1·1 | S | `packages/graph-contracts/src/index.ts:71` |
| **W-096** | `diagnostic.log` has no cap on individual entry/query size and no rotation, size cap, or retention policy — it grows unboundedly via `appendFile` for the life of the install. *(was 1-9p4b)* | P3 · 0·1·1 | S | `apps/desktop/main/diagnostic-log.ts:40-42` |
| **W-097** | The `blastRadius:expand` IPC handler validates that `nodeIds` is a string array but imposes no upper bound on its length, so an arbitrarily large array is forwarded straight into the Graph Service's BFS seed set with no sanity cap. *(was 3-2p1b)* | P3 · 0·1·1 | S | `apps/desktop/main/index.ts:2297` |
| **W-098** | The `blastRadiusExpand` IPC call now has a real UI trigger with no size cap on the seed-Node-id array it sends, so Phase 1's own already-deferred "no upper bound on `nodeIds` array length" gap is now concretely reachable via ordinary… *(was 3-2p2a)* | P3 · 0·1·1 | S | `apps/desktop/main/index.ts:2297` |

### Local model download and hardware gating

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-099** | `selectModelTier` picks the model tier from total system RAM (`os.totalmem()`), not RAM actually available at download time — a machine with plenty of installed RAM but currently memory-starved by other running apps still gets the… *(was 1-5p1a)* | P3 · 0·1·1 | S | `services/graph-service/model-manager.ts:96` |
| **W-100** | An in-flight model download has no abort/cleanup path on app shutdown — quitting mid-download of the ~1GB file is very likely killed uncleanly within the existing ~2s forced-kill grace window, unlike the deliberate care taken for the… *(was 1-5p1d)* | P3 · 0·1·1 | S | `services/graph-service/model-manager.ts` |
| **W-101** | If the hardware-selected model tier's download or checksum verification fails, there's no automatic fallback attempt against the other tier before surfacing the error. *(was 1-5p1e)* | P3 · 0·1·1 | S | `services/graph-service/model-manager.ts:96` |
| **W-102** | No disk-space pre-check before the ~1GB model download — a full disk surfaces whatever generic I/O error the downloader happens to throw, rather than a clear, specific "not enough disk space" message. *(was 1-5p1f)* | P3 · 0·1·1 | S | `services/graph-service/model-manager.ts` |

### Accessibility, focus and ARIA

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-103** | `editorPreferenceSaveError`'s inline error `<p role="alert">` isn't wired via `aria-describedby` to the radio-group `<fieldset>`, so a screen-reader user who tabs back into the controls later has no persistent indication the last save… *(was 1-10p1c)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/Settings.tsx:1496-1499` |
| **W-104** | The "Open in external editor" button and `.code-map__source-close` have no `:focus-visible` styling, unlike this file's other interactive controls; separately, `OpenInEditorResult`'s `'ok'` case carries no data indicating which launch… *(was 1-10p2c)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/styles.css:3400` |
| **W-105** | The step-list's numbered index badge (`.code-map__path-trace-step-index`) is `aria-hidden="true"`, leaving no explicit "step N" label available to assistive tech beyond whatever ordinal position a screen reader infers from… *(was 1-9p2e)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/pathTraceSteps.tsx` |
| **W-106** | The disambiguation notice's `role="region"` label and its `role="status"` paragraph carry near-duplicate visible text ("Multiple matches — pick one" / "Multiple matches found — pick one to trace:"), risking a double screen-reader… *(was 1-9p3c)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:1847-1906` |
| **W-107** | The "Dismiss" button/comment is duplicated identically across the `found`/`no-path-found`/`ambiguous` blocks in `CodeMap.tsx` instead of factored into one shared render helper; separately, `no-path-found` wraps its notice in an extra… *(was 1-9p4d)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/pathTraceSteps.tsx:292` |
| **W-108** | The depth stepper's `+`/`−` buttons have no focus-redirect when they become `disabled` at the min/max bound — a keyboard user repeatedly pressing `+` until it disables will typically lose focus to `<body>` with no redirect to the… *(was 3-2p2f)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:9528,9544` |
| **W-109** | The Node detail dialog's accessible name is `Node detail: ${node.name}` and its header renders the bare name, so two same-named Nodes in one cluster — exactly the case the row label was built to disambiguate — open two dialogs… *(was p0-2cb)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/nodeDetail.tsx` |
| **W-110** | While degraded, two identically-labelled Retry buttons render (map notice and footer), and a disabled action's reason lives only in `title`, which keyboard and screen-reader users can't reach on a disabled button. *(was p0-3d)* | P3 · 0·1·1 | S | `CodeMap.tsx:9557` |
| **W-111** | The new `.code-map__pr-review-toolbar`'s `role="toolbar"` wraps a free-text `<input type="text">` — ARIA's toolbar pattern assumes a roving-tabindex/button-like widget model, which can interact awkwardly with normal text-editing… *(was 3-1p2c)* | P3 · 0·1·1 | M | `apps/desktop/renderer/src/CodeMap.tsx:9372` |
| **W-112** | Caller/callee affordance `<button>`s are nested inside the Node card's own `role="button"` container — a known interactive-in-interactive ARIA anti-pattern that can produce inconsistent screen-reader announcement/focus-order behavior… *(was 1-4c)* | P3 · 0·1·2 | L | `apps/desktop/renderer/src/CodeMap.tsx:3152` |

### Switches with no exhaustiveness arm

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-113** | `GraphServiceStatusBadge`'s switch over `GraphServiceState` has no exhaustiveness fallback (`default`/`never` check) — an unrecognized future state value would silently render `undefined` instead of a visible fallback. *(was 1-2p2d)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/statusLine.ts:134` |
| **W-114** | `formatHardwareAdvisory`'s switch has no exhaustiveness fallback for an unrecognized `reason`, and `isHardwareAdvisoryMessage` doesn't validate `reason` is a known value before it reaches that switch. *(was 1-5p3c)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/App.tsx:1428-1430` |
| **W-115** | `handleComputeDiffScope`'s `.then` switch over `DiffScopeResult['status']` has no `default`/exhaustiveness fallback — an unrecognized future status value would leave `diffScopeState` stuck at `'loading'` forever with no feedback. *(was 3-1p2d)* | P3 · 0·1·1 | S | `apps/desktop/renderer/src/CodeMap.tsx:614-622` |
| **W-116** | `computeBlastRadiusExpansionResult`'s "No project has finished indexing yet." error message conflates two distinct states — genuinely no project indexed, versus a project indexed but whose Code Map hasn't been fetched even once yet… *(was 3-2p1a)* | P3 · 0·1·1 | S | `services/graph-service/index.ts:694,898,2117,2483,2596,2756,3040,3069,3267` |

### Test-coverage gaps the suite did not close

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-117** | The checksum comparison in `ensureLocalModel` has no test, so a single-character change (`!==` → `===`) silently defeats AD-18's "never a silently partial model" with nothing — not typecheck, not lint — able to catch it. The IPC dispatch half of this finding is now pinned; the vendoring walk and `isModelStatusMessage` are not. *(was 1-5p1g)* | P2 · 0·2·1 | S | `apps/desktop/main/code-map-requests.test.ts:359` |
| **W-118** | No automated test framework exists yet — git-detect.ts's parent/child relation logic, Recent Projects dedup/truncation logic, and the Graph Service spawn-failure path are only verified live/manually, with no regression guard. *(was 1-1c)* | P3 · 0·1·0 | S | `apps/desktop/main/settings.ts:79` |
| **W-119** | No automated regression tests exist for the new hand-rolled `query_graph` plain-text table parser (`parseQueryGraphRows`/`tokenizeQueryGraphRowLine`) or the new path-traversal containment guard in `handleReadSourceRange` — both are… *(was 1-3p1c)* | P3 · 0·1·0 | S | `apps/desktop/main/index.ts:1539-1585` |
| **W-120** | No automated tests exist for the coverage-gap path-matching logic (`toProjectRelativePosixPath`/`classifyNode`) or the generation-invalidation guard across project switches (`activeSummaryGenerationId`/`isSuperseded`). *(was 1-5p2e)* | P3 · 0·1·0 | S | `services/graph-service/project-path.ts:65` |
| **W-121** | No automated tests exist for `postHardwareAdvisory`'s once-per-reason gating, `recordOutcome`'s threshold-crossing arithmetic, `formatHardwareAdvisory`'s text mapping, or `isTimeoutError`'s classification. *(was 1-5p3g)* | P3 · 0·1·0 | S | `services/graph-service/model-download-gating.switch.test.ts:82` |
| **W-122** | No automated tests exist for the Linux insecure-keystore acknowledgment gate or for the guarantee that the encryption-failure catch path never logs raw key material or the full error object. *(was 1-6p1i)* | P3 · 0·1·0 | S | `apps/desktop/main/key-boundary.test.ts:193-226` |
| **W-123** | `resolveEntryNode`'s new `'ambiguous'` branch (the tier-based match-count check, the exact-id tier's exemption from it, and the candidate sort order) has zero automated regression coverage — the only documented expectation is… *(was 1-9p3a)* | P3 · 0·1·0 | S | `packages/graph-contracts/src/index.ts:240-270` |
| **W-124** | The new `diagnostic:log` IPC handler's validation branch, `appendDiagnosticLogEntry`'s own write/failure-swallow path, and the "Dismiss" button's panel-reset behavior in `CodeMap.tsx` all have zero automated regression coverage. *(was 1-9p4a)* | P3 · 0·1·0 | S | `apps/desktop/main/index.ts:2386-2410` |
| **W-125** | Phase 2 adds a new module-level cache (`activeCoverageSummary`) and four new externally-reachable MCP endpoints with zero automated test coverage, widening the same gap Phase 1's own deferred-work entry already logged for the… *(was 5-1p2d)* | P3 · 0·1·0 | S | `services/graph-service/scoped-code-map.agent.test.ts:199-252` |
| **W-126** | The `fix-7` e2e journey asserts `--border-strong` while the stylesheet paints `--border-control`, so the e2e leg cannot currently certify anything. Fixing the assertion and re-running `npm run e2e` is what restores the verification row in status.md. *(was G-P3-1)* | P3 · 0·1·0 | S | `e2e/journeys/fix-7.e2e.ts:261` against `apps/desktop/renderer/src/styles.css:1481` |
| **W-127** | No test can reach WHICH JSX block reads which field of `resolveCodeMapSurfaces`' record. The record's contents are pinned exhaustively and the predicates can no longer be swapped for one another at a call site, but nothing verifies… *(was p0-2be)* | P3 · 0·1·0 | S | `CodeMap.focusRescue.dom.test.tsx:386-390` |
| **W-128** | Nothing verifies that the Health Audit grid's `onActivateNode` is the Node-detail open path: swapping `openNodeDetail` for `activateNode` or a no-op at the call site keeps the whole suite green. *(was p0-2cc)* | P3 · 0·1·0 | S | `apps/desktop/renderer/src/CodeMap.healthAuditRow.test.ts:37,324` |

### Diagnostics and the coverage input

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-129** | Errors thrown from `ipcMain.handle` reach the renderer prefixed "Error invoking remote method '<channel>': Error: …", and notices built from `error.message` show that prefix to the user. A strip helper exists but only inside Settings; it belongs at the preload or notice boundary, where it would fix every site. *(was p2-1b)* | P2 · 0·1·2 | S | `apps/desktop/renderer/src/Settings.tsx:316-325` |
| **W-130** | `hasFunctionHit` trusts an LCOV record's line and never matches the function name, so with this repo's esbuild loader about half the `FN:` records land early — on the source-mapped end of the preceding line — and a misplaced record sitting inside the previous function's range proves it `covered`. Either find a loader recipe that places them correctly, or match the record's name to the Node's before trusting its line. *(was p5-ia)* | P2 · 0·2·1 | S | `services/graph-service/lcov.ts:308-328` |
| **W-131** | No observability exists for systematic baseline-capture failures (e.g. permissions, a network-mounted filesystem) — unlike summary generation's own degenerate-rate tracking, a Node whose baseline repeatedly fails to capture has no… *(was 1-8p1c)* | P3 · 0·1·0 | S | `services/graph-service/summary-generator.ts:481` |
| **W-132** | `live-ui-test-tracker.md` is cited as the register for owed live checks — by this file's own header, by five entries and by roughly thirty "live check owed" markers — and does not exist. Either recreate it or fold its rows into status.md and drop the pointer. *(was G-P3-2)* | P3 · 0·1·0 | S | absent; cited from `docs/status.md` and the rows under *Needs a run* |
| **W-133** | `DiagnosticLogEntry`'s validator in `apps/desktop/main/index.ts` is a single hand-rolled `if` checking exactly the `'path-trace-dismissed'` shape — adding a second `eventType` member (the future Epic 2 Risk Overlay reuse this type is… *(was 1-9p4c)* | P4 · 0·0·0 | S | `apps/desktop/main/index.ts:2386-2405` |

### Doc truth and open founder decisions

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-134** | prd.md asserts two things the code does not do: FR14 still says the agent surface is "five distinct operations" (six shipped, entry candidates being the sixth), and UJ-2 still says driller "indexes progressively", which arc42 §11 records as deliberately not built. *(was G-P3-4)* | P3 · 0·1·1 | S | `docs/prd.md` (FR14, UJ-2) |
| **W-135** | Founder decisions surfaced by the doc sweep: (1) AD-18 names Ollama, which is not built: build it, or drop it from AD-18? (2) AD-3 names shadcn/ui, which is not used: formally drop it? (3) AD-17 and Qodo: is PR-Agent writing then… *(was p3-1-4b)* | P3 · 0·1·1 | S | `docs/arc42.md:61` |
| **W-136** | Small code and doc leftovers: - the stale tree-sitter comment at `apps/desktop/forge.config.ts:200-202` (a code edit, out of the doc-only sweep); - arc42 §3 names OpenAI as an example provider, but only `@anthropic-ai/sdk` is… *(was p3-1-4c)* | P3 · 0·1·0 | S | `apps/desktop/forge.config.ts:203-205` |

### Dev fixtures and instrumentation

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-137** | `apps/desktop/renderer/src/devFixture.ts`'s scale-testing fixture (built for Story 1.3 Phase 2's 10,000-Node validation) never generates a Node with `stale: true`, so the new Staleness Indicator's rendering/layout is never exercised… *(was 1-8p3b)* | P4 · 0·0·0 | S | `apps/desktop/renderer/src/devFixture.ts` |
| **W-138** | `devFixture.ts`'s 10k-Node profiling fixture hardcodes `riskSignals: []` for every synthetic Node even though it already generates synthetic `edges` — so once Phase 3 builds the signal-strip UI, this fixture's whole stated purpose… *(was 2-1p1a)* | P4 · 0·0·0 | S | `apps/desktop/renderer/src/devFixture.ts:122` |
| **W-139** | `devFixture.ts` (the codebase's own established tool for validating LOD/clustering behavior and performance at the 10,000-Node dev-fixture scale) sets `riskSignals: []` on every generated node, so the new heatmap feature has zero… *(was 4-1d)* | P4 · 0·0·0 | S | `apps/desktop/renderer/src/devFixture.ts:122` |
| **W-140** | The dev-fixture latency instrumentation no longer covers the source path at all. `selectionStartRef` starts in `activateNode` and is now read back against `nodeDetail`; the Source pill calls `openSourceForNode` directly, so… *(was p0b1h)* | P4 · 0·0·0 | S | `apps/desktop/renderer/src/CodeMap.tsx:6503-6515` |

### Naming and structural debt

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-141** | The `'vscode' \| 'jetbrains' \| 'system-default'` enum check is hand-repeated in three places (the IPC handler, `setEditorPreference`, `coerceEditorPreference`) with no single source of truth; separately… *(was 1-10p1b)* | P4 · 0·0·0 | S | `apps/desktop/main/editor-settings.ts:44,123` |
| **W-142** | The Code Map canvas hardcodes `colorMode="dark"` on `<ReactFlow>`, while the rest of the app's styling uses theme-aware CSS custom properties — a light-mode consistency gap if/when light mode is wired up. *(was 1-3p1b)* | P4 · 0·0·0 | S | `apps/desktop/renderer/src/CodeMap.tsx:9699` |
| **W-143** | The `{id, name}[]` candidate shape is duplicated verbatim across `packages/graph-contracts/src/index.ts` (`PathTraceResult`) and `apps/desktop/renderer/src/CodeMap.tsx` (`PathTraceState`) with no shared named type; separately… *(was 1-9p3d)* | P4 · 0·0·0 | S | `packages/graph-contracts/src/index.ts:71` |
| **W-144** | `BidirectionalAdjacency`/`buildBidirectionalAdjacency` keep their "Bidirectional" names although the structure now holds separate `forward`/`backward` maps (the merged `neighborsById` is gone), which suggests the old undirected… *(was p0-5c)* | P4 · 0·0·0 | S | `packages/graph-contracts/src/index.ts:300-327` |

### Packaging and the release pipeline

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-145** | The packaging `afterCopy` hook vendors each dependency's entire directory (READMEs, tests, `.ts`/`.map` source files included) with no filtering, bloating the packaged app beyond runtime need. *(was 1-5p1c)* | P4 · 0·0·0 | S | `apps/desktop/forge.config.ts:184-193` |
| **W-146** | Build the release pipeline AD-22 already documents as shipped: `@electron-forge/publisher-github`, `update-electron-app`, and macOS/Windows code signing. None of it exists (see P3-1 for the evidence). *(was NONE-41)* | P4 · 0·0·0 | L | `apps/desktop/forge.config.ts` |

### Founder feature requests

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-147** | Add a second "boundary/target" input to Path Trace so a Supervising Engineer can request the path (or all paths) between two named Nodes, not just the full reachable set from one entry point. *(was 1-9p1a)* | P4 · 0·0·0 | M | `packages/graph-contracts/src/index.ts:71` |
| **W-148** | Add an exportable map with specific format (could be markdown or other format) that can be added to a codebase and git-tracked. *(was 1-3p2e)* | P4 · 0·0·0 | L | nothing implements it — no export or import path exists |
| **W-149** | Add recommendation for PR size in PR review mode. This could be useful in cases where we have driller open while our AI agents are working on a PR. Driller could recommend when the context is good enough to create a PR and any added… *(was 2-1a)* | P4 · 0·0·0 | L | `apps/desktop/renderer/src/prReviewMetrics.tsx` |
| **W-150** | True progressive/partial Code Map rendering during an in-flight index (literal partial-Node-map availability before indexing fully completes) does not exist anywhere in the app — `codebase-memory-mcp`'s `index_repository` is a single… *(was NONE-01)* | P4 · 0·0·0 | XL | `services/graph-service/mcp-client.ts:375-390` |

### Whether driller works as a product

| ID | Work | Tier · B·H·R | Effort | Where |
| --- | --- | --- | --- | --- |
| **W-151** | Product success metrics are unestablished: daily founder use, review speed and confidence against the prior diff workflow, and independent organic adoption are jointly required, and none is measured. The only item here that bears on whether driller works as a *product* rather than as software. Keep measurements local and voluntary rather than introducing telemetry. *(was G-P4-c)* | P4 · 0·0·0 | L | nothing measures it |

### Needs a run, not a reader

These cannot be settled by reading — each names the kind of run it needs. No
verdict is guessed. Most were already owed live checks pointing at a register
that does not exist (`W-132`), which is why they went unmeasured.

| ID | Work | Tier · B·H·R | Effort | Needs |
| --- | --- | --- | --- | --- |
| **W-152** | The accessibility pass over the review journey. NFR5's two floors hold (nothing distinguished by colour alone, a keyboard path exists); real speech output, focus under clustering and culling, and zoom have not been checked live. *(was G2-7)* | P2 · 1·1·1 | M | needs live app run, with a screen reader |
| **W-153** | A real paid cloud summary call, and a real backend switch with a stored key. The key handling and switch-failure messaging are tested; nothing has exercised the paid path end to end, so the Cloud backend stays live-unverified. *(was CLOUD-LIVE)* | P3 · 0·1·1 | S | needs a real cloud account and a paid call |
| **W-154** | Similar → Go to on a dense real map. *(was G-P3-9)* | P3 · 0·1·0 | S | needs live app run on driller/app |
| **W-155** | AD-15 performance budgets, and packaged-build startup on the intended platforms. One live datum (2026-10-25): a *warm* re-index of driller/app reported 5,501 Nodes / 27,931 edges in 5 s with one file partially parsed — a single observation, not a benchmark. *(was G-P4-b)* | P4 · 0·0·0 | L | needs a benchmark run, and a packaged build on each platform |
| **W-156** | The new `.code-map__path-trace` search toolbar (top-left) and the existing `.code-map__history-toolbar` (top-right) can visually collide at narrow viewport widths, despite being positioned at opposite corners. *(was 1-9p2d)* | — | S | needs a live app run at a narrow window width |
| **W-157** | `HEALTH_CLUSTER_LIMIT = 12` and `HEALTH_CLUSTER_NODE_LIMIT = 8` are the implementer's own numbers — the spec mandated caps and remainders but named no values, and the Health Audit mockup shows 3 cards of 3 rows. *(was p0-2ac)* | — | S | needs a live rendered grid to judge |
| **W-158** | The card's affordance row is now unconditional (every Node has source), so previously-bare isolated Nodes grew a pill row, against a fixed `NODE_ROW_GAP` of 110px with no `max-height` on the card. *(was p0b1g)* | — | S | needs a live app run at real card density |
| **W-159** | P1-2/P1-3's live checks are owed — (1) after a model-failure Retry succeeds with a map loaded, summaries *and* LLM judgments resume for pending Nodes; (2) the footer Retry through preload→main, and the "Graph Service isn't running"… *(was p1-2-3a)* | — | S | needs a live app run with a real model failure |
| **W-160** | Owed in-app check (P1-7): each notice family in light/dark, greyscale and minimum width; the ⓘ glyph's baseline/font fallback; amber/accent glyph contrast on `panel-alt`; VoiceOver reading the tone prefixes and the distinct Retry… *(was p1-7a)* | — | S | needs a live app run — greyscale, font fallback, computed glyph contrast and VoiceOver |
| **W-161** | Owed in-app check (P2-4): both pills on a well-connected Node; clicking through the neighbours and back via the origin button; a search replacing the trace; a hub with more than 50 neighbours; IMPORTS/USAGE edges lighting up. *(was p2-4a)* | — | S | needs a run |
| **W-162** | Owed in-app check (P2-6): save, remove and re-save a key; confirm the ciphertext is gone from `driller-backend-settings.json`; the paused-cloud notice. *(was p2-6b)* | — | S | needs a live app run with a real key |
| **W-163** | Owed in-app check (P2-9): every matrix row; both screens at 80% and 200%; Ctrl+Plus and the numpad keys on Windows/Linux; Ctrl+wheel and pinch staying within the clamp; Cmd+O with no window open on macOS. *(was p2-9a)* | — | S | needs a run |
| **W-164** | Packaged builds may be unable to start the graph backend. `resolveBackendCommand` launches `codebase-memory-mcp` as `process.execPath` + `bin.js` (`services/graph-service/mcp-client.ts:146-148`) with no `ELECTRON_RUN_AS_NODE`. *(was p3-1-4a)* | — | S | needs a packaged build (`npm run make` plus a launch) |
| **W-165** | when the canvas container measures 0×0 at mount, React Flow falls back to a 500×500 stand-in. CodeMap's first fit uses that size and never re-fits when the real size arrives, so the map would open mis-fitted. *(was p4-8ca)* | — | S | needs a live app run (open a project with the window minimised or the layout collapsed) |
| **W-166** | twice in ~12 full e2e runs the app window's page closed mid-journey (Playwright 'close', no renderer 'crash' event, nothing in main's output) — once in p2-1 right after 'Retry the Graph Service', once in p2-5 during the first index. *(was p4-8ia)* | — | S | needs live e2e runs to recur |

## Tier index

| Tier | Count | IDs |
| --- | --- | --- |
| **P0** | 1 | `W-001` |
| **P1** | 5 | `W-002`, `W-003`, `W-004`, `W-005`, `W-012` |
| **P2** | 48 | `W-006`, `W-013`, `W-014`, `W-015`, `W-016`, `W-017`, `W-018`, `W-019`, `W-020`, `W-021`, `W-022`, `W-023`, `W-024`, `W-025`, `W-027`, `W-028`, `W-029`, `W-030`, `W-031`, `W-033`, `W-034`, `W-035`, `W-036`, `W-037`, `W-038`, `W-047`, `W-048`, `W-049`, `W-050`, `W-058`, `W-059`, `W-060`, `W-061`, `W-062`, `W-063`, `W-067`, `W-068`, `W-075`, `W-076`, `W-082`, `W-083`, `W-087`, `W-088`, `W-090`, `W-117`, `W-129`, `W-130`, `W-152` |
| **P3** | 82 | `W-007`, `W-008`, `W-009`, `W-010`, `W-011`, `W-026`, `W-032`, `W-039`, `W-040`, `W-041`, `W-042`, `W-043`, `W-044`, `W-045`, `W-046`, `W-051`, `W-052`, `W-053`, `W-054`, `W-055`, `W-056`, `W-057`, `W-064`, `W-065`, `W-066`, `W-069`, `W-070`, `W-071`, `W-072`, `W-073`, `W-074`, `W-077`, `W-078`, `W-079`, `W-080`, `W-084`, `W-085`, `W-089`, `W-091`, `W-092`, `W-093`, `W-094`, `W-095`, `W-096`, `W-097`, `W-098`, `W-099`, `W-100`, `W-101`, `W-102`, `W-103`, `W-104`, `W-105`, `W-106`, `W-107`, `W-108`, `W-109`, `W-110`, `W-111`, `W-112`, `W-113`, `W-114`, `W-115`, `W-116`, `W-118`, `W-119`, `W-120`, `W-121`, `W-122`, `W-123`, `W-124`, `W-125`, `W-126`, `W-127`, `W-128`, `W-131`, `W-132`, `W-134`, `W-135`, `W-136`, `W-153`, `W-154` |
| **P4** | 19 | `W-081`, `W-086`, `W-133`, `W-137`, `W-138`, `W-139`, `W-140`, `W-141`, `W-142`, `W-143`, `W-144`, `W-145`, `W-146`, `W-147`, `W-148`, `W-149`, `W-150`, `W-151`, `W-155` |
| **Unscored (needs a run)** | 11 | `W-156`, `W-157`, `W-158`, `W-159`, `W-160`, `W-161`, `W-162`, `W-163`, `W-164`, `W-165`, `W-166` |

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
