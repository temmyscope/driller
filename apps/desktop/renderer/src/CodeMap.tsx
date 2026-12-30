/**
 * The Code Map (Story 1.3): `@xyflow/react`'s `<ReactFlow>` over the real
 * Node/edge data fetched via `window.driller.getCodeMap()` (AD-3).
 *
 * Phase 1 shipped no LOD/clustering (fine at this repo's real scale, ~200
 * nodes, live-verified). Phase 2 (this revision) wires in the shared LOD
 * module from `apps/desktop/renderer/map/lod/` (AD-2): below
 * `LOD_ZOOM_THRESHOLD`, Nodes below the spatial-grid clustering threshold
 * render as lightweight cluster cards instead of live rich Node components;
 * `onlyRenderVisibleElements` adds `@xyflow/react`'s own viewport culling.
 * A dev-only synthetic fixture (`devFixture.ts`, `?fixtureNodes=N`) is how
 * this was validated at 10,000-Node scale (epics AC) without a shipped
 * feature or new IPC surface. Every Node's identifier is always shown
 * verbatim and monospace (Always) — never affected by summary state.
 *
 * Story 1.5 (Phase 2) adds the one-line summary itself: each Node card
 * additionally renders its `summaryStatus` — a real generated summary when
 * `'ready'`, a lightweight "Summary pending…" state while generation hasn't
 * reached it yet, or a distinct coverage-gap indicator when the Node's file
 * is in the current index's coverage gap set (FR5) — never a
 * confident-looking placeholder standing in for a summary that doesn't
 * exist. Batched `graphService:summaryProgress` events (AD-8) patch the
 * already-rendered node set's `summaryStatus`/`summary` in place; they never
 * trigger a full remap/refetch. Never a BI/analytics-dashboard treatment
 * (UX-DR3): no stat tiles, no data-viz divorced from the map's own
 * structure.
 *
 * Story 1.8 (Phase 4) added the inline Node Detail overlay (matching the
 * existing source-view overlay's own pattern — no shared Modal component)
 * and the on-demand single-Node regenerate action inside it, wired to
 * `window.driller.regenerateNode` — this app's first id-keyed mutating IPC
 * round-trip. On success, it patches `fetchState.nodes` in place by id, the
 * same idiom `onSummaryProgress` already uses, rather than refetching.
 *
 * P0-1 (2026-09-24) made that overlay the Node's primary surface. Story 1.8
 * reached it only through a "Details" affordance shown when a Node was
 * `summaryStatus === 'ready' && stale === true` — which is precisely the
 * condition UJ-1 step 4 excludes, so the panel was unreachable for the
 * journey that depends on it. Now:
 *  - Activating a Node card — a mouse click, or Enter/Space on the focused
 *    card — opens Node Detail, for any Node regardless of staleness or
 *    summary status (EXPERIENCE.md's IA row, "Node detail | Click/select
 *    any Node"). The "Details" affordance is gone; activation covers it.
 *  - Source viewing moved to its own Source pill in the affordance row, so
 *    it stays exactly one action away and the Interaction Primitives' trust
 *    mechanism survives in substance.
 *  - The panel carries what that IA row promises: summary/pending/
 *    coverage-gap state, staleness, the Node's risk signals (rendered by
 *    the same `NodeRiskSignalSections` the card uses — one implementation,
 *    never a fork) and a one-click source action. Regenerate stays, but is
 *    offered only on a `'ready'` Node: Story 1.8 could rely on "panel
 *    implies stale implies Regenerate makes sense," and that invariant is
 *    gone.
 *
 * Story 1.9 (Phase 2) adds the first search affordance: a persistent,
 * non-modal toolbar (never `App.tsx`'s header — Phase 1's frozen boundary)
 * that calls Phase 1's `window.driller.tracePath(query)`. On `found`, the
 * path's Nodes/edges get a distinct highlight treatment threaded into the
 * `renderedNodes`/`renderedEdges` memo below, the view fits to show the
 * whole route (`reactFlowInstanceRef`), and an ordered, clickable step list
 * renders alongside it — each entry re-using `navigateToNode` (Story 1.4),
 * never a new traversal mechanism. `no-path-found`/`error` render through
 * the shared `ActionableNotice` shape (P1-7).
 */

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  Background,
  BaseEdge,
  Controls,
  Handle,
  Panel,
  Position,
  ReactFlow,
  type Edge as FlowEdge,
  type EdgeMouseHandler,
  type EdgeProps,
  type Node as FlowNode,
  type NodeChange,
  type NodeMouseHandler,
  type NodeProps,
  type OnMove,
  type ReactFlowInstance,
  useStoreApi,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type {
  BlastRadiusExpansionResult,
  ChangedContract,
  CodeMapEdge,
  CodeMapResult,
  CodeMapNode,
  DiffScopeResult,
  EditorPreference,
  FoldedModule,
  FoldedType,
  PathTraceCandidate,
  PathTraceResult,
  PathTraceRole,
  SummaryProgressUpdate,
  SummaryStatus,
  TopLevelChangedFile,
  SectionNodeCount,
  SectionChangeCount,
  CrossSectionEdgeCount,
  DiffScopeCarryResult,
  EntryCandidate,
  EntryCandidatesResult,
  UnknownSectionResult,
} from '@driller/ipc-contracts';
import { BLAST_RADIUS_DEFAULT_HOPS, nodeDisplayName, parseTraceQuery } from '@driller/ipc-contracts';
import {
  ACTIONABLE_NOTICE_GLYPHS,
  ACTIONABLE_NOTICE_SPOKEN_PREFIX,
  ActionableNotice,
  type ActionableNoticeTone,
} from './ActionableNotice';
import { computeLOD, type Cluster, type ComputeLODResult, type LODInputNode } from '../map/lod';
import { refreshClearedNote, resolveRefreshOutcome, type CodeMapFetchReply } from './sessionView';
import { diffScopeSyncTimeFor, mapFooterState, type MapFooterState } from './appFrame';
import { EMPTY_ID_SET } from './codeMapSentinels';
import { CanvasHighlightLegend } from './canvasHighlightLegend';
import {

  formatCandidateLocation,
  formatContractDependents,
  formatCount,
  formatCountNumber,
  nodeModuleLine,
} from './format';
import { MODAL_FOCUS_FALLBACK_ID, nodeDetailOverlayOpen, sourceOverlayOpen } from './modalStack';
import { useModalLayer } from './useModalLayer';
import { samePositions, type CommunityBlock, type CommunityStructure } from './communityLayout';
import {
  buildPrReviewMetricRows,
  canvasResizeEffect,
  ChangedContractButton,
  CHANGED_CONTRACTS_APPROXIMATE_NOTE,
  codeMapTableHeightStyle,
  METRICS_TABLE_DRAGGING_ATTRIBUTE,
  metricsTableHeightFor,
  MetricsTableDivider,
  nodesWithinDepth,
  PrReviewMetricsTable,
  prSizeAdvice,
  prReviewMetricsTableFor,
  type PrReviewMetricSort,
  type PrReviewMetricsTableProps,
} from './prReviewMetrics';
import {
  CLOSED_TYPE,
  foldedTypeSourceTarget,
  foldedTypeStateAfterRefresh,
  IDLE_TRACE,
  navigateFromDetail,
  navigateFromTypeDetail,
  NO_FOLDED_TYPES,
  NO_MAP_NODES,
  NodeDetailBody,
  NOT_ON_CURRENT_MAP,
  openTestFromDetail,
  openTypeFromDetail,
  PathTraceFoldedTypeNotice,
  resolvePathTraceQuery,
  switchSectionFromDetail,
  TypeDetailBody,
  TypeDetailHead,
  TypeGoneNotice,
  type TypeDetailState,
} from './nodeDetail';
import {
  GRAPH_SERVICE_UNAVAILABLE_HINT_ID,
  GRAPH_SERVICE_UNAVAILABLE_TITLE,
  serviceActionProps,
  sectionSwitchButtonProps,
} from './actionAvailability';
import {
  groupNodesIntoHealthClusters,
  HealthAuditClusterGrid,
  type HealthClusterGrouping,
} from './healthAudit';
import { DismissButton, FoundTraceSteps, NoRouteNotice, pathTraceNotFoundText, pathTraceTargetNotFoundText, RouteExtendsBeyondLine } from './pathTraceSteps';
import {
  applyLlmJudgment,
  NodeRiskSignalSections,
  type RiskSignalFamilyToggles,
} from './riskSignals';
import type {
  CanvasPopulation,
  CodeMapMode,
  FoldedCanvasElements,
  FoldedCanvasNode,
  NodeDetailState,
  SourceTarget,
  SourceViewState,
} from './codeMapTypes';
import type { CommunityPartition } from './communities';
import {
  collapsedCommunityIds,
  communityCardAriaLabel,
  communityCardCohesionText,
  communityCardNodesText,
  communityCardOutsideText,
  communityCards,
  communityLinkEdges,
  communityViewApplies,
  communityViewMode,
  communityViewNotice,
  communityViewPopulation,
  expandedForMode,
  formatCommunityAnnouncement,
  formatCommunityHistoryAnnouncement,
  isCommunityCardId,
  isCommunityLinkEdgeId,
  NO_EXPANDED_COMMUNITIES,
  partitionNodeCount,
  planCommunityToggle,
  type CommunityCard,
  type CommunityLinkEdge,
  type CommunityStep,
  type CommunityViewMode,
  type CommunityViewNotice,
  type ExpandedCommunities,
} from './communityView';
import { fullGridOf, fullStructureOf, type FullGrid } from './fullLayout';
import { SECTION_SWITCH_UNAVAILABLE_HINT, selectedSectionTabId } from './SectionBar';
import {
  loadEntryPins,

  pinSaveOutcome,
  planPinToggle,
  PIN_LIMIT_TEXT,
  saveEntryPin,
} from './entryPins';
import {
  candidateAriaSuffix,
  candidateLoadedBy,
  candidatesById,
  isPinnedCandidate,
  PINNED_BADGE_TEXT,
  initialRevealState,
  rebaseRevealHistory,
  refreshRevealState,
  drawnRevealState,
  formatCandidateReason,
  hiddenNavigationTarget,
  layeredLayout,
  revealCardPitch,
  needsRevealListing,
  NODE_COLUMN_GAP,
  NODE_ROW_GAP,
  revealedPopulation,
  revealKey,
  revealListingReplyOutcome,
  revealNoticeFor,
  revealSwitchMessage,
  startRevealListing,
  decideRevealView,
  isCanvasRevealNotice,
  revealCapText,
  REVEAL_SWITCH_STATUS_MS,
  revealEndsFirstFitWait,
  revealRefitOnListing,
  revealStatusText,
  revealViewRequestForToggle,
  applyRevealTransition,
  announcementSteps,
  canGoBack,
  canGoForward,
  expandStub,
  formatRevealAnnouncement,
  formatRevealHistoryAnnouncement,
  historyMove,
  historyWithoutEntry,
  historyWithoutReveals,
  planRevealDrill,
  REVEAL_STEP_STALE_TEXT,
  revealFocusRescue,
  historyButtonFocusTarget,
  historyFocusFallback,
  pushHistoryEntry,
  restoreRevealSnapshot,
  revealDrillKey,
  REVEAL_LAYER_CAP,
  revealAuxCards,
  revealCrossSectionNote,
  revealDrillButtonText,
  revealDrillControls,
  revealDrillGraphFor,
  revealRefText,
  revealStubText,

  relationEdges,
  REVEAL_EDGE_LEGEND,
  SHARED_REACH_EDGE_ID_PREFIX,
  sharedReachArc,
  sharedReachPartners,
  type RevealRelationEdge,
  type RevealDrillGraph,
  type HeldReveal,
  type HistoryEntry,
  type HistoryMove,
  historyWithoutMissingNodes,
  type NavigationHistory,
  type RevealHistoryEntry,
  type RevealStep,
  type RevealAuxCard,
  type RevealDrillControl,
  type RevealNotice,
  type RevealCardSize,
  type RevealState,
  type RevealViewMode,
  type RevealViewRequest,
  type SavedFullViewport,
  type Viewport,
} from './revealView';

export type FetchState =
  | { status: 'loading' }
  | {
      status: 'ready';
      nodes: CodeMapNode[];
      edges: CodeMapEdge[];
      /** P2-5: Nodes the indexing scope filter removed (`CodeMapResult.hiddenByScope`). */
      hiddenByScope: number;
      /** P2-5: the scope that filter used (`CodeMapResult.appliedScope`); `[]` means none. */
      appliedScope: string[];
      /** P4-2 phase 3b: the Type/Interface Nodes folded off this map (`CodeMapResult.foldedTypes`). */
      foldedTypes: readonly FoldedType[];
      /**
       * P4-2 phase 3c: the Module Nodes folded off this map
       * (`CodeMapResult.foldedModules`) — read only by the "Show types &
       * modules" canvas toggle. Absent means none (e.g. the dev fixture).
       */
      foldedModules?: readonly FoldedModule[];
      /**
       * P4-4 phase 1c: the section this map is for (`CodeMapResult.section`),
       * `null` for the whole scope. Absent means the whole scope (the dev fixture).
       */
      section?: string | null;
      /**
       * P4-4 phase 1c: the Section bar's tabs (`CodeMapResult.sections`) —
       * whole-scope counts per section, even in a section's reply. Absent means none.
       */
      sections?: readonly SectionNodeCount[];
      /**
       * P4-4 phase 3b: the reply's `crossSectionEdges` (P4-4g) — read only by
       * the footer line (`mapFooterState`). Absent means none.
       */
      crossSectionEdges?: readonly CrossSectionEdgeCount[];
    }
  | { status: 'error'; message: string };

/**
 * The Node Detail panel's Regenerate button state — mirrors Settings.tsx's
 * `KeyEntryState` shape (a similar "idle/in-flight/error" async-action
 * pattern), simplified: no `'warning'` state exists for this action.
 */
export type RegenerateState = { kind: 'idle' | 'regenerating' } | { kind: 'error'; message: string };

/**
 * The source overlay's "Open in external editor" affordance state (Story
 * 1.10, Phase 2) — mirrors `RegenerateState`'s idle/in-flight/error shape.
 * Reset to `'idle'` whenever the source overlay opens for a (possibly new)
 * Node or closes, so a leftover error from a previous Node/attempt never
 * bleeds into the next.
 */
type OpenInEditorState =
  | { status: 'idle' }
  | { status: 'opening' }
  // W-104: where the file went, said in the source view.
  | { status: 'opened'; editor: EditorPreference; startLine: number }
  | { status: 'error'; message: string };

/**
 * The search toolbar's own result state (Story 1.9, Phase 2) — mirrors
 * `RegenerateState`'s idle/in-flight/error shape (Code Map), but carries
 * `PathTraceResult` states directly (`'found'`/`'ambiguous'`/
 * `'no-path-found'`/`'error'`) rather than collapsing them into one generic
 * error: Boundaries & Constraints requires `'no-path-found'` to render
 * "visibly distinct from the `searching` state" (UX-DR16), and distinct from
 * a real `'error'` too, so each is its own explicit state rather than folded
 * together. `'ambiguous'` (Story 1.9, Phase 3) is the same idea applied to a
 * multi-match query: it gets its own explicit state and its own Actionable
 * Notice rendering, never folded into `'found'`/`'error'`. `PathTraceResult`
 * (`@driller/ipc-contracts`, re-exported from `@driller/graph-contracts`) is
 * assignable directly into this type's `'found'`/`'ambiguous'`/
 * `'no-path-found'`/`'error'` members — `window.driller.tracePath`'s
 * resolved value is set into this state as-is, only `'idle'`/`'searching'`
 * are local additions.
 */
export type PathTraceState =
  | { status: 'idle' }
  | { status: 'searching' }
  // FIX-2: exactly the engine's `found` result — `path` (BFS visit order)
  // plus the BFS tree (`parents`/`depths`) the highlight and steps render.
  | FoundPathTrace
  // P2-4: a 1-hop trace drawn by a Node card's "called by"/"calls" pill —
  // renderer-local (no IPC), highlighted/fitted like `'found'`. It stores
  // `neighborTrace`'s whole snapshot, so the step panel and the highlight
  // (`pathTraceHighlight`) always read the same data, never live adjacency.
  | ({ status: 'neighbors'; originId: string; direction: NeighborDirection } & NeighborTrace)
  // W-147: on a two-Node trace, `role` says which end was ambiguous or
  // matched nothing, and a target that matched nothing keeps its `query`.
  // W-106: `query` is the text the ambiguous end was typed as, for the notice.
  | { status: 'ambiguous'; candidates: PathTraceCandidate[]; role?: PathTraceRole; query?: string }
  | { status: 'no-path-found'; role?: PathTraceRole; query?: string }
  // W-147: both ends resolved, but no call route from one to the other.
  | Extract<PathTraceResult, { status: 'no-route' }>
  // P4-2 phase 3b: the query names a Type/Interface — folded off the map, so
  // it has no call path. Renderer-local (`resolvePathTraceQuery`), shown as
  // the "is a type — open its detail" notice instead of "No path found";
  // `types` (never empty, sorted by id) holds more than one when several
  // types match, for a chooser.
  | { status: 'folded-type'; query: string; types: FoldedType[] }
  | { status: 'error'; message: string };

/** FIX-2: a `'found'` Path Trace — `traceCallPath`'s result as-is, BFS tree included. */
export type FoundPathTrace = Extract<PathTraceResult, { status: 'found' }>;

/**
 * Story 3.1 (Phase 2): PR Review Mode's own base-ref/diff-scope state —
 * mirrors `PathTraceState`'s shape (idle/in-flight/explicit-result-states),
 * but carries `DiffScopeResult`'s own enumerated states nearly as-is
 * (`@driller/ipc-contracts`, `window.driller.computeDiffScope`'s resolved
 * value) rather than collapsing them into one generic error — Phase 1's own
 * contract already enumerates `'no-changes'`/`'not-a-git-repo'`/
 * `'no-base-ref-resolvable'` as distinct, never-silently-guessed states
 * (epic-3-context.md), and this component's job is to render each one as
 * its own Actionable Notice, not fold them together.
 *
 * The one deliberate departure from `DiffScopeResult['resolved']` itself:
 * `nodeIds` is stored as a `Set<string>` here, not the raw `string[]` the
 * IPC result carries — every consumer below only ever needs O(1) membership
 * checks (`layoutNodes`' new `changedNodeIds` parameter, mirroring
 * `pathHighlightNodeIds`'s own Set-typed precedent), never the array itself.
 */
export type DiffScopeState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'resolved';
      resolvedBaseRef: string;
      nodeIds: Set<string>;
      /** P4-2 phase 3a: `DiffScopeResult`'s `topLevelFiles`, `[]` when absent. */
      topLevelFiles: readonly TopLevelChangedFile[];
      /** P4-2 phase 3c: `DiffScopeResult`'s `changedContracts`, `[]` when absent. */
      changedContracts: readonly ChangedContract[];
      /** P4-2 phase 3c: `DiffScopeResult`'s `changedContractsApproximate`, `false` when absent. */
      changedContractsApproximate?: boolean;
      /**
       * P4-4 phase 3b: `DiffScopeResult`'s `changedInOtherSections` (P4-4g) —
       * what the diff changed in other sections of the same repository.
       * Absent (or `[]`) for none.
       */
      changedInOtherSections?: readonly SectionChangeCount[];
    }
  | { status: 'no-changes' }
  | { status: 'not-a-git-repo' }
  | { status: 'no-base-ref-resolvable' }
  | { status: 'error'; message: string };

/**
 * The three non-happy-path `DiffScopeState` statuses that each show their own
 * distinct Actionable Notice above the map, never in its place — named here
 * once so `resolvePrReviewView` and `formatDiffScopeNotice` below share one
 * literal list rather than risking the two drifting apart.
 */
export type DiffScopeNoticeStatus = 'no-changes' | 'not-a-git-repo' | 'no-base-ref-resolvable';

/** P5-b founder decision 2: how a map load or refresh asks for the map. */
export interface CodeMapLoadOptions {
  /** Re-read the map from the backend, bypassing the Graph Service's cache (the map's Retry). */
  force?: boolean;
}

/**
 * P5-b founder decision 2: `window.driller.getCodeMap` for the section on
 * screen (`null` = the whole scope), with `{force: true}` only when forced —
 * every unforced call keeps exactly today's arguments.
 */
export function getCodeMapFromMain(section: string | null, force: boolean): Promise<CodeMapResult> {
  return force ? window.driller.getCodeMap(section ?? undefined, { force: true }) : window.driller.getCodeMap(section ?? undefined);
}

/**
 * P4-4 phase 1b: the error-state sentence for a Code Map fetch that did not
 * return a map. P4-4d: an `unknown-section` reply goes to the shell's
 * fallback (`handOffUnknownSection`) instead; this sentence is only for a
 * `CodeMap` rendered without one.
 */
export function codeMapFailureMessage(result: Exclude<CodeMapResult, { status: 'ok' }>): string {
  return result.status === 'unknown-section'
    ? `The section "${result.section}" is not in this project's included subfolders.`
    : result.message;
}

/**
 * P4-4 phase 2a: settles one section-scoped operation's reply (Path Trace,
 * diff scope or Blast Radius expansion) — the renderer's one rule for all
 * three, on top of each operation's own request-id guard:
 *  - a reply for a section other than the one on screen now (the section
 *    changed while it was in flight) is dropped — it never applies, even if
 *    nothing else bumped the request id;
 *  - `unknown-section` (the section left the allowlist) calls
 *    `unknownSection` — `CodeMap` resets the operation and hands the section
 *    to `onUnknownSection`, the same fallback to `all` as the Code Map fetch;
 *  - anything else is the operation's own result, for `apply`.
 * `requestedSection` is the section the request was sent with, `null` for
 * the whole scope. Hookless, so it's testable.
 */
export function settleSectionScopedReply<R extends { status: string }>(
  result: R | UnknownSectionResult,
  requestedSection: string | null,
  currentSection: string | null,
  handlers: { apply: (result: R) => void; unknownSection: (section: string) => void },
): void {
  if (requestedSection !== currentSection) {
    return;
  }
  if (isUnknownSectionResult(result)) {
    // P4-4d review round 1: the section the request was sent with, not the
    // reply's echo (only a whole-scope request, which can't be unknown,
    // falls back to the echo).
    handlers.unknownSection(requestedSection ?? result.section);
    return;
  }
  handlers.apply(result);
}

/**
 * P4-4e review round 1: the Blast Radius expansion's state after an
 * `unknown-section` reply. With a fallback (`onUnknownSection`, P4-4d) it is
 * called and the state is left to the reload it triggers (`null`: no
 * change). Without one, the expansion must not stay `loading` forever, and
 * can't go back to `idle` (the auto-trigger would re-send the same unknown
 * section), so it becomes the explicit error naming the section.
 */
export function blastRadiusStateOnUnknownSection(
  section: string,
  fallback: ((section: string) => void) | undefined,
): BlastRadiusState | null {
  if (fallback !== undefined) {
    fallback(section);
    return null;
  }
  return {
    status: 'error',
    message: codeMapFailureMessage({ status: 'unknown-section', section, knownSections: [] }),
  };
}

/**
 * P4-4 phase 1c: a Code Map fetch (load or refresh) that replied
 * `unknown-section` — the selected section left the allowlist — is handed to
 * the shell's fallback (`onUnknownSection`: back to `all`, announced as
 * status text), which reloads the map through the section change. Returns
 * whether it was handed off; without a fallback it is not, and the caller
 * shows its usual error state.
 *
 * P4-4d review round 1: the fallback is given `requestedSection`, the
 * section captured when the request was sent, never the reply's echoed
 * string. A whole-scope request (`null`) can't be unknown, so it is never
 * handed off.
 */
export function handOffUnknownSection(
  result: CodeMapResult,
  requestedSection: string | null,
  fallback: ((section: string) => void) | undefined,
): boolean {
  if (result.status !== 'unknown-section' || fallback === undefined || requestedSection === null) {
    return false;
  }
  fallback(requestedSection);
  return true;
}

/**
 * P4-4 phase 1c: the Node a successful `regenerateNode` patches in. In `all`
 * the reply is used as is. The reply is the whole-scope cached Node, so in a
 * section (`section !== null`) every structural field it carries —
 * `riskSignals` (severities cut over the whole scope), and the cross-section
 * links the section reply dropped (`fileTopLevel`, `fileTopLevelTypes`,
 * `usesTypes`, `calledAtLoadBy`, `similarTo`/`similarToTotal`, `testedBy`,
 * the test-coverage flags) — would overwrite the section's own.
 *
 * P4-4d review round 1: so in a section the on-screen Node is kept and only
 * what regeneration changes is taken from the reply: `summaryStatus`,
 * `summary` and `stale` (an absent optional field in the reply is absent in
 * the result, never left over from the old summary).
 */
export function regeneratedNodeForMap(
  onScreen: CodeMapNode,
  regenerated: CodeMapNode,
  section: string | null,
): CodeMapNode {
  if (section === null) {
    return regenerated;
  }
  const next: CodeMapNode = { ...onScreen, summaryStatus: regenerated.summaryStatus };
  delete next.summary;
  delete next.stale;
  if (regenerated.summary !== undefined) {
    next.summary = regenerated.summary;
  }
  if (regenerated.stale !== undefined) {
    next.stale = regenerated.stale;
  }
  return next;
}

/**
 * W-010: the summaries progress patched in while a fetch was in flight, laid
 * over that fetch's reply. The Graph Service can build a reply, then persist a
 * summary and post its patch, before the reply arrives: the reply then says
 * "pending" for a Node whose summary is written. A Node the reply already has
 * a summary for keeps the reply's, which is at least as new.
 */
function withLateSummaries(nodes: CodeMapNode[], late: ReadonlyMap<string, SummaryProgressUpdate>): CodeMapNode[] {
  if (late.size === 0) {
    return nodes;
  }
  return nodes.map((node) => {
    const update = late.get(node.id);
    return update === undefined || node.summaryStatus === 'ready' ? node : withSummaryProgress(node, update);
  });
}

/**
 * One Node after a summary-progress update: its summary, or (W-039) why
 * none could be generated — the Node stays `'pending'`, since the next run
 * or Node Detail's Generate summary tries again.
 */
function withSummaryProgress(node: CodeMapNode, update: SummaryProgressUpdate): CodeMapNode {
  if (update.summary !== undefined) {
    return { ...node, summaryStatus: 'ready' as const, summary: update.summary, summaryFailure: undefined };
  }
  return node.summaryStatus === 'ready' ? node : { ...node, summaryFailure: update.failure };
}

function isUnknownSectionResult(result: { status: string }): result is UnknownSectionResult {
  return result.status === 'unknown-section';
}

/**
 * One specific, concrete sentence per non-happy-path state (UX & Interaction
 * Patterns: "Actionable Notice ... one specific concrete sentence") — never
 * vague reassurance language (epic-3-context.md voice/tone). The base-ref
 * input/trigger toolbar rendered alongside this (Boundaries & Constraints)
 * is this notice's "at most one clear next action" — re-enter a ref and
 * trigger again — so the sentence itself states only what happened, not a
 * redundant restatement of that action.
 */
function formatDiffScopeNotice(status: DiffScopeNoticeStatus): string {
  switch (status) {
    case 'no-changes':
      return 'No changes to review — the resolved base ref has no diff against the current working tree.';
    case 'not-a-git-repo':
      return "This project isn't a git repository — PR Review Mode needs local git history to compute a diff.";
    case 'no-base-ref-resolvable':
      return 'No base ref could be resolved automatically (no upstream tracking branch or local main/master found) — enter one explicitly above.';
  }
}

/**
 * P1-7: each diff-scope notice's Actionable Notice tone. "No changes" is a
 * plain fact about the diff (info); the other two block PR Review (warning),
 * matching App.tsx's own not-a-git-repo warning.
 */
export const DIFF_SCOPE_NOTICE_TONES: Readonly<Record<DiffScopeNoticeStatus, ActionableNoticeTone>> = {
  'no-changes': 'info',
  'not-a-git-repo': 'warning',
  'no-base-ref-resolvable': 'warning',
};

/**
 * Story 3.2 (Phase 2): the combined blast-radius expansion's own state —
 * mirrors `DiffScopeState`'s shape (idle/in-flight/explicit-result-states),
 * carrying `BlastRadiusExpansionResult`'s `'resolved'`/`'error'` states
 * nearly as-is (`@driller/ipc-contracts`, `window.driller.expandBlastRadius`'s
 * resolved value) rather than collapsing them into one generic error, same
 * reasoning as `DiffScopeState`'s own doc comment.
 *
 * Two deliberate departures from the raw IPC result:
 * - `hopDistances` is stored as a `Map<string, number>` here, not the wire
 *   `Record<string, number>` — every consumer below (`blastRadiusNodeIds`)
 *   only ever iterates entries, and a `Map` is the natural shape for that.
 * - `maxDepth` is derived once here (the maximum hop distance actually
 *   present in the result — "its own 'further'", Always) rather than
 *   re-scanned on every stepper render.
 *
 * Reset to `'idle'` at the same three points `DiffScopeState` itself resets
 * at (Always: "mirrors the three existing `diffScopeState` reset points
 * exactly") — see the project-change effect, `loadCodeMap`, and
 * `handleComputeDiffScope`. The last of these resets synchronously the
 * instant a new diff-scope computation *starts* (review fix, Edge Case
 * Hunter + Verification Gap: resetting only once it settles left a window
 * where the map kept showing the previous diff scope's blast radius while
 * the toolbar already said "Computing…" for the new one), not once it
 * resolves/rejects.
 */
export type BlastRadiusState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'resolved'; hopDistances: Map<string, number>; maxDepth: number }
  | { status: 'error'; message: string };

// The grid spacing (`NODE_COLUMN_GAP`×`NODE_ROW_GAP`) is declared in
// `revealView.ts` (P4-7d), shared by the Full grid and the Revealed columns,
// and re-exported from here unchanged.
export { NODE_COLUMN_GAP, NODE_ROW_GAP };

// The shapes the sibling modules need live in `codeMapTypes.ts`, which is why
// none of them imports a type back from this file any more. Re-exported here
// unchanged, so every test that reads them from `./CodeMap` is untouched.
// The Node detail panel and the folded-type detail it opens into live in
// `nodeDetail.tsx` — one module, because `NodeDetailBody` composes the type
// sections and `TypeDetailBody` reuses Node detail's own constants.
// Re-exported here unchanged.
export * from './nodeDetail';
export { GRAPH_SERVICE_UNAVAILABLE_TITLE, sectionSwitchButtonProps, SERVICE_UNAVAILABLE_CLASS } from './actionAvailability';

// PR Review's metrics table lives in `prReviewMetrics.tsx`, and the two pure
// formatters it shares with Node detail and the contract notices moved to
// `format.ts`. Re-exported here unchanged.
export { foldedTypeNoun, formatContractDependents, nodeModuleLine } from './format';
export { EMPTY_ID_SET } from './codeMapSentinels';
// W-021: the canvas highlight legend lives in `canvasHighlightLegend.tsx`.
export { CanvasHighlightLegend, type CanvasHighlights } from './canvasHighlightLegend';
export * from './prReviewMetrics';

// Health Audit Mode's banding, grouping and grid live in `healthAudit.tsx`.
// Re-exported here unchanged.
export {
  formatHealthClusterHeat,
  formatRemainingClusters,
  formatRemainingNodes,
  groupNodesIntoHealthClusters,
  HEALTH_CLUSTER_LIMIT,
  HEALTH_CLUSTER_NODE_LIMIT,
  HEALTH_CLUSTER_ROOT_KEY,
  HEALTH_CLUSTER_ROOT_LABEL,
  HEALTH_GRID_HEADING_ID,
  HEALTH_ROW_AFFORDANCE,
  HealthAuditClusterGrid,
  HealthAuditClusterRow,
  healthRowLocation,
  healthRowLocations,
  HealthHeatLegend,
  heatForRiskCount,
  qualifiedSymbolName,
  riskCountForNode,
  type HealthCluster,
  type HealthClusterGrouping,
  type HealthClusterHeat,
  type HealthClusterNode,
} from './healthAudit';

// Path Trace's step list and its call-tree ordering live in
// `pathTraceSteps.tsx`. Re-exported here unchanged.
export {
  CALL_TREE_INDENT_CAP_DEPTH,
  pathTraceNotFoundText,
  CALLED_BY_PREFIX,
  callTreeIndentPx,
  callTreeOrder,
  FoundTraceSteps,
  RouteExtendsBeyondLine,
  routeExtendsBeyondText,
  type CallTreeInput,
  type CallTreeRow,
} from './pathTraceSteps';

// The risk-signal taxonomy now lives in `riskSignals.ts`, shared by the
// canvas card, Health Audit and PR Review's metrics cells. Re-exported here
// unchanged.
export {
  countToggleHiddenSignals,
  DETERMINISTIC_SIGNAL_ICONS,
  formatDeterministicSignalLabel,
  NodeRiskSignalSections,
  SEVERE_SIGNAL_GLYPH,
  type RiskSignalFamilyToggles,
} from './riskSignals';

export type {
  CanvasPopulation,
  CodeMapMode,
  FoldedCanvasElements,
  FoldedCanvasNode,
  NodeDetailState,
  SourceTarget,
  SourceViewState,
} from './codeMapTypes';

// FIX-1: a Node card's size when `@xyflow/react` hasn't measured it (a card
// still folded into an LOD cluster has no DOM, so no `measured` size). An
// estimate of the rendered `.code-map__node` card (min-width 160px plus
// padding, identifier + one-line summary + signal strip), used only to find
// the card's centre for `routeFitRequest`'s anchor; a measured size wins.
export const NODE_CARD_FALLBACK_WIDTH = 200;
export const NODE_CARD_FALLBACK_HEIGHT = 80;

// `@xyflow/react`'s own default `minZoom` is 0.5 — found, via this story's
// live CDP verification, to silently clamp `fitView`'s computed zoom for
// EVERY map size (a 10,000-Node fixture's natural fit zoom is ~0.05, but it
// rendered at 0.5 anyway), which would have made `LOD_ZOOM_THRESHOLD` below
// unreachable through any normal pan/zoom/fitView interaction — clustering
// could never activate. Only the dev fixture needs to zoom out this far
// (review finding: an unconditionally low `minZoom` also lets an ordinary
// user on a real, small repo zoom out far enough that every Node/cluster
// becomes minuscule and hard to click) — real usage gets a much higher
// floor (`MIN_ZOOM_REAL`); only `?fixtureNodes=N` dev sessions get
// `MIN_ZOOM_FIXTURE`, low enough that a much-larger-than-10,000-Node map
// still has real headroom below `LOD_ZOOM_THRESHOLD`.
const MIN_ZOOM_FIXTURE = 0.02;
export const MIN_ZOOM_REAL = 0.1;

// Zoom (as `@xyflow/react` reports it — 1 = 100%) at/above which an
// in-viewport Node renders full-size, unclustered, matching Phase 1 exactly
// (I/O Matrix: "Below cluster threshold ... Renders exactly as Phase 1
// did"). Live-verified via CDP against this component's own `layoutNodes`
// grid: this repo's real ~155-Node map's `fitView` lands at zoom ≈0.29
// (comfortably above), while the 10,000-Node dev fixture's much larger
// footprint lands at zoom ≈0.04 (comfortably below) — see this spec's
// Verification section for the exact measured values. `computeLOD` also
// gates full rendering on `viewportBounds` (review finding — see
// `map/lod/index.ts`'s doc comment): crossing this threshold only promotes
// Nodes actually on screen, never the whole dataset at once.
export const LOD_ZOOM_THRESHOLD = 0.2;

/**
 * Whether an edge's "N calls" label is worth drawing at `zoom`.
 *
 * `[2026-10-25]` React Flow holds an edge label at a readable SCREEN size by
 * counteracting the viewport zoom, so it does not shrink with the map. Past
 * the point where cards collapse into clusters that stops helping: dogfooded
 * on driller's own 33-card map, the labels painted at full size over cards
 * reduced to specks, overlapping each other and burying the edges they
 * annotate. Hiding them below the threshold was the single biggest
 * readability difference on the map.
 *
 * `LOD_ZOOM_THRESHOLD` is reused rather than given its own constant: it is
 * already the zoom at which this map stops drawing readable cards, so one
 * idea of "too far out to read" governs both and they cannot drift apart. A
 * zoom that is not a usable number is treated as not readable.
 */
export function edgeLabelsReadable(zoom: number): boolean {
  return Number.isFinite(zoom) && zoom >= LOD_ZOOM_THRESHOLD;
}

// FIX-1: the lowest zoom a Path Trace / neighbour-trace fit may land at.
// `LOD_ZOOM_THRESHOLD` plus a margin, so float drift and `quantizeZoomBand`'s
// banding can never drop the fitted view back under the threshold (where
// every card collapses into cluster dots and the highlighted route vanishes).
export const ROUTE_MIN_READABLE_ZOOM = 0.25;

/**
 * W-178: how long a live region is on the page, empty, before its first words
 * go in. A screen reader has to have seen the region for the change to be
 * announced; one paint is not always enough for VoiceOver.
 */
export const LIVE_REGION_SETTLE_MS = 150;

// The map's zoom ceiling: passed to `<ReactFlow maxZoom>` below and used as
// `routeViewport`'s cap, so a route fit can't disagree with the map. 2 is
// `@xyflow/react`'s own default, i.e. what the map allowed before FIX-1.
export const MAP_MAX_ZOOM = 2;

// FIX-3: how many animation frames the first fit waits for a measured map
// size before revealing the canvas unfitted (~1s at 60fps). In practice the
// size arrives within a frame or two.
const INITIAL_FIT_MAX_RETRIES = 60;

// `fitBounds`' own default padding (`options.padding ?? 0.1`): a fraction
// that shrinks the usable viewport to `size / (1 + padding)`. `fitViewToPath`
// folds it into the bounds it hands `routeViewport`, so a compact route fits
// exactly as it did before FIX-1.
const ROUTE_FIT_PADDING = 0.1;

// A single spatial-grid cell can cover an enormous share of the map at
// extreme zoom-out (live CDP verification found a single cluster holding
// ~5,200 of a 10,000-Node fixture at `MIN_ZOOM_FIXTURE`) — fully dissolving
// a cluster that large into live rich Node cards on one click would itself
// violate AD-2's "the full Node set MUST NOT render as live rich DOM
// simultaneously at any zoom level". Above this cap, a click zooms in on
// the cluster instead (still purely a viewport change, still no Graph
// Service call) so `computeLOD` re-buckets it into smaller sub-clusters at
// the next zoom level — the user drills down click by click rather than
// getting a one-shot Node dump. At/below the cap, a click still fully
// dissolves the cluster into its real constituent Nodes as before. Set to
// Phase 1's own live-verified full-rich-DOM scale (this repo's real map,
// ~120-200 Nodes) — never show more Nodes live at once than that was
// already proven fine at.
const CLUSTER_EXPAND_MAX = 200;

// The dev-fixture's fixed edge-fanout (Code Map: `generateSyntheticCodeMap
// (nodeCount, edgeFanout)`) — only `nodeCount` is exposed via the
// `?fixtureNodes=N` URL param; a constant fanout is enough to exercise edge
// rendering at scale without a second dev-only URL param to maintain.
const DEV_FIXTURE_EDGE_FANOUT = 3;

// Upper bound on the dev-only `?fixtureNodes=N` URL param (review finding —
// unbounded input risks a renderer hang generating/laying out an absurdly
// large synthetic fixture). 50,000 is comfortably above the 10,000-Node
// target scale this story validates against, with headroom to stress-test
// further without opening the door to an arbitrarily large value.
const FIXTURE_NODE_COUNT_MAX = 50_000;

// `computeLOD` recomputation is throttled to coarser "bands" rather than
// running on every `onMove` animation-frame delta (review finding: the
// previous hundredths-of-zoom rounding still recomputed constantly during a
// smooth gesture, churning cluster `id`s — which are derived from grid-cell
// coordinates computed from zoom — fast enough to make expand-state feel
// like it "silently collapses on minor zoom jitter," and to let
// `expandedClusterIds` accumulate unboundedly over a session). Zoom bands
// are geometric (powers of 2) and anchored exactly on `LOD_ZOOM_THRESHOLD`,
// so the threshold itself is always a band edge — the "at/above threshold"
// decision in `computeLOD` is never blurred by banding. Pan is quantized
// separately, as a fraction of the current (banded) viewport size, so
// dragging less than a quarter-viewport doesn't trigger a recompute either.
export function quantizeZoomBand(zoom: number, threshold: number): number {
  const safeZoom = Math.max(zoom, 1e-6);
  const power = Math.floor(Math.log2(safeZoom / threshold));
  return threshold * 2 ** power;
}

const PAN_QUANTIZE_RATIO = 0.25;

/** FIX-7: what the live render hands `computeLOD` — its banded zoom and world-space `viewportBounds`. */
export interface LiveLODView {
  zoomBand: number;
  bounds: { x: number; y: number; width: number; height: number };
}

/**
 * FIX-7: the banded zoom and world-space viewport bounds the live render
 * feeds `computeLOD`, from React Flow's viewport (`x`/`y` are the screen
 * offset of world 0,0; `zoom` the real scale) and the canvas's pixel size.
 *
 * The visible world rectangle starts at `-x / zoom` — the REAL zoom. Before
 * FIX-7 the origin was divided by the banded zoom, which is below the real
 * one inside a band (e.g. 1.6 at zoom 2), so the bounds slid away from the
 * screen by `distance × (1/band − 1/zoom)`: far from the map origin at high
 * zoom, the Node the view is centred on fell outside them and was drawn as
 * a "Cluster of N Nodes" bubble (even a one-Node one) instead of its card.
 *
 * The width and height stay banded (`size / band`, never smaller than the
 * real `size / zoom`, so the bounds always cover the screen) to keep the
 * recompute churn low within a band, and the origin is snapped to a quarter
 * of that size (`PAN_QUANTIZE_RATIO`) so small pans don't recompute.
 * `computeLOD`'s own margin (half the bounds on every side) absorbs the snap.
 * Zero bounds while the canvas is unmeasured. Pure.
 */
export function liveLODView(
  viewport: { x: number; y: number; zoom: number },
  container: { width: number; height: number },
  threshold: number,
): LiveLODView {
  const zoomBand = quantizeZoomBand(viewport.zoom, threshold);
  const measured = container.width > 0 && container.height > 0;
  if (!measured) {
    return { zoomBand, bounds: { x: 0, y: 0, width: 0, height: 0 } };
  }
  const zoom = Math.max(viewport.zoom, 1e-6);
  const width = container.width / zoomBand;
  const height = container.height / zoomBand;
  const panStepX = Math.max(width * PAN_QUANTIZE_RATIO, 1);
  const panStepY = Math.max(height * PAN_QUANTIZE_RATIO, 1);
  return {
    zoomBand,
    bounds: {
      x: Math.round(-viewport.x / zoom / panStepX) * panStepX,
      y: Math.round(-viewport.y / zoom / panStepY) * panStepY,
      width,
      height,
    },
  };
}

// Defensive cap on `expandedClusterIds` (review finding, defense in depth
// on top of `quantizeZoomBand` reducing churn): even with far fewer
// recomputations, a very long session could still accumulate orphaned
// cluster ids (a cluster's `id` is band/position-derived, so an old one
// never gets removed once its band/position is no longer current). Evicts
// the oldest entry (`Set` preserves insertion order) once the cap is hit,
// rather than growing without bound.
const MAX_EXPANDED_CLUSTER_IDS = 500;

// The Back/Forward `history.stack` cap (`MAX_HISTORY_LENGTH`, review finding,
// same spirit as `MAX_EXPANDED_CLUSTER_IDS` above) lives with the pure
// history update in `revealView.ts` since P4-7f (`pushHistoryEntry`).

// Hard termination guarantee for `resolveZoomToRevealNode`'s halving loop
// (Story 1.4 Design Notes: reuse `expandCluster`'s own halve-the-
// remaining-gap convergence, not a second zoom-convergence approach) — 24
// halvings shrinks even fixture mode's extreme starting gap (0.02 vs.
// `LOD_ZOOM_THRESHOLD`'s 0.2) to a fraction of a float's precision long
// before this cap is reached. It exists only as a defensive termination
// bound, not a value expected to be hit: the loop's own fallback (landing
// exactly at `threshold`, always sufficient per `computeLOD`'s own
// `zoom >= threshold` check) is what actually guarantees resolution.
const MAX_ZOOM_RESOLVE_ITERATIONS = 24;

interface ResolveZoomParams {
  targetId: string;
  targetPosition: LODInputNode['position'];
  nodes: LODInputNode[];
  currentZoom: number;
  threshold: number;
  containerWidth: number;
  containerHeight: number;
}

/**
 * The LOD-aware half of `navigateToNode` (Story 1.4 Design Notes): finds a
 * zoom level — starting from `currentZoom`, reusing `expandCluster`'s own
 * halve-the-remaining-gap convergence toward `threshold` — at which
 * `targetId` resolves to a full, unclustered Node once the viewport is
 * centered on it.
 *
 * Re-runs `computeLOD` against a *hypothetical* viewport centered on the
 * target at each candidate zoom, rather than the map's actual current
 * viewport (Code Map: "re-run computeLOD at the target zoom before
 * deciding") — the target may currently be off-screen entirely (culled,
 * not "clustered"), which the actual current `computeLOD` result alone
 * can't distinguish from "grouped into a cluster with others." Each
 * candidate zoom is banded via `quantizeZoomBand` before being fed to
 * `computeLOD` — the same banding the live render path applies to
 * `viewport.zoom` — so this simulation matches what will actually render
 * once `setCenter` settles, rather than validating against unbanded
 * precision the renderer will never use.
 *
 * Terminates as soon as `targetId` lands in `fullNodeIds`: immediately if
 * it's already a singleton bucket (or `currentZoom` already bands to
 * threshold-or-above) — no zoom change at all — otherwise after however
 * many halving steps it takes to either isolate the target into its own
 * bucket or reach `threshold` outright. Never falls back to an
 * IDs-by-position/index shortcut (Boundaries & Constraints) — resolution
 * is always by content-stable `targetId` membership in `fullNodeIds`.
 */
function resolveZoomToRevealNode({
  targetId,
  targetPosition,
  nodes,
  currentZoom,
  threshold,
  containerWidth,
  containerHeight,
}: ResolveZoomParams): number {
  // An unmeasured container (`ResizeObserver` hasn't reported real
  // dimensions yet — width/height still 0) can't produce a meaningful
  // hypothetical `viewportBounds`: every candidate zoom would compute a
  // degenerate zero-size box, burning the full `MAX_ZOOM_RESOLVE_ITERATIONS`
  // budget before falling back to `threshold` regardless (review finding).
  // Fail fast to `currentZoom` unchanged instead — `centerOnNode` still
  // re-centers on the target, just without a wasted, meaningless zoom
  // convergence attempt; a real `computeLOD`/`fitView` pass corrects itself
  // once the container is actually measured.
  if (containerWidth <= 0 || containerHeight <= 0) {
    return currentZoom;
  }
  let zoom = currentZoom;
  for (let iteration = 0; iteration < MAX_ZOOM_RESOLVE_ITERATIONS; iteration += 1) {
    const band = quantizeZoomBand(zoom, threshold);
    const worldWidth = containerWidth > 0 ? containerWidth / band : 0;
    const worldHeight = containerHeight > 0 ? containerHeight / band : 0;
    const viewportBounds = {
      x: targetPosition.x - worldWidth / 2,
      y: targetPosition.y - worldHeight / 2,
      width: worldWidth,
      height: worldHeight,
    };
    const result = computeLOD({ nodes, zoom: band, threshold, viewportBounds });
    if (result.fullNodeIds.has(targetId)) {
      return zoom;
    }
    zoom = zoom + (threshold - zoom) * 0.5;
  }
  // Ran out of halving steps while still asymptotically short of
  // `threshold` — land exactly at it, always sufficient per computeLOD's
  // own `zoom >= threshold` check once the viewport is centered on the
  // target (guaranteeing `bucketInView`).
  return threshold;
}

interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}
interface Rect extends Point, Size {}

export interface RouteViewportParams {
  bounds: Rect;
  anchor: Point;
  viewport: Size;
  minReadableZoom: number;
  maxZoom: number;
}

const isFiniteNumber = (value: number) => Number.isFinite(value);

/**
 * `fitBounds`' zoom for `bounds` in `viewport` (padding already folded into
 * `bounds`), capped at `maxZoom`. Shared by `routeViewport` and FIX-3's
 * `initialViewport` so the two can't disagree. Zero-size bounds give
 * `Infinity`, which the cap turns into `maxZoom`.
 */
export function boundsFitZoom(bounds: Size, viewport: Size, maxZoom: number): number {
  return Math.min(maxZoom, viewport.width / bounds.width, viewport.height / bounds.height);
}

const isUsableSize = (size: Size) =>
  isFiniteNumber(size.width) && isFiniteNumber(size.height) && size.width > 0 && size.height > 0;

/**
 * The map's zoom floor: `ceiling` (`MIN_ZOOM_REAL`, or `MIN_ZOOM_FIXTURE` in a
 * dev-fixture session) unless THIS map needs to go further out to be seen
 * whole, in which case the zoom that fits it.
 *
 * `[2026-10-25]` The flat floor was calibrated against a ~155-Node map, which
 * fits at zoom ≈0.29 — comfortably above it — and the review finding it exists
 * for is about small maps, where cards become unclickable if you zoom out too
 * far. On a map that needs LESS than the floor the flat value is not a guard
 * but a wall: `fitView` clamps to it, the viewport holds a sliver of the
 * layout, `onlyRenderVisibleElements` culls the rest, and the map looks empty
 * while the panel still counts every Node. Measured on driller's own repo, All
 * Nodes lays 1,279 cards over 13,260 x 34,082 units into a 1,100 x 497
 * viewport: it needs ≈0.0146 and was being held at 0.1.
 *
 * Taking the smaller of the two keeps the small-map guard exactly as it was
 * (a map that fits above the floor is unaffected) while letting a large one be
 * framed. There is no second absolute floor: you can never usefully zoom out
 * past "the whole map fits", so that bound is its own limit.
 */
export function mapMinZoom(extent: Size, viewport: Size, ceiling: number): number {
  if (!isUsableSize(extent) || !isUsableSize(viewport)) {
    return ceiling;
  }
  return boundsFitZoom(extent, viewport, ceiling);
}

/**
 * Where All Nodes opens, now that it no longer simply fits the whole layout.
 *
 * `[2026-10-25]` Fitting is right for a map that can be read fitted, and wrong
 * for one that cannot. driller's own 1,279-Node layout fits at ≈0.014 — far
 * under `LOD_ZOOM_THRESHOLD` — where every card is a cluster bubble drawn at
 * about 1.8% scale: the canvas looks empty even though nothing is missing from
 * it. Grouped is the overview for a map that size; All Nodes is for reading
 * actual cards, so below the readable floor it opens *somewhere* rather than
 * at *everywhere*, centred on the largest community.
 *
 * `fitted` says which of the two happened, so the caller can tell the user
 * that the view starts on one community rather than the whole map.
 * Deterministic: the largest community wins, ties broken on id, so the same
 * map always opens the same way.
 */
export function allNodesOpeningView(
  layout: Rect,
  blocks: readonly CommunityBlock[],
  viewport: Size,
): { center: Point; zoom: number; fitted: boolean; openedOn?: { label: string; memberCount: number } } {
  const layoutCenter = { x: layout.x + layout.width / 2, y: layout.y + layout.height / 2 };
  const fitZoom =
    isUsableSize(layout) && isUsableSize(viewport)
      ? boundsFitZoom(layout, viewport, MAP_MAX_ZOOM)
      : ROUTE_MIN_READABLE_ZOOM;
  if (fitZoom >= ROUTE_MIN_READABLE_ZOOM) {
    return { center: layoutCenter, zoom: fitZoom, fitted: true };
  }
  let largest: CommunityBlock | undefined;
  for (const candidate of blocks) {
    if (
      largest === undefined ||
      candidate.memberCount > largest.memberCount ||
      (candidate.memberCount === largest.memberCount && candidate.communityId < largest.communityId)
    ) {
      largest = candidate;
    }
  }
  return {
    center:
      largest === undefined
        ? layoutCenter
        : { x: largest.x + largest.width / 2, y: largest.y + largest.height / 2 },
    zoom: ROUTE_MIN_READABLE_ZOOM,
    fitted: false,
    ...(largest === undefined ? {} : { openedOn: { label: largest.label, memberCount: largest.memberCount } }),
  };
}

/**
 * FIX-1: the viewport a traced route is fitted to. Same maths as
 * `fitBounds` (centre the bounds at `min(width / bounds.width, height /
 * bounds.height)`, capped at `maxZoom`; padding is the caller's job, folded
 * into `bounds`) as long as that zoom stays readable. A route that only fits
 * below `minReadableZoom` would render as cluster dots, so the zoom is
 * clamped to the floor and the view centres on `anchor` (the centre of the
 * route's first Node: the entry point, or a neighbour trace's origin)
 * instead; `clamped` tells the step panel to say the route extends past the
 * view.
 *
 * Zero-size bounds (a single-Node route) divide to `Infinity`, which the
 * `maxZoom` cap turns into a plain centre-on-it at `maxZoom` (the spec's
 * single-Node row). An unusable viewport (zero, negative or non-finite) or
 * non-finite/negative bounds can't be fitted, so they get the safe clamped
 * view on the anchor — never a NaN. The floor itself never exceeds
 * `maxZoom`.
 */
export function routeViewport({
  bounds,
  anchor,
  viewport,
  minReadableZoom,
  maxZoom,
}: RouteViewportParams): { x: number; y: number; zoom: number; clamped: boolean } {
  const floor = Math.min(minReadableZoom, maxZoom);
  const viewportUsable =
    isFiniteNumber(viewport.width) && isFiniteNumber(viewport.height) && viewport.width > 0 && viewport.height > 0;
  const halfWidth = viewportUsable ? viewport.width / 2 : 0;
  const halfHeight = viewportUsable ? viewport.height / 2 : 0;
  const boundsUsable =
    [bounds.x, bounds.y, bounds.width, bounds.height].every(isFiniteNumber) && bounds.width >= 0 && bounds.height >= 0;
  if (viewportUsable && boundsUsable) {
    const fitZoom = boundsFitZoom(bounds, viewport, maxZoom);
    if (fitZoom >= floor) {
      const centerX = bounds.x + bounds.width / 2;
      const centerY = bounds.y + bounds.height / 2;
      return { x: halfWidth - centerX * fitZoom, y: halfHeight - centerY * fitZoom, zoom: fitZoom, clamped: false };
    }
  }
  const anchorX = isFiniteNumber(anchor.x) ? anchor.x : 0;
  const anchorY = isFiniteNumber(anchor.y) ? anchor.y : 0;
  return { x: halfWidth - anchorX * floor, y: halfHeight - anchorY * floor, zoom: floor, clamped: true };
}

/**
 * FIX-1: what `fitViewToPath` should do for `path`, as a pure decision.
 * `positionsById` holds each route Node's absolute (world) top-left
 * position; `cardSize` is the first Node's card size (measured, or the
 * fallback constants), used to anchor on that card's centre rather than its
 * top-left corner.
 *
 * - `null`: none of the route's Nodes has a position (nothing to fit).
 * - `{ fallback }`: the container isn't measured, so the caller uses
 *   `fitBounds` with these (unpadded — `fitBounds` pads itself) bounds, and
 *   the anchor for clamping its result up to the floor.
 * - `{ params }`: `routeViewport`'s input, with `fitBounds`' default 10%
 *   padding folded into the bounds so an unclamped fit lands exactly where
 *   `fitBounds` used to put it.
 */
export function routeFitRequest(
  path: readonly string[],
  positionsById: ReadonlyMap<string, Point>,
  cardSize: Size,
  containerSize: Size,
): { fallback: { bounds: Rect; anchor: Point } } | { params: RouteViewportParams } | null {
  const positions = path
    .map((id) => positionsById.get(id))
    .filter((position): position is Point => position !== undefined);
  if (positions.length === 0) {
    return null;
  }
  // Review fix: `Math.min(...positions.map(...))`-style spread has a
  // practical engine argument-count ceiling well under this app's own
  // validated 10,000-Node scale (Story 1.3 Phase 2) — a large enough
  // `found` path would throw a `RangeError` here. `.reduce()` has no
  // such limit.
  const firstPosition = positions[0]!;
  const minX = positions.reduce((min, position) => Math.min(min, position.x), firstPosition.x);
  const maxX = positions.reduce((max, position) => Math.max(max, position.x), firstPosition.x);
  const minY = positions.reduce((min, position) => Math.min(min, position.y), firstPosition.y);
  const maxY = positions.reduce((max, position) => Math.max(max, position.y), firstPosition.y);
  // Padded by roughly one Node card's own footprint on each side (the
  // same `NODE_COLUMN_GAP`/`NODE_ROW_GAP` grid spacing `layoutNodes`
  // lays every card out on) so a card sitting exactly at the bounding
  // box's edge isn't clipped flush against the viewport border.
  const bounds = {
    x: minX - NODE_COLUMN_GAP / 2,
    y: minY - NODE_ROW_GAP / 2,
    width: maxX - minX + NODE_COLUMN_GAP,
    height: maxY - minY + NODE_ROW_GAP,
  };
  // The route's first Node: a `found` path's entry point, or a neighbour
  // trace's origin (`neighborTrace` puts it first).
  const first = (path[0] !== undefined ? positionsById.get(path[0]) : undefined) ?? firstPosition;
  const anchor = { x: first.x + cardSize.width / 2, y: first.y + cardSize.height / 2 };
  const measured =
    isFiniteNumber(containerSize.width) &&
    isFiniteNumber(containerSize.height) &&
    containerSize.width > 0 &&
    containerSize.height > 0;
  if (!measured) {
    return { fallback: { bounds, anchor } };
  }
  const paddedWidth = bounds.width * (1 + ROUTE_FIT_PADDING);
  const paddedHeight = bounds.height * (1 + ROUTE_FIT_PADDING);
  return {
    params: {
      bounds: {
        x: bounds.x - (paddedWidth - bounds.width) / 2,
        y: bounds.y - (paddedHeight - bounds.height) / 2,
        width: paddedWidth,
        height: paddedHeight,
      },
      anchor,
      viewport: { width: containerSize.width, height: containerSize.height },
      minReadableZoom: ROUTE_MIN_READABLE_ZOOM,
      maxZoom: MAP_MAX_ZOOM,
    },
  };
}

/**
 * FIX-3: the cluster the first view opens on when the whole map doesn't fit
 * at a readable zoom — the one standing in for the most Nodes. A tie goes to
 * the smaller `id` (plain code-unit order, not `localeCompare`), so the pick
 * never depends on `computeLOD`'s array order. `null` when there are none.
 */
export function densestCluster(clusters: readonly Cluster[]): Cluster | null {
  let best: Cluster | null = null;
  for (const cluster of clusters) {
    if (
      best === null ||
      cluster.nodeIds.length > best.nodeIds.length ||
      (cluster.nodeIds.length === best.nodeIds.length && cluster.id < best.id)
    ) {
      best = cluster;
    }
  }
  return best;
}

/** FIX-3: what the first-view effect should do this render. */
export type InitialFitDecision = 'fit' | 'wait' | 'done';

export interface InitialFitDecisionInput {
  /** This canvas mount (`onInit`) hasn't had its first fit yet. */
  pending: boolean;
  /** `onInit` has handed over a live React Flow instance. */
  instanceReady: boolean;
  /** The project this map is for. */
  projectPath: string | null;
  /** The project the last first-fit was applied for (`null` before any). */
  fittedProjectPath: string | null;
  /** P4-4 phase 1c: the section this map is for (`null` = `all`). */
  section: string | null;
  /** P4-4 phase 1c: the section the last first-fit was applied for. */
  fittedSection: string | null;
  /** Laid-out Nodes of the ready map (0 while loading, errored or empty). */
  nodesCount: number;
  /** The measured map size (`measuredViewportSize`: own ResizeObserver, else React Flow's store). */
  size: { width: number; height: number };
}

/**
 * FIX-3: the first-view effect's gate, as a pure decision. Armed while this
 * canvas mount is `pending` or the project — or, P4-4 phase 1c, the section —
 * differs from the one last fitted (a project or section change re-arms it,
 * so the viewport fits the new Node set); an armed fit `wait`s until the instance, a
 * non-empty laid-out map and a usable size all exist, then `fit`s once.
 * Otherwise `done`: the one-shot fit is spent, so a refresh, scope change or
 * resize keeps the user's own pan/zoom.
 */
export function initialFitDecision({
  pending,
  instanceReady,
  projectPath,
  fittedProjectPath,
  section,
  fittedSection,
  nodesCount,
  size,
}: InitialFitDecisionInput): InitialFitDecision {
  if (!pending && projectPath === fittedProjectPath && section === fittedSection) {
    return 'done';
  }
  const sized = isFiniteNumber(size.width) && isFiniteNumber(size.height) && size.width > 0 && size.height > 0;
  return instanceReady && nodesCount > 0 && sized ? 'fit' : 'wait';
}

/** FIX-3: the first-fit bookkeeping one canvas carries between renders. */
export interface InitialFitState {
  pending: boolean;
  fittedProjectPath: string | null;
  /** P4-4 phase 1c: the section of the last first-fit. */
  fittedSection: string | null;
}

export const INITIAL_FIT_STATE: InitialFitState = { pending: false, fittedProjectPath: null, fittedSection: null };

/** FIX-3: a canvas mount (`onInit`) owes a first fit. */
export function armInitialFit(state: InitialFitState): InitialFitState {
  return { ...state, pending: true };
}

/** FIX-3: the first fit landed for `projectPath` (and, P4-4 phase 1c, `section`) — spent until the next mount, project or section. */
export function completeInitialFit(projectPath: string | null, section: string | null): InitialFitState {
  return { pending: false, fittedProjectPath: projectPath, fittedSection: section };
}

export interface InitialViewportParams {
  /** Every laid-out Node (`lodInputNodes`): id plus top-left world position. */
  nodes: readonly LODInputNode[];
  /** A Node card's size, to turn top-left positions into a footprint and a centre. */
  cardSize: Size;
  /** The measured map container. */
  viewport: Size;
  minReadableZoom: number;
  maxZoom: number;
  /** `LOD_ZOOM_THRESHOLD` — the clustering the whole-map fit would have shown. */
  lodThreshold: number;
}

/**
 * FIX-3: the viewport a project's map first opens at — never below
 * `minReadableZoom`, so the first thing on screen is real Node cards rather
 * than a handful of cluster dots.
 *
 * The whole map's footprint (every card, with `fitView`'s own 10% padding)
 * goes through FIX-1's `routeViewport`. If that fits at a readable zoom it is
 * the plain whole-map fit. Otherwise the view opens at the readable floor,
 * anchored on the centre of the densest cluster (`densestCluster`) of the
 * clustering the whole-map fit would have produced — `computeLOD` at that
 * fit's banded zoom, the same banding the live render applies. With no
 * cluster at all it anchors on the map's centre. `Cluster.position` is the
 * centroid of its members' top-left positions, so the anchor adds half a card
 * to land on the centre of the average card. The floor is
 * `min(minReadableZoom, maxZoom)`, as in `routeViewport`, so a `maxZoom`
 * below the readable floor caps it rather than being exceeded.
 *
 * `null` when there is nothing to fit or the container isn't measured yet —
 * the caller waits rather than fitting to a 0×0 view.
 */
export function initialViewport({
  nodes,
  cardSize,
  viewport,
  minReadableZoom,
  maxZoom,
  lodThreshold,
}: InitialViewportParams): { x: number; y: number; zoom: number; clamped: boolean } | null {
  const first = nodes[0];
  const measured =
    isFiniteNumber(viewport.width) && isFiniteNumber(viewport.height) && viewport.width > 0 && viewport.height > 0;
  if (first === undefined || !measured) {
    return null;
  }
  // `.reduce()` rather than a `Math.min(...spread)` — see `routeFitRequest`.
  const minX = nodes.reduce((min, node) => Math.min(min, node.position.x), first.position.x);
  const maxX = nodes.reduce((max, node) => Math.max(max, node.position.x), first.position.x);
  const minY = nodes.reduce((min, node) => Math.min(min, node.position.y), first.position.y);
  const maxY = nodes.reduce((max, node) => Math.max(max, node.position.y), first.position.y);
  const footprint = { x: minX, y: minY, width: maxX - minX + cardSize.width, height: maxY - minY + cardSize.height };
  const paddedWidth = footprint.width * (1 + ROUTE_FIT_PADDING);
  const paddedHeight = footprint.height * (1 + ROUTE_FIT_PADDING);
  const bounds = {
    x: footprint.x - (paddedWidth - footprint.width) / 2,
    y: footprint.y - (paddedHeight - footprint.height) / 2,
    width: paddedWidth,
    height: paddedHeight,
  };
  const centre = { x: footprint.x + footprint.width / 2, y: footprint.y + footprint.height / 2 };
  const params = { bounds, viewport, minReadableZoom, maxZoom };
  const fit = routeViewport({ ...params, anchor: centre });
  if (!fit.clamped) {
    return fit;
  }
  // The whole-map fit's zoom — what `fitView` would have opened at — for the
  // clustering the user would have seen there. `routeViewport` clamped, so
  // it is below the floor (and is finite: the bounds include a card).
  const fitZoom = boundsFitZoom(bounds, viewport, maxZoom);
  const { clusters } = computeLOD({
    nodes: [...nodes],
    zoom: quantizeZoomBand(fitZoom, lodThreshold),
    threshold: lodThreshold,
    viewportBounds: bounds,
  });
  const densest = densestCluster(clusters);
  const anchor = densest
    ? { x: densest.position.x + cardSize.width / 2, y: densest.position.y + cardSize.height / 2 }
    : centre;
  return routeViewport({ ...params, anchor });
}

/** FIX-1: the last route fit — which route array it was for, and whether it clamped. */
export interface RouteFit {
  route: readonly string[];
  clamped: boolean;
}

/**
 * FIX-1: whether the step panel should say the route extends past the view.
 * Only while the showing trace is the one that was fitted: compared by
 * reference against the exact array `fitViewToPath` was handed (`found`'s
 * `path`, `neighbors`' `nodeIds`), so any reset or new trace — a different
 * object — drops the line.
 */
export function isRouteClamped(routeFit: RouteFit | null, pathTrace: PathTraceState): boolean {
  if (routeFit === null || !routeFit.clamped) {
    return false;
  }
  if (pathTrace.status === 'found') {
    return routeFit.route === pathTrace.path;
  }
  if (pathTrace.status === 'neighbors') {
    return routeFit.route === pathTrace.nodeIds;
  }
  return false;
}

/**
 * Dev-only synthetic-fixture gate (Always: `import.meta.env.DEV`-gated, a
 * renderer-local URL param — no new IPC surface, no production code path
 * change). `readFixtureNodeCount` always returns `undefined` outside dev,
 * but that alone does NOT keep `devFixture.ts` out of a production bundle —
 * confirmed by building one and finding its code present regardless (review
 * finding). `devFixture.ts` is only ever imported dynamically, directly
 * behind a literal `import.meta.env.DEV` check at the one call site
 * (`loadCodeMap`) — see that comment for why the literal check there is
 * what actually lets the bundler drop the module.
 *
 * The raw string must be a clean, unsigned integer (review finding: loose
 * parsing like `Number.parseInt` alone accepts `"10000abc"` and has no
 * upper bound, risking a renderer hang generating/laying out an absurdly
 * large fixture) — anything else is treated the same as the param being
 * absent. The parsed value is capped at `FIXTURE_NODE_COUNT_MAX`.
 */
function readFixtureNodeCount(): number | undefined {
  if (!import.meta.env.DEV) {
    return undefined;
  }
  const raw = new URLSearchParams(window.location.search).get('fixtureNodes');
  if (raw === null || !/^\d+$/.test(raw)) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return undefined;
  }
  return Math.min(parsed, FIXTURE_NODE_COUNT_MAX);
}

// `onActivate` is threaded through node `data` (rather than relied on only
// via `<ReactFlow>`'s own `onNodeClick`) so the custom Node card's keyboard
// handler (Enter/Space, review finding — see `CodeMapNodeCard`) can trigger
// the exact same activation path a mouse click does, sharing one
// implementation instead of two. P0-1 (2026-09-24) retargeted what that
// shared path *does* — it opens Node Detail now, not the source viewer —
// without changing how it's threaded.
// `onShowNeighbors`/the adjacency-derived counts are threaded through node
// `data` the same way `onActivate` already is. P2-4 retargeted the caller/
// callee affordances: they draw a 1-hop neighbour trace (Path Trace's
// `'neighbors'` state) instead of calling `navigateToNode` on the first
// neighbour; edge-click navigation is unchanged.
type CodeMapFlowNode = FlowNode<
  {
    node: CodeMapNode;
    onActivate: (node: CodeMapNode) => void;
    // P2-4: the caller/callee pills draw a 1-hop neighbour trace (all
    // neighbours in that direction, highlighted like a Path Trace) instead
    // of jumping to the first neighbour via `navigateToNode`.
    onShowNeighbors: (originId: string, direction: NeighborDirection) => void;
    // P0-1 (2026-09-24): threaded through the same way `onActivate` already
    // is — the Source pill in the affordance row calls
    // this to open the source viewer. (It replaces Story 1.8's
    // `onOpenDetail`, whose "Details" pill this change removed: card
    // activation itself opens Node Detail now, so a pill for it would be
    // redundant.)
    onOpenSource: (node: CodeMapNode) => void;
    callerCount: number;
    calleeCount: number;
    // Story 1.6 (Phase 2): threaded through the same way `onActivate`
    // already is — a `'pending'` Node renders one of these two
    // Actionable Notices instead of the ordinary "Summary pending…" text
    // when generation can't actually produce anything right now (Boundaries
    // & Constraints: never a silent empty summary).
    noSummaryBackendAvailable: boolean;
    cloudSelectedNoKey: boolean;
    // Story 2.1 (Phase 3): threaded through the same way `noSummaryBackend
    // Available` already is — a renderer-local, no-persistence/no-IPC
    // toggle (Boundaries & Constraints) for the whole deterministic
    // `riskSignals` family's visibility, read by `CodeMapNodeCard` to gate
    // its signal strip.
    showDeterministicSignals: boolean;
    // Story 2.2 (Phase 3): a second, fully independent renderer-local toggle
    // for the `'llm-judgment'` family — threaded through identically to
    // `showDeterministicSignals` above, but never reading/writing it (this
    // story's own Boundaries & Constraints: "no shared toggle with
    // showDeterministicSignals").
    showLlmJudgment: boolean;
    // Story 2.3 (Phase 4): a third, fully independent renderer-local toggle
    // for the `'ingested'` family — threaded through identically to
    // `showDeterministicSignals`/`showLlmJudgment` above, but never reading
    // or writing either of them (this story's own Boundaries & Constraints:
    // "never reads/writes showDeterministicSignals/showLlmJudgment").
    showIngestedFindings: boolean;
    // Story 3.1 (Phase 2): true when this Node's id is in PR Review Mode's
    // resolved `changedNodeIds` set — threaded through the same way every
    // other per-Node boolean above is (`layoutNodes` derives it once per
    // Node from a `Set.has` lookup, never re-derived inside the card
    // component itself). Already `false` for every Node while `mode !==
    // 'prReview'`/no `'resolved'` diff scope exists yet (the `changedNodeIds`
    // this is computed from is the module-level empty Set outside those
    // conditions — see the `CodeMap` component's own derivation) — Boundaries
    // & Constraints: "switching back to Code Map Mode ... no changed-Node
    // treatment ... anywhere".
    isChanged: boolean;
    /**
     * P4-2 phase 3c: the names of the changed contracts this Node depends on
     * (PR Review) — set only when there is one. The card shows a ⧉ marker
     * and its accessible name says "affected by changed contract X".
     */
    affectedByContracts?: readonly string[];
    /**
     * P4-7d: set only on an entry candidate's card in the Revealed view —
     * the "◎ candidate" badge, its reason line and the aria suffix.
     */
    candidate?: EntryCandidate;
    /**
     * P4-7e: set only on a revealed Node's card in Revealed — its
     * "▸ Expand callees (N)" / "▾ Collapse" button (none at N = 0) and what
     * pressing it does.
     */
    drill?: RevealDrillControl;
    onDrill?: (node: CodeMapNode, action: RevealDrillControl['kind']) => void;
    /** P4-7e: Revealed in a section only — "↗ Calls N Nodes in other sections (not shown in this section)" (`revealCrossSectionNote`). */
    crossSectionNote?: string;
    /**
     * W-058: set only on the Node last opened or travelled to — the one an
     * edge click resolves away from (`edgeClickTarget`). The card says so.
     */
    lastOpened?: true;
  },
  'codeMapNode'
>;

/**
 * P4-7e: a Revealed ref card — "↺ `<name>` shown above" for a callee already
 * revealed elsewhere. Render-only, like a folded card: never a `CodeMapNode`,
 * never counted. Activating it navigates to the target.
 */
type CodeMapRevealRefFlowNode = FlowNode<
  {
    ref: Extract<RevealAuxCard, { kind: 'ref' }>;
    onActivate: (ref: Extract<RevealAuxCard, { kind: 'ref' }>) => void;
  },
  'codeMapRevealRef'
>;

/** P4-7e: a Revealed stub card — "+N more callees"; activating it reveals the next `REVEAL_LAYER_CAP`. Render-only. */
type CodeMapRevealStubFlowNode = FlowNode<
  {
    stub: Extract<RevealAuxCard, { kind: 'more' }>;
    onActivate: (stub: Extract<RevealAuxCard, { kind: 'more' }>) => void;
  },
  'codeMapRevealStub'
>;

/**
 * P4-2 phase 3c: a folded Type/Interface/Module card drawn by "Show types &
 * modules" — its own node type and card (`CodeMapFoldedCard`): no summary,
 * no neighbour pills, no caller counts, no risk signals.
 */
type CodeMapFoldedFlowNode = FlowNode<
  {
    folded: FoldedCanvasNode;
    onActivate: (folded: FoldedCanvasNode) => void;
    /** A changed contract's own card, in PR Review. */
    isChanged: boolean;
  },
  'codeMapFolded'
>;

/** A card on the canvas: a map Node's, a folded kind's, or (P4-7e, Revealed) a ref or stub. */
type CodeMapCardFlowNode = CodeMapFlowNode | CodeMapFoldedFlowNode | CodeMapRevealRefFlowNode | CodeMapRevealStubFlowNode;

/** P4-2 phase 3c: a canvas card's map Node — `undefined` for a folded card (not a map Node) or none. */
const mapNodeOf = (flowNode: CodeMapCardFlowNode | undefined): CodeMapNode | undefined =>
  flowNode?.type === 'codeMapNode' ? flowNode.data.node : undefined;

/** Per-Node adjacency (Code Map: `Map<nodeId, {callers, callees}>`), built once from the fetched `CodeMapEdge[]`. */
export type NodeAdjacency = Map<string, { callers: string[]; callees: string[] }>;

/** P2-4: which side of a Node a 1-hop neighbour trace follows. */
export type NeighborDirection = 'callers' | 'callees';

/** P2-4: `neighborTrace`'s result — also the snapshot a `'neighbors'` Path Trace state stores. */
export interface NeighborTrace {
  nodeIds: string[];
  edgeKeys: string[];
  neighborIds: string[];
}

/**
 * P2-4: the 1-hop neighbour trace a Node card's "called by"/"calls" pill
 * draws. Pure, over the already-built `NodeAdjacency` (no IPC): the origin
 * plus every neighbour in `direction`, in adjacency order, and the
 * `pathEdgeKey`s of the edges between them in their true orientation —
 * caller→origin for `'callers'`, origin→callee for `'callees'`. Self-loops and
 * duplicate pairs are already excluded by the adjacency itself. An origin
 * with no neighbours (or absent from the adjacency) yields just itself.
 */
export function neighborTrace(adjacency: NodeAdjacency, originId: string, direction: NeighborDirection): NeighborTrace {
  const entry = adjacency.get(originId);
  const neighborIds = entry ? [...(direction === 'callers' ? entry.callers : entry.callees)] : [];
  const edgeKeys = neighborIds.map((id) =>
    direction === 'callers' ? pathEdgeKey(id, originId) : pathEdgeKey(originId, id),
  );
  return { nodeIds: [originId, ...neighborIds], edgeKeys, neighborIds };
}

/**
 * P2-4: what the map highlights for a Path Trace state — the Node ids, the
 * `pathEdgeKey`s of the edges between them, and whether an edge of any kind
 * counts (`callsOnly`). A `'found'` trace is `traceCallPath`'s `CALLS`-only
 * walk, so only a `CALLS` edge highlights — and (FIX-2) exactly the true call
 * subgraph: every real `CALLS` edge in `callEdges` (the map's own edges)
 * whose two ends were both reached, self-loops excluded. That includes
 * non-tree edges on fan-in (serviceB→repository when repository was first
 * reached via serviceA), so nothing real is hidden. `path` is the reachable
 * set in visit order, NOT a chain: consecutive entries are often sibling
 * callees, so a consecutive-pair key would assert a call that doesn't exist.
 * Never build edge keys from `path` pairs. A `'neighbors'` trace reads its stored snapshot, and since
 * the adjacency it came from counts every edge kind, its connecting edges
 * highlight whatever their kind. Every other state highlights nothing (the
 * shared `EMPTY_ID_SET`, so memoized consumers don't see a new Set).
 */
export interface PathHighlight {
  nodeIds: ReadonlySet<string>;
  edgeKeys: ReadonlySet<string>;
  callsOnly: boolean;
}

/** FIX-2: one real `CALLS` edge of the fetched map, as `pathTraceHighlight` reads it. */
export interface CallEdge {
  source: string;
  target: string;
}

/**
 * FIX-2: the map's real `CALLS` edges, for `pathTraceHighlight` — any other
 * kind is dropped, since a `'found'` trace is `CALLS`-only.
 */
export function callEdgesOf(edges: readonly { source: string; target: string; kind: string }[]): CallEdge[] {
  return edges.filter((edge) => edge.kind === 'CALLS').map(({ source, target }) => ({ source, target }));
}

export function pathTraceHighlight(pathTrace: PathTraceState, callEdges: readonly CallEdge[]): PathHighlight {
  if (pathTrace.status === 'found') {
    const nodeIds = new Set(pathTrace.path);
    const edgeKeys = new Set<string>();
    for (const edge of callEdges) {
      if (edge.source !== edge.target && nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
        edgeKeys.add(pathEdgeKey(edge.source, edge.target));
      }
    }
    return { nodeIds, edgeKeys, callsOnly: true };
  }
  if (pathTrace.status === 'neighbors') {
    return { nodeIds: new Set(pathTrace.nodeIds), edgeKeys: new Set(pathTrace.edgeKeys), callsOnly: false };
  }
  return { nodeIds: EMPTY_ID_SET, edgeKeys: EMPTY_ID_SET, callsOnly: true };
}

/** P2-4: whether one rendered edge gets the Path Trace highlight — see `pathTraceHighlight`. */
export function isPathHighlightEdge(
  highlight: PathHighlight,
  edge: { source: string; target: string; label?: unknown },
): boolean {
  if (highlight.callsOnly && edge.label !== 'CALLS') {
    return false;
  }
  return highlight.edgeKeys.has(pathEdgeKey(edge.source, edge.target));
}

/**
 * P2-4: a caller/callee pill's visible text (minus its arrow glyph):
 * "3 called by" (no plural form) / "1 call" / "2 calls".
 */
export function neighborPillText(direction: NeighborDirection, count: number): string {
  return direction === 'callers' ? `${count} called by` : `${count} call${count === 1 ? '' : 's'}`;
}

/**
 * P2-4: a caller/callee pill's `aria-label` — its visible text first, then
 * what activating it does: "3 called by — show the callers of handle",
 * "1 call — show the callee of handle".
 */
export function neighborPillLabel(direction: NeighborDirection, count: number, originName: string): string {
  const noun = direction === 'callers' ? 'caller' : 'callee';
  return `${neighborPillText(direction, count)} — show the ${noun}${count === 1 ? '' : 's'} of ${originName}`;
}

/** P4-2 phase 3a: the "↑at load" cue's title: "Called at load by a.ts, b.ts" (up to 3 files, then "+N more"). */
export function loadCallerPillTitle(files: readonly string[]): string {
  const more = files.length - 3;
  return `Called at load by ${files.slice(0, 3).join(', ')}${more > 0 ? ` +${more} more` : ''}`;
}

/** P2-4: the neighbour-trace step panel's heading text ("Callers of handle (3)"). */
export function neighborTraceHeading(originName: string, direction: NeighborDirection, count: number): string {
  return `${direction === 'callers' ? 'Callers' : 'Callees'} of ${originName} (${count})`;
}

/**
 * P2-4: the Node card's caller/callee pills. Each draws a 1-hop neighbour
 * trace via `onShowNeighbors` rather than jumping to one neighbour. A pill
 * stays absent (not just hidden) when its count is 0. Hookless so a test
 * can walk its element tree and fire each `onClick`.
 *
 * `stopPropagation` on mousedown, click, AND keydown keeps these nested
 * controls from also being read as an interaction with the Node card itself
 * (see `CodeMapNodeCard`'s affordance-row comment).
 */
export function NodeNeighborPills({
  node,
  callerCount,
  calleeCount,
  onShowNeighbors,
}: {
  node: { id: string; name: string; calledAtLoadBy?: string[] };
  callerCount: number;
  calleeCount: number;
  onShowNeighbors: (originId: string, direction: NeighborDirection) => void;
}) {
  const loadCallers = node.calledAtLoadBy ?? [];
  return (
    <>
      {/* P4-2 phase 3a: a Node whose only callers are files' top-level code
          (folded off the map) has no caller pill — this says it is still
          called, at load. Not a button: there is no map Node to trace to;
          Node detail's "File top-level" section names the files. */}
      {callerCount === 0 && loadCallers.length > 0 && (
        <span className="code-map__node-load-caller" title={loadCallerPillTitle(loadCallers)}>
          ↑at load<span className="visually-hidden"> — {loadCallerPillTitle(loadCallers)}</span>
        </span>
      )}
      {callerCount > 0 && (
        <button
          type="button"
          className="code-map__node-affordance"
          aria-label={neighborPillLabel('callers', callerCount, node.name)}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onShowNeighbors(node.id, 'callers');
          }}
        >
          ↑{neighborPillText('callers', callerCount)}
        </button>
      )}
      {calleeCount > 0 && (
        <button
          type="button"
          className="code-map__node-affordance"
          aria-label={neighborPillLabel('callees', calleeCount, node.name)}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onShowNeighbors(node.id, 'callees');
          }}
        >
          ↓{neighborPillText('callees', calleeCount)}
        </button>
      )}
    </>
  );
}

// P2-4: the neighbour-trace panel's row cap — same render-layer-only
// reasoning as `MAX_RENDERED_AMBIGUOUS_CANDIDATES`: a hub Node can have
// hundreds of callers, so only the first rows render, with an explicit
// "Showing the first N of M" line. The map highlight and view fit still
// cover every neighbour.
export const MAX_RENDERED_NEIGHBORS = 50;

/**
 * P2-4: the step panel for a `'neighbors'` Path Trace state — the same
 * panel and `path-trace-stack-row` rows a `'found'` path uses, minus the hop
 * numbers/indent, in a `<ul>` (a 1-hop fan has no order of descent). Each
 * row navigates via `onNavigate` (`navigateToNode`, LOD-aware, as a path
 * step does); the origin's name in the heading does too, so the user can get
 * back after jumping to a neighbour. Only the first `MAX_RENDERED_NEIGHBORS`
 * rows are resolved and rendered. Hookless, so it's testable by walking its
 * element tree.
 */
export function NeighborTraceSteps({
  originId,
  originName,
  direction,
  neighborIds,
  resolveNode,
  onNavigate,
  onDismiss,
  routeClamped = false,
}: {
  originId: string;
  originName: string;
  direction: NeighborDirection;
  neighborIds: readonly string[];
  resolveNode: (id: string) => { name: string; file: string | undefined };
  onNavigate: (id: string) => void;
  onDismiss: () => void;
  /** FIX-1: `routeViewport` clamped the fit, so the fan runs past the view. */
  routeClamped?: boolean;
}) {
  const heading = neighborTraceHeading(originName, direction, neighborIds.length);
  const shownIds = neighborIds.slice(0, MAX_RENDERED_NEIGHBORS);
  return (
    <div className="code-map__path-trace-steps-panel" role="region" aria-label={heading}>
      {/* The origin's identifier stays monospace (Epic 1's visual floor). */}
      <p className="code-map__path-trace-neighbors-heading">
        {direction === 'callers' ? 'Callers' : 'Callees'} of{' '}
        <button
          type="button"
          className="code-map__path-trace-neighbors-origin"
          aria-label={`Go to ${originName}`}
          onClick={() => onNavigate(originId)}
        >
          <code>{originName}</code>
        </button>{' '}
        ({neighborIds.length})
      </p>
      <ul className="code-map__path-trace-steps">
        {shownIds.map((id) => {
          const neighbor = resolveNode(id);
          return (
            <li key={id}>
              <button type="button" className="code-map__path-trace-stack-row" onClick={() => onNavigate(id)}>
                <span className="code-map__path-trace-stack-row-text">
                  <code className="code-map__path-trace-stack-row-name">{neighbor.name}</code>
                  {neighbor.file && <span className="code-map__path-trace-stack-row-module">{neighbor.file}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {routeClamped ? (
        <RouteExtendsBeyondLine
          {...(neighborIds.length > MAX_RENDERED_NEIGHBORS
            ? { listed: { shown: MAX_RENDERED_NEIGHBORS, total: neighborIds.length } }
            : {})}
        />
      ) : (
        neighborIds.length > MAX_RENDERED_NEIGHBORS && (
          <p className="code-map__path-trace-candidates-truncated">
            Showing the first {MAX_RENDERED_NEIGHBORS} of {neighborIds.length}. All of them are highlighted on the map.
          </p>
        )
      )}
      <DismissButton onDismiss={onDismiss} />
    </div>
  );
}

/** FIX-1: the slice of `@xyflow/react`'s store `fitViewToPath` reads. */
// W-165: `domNode` too — the container React Flow measured, to tell its 500×500 stand-in from a real size.
type FlowStoreSize = { getState: () => { width: number; height: number; domNode?: HTMLElement | null } };

/**
 * FIX-1: hands `<CodeMap>` a handle on `@xyflow/react`'s store. `CodeMap`
 * renders `<ReactFlow>` itself (no `ReactFlowProvider` above it), so only a
 * child of `<ReactFlow>` can reach the store; this one renders nothing.
 */
function ReactFlowStoreBridge({ storeRef }: { storeRef: { current: FlowStoreSize | null } }) {
  const store = useStoreApi();
  useEffect(() => {
    storeRef.current = store;
    return () => {
      storeRef.current = null;
    };
  }, [store, storeRef]);
  return null;
}


/**
 * The Code Map's grid layout: Node `index` of `nodeCount` at column
 * `index % columns`, row `index / columns`, `ceil(sqrt(nodeCount))` columns,
 * spaced `NODE_COLUMN_GAP`×`NODE_ROW_GAP`. The top-left of its card. Exported
 * (FIX-3) so tests lay maps out exactly as `layoutNodes` does.
 */
export function layoutPosition(index: number, nodeCount: number): { x: number; y: number } {
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodeCount)));
  return { x: (index % columns) * NODE_COLUMN_GAP, y: Math.floor(index / columns) * NODE_ROW_GAP };
}

/** FIX-7 / P5-f: whether the view is still exactly `mark` (a fit no pan, zoom or centring has moved since). */
export function sameViewport(current: Viewport, mark: Viewport): boolean {
  return (
    Math.abs(current.x - mark.x) < 0.5 && Math.abs(current.y - mark.y) < 0.5 && Math.abs(current.zoom - mark.zoom) < 1e-6
  );
}

export function layoutNodes(
  nodes: readonly CodeMapNode[],
  onActivate: (node: CodeMapNode) => void,
  onShowNeighbors: (originId: string, direction: NeighborDirection) => void,
  onOpenSource: (node: CodeMapNode) => void,
  adjacency: NodeAdjacency,
  noSummaryBackendAvailable: boolean,
  cloudSelectedNoKey: boolean,
  showDeterministicSignals: boolean,
  showLlmJudgment: boolean,
  showIngestedFindings: boolean,
  // Story 3.1 (Phase 2): PR Review Mode's resolved changed-Node id set —
  // the module-level empty Set (`EMPTY_ID_SET`) outside `mode === 'prReview'`/
  // a `'resolved'` diff scope, so every Node's `isChanged` below is simply
  // `false` in every other state (Boundaries & Constraints).
  changedNodeIds: ReadonlySet<string>,
  // P4-2 phase 3c: the "Show types & modules" toggle's render-only folded
  // cards (`canvasPopulation`), laid out after `nodes` — see
  // `canvasGridSize` — and activated through `onActivateFolded`.
  foldedNodes: readonly FoldedCanvasNode[] = [],
  onActivateFolded: (folded: FoldedCanvasNode) => void = () => {},
  // P4-2 phase 3c: map Node id → the changed contracts it depends on.
  contractDependents: ReadonlyMap<string, readonly string[]> = NO_CONTRACT_DEPENDENTS,
  // P4-7d: Revealed passes `layeredLayout`'s positions. Omitted (Full map),
  // every card is exactly `layoutPosition(index, gridSize)`, as before.
  positionOf?: (id: string, index: number) => { x: number; y: number },
  // P4-7d: Revealed's entry candidates by id — a candidate's card gets
  // `data.candidate` (badge, reason, aria suffix). Omitted, no card has it.
  candidates?: ReadonlyMap<string, EntryCandidate>,
  // P4-7e: Revealed's drill — each revealed Node's control, the ref and stub
  // cards (render-only, placed by `positionOf` like the folded cards), and
  // the cross-section note. Omitted (Full map), no card gets any of it.
  reveal?: LayoutRevealExtras,
): CodeMapCardFlowNode[] {
  const gridSize = canvasGridSize(nodes.length, foldedNodes.length);
  const place = positionOf ?? ((_id: string, index: number) => layoutPosition(index, gridSize));
  const cards: CodeMapCardFlowNode[] = nodes.map((node, index) => {
    const entry = adjacency.get(node.id);
    const affectedByContracts = contractDependents.get(node.id);
    const candidate = candidates?.get(node.id);
    return {
      id: node.id,
      type: 'codeMapNode',
      position: place(node.id, index),
      data: {
        node,
        onActivate,
        onShowNeighbors,
        onOpenSource,
        callerCount: entry?.callers.length ?? 0,
        calleeCount: entry?.callees.length ?? 0,
        noSummaryBackendAvailable,
        cloudSelectedNoKey,
        showDeterministicSignals,
        showLlmJudgment,
        showIngestedFindings,
        isChanged: changedNodeIds.has(node.id),
        ...(affectedByContracts !== undefined ? { affectedByContracts } : {}),
        ...(candidate !== undefined ? { candidate } : {}),
        ...(reveal !== undefined ? revealCardData(reveal, node) : {}),
      },
    };
  });
  foldedNodes.forEach((folded, index) => {
    cards.push({
      id: folded.id,
      type: 'codeMapFolded',
      position: place(folded.id, nodes.length + index),
      data: { folded, onActivate: onActivateFolded, isChanged: changedNodeIds.has(folded.id) },
    });
  });
  reveal?.auxCards.forEach((aux, index) => {
    const position = place(aux.id, nodes.length + foldedNodes.length + index);
    cards.push(
      aux.kind === 'ref'
        ? { id: aux.id, type: 'codeMapRevealRef', position, data: { ref: aux, onActivate: reveal.onActivateRef } }
        : { id: aux.id, type: 'codeMapRevealStub', position, data: { stub: aux, onActivate: reveal.onActivateStub } },
    );
  });
  return cards;
}

/** P4-7e: what `layoutNodes` needs for Revealed's drill. */
export interface LayoutRevealExtras {
  controls: ReadonlyMap<string, RevealDrillControl>;
  onDrill: (node: CodeMapNode, action: RevealDrillControl['kind']) => void;
  auxCards: readonly RevealAuxCard[];
  onActivateRef: (ref: Extract<RevealAuxCard, { kind: 'ref' }>) => void;
  onActivateStub: (stub: Extract<RevealAuxCard, { kind: 'more' }>) => void;
}

/** P4-7e: a revealed Node card's drill data — its control (if any), the handler, and the cross-section note (if any). */
function revealCardData(
  reveal: LayoutRevealExtras,
  node: CodeMapNode,
): { drill?: RevealDrillControl; onDrill: LayoutRevealExtras['onDrill']; crossSectionNote?: string } {
  const drill = reveal.controls.get(node.id);
  // Review round 1: only on an expanded card — beside the callees it shows.
  const crossSectionNote = drill?.kind === 'collapse' ? revealCrossSectionNote(node) : null;
  return {
    ...(drill !== undefined ? { drill } : {}),
    onDrill: reveal.onDrill,
    ...(crossSectionNote !== null ? { crossSectionNote } : {}),
  };
}

/**
 * P4-2 phase 3c: the grid size the canvas is laid out with. Sized by the
 * map Nodes alone, so they keep their positions when "Show types &
 * modules" flips and the folded cards fill the rows below; a map with no
 * Nodes lays the folded cards out in the normal grid of their own count.
 */
export function canvasGridSize(mapNodeCount: number, foldedCount: number): number {
  return mapNodeCount > 0 ? mapNodeCount : foldedCount;
}

const NO_CONTRACT_DEPENDENTS: ReadonlyMap<string, readonly string[]> = new Map();

const NO_FOLDED_CANVAS: FoldedCanvasElements = { nodes: [], edges: [] };

/** P4-2 phase 3c: a folded Module's card name — its file's base name. */
const moduleName = (file: string): string => file.slice(file.lastIndexOf('/') + 1) || file;

/**
 * P4-2 phase 3c: builds `FoldedCanvasElements`. An id already on the map
 * (or drawn earlier) is never drawn twice; a Module is drawn under its
 * first `moduleIds` entry. Pure.
 */
export function foldedCanvasElements(
  mapNodes: readonly Pick<CodeMapNode, 'id'>[],
  foldedTypes: readonly FoldedType[],
  foldedModules: readonly FoldedModule[],
): FoldedCanvasElements {
  if (foldedTypes.length === 0 && foldedModules.length === 0) {
    return NO_FOLDED_CANVAS;
  }
  const mapIds = new Set(mapNodes.map((node) => node.id));
  const drawn = new Set(mapIds);
  const nodes: FoldedCanvasNode[] = [];
  const typeIds = new Set<string>();
  for (const type of foldedTypes) {
    if (drawn.has(type.id)) {
      continue;
    }
    drawn.add(type.id);
    typeIds.add(type.id);
    nodes.push({
      folded: true,
      id: type.id,
      name: type.name,
      kind: type.kind,
      file: type.file,
      startLine: type.startLine,
      endLine: type.endLine,
      usedByTotal: type.usedByTotal,
    });
  }
  const modules: { id: string; module: FoldedModule }[] = [];
  for (const module of foldedModules) {
    const id = module.moduleIds[0];
    if (id === undefined || drawn.has(id)) {
      continue;
    }
    drawn.add(id);
    modules.push({ id, module });
    nodes.push({
      folded: true,
      id,
      name: moduleName(module.file),
      kind: 'Module',
      file: module.file,
      startLine: module.startLine,
      endLine: module.endLine,
    });
  }

  const edges: CodeMapEdge[] = [];
  const seen = new Set<string>();
  const addEdge = (source: string, target: string, kind: CodeMapEdge['kind']): void => {
    const key = `${source}\u0000${target}\u0000${kind}`;
    if (source !== target && drawn.has(source) && drawn.has(target) && !seen.has(key)) {
      seen.add(key);
      edges.push({ source, target, kind });
    }
  };
  for (const type of foldedTypes) {
    if (!typeIds.has(type.id)) {
      continue;
    }
    for (const user of type.usedBy) {
      if (mapIds.has(user)) {
        addEdge(user, type.id, 'USAGE');
      }
    }
    for (const target of type.refersTo) {
      if (typeIds.has(target)) {
        addEdge(type.id, target, 'USAGE');
      }
    }
  }
  for (const { id, module } of modules) {
    for (const use of module.uses) {
      if (mapIds.has(use.id)) {
        addEdge(id, use.id, use.kind);
      }
    }
    for (const use of module.usesTypes ?? []) {
      if (typeIds.has(use.id)) {
        addEdge(id, use.id, 'USAGE');
      }
    }
  }
  return { nodes, edges };
}

const EMPTY_CANVAS_POPULATION: CanvasPopulation = {
  riskNodes: [],
  riskEdges: [],
  canvasNodes: [],
  canvasEdges: [],
  foldedNodes: [],
};

export function canvasPopulation(
  fetchState: FetchState,
  foldedCanvas: FoldedCanvasElements,
  showFolded: boolean,
): CanvasPopulation {
  if (fetchState.status !== 'ready') {
    return EMPTY_CANVAS_POPULATION;
  }
  const riskNodes = fetchState.nodes;
  const riskEdges = fetchState.edges;
  if (!showFolded || (foldedCanvas.nodes.length === 0 && foldedCanvas.edges.length === 0)) {
    return { riskNodes, riskEdges, canvasNodes: riskNodes, canvasEdges: riskEdges, foldedNodes: [] };
  }
  return {
    riskNodes,
    riskEdges,
    canvasNodes: [...riskNodes, ...foldedCanvas.nodes],
    canvasEdges: [...riskEdges, ...foldedCanvas.edges],
    foldedNodes: foldedCanvas.nodes,
  };
}

/**
 * P4-2 phase 3c: what activating a canvas card does — a cluster expands; a
 * map Node's card calls its `onActivate` (Node detail); a folded card calls
 * its own (type detail, or a Module's top-level source). Hookless.
 */
export function activateCanvasCard(flowNode: CodeMapAnyFlowNode, expandCluster: (cluster: Cluster) => void): void {
  if (flowNode.type === 'codeMapCluster') {
    expandCluster(flowNode.data.cluster);
  } else if (flowNode.type === 'codeMapCommunity') {
    // A collapsed community opens to its own Nodes; it has no Node detail.
    flowNode.data.onToggle(flowNode.data.card.id, 'expand');
  } else if (flowNode.type === 'codeMapFolded') {
    flowNode.data.onActivate(flowNode.data.folded);
  } else if (flowNode.type === 'codeMapRevealRef') {
    // P4-7e: a ref navigates to its target; a stub reveals the next callees.
    flowNode.data.onActivate(flowNode.data.ref);
  } else if (flowNode.type === 'codeMapRevealStub') {
    flowNode.data.onActivate(flowNode.data.stub);
  } else {
    flowNode.data.onActivate(flowNode.data.node);
  }
}

/** P4-2 phase 3c: "changed contract CodeMapNode" / "changed contracts A and B" (names only). */
export function formatContractNames(names: readonly string[]): string {
  const shown = names.slice(0, 2);
  const rest = names.length - shown.length;
  const list = rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(' and ');
  return `contract${names.length === 1 ? '' : 's'} ${list}`;
}

/** P4-2 phase 3c: a dependent card's accessible-name suffix — ", affected by changed contract X" — or `''`. */
export function contractDependentAriaSuffix(names: readonly string[] | undefined): string {
  return names === undefined || names.length === 0 ? '' : `, affected by changed ${formatContractNames(names)}`;
}

/** P4-2 phase 3c: the id of the toggle's hint, which the checkbox names in `aria-describedby`. */
export const SHOW_FOLDED_KINDS_HINT_ID = 'code-map-show-folded-kinds-hint';

/** P4-2 phase 3c: the "Show types & modules" toggle's hint — the toggle only draws; no number moves. */
export const SHOW_FOLDED_KINDS_HINT =
  'Draws folded Types, Interfaces and Modules on the canvas only. Blast radius, severity and Health Audit always use the folded map, so no risk number changes.';

/**
 * P4-2 phase 3c: a "latest request wins" guard: `begin()` supersedes every
 * earlier request; `isLatest(id)` says whether a reply may still apply.
 * Pure (no React), so it's testable.
 */
export function createLatestRequestGuard(): { begin(): number; isLatest(id: number): boolean } {
  let latest = 0;
  return {
    begin: () => {
      latest += 1;
      return latest;
    },
    isLatest: (id) => id === latest,
  };
}

/**
 * P4-2 phase 3c: reads one project's "Show types & modules" value. `false`
 * with no project; `null` — keep what's shown — when the read fails or
 * resolves with a non-boolean. Never rejects. Hookless.
 */
export async function loadShowFoldedKinds(
  projectPath: string | null,
  get: (projectPath: string) => Promise<boolean>,
): Promise<boolean | null> {
  if (projectPath === null) {
    return false;
  }
  try {
    const show: unknown = await get(projectPath);
    return typeof show === 'boolean' ? show : null;
  } catch (error) {
    console.warn('CodeMap: could not read the "Show types & modules" setting.', error);
    return null;
  }
}

/**
 * P4-2 phase 3c: stores one project's "Show types & modules" value and
 * resolves with the value main says is now in effect (`null` when the call
 * fails or replies with a non-boolean). Never rejects. Hookless.
 */
export async function saveShowFoldedKinds(
  projectPath: string,
  show: boolean,
  set: (projectPath: string, show: boolean) => Promise<boolean>,
): Promise<boolean | null> {
  try {
    const stored: unknown = await set(projectPath, show);
    return typeof stored === 'boolean' ? stored : null;
  } catch (error) {
    console.warn('CodeMap: could not remember the "Show types & modules" setting.', error);
    return null;
  }
}

function toFlowEdges(edges: readonly CodeMapEdge[]): FlowEdge[] {
  return edges.map((edge, index) => ({
    // Cypher output has no inherent edge identity; (source, target, kind)
    // can repeat if the graph has parallel edges, so the row index keeps
    // ids unique without needing to de-duplicate/merge them.
    id: `${edge.source}→${edge.target}:${edge.kind}:${index}`,
    source: edge.source,
    target: edge.target,
    label: edge.kind,
    className: `code-map__edge code-map__edge--${edge.kind.toLowerCase()}`,
  }));
}

/**
 * P4-7e: the faint parent → ref connector of each drawn ref card, labelled
 * "shown above" and styled apart from every real edge kind. It joins a Node
 * to the small card that stands for a callee already shown — never two
 * Nodes, so it is never mistaken for (or counted as) a fabricated edge.
 */
export function revealRefConnectorEdges(auxCards: readonly RevealAuxCard[]): FlowEdge[] {
  return auxCards
    .filter((card): card is Extract<RevealAuxCard, { kind: 'ref' }> => card.kind === 'ref')
    .map((card) => ({
      id: `${REVEAL_CONNECTOR_ID_PREFIX}${card.id}`,
      source: card.parentId,
      target: card.id,
      label: 'shown above',
      className: 'code-map__edge code-map__edge--reveal-ref',
      // Review round 1: decoration, not an edge to follow.
      selectable: false,
      focusable: false,
    }));
}

/** P4-7e: every ref connector's id starts with this; no real edge's does (`toFlowEdges` ids start with a Node id). */
const REVEAL_CONNECTOR_ID_PREFIX = 'reveal-connector:';

/**
 * FIX-5 review round 1: how long a Back/Forward focus rescue waits for React
 * Flow to remove the focused card before giving up (it goes within a frame
 * or two; this only stops a rescue from firing long after its step).
 */
export const REVEAL_FOCUS_RESCUE_CAP_MS = 1_000;

/**
 * P4-7e review round 1: whether a canvas edge is a Revealed decoration —
 * a ref connector, or (P4-7h) a shared-reach edge — never a Node pair, so
 * `handleEdgeClick` ignores it: no navigation, no history entry.
 */
export function isRevealConnectorEdgeId(id: string): boolean {
  return id.startsWith(REVEAL_CONNECTOR_ID_PREFIX) || id.startsWith(SHARED_REACH_EDGE_ID_PREFIX);
}

/** P4-7h: a shared-reach edge's `data`: its partner rank (the arc's swing) and its label. */
export interface SharedReachEdgeData extends Record<string, unknown> {
  rank: number;
  label: string;
}

/**
 * P4-7h: Revealed's "shares N" edges for the active candidate
 * (`relationEdges`: at most `SHARED_REACH_DRAWN_MAX`), drawn by
 * `SharedReachEdge` with their own class — never a `CodeMapEdgeKind`'s —
 * and an accessible name ("a and b both reach N Nodes in indexed code").
 * A derived fact about real reach, never a call edge: not selectable or
 * focusable, never clicked through (`isRevealConnectorEdgeId`), and added
 * apart from every map edge (`withSharedReachEdges`), so never in
 * `callEdgesOf`, a Path Trace highlight, or adjacency.
 */
export function sharedReachFlowEdges(edges: readonly RevealRelationEdge[]): FlowEdge[] {
  return edges.map((edge) => {
    const data: SharedReachEdgeData = { rank: edge.rank, label: edge.label };
    return {
      id: edge.id,
      type: 'sharedReach',
      source: edge.source,
      target: edge.target,
      data,
      ariaLabel: edge.ariaLabel,
      className: 'code-map__edge code-map__edge--shared-reach',
      selectable: false,
      focusable: false,
    };
  });
}

/**
 * The counted call traffic between two collapsed community cards. The count
 * is the edge's visible `label` — text, never width or colour alone
 * (Accessibility Floor) — and its `ariaLabel` says it in full, qualified "in
 * indexed code". Not a map edge: never highlight-threaded, never
 * re-anchored on a cluster.
 */
export function communityLinkFlowEdges(edges: readonly CommunityLinkEdge[]): FlowEdge[] {
  return edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    ariaLabel: edge.ariaLabel,
    className: 'code-map__edge code-map__edge--community-link',
    selectable: false,
    focusable: false,
  }));
}

/**
 * P4-7h: the shared-reach edge — an arc through the empty gutter left of
 * column 0 (`sharedReachArc`), from the active card's left side to the
 * partner's, its "shares N" label at the apex. Both cards are candidates in
 * column 0, so the partner's left handle (`targetX`) is the column's left
 * edge for both. Hookless.
 */
export function SharedReachEdge({ id, sourceY, targetX, targetY, data }: EdgeProps<FlowEdge<SharedReachEdgeData>>) {
  const rank = data?.rank ?? 0;
  const arc = sharedReachArc(targetX, sourceY, targetY, rank);
  return (
    <BaseEdge
      id={id}
      path={arc.path}
      label={data?.label}
      labelX={arc.labelX}
      labelY={arc.labelY}
      labelBgPadding={[4, 2]}
      labelBgBorderRadius={2}
    />
  );
}

const edgeTypes = { sharedReach: SharedReachEdge };

/**
 * P4-7h: the canvas edges plus the shared-reach ones whose two cards are
 * drawn (not clustered away) — never threaded through the path or
 * changed-source highlight or the cluster re-anchoring: they are not map
 * edges. Returns `edges` itself when there are none, so a hover with
 * nothing to draw doesn't change the edge list.
 */
export function withSharedReachEdges(
  edges: FlowEdge[],
  sharedReachEdges: readonly FlowEdge[],
  visibleNodeIds: ReadonlySet<string>,
): FlowEdge[] {
  const drawn = sharedReachEdges.filter((edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target));
  return drawn.length === 0 ? edges : edges.concat(drawn);
}

/**
 * Resolves which endpoint of a clicked edge `navigateToNode` should target
 * (Story 1.4 Code Map): the endpoint that ISN'T the currently-focused Node
 * — tracked via `focusedNodeIdRef`, since Story 1.3 has no persistent
 * Node-selection state (Design Notes) — defaulting to `target` when neither
 * endpoint is focused (e.g. the very first edge click of a session).
 */
// Story 1.9 (Phase 2): a stable, reused-across-renders empty Set for
// `pathTraceHighlight`'s Sets outside a `'found'`/`'neighbors'` result
// — a fresh `new Set()` every render would still be referentially new each
// time (defeating the `useMemo`s that return it), so it's declared once at
// module scope instead.

/**
 * P0-2b: what the LOD/render pipeline returns in a mode that mounts no canvas
 * (Health Audit). Stable module-scope references, same precedent as
 * `EMPTY_ID_SET` just above — a fresh literal per render would be referentially
 * new every time and defeat the very memos these short-circuit.
 */
const EMPTY_LOD_RESULT: ComputeLODResult = { fullNodeIds: new Set(), clusters: [] };
const EMPTY_FLOW_NODES: CodeMapAnyFlowNode[] = [];
const EMPTY_FLOW_EDGES: FlowEdge[] = [];
/** Stable empty reference for the community cards, same precedent as the two above. */
const EMPTY_COMMUNITY_FLOW_NODES: CodeMapCommunityFlowNode[] = [];

/** Edge key for `pathTraceHighlight`'s `edgeKeys` (Story 1.9, Phase 2) — matches `toFlowEdges`'s own `id` separator. */
function pathEdgeKey(source: string, target: string): string {
  return `${source}→${target}`;
}

/** P3-11: how many of a cluster's members are changed Nodes. `0` outside PR Review (empty set). */
/**
 * W-020: a collapsed cluster's members in the blast radius, beyond the
 * changed ones (hop 0 — the cluster already counts those as changed).
 */
export function reachedMemberCount(
  memberIds: readonly string[],
  blastRadiusNodeIds: ReadonlySet<string>,
  changedNodeIds: { has(id: string): boolean },
): number {
  if (blastRadiusNodeIds.size === 0) {
    return 0;
  }
  let count = 0;
  for (const id of memberIds) {
    if (blastRadiusNodeIds.has(id) && !changedNodeIds.has(id)) {
      count += 1;
    }
  }
  return count;
}

export function changedMemberCount(
  memberIds: readonly string[],
  changedNodeIds: { readonly size: number; has(id: string): boolean },
): number {
  if (changedNodeIds.size === 0) {
    return 0;
  }
  let count = 0;
  for (const id of memberIds) {
    if (changedNodeIds.has(id)) {
      count += 1;
    }
  }
  return count;
}

/** P3-11: the marker `ClusterEdgeData.kind` carries; `edgeNodeEndpoints` trusts only data carrying it. */
export const CLUSTER_EDGE = 'cluster-edge';

/** P3-11: `label` of a synthetic edge standing in for real edges of more than one kind. */
export const MIXED_EDGE_LABEL = 'mixed';

/** One real (Node → Node) edge a synthetic cluster edge stands in for. */
export interface NodePair {
  source: string;
  target: string;
  /** The real edge's kind (`CodeMapEdgeKind`), as `toFlowEdges` put it on `label`. */
  kind: string | undefined;
}

/**
 * P3-11: `FlowEdge.data` on a synthetic cluster edge. `nodePairs` is
 * every real edge collapsed into it, in input order, so a click can resolve
 * to a real Node id (a cluster id must never reach `navigateToNode`, AD-2)
 * and the path highlight can test the real endpoints.
 */
export interface ClusterEdgeData extends Record<string, unknown> {
  kind: typeof CLUSTER_EDGE;
  nodePairs: NodePair[];
}

function clusterEdgeData(edge: Pick<FlowEdge, 'data'>): ClusterEdgeData | undefined {
  const data = edge.data;
  if (
    data !== undefined &&
    data.kind === CLUSTER_EDGE &&
    Array.isArray(data.nodePairs) &&
    data.nodePairs.length > 0
  ) {
    return data as ClusterEdgeData;
  }
  return undefined;
}

/**
 * P3-11: the real Node pairs an edge stands for — every collapsed pair of a
 * synthetic cluster edge, or the edge's own endpoints otherwise.
 */
export function edgeNodePairs(edge: Pick<FlowEdge, 'source' | 'target' | 'data' | 'label'>): NodePair[] {
  const data = clusterEdgeData(edge);
  if (data !== undefined) {
    return data.nodePairs;
  }
  return [{ source: edge.source, target: edge.target, kind: typeof edge.label === 'string' ? edge.label : undefined }];
}

/** P3-11: an edge's (first) real Node endpoints — see `edgeNodePairs`. */
export function edgeNodeEndpoints(edge: Pick<FlowEdge, 'source' | 'target' | 'data' | 'label'>): {
  source: string;
  target: string;
} {
  const [first] = edgeNodePairs(edge);
  return first !== undefined ? { source: first.source, target: first.target } : { source: edge.source, target: edge.target };
}

/**
 * The edges with at least one end folded into an unexpanded LOD cluster,
 * re-anchored on what is rendered: the cluster card for a clustered end, the
 * Node card otherwise. The ordinary edge path drops every edge with a
 * clustered end (no rendered Node to attach to); without these a zoomed-out
 * map loses those edges with nothing saying it did.
 *
 * P3-11 built these for a changed Node's edges in PR Review only. W-019
 * (2026-11-18): every edge, in every mode, so two collapsed clusters that
 * call each other are joined by a line. Each line is de-duplicated per
 * rendered pair, with every collapsed real pair kept in `data.nodePairs`
 * (clicks and the path highlight resolve on those), and never drawn when
 * both ends fold into the same cluster. A collapsed edge keeps its kind's
 * `label` and class when every real edge shares it, and is labelled
 * `MIXED_EDGE_LABEL` with no kind class otherwise. `memberToCluster` maps
 * each member of an unexpanded cluster to it; `visibleNodeIds` is every Node
 * rendered as a card.
 */
export function clusterEdges(
  edges: readonly FlowEdge[],
  memberToCluster: ReadonlyMap<string, string>,
  visibleNodeIds: ReadonlySet<string>,
): FlowEdge[] {
  if (memberToCluster.size === 0) {
    return [];
  }
  const groups = new Map<string, { source: string; target: string; pairs: NodePair[] }>();
  for (const edge of edges) {
    if (edge.source === edge.target) {
      continue;
    }
    const sourceCluster = memberToCluster.get(edge.source);
    const targetCluster = memberToCluster.get(edge.target);
    if (sourceCluster === undefined && targetCluster === undefined) {
      continue;
    }
    const renderedSource = sourceCluster ?? (visibleNodeIds.has(edge.source) ? edge.source : undefined);
    const renderedTarget = targetCluster ?? (visibleNodeIds.has(edge.target) ? edge.target : undefined);
    if (renderedSource === undefined || renderedTarget === undefined || renderedSource === renderedTarget) {
      continue;
    }
    const key = pathEdgeKey(renderedSource, renderedTarget);
    const pair: NodePair = {
      source: edge.source,
      target: edge.target,
      kind: typeof edge.label === 'string' ? edge.label : undefined,
    };
    const group = groups.get(key);
    if (group) {
      group.pairs.push(pair);
    } else {
      groups.set(key, { source: renderedSource, target: renderedTarget, pairs: [pair] });
    }
  }
  const out: FlowEdge[] = [];
  for (const [key, group] of groups) {
    const kinds = new Set(group.pairs.map((pair) => pair.kind));
    const [onlyKind] = kinds;
    const sharedKind = kinds.size === 1 ? onlyKind : undefined;
    const data: ClusterEdgeData = { kind: CLUSTER_EDGE, nodePairs: group.pairs };
    out.push({
      id: `${CLUSTER_EDGE}:${key}`,
      source: group.source,
      target: group.target,
      label: sharedKind ?? MIXED_EDGE_LABEL,
      // The changed-source accent is threaded on by `highlightEdge`, from the
      // real edges in `data.nodePairs`, like every other edge.
      className:
        sharedKind !== undefined ? `code-map__edge code-map__edge--${sharedKind.toLowerCase()}` : 'code-map__edge',
      data,
    });
  }
  return out;
}

/**
 * The rendered-edge class threading (Story 1.9 Phase 2's path highlight,
 * then DESIGN.md `canvas-edge-highlighted`), pure so P3-11's cluster case is
 * testable.
 *
 * Path highlight first, and it wins: only a `CALLS` edge can be part of a
 * traced `'found'` path (`traceCallPath` walks `CALLS` only), so a same-pair
 * `IMPORTS`/`USAGE` edge never highlights just because it shares (source,
 * target) with a real step. P2-4: `isPathHighlightEdge` keeps that CALLS-only
 * rule for `'found'`, but lets a `'neighbors'` trace highlight its real
 * connecting edge whatever its kind (the adjacency it came from counts every
 * kind). P3-11: tested on the edge's real Node pairs and their kinds
 * (`edgeNodePairs`), so a synthetic cluster edge carrying a traced step is
 * path-highlighted too.
 *
 * Then the changed-source accent (`canvas-edge-highlighted`, an accent
 * stroke on any edge leaving a changed Node in PR Review Mode) — distinct
 * from the traced route's trace-cyan stroke (that token's own note: "Path
 * Trace routes use path-trace-route instead"), so the two never share an
 * edge. `changedNodeIds` is empty outside PR Review Mode, so this is a no-op
 * everywhere else. W-019: tested on the real edges a line stands for
 * (`edgeNodePairs`), so a cluster edge is accented only when one of them
 * leaves a changed Node — never because its cluster merely holds one.
 */
export function highlightEdge(
  edge: FlowEdge,
  pathHighlight: PathHighlight,
  changedNodeIds: ReadonlySet<string>,
): FlowEdge {
  const pairs = edgeNodePairs(edge);
  const onPath = pairs.some((pair) =>
    isPathHighlightEdge(pathHighlight, { source: pair.source, target: pair.target, label: pair.kind }),
  );
  if (onPath) {
    return { ...edge, className: `${edge.className ?? ''} code-map__edge--path-highlight`.trim() };
  }
  if (changedNodeIds.size > 0 && pairs.some((pair) => changedNodeIds.has(pair.source))) {
    return { ...edge, className: `${edge.className ?? ''} code-map__edge--changed-source`.trim() };
  }
  return edge;
}

export interface AssembleRenderedEdgesParams {
  flowEdges: readonly FlowEdge[];
  /** `computeLOD`'s clusters; those in `expandedClusterIds` render as cards and are skipped here. */
  clusters: readonly Cluster[];
  expandedClusterIds: ReadonlySet<string>;
  /** Every Node rendered as a card (including an expanded cluster's members). */
  visibleNodeIds: ReadonlySet<string>;
  changedNodeIds: ReadonlySet<string>;
  pathHighlight: PathHighlight;
}

/**
 * The rendered edge list for the canvas: every edge between two cards, plus
 * — P3-11, W-019 — every edge with a collapsed end, re-anchored on its
 * cluster(s) by `clusterEdges` rather than dropped (and rather than left for
 * `@xyflow/react` to warn about: thousands of warnings at 10,000-Node scale).
 * Every edge then goes through `highlightEdge`.
 *
 * 10,000-Node budget: one pass over the edges, and a member → cluster map
 * built only when some cluster is collapsed — O(Nodes + edges) per LOD
 * change, the same order as the card-edge filter it sits beside.
 */
export function assembleRenderedEdges({
  flowEdges,
  clusters,
  expandedClusterIds,
  visibleNodeIds,
  changedNodeIds,
  pathHighlight,
}: AssembleRenderedEdgesParams): FlowEdge[] {
  const cardEdges = flowEdges.filter((edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target));
  const memberToCluster = new Map<string, string>();
  for (const cluster of clusters) {
    if (expandedClusterIds.has(cluster.id)) {
      continue;
    }
    for (const nodeId of cluster.nodeIds) {
      memberToCluster.set(nodeId, cluster.id);
    }
  }
  const synthetic = clusterEdges(flowEdges, memberToCluster, visibleNodeIds);
  return cardEdges.concat(synthetic).map((edge) => highlightEdge(edge, pathHighlight, changedNodeIds));
}

/**
 * P3-11: which real Node an edge click navigates to. A synthetic cluster
 * edge resolves on the collapsed pair touching `focusedNodeId` if there is
 * one, else its first pair — always a real Node id, never a cluster id.
 */
export function edgeClickTarget(
  edge: Pick<FlowEdge, 'source' | 'target' | 'data' | 'label'>,
  focusedNodeId: string | null,
): string {
  const pairs = edgeNodePairs(edge);
  const pair =
    pairs.find((candidate) => candidate.source === focusedNodeId || candidate.target === focusedNodeId) ?? pairs[0];
  return resolveEdgeClickTarget(pair ?? { source: edge.source, target: edge.target }, focusedNodeId);
}

function resolveEdgeClickTarget(edge: { source: string; target: string }, focusedNodeId: string | null): string {
  if (focusedNodeId === edge.source) {
    return edge.target;
  }
  if (focusedNodeId === edge.target) {
    return edge.source;
  }
  return edge.target;
}

// Review fix (Story 1.9, Phase 3): the search toolbar's ambiguous-match
// panel is a small fixed-width surface (`code-map__path-trace`'s own
// `width: min(320px, ...)`), never meant to hold more than a handful of
// items — but `traceCallPath`'s `ambiguous` result carries a tier's FULL
// match list with no upper bound (Always, in `packages/graph-contracts`: an
// honest, never-silently-narrowed candidate set). A short/common substring
// query against a real 10,000-Node-scale project could plausibly return
// dozens or hundreds of candidates. Rather than cap the engine's own
// contract (which would silently drop real matches from the data itself),
// the cap lives here at the render layer: only the first
// `MAX_RENDERED_AMBIGUOUS_CANDIDATES` are rendered, with an explicit
// truncation notice when there are more — honest about being partial
// rather than silently dropping matches from view.
const MAX_RENDERED_AMBIGUOUS_CANDIDATES = 20;



/**
 * The custom Node component: identifier verbatim, monospace (Always),
 * plus its one-line summary/pending/coverage-gap state (Story 1.5 Phase 2 —
 * see this file's module doc comment). `tabIndex`/`role="button"`/
 * `onKeyDown` give activation a keyboard path (Enter/Space) alongside the
 * mouse click `<ReactFlow>`'s own `onNodeClick` already handles — the
 * product's stated Accessibility Floor requires map traversal to have one,
 * and this was mouse-only before (review finding). P0-1 (2026-09-24):
 * activating the card — by either route — now opens the Node Detail panel
 * (EXPERIENCE.md's IA row, "Node detail | Click/select any Node"); source
 * viewing moved to its own pill in the affordance row below.
 *
 * No editing surface (Non-Goal): a bare Handle would otherwise render as a
 * live, draggable connection point, implying an editing capability that
 * doesn't exist (review finding). Hidden via CSS (`.code-map__node
 * .react-flow__handle` in styles.css — `opacity: 0; pointer-events: none;`)
 * rather than React Flow's own `isConnectable`/`nodesConnectable` props:
 * live-tested both, and each one, combined with this custom Node type,
 * broke `@xyflow/react`'s node-measurement pipeline outright on this
 * installed version (12.11.6) — every Node silently stayed
 * `visibility: hidden` and no edges ever rendered, with no console error.
 * The Handle still needs to exist and be positioned for React Flow's own
 * edge-anchoring math (an edge's path is computed from its Handles'
 * positions) — only its visibility/interactivity is suppressed, not its
 * presence.
 */
/**
 * P4-7d: a candidate card's badge and reason line — "◎ candidate · no callers
 * in indexed code · reaches N Nodes", plus "· run at load by `file`" when the
 * candidate is run by a file's top-level code. Hookless.
 */
export function CandidateReasonLine({ candidate }: { candidate: EntryCandidate }) {
  const loadedBy = candidateLoadedBy(candidate);
  // P4-7g: a pinned candidate says "⚑ pinned by you" instead of the
  // heuristic reason (glyph plus text, never colour alone); its reach stays.
  const pinned = isPinnedCandidate(candidate);
  return (
    <p className={`code-map__node-candidate${pinned ? ' code-map__node-candidate--pinned' : ''}`}>
      <span className="code-map__node-candidate-badge">
        {pinned ? (
          <>
            <span aria-hidden="true">⚑</span> {PINNED_BADGE_TEXT}
          </>
        ) : (
          <>
            <span aria-hidden="true">◎</span> candidate
          </>
        )}
      </span>{' '}
      <span className="code-map__node-candidate-reason">
        · {formatCandidateReason(candidate)}
        {loadedBy !== null && (
          <>
            {' '}
            · run at load by{' '}
            {loadedBy.files.map((file, index) => (
              <Fragment key={file}>
                {index > 0 && ', '}
                <code>{file}</code>
              </Fragment>
            ))}
            {loadedBy.more > 0 && ` and ${loadedBy.more} more`}
          </>
        )}
      </span>
    </p>
  );
}

/** P4-7d: the listing error for a dev-fixture session, which has no Graph Service map. */
const DEV_FIXTURE_NO_ENTRY_CANDIDATES = 'the dev fixture has no indexed map to list them from.';

/** P4-7d: a navigation to a hidden Node, replayed once the switch to Full has laid the full map out. */
type PendingFullNavigation =
  | { kind: 'navigate'; id: string }
  | { kind: 'history'; id: string; index: number }
  | { kind: 'fit'; ids: readonly string[] };

/**
 * P4-7d: the canvas Panel's "Revealed / Full map" control — two buttons in a
 * group, the active one `aria-pressed`. Code Map mode only (the caller
 * gates it). Hookless.
 */
/**
 * P4-7h: the Revealed Panel's edge legend — the shared-reach edge and P4-7e's
 * ref connector, each a glyph in its own stroke (hidden from assistive
 * tech, which reads the text) and its text. Hookless.
 */
export function RevealEdgeLegend() {
  return (
    <ul className="code-map__reveal-legend" aria-label="Revealed edges">
      {REVEAL_EDGE_LEGEND.map((line) => (
        <li key={line.kind}>
          <span aria-hidden="true" className={`code-map__reveal-legend-glyph code-map__reveal-legend-glyph--${line.kind}`}>
            {line.glyph}
          </span>{' '}
          {line.text}
        </li>
      ))}
    </ul>
  );
}

/** P4-7h: the canvas Node id an element sits in (React Flow's `data-id` on the Node wrapper), or `null`. */
/**
 * Why the collapsed community view shows no community cards, when it shows
 * none: one community holding the whole map, a map that is entirely
 * unreferenced, or too few Nodes to be worth grouping. Each is a real
 * outcome of a real partition, not a failure — so it states what is true in
 * one sentence and offers no action (EXPERIENCE.md's Actionable Notice
 * shape), rather than leaving the absence of cards unexplained.
 *
 * No live-region role: this is a steady state, and the Panel's one
 * `role="status"` line owns the announcements (every expand, collapse and
 * Back/Forward goes through it).
 *
 * MUST STAY HOOKLESS (rendered in tests).
 */
export function CommunityNoticeLine({ notice }: { notice: CommunityViewNotice }) {
  return (
    <ActionableNotice tone="info" className="code-map__community-notice">
      {notice.sentence}
    </ActionableNotice>
  );
}

export function canvasNodeIdOf(target: EventTarget | null): string | null {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return null;
  }
  return target.closest('.react-flow__node')?.getAttribute('data-id') ?? null;
}

/**
 * The canvas Panel's "Grouped / All Nodes" control — Full map's collapsed
 * community view, or every Node as Full always drew it. Two buttons in a
 * group, the active one `aria-pressed`, mirroring the Revealed/Full toggle
 * beside it. Shown only where the view applies (`communityViewApplies`), so
 * a map too small to group never offers a choice that would do nothing.
 *
 * Switching here is not a history step, exactly as the Revealed/Full toggle
 * is not: it is which view you are in, not a step within one. Expanding or
 * collapsing ONE community is the step (`planCommunityToggle`).
 *
 * Hookless.
 */
export function CommunityViewToggle({
  mode,
  onChange,
}: {
  mode: CommunityViewMode;
  onChange: (mode: CommunityViewMode) => void;
}) {
  return (
    <div className="code-map__reveal-toggle" role="group" aria-label="Community view">
      <button
        type="button"
        className="code-map__reveal-toggle-option"
        aria-pressed={mode === 'grouped'}
        onClick={() => onChange('grouped')}
      >
        Grouped
      </button>
      <button
        type="button"
        className="code-map__reveal-toggle-option"
        aria-pressed={mode === 'all'}
        onClick={() => onChange('all')}
      >
        All Nodes
      </button>
    </div>
  );
}

export function RevealViewToggle({
  view,
  onChange,
}: {
  view: RevealViewMode;
  onChange: (view: RevealViewMode) => void;
}) {
  return (
    <div className="code-map__reveal-toggle" role="group" aria-label="Code Map view">
      <button
        type="button"
        className="code-map__reveal-toggle-option"
        aria-pressed={view === 'revealed'}
        onClick={() => onChange('revealed')}
      >
        Revealed
      </button>
      <button
        type="button"
        className="code-map__reveal-toggle-option"
        aria-pressed={view === 'full'}
        onClick={() => onChange('full')}
      >
        Full map
      </button>
    </div>
  );
}

/**
 * P4-7d: the Revealed view's notice for a `none`, `error` or `stale`
 * listing — the shared Actionable Notice with its one action (EXPERIENCE.md),
 * "Show full map", which flips the toggle. A new map fetch lists again, and
 * so does Full → Revealed after an error. `null` for any other state (the
 * loading line is the Panel's).
 * Hookless.
 */
export function RevealListingNotice({
  notice,
  onShowFullMap,
}: {
  notice: RevealNotice;
  onShowFullMap: () => void;
}) {
  if (!isCanvasRevealNotice(notice)) {
    return null;
  }
  // Review round 1: no live-region role — the Panel's one `role="status"`
  // line already announces this sentence (`revealStatusText`).
  return (
    <ActionableNotice
      tone={notice.tone}
      action={
        <button type="button" onClick={onShowFullMap}>
          Show full map
        </button>
      }
    >
      {notice.sentence}
    </ActionableNotice>
  );
}

/**
 * P4-7e: a revealed Node's "▸ Expand callees (N)" / "▾ Collapse" button —
 * a glyph plus text, `aria-expanded`, and an accessible name naming the
 * Node. Stops propagation on mousedown, click and keydown, like the
 * neighbour pills, so it never opens Node detail too. Hookless.
 */
export function RevealDrillButton({
  node,
  drill,
  onDrill,
}: {
  node: CodeMapNode;
  drill: RevealDrillControl;
  onDrill: (node: CodeMapNode, action: RevealDrillControl['kind']) => void;
}) {
  const label =
    drill.kind === 'expand'
      ? `Expand ${drill.count} callee${drill.count === 1 ? '' : 's'} of ${node.name}`
      : `Collapse the callees of ${node.name}`;
  return (
    <button
      type="button"
      className="code-map__node-affordance code-map__node-affordance--drill"
      aria-expanded={drill.kind === 'collapse'}
      aria-label={label}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onDrill(node, drill.kind);
      }}
    >
      {revealDrillButtonText(drill)}
    </button>
  );
}

/**
 * P4-7e: a ref card — "↺ `<name>` shown above" for a callee already revealed
 * elsewhere (a cycle, or fan-in). Render-only; activating it (click, Enter,
 * Space) navigates to the target. Hookless.
 */
export function CodeMapRevealRefCard({ data }: Pick<NodeProps<CodeMapRevealRefFlowNode>, 'data'>) {
  const { ref, onActivate } = data;
  return (
    <div
      className="code-map__reveal-ref"
      title={revealRefText(ref.targetName)}
      tabIndex={0}
      role="button"
      aria-label={`${ref.targetName} is shown above, go to it`}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onActivate(ref);
        }
      }}
    >
      <Handle type="target" position={Position.Left} />
      <span aria-hidden="true">↺</span> <code>{ref.targetName}</code> shown above
    </div>
  );
}

/**
 * P4-7e: a stub card — "+N more callees"; activating it (click, Enter, Space)
 * reveals the next `REVEAL_LAYER_CAP`. Render-only. Hookless.
 */
export function CodeMapRevealStubCard({ data }: Pick<NodeProps<CodeMapRevealStubFlowNode>, 'data'>) {
  const { stub, onActivate } = data;
  const next = Math.min(stub.hiddenCount, REVEAL_LAYER_CAP);
  return (
    <div
      className="code-map__reveal-stub"
      tabIndex={0}
      role="button"
      aria-label={`${revealStubText(stub.hiddenCount)} of ${stub.parentName}, show the next ${next}`}
      onKeyDown={(event) => {
        // P4-7f: `+` (no Ctrl, Cmd or Alt) expands a stub too.
        if (event.key === 'Enter' || event.key === ' ' || revealDrillKey(event) === 'expand') {
          event.preventDefault();
          onActivate(stub);
        }
      }}
    >
      {revealStubText(stub.hiddenCount)}
    </div>
  );
}

export function CodeMapNodeCard({ data }: Pick<NodeProps<CodeMapFlowNode>, 'data'>) {
  // W-112: no `onActivate` here — the card's button press reaches the
  // canvas's node click handler, which calls it (`activateCanvasCard`).
  const {
    node,
    onShowNeighbors,
    onOpenSource,
    callerCount,
    calleeCount,
    noSummaryBackendAvailable,
    cloudSelectedNoKey,
    showDeterministicSignals,
    showLlmJudgment,
    showIngestedFindings,
    isChanged,
    affectedByContracts,
    candidate,
    drill,
    onDrill,
    crossSectionNote,
    lastOpened,
  } = data;
  const summaryStatus = node.summaryStatus;
  return (
    <div
      className={`code-map__node${isChanged ? ' code-map__node--changed' : ''}${
        crossSectionNote !== undefined ? ' code-map__node--cross-section-note' : ''
      }${lastOpened ? ' code-map__node--last-opened' : ''}`}
      title={`${node.file}:${node.startLine}-${node.endLine}`}
      // W-112: a group, not a button — the card holds its own buttons (the
      // pills), and a button inside a button is announced and focused
      // inconsistently. Its one main action is the button below.
      role="group"
      aria-label={`${node.kind} ${node.name}`}
    >
      <Handle type="target" position={Position.Left} />
      {/* W-112: the card's main action, and its focus target. Pressing it
          clicks, and the click reaches the canvas's own node handler
          (\`handleNodeClick\`), which opens Node detail — one path for mouse
          and keyboard. \`nodrag\` keeps a press from starting a pan. */}
      <button
        type="button"
        className="code-map__node-open nodrag"
        aria-label={`${node.kind} ${node.name}${isChanged ? ', changed' : ''}${lastOpened ? ', last opened' : ''}${contractDependentAriaSuffix(
          affectedByContracts,
        )}${candidateAriaSuffix(candidate)}, open Node detail`}
        onKeyDown={(event) => {
          // P4-7f: in Revealed only (\`onDrill\` is set only there, Code Map
          // mode), \`+\`/\`=\` expands and \`−\`/\`-\` collapses the focused card —
          // never with Ctrl, Cmd or Alt held, so app and browser zoom are
          // untouched. Enter and Space press the button: Node detail.
          const drillKey = onDrill !== undefined ? revealDrillKey(event) : null;
          if (drillKey !== null) {
            event.preventDefault();
            onDrill?.(node, drillKey);
          }
        }}
      >
        <span className="code-map__node-kind">{node.kind}</span>
        <code className="code-map__node-id">{node.name}</code>
      </button>
      {/* W-058: the Node an edge click resolves away from — text, not only
          the ring, so it is never colour alone. */}
      {lastOpened && (
        <p className="code-map__node-last-opened">
          <span aria-hidden="true">◉</span> Last opened
        </p>
      )}
      {/* P4-7d: an entry candidate (Revealed only) — a glyph plus the text
          "candidate", never colour alone, and its reason, qualified "in
          indexed code". */}
      {candidate !== undefined && <CandidateReasonLine candidate={candidate} />}
      {/* P4-7e (founder decision 2026-10-04, proposed): in a section, the
          drill follows that section's own edges only, so a callee in another
          section is never revealed — this says so, with P4-4g's count. */}
      {crossSectionNote !== undefined && (
        <p className="code-map__node-cross-section-note" title={crossSectionNote}>
          {crossSectionNote}
        </p>
      )}
      {/* Story 3.1 (Phase 2): PR Review Mode's changed-Node treatment —
          never color-only (Accessibility Floor): this visible "Changed"
          text label carries the meaning on its own; `code-map__node--changed`
          above only adds a border as reinforcement, exactly the same
          "text label + border reinforcement" split every other non-color-only
          treatment in this card already uses (Coverage Gap/staleness/the
          Actionable Notices above). `role="status"` mirrors that same
          precedent (e.g. `.code-map__node-staleness`). */}
      {isChanged && (
        <p className="code-map__node-changed-badge" role="status">
          Changed
        </p>
      )}
      {/* P4-2 phase 3c: a changed contract's dependent — its own marker, not
          colour alone: the ⧉ glyph plus visible text naming the contract. */}
      {affectedByContracts !== undefined && affectedByContracts.length > 0 && (
        <p className="code-map__node-contract-dependent">
          <span aria-hidden="true">⧉</span> Uses changed {formatContractNames(affectedByContracts)}
        </p>
      )}
      {/* Story 1.5 Phase 2: one-line summary / pending / coverage-gap — a
          Node's file being in the current index's coverage gap set (FR5)
          is a real, distinct signal from an ordinary "not generated yet"
          state, so it gets its own icon+text indicator rather than looking
          like a summary that just hasn't arrived (Boundaries &
          Constraints: "never a confident-looking placeholder", and the
          product's Accessibility Floor: "signal/trust states never
          color-only"). */}
      {summaryStatus === 'ready' && node.summary !== undefined && (
        <p className="code-map__node-summary">{node.summary}</p>
      )}
      {/* Story 1.8 (Phase 3): a `'ready'` Node's summary can still drift out
          of sync with its source — that's a different failure mode from
          Coverage Gap (no summary was ever possible) and Actionable Notices
          (no summary backend), so it gets its own icon (never `⚠`, already
          spoken for by those) and always renders alongside the summary text
          rather than replacing it or hiding behind hover/click (Boundaries
          & Constraints). Non-color-only (Accessibility Floor): the icon and
          exact copy carry the signal on their own.

          The `node.summary !== undefined` guard mirrors the summary
          paragraph's own condition just above (review finding, Low):
          `classifyNode` only ever returns `stale` alongside a defined
          `summary` today, but `CodeMapNode.summary` is independently
          optional in the type, so nothing enforces that pairing at the type
          level — without this guard, a future `classifyNode`/construction-
          site change could produce `stale: true` with no summary text
          rendered above it, leaving the staleness note floating with
          nothing for it to describe. */}
      {summaryStatus === 'ready' && node.summary !== undefined && node.stale === true && (
        <p className="code-map__node-staleness" role="status">
          <span aria-hidden="true">⏳</span> Summary may be stale — source changed since generation
        </p>
      )}
      {/* Story 1.6 (Phase 2): a `'pending'` Node that will genuinely never
          get a summary this session — either backend is unusable — renders
          the matching Actionable Notice instead of the ordinary "Summary
          pending…" text (Boundaries & Constraints: never a silent empty
          summary; UX-DR17: "cloud selected, no key" is the more specific
          message and takes priority when both technically apply — already
          resolved in App.tsx, so at most one of these two is ever true
          here). */}
      {summaryStatus === 'pending' && cloudSelectedNoKey && (
        <p className="code-map__node-summary code-map__node-summary--notice" role="status">
          <span aria-hidden="true">☁</span> Cloud is selected but has no working API key — add or
          replace it in Settings.
        </p>
      )}
      {summaryStatus === 'pending' && !cloudSelectedNoKey && noSummaryBackendAvailable && (
        <p className="code-map__node-summary code-map__node-summary--notice" role="status">
          <span aria-hidden="true">⚠</span> The local model is unavailable — check Settings.
        </p>
      )}
      {/* W-039: an attempt that failed says so, and why — never "pending"
          like a Node still queued. After the two backend notices above: an
          unusable backend is the cause to fix first. */}
      {summaryStatus === 'pending' && !cloudSelectedNoKey && !noSummaryBackendAvailable && node.summaryFailure !== undefined && (
        <p className="code-map__node-summary code-map__node-summary--failed" role="status">
          <span aria-hidden="true">⚠</span> No summary — {node.summaryFailure}
        </p>
      )}
      {summaryStatus === 'pending' && !cloudSelectedNoKey && !noSummaryBackendAvailable && node.summaryFailure === undefined && (
        <p className="code-map__node-summary code-map__node-summary--pending" role="status">
          Summary pending…
        </p>
      )}
      {/* W-033: a summary written before the file fell into the coverage
          gap is still shown, with the gap said beside it. */}
      {summaryStatus === 'coverage-gap' && node.summary !== undefined && (
        <p className="code-map__node-summary">{node.summary}</p>
      )}
      {summaryStatus === 'coverage-gap' && (
        <p className="code-map__node-summary code-map__node-summary--coverage-gap">
          <span aria-hidden="true">⚠</span>{' '}
          {node.summary !== undefined ? 'Coverage gap — this file is only partly indexed' : 'Coverage gap — no summary'}
        </p>
      )}
      {/* W-185: vendored code at the edge of the map — marked, never summarized. */}
      {summaryStatus === 'third-party' && (
        <p className="code-map__node-summary code-map__node-summary--third-party">
          <span aria-hidden="true">↗ </span>
          <span>Third-party implementation</span>
        </p>
      )}
      {/* P0-1 (2026-09-24): every risk-signal section this card can show is
          now rendered by the shared `NodeRiskSignalSections` the Node Detail
          panel also uses — extracted, never forked, so the two surfaces
          cannot drift in glyphs, labels, chip markup, ordering, caps or
          family-toggle handling. */}
      <NodeRiskSignalSections
        signals={node.riskSignals}
        toggles={{ showDeterministicSignals, showLlmJudgment, showIngestedFindings }}
      />
      {/* The affordance row (Story 1.4, + the Source pill added by P0-1 on
          2026-09-24): lightweight alternatives to precisely clicking a thin
          edge line, plus the Node's own one-action route to its source.
          The caller/callee pills stay hidden/inert entirely (not just
          visually) when the count is 0; the Source pill has no such
          condition — every Node has source to show — so the row itself is
          now unconditional rather than gated on any pill being relevant.

          `stopPropagation` on mousedown, click, AND keydown keeps these
          nested controls from also being read as an interaction with the
          Node card itself: without it on keydown too (review finding — a
          concrete bug, not just a style nit), pressing Enter/Space while a
          button is focused still bubbles the keydown up to the card's own
          `onKeyDown` above, firing `onActivate` (which since P0-1 opens
          Node Detail) at the same time as this pill's own action — the
          keydown that activates a native `<button>` propagates regardless
          of the button's own click response to it. Also initiating React
          Flow's own node-drag/selection handling is what the mousedown stop
          guards against. */}
      <div className="code-map__node-affordances">
        {/* P4-7e: Revealed's expand/collapse — the same three
            `stopPropagation` handlers as the pills below, so pressing it
            never also opens Node detail. No button at N = 0. */}
        {drill !== undefined && onDrill !== undefined && (
          <RevealDrillButton node={node} drill={drill} onDrill={onDrill} />
        )}
        {/* P2-4: each pill draws a 1-hop neighbour trace (origin + every
            neighbour in that direction + the edges between them) rather
            than jumping to the first neighbour only. */}
        <NodeNeighborPills
          node={node}
          callerCount={callerCount}
          calleeCount={calleeCount}
          onShowNeighbors={onShowNeighbors}
        />
        {/* P0-1 (2026-09-24): the Source pill. Activating the card itself
            now opens Node Detail (the IA row's "Node detail | Click/select
            any Node"), so source viewing gets its own affordance rather
            than losing its entry point — it stays exactly one action away,
            which is what the Interaction Primitives' "zero friction by
            design" trust mechanism actually rests on. Unconditional: every
            Node has a source range. Follows the caller/callee pattern
            above verbatim, all three `stopPropagation` handlers included
            — the `onKeyDown` one is load-bearing here, since without it
            Enter/Space on this pill would bubble to the card and open Node
            Detail at the same time as the source viewer. */}
        <button
          type="button"
          className="code-map__node-affordance code-map__node-affordance--source"
          aria-label={`Open source for ${node.name}`}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onOpenSource(node);
          }}
        >
          {'</>'} source
        </button>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/**
 * The lightweight cluster card (AD-2's "below the zoom/proximity threshold,
 * Nodes render as lightweight cluster representations"). Carries no
 * per-Node content — just how many real Nodes it stands in for — since a
 * cluster is a renderer-local spatial aggregate, not a Node in its own
 * right (Boundaries & Constraints: it MUST NOT get an identifier that flows
 * into any Graph Service call). Clicking or activating it expands it
 * client-side (`onExpand`) — never a Graph Service call.
 *
 * A cluster over `CLUSTER_EXPAND_MAX` Nodes zooms in instead of expanding
 * (see `expandCluster`) — the `--zoom` modifier and "zoom in" label give
 * that a visible cue (review finding: otherwise a click just moves the
 * camera with no explanation of why this one behaved differently from
 * every other cluster).
 *
 * P0-2b: Story 4.1's `riskCount` tint prop is gone. It only ever had a
 * non-zero value in Health Audit Mode, and that mode no longer renders a
 * canvas — so a cluster and a health tint can never coexist again. The
 * heat a user came for lives on the cluster-card grid instead
 * (`HealthAuditClusterGrid`).
 */
type CodeMapClusterFlowNode = FlowNode<
  {
    cluster: Cluster;
    onExpand: (cluster: Cluster) => void;
    /** P3-11: members that are changed Nodes (PR Review). `0` renders no changed marker. */
    changedCount: number;
    /** P4-2 phase 3c: members that depend on a changed contract (PR Review). Absent or `0`: no marker. */
    affectedCount?: number;
    /** W-020: members in the blast radius, beyond the changed ones (PR Review). Absent or `0`: no marker. */
    reachedCount?: number;
  },
  'codeMapCluster'
>;

/**
 * One collapsed community's card (`communityView.ts`). NOT an LOD cluster
 * (spatial, `codeMapCluster` above) and NOT a Health Audit cluster
 * (directory-grouped) — arc42.md §8 names all three. Its id is the
 * community's own, which is renderer-local and never reaches a Graph
 * Service call (AD-2).
 */
type CodeMapCommunityFlowNode = FlowNode<
  {
    card: CommunityCard;
    onToggle: (communityId: string, action: CommunityStep) => void;
  },
  'codeMapCommunity'
>;


/**
 * P0-2b: which of this component's mutually-exclusive surfaces are on, for a
 * given mode and a given "is there a real, showable map here" (`mapIsRenderable`).
 *
 * One record rather than three same-shaped predicates, because three
 * `(CodeMapMode, boolean) => boolean` functions are interchangeable at a call
 * site: the compiler cannot tell a canvas gate from a search gate, so swapping
 * one for another in the JSX type-checks and renders two surfaces at once. A
 * single mapping makes the WHOLE decision one value a test can pin
 * exhaustively, and each JSX gate a named property read.
 *
 * (What a test still cannot reach: which property each JSX block actually
 * reads. This repo's runner is `node --test` with no DOM — see `docs/agent.md`
 * — so the wiring itself is covered by the spec's manual checks, not here.)
 */
export interface CodeMapSurfaces {
  /** `<ReactFlow>` and the Back/Forward history toolbar that floats over it. */
  canvas: boolean;
  /** Health Audit Mode's cluster-card grid. Replaces the canvas; never renders beside one. */
  healthAuditGrid: boolean;
  /**
   * The Path Trace query input. On in every mode: "search is always
   * reachable, not mode-gated". W-016: a trace submitted from Health Audit
   * Mode runs there; only a FOUND route takes the user to Code Map Mode, where
   * the canvas draws it (FR-10) — see `resolvePathTraceSubmit`.
   */
  pathTraceInput: boolean;
  /**
   * W-016: the Path Trace OUTCOME surfaces that are not a route — the
   * no-path / "is a type" / error notices and the disambiguation candidate
   * list. On wherever the input is, Health Audit included: they answer the
   * search where it was typed, and a candidate click runs a trace that, once
   * found, shows its route on the map.
   */
  pathTraceOutcome: boolean;
  /**
   * The Path Trace ROUTE surfaces — the found route's step list and P2-4's
   * neighbour-trace panel.
   *
   * Tied to `canvas`, NOT to `pathTraceInput`, and that is deliberate: each
   * describes or acts on a route drawn across the canvas (a step row
   * re-centres it), so offering them with no canvas mounted is offering a
   * control for something that is not there. Nothing resets `pathTrace` on a
   * mode change, so a user who traces and then switches to Health Audit
   * really would otherwise be left holding a live, clickable route list over
   * a grid.
   */
  pathTraceResult: boolean;
}

/**
 * P1-5 + P1-6: "there is a real, showable map here" — a loaded fetch with at
 * least one Node. Deliberately says nothing about PR Review's diff-scope
 * notices: those explain a PR Review result and render ABOVE the map, so they
 * never take the canvas, the Back/Forward history or Path Trace away with
 * them. Only a fetch error or an empty map (their own notices, no canvas to
 * draw a route on) make this false.
 */
export function hasShowableMap(fetchState: FetchState): boolean {
  return fetchState.status === 'ready' && fetchState.nodes.length > 0;
}

/**
 * P0-2b: the asymmetry at the heart of this spec, resolved in one place so it
 * cannot be collapsed back by accident.
 *
 * `mapIsRenderable` is the single "there is a real, showable map here"
 * derivation three JSX gates used to share verbatim. Health Audit Mode splits
 * it, because it renders a DIFFERENT SURFACE rather than a variant of the
 * canvas: the canvas and its history toolbar go, the cluster-card grid takes
 * their place, and the Path Trace INPUT stays while its RESULT surfaces follow
 * the canvas.
 *
 * Do not "simplify" this back into one flag: `canvas` and `healthAuditGrid`
 * are opposites, `pathTraceInput` deliberately agrees with neither, and that
 * disagreement is the whole decision this spec makes.
 */
export function resolveCodeMapSurfaces(mode: CodeMapMode, mapIsRenderable: boolean): CodeMapSurfaces {
  const canvas = mapIsRenderable && mode !== 'healthAudit';
  return {
    canvas,
    healthAuditGrid: mapIsRenderable && mode === 'healthAudit',
    pathTraceInput: mapIsRenderable,
    pathTraceOutcome: mapIsRenderable,
    pathTraceResult: canvas,
  };
}

/** What `CodeMap` renders for the current mode, fetch and PR Review diff scope. */
export interface PrReviewView {
  /**
   * The diff-scope Actionable Notice to show above the map, or `null` for
   * none. Non-null only in PR Review Mode, with a showable map, for one of
   * the three `DiffScopeNoticeStatus` results.
   */
  noticeStatus: DiffScopeNoticeStatus | null;
  /**
   * P4-2 phase 3a: changed files whose only change is folded top-level code,
   * for the "Changed: top-level code in …" notice. Non-empty only in PR
   * Review Mode, with a showable map, for a resolved diff scope that has any.
   */
  topLevelFiles: readonly TopLevelChangedFile[];
  /**
   * P4-2 phase 3c: the changed contracts (folded types the diff changed),
   * for the "Contract changed: … → N dependents" lines. Same gating as
   * `topLevelFiles`.
   */
  changedContracts: readonly ChangedContract[];
  /**
   * P4-2 phase 3c: the changed contracts were found without line ranges
   * (`CHANGED_CONTRACTS_APPROXIMATE_NOTE`).
   */
  changedContractsApproximate: boolean;
  /**
   * P4-4 phase 3b: what the resolved diff changed in other sections of the
   * same repository, for the "changed elsewhere" line. Same gating as
   * `topLevelFiles`, and only for a section map — never in `all`.
   */
  changedInOtherSections: readonly SectionChangeCount[];
  /**
   * P4-3a: the changed-Node metrics table below the canvas, or `null` for
   * none. Non-null only in PR Review Mode, with a showable map, for a
   * resolved diff scope with at least one row — never an empty table.
   * P4-3c: with the blast radius's affected rows at the stepper's depth.
   * P4-3g: the gate is "at least one row OR at least one changed contract",
   * so a contract-only diff shows its contract rows, never an empty table.
   */
  metricsTable: PrReviewMetricsTableProps | null;
  /** Which surfaces are on — see `CodeMapSurfaces`. */
  surfaces: CodeMapSurfaces;
}

const NO_TOP_LEVEL_FILES: readonly TopLevelChangedFile[] = [];
const NO_SECTION_CHANGES: readonly SectionChangeCount[] = [];
const NO_CHANGED_CONTRACTS: readonly ChangedContract[] = [];

/**
 * P1-5 + P1-6: the one derivation `CodeMap` reads for "is there a PR Review
 * notice" and "which surfaces are on", kept together so the invariant between
 * them is pinned in one place: a diff-scope notice is an ANNOTATION on the
 * map, not a replacement for it. The notice status is not an input to
 * `surfaces` — with a showable map, PR Review keeps its canvas (and the
 * Back/Forward history over it), the Path Trace input and the Path Trace
 * results whatever the diff scope reports, so a benign "no changes" never
 * looks like the project was lost and search stays reachable.
 *
 * Without a showable map (loading, fetch error, empty map) there is no notice
 * either: those states have their own, more fundamental notice and no canvas.
 * `diffScopeState` survives a mode switch, so the notice is also gated on
 * `mode` — a `'no-changes'` left over from PR Review shows nothing in Code
 * Map Mode.
 *
 * P4-3c: `blastRadiusState` and `blastRadiusDepth` add the affected rows —
 * `hopDistances` sliced at the stepper's depth, locally, never a new IPC
 * call. A loading blast radius keeps the changed rows and says so in the
 * table's caption; an error, or nothing reachable, keeps the changed rows
 * only. Both survive a mode switch, as `diffScopeState` does.
 */
export function resolvePrReviewView(
  mode: CodeMapMode,
  fetchState: FetchState,
  diffScopeState: DiffScopeState,
  blastRadiusState: BlastRadiusState,
  blastRadiusDepth: number,
): PrReviewView {
  const showable = hasShowableMap(fetchState);
  const noticeStatus =
    mode === 'prReview' &&
    showable &&
    (diffScopeState.status === 'no-changes' ||
      diffScopeState.status === 'not-a-git-repo' ||
      diffScopeState.status === 'no-base-ref-resolvable')
      ? diffScopeState.status
      : null;
  const resolved = mode === 'prReview' && showable && diffScopeState.status === 'resolved' ? diffScopeState : null;
  const metricRows =
    resolved !== null && fetchState.status === 'ready'
      ? buildPrReviewMetricRows(
          fetchState.nodes,
          resolved.nodeIds,
          blastRadiusState.status === 'resolved' ? blastRadiusState.hopDistances : null,
          blastRadiusDepth,
        )
      : null;
  const changedContracts = resolved?.changedContracts ?? NO_CHANGED_CONTRACTS;
  const changedContractsApproximate = resolved?.changedContractsApproximate === true;
  const inSection = fetchState.status === 'ready' && (fetchState.section ?? null) !== null;
  return {
    noticeStatus,
    topLevelFiles: resolved?.topLevelFiles ?? NO_TOP_LEVEL_FILES,
    changedContracts,
    changedContractsApproximate,
    changedInOtherSections: (inSection ? resolved?.changedInOtherSections : undefined) ?? NO_SECTION_CHANGES,
    // P4-3g: the contracts come from the same resolved scope only — a
    // non-resolved state's leftover data never opens the table.
    metricsTable:
      metricRows !== null && (metricRows.rows.length > 0 || changedContracts.length > 0)
        ? { ...metricRows, blastRadiusStatus: blastRadiusState.status, changedContracts, changedContractsApproximate }
        : null,
    surfaces: resolveCodeMapSurfaces(mode, showable),
  };
}

/**
 * W-171: below this canvas size the floating map controls (signal toggles,
 * legend, view toggle and its notice) fold behind one "Map controls" button.
 * Open, the panel is about 220 px wide and 300 px tall; on a canvas under
 * 800 × 360 it covered most of the map and the Path Trace call tree.
 */
export const MAP_CONTROLS_FOLD_BELOW = { width: 800, height: 360 } as const;

/** Whether the map controls fold on a canvas of `size`. An unmeasured canvas (0 × 0) does not fold. */
export function mapControlsFold(size: { width: number; height: number }): boolean {
  if (size.width <= 0 || size.height <= 0) {
    return false;
  }
  return size.width < MAP_CONTROLS_FOLD_BELOW.width || size.height < MAP_CONTROLS_FOLD_BELOW.height;
}

/**
 * P4-3a: the canvas's height — `.code-map` minus the metrics table's band
 * (`--code-map-table-height`, 0 without the table), so nothing floats over
 * the table and the canvas resizes when the table appears or goes.
 */
export const CODE_MAP_CANVAS_HEIGHT = 'calc(100% - var(--code-map-table-height))';

/**
 * P4-3a review: the element that both HAS the canvas's size and is MEASURED
 * for it — `canvasRef` goes on the same div whose height is
 * `CODE_MAP_CANVAS_HEIGHT`, so the ResizeObserver behind route fits, the
 * initial fit, LOD bounds and zoom-to-reveal reads the canvas, never
 * `.code-map` (taller by the table). Hookless, so a test pins the pairing.
 */
export function CodeMapCanvasFrame({
  canvasRef,
  children,
  onKeyDown,
}: {
  canvasRef: (element: HTMLDivElement | null) => void;
  children: ReactNode;
  /** Keys a card did not handle itself bubble to here — the collapsed community view's `−`. */
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    // Review round 1: `tabIndex={-1}` — the fallback focus target after a
    // cross-section switch whose card never renders (`cardFocusStep`).
    <div
      className="code-map__canvas"
      ref={canvasRef}
      style={{ height: CODE_MAP_CANVAS_HEIGHT }}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}


/** P4-2 phase 3a: how many files the top-level-change notice names before "+N more". */
export const TOP_LEVEL_CHANGE_FILES_SHOWN = 3;

/**
 * P4-2 phase 3a: the top-level-change notice's parts — "Changed: top-level
 * code in x.ts, y.ts", naming up to `TOP_LEVEL_CHANGE_FILES_SHOWN` files,
 * the rest behind "+N more". `null` for no files: there is nothing to say.
 */
export function formatTopLevelChangeNotice<T>(
  files: readonly T[],
): { lead: string; shown: readonly T[]; rest: readonly T[] } | null {
  if (files.length === 0) {
    return null;
  }
  return {
    lead: 'Changed: top-level code in ',
    shown: files.slice(0, TOP_LEVEL_CHANGE_FILES_SHOWN),
    rest: files.slice(TOP_LEVEL_CHANGE_FILES_SHOWN),
  };
}

/**
 * P4-2 phase 3a: the PR Review status line's count — "3 changed Nodes", or
 * for a diff whose top-level-only files changed too, "0 changed Nodes · top-
 * level code changed in 1 file", so a top-level-only diff never reads as a
 * bare "0 changed Nodes".
 */
export function formatDiffScopeChangeCount(nodeCount: number, topLevelFileCount: number, contractCount = 0): string {
  const parts: string[] = [];
  // P4-2 phase 3c: changed contracts lead, and with any, a zero Node count is
  // left out — a type-only diff reads "1 contract changed", never as a bare
  // "0 changed Nodes".
  if (contractCount > 0) {
    parts.push(`${contractCount} contract${contractCount === 1 ? '' : 's'} changed`);
  }
  if (nodeCount > 0 || contractCount === 0) {
    parts.push(`${nodeCount} changed Node${nodeCount === 1 ? '' : 's'}`);
  }
  if (topLevelFileCount > 0) {
    parts.push(`top-level code changed in ${topLevelFileCount} file${topLevelFileCount === 1 ? '' : 's'}`);
  }
  return parts.join(' · ');
}

/** P4-4 phase 3b: one other section's "changed elsewhere" entry — its counts, its section, and the line both make. */
export interface ChangedElsewhereEntry {
  section: string;
  /** "3 changed Nodes", "1 contract changed · top-level code changed in 2 files" — zero counts left out. */
  counts: string;
  /** "api/: 3 changed Nodes" — the section first, then its counts (review round 1). */
  text: string;
}

/**
 * P4-4 phase 3b: PR Review's "changed elsewhere" line, from a resolved
 * section diff's `changedInOtherSections` (P4-4g; founder decision
 * 2026-10-03: changed Nodes, changed contracts and top-level-only files, for
 * other sections in the same git repository only). One entry per section,
 * in the field's order, section first: "api/: 1 changed Node · 1 contract
 * changed · top-level code changed in 1 file" — each with its own "Switch to
 * api". A 0 count is left out, and an entry with none is dropped. Every
 * number is the field's own. `null` for an absent or empty list.
 */
export function changedElsewhereLine(
  changedInOtherSections: readonly SectionChangeCount[] | undefined,
): ChangedElsewhereEntry[] | null {
  const entries: ChangedElsewhereEntry[] = [];
  for (const entry of changedInOtherSections ?? []) {
    const parts: string[] = [];
    if (entry.changedNodes > 0) {
      parts.push(formatCount(entry.changedNodes, 'changed Node', 'changed Nodes'));
    }
    if (entry.changedContracts > 0) {
      parts.push(`${formatCount(entry.changedContracts, 'contract', 'contracts')} changed`);
    }
    if (entry.topLevelFiles > 0) {
      parts.push(`top-level code changed in ${formatCount(entry.topLevelFiles, 'file', 'files')}`);
    }
    if (parts.length > 0) {
      const counts = parts.join(' · ');
      entries.push({ section: entry.section, counts, text: `${entry.section}/: ${counts}` });
    }
  }
  return entries.length > 0 ? entries : null;
}



/**
 * P4-4 phase 3b: the "changed elsewhere" line under PR Review's change count
 * — "api/: 3 changed Nodes — Switch to api", one row per other section.
 * Informational: no ✓/⚠︎ Actionable Notice icon. Each button goes through
 * the Section bar's own switch (`onSwitchSection`, App's full reset and
 * announcements); the mode stays PR Review. While the Graph Service isn't
 * live the buttons are `aria-disabled` with the Section bar's hint. Nothing
 * for no entries. MUST STAY HOOKLESS.
 */
export function ChangedElsewhereLine({
  changedInOtherSections,
  onSwitchSection,
  graphServiceAvailable,
}: {
  changedInOtherSections: readonly SectionChangeCount[];
  onSwitchSection: (section: string) => void;
  graphServiceAvailable: boolean;
}) {
  const entries = changedElsewhereLine(changedInOtherSections);
  if (entries === null) {
    return null;
  }
  return (
    <>
      <ul className="code-map__changed-elsewhere" aria-label="Changed in other sections">
        {entries.map((entry) => (
          <li key={entry.section}>
            <code>{entry.section}/</code>: {entry.counts} —{' '}
            <button
              type="button"
              {...sectionSwitchButtonProps(graphServiceAvailable, CHANGED_ELSEWHERE_HINT_ID, () =>
                onSwitchSection(entry.section),
              )}
            >
              Switch to <code>{entry.section}</code>
            </button>
          </li>
        ))}
      </ul>
      {!graphServiceAvailable && (
        <span id={CHANGED_ELSEWHERE_HINT_ID} className="code-map__switch-hint">
          {SECTION_SWITCH_UNAVAILABLE_HINT}
        </span>
      )}
    </>
  );
}

/**
 * P4-4 phase 3b: what PR Review's change-count status line adds, for a
 * screen reader, about other sections — " Also changed in api/: 3 changed
 * Nodes." (several: "…; in docs/: …") — or `''` for none. The visible line
 * (`ChangedElsewhereLine`) sits outside the live region, so its buttons are
 * never read out on resolve.
 */
export function changedElsewhereAnnouncement(changedInOtherSections: readonly SectionChangeCount[]): string {
  const entries = changedElsewhereLine(changedInOtherSections);
  return entries === null
    ? ''
    : ` Also changed ${entries.map((entry) => `in ${entry.section}/: ${entry.counts}`).join('; ')}.`;
}


/** P4-4 review round 1: the ids of the two switch surfaces' unavailable hints. */
export const CHANGED_ELSEWHERE_HINT_ID = 'code-map-changed-elsewhere-hint';

/**
 * A rendered card's highlight classes: the Path Trace highlight (Story 1.9),
 * the blast radius's affected treatment (Story 3.2), and — P4-2 phase 3c —
 * `code-map__contract-dependent` for a changed contract's dependent (its
 * own class; the card also carries a ⧉ marker and an accessible-name
 * suffix, so it is never colour alone). Any can apply at once. `null` for
 * none. Pure.
 */
export function nodeHighlightClassName(
  id: string,
  pathHighlightNodeIds: ReadonlySet<string>,
  blastRadiusNodeIds: ReadonlySet<string>,
  contractDependentIds: { has(id: string): boolean },
): string | null {
  const classNames: string[] = [];
  if (pathHighlightNodeIds.has(id)) {
    classNames.push('code-map__path-highlight');
  }
  if (blastRadiusNodeIds.has(id)) {
    classNames.push('code-map__blast-radius-highlight');
  }
  if (contractDependentIds.has(id)) {
    classNames.push('code-map__contract-dependent');
  }
  return classNames.length > 0 ? classNames.join(' ') : null;
}

/** P4-2 phase 3c: how many changed-contract lines PR Review shows before "+N more". */
export const CHANGED_CONTRACTS_SHOWN = 5;


/**
 * P4-2 phase 3c: the map Nodes PR Review marks as affected by the changed
 * contracts — every contract's real dependents (`dependentIds`, from
 * `USAGE` edges only), each with the names of the contracts it uses, less
 * the changed Nodes themselves, which keep the changed treatment. Pure.
 */
export function contractDependents(
  contracts: readonly ChangedContract[],
  changedNodeIds: ReadonlySet<string>,
): ReadonlyMap<string, readonly string[]> {
  if (contracts.length === 0) {
    return NO_CONTRACT_DEPENDENTS;
  }
  const byNode = new Map<string, string[]>();
  for (const contract of contracts) {
    for (const id of contract.dependentIds) {
      if (changedNodeIds.has(id)) {
        continue;
      }
      const names = byNode.get(id) ?? [];
      if (!names.includes(contract.name)) {
        names.push(contract.name);
      }
      byNode.set(id, names);
    }
  }
  return byNode;
}

/**
 * P4-2 phase 3a: `DiffScopeResult` → `DiffScopeState`, as `CodeMap`'s
 * diff-scope request stores it (a resolved `nodeIds` becomes a `Set`, and
 * `topLevelFiles` is always present). Hookless, so it's testable.
 */
export function diffScopeStateFromResult(result: Exclude<DiffScopeResult, UnknownSectionResult>): DiffScopeState {
  switch (result.status) {
    case 'resolved':
      return {
        status: 'resolved',
        resolvedBaseRef: result.resolvedBaseRef,
        nodeIds: new Set(result.nodeIds),
        topLevelFiles: result.topLevelFiles ?? NO_TOP_LEVEL_FILES,
        changedContracts: result.changedContracts ?? NO_CHANGED_CONTRACTS,
        changedContractsApproximate: result.changedContractsApproximate === true,
        ...(result.changedInOtherSections !== undefined && result.changedInOtherSections.length > 0
          ? { changedInOtherSections: result.changedInOtherSections }
          : {}),
      };
    case 'error':
      return { status: 'error', message: result.message };
    default:
      return { status: result.status };
  }
}

/** P4-2 phase 3a: where a top-level-only changed file opens in the source viewer — its folded top-level code's range. */
export function topLevelFileSourceTarget(file: TopLevelChangedFile): SourceTarget {
  return { file: file.file, startLine: file.startLine, endLine: file.endLine, label: `${file.file} (top-level)` };
}

function TopLevelFileButton({
  file,
  onOpenFile,
}: {
  file: TopLevelChangedFile;
  onOpenFile: (target: SourceTarget) => void;
}) {
  return (
    <button
      type="button"
      className="code-map__link-button"
      onClick={() => onOpenFile(topLevelFileSourceTarget(file))}
      aria-label={`Open the top-level code of ${file.file}`}
    >
      <code>{file.file}</code>
    </button>
  );
}

function topLevelFileButtons(files: readonly TopLevelChangedFile[], onOpenFile: (target: SourceTarget) => void) {
  return files.map((file, index) => (
    <Fragment key={file.file}>
      {index > 0 && ', '}
      <TopLevelFileButton file={file} onOpenFile={onOpenFile} />
    </Fragment>
  ));
}


/**
 * P1-5 + P1-6: the id of the PR Review notice's live region, which the
 * base-ref input names in `aria-describedby`. A module-scope constant rather
 * than a `useId`, so `PrReviewDiffScopeNoticeRegion` stays hookless (the same
 * convention `HealthAuditClusterGrid` follows); `CodeMap` mounts once.
 */
export const PR_REVIEW_NOTICE_ID = 'code-map-pr-review-notice';

/**
 * P1-5 + P1-6: the diff-scope Actionable Notice's sentence, or nothing for a
 * `null` status. MUST STAY HOOKLESS: `CodeMap.prReviewNotice.test.ts` calls
 * it directly, with no renderer.
 */
export function PrReviewDiffScopeNotice({ status }: { status: DiffScopeNoticeStatus | null }) {
  if (status === null) {
    return null;
  }
  return <ActionableNotice tone={DIFF_SCOPE_NOTICE_TONES[status]}>{formatDiffScopeNotice(status)}</ActionableNotice>;
}

/**
 * P1-5 + P1-6: the notice's `role="status"` live region. Always mounted
 * inside the PR Review block, with only its content changing — a live region
 * that appears together with its text is often not announced. The notice
 * inside it is gated on `status`. MUST STAY HOOKLESS, same as
 * `PrReviewDiffScopeNotice`.
 */
export function PrReviewDiffScopeNoticeRegion({
  status,
  topLevelFiles = NO_TOP_LEVEL_FILES,
  onOpenFile = () => {},
  changedContracts = NO_CHANGED_CONTRACTS,
  changedContractsApproximate = false,
  onOpenType = () => {},
}: {
  status: DiffScopeNoticeStatus | null;
  /** P4-2 phase 3a: see `PrReviewView.topLevelFiles`. */
  topLevelFiles?: readonly TopLevelChangedFile[];
  /** P4-2 phase 3a: opens a top-level-only changed file in the source viewer. */
  onOpenFile?: (target: SourceTarget) => void;
  /** P4-2 phase 3c: see `PrReviewView.changedContracts`. */
  changedContracts?: readonly ChangedContract[];
  /** P4-2 phase 3c: see `PrReviewView.changedContractsApproximate`. */
  changedContractsApproximate?: boolean;
  /** P4-2 phase 3c: opens a changed contract's type detail, by its id. */
  onOpenType?: (id: string) => void;
}) {
  const topLevel = formatTopLevelChangeNotice(topLevelFiles);
  const summary = formatChangedContractsSummary(changedContracts.length, changedContractsApproximate);
  // P4-2 phase 3c: the live region announces only a one-line contract
  // summary; the interactive contract lines sit beside it, outside it, so a
  // screen reader isn't read every button whenever the scope resolves.
  return [
    <div key="live" id={PR_REVIEW_NOTICE_ID} className="code-map__pr-review-notice-region" role="status">
      {status !== null && <PrReviewDiffScopeNotice status={status} />}
      {summary !== null && <span className="visually-hidden">{summary}</span>}
      {topLevel !== null && (
        <ActionableNotice tone="info">
          {topLevel.lead}
          {topLevelFileButtons(topLevel.shown, onOpenFile)}
          {topLevel.rest.length === 0 && '.'}
        </ActionableNotice>
      )}
      {topLevel !== null && topLevel.rest.length > 0 && (
        <details className="code-map__more">
          <summary>+{topLevel.rest.length} more</summary>
          <p className="code-map__more-list">{topLevelFileButtons(topLevel.rest, onOpenFile)}</p>
        </details>
      )}
    </div>,
    changedContracts.length > 0 && (
      <ChangedContractList
        key="contracts"
        contracts={changedContracts}
        approximate={changedContractsApproximate}
        onOpenType={onOpenType}
      />
    ),
  ];
}

/**
 * P4-2 phase 3c: the live region's one-line contract summary — "2 contracts
 * changed." (with the approximate note when it applies) — or `null` for none.
 */
export function formatChangedContractsSummary(count: number, approximate: boolean): string | null {
  if (count === 0) {
    return null;
  }
  const lead = `${count} contract${count === 1 ? '' : 's'} changed`;
  return approximate ? `${lead} (${CHANGED_CONTRACTS_APPROXIMATE_NOTE}).` : `${lead}.`;
}

/**
 * P4-2 phase 3c: one line per changed contract, "Contract changed:
 * CodeMapNode → 59 dependents", up to `CHANGED_CONTRACTS_SHOWN`, then "+N
 * more"; each name opens the type detail. Outside the live region. MUST
 * STAY HOOKLESS.
 */
export function ChangedContractList({
  contracts,
  approximate,
  onOpenType,
}: {
  contracts: readonly ChangedContract[];
  approximate: boolean;
  onOpenType: (id: string) => void;
}) {
  const shown = contracts.slice(0, CHANGED_CONTRACTS_SHOWN);
  const more = contracts.slice(CHANGED_CONTRACTS_SHOWN);
  return (
    <div className="code-map__changed-contracts" role="group" aria-label="Changed contracts">
      {approximate && (
        <ActionableNotice tone="warning">Changed contracts are {CHANGED_CONTRACTS_APPROXIMATE_NOTE}.</ActionableNotice>
      )}
      {shown.map((contract) => (
        <ActionableNotice key={contract.id} tone="info">
          Contract changed: <ChangedContractButton contract={contract} onOpenType={onOpenType} /> →{' '}
          {formatContractDependents(contract)}
        </ActionableNotice>
      ))}
      {more.length > 0 && (
        <details className="code-map__more">
          <summary>+{more.length} more</summary>
          <p className="code-map__more-list">
            {more.map((contract, index) => (
              <Fragment key={contract.id}>
                {index > 0 && ', '}
                <ChangedContractButton contract={contract} onOpenType={onOpenType} /> (
                {formatContractDependents(contract)})
              </Fragment>
            ))}
          </p>
        </details>
      )}
    </div>
  );
}

/**
 * PR Review's blast-radius line — "Blast radius: 1,204 Nodes within 2 hops."
 * FIX-3: the shared count formatter, and "2 hops" (was "2-hops") to match
 * `formatDeterministicSignalLabel`'s wording.
 */
export function blastRadiusSummary(nodeCount: number, depth: number): string {
  return `Blast radius: ${formatCount(nodeCount, 'Node', 'Nodes')} within ${formatCount(depth, 'hop', 'hops')}.`;
}

/**
 * P0-5: PR Review's initial Blast Radius stepper depth for a resolved result
 * whose farthest Node is `maxDepth` hops away — `BLAST_RADIUS_DEFAULT_HOPS`
 * (the badge's own bound), clamped into the stepper's range `[1, maxDepth]`
 * so a scope whose farthest Node is 1 hop away shows "1-hop", never a depth
 * that doesn't exist. A `maxDepth` of 0 (nothing reachable; the stepper is
 * not rendered) still yields 1, the stepper's floor; so does a non-finite
 * `maxDepth` (`NaN`/`Infinity`), and a fractional one is floored first.
 */
export function initialBlastRadiusDepth(maxDepth: number): number {
  if (!Number.isFinite(maxDepth)) {
    return 1;
  }
  return Math.max(1, Math.min(BLAST_RADIUS_DEFAULT_HOPS, Math.floor(maxDepth)));
}

/**
 * P0-2b, reshaped by W-016: what a Path Trace submit does. A trace submitted
 * from Health Audit Mode used to request Code Map Mode FIRST, so an
 * ambiguous / no-path / error outcome threw the user off the grid they were
 * reading. Now the trace runs where the user is, and `onFound` says what a
 * found route does: `fit` it on the canvas already showing, or `showOnMap` —
 * switch to Code Map Mode and fit it once that canvas has mounted (the
 * deferred reveal in `CodeMap`). Anything that is not a route is answered
 * beside the search, on the grid.
 *
 * `handlePathTraceSubmit` is a dumb interpreter of this list — it decides
 * nothing itself. That is the point: the previous version of this logic lived
 * entirely inside the handler, so its test could only re-transcribe it and
 * assert the transcription (the self-referential-assertion failure mode P0-2a's
 * review round 1 had to fix once already).
 *
 * The trimmed-empty rejection lives here too, and returns NO effects at all:
 * `traceCallPath`'s substring tier (`name.includes('')`) is vacuously true, so
 * an empty query would match every Node — and an empty submit must not move
 * the user off the surface they are reading either.
 */
/**
 * W-017: the polite status when a route found from Health Audit replaces the
 * grid with the map — what was found, and where it now is.
 */
export function routeShownAnnouncementText(path: readonly string[], nameOf: (id: string) => string): string {
  const first = path[0];
  const last = path[path.length - 1];
  if (first === undefined || last === undefined) {
    return 'Path found — showing the route on the Code Map.';
  }
  const count = `${path.length} ${path.length === 1 ? 'Node' : 'Nodes'}`;
  return path.length === 1
    ? `Path found — showing the route on the Code Map: ${count}, ${nameOf(first)}.`
    : `Path found — showing the route on the Code Map: ${count}, from ${nameOf(first)} to ${nameOf(last)}.`;
}

export type PathTraceSubmitEffect = {
  readonly kind: 'runPathTrace';
  readonly query: string;
  readonly onFound: 'fit' | 'showOnMap';
};

export function resolvePathTraceSubmit(
  mode: CodeMapMode,
  rawQuery: string,
): PathTraceSubmitEffect[] {
  const query = rawQuery.trim();
  if (query.length === 0) {
    return [];
  }
  return [{ kind: 'runPathTrace', query, onFound: mode === 'healthAudit' ? 'showOnMap' : 'fit' }];
}


/**
 * P1-2: the Node Detail panel's per-Node summary action, worded for the
 * Node's state — "Regenerate" for a `'ready'` Node, "Generate summary" for a
 * `'pending'` one (a Node whose generation failed stays `'pending'` all
 * session, so this is its only retry), and `null` for `'coverage-gap'`,
 * which the service rejects outright. Both labels run through the same
 * `regenerateNode` IPC. `busyLabel` is the in-flight button text.
 */
export function nodeDetailSummaryAction(
  summaryStatus: SummaryStatus,
): { label: string; busyLabel: string } | null {
  switch (summaryStatus) {
    case 'ready':
      return { label: 'Regenerate', busyLabel: 'Regenerating…' };
    case 'pending':
      return { label: 'Generate summary', busyLabel: 'Generating…' };
    case 'coverage-gap':
    case 'third-party':
      return null;
    default: {
      // Exhaustive: a new `SummaryStatus` member fails to compile here. At
      // runtime an unknown value arriving over IPC offers no action.
      const unknownStatus: never = summaryStatus;
      void unknownStatus;
      return null;
    }
  }
}



/**
 * P2-12: the muted suffix after a Node's name in the Node Detail head — `()`
 * for a callable (`Function`) Node, nothing for a Type, Interface or Module.
 */
export function nodeNameSuffix(kind: CodeMapNode['kind']): string {
  switch (kind) {
    case 'Function':
      return '()';
    case 'Interface':
    case 'Type':
    case 'Module':
      return '';
    default: {
      // Exhaustive: a new `CodeMapNodeKind` member fails to compile here. At
      // runtime an unknown kind arriving over IPC gets no suffix.
      const unknownKind: never = kind;
      void unknownKind;
      return '';
    }
  }
}

/**
 * P2-12: the Node Detail head — module line, name (+ muted `()` for a
 * Function) and the "[esc] close" button. Hookless so
 * `CodeMap.nodeDetail.test.ts` can render it as a plain function.
 *
 * The `()` sits outside the truncating name span so a long name never
 * ellipsizes it away; both truncating lines carry their full text as
 * `title`. The close button's accessible name is its visible text plus a
 * visually hidden " Node detail" (label-in-name, as Settings' close).
 */
export function NodeDetailHead({
  node,
  onClose,
  sharedNameFile = null,
}: {
  node: CodeMapNode;
  onClose: () => void;
  /** W-109: the Node's file, when another Node on the map has its name — shown instead of the folder. */
  sharedNameFile?: string | null;
}) {
  const moduleLine = sharedNameFile ?? nodeModuleLine(node.file);
  const suffix = nodeNameSuffix(node.kind);
  // W-184: `Type.method` for a method; the map card keeps the bare name.
  const name = nodeDisplayName(node);
  return (
    <div className="code-map__node-detail-head">
      <div className="code-map__node-detail-title">
        {moduleLine !== null && (
          <div className="code-map__node-detail-module" title={moduleLine}>
            {moduleLine}
          </div>
        )}
        <code className="code-map__node-detail-name">
          <span className="code-map__node-detail-name-text" title={name}>
            {name}
          </span>
          {suffix !== '' && <span className="code-map__node-detail-paren">{suffix}</span>}
        </code>
      </div>
      <button type="button" className="code-map__node-detail-close" onClick={onClose}>
        [esc] close<span className="visually-hidden"> Node detail</span>
      </button>
    </div>
  );
}



/**
 * P3-11: a cluster card's accessible name. A cluster holding changed Nodes
 * (PR Review) appends ", N changed" so the marker is never colour-only.
 */
export function clusterAriaLabel(
  nodeCount: number,
  willZoomInsteadOfExpand: boolean,
  changedCount: number,
  affectedCount = 0,
  reachedCount = 0,
): string {
  const base = willZoomInsteadOfExpand
    ? `Cluster of ${formatCount(nodeCount, 'Node', 'Nodes')}, too many to expand — zoom in`
    : `Cluster of ${formatCount(nodeCount, 'Node', 'Nodes')}, expand`;
  const changed = changedCount > 0 ? `${base}, ${formatCountNumber(changedCount)} changed` : base;
  // W-020: members the blast radius reaches beyond the changed ones.
  const reached = reachedCount > 0 ? `${changed}, ${formatCountNumber(reachedCount)} in the blast radius` : changed;
  // P4-2 phase 3c: members that depend on a changed contract.
  return affectedCount > 0 ? `${reached}, ${formatCountNumber(affectedCount)} affected by changed contracts` : reached;
}

export function CodeMapClusterCard({ data }: NodeProps<CodeMapClusterFlowNode>) {
  const { cluster, onExpand, changedCount, affectedCount = 0, reachedCount = 0 } = data;
  const willZoomInsteadOfExpand = cluster.nodeIds.length > CLUSTER_EXPAND_MAX;
  const classNames = ['code-map__cluster'];
  if (willZoomInsteadOfExpand) {
    classNames.push('code-map__cluster--zoom');
  }
  if (changedCount > 0) {
    classNames.push('code-map__cluster--changed');
  }
  if (affectedCount > 0) {
    classNames.push('code-map__cluster--contract-dependent');
  }
  if (reachedCount > 0) {
    classNames.push('code-map__cluster--blast-radius');
  }
  return (
    <div
      className={classNames.join(' ')}
      tabIndex={0}
      role="button"
      aria-label={clusterAriaLabel(cluster.nodeIds.length, willZoomInsteadOfExpand, changedCount, affectedCount, reachedCount)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onExpand(cluster);
        }
      }}
    >
      <Handle type="target" position={Position.Left} />
      <span className="code-map__cluster-count">{cluster.nodeIds.length}</span>
      <span className="code-map__cluster-label">{willZoomInsteadOfExpand ? 'zoom in' : 'nodes'}</span>
      {changedCount > 0 && (
        <span className="code-map__cluster-changed" aria-hidden="true">
          {formatCountNumber(changedCount)} changed
        </span>
      )}
      {reachedCount > 0 && (
        <span className="code-map__cluster-reached" aria-hidden="true">
          {formatCountNumber(reachedCount)} in blast radius
        </span>
      )}
      {affectedCount > 0 && (
        <span className="code-map__cluster-affected" aria-hidden="true">
          ⧉ {formatCountNumber(affectedCount)} affected
        </span>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/**
 * A collapsed community's card: what the call graph grouped, named by the
 * community's own most-called member, with its Node count and its cohesion
 * as the real counts it comes from (never a derived percentage — the
 * discipline that kept a fabricated "74% gap" off the Health Audit row).
 * Activating it, or `+`, opens the community to its Nodes.
 *
 * MUST STAY HOOKLESS (rendered in tests).
 */
export function CodeMapCommunityCard({ data }: Pick<NodeProps<CodeMapCommunityFlowNode>, 'data'>) {
  const { card, onToggle } = data;
  const outside = communityCardOutsideText(card.externalEdges);
  return (
    <div
      className="code-map__community"
      tabIndex={0}
      role="button"
      aria-expanded={false}
      aria-label={communityCardAriaLabel(card)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onToggle(card.id, 'expand');
          return;
        }
        // `+`/`=` expands and `−`/`-` says it is already collapsed — never
        // with Ctrl, Cmd or Alt held, so app and browser zoom are untouched
        // (`revealDrillKey`, shared with the Revealed view).
        const key = revealDrillKey(event);
        if (key !== null) {
          event.preventDefault();
          onToggle(card.id, key === 'expand' ? 'expand' : 'collapse');
        }
      }}
    >
      <Handle type="target" position={Position.Left} />
      <span className="code-map__community-kind">community</span>
      <code className="code-map__community-label">{card.label}</code>
      <span className="code-map__community-nodes">{communityCardNodesText(card.memberCount)}</span>
      <span className="code-map__community-cohesion">
        {communityCardCohesionText(card.internalEdges, card.externalEdges, card.id)}
      </span>
      {outside !== null && (
        <span className="code-map__community-outside" aria-hidden="true">
          ↗ {outside}
        </span>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

type CodeMapAnyFlowNode = CodeMapCardFlowNode | CodeMapClusterFlowNode | CodeMapCommunityFlowNode;

/**
 * P4-2 phase 3c: a folded kind's card ("Show types & modules"): kind, name,
 * file, and for a type "used by N". Activating it opens the type detail or
 * the Module's top-level source. MUST STAY HOOKLESS (rendered in tests).
 */
export function CodeMapFoldedCard({ data }: Pick<NodeProps<CodeMapFoldedFlowNode>, 'data'>) {
  const { folded, onActivate, isChanged } = data;
  const action = folded.kind === 'Module' ? 'open its top-level code' : 'open type detail';
  return (
    <div
      className={`code-map__node code-map__node--folded${isChanged ? ' code-map__node--changed' : ''}`}
      title={`${folded.file}:${folded.startLine}-${folded.endLine}`}
      tabIndex={0}
      role="button"
      aria-label={`Folded ${folded.kind} ${folded.name}${isChanged ? ', changed' : ''}, ${action}`}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onActivate(folded);
        }
      }}
    >
      <Handle type="target" position={Position.Left} />
      <span className="code-map__node-kind">{folded.kind} · folded</span>
      <code className="code-map__node-id">{folded.name}</code>
      {isChanged && (
        <p className="code-map__node-changed-badge" role="status">
          Changed
        </p>
      )}
      <p className="code-map__node-folded-file">
        <code>{folded.file}</code>
      </p>
      <p className="code-map__node-folded-note">
        {folded.usedByTotal !== undefined ? `Used by ${formatCountNumber(folded.usedByTotal)}` : 'File top-level code'}
      </p>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = {
  codeMapNode: CodeMapNodeCard,
  codeMapCluster: CodeMapClusterCard,
  codeMapCommunity: CodeMapCommunityCard,
  codeMapFolded: CodeMapFoldedCard,
  codeMapRevealRef: CodeMapRevealRefCard,
  codeMapRevealStub: CodeMapRevealStubCard,
};

/**
 * Dev-only frame-timing/selection-latency instrumentation (Code Map's
 * "Profiling methodology" — a CDP harness reads these off `window` while
 * driving synthetic pan/zoom/selection against the `?fixtureNodes=10000`
 * fixture). Only ever populated when `isDevFixtureMode` is true (see
 * `readFixtureNodeCount`) — never touched in a production build or normal
 * (non-fixture) dev use.
 *
 * `frameDeltas` is a fixed-size ring buffer, not a growing array (review
 * finding: trimming a growing array with `Array.prototype.shift()` once at
 * cap is an O(n) shift on every single subsequent frame forever —
 * self-interfering with the very frame-timing measurement it collects).
 * `frameDeltaCount` is how many of `frameDeltas`' `MAX_RECORDED_FRAME_DELTAS`
 * slots hold real data (caps at that length once the buffer has wrapped) —
 * a consumer reading this for aggregate stats (avg/percentile fps) can just
 * take `frameDeltas.slice(0, frameDeltaCount)` as an unordered sample set;
 * chronological order was never meaningful for that kind of aggregate.
 *
 * `selectionToDetailMs` (AD-14's click-to-UI-response latency) is written only
 * from `activateNode` — i.e. only from a Node card ON THE CANVAS. P0-2c
 * (2026-09-24) gave Health Audit Mode's cluster grid its own route into the
 * same Node Detail panel via `openNodeDetail`, and that route deliberately
 * starts no timer, so the app's FIRST-OPEN surface contributes no samples to
 * this metric at all. Nothing is mis-measured — the recording effect
 * early-returns while `selectionStartRef` is null, so a grid open cannot be
 * attributed a stale start time — but a profiling run against this array is
 * measuring the canvas only, and must not be read as covering Health Audit.
 * Widening it means starting the clock in `openNodeDetail` itself (both
 * callers) rather than adding a second timer here.
 */
interface DrillerDevPerfWindow {
  __drillerPerf?: {
    frameDeltas: number[];
    frameDeltaWriteIndex: number;
    frameDeltaCount: number;
    selectionToDetailMs: number[];
    /** W-140: a card's Source pill click until the source view responds (shown, or its error). */
    sourceOpenMs: number[];
  };
}

const MAX_RECORDED_FRAME_DELTAS = 1200;

function getDevPerfState(): NonNullable<DrillerDevPerfWindow['__drillerPerf']> {
  const perfWindow = window as unknown as DrillerDevPerfWindow;
  if (!perfWindow.__drillerPerf) {
    perfWindow.__drillerPerf = {
      frameDeltas: new Array<number>(MAX_RECORDED_FRAME_DELTAS).fill(0),
      frameDeltaWriteIndex: 0,
      frameDeltaCount: 0,
      selectionToDetailMs: [],
      sourceOpenMs: [],
    };
  }
  return perfWindow.__drillerPerf;
}

/**
 * W-140: whether a Source pill click has been answered. The dev fixture's
 * files back nothing on disk, so its error state is a response too; only
 * "still loading" is not.
 */
export function sourceViewResponded(view: SourceViewState): boolean {
  return view.status === 'open' || view.status === 'error';
}

/** O(1) ring-buffer write — see `DrillerDevPerfWindow`'s doc comment. */
function recordFrameDelta(perf: NonNullable<DrillerDevPerfWindow['__drillerPerf']>, delta: number): void {
  perf.frameDeltas[perf.frameDeltaWriteIndex] = delta;
  perf.frameDeltaWriteIndex = (perf.frameDeltaWriteIndex + 1) % MAX_RECORDED_FRAME_DELTAS;
  perf.frameDeltaCount = Math.min(perf.frameDeltaCount + 1, MAX_RECORDED_FRAME_DELTAS);
}

export interface CodeMapProps {
  /**
   * Absolute, OS-native path of the currently-open project (review finding,
   * Medium) — used only to filter incoming `graphService:summaryProgress`
   * messages by `message.path`, mirroring the `currentProjectPathRef`-style
   * correlation pattern `App.tsx` already applies to
   * `GraphServiceStatusMessage` (Story 1.2/1.4): a progress message for a
   * project the user has since navigated away from is dropped rather than
   * patching a Node id that may not even belong to the map on screen.
   */
  projectPath: string | null;
  /**
   * Story 1.6 (Phase 2): true when neither summary backend can produce
   * anything at all right now (local unusable AND no cloud key) — derived
   * by App.tsx from `BackendConfig`/`ModelStatusMessage`, already resolved
   * against `cloudSelectedNoKey`'s own priority (UX-DR17), so CodeMap just
   * renders whichever of the two is true.
   */
  noSummaryBackendAvailable: boolean;
  /**
   * Story 1.6 (Phase 2): true when the active backend is cloud but no key is
   * stored — the more specific of the two notices (UX-DR17), derived by
   * App.tsx the same way `noSummaryBackendAvailable` is.
   */
  cloudSelectedNoKey: boolean;
  /**
   * Story 3.1 (Phase 2): the active mode (`App.tsx`'s own shell state,
   * Design Notes: "App.tsx only owns cross-cutting shell state like which
   * mode is active") — gates whether the base-ref input/trigger toolbar,
   * PR-Review Actionable Notices, and changed-Node treatment render at all.
   * `'prReview'`-specific local state (`baseRefInput`/`diffScopeState`) is
   * NOT reset on a mode switch itself, only on a `projectPath` change (see
   * the `useEffect` below) — switching away from and back to PR Review Mode
   * within the same project preserves whatever was already resolved,
   * matching this story's "no auto-trigger on mode switch" Design Notes.
   *
   * Story 4.1: widened to include `'healthAudit'` — `App.tsx`'s own `Mode`
   * type widens together with this one (Always: "both must change
   * together").
   *
   * P0-2b: `'healthAudit'` is now a different SURFACE, not a tint on the
   * shared one — it renders `HealthAuditClusterGrid` and suppresses both the
   * `<ReactFlow>` canvas and the history toolbar. The Path Trace toolbar is
   * deliberately NOT suppressed with them; see `healthAuditGridIsRenderable`.
   */
  mode: CodeMapMode;
  /**
   * P0-2b: asks `App.tsx` — which owns `mode` as shell state — to switch to
   * Code Map Mode. Called on a Path Trace submit from Health Audit Mode and
   * nowhere else: search stays reachable in every mode ("search is always
   * reachable, not mode-gated"), but a traced route must render on a canvas
   * (FR-10), and Health Audit Mode has none. A callback rather than local
   * state because `mode` is `App.tsx`'s to own — the mode switcher's own
   * radio has to reflect the change too.
   */
  onRequestCodeMapMode: () => void;
  /**
   * P0-3: false while the Graph Service isn't live (re-indexing, exited or
   * errored) — the map stays mounted showing the last completed index, but
   * the actions that need the Graph Service (diff-scope submit, Path Trace
   * submit, Regenerate) are disabled with an explanatory `title`. Source view
   * and Open in editor stay enabled: both are served by main alone.
   */
  graphServiceAvailable: boolean;
  /**
   * P0-3: `App.tsx` bumps this once per new `indexed` status for this
   * project. The value present at mount is the initial load (never a second
   * one); every later change triggers exactly one refetch that keeps the
   * canvas mounted, so viewport and Back/Forward history survive it. This is
   * the one refresh path — the map is no longer unmounted/remounted to
   * refresh.
   */
  dataVersion: number;
  /**
   * P2-3: reports the map's state (`mapFooterState`: loading, error, or ready
   * with its Node and edge totals) up to `App.tsx` for the frame's footer bar
   * on every `fetchState` change — load, Retry, refresh, failure — tagged
   * with `projectPath` so `App.tsx` can drop a report about a project that is
   * no longer open.
   */
  onMapState: (projectPath: string | null, state: MapFooterState) => void;
  /**
   * P3-10: reports when the diff scope last synced (epoch ms) up to
   * `App.tsx` for the footer bar's "PR REVIEW · synced …" — a settle of
   * `resolved`, `no-changes`, `not-a-git-repo` or `no-base-ref-resolvable`
   * (never `error`, which keeps the previous time), or `null` once the diff
   * scope is reset (project change, map reload, refresh after re-index) —
   * only when a time was reported, and under the project it was for.
   */
  onDiffScopeSynced: (projectPath: string | null, at: number | null) => void;
  /**
   * P2-5: the empty-map scope notice's "Edit indexing scope" — `App.tsx`
   * opens Settings (focused on the scope field).
   */
  onOpenSettings: () => void;
  /**
   * P2-5: the genuinely-empty-map notice's "Re-index" — the Graph Service
   * Retry path (`restartGraphService()`, no force), which re-sends the index
   * request. Resolves `false` when the restart failed or was rejected (App
   * has already reported it), so the button's pending state can end.
   */
  onReindex: () => Promise<boolean>;
  /**
   * P4-4 phase 2a: the section on screen (one allowlist entry), or `null` /
   * omitted for the whole scope. Path Trace, diff scope and Blast Radius
   * expansion are sent with it (`section ?? undefined`), and a reply for any
   * other section is dropped (`settleSectionScopedReply`). P4-4d's Section
   * bar supplies it; until then it is always the whole scope.
   */
  section?: string | null;
  /**
   * P4-4 phase 2a: called with the section when one of those operations
   * replies `unknown-section` — the shell falls back to `all` (P4-4d), as
   * for the Code Map fetch. The operation itself is reset to idle here.
   */
  onUnknownSection?: (section: string) => void;
  /**
   * P4-4 phase 3b: asks App to switch to another section, through the
   * Section bar's own switch (the full reset and its announcements) — from
   * PR Review's "changed elsewhere" line, or, with `focusNodeId`, from Node
   * detail's "Calls into other sections" (the callee is then handed back as
   * `pendingFocusNodeId`).
   */
  onSwitchSection: (section: string, focusNodeId?: string) => void;
  /**
   * P4-4 phase 3b: one-shot — a Node to select once the map of `section` is
   * ready (`decidePendingFocus`), then reported via `onPendingFocusConsumed`.
   * `null`/omitted for none.
   */
  pendingFocusNodeId?: string | null;
  /** P4-4 phase 3b: `pendingFocusNodeId` was applied (or found missing): App clears it. */
  onPendingFocusConsumed?: () => void;
}

/**
 * P4-4 phase 3b: what to do with a `pendingFocusNodeId`:
 * - `none`: there is none;
 * - `wait`: the map of `section` isn't ready yet (still the previous
 *   section's, loading or failed), or its canvas hasn't had its first fit;
 * - `focus`: centre the canvas on it (`navigateToNode`) and focus its card;
 * - `open-detail`: no canvas (Health Audit's grid) — open its Node detail;
 * - `missing`: the ready map doesn't have it — say so (`NOT_ON_CURRENT_MAP`),
 *   never a silent no-op.
 * Pure.
 */
export type PendingFocusDecision =
  | { kind: 'none' }
  | { kind: 'wait' }
  | { kind: 'focus'; id: string }
  | { kind: 'open-detail'; node: CodeMapNode }
  | { kind: 'missing'; id: string };

export function decidePendingFocus({
  pendingFocusNodeId,
  section,
  fetchState,
  canvas,
  canvasReady,
  resolveMapNode,
}: {
  pendingFocusNodeId: string | null;
  /** The section prop — the one App switched to. */
  section: string | null;
  fetchState: FetchState;
  /** `surfaces.canvas`. */
  canvas: boolean;
  /** The canvas has its React Flow instance and its first fit has landed. */
  canvasReady: boolean;
  /** The rendered map Node with this id, if any (`mapNodeOf(flowNodesById.get(id))`). */
  resolveMapNode: (id: string) => CodeMapNode | undefined;
}): PendingFocusDecision {
  if (pendingFocusNodeId === null) {
    return { kind: 'none' };
  }
  if (fetchState.status !== 'ready' || (fetchState.section ?? null) !== section) {
    return { kind: 'wait' };
  }
  const node = resolveMapNode(pendingFocusNodeId);
  if (node === undefined) {
    return { kind: 'missing', id: pendingFocusNodeId };
  }
  if (!canvas) {
    return { kind: 'open-detail', node };
  }
  return canvasReady ? { kind: 'focus', id: pendingFocusNodeId } : { kind: 'wait' };
}

/** Review round 1: how many animation frames the card focus waits for a culled card before focusing the canvas. */
export const CARD_FOCUS_MAX_FRAMES = 60;

/** FIX-7: how long a Back/Forward press waits for the history update it causes before its focus request lapses. */
export const HISTORY_FOCUS_REQUEST_MS = 2_000;

/**
 * Review round 1: one frame of the card-focus wait — focus the card once it
 * is rendered; keep waiting; or, once `CARD_FOCUS_MAX_FRAMES` frames have
 * passed without it, focus the canvas wrapper, so focus never falls to
 * `<body>`. Pure.
 */
export function cardFocusStep(cardFound: boolean, framesTried: number): 'focus-card' | 'retry' | 'focus-canvas' {
  if (cardFound) {
    return 'focus-card';
  }
  return framesTried + 1 >= CARD_FOCUS_MAX_FRAMES ? 'focus-canvas' : 'retry';
}

/**
 * Review round 1: after PR Review's "Switch to api", where focus lands once
 * the map of that section is ready: the base-ref input when it can take
 * focus (PR Review, not disabled by a running diff), else the selected
 * Section bar tab. `wait` until that map is ready; `cancel` when the user
 * has since switched elsewhere. Pure.
 */
export function prReviewSwitchFocusTarget({
  targetSection,
  section,
  fetchState,
  baseRefFocusable,
}: {
  targetSection: string;
  section: string | null;
  fetchState: FetchState;
  baseRefFocusable: boolean;
}): 'wait' | 'cancel' | 'base-ref' | 'section-tab' {
  if (section !== targetSection) {
    return 'cancel';
  }
  if (fetchState.status !== 'ready' || (fetchState.section ?? null) !== targetSection) {
    return 'wait';
  }
  return baseRefFocusable ? 'base-ref' : 'section-tab';
}

/**
 * P4-4 phase 3b (founder decision 2026-10-04): what a section switch carries
 * out of PR Review — the base-ref input to re-run with (`input`, possibly
 * blank: auto-resolve), and the ref the Graph Service checks in the target's
 * repository (`ref`: the input, or with a blank input the resolved diff's
 * base commit).
 */
export interface DiffScopeCarry {
  from: string | null;
  to: string | null;
  ref: string;
  input: string;
}

/**
 * P4-4 phase 3b: the switch's carry, or `null` for none — only out of PR
 * Review, only for a real switch, and only with a diff to carry: a base ref
 * entered, or a resolved diff. Pure.
 */
export function diffScopeCarryCandidate({
  mode,
  diffScopeState,
  baseRefInput,
  from,
  to,
}: {
  mode: CodeMapMode;
  diffScopeState: DiffScopeState;
  baseRefInput: string;
  from: string | null;
  to: string | null;
}): DiffScopeCarry | null {
  if (mode !== 'prReview' || from === to) {
    return null;
  }
  const input = baseRefInput.trim();
  const ref = input.length > 0 ? input : diffScopeState.status === 'resolved' ? diffScopeState.resolvedBaseRef : '';
  return ref.length > 0 ? { from, to, ref, input } : null;
}

/**
 * P4-4 phase 3b: the Graph Service's answer → re-run in the new section (same
 * repository, or the ref exists in the target's repository), or reset
 * (anything else, including an error). Pure.
 */
export function diffScopeCarryDecision(result: DiffScopeCarryResult): 'rerun' | 'reset' {
  return result.status === 'same-repository' || result.status === 'ref-exists' ? 'rerun' : 'reset';
}

/**
 * P4-4 phase 3b: a carry check's reply applies only while it is the latest
 * check (no later switch, load or refresh bumped the id) and its target
 * section is still the one on screen — an old section's reply is dropped.
 * Pure.
 */
export function diffScopeCarryReplyApplies(
  carryId: number,
  latestCarryId: number,
  carryTo: string | null,
  currentSection: string | null,
): boolean {
  return carryId === latestCarryId && carryTo === currentSection;
}

/** Carry review: what a carry check's reply does — see `diffScopeCarrySettleAction`. */
export type DiffScopeCarrySettle = 'ignore' | 'rerun' | 'skip' | 'reset';

/**
 * Carry review: a carry check's reply → `ignore` (stale:
 * `diffScopeCarryReplyApplies`), `rerun` (carried, still in PR Review),
 * `skip` (carried, but PR Review was left meanwhile: no diff is run), or
 * `reset` (not carried, or the check failed). Pure.
 */
export function diffScopeCarrySettleAction({
  carryId,
  latestCarryId,
  carryTo,
  currentSection,
  mode,
  result,
}: {
  carryId: number;
  latestCarryId: number;
  carryTo: string | null;
  currentSection: string | null;
  mode: CodeMapMode;
  result: DiffScopeCarryResult;
}): DiffScopeCarrySettle {
  if (!diffScopeCarryReplyApplies(carryId, latestCarryId, carryTo, currentSection)) {
    return 'ignore';
  }
  if (diffScopeCarryDecision(result) === 'reset') {
    return 'reset';
  }
  return mode === 'prReview' ? 'rerun' : 'skip';
}

/**
 * Carry review: carries out `diffScopeCarrySettleAction` through `effects`
 * — nothing for a stale reply; otherwise `done` (the check is over), then at
 * most one of `rerun` / `reset`. Returns the action. Pure apart from the
 * effects it is given.
 */
export function applyDiffScopeCarryReply(
  input: Parameters<typeof diffScopeCarrySettleAction>[0],
  effects: { done: () => void; rerun: () => void; reset: () => void },
): DiffScopeCarrySettle {
  const action = diffScopeCarrySettleAction(input);
  if (action === 'ignore') {
    return action;
  }
  effects.done();
  if (action === 'rerun') {
    effects.rerun();
  } else if (action === 'reset') {
    effects.reset();
  }
  return action;
}

/** Carry review: "Checking whether origin/main applies in api/…" — shown while the check runs. */
export function diffScopeCarryCheckingText(carry: Pick<DiffScopeCarry, 'ref' | 'to'>): string {
  // `ref` is the typed input, or with a blank input the resolved diff's base commit.
  return `Checking whether ${carry.ref} applies in ${carry.to === null ? 'all sections' : `${carry.to}/`}…`;
}

/** P4-4 phase 3b: "Recomputing the diff against origin/main in api/…" — the re-run's status text. */
export function diffScopeCarryAnnouncement(carry: Pick<DiffScopeCarry, 'input' | 'to'>): string {
  const against = carry.input.length > 0 ? `against ${carry.input}` : 'against the auto-resolved base ref';
  return `Recomputing the diff ${against} in ${carry.to === null ? 'all sections' : `${carry.to}/`}…`;
}

/** Review round 1: the ids of the missed-callee notice's text and its Dismiss button (focused when it appears). */
export const CROSS_SECTION_MISS_TEXT_ID = 'code-map-cross-section-miss-text';
export const CROSS_SECTION_MISS_DISMISS_ID = 'code-map-cross-section-miss-dismiss';

/**
 * P4-4 phase 3b: a cross-section switch landed on a map without its callee —
 * "render in web/ — Not on the current map (hidden by scope or filters)",
 * with Dismiss. Hookless.
 */
export function CrossSectionMissNotice({
  name,
  section,
  onDismiss,
}: {
  name: string;
  section: string;
  onDismiss: () => void;
}) {
  return (
    <div className="code-map__path-trace-dismissable-notice">
      <ActionableNotice tone="info" role="status">
        <span id={CROSS_SECTION_MISS_TEXT_ID}>
          <code>{name}</code> in <code>{section}/</code> — {NOT_ON_CURRENT_MAP}
        </span>
      </ActionableNotice>
      {/* Review round 1: focused when the notice appears, and described by
          its text, so the reason is heard there too. */}
      <DismissButton id={CROSS_SECTION_MISS_DISMISS_ID} onDismiss={onDismiss} describedBy={CROSS_SECTION_MISS_TEXT_ID} />
    </div>
  );
}



/**
 * P3-8: the Path Trace placeholder. Shorter than DESIGN.md's "Path Trace —
 * e.g. ..." copy (review round 1): the `trace>` prompt already says what the
 * field is, and the long form was truncated in the 320px search box. It uses
 * no example names from the mockup project, which driller can't know.
 */
export const PATH_TRACE_PLACEHOLDER = 'function name, or from -> to';

/**
 * W-106: the ambiguous-match notice's line — how many Nodes match what was
 * typed, so it adds to the region's name ("Multiple matches — pick one")
 * instead of repeating it.
 */
export function ambiguousNoticeText(count: number, role: PathTraceRole | undefined, query: string | undefined): string {
  const typed = query === undefined || query === '' ? '' : ` “${query}”`;
  return role === 'to'
    ? `${count} Nodes match the target${typed} — pick one to trace to:`
    : `${count} Nodes match${typed} — pick one to trace:`;
}

/**
 * W-109: `node`'s file when another Node in `mapNodes` has its name, so its
 * Node detail can say which one it is; `null` for a name only it has.
 * W-184: the name as Node detail shows it, so two types' methods of one
 * name are already told apart by their types.
 */
export function sharedNameFile(
  node: Pick<CodeMapNode, 'id' | 'name' | 'file' | 'memberOf'>,
  mapNodes: readonly Pick<CodeMapNode, 'id' | 'name' | 'memberOf'>[],
): string | null {
  const name = nodeDisplayName(node);
  return mapNodes.some((other) => other.id !== node.id && nodeDisplayName(other) === name) ? node.file : null;
}

/** W-184: a Node's name as text shows it (`Type.method` for a method), or `id` when there is no Node. */
function nameOrId(node: Pick<CodeMapNode, 'name' | 'memberOf'> | undefined, id: string): string {
  return node === undefined ? id : nodeDisplayName(node);
}

/** W-104: what the source view says once "Open in external editor" has opened the file. */
export function openedInEditorText(editor: EditorPreference, startLine: number): string {
  switch (editor) {
    case 'vscode':
      return `Opened in VS Code at line ${startLine}.`;
    case 'jetbrains':
      return `Opened in your JetBrains IDE at line ${startLine}.`;
    case 'system-default':
      return `Opened with your system’s default app, which can’t jump to a line: the Node starts at line ${startLine}.`;
  }
}

/** W-147: what an arrow with no Node before it gets. */
export const TRACE_FROM_MISSING = 'Name the Node to trace from, before the arrow.';

/**
 * W-147: the search field's text after picking `pickedId` for one end of an
 * ambiguous trace (`role`): that end replaced, the other kept. Without a
 * role (a plain trace), just the pick.
 */
export function withPickedTraceEnd(tracedText: string, role: PathTraceRole | undefined, pickedId: string): string {
  if (role === undefined) {
    return pickedId;
  }
  const { query, target } = parseTraceQuery(tracedText);
  return role === 'to' ? `${query} -> ${pickedId}` : `${pickedId} -> ${target ?? ''}`.trim();
}

/**
 * P3-8: the Path Trace search row — DESIGN.md `path-trace-search`'s accent
 * `trace>` prompt, the blinking block cursor, then the input, reading
 * `trace> █ placeholder` when idle. The field is a `<label>` wrapping the
 * input, so clicking the prompt or padding focuses it. Both decorations are
 * `aria-hidden`; the input's own `aria-label` stays its accessible name.
 *
 * Cursor visibility: not rendered at all while the Graph Service is down;
 * otherwise styles.css hides it (via `:has()` on the field) whenever the input
 * is focused (the native caret takes over), non-empty, or disabled.
 *
 * HOOKLESS on purpose: `CodeMap.pathTraceSearch.test.ts` renders it by calling
 * it as a plain function, and a hook here would break that test with a
 * dispatcher error. The search flow (value, change, submit, the disabled
 * rules, the button's label and unavailable title/class) is the pre-P3-8
 * inline form's; the placeholder copy and the form's `role` changed.
 */
export function PathTraceSearchRow({
  query,
  onQueryChange,
  onSubmit,
  searching,
  graphServiceAvailable,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  searching: boolean;
  graphServiceAvailable: boolean;
}) {
  return (
    <form
      className="code-map__path-trace-toolbar"
      role="search"
      aria-label="Search a traced path"
      onSubmit={onSubmit}
    >
      <label className="code-map__path-trace-field">
        <span className="code-map__path-trace-prompt" aria-hidden="true">
          trace&gt;
        </span>
        {graphServiceAvailable && <span className="code-map__path-trace-cursor" aria-hidden="true" />}
        <input
          type="text"
          className="code-map__path-trace-input"
          placeholder={PATH_TRACE_PLACEHOLDER}
          aria-label="Path Trace query"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          disabled={searching}
        />
      </label>
      {/* I/O Matrix: "Second submit while a search is in flight ...
          No-op — input/button disabled until the first resolves" —
          the `disabled` attributes here are belt-and-suspenders on
          top of `handlePathTraceSubmit`'s own no-op guard. */}
      {/* W-110: unavailable, not disabled, while the service is down
          (\`serviceActionProps\`); \`handlePathTraceSubmit\` ignores it then. */}
      <button type="submit" disabled={searching} {...serviceActionProps(graphServiceAvailable)}>
        {searching ? 'Searching…' : 'Trace'}
      </button>
    </form>
  );
}


/**
 * P0-3 + P1-7: the failed-refresh Actionable Notice — the last completed map
 * stays mounted beneath it. Its Retry re-runs only the refresh and is named
 * "Retry the map refresh" so it never shares an accessible name with the
 * degraded-session Retry (App.tsx `DegradedSessionNotice`). Disabled, with
 * the shared title, while the Graph Service isn't live. MUST STAY HOOKLESS:
 * `ActionableNotice.test.ts` calls it directly.
 */
export function RefreshErrorNotice({
  graphServiceAvailable,
  message,
  onRetry,
}: {
  graphServiceAvailable: boolean;
  message: string;
  onRetry: () => void;
}) {
  return (
    <ActionableNotice
      tone="warning"
      action={
        <button
          type="button"
          onClick={() => {
            if (graphServiceAvailable) onRetry();
          }}
          {...serviceActionProps(graphServiceAvailable)}
          aria-label="Retry the map refresh"
        >
          Retry
        </button>
      }
    >
      Couldn&rsquo;t refresh the map — showing the last completed index ({message}).
    </ActionableNotice>
  );
}

/**
 * P2-5: which empty-map notice a `ready` map with zero Nodes gets. The Graph
 * Service reports how many Nodes its scope filter removed
 * (`hiddenByScope`), so "the scope hid everything" (most likely a typo like
 * `wbe`) is told apart from "the project genuinely has none".
 *
 * P4-4 phase 1c: a section's empty map is its own case, decided first. A
 * section reply's `hiddenByScope` is the whole-scope count (Nodes the
 * allowlist removed), not this section's, so it can never say "the scope hid
 * everything" here.
 */
export type EmptyMapCase =
  | { kind: 'empty-section'; section: string }
  | { kind: 'scope-hid-everything'; hiddenCount: number }
  | { kind: 'no-map-eligible-nodes' };

export function chooseEmptyMapCase(hiddenByScope: number, section: string | null = null): EmptyMapCase {
  if (section !== null) {
    return { kind: 'empty-section', section };
  }
  return hiddenByScope > 0 ? { kind: 'scope-hid-everything', hiddenCount: hiddenByScope } : { kind: 'no-map-eligible-nodes' };
}

/**
 * P2-5: the scope case's one sentence. `appliedScope` is the scope the Graph
 * Service filtered this very map with (`CodeMapResult.appliedScope`), so it
 * never names a scope that didn't produce the map; `[]` omits the list.
 */
export function emptyMapScopeSentence(appliedScope: readonly string[], hiddenCount: number): string {
  const scope = appliedScope.length > 0 ? ` (${appliedScope.join(', ')})` : '';
  // FIX-3: the shared count formatter, so this reads "1,014 Nodes" like the footer.
  const nodes = formatCount(hiddenCount, 'Node', 'Nodes');
  return `The indexing scope${scope} matches none of this project's ${nodes}.`;
}

export const EMPTY_MAP_NO_NODES_SENTENCE =
  'This project has no map-eligible Nodes (no Function/Interface/Type/Module found).';

/** P2-5: what was on screen when Re-index was clicked. */
export interface ReindexClickSnapshot {
  fetchState: FetchState;
  refreshError: string | null;
}

/**
 * P2-5: a Re-index stays pending only while the screen still shows what it
 * showed at the click — any new `fetchState` (the re-index's refresh landed)
 * or a new refresh error ends it. A failed or rejected restart ends it by
 * clearing the snapshot.
 */
export function isReindexPending(
  click: ReindexClickSnapshot | null,
  current: { fetchState: FetchState; refreshError: string | null },
): boolean {
  return click !== null && click.fetchState === current.fetchState && click.refreshError === current.refreshError;
}

/**
 * P2-5: the Re-index button's state. Disabled while the Graph Service is
 * down (P0-3's unavailable treatment) or while a Re-index is already
 * pending — a second click would only stack another restart.
 */
export function reindexButtonState({
  graphServiceAvailable,
  reindexPending,
}: {
  graphServiceAvailable: boolean;
  reindexPending: boolean;
}): { label: string; disabled: boolean; available: boolean } {
  // W-110: the service being down makes it unavailable (`serviceActionProps`), not disabled.
  return {
    label: reindexPending ? 'Re-indexing…' : 'Re-index',
    disabled: reindexPending,
    available: graphServiceAvailable,
  };
}

/**
 * P2-5: the empty-map Actionable Notice — one sentence, exactly one action.
 * Scope hid everything → "Edit indexing scope" (opens Settings); otherwise →
 * "Re-index" (the Graph Service Retry path; see `reindexButtonState`). No
 * role of its own: the call site wraps it in a `role="status"` region, and
 * live regions must not nest. MUST STAY HOOKLESS:
 * `CodeMap.emptyMap.test.ts` calls it directly.
 */
export function EmptyMapNotice({
  hiddenByScope,
  appliedScope,
  section = null,
  graphServiceAvailable,
  reindexPending,
  onOpenSettings,
  onReindex,
}: {
  hiddenByScope: number;
  appliedScope: readonly string[];
  /** P4-4 phase 1c: the section this empty map is for (`null` = `all`). */
  section?: string | null;
  graphServiceAvailable: boolean;
  reindexPending: boolean;
  onOpenSettings: () => void;
  onReindex: () => void;
}) {
  const emptyCase = chooseEmptyMapCase(hiddenByScope, section);
  if (emptyCase.kind === 'empty-section') {
    // P4-4 phase 1c: names the section, with no action — the Section bar
    // above it is how to leave it, and neither the scope editor nor a
    // re-index is what an empty section asks for.
    return (
      <ActionableNotice tone="info">
        No map Nodes in <code>{emptyCase.section}</code>
      </ActionableNotice>
    );
  }
  if (emptyCase.kind === 'scope-hid-everything') {
    return (
      <ActionableNotice
        tone="info"
        action={
          <button type="button" onClick={onOpenSettings}>
            Edit indexing scope
          </button>
        }
      >
        {emptyMapScopeSentence(appliedScope, emptyCase.hiddenCount)}
      </ActionableNotice>
    );
  }
  const reindex = reindexButtonState({ graphServiceAvailable, reindexPending });
  return (
    <ActionableNotice
      tone="info"
      action={
        <button
          type="button"
          onClick={() => {
            if (reindex.available) onReindex();
          }}
          disabled={reindex.disabled}
          {...serviceActionProps(reindex.available)}
        >
          {reindex.label}
        </button>
      }
    >
      {EMPTY_MAP_NO_NODES_SENTENCE}
    </ActionableNotice>
  );
}

export function CodeMap({
  projectPath,
  noSummaryBackendAvailable,
  cloudSelectedNoKey,
  mode,
  onRequestCodeMapMode,
  graphServiceAvailable,
  dataVersion,
  onMapState,
  onDiffScopeSynced,
  onOpenSettings,
  onReindex,
  section = null,
  onUnknownSection,
  onSwitchSection,
  pendingFocusNodeId = null,
  onPendingFocusConsumed,
}: CodeMapProps) {
  const [fetchState, setFetchState] = useState<FetchState>({ status: 'loading' });
  // W-178: "Loading Code Map…" goes into its status region a moment after
  // the load starts, never in the same paint as the region itself. CodeMap
  // mounts already loading, and a screen reader announces only a change to a
  // live region it already knew about, so a region born holding the words
  // was never spoken.
  const [loadingSpoken, setLoadingSpoken] = useState(false);
  useEffect(() => {
    if (fetchState.status !== 'loading') {
      setLoadingSpoken(false);
      return;
    }
    const timer = setTimeout(() => setLoadingSpoken(true), LIVE_REGION_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [fetchState.status]);
  // P2-3: report every `fetchState` change, not just count changes — a Retry
  // or reopen can land a map with the same totals, and loading → error must
  // retract the counts. `App.tsx` dedups identical reports.
  const onMapStateRef = useRef(onMapState);
  useEffect(() => {
    onMapStateRef.current = onMapState;
  }, [onMapState]);
  // W-004: which `dataVersion` the map currently drawn was fetched for. A
  // refresh keeps the previous data on the canvas while its own fetch is in
  // flight (P0-3), so this lags `dataVersion` for exactly that window — which
  // is what lets App tell "the map reflects the latest index" from "the map is
  // still the one before it". Assigned before the `setFetchState` that draws
  // the new data, so the report effect below reads it already updated.
  const servedDataVersionRef = useRef(dataVersion);
  useEffect(() => {
    onMapStateRef.current(projectPath, mapFooterState(fetchState, servedDataVersionRef.current));
  }, [projectPath, fetchState]);
  // P0-3: read by `refreshCodeMap`'s async settle to tell whether a completed
  // map is on screen to fall back to.
  const fetchStateRef = useRef<FetchState>(fetchState);
  useEffect(() => {
    fetchStateRef.current = fetchState;
  }, [fetchState]);
  // P0-3: a failed `refreshCodeMap` — shown as a map-level notice over the
  // still-mounted last completed map, never by replacing it.
  const [refreshError, setRefreshError] = useState<string | null>(null);
  // P2-5: the empty map's Re-index is pending from its click until the next
  // `fetchState` change, a refresh error, or a failed/rejected restart — the
  // snapshot records what was on screen at the click (`isReindexPending`).
  const [reindexClick, setReindexClick] = useState<ReindexClickSnapshot | null>(null);
  const reindexPending = isReindexPending(reindexClick, { fetchState, refreshError });
  const handleReindex = useCallback(() => {
    const snapshot: ReindexClickSnapshot = { fetchState, refreshError };
    setReindexClick(snapshot);
    void onReindex().then((ok) => {
      if (!ok) {
        // Only end the pending state this click started.
        setReindexClick((current) => (current === snapshot ? null : current));
      }
    });
  }, [fetchState, refreshError, onReindex]);
  const [sourceView, setSourceView] = useState<SourceViewState>({ status: 'closed' });
  // Story 1.10 (Phase 2): the source overlay's "Open in external editor"
  // button state — kept separate from `sourceView` itself (the overlay's
  // own loading/error state is about reading the source range, not about
  // the hand-off action a user can trigger once it's open).
  const [openInEditorState, setOpenInEditorState] = useState<OpenInEditorState>({ status: 'idle' });
  // Story 1.8 (Phase 4): the Node Detail panel's own state, plus the
  // Regenerate button's in-flight/error state — kept separate from
  // `sourceView` since the two overlays are independent (opening Node
  // Detail never reads source, and the source overlay's own state shape has
  // no room for a staleness/regenerate concept).
  const [nodeDetail, setNodeDetail] = useState<NodeDetailState>({ status: 'closed' });
  // P4-2 phase 3b: the type detail panel — the Node detail surface's type
  // variant, for a Type/Interface folded off the map.
  const [typeDetail, setTypeDetail] = useState<TypeDetailState>({ status: 'closed' });
  // P4-2 phase 3b: an "open this type" action found its type gone — shown as
  // a small notice on whichever surface is on top, until the next open,
  // close, search or refresh.
  const [typeGone, setTypeGone] = useState(false);
  // P4-4 phase 3b: a cross-section switch whose callee isn't on the new map
  // — shown until dismissed or the next load. The ref names the callee the
  // last Node detail switch asked for (App hands back only its id).
  const [crossSectionMiss, setCrossSectionMiss] = useState<{ name: string; section: string } | null>(null);
  const crossSectionTargetRef = useRef<{ id: string; name: string } | null>(null);
  // P4-4 phase 3b (founder decision 2026-10-04): the carried diff's
  // announcement, its check's request id, and the starter the section effect
  // calls (declared further down).
  const [diffCarryNote, setDiffCarryNote] = useState<string | null>(null);
  // Carry review: the check in flight, for the "Checking whether …" line.
  const [diffCarryPending, setDiffCarryPending] = useState<DiffScopeCarry | null>(null);
  const diffCarryRequestIdRef = useRef(0);
  const startDiffScopeCarryRef = useRef<(carry: DiffScopeCarry) => void>(() => {});
  // Review round 1: a PR Review "Switch to …" waits for its section's map
  // to focus the base-ref input (`prReviewSwitchFocusTarget`).
  const prReviewSwitchFocusRef = useRef<string | null>(null);
  const baseRefInputRef = useRef<HTMLInputElement | null>(null);
  const [regenerateState, setRegenerateState] = useState<RegenerateState>({ kind: 'idle' });
  // Story 1.9 (Phase 2): the search toolbar's own query text and its
  // `tracePath` result state — kept separate (rather than folding the query
  // string into `PathTraceState` itself) since the input stays editable
  // (and its own value persists) independently of whatever the last search
  // resolved to.
  const [pathQuery, setPathQuery] = useState('');
  const [pathTrace, setPathTrace] = useState<PathTraceState>({ status: 'idle' });
  // W-016: whether the trace in flight was asked for from Health Audit, so a
  // found route is shown on the map; and that route, waiting for the canvas
  // to mount so it can be fitted.
  const showFoundRouteOnMapRef = useRef(false);
  // W-017: what the polite status says when a found route replaces the grid.
  const [routeShownAnnouncement, setRouteShownAnnouncement] = useState<string | null>(null);
  const pendingRouteRevealRef = useRef<string[] | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onRequestCodeMapModeRef = useRef(onRequestCodeMapMode);
  onRequestCodeMapModeRef.current = onRequestCodeMapMode;
  // FIX-1: whether `fitViewToPath` had to clamp the last route fit to
  // `ROUTE_MIN_READABLE_ZOOM`. Keyed by the fitted route's own array (the
  // same `path`/`nodeIds` reference `pathTrace` stores), so it only counts
  // while that exact trace is showing: every reset or new trace replaces
  // `pathTrace` with a different object and the flag falls away with it.
  // The flag also clears the first time the user pans/zooms or the
  // container resizes (`clearRouteClamp`), so the line only ever describes
  // the fitted view itself.
  const [routeFit, setRouteFit] = useState<RouteFit | null>(null);
  const routeClamped = isRouteClamped(routeFit, pathTrace);
  const clearRouteClamp = useCallback(() => {
    setRouteFit((previous) => (previous?.clamped ? { ...previous, clamped: false } : previous));
  }, []);
  // FIX-1: the unmeasured-viewport fallback's warning fires once per mount.
  const routeFitFallbackWarnedRef = useRef(false);
  // FIX-1: bumped per route fit, so a `fitBounds` fallback that settles
  // after a newer fit started doesn't clamp over it.
  const routeFitSeqRef = useRef(0);
  // FIX-1: `@xyflow/react`'s store (via `ReactFlowStoreBridge`, rendered
  // inside `<ReactFlow>`), read only for its measured `width`/`height` when
  // this component's own ResizeObserver hasn't reported yet.
  const reactFlowStoreRef = useRef<FlowStoreSize | null>(null);
  // Story 2.1 (Phase 3): the deterministic risk-signal layer's own toggle —
  // a renderer-local `useState`, no persistence, no IPC round trip (Boundaries
  // & Constraints, UX-DR21). Defaults to visible/on (EXPERIENCE.md: the
  // signal strip is part of what a Node "Always shows"). Threaded through
  // `layoutNodes`/`CodeMapFlowNode.data` the same way `noSummaryBackend
  // Available` already is, rather than read from context/a prop, since it's
  // controlled entirely from within this component (the new `Panel` toggle
  // below).
  const [showDeterministicSignals, setShowDeterministicSignals] = useState(true);
  // Story 2.2 (Phase 3): the LLM-judgment layer's own toggle — a second,
  // fully independent renderer-local `useState` (Boundaries & Constraints:
  // "no shared toggle with showDeterministicSignals"), same no-persistence/
  // no-IPC treatment and same default-on reasoning as the deterministic
  // toggle just above.
  const [showLlmJudgment, setShowLlmJudgment] = useState(true);
  // Story 2.3 (Phase 4): the ingested-PR-bot-findings layer's own toggle —
  // a third, fully independent renderer-local `useState` (Boundaries &
  // Constraints: "never reads/writes showDeterministicSignals/
  // showLlmJudgment"), same no-persistence/no-IPC treatment and same
  // default-on reasoning as the two toggles above.
  const [showIngestedFindings, setShowIngestedFindings] = useState(true);
  // P4-2 phase 3c: "Show types & modules" — draws the folded kinds back on
  // the canvas, render only. Off by default; remembered per project in the
  // UI settings store (main). On a project change the previous value stays
  // until the new project's read lands (no off/on flicker); a user choice
  // supersedes a read in flight, and the value main stored wins.
  const [showFoldedKinds, setShowFoldedKinds] = useState(false);
  const showFoldedKindsRequests = useRef(createLatestRequestGuard()).current;
  useEffect(() => {
    const requestId = showFoldedKindsRequests.begin();
    void loadShowFoldedKinds(projectPath, (path) => window.driller.getShowFoldedKinds(path)).then((show) => {
      if (show !== null && showFoldedKindsRequests.isLatest(requestId)) {
        setShowFoldedKinds(show);
      }
    });
  }, [projectPath, showFoldedKindsRequests]);
  const changeShowFoldedKinds = useCallback(
    (show: boolean) => {
      const requestId = showFoldedKindsRequests.begin();
      setShowFoldedKinds(show);
      if (projectPath === null) {
        return;
      }
      void saveShowFoldedKinds(projectPath, show, (path, value) => window.driller.setShowFoldedKinds(path, value)).then(
        (stored) => {
          if (stored !== null && showFoldedKindsRequests.isLatest(requestId)) {
            setShowFoldedKinds(stored);
          }
        },
      );
    },
    [projectPath, showFoldedKindsRequests],
  );
  // P4-7g (AD-5 "Entry pins"): this project's pins, in pin order, as main
  // stored them — read on a project change, written whole on every toggle in
  // Node detail. `entryPinsRevision` counts the changes main stored this
  // session: each one owes Revealed a new listing (the Graph Service already
  // ranks the new pins). `entryPinMessage` is the last toggle's explicit
  // message, for the Node it was on.
  // Review round 1: `null` until this project's read lands — the toggle is
  // disabled meanwhile, so no change is ever based on a list not yet read.
  const [entryPins, setEntryPins] = useState<readonly string[] | null>(null);
  const entryPinsRef = useRef<readonly string[] | null>(null);
  entryPinsRef.current = entryPins;
  const [entryPinsRevision, setEntryPinsRevision] = useState(0);
  const [entryPinMessage, setEntryPinMessage] = useState<{ nodeId: string; text: string } | null>(null);
  const [entryPinBusy, setEntryPinBusy] = useState(false);
  const entryPinRequests = useRef(createLatestRequestGuard()).current;
  useEffect(() => {
    const requestId = entryPinRequests.begin();
    setEntryPins(null);
    setEntryPinMessage(null);
    setEntryPinBusy(false);
    void loadEntryPins(projectPath, (path) => window.driller.getEntryPins(path)).then((pins) => {
      if (pins !== null && entryPinRequests.isLatest(requestId)) {
        setEntryPins(pins);
      }
    });
  }, [projectPath, entryPinRequests]);
  const toggleEntryPin = useCallback(
    (nodeId: string) => {
      const previous = entryPinsRef.current;
      if (projectPath === null || previous === null) {
        return;
      }
      const plan = planPinToggle(previous, nodeId);
      if (plan.kind === 'limit') {
        setEntryPinMessage({ nodeId, text: PIN_LIMIT_TEXT });
        return;
      }
      const requestId = entryPinRequests.begin();
      setEntryPinBusy(true);
      setEntryPinMessage(null);
      // Review round 1: one id, applied by main to the list it stored.
      void saveEntryPin(projectPath, nodeId, plan.pinned, (path, id, pinned) =>
        window.driller.setEntryPins(path, id, pinned),
      ).then((result) => {
        if (!entryPinRequests.isLatest(requestId)) {
          return;
        }
        const outcome = pinSaveOutcome({ previous, result });
        setEntryPinBusy(false);
        setEntryPins(outcome.pins);
        setEntryPinMessage(outcome.message === null ? null : { nodeId, text: outcome.message });
        if (outcome.changed) {
          // Main has handed the stored pins to the Graph Service before
          // replying, so the listing this owes already ranks them.
          setEntryPinsRevision((revision) => revision + 1);
        }
      });
    },
    [projectPath, entryPinRequests],
  );
  // P4-7d: the "Revealed / Full map" view — renderer-session state, default
  // Full, reset to Full on a project change (never persisted: Ask First).
  // Applied only in Code Map mode: PR Review always renders Full.
  const [revealView, setRevealView] = useState<RevealViewMode>('full');
  // FIX-5 (P4-8f): the project the toggle belongs to. A project change goes
  // back to Full in the same render (React's "adjust state on a prop change"
  // pattern), so the listing effect never runs with Revealed still on for the
  // new project (its held state is dropped by `loadCodeMap`'s reset).
  const [revealViewProject, setRevealViewProject] = useState(projectPath);
  if (revealViewProject !== projectPath) {
    setRevealViewProject(projectPath);
    setRevealView('full');
  }
  // P4-7d: the held reveal state — keyed by project and section (`revealKey`)
  // and by the map fetch it was listed for. Switching to Full and back keeps
  // it; a section switch or a reload drops it (`loadCodeMap`). Mirrored in a
  // ref so a listing reply settles against the latest value.
  const [revealHeld, setRevealHeld] = useState<HeldReveal | null>(null);
  const revealHeldRef = useRef<HeldReveal | null>(null);
  revealHeldRef.current = revealHeld;
  // P4-7e: the drill graph of the map on screen (`revealDrillGraphFor`: the
  // candidates' own CALLS+USAGE adjacency and the lazy reach, one per map
  // fetch), and that fetch's Nodes for a listing reply's refresh rebase.
  const revealDrillGraphRef = useRef<RevealDrillGraph | null>(null);
  const revealMapNodesRef = useRef<readonly CodeMapNode[]>([]);
  // P4-7d: drops an out-of-order listing reply (with the section check in
  // `revealListingReplyOutcome`).
  const revealListingRequests = useRef(createLatestRequestGuard()).current;
  // P4-7d: "Showing the full map to reach `<name>`" after a navigation to a
  // hidden Node switched to Full; cleared by the next navigation, toggle,
  // mode change or reload, or after `REVEAL_SWITCH_STATUS_MS` (review round 1).
  const [revealSwitchStatus, setRevealSwitchStatus] = useState<string | null>(null);
  // Review round 1: set while a switched navigation is being replayed, so the
  // replay itself doesn't clear the status line it just set.
  const replayingFullNavigationRef = useRef(false);
  // P4-7f: the Node a Back/Forward over a reveal entry centres on once the
  // restored state is laid out (`id`, else the step's own `fallbackId`, if
  // still revealed), and the card that held keyboard focus before it
  // (review round 1: rescued if the restore removed it).
  const [revealFocusRequest, setRevealFocusRequest] = useState<{
    id: string;
    fallbackId: string;
    focusedCard: HTMLElement | null;
  } | null>(null);
  const historyBackButtonRef = useRef<HTMLButtonElement | null>(null);
  const historyForwardButtonRef = useRef<HTMLButtonElement | null>(null);
  // FIX-7: a Back/Forward pressed while it had focus — which button, the
  // step's Node(s) to focus if the step disables it, and when (a request
  // only applies to the history update that follows it, not a later one).
  const historyFocusRequestRef = useRef<{
    button: 'back' | 'forward';
    stepIds: readonly string[];
    at: number;
  } | null>(null);
  // FIX-5: the focus rescue waiting for React Flow to remove the focused card
  // (its observer, and the cap after which it gives up).
  const revealFocusRescueRef = useRef<{ observer: MutationObserver; cap: ReturnType<typeof setTimeout> } | null>(null);
  const cancelRevealFocusRescue = useCallback(() => {
    const pending = revealFocusRescueRef.current;
    if (pending !== null) {
      pending.observer.disconnect();
      clearTimeout(pending.cap);
      revealFocusRescueRef.current = null;
    }
  }, []);
  // P4-7f: the latest drill or Back/Forward announcement in the Panel's one
  // status line. Review round 1: it stays until the next event (a drill, a
  // navigation, a toggle, a mode change or a reload) — no 8 s clear, unlike
  // the switch-to-Full message — and an identical text is blanked and set
  // again on the next frame so it is announced again (`announcementSteps`).
  const [revealAnnouncement, setRevealAnnouncement] = useState<string | null>(null);
  const revealAnnouncementRef = useRef<string | null>(null);
  const revealAnnouncementFrameRef = useRef<number | null>(null);
  const clearRevealAnnouncement = useCallback(() => {
    if (revealAnnouncementFrameRef.current !== null) {
      cancelAnimationFrame(revealAnnouncementFrameRef.current);
      revealAnnouncementFrameRef.current = null;
    }
    revealAnnouncementRef.current = null;
    setRevealAnnouncement(null);
  }, []);
  const announceReveal = useCallback((text: string) => {
    if (revealAnnouncementFrameRef.current !== null) {
      cancelAnimationFrame(revealAnnouncementFrameRef.current);
      revealAnnouncementFrameRef.current = null;
    }
    setRevealSwitchStatus(null);
    const [first, then] = announcementSteps(revealAnnouncementRef.current, text);
    revealAnnouncementRef.current = first ?? text;
    setRevealAnnouncement(first ?? text);
    if (then !== undefined) {
      revealAnnouncementFrameRef.current = requestAnimationFrame(() => {
        revealAnnouncementFrameRef.current = null;
        revealAnnouncementRef.current = then;
        setRevealAnnouncement(then);
      });
    }
  }, []);
  useEffect(
    () => () => {
      if (revealAnnouncementFrameRef.current !== null) {
        cancelAnimationFrame(revealAnnouncementFrameRef.current);
      }
    },
    [],
  );
  // P4-7d: a navigation that switched to Full, replayed once Full is laid out.
  const pendingFullNavigationRef = useRef<PendingFullNavigation | null>(null);
  // P4-7d (review round 1: explicit toggles only — `revealViewRequestForToggle`
  // / `decideRevealView`): the view change still owed to the viewport — fit
  // the candidates on entering Revealed; on leaving it, restore the Full
  // viewport saved on entry (same map fetch) or fit the full map.
  const revealViewRequestRef = useRef<RevealViewRequest | null>(null);
  const fullViewportRef = useRef<SavedFullViewport | null>(null);
  // Review round 1: the user moved the view since Revealed last fitted (a
  // refresh's listing re-fits only when they haven't).
  const revealUserMovedRef = useRef(false);
  // FIX-7: the viewport the last Revealed fit set, and the drawn state it
  // fitted. A re-layout from measured card sizes re-fits only while both are
  // still current (`handleNodesChange`), so the fit covers the cards as drawn.
  const revealFitMarkRef = useRef<{ viewport: Viewport; state: RevealState | null } | null>(null);
  const revealDrawnStateRef = useRef<RevealState | null>(null);
  // P5-f founder decision (2026-10-19): the viewport the last automatic Full
  // fit set (the first fit, a toggle's fit, or a re-fit), for the map it was
  // fitted on. A Full re-layout from measured card sizes fits again only
  // while the view is still exactly that (no pan, zoom or centring since).
  const fullFitMarkRef = useRef<{ viewport: Viewport; key: string | null; mapStamp: readonly CodeMapEdge[] | null } | null>(null);
  const fullRefitPendingRef = useRef(false);
  // The current view, project/section key and map fetch, for the toggle
  // handler below (synced each render, further down).
  const revealViewRef = useRef<RevealViewMode>('full');
  revealViewRef.current = revealView;
  const revealMapRef = useRef<{ key: string | null; mapStamp: readonly CodeMapEdge[] | null }>({
    key: null,
    mapStamp: null,
  });
  const changeRevealView = useCallback((next: RevealViewMode) => {
    pendingFullNavigationRef.current = null;
    setRevealSwitchStatus(null);
    clearRevealAnnouncement();
    const { request, saved } = revealViewRequestForToggle({
      from: revealViewRef.current,
      to: next,
      key: revealMapRef.current.key,
      mapStamp: revealMapRef.current.mapStamp,
      viewport: reactFlowInstanceRef.current?.getViewport() ?? null,
      saved: fullViewportRef.current,
    });
    if (request !== null) {
      revealViewRequestRef.current = request;
      fullViewportRef.current = saved;
      revealUserMovedRef.current = false;
      // Review round 1: cluster expansions belong to one view's layout.
      setExpandedClusterIds(new Set());
    }
    setRevealView(next);
  }, []);
  // P0-1 (2026-09-24): the three family toggles above, bundled once for the
  // two surfaces that render risk signals (the Node card, via `layoutNodes`'
  // own separate scalar props, and the Node Detail panel below). Passing one
  // object rather than three loose booleans is what makes it impossible for
  // the second surface to silently honor a subset of them.
  const riskSignalToggles: RiskSignalFamilyToggles = {
    showDeterministicSignals,
    showLlmJudgment,
    showIngestedFindings,
  };
  // Story 3.1 (Phase 2): PR Review Mode's own base-ref text and its
  // `computeDiffScope` result state — CodeMap-owned (Design Notes: "matches
  // this codebase's existing division of responsibility ... App.tsx only
  // owns cross-cutting shell state like which mode is active"), mirroring
  // `pathQuery`/`pathTrace`'s own separate-input-vs-result-state split just
  // above. Neither resets on a `mode` toggle — only on a `projectPath`
  // change (the effect below) — see `CodeMapProps.mode`'s own doc comment.
  const [baseRefInput, setBaseRefInput] = useState('');
  const [diffScopeState, setDiffScopeState] = useState<DiffScopeState>({ status: 'idle' });
  // Correlates a `computeDiffScope` response back to the trigger click that
  // started it — the same stale-response guard `pathTraceRequestIdRef`
  // already establishes for `tracePath`: bumped both on every trigger click
  // and on the `projectPath`-reset effect below, so a request abandoned by
  // a project switch (or superseded by a second trigger click) can never
  // apply its late reply over whatever the user is now looking at.
  const diffScopeRequestIdRef = useRef(0);
  // P3-10: reports the diff scope's sync time to `App.tsx` at exactly the
  // points `diffScopeState` settles (`diffScopeSyncTimeFor`: never on
  // `error`) or resets. Held in a ref so a new callback identity can never
  // re-run the `projectPath` reset effect or re-create the reload callbacks.
  const onDiffScopeSyncedRef = useRef(onDiffScopeSynced);
  useEffect(() => {
    onDiffScopeSyncedRef.current = onDiffScopeSynced;
  }, [onDiffScopeSynced]);
  // The project whose sync time `App.tsx` currently holds from this map, so a
  // reset reports `null` only when there is a time to clear — and under the
  // project it was recorded for, never the one just switched to.
  const diffScopeSyncHeldForRef = useRef<string | null>(null);
  const clearDiffScopeSync = useCallback(() => {
    const heldFor = diffScopeSyncHeldForRef.current;
    if (heldFor === null) {
      return;
    }
    diffScopeSyncHeldForRef.current = null;
    onDiffScopeSyncedRef.current(heldFor, null);
  }, []);
  // Story 3.2 (Phase 2): the combined blast-radius expansion's own result
  // state and the stepper's current depth — CodeMap-owned, same division-of-
  // responsibility reasoning as `baseRefInput`/`diffScopeState` just above.
  // P0-5: `blastRadiusDepth` defaults to `BLAST_RADIUS_DEFAULT_HOPS` — the
  // same bound the Blast Radius badge counts, so a one-Node diff's default
  // highlight is exactly that Node's badge set — and is reset to it alongside
  // `blastRadiusState` at each of its own reset points (never left stale at
  // a deeper depth from a previous diff scope). Once a result resolves, it is
  // clamped to that result's own max depth via `initialBlastRadiusDepth`.
  const [blastRadiusState, setBlastRadiusState] = useState<BlastRadiusState>({ status: 'idle' });
  // W-060: why results vanished on a refresh — set when `refreshCodeMap`
  // clears a trace or diff that was on screen, gone once the user runs one
  // again, dismisses it, or the map reloads.
  const [refreshClearedNoteText, setRefreshClearedNoteText] = useState<string | null>(null);
  const refreshClearableRef = useRef({ pathTrace, diffScopeState, blastRadiusState });
  refreshClearableRef.current = { pathTrace, diffScopeState, blastRadiusState };
  useEffect(() => {
    if (pathTrace.status !== 'idle' || diffScopeState.status !== 'idle') {
      setRefreshClearedNoteText(null);
    }
  }, [pathTrace.status, diffScopeState.status]);
  const [blastRadiusDepth, setBlastRadiusDepth] = useState(BLAST_RADIUS_DEFAULT_HOPS);
  // W-108: the depth stepper's two buttons, for handing focus across at a limit.
  const shallowerButtonRef = useRef<HTMLButtonElement | null>(null);
  const deeperButtonRef = useRef<HTMLButtonElement | null>(null);
  // P4-3d: the metrics table's user sort; `null` is the default order. Reset
  // beside the blast radius at each diff-scope reset point (project change,
  // `loadCodeMap`, `refreshCodeMap`, and the start of `handleComputeDiffScope`),
  // so a new diff scope opens in the default order. A mode toggle keeps it.
  const [prReviewMetricSort, setPrReviewMetricSort] = useState<PrReviewMetricSort | null>(null);
  // Correlates an `expandBlastRadius` response back to the auto-trigger (or
  // reset) that started/invalidated it — same stale-response guard shape as
  // `diffScopeRequestIdRef` just above: bumped on every reset point (project
  // change, `loadCodeMap`, and the instant `handleComputeDiffScope` starts a
  // new computation) so a request abandoned by one of those can never apply
  // its late reply over whatever the user is now looking at.
  const blastRadiusRequestIdRef = useRef(0);
  // Review fix: correlates a `tracePath` response back to the search that
  // started it — the same generation-id pattern `sourceRequestIdRef` below
  // already applies to `readSourceRange`, and Phase 1's own
  // `pendingPathTraceToken` applies on the main-process side. Without this,
  // an in-flight search that resolves *after* a Retry/project reload (which
  // resets `pathTrace` to `'idle'` in `loadCodeMap` below but can't cancel
  // an already-inflight promise) would silently reapply a highlight/
  // step-list/`fitViewToPath` lookup for Node ids belonging to the
  // already-discarded map. Bumped in both `handlePathTraceSubmit` (captured
  // at call time) and `loadCodeMap`'s reset; a response is only applied if
  // it's still the latest.
  const pathTraceRequestIdRef = useRef(0);
  // P4-4 phase 2a: the section on screen, read by Path Trace, diff scope and
  // Blast Radius expansion when they send a request (so the effect that
  // auto-triggers the expansion needs no new dependency) and again when the
  // reply settles (`settleSectionScopedReply`): a reply for a section that
  // is no longer on screen never applies. Synced in a layout effect, so it
  // is current before any reply can settle after the render that changed it.
  const sectionRef = useRef<string | null>(section);
  useLayoutEffect(() => {
    sectionRef.current = section;
  }, [section]);
  const onUnknownSectionRef = useRef(onUnknownSection);
  useEffect(() => {
    onUnknownSectionRef.current = onUnknownSection;
  }, [onUnknownSection]);
  // P0-3: correlates a `refreshCodeMap` reply (see below) with the latest
  // refresh — and is bumped by `loadCodeMap` too, so a full reload started
  // after a refresh can never be overwritten by that refresh's late reply.
  const refreshRequestIdRef = useRef(0);
  // W-010: summaries patched in since the latest load or refresh was asked
  // for — laid over its reply, which may have been built before they were
  // written (`withLateSummaries`). Started afresh by each request.
  const lateSummariesRef = useRef(new Map<string, SummaryProgressUpdate>());
  // Review fix (Phase 4): the query text that actually produced the
  // *currently-displayed* `pathTrace` result — set alongside
  // `pathTraceRequestIdRef` at the top of `runPathTrace`, so it always holds
  // whatever string was actually passed into that call (the input field's
  // text on a fresh search, or a disambiguation candidate's exact `id` on a
  // candidate-pick re-trace). Live `pathQuery` state is NOT a safe substitute
  // here: the input stays editable once a result is showing (only disabled
  // during `searching`), so a user can change its text before clicking
  // Dismiss, and a candidate-pick trace never updates `pathQuery` to the
  // candidate's id at all. `handleDismissPathTrace` reads this ref, never
  // `pathQuery`, when building the diagnostic log entry.
  const lastTracedQueryRef = useRef('');
  // Mirrors `nodeDetail` for `handleRegenerate`'s `.then`/`.catch` (Spec
  // Change Log Round 1) — the same `configRef`-style pattern Settings.tsx
  // already uses to read the LATEST state from inside an async callback
  // without depending on `nodeDetail` itself (which would otherwise force
  // `handleRegenerate` to be recreated, and re-subscribe its own
  // closures, on every panel open/close). Synced synchronously inside
  // `updateNodeDetail` below (review round 2) rather than via a separate
  // `useEffect(() => { nodeDetailRef.current = nodeDetail }, [nodeDetail])`
  // — an effect only flushes after React commits the render it was
  // scheduled from, a theoretical (if unlikely) lag a fast-resolving
  // `regenerateNode()` promise's `.then` could read through: this way the
  // ref is always current the instant `nodeDetail` state changes, with no
  // window in between.
  const nodeDetailRef = useRef<NodeDetailState>({ status: 'closed' });
  const updateNodeDetail = useCallback((next: NodeDetailState) => {
    nodeDetailRef.current = next;
    setNodeDetail(next);
  }, []);
  // Correlates a `readSourceRange` response back to the click that started
  // it (review finding — the same concurrency/correlation bug class as
  // Story 1.2's indexing-status races): clicking Node A then quickly Node B
  // before A's response lands must never let A's stale response overwrite
  // `sourceView` after the user has already moved on to B. Incremented on
  // every activation; a response is only applied if it's still the latest.
  const sourceRequestIdRef = useRef(0);
  // Correlates an `openInEditor` response back to the click that started it
  // (Story 1.10, Phase 2) — same stale-response guard as
  // `sourceRequestIdRef` above: bumped whenever the source overlay opens for
  // a (possibly different) Node or closes, so a late reply for a Node the
  // user has since moved on from (or a closed overlay) never resurrects
  // `openInEditorState`.
  const openInEditorRequestIdRef = useRef(0);

  // Dev-only synthetic-fixture node count (Always: `import.meta.env.DEV`
  // plus `?fixtureNodes=N`) — read once per mount; the URL doesn't change
  // without a reload, so there is nothing to react to.
  const [fixtureNodeCount] = useState(() => readFixtureNodeCount());
  const isDevFixtureMode = fixtureNodeCount !== undefined;

  // Current viewport {x, y, zoom}, driving `computeLOD` — seeded from
  // `onInit`/`getViewport()` and kept live via `onMove` (see the `<ReactFlow>`
  // props below). Not read directly from `useViewport()`: that hook only
  // works in a component rendered *inside* `<ReactFlow>`'s own tree, and
  // this component is the one declaring `<ReactFlow>`, not a descendant of
  // it. `x`/`y` are needed (not just `zoom`) to derive `viewportBounds` for
  // `computeLOD` — see the `lodResult` memo below (review finding: the
  // interface's own frozen Boundaries already call for viewport bounds, not
  // zoom alone).
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  // The `<ReactFlow>` container's own pixel size (via `ResizeObserver` below)
  // — the other half of translating `viewport` into world-space bounds.
  // P4-3a review: the observed element is `CodeMapCanvasFrame`'s div (the
  // canvas itself), not `.code-map`, which is taller by the metrics table's
  // band. A callback ref into state, so the observer re-attaches whenever
  // the canvas remounts (e.g. back from Health Audit Mode).
  const [canvasElement, setCanvasElement] = useState<HTMLDivElement | null>(null);
  // P4-3b: `.code-map`'s own height — canvas plus metrics table — which the
  // divider's clamp is a share of. Measured separately from the canvas
  // (whose height already has the table taken off), so the table's own
  // height never feeds back into its bounds. `null` height: no resize yet
  // (the default share); kept for the session, across mode switches.
  const [mapElement, setMapElement] = useState<HTMLDivElement | null>(null);
  const [mapHeight, setMapHeight] = useState(0);
  const [requestedMetricsTableHeight, setRequestedMetricsTableHeight] = useState<number | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  // W-171: on a small canvas the map controls fold behind one button; this
  // is whether the user has opened them there.
  const [mapControlsOpen, setMapControlsOpen] = useState(false);
  const mapControlsFolded = mapControlsFold(containerSize);
  const mapControlsShown = !mapControlsFolded || mapControlsOpen;
  // FIX-1: the same size as a ref, so `fitViewToPath` reads the latest value
  // without depending on it (a resize must never re-create — and so never
  // re-trigger — the route fit and throw away the user's own pan/zoom).
  const containerSizeRef = useRef({ width: 0, height: 0 });
  // P4-3b review: the size last written to `containerSize` — a divider drag
  // moves `containerSizeRef` ahead of it until `flushCanvasSize`.
  const committedContainerSizeRef = useRef({ width: 0, height: 0 });
  // Clusters the user has clicked/activated to expand (Boundaries &
  // Constraints: "Clicking a cluster removes it from the cluster set for
  // this render"). A cluster's `id` is derived from its current
  // zoom-band/grid-cell coordinates (see `map/lod/index.ts` and
  // `quantizeZoomBand`), which shift whenever the zoom band or pan position
  // changes enough — so this naturally trims on a real zoom-level change
  // rather than needing an explicit reset effect. `MAX_EXPANDED_CLUSTER_IDS`
  // is a defensive cap on top of that (review finding).
  const [expandedClusterIds, setExpandedClusterIds] = useState<Set<string>>(() => new Set());
  // FIX-3: set by `onInit` — this canvas mount hasn't had its first fit yet.
  // Replaces `<ReactFlow fitView>`, whose whole-map fit landed a real
  // ~1,000-Node map below `LOD_ZOOM_THRESHOLD` as a few cluster dots; the
  // effect after `measuredViewportSize` applies `initialViewport` once per
  // mount instead (Health Audit unmounts the canvas, so switching back fits
  // again, exactly as `fitView` did). `canvasInitCount` re-runs that effect.
  // `fittedProjectPath` is the project the last first-fit was for — a
  // project change re-arms the fit (`initialFitDecision`). `CodeMap` is in
  // practice remounted per project (App's `showMap`), so that is defensive.
  const initialFitRef = useRef<InitialFitState>(INITIAL_FIT_STATE);
  // W-024: the view the user left when Health Audit took the canvas away, and
  // the map it was a view of — restored when the canvas comes back for that
  // same project and section, instead of the remount's whole-map fit.
  const parkedViewportRef = useRef<{ viewport: Viewport; projectPath: string | null; section: string | null } | null>(null);
  const viewContextRef = useRef<{ viewport: Viewport; projectPath: string | null; section: string | null }>({
    viewport: { x: 0, y: 0, zoom: 1 },
    projectPath: null,
    section: null,
  });
  const [canvasInitCount, setCanvasInitCount] = useState(0);
  // FIX-3: the canvas stays `visibility: hidden` from `onInit` until its first
  // fit lands, so React Flow's default viewport (zoom 1 at the origin) never
  // paints first.
  const [awaitingFirstFit, setAwaitingFirstFit] = useState(false);
  // W-079: whether this canvas mount's `onInit` has run. React Flow calls it
  // on a timer after the mount, so `awaitingFirstFit` (set there) left the
  // canvas visible, at React Flow's default zoom-1 view, in between. Hidden
  // until both are past; reset while the canvas is unmounted.
  const [canvasInitialized, setCanvasInitialized] = useState(false);
  // FIX-3: bounded per-frame retries while the size is still unmeasured by our
  // own ResizeObserver — React Flow's store may measure first, and nothing
  // else would re-run the effect when it does.
  const [initialFitRetry, setInitialFitRetry] = useState(0);
  // Set from `onInit`; used only to zoom in on an over-`CLUSTER_EXPAND_MAX`
  // cluster (a viewport change, never a data/Graph-Service operation).
  const reactFlowInstanceRef = useRef<ReactFlowInstance<CodeMapAnyFlowNode> | null>(null);

  // Dev-only selection-to-detail timing (Code Map's "Profiling methodology"):
  // set right before a click/activation opens the source view, read back out
  // once `sourceView` actually reaches `'open'` (see the effect below).
  const selectionStartRef = useRef<number | null>(null);
  // W-140: the same, for a card's Source pill (dev fixture mode only).
  const sourceStartRef = useRef<number | null>(null);

  // Story 1.4 Design Notes: "track the most recently `navigateToNode`'d or
  // clicked Node ID in a ref" — a traversal-local concept, not a new global
  // selection state, that lets an edge click resolve to its non-focused
  // endpoint. Set by both `activateNode` (a direct click/keyboard
  // activation) and `centerOnNode` (a traversal via edge/affordance/
  // back/forward).
  const focusedNodeIdRef = useRef<string | null>(null);
  // W-058: the same id as state, so the map can mark that Node's card. Every
  // write to `focusedNodeIdRef` sets it too; edge clicks keep reading the ref.
  const [edgeAnchorId, setEdgeAnchorId] = useState<string | null>(null);

  // Back/forward navigation history (Story 1.4, AD-2 restated): renderer-
  // local ephemeral state only — never persisted, never routed through
  // IPC/main. `stack` holds visited Node ids in traversal order; `index`
  // is the current position within it. Navigating to a new Node (not via
  // Back/Forward) truncates any forward entries past `index` before
  // appending, exactly like a browser's own history stack.
  // P4-7f: an entry is a Node (`{kind: 'node', id}`) or one Revealed drill
  // step (`{kind: 'reveal', before, after, focusId, …}`) — Back undoes the
  // step, Forward redoes it (`HistoryEntry`, `historyMove`).
  const [history, setHistory] = useState<NavigationHistory>({ stack: [], index: -1 });

  // `navigateToNode` needs `flowNodesById`/`flowNodes` (built later, from
  // this same render's `layoutNodes` call) to resolve a target's laid-out
  // position — and the Node Detail panel, path-trace step rows and the
  // toolbar all hold it before that render's `flowNodesById` exists (the
  // caller/callee pills used to be threaded through `layoutNodes` as
  // `data.onNavigate` too, until P2-4 gave them `onShowNeighbors`). Broken the same way `sourceRequestIdRef`
  // breaks its own timing race: a ref holding the real implementation,
  // synced via an effect below, behind a stable wrapper (identity never
  // changes) so neither `flowNodes`' memoization nor `onEdgeClick`/the
  // toolbar need the real implementation in their dependency arrays.
  const navigateToNodeImplRef = useRef<(id: string) => void>(() => {});
  const navigateToNode = useCallback((id: string) => {
    navigateToNodeImplRef.current(id);
  }, []);
  // P2-4: the Node card pills' `onShowNeighbors` — the same stable-wrapper-
  // over-a-ref shape as `navigateToNode` just above, for the same reason:
  // the real implementation needs `adjacency`/`fitViewToPath` (declared
  // later), but a changing callback identity here would re-run `layoutNodes`.
  const showNeighborsImplRef = useRef<(originId: string, direction: NeighborDirection) => void>(() => {});
  const showNeighbors = useCallback((originId: string, direction: NeighborDirection) => {
    showNeighborsImplRef.current(originId, direction);
  }, []);

  const loadCodeMap = useCallback((options?: CodeMapLoadOptions) => {
    // P0-3: this full load shares `refreshRequestIdRef` with
    // `refreshCodeMap`, so whichever started last wins — a slow initial reply
    // can never overwrite a map refreshed after a newer `indexed`, and a
    // refresh started before this reload can never land after it.
    const requestId = ++refreshRequestIdRef.current;
    lateSummariesRef.current = new Map();
    // W-004: the generation this load is for, carried to the settle so the
    // report names the version the drawn data actually came from.
    const requestedDataVersion = loadedDataVersionRef.current;
    setRefreshError(null);
    setRefreshClearedNoteText(null);
    // W-024: a parked view belongs to the map it was a view of.
    parkedViewportRef.current = null;
    // W-016: so does a route waiting to be shown on it.
    pendingRouteRevealRef.current = null;
    setFetchState({ status: 'loading' });
    // Review fix: `history` and `focusedNodeIdRef` are scoped to one
    // fetched map — a Retry (this function is the Retry button's own
    // `onClick`) or a future reload with a different project swaps in an
    // entirely different node/edge set, so stale ids from the previous map
    // must never survive into it (Back/Forward landing nowhere for a Node
    // id that no longer exists, or an edge click resolving against a
    // "focused" Node from a map that's gone).
    setHistory({ stack: [], index: -1 });
    focusedNodeIdRef.current = null;
    setEdgeAnchorId(null);
    // FIX-5 review round 1: a focus rescue belongs to the map it waited on.
    cancelRevealFocusRescue();
    // P4-7d (founder decision 2026-10-04): the held reveal state belongs to
    // one project, section and map — a section switch (or a Retry) drops it,
    // so Revealed restarts from the new map's candidates; a listing still in
    // flight can't land. The toggle itself stays as it is.
    setRevealHeld(null);
    revealHeldRef.current = null;
    revealListingRequests.begin();
    pendingFullNavigationRef.current = null;
    setRevealSwitchStatus(null);
    clearRevealAnnouncement();
    // Review round 1: an owed view can't apply to another project or section.
    revealViewRequestRef.current = null;
    // P4-4 phase 3b: a "not on the current map" notice belongs to the map it
    // was about; a carried diff's check and announcement belong to the
    // switch that started them (a switch starts a fresh one after this).
    setCrossSectionMiss(null);
    setDiffCarryNote(null);
    diffCarryRequestIdRef.current += 1;
    setDiffCarryPending(null);
    // Story 1.8 (Phase 4): a Retry/reload swaps in an entirely different
    // Node set, same reasoning as the history reset just above — a Node
    // Detail panel left open for a Node from the previous map must not
    // survive into this one.
    updateNodeDetail({ status: 'closed' });
    setRegenerateState({ kind: 'idle' });
    // P4-2 phase 3b: the same for a type detail.
    setTypeDetail({ status: 'closed' });
    setTypeGone(false);
    // Story 1.9 (Phase 2): same reasoning as the Node Detail reset just
    // above — a Retry/reload swaps in an entirely different Node/edge set,
    // so a highlighted route or step list from the previous map must not
    // survive into this one. Bumping the request id too (review fix) means
    // an already-inflight `tracePath` promise from before this reload can
    // no longer apply its result once it resolves — see
    // `pathTraceRequestIdRef`'s own doc comment.
    setPathTrace({ status: 'idle' });
    pathTraceRequestIdRef.current += 1;
    // Review finding (Edge Case Hunter): a Retry/re-index for the SAME
    // `projectPath` (e.g. Story 1.8's refresh flow) swaps in a fresh
    // fetched Node set without `projectPath` itself ever changing — the
    // `projectPath`-keyed reset effect below therefore never fires, so a
    // previously-resolved `diffScopeState.nodeIds` would keep referencing
    // Node ids from the map that's gone, same "stale ids from the previous
    // map must never survive" reasoning the history/Node-Detail/Path-Trace
    // resets just above already apply. A stale diff scope is more actively
    // misleading than an empty one (spurious/missing "Changed" treatment
    // with no indication it's out of date), so this resets to `'idle'`
    // rather than trying to preserve it — the user re-triggers explicitly,
    // consistent with this phase's own no-auto-trigger design.
    setBaseRefInput('');
    setDiffScopeState({ status: 'idle' });
    clearDiffScopeSync();
    diffScopeRequestIdRef.current += 1;
    // Story 3.2 (Phase 2, Always): "Resets to idle whenever the diff scope
    // changes ... or the project changes/reindexes — mirrors the three
    // existing `diffScopeState` reset points exactly" — a Retry/reindex swaps
    // in a fresh Node/edge set (and, via the reset just above, a fresh
    // `diffScopeState`), so a previously-resolved blast radius keyed off the
    // now-gone map's Node ids must not survive either. Bumping the request id
    // invalidates any still-in-flight `expandBlastRadius` call from before
    // this reload the same way `diffScopeRequestIdRef` just above does.
    setBlastRadiusState({ status: 'idle' });
    setBlastRadiusDepth(BLAST_RADIUS_DEFAULT_HOPS);
    setPrReviewMetricSort(null);
    blastRadiusRequestIdRef.current += 1;
    if (import.meta.env.DEV && fixtureNodeCount !== undefined) {
      // Dynamic import, gated directly on the statically-known
      // `import.meta.env.DEV` — not just the runtime-derived
      // `fixtureNodeCount` (review finding: a static top-level import of
      // `devFixture.ts`, even only ever *called* behind a runtime check,
      // still shipped in a real production build regardless — confirmed by
      // grepping a production bundle for `devFixture.ts`'s own
      // `fixture://`/`fixtures/module-*` string literals and finding them
      // present. Gating the dynamic `import()` call itself on the literal
      // `import.meta.env.DEV` lets the bundler constant-fold this whole
      // branch to unreachable in a production build and drop the module).
      import('./devFixture')
        .then(({ generateSyntheticCodeMap }) => {
          const synthetic = generateSyntheticCodeMap(fixtureNodeCount, DEV_FIXTURE_EDGE_FANOUT);
          setFetchState({
            status: 'ready',
            nodes: synthetic.nodes,
            edges: synthetic.edges,
            hiddenByScope: 0,
            appliedScope: [],
            foldedTypes: [],
          });
        })
        .catch((error: unknown) => {
          setFetchState({
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        });
      return;
    }
    // P4-4 phase 1c: the map of the section on screen (`sectionRef`, synced
    // in a layout effect, so it is already the new section when the
    // section-keyed effect below calls this). On fast switching, main keeps
    // only the latest waiting request and answers the others "superseded"
    // (P5-d); only the latest one's reply applies (the shared
    // `refreshRequestIdRef` check below).
    const requestedSection = sectionRef.current;
    getCodeMapFromMain(requestedSection, options?.force === true)
      .then((result) => {
        if (requestId !== refreshRequestIdRef.current) {
          return;
        }
        if (result.status === 'ok') {
          // W-004: a full load serves the generation it was started for.
          servedDataVersionRef.current = requestedDataVersion;
          setFetchState({
            status: 'ready',
            nodes: withLateSummaries(result.nodes, lateSummariesRef.current),
            edges: result.edges,
            hiddenByScope: result.hiddenByScope,
            appliedScope: result.appliedScope,
            foldedTypes: result.foldedTypes,
            foldedModules: result.foldedModules,
            section: result.section,
            sections: result.sections,
            ...(result.crossSectionEdges !== undefined ? { crossSectionEdges: result.crossSectionEdges } : {}),
          });
          return;
        }
        // P4-4 phase 1c: the section left the allowlist — the shell falls
        // back to `all` (status text, never this error state), and the
        // section change reloads. The map stays `loading` until then.
        if (handOffUnknownSection(result, requestedSection, onUnknownSectionRef.current)) {
          return;
        }
        setFetchState({ status: 'error', message: codeMapFailureMessage(result) });
      })
      .catch((error: unknown) => {
        if (requestId !== refreshRequestIdRef.current) {
          return;
        }
        // NFR4: no silent failure — a rejected IPC call surfaces the same
        // explicit error/retry state as a reported `{status: 'error'}`.
        setFetchState({
          status: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }, [fixtureNodeCount, clearDiffScopeSync, cancelRevealFocusRescue]);

  // P4-4 phase 1c: `section` is a dependency so that a switch reloads the
  // map through this same full reset — history, Node and type detail, Path
  // Trace, the diff scope and base ref (and their sync), Blast Radius — and
  // the canvas remounts for the new Node set (its first fit re-arms).
  // P4-4 phase 3b (founder decision 2026-10-04): a switch out of a PR Review
  // with a diff to carry (`diffScopeCarryCandidate`, read from the render
  // that changed the section — before this reset) starts its carry check
  // right after the reset.
  const loadedSectionRef = useRef<string | null>(section);
  const diffCarrySourceRef = useRef({ mode, diffScopeState, baseRefInput });
  diffCarrySourceRef.current = { mode, diffScopeState, baseRefInput };
  useEffect(() => {
    const from = loadedSectionRef.current;
    loadedSectionRef.current = section;
    const carry = diffScopeCarryCandidate({ ...diffCarrySourceRef.current, from, to: section });
    loadCodeMap();
    if (carry !== null) {
      startDiffScopeCarryRef.current(carry);
    }
  }, [loadCodeMap, section]);

  /**
   * P0-3: refetch the map after a new `indexed` for the same project
   * (`dataVersion` bump) WITHOUT `loadCodeMap`'s full reset — the canvas
   * stays mounted on the previous data while the fetch is in flight, so the
   * viewport, Back/Forward history and focused Node all survive (Node ids are
   * content-stable across re-index, so history entries keep resolving).
   *
   * What does reset is every query result computed against the previous
   * index — a Path Trace route, a diff scope and its blast radius — since
   * showing those against the refreshed map would be serving stale
   * structural data as current (EXPERIENCE.md). Their request ids are bumped
   * too, so an in-flight reply from before the refresh can't land after it.
   * An open Node Detail panel is re-pointed at the refreshed copy of its
   * Node, or closed if that Node is gone.
   */
  const refreshCodeMap = useCallback((options?: CodeMapLoadOptions) => {
    if (isDevFixtureMode) {
      // A synthetic fixture has no index behind it to refresh from.
      return;
    }
    const requestId = ++refreshRequestIdRef.current;
    lateSummariesRef.current = new Map();
    // W-004: the generation this refresh is for, carried to the settle so the
    // report names the version the drawn data actually came from.
    const requestedDataVersion = loadedDataVersionRef.current;
    setRefreshError(null);
    // W-060: say what this reset clears from the screen, and why.
    {
      const shown = refreshClearableRef.current;
      setRefreshClearedNoteText(
        refreshClearedNote({
          pathTrace: shown.pathTrace.status === 'found' || shown.pathTrace.status === 'neighbors',
          diffScope: shown.diffScopeState.status === 'resolved',
          blastRadius: shown.diffScopeState.status === 'resolved' && shown.blastRadiusState.status === 'resolved',
        }),
      );
    }
    setPathTrace({ status: 'idle' });
    pathTraceRequestIdRef.current += 1;
    pendingRouteRevealRef.current = null;
    // P4-4 phase 3b: a refresh resets the diff, so a carry still in flight
    // must not re-run it.
    setDiffCarryNote(null);
    diffCarryRequestIdRef.current += 1;
    setDiffCarryPending(null);
    setDiffScopeState({ status: 'idle' });
    clearDiffScopeSync();
    diffScopeRequestIdRef.current += 1;
    setBlastRadiusState({ status: 'idle' });
    setBlastRadiusDepth(BLAST_RADIUS_DEFAULT_HOPS);
    setPrReviewMetricSort(null);
    blastRadiusRequestIdRef.current += 1;
    // The decision lives in `resolveRefreshOutcome` (sessionView.ts, unit
    // tested); this only carries it out.
    const settle = (reply: CodeMapFetchReply) => {
      const openDetail = nodeDetailRef.current;
      const outcome = resolveRefreshOutcome({
        requestId,
        latestRequestId: refreshRequestIdRef.current,
        reply,
        hasReadyData: fetchStateRef.current.status === 'ready',
        openDetailNodeId: openDetail.status === 'open' ? openDetail.node.id : null,
      });
      switch (outcome.kind) {
        case 'ignore':
          return;
        case 'keep-with-error':
          // The last completed map stays on screen (P0-3 Always: the map
          // stays mounted) — only a map-level notice says the refresh failed.
          setRefreshError(outcome.message);
          return;
        case 'replace-with-error':
          setFetchState({ status: 'error', message: outcome.message });
          // P4-2 phase 3b: no map, so no type detail and no "is a type" notice.
          setTypeDetail((current) => foldedTypeStateAfterRefresh(outcome, current, IDLE_TRACE).typeDetail);
          setPathTrace((current) => foldedTypeStateAfterRefresh(outcome, CLOSED_TYPE, current).pathTrace);
          setTypeGone(false);
          return;
        case 'apply':
          servedDataVersionRef.current = requestedDataVersion;
          setFetchState({
            status: 'ready',
            nodes: outcome.nodes,
            edges: outcome.edges,
            hiddenByScope: outcome.hiddenByScope,
            appliedScope: outcome.appliedScope,
            foldedTypes: outcome.foldedTypes,
            ...(outcome.foldedModules !== undefined ? { foldedModules: outcome.foldedModules } : {}),
            ...(outcome.section !== undefined ? { section: outcome.section } : {}),
            ...(outcome.sections !== undefined ? { sections: outcome.sections } : {}),
            ...(outcome.crossSectionEdges !== undefined ? { crossSectionEdges: outcome.crossSectionEdges } : {}),
          });
          // P4-2 phase 3b: an open type detail and an "is a type" notice
          // follow their types to the fresh map, or close/clear when gone.
          setTypeDetail((current) => foldedTypeStateAfterRefresh(outcome, current, IDLE_TRACE).typeDetail);
          setPathTrace((current) => foldedTypeStateAfterRefresh(outcome, CLOSED_TYPE, current).pathTrace);
          setTypeGone(false);
          // W-061: history and the edge-click anchor survive a refresh (P0-3),
          // but never for a Node the re-index deleted — Back/Forward or an
          // edge click would otherwise resolve to a Node no longer on the map.
          {
            const liveIds = new Set(outcome.nodes.map((node) => node.id));
            setHistory((previous) => historyWithoutMissingNodes(previous, (id) => liveIds.has(id)));
            if (focusedNodeIdRef.current !== null && !liveIds.has(focusedNodeIdRef.current)) {
              focusedNodeIdRef.current = null;
              setEdgeAnchorId(null);
            }
          }
          if (outcome.nodeDetail.kind === 'close') {
            updateNodeDetail({ status: 'closed' });
            setRegenerateState({ kind: 'idle' });
          } else if (outcome.nodeDetail.kind === 'repoint') {
            updateNodeDetail({ status: 'open', node: outcome.nodeDetail.node });
          }
          return;
      }
    };
    const requestedSection = sectionRef.current;
    getCodeMapFromMain(requestedSection, options?.force === true)
      .then((result) => {
        // P4-4 phase 1c: a refresh (new index, e.g. after a scope change) can
        // find the section gone — the same fallback to `all` as a load.
        if (
          requestId === refreshRequestIdRef.current &&
          handOffUnknownSection(result, requestedSection, onUnknownSectionRef.current)
        ) {
          return;
        }
        settle(
          result.status === 'ok'
            ? {
                kind: 'ok',
                // W-010: and the Node Detail panel is re-pointed at these.
                nodes: withLateSummaries(result.nodes, lateSummariesRef.current),
                edges: result.edges,
                hiddenByScope: result.hiddenByScope,
                appliedScope: result.appliedScope,
                foldedTypes: result.foldedTypes,
                foldedModules: result.foldedModules,
                section: result.section,
                sections: result.sections,
                ...(result.crossSectionEdges !== undefined ? { crossSectionEdges: result.crossSectionEdges } : {}),
              }
            : { kind: 'failed', message: codeMapFailureMessage(result) },
        );
      })
      .catch((error: unknown) => {
        settle({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
      });
  }, [isDevFixtureMode, updateNodeDetail, clearDiffScopeSync]);

  // The version present at mount was already covered by `loadCodeMap` just
  // above — only a later change is a refresh.
  const loadedDataVersionRef = useRef(dataVersion);
  useEffect(() => {
    if (dataVersion === loadedDataVersionRef.current) {
      return;
    }
    loadedDataVersionRef.current = dataVersion;
    refreshCodeMap();
  }, [dataVersion, refreshCodeMap]);

  // P5-b founder decision 2: the map's two Retry buttons (a failed load, a
  // failed refresh) always force a fresh read; a section switch, a load and
  // a `dataVersion` refresh may be served from the Graph Service's cache.
  const retryLoad = useCallback(() => loadCodeMap({ force: true }), [loadCodeMap]);
  const retryRefresh = useCallback(() => refreshCodeMap({ force: true }), [refreshCodeMap]);

  // Story 1.5 Phase 2: incoming batched summary-generation progress patches
  // the already-rendered node set in place — never a full remap/refetch
  // (Code Map: "patch the already-rendered node set in place"), so the map
  // stays exactly where the user left it (viewport, expanded clusters,
  // selection) while summaries fill in around them. A `Map` lookup (built
  // fresh per event, `updated` batches are small — see
  // `PROGRESS_FLUSH_BATCH_SIZE` in summary-generator.ts) is cheap next to
  // re-running `layoutNodes`/`computeLOD` on every batch.
  useEffect(() => {
    const unsubscribe = window.driller.onSummaryProgress((message) => {
      // Structural correlation (review finding, Medium) — see `CodeMapProps.
      // projectPath`'s doc comment. Previously relied entirely on the
      // backend never sending a stale message; this is a defensive filter
      // on the renderer side too.
      if (message.path !== projectPath) {
        return;
      }
      const updatesById = new Map(message.updated.map((update) => [update.id, update]));
      if (updatesById.size === 0) {
        return;
      }
      // W-010: kept for a reply still in flight, which may predate them.
      for (const [id, update] of updatesById) {
        lateSummariesRef.current.set(id, update);
      }
      setFetchState((previous) => {
        if (previous.status !== 'ready') {
          // The map isn't showing this fetch's Nodes (yet, or anymore) —
          // nothing to patch. A same-session late arrival for a since-
          // discarded map is simply dropped, matching the same
          // stale-response handling `openSourceForNode` already applies.
          return previous;
        }
        let changed = false;
        const nodes = previous.nodes.map((node) => {
          const update = updatesById.get(node.id);
          if (update === undefined) {
            return node;
          }
          changed = true;
          return withSummaryProgress(node, update);
        });
        return changed ? { ...previous, nodes } : previous;
      });
      // P0-1 (2026-09-24): the open Node Detail panel holds its OWN copied
      // `CodeMapNode`, so patching `fetchState` alone left it frozen at
      // whatever the Node looked like when it was opened. Story 1.8 never
      // hit this — the panel was reachable only for a `'ready' && stale`
      // Node, which by definition is not still generating. Now that
      // activation opens it for any Node, a Node opened mid-generation would
      // otherwise read "Summary pending…" forever while the card behind the
      // overlay quietly filled in.
      //
      // Read through `nodeDetailRef` (kept in sync synchronously by
      // `updateNodeDetail`), and patch only when this batch actually carries
      // this Node — the same shape `handleRegenerate`'s own late-reply path
      // already uses.
      const openDetail = nodeDetailRef.current;
      if (openDetail.status === 'open') {
        const update = updatesById.get(openDetail.node.id);
        if (update !== undefined) {
          updateNodeDetail({ status: 'open', node: withSummaryProgress(openDetail.node, update) });
        }
      }
    });
    return unsubscribe;
  }, [projectPath, updateNodeDetail]);

  // W-003: the same patch-in-place treatment for LLM judgments. The channel
  // has existed since Story 2.2 Phase 2 and nothing consumed it, so a Node
  // whose judgment finished after this fetch kept a `riskSignals` array with
  // no `'llm-judgment'` member for the rest of the session — the Risk Overlay
  // missed its callout and, worse, `riskCountForNode` undercounted, which is
  // what Health Audit ranks and bands by. A project's first-ever open lands in
  // Health Audit, so that is exactly when generation is least likely to be
  // finished.
  //
  // `applyLlmJudgment` decides WHERE the signal goes, because the order has to
  // match what a fetch would have produced (`buildRiskSignals`, and
  // `lookup_node` through the same service-side code) — see its doc comment.
  // Deliberately a second effect rather than a branch inside the summary one:
  // the two streams are independent by design (AD-8), and sharing a subscriber
  // would couple their unsubscribe lifetimes for no gain.
  useEffect(() => {
    const unsubscribe = window.driller.onLlmJudgmentProgress((message) => {
      // Same structural correlation as the summary stream above: a batch for a
      // project this map is not showing changes nothing.
      if (message.path !== projectPath) {
        return;
      }
      const judgmentsById = new Map(message.updated.map((update) => [update.id, update.judgment]));
      if (judgmentsById.size === 0) {
        return;
      }
      setFetchState((previous) => {
        if (previous.status !== 'ready') {
          return previous;
        }
        let changed = false;
        const nodes = previous.nodes.map((node) => {
          const judgment = judgmentsById.get(node.id);
          if (judgment === undefined) {
            return node;
          }
          const patched = applyLlmJudgment(node, judgment);
          if (patched !== node) {
            changed = true;
          }
          return patched;
        });
        return changed ? { ...previous, nodes } : previous;
      });
      // The open Node Detail panel holds its own copy of the Node, for the
      // same reason the summary patch above has to touch it: a Node opened
      // mid-generation would otherwise show no judgment until it is reopened.
      const openDetail = nodeDetailRef.current;
      if (openDetail.status === 'open') {
        const judgment = judgmentsById.get(openDetail.node.id);
        if (judgment !== undefined) {
          const patched = applyLlmJudgment(openDetail.node, judgment);
          if (patched !== openDetail.node) {
            updateNodeDetail({ status: 'open', node: patched });
          }
        }
      }
    });
    return unsubscribe;
  }, [projectPath, updateNodeDetail]);

  // W-005: and the same for staleness. `detectStaleness` runs fire-and-forget
  // after every real fetch and used to write its verdict into the Node record
  // and tell nobody, so the card kept whatever `stale` its own fetch had
  // carried — while `lookup_node`, which derives live from those records,
  // already reported the new value. The agent surface and the human surface
  // disagreeing about one Node is the failure FR15 exists to prevent, and it
  // ran in the direction the UI loses: the human was the stale one.
  //
  // The service reports only CHANGED verdicts, so a batch arriving here always
  // means something to redraw; `stale` is a plain boolean, so unlike a
  // judgment there is no position to get right.
  useEffect(() => {
    const unsubscribe = window.driller.onStalenessProgress((message) => {
      if (message.path !== projectPath) {
        return;
      }
      const staleById = new Map(message.updated.map((update) => [update.id, update.stale]));
      if (staleById.size === 0) {
        return;
      }
      setFetchState((previous) => {
        if (previous.status !== 'ready') {
          return previous;
        }
        let changed = false;
        const nodes = previous.nodes.map((node) => {
          const stale = staleById.get(node.id);
          if (stale === undefined || node.stale === stale) {
            return node;
          }
          changed = true;
          return { ...node, stale };
        });
        return changed ? { ...previous, nodes } : previous;
      });
      // The open panel holds its own copy, same as both streams above — and
      // this is the panel that writes the verdict out in words ("Not stale."
      // vs the Staleness Indicator), so leaving it unpatched would be the most
      // visible version of the bug.
      const openDetail = nodeDetailRef.current;
      if (openDetail.status === 'open') {
        const stale = staleById.get(openDetail.node.id);
        if (stale !== undefined && openDetail.node.stale !== stale) {
          updateNodeDetail({ status: 'open', node: { ...openDetail.node, stale } });
        }
      }
    });
    return unsubscribe;
  }, [projectPath, updateNodeDetail]);

  // Story 3.1 (Phase 2, Always): "PR-Review-specific state ... resets
  // whenever `projectPath` changes" — mirrors every other per-project
  // renderer-state reset this session (Settings.tsx's `prBotConfig`/
  // `ingestionRun`, this same file's own `showLlmJudgment` etc. never
  // leaking across projects, per this story's own Boundaries &
  // Constraints). Bumping `diffScopeRequestIdRef` too (same reasoning as
  // `loadCodeMap`'s own `pathTraceRequestIdRef` bump) invalidates any
  // still-in-flight `computeDiffScope` call from the project being left,
  // so its late reply can never resolve into the newly-opened project's
  // state. Deliberately does NOT depend on `mode` — a mode toggle alone
  // must never clear this (`CodeMapProps.mode`'s own doc comment).
  useEffect(() => {
    setBaseRefInput('');
    setDiffScopeState({ status: 'idle' });
    clearDiffScopeSync();
    diffScopeRequestIdRef.current += 1;
    // Story 3.2 (Phase 2, Always): same "resets whenever ... the project
    // changes" reasoning as the `diffScopeState` reset just above — a project
    // switch swaps in an entirely different Node set, so a blast radius
    // computed against the previous project's Node ids must not survive
    // into the new one. Also deliberately does NOT depend on `mode`, same
    // reasoning as the reset above.
    setBlastRadiusState({ status: 'idle' });
    setBlastRadiusDepth(BLAST_RADIUS_DEFAULT_HOPS);
    setPrReviewMetricSort(null);
    blastRadiusRequestIdRef.current += 1;
    // FIX-5 (P4-8e): a diff-scope carry check still in flight belongs to the
    // project being left — its line goes, and its late reply re-runs nothing.
    setDiffCarryNote(null);
    diffCarryRequestIdRef.current += 1;
    setDiffCarryPending(null);
    // (P4-7d's reset to Full on a project change happens during render — see
    // `revealViewProject` — so no effect ever runs Revealed for the new project.)
  }, [projectPath, clearDiffScopeSync]);

  /**
   * Story 3.1 (Phase 2): the base-ref trigger's own click handler — the
   * explicit "select a base ref" action (Boundaries & Constraints: "does
   * not auto-trigger `computeDiffScope`"). A blank/whitespace-only input is
   * passed through as `undefined` (Boundaries & Constraints: "an empty
   * input on trigger means 'omit,' triggering auto-resolution, exactly
   * matching Phase 1's own supported path") — `window.driller.
   * computeDiffScope`'s own `baseRef` parameter is already optional for
   * exactly this reason.
   *
   * Same staleness-guard shape as `runPathTrace` above: a fresh
   * `requestId` is minted and captured before the async call, then checked
   * again once it resolves/rejects — a project switch (which bumps this
   * same ref in the reset effect above) in the meantime must not let a
   * since-superseded reply apply a changed-Node set that no longer belongs
   * to the project now on screen.
   */
  // P4-4 phase 3b (founder decision 2026-10-04): the diff-scope run itself,
  // for an explicit base-ref value — the button's path (`handleComputeDiffScope`)
  // and a section switch's automatic re-run (`startDiffScopeCarry`) alike, so
  // both share these stale-reply guards.
  const runDiffScope = useCallback((rawBaseRef: string) => {
    if (projectPath === null) {
      return;
    }
    const requestId = ++diffScopeRequestIdRef.current;
    const trimmedBaseRef = rawBaseRef.trim();
    // Review finding (Blind Hunter): the input's own visible value never
    // reflected the trimmed text that was actually sent — a `" main "`
    // submission left the untrimmed string on screen afterward even though
    // `"main"` (trimmed) was what was actually diffed against.
    setBaseRefInput(trimmedBaseRef);
    setDiffScopeState({ status: 'loading' });
    // Review fix (Edge Case Hunter + Verification Gap, High): resetting
    // `blastRadiusState` only once the new `computeDiffScope` call *settles*
    // (in `.then`/`.catch` below) left a window — for the whole duration of
    // this new request — where `blastRadiusNodeIds` (gated on `mode`/
    // `blastRadiusState.status` alone, never on `diffScopeState.status`)
    // kept rendering the *previous* diff scope's blast-radius highlight
    // while the toolbar already said "Computing…" for the new one; a late
    // reply from a still-in-flight previous `expandBlastRadius` call could
    // also still apply during that window. Resetting synchronously here,
    // the instant a genuinely new diff-scope computation starts (mirrors
    // `diffScopeState` itself moving to `'loading'` on the very same line),
    // closes that window entirely instead of only closing it once the new
    // diff scope resolves. The auto-trigger effect below (guarded on
    // `blastRadiusState.status === 'idle'`) picks this back up and re-fires
    // on its own once `diffScopeState` lands on a `'resolved'` status with a
    // non-empty `nodeIds` set — no separate reset is needed in `.then`/
    // `.catch` below anymore, since this one already covers both outcomes.
    setBlastRadiusState({ status: 'idle' });
    setBlastRadiusDepth(BLAST_RADIUS_DEFAULT_HOPS);
    setPrReviewMetricSort(null);
    blastRadiusRequestIdRef.current += 1;
    // P4-4 phase 2a: the diff is scoped to the section on screen.
    const requestedSection = sectionRef.current;
    window.driller
      .computeDiffScope(projectPath, trimmedBaseRef.length > 0 ? trimmedBaseRef : undefined, requestedSection ?? undefined)
      .then((reply: DiffScopeResult) => {
        if (diffScopeRequestIdRef.current !== requestId) {
          return;
        }
        settleSectionScopedReply(reply, requestedSection, sectionRef.current, {
          apply: (result) => {
            // P3-10: every settle but `error` is a completed sync; an error
            // keeps whatever time was held.
            const syncedAt = diffScopeSyncTimeFor(result, Date.now());
            if (syncedAt !== null) {
              diffScopeSyncHeldForRef.current = projectPath;
              onDiffScopeSyncedRef.current(projectPath, syncedAt);
            }
            setDiffScopeState(diffScopeStateFromResult(result));
          },
          unknownSection: (gone) => {
            // The section left the allowlist: no diff scope, no sync time;
            // the shell falls back to `all`.
            setDiffScopeState({ status: 'idle' });
            clearDiffScopeSync();
            onUnknownSectionRef.current?.(gone);
          },
        });
      })
      .catch((error: unknown) => {
        if (diffScopeRequestIdRef.current !== requestId || requestedSection !== sectionRef.current) {
          return;
        }
        // `blastRadiusState` was already reset synchronously above, the
        // instant this request started — nothing further to reset here for
        // a rejected `computeDiffScope` call either.
        setDiffScopeState({
          status: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }, [projectPath, clearDiffScopeSync]);

  const handleComputeDiffScope = useCallback(() => {
    if (projectPath === null || diffScopeState.status === 'loading') {
      return;
    }
    // A manual run supersedes a carried one's announcement and check.
    setDiffCarryNote(null);
    diffCarryRequestIdRef.current += 1;
    setDiffCarryPending(null);
    runDiffScope(baseRefInput);
  }, [projectPath, baseRefInput, diffScopeState.status, runDiffScope]);

  // W-029 / W-030: main refuses a second `diffScope:compute` while one is
  // pending, and only the reply or main's ~70 s timeout used to free it — so
  // a computation stuck behind a slow `git` left a disabled "Computing…"
  // button and nothing to do but wait. Cancelling does two things, in this
  // order: it abandons the computation HERE (bumping the request id, so its
  // reply is dropped by the same guard that already drops a superseded one),
  // and it tells main to free the slot. The view returns to idle whatever
  // main answers, so a failed tell is logged rather than shown as a failure —
  // main's own timeout still frees the slot in the end.
  const computeDiffScopeButtonRef = useRef<HTMLButtonElement | null>(null);
  const focusComputeAfterCancelRef = useRef(false);
  const handleCancelDiffScope = useCallback(() => {
    if (projectPath === null || diffScopeState.status !== 'loading') {
      return;
    }
    diffScopeRequestIdRef.current += 1;
    diffCarryRequestIdRef.current += 1;
    setDiffCarryNote(null);
    setDiffCarryPending(null);
    setDiffScopeState({ status: 'idle' });
    window.driller.cancelDiffScope(projectPath).catch((error: unknown) => {
      console.error('Failed to cancel the diff-scope computation.', error instanceof Error ? error.message : String(error));
    });
    // The Cancel control unmounts with the loading state, which would drop
    // focus to <body> for a keyboard user who had just pressed it. The
    // Compute button is still `disabled` in this render, and a disabled
    // button refuses focus — so the move waits for the effect below.
    focusComputeAfterCancelRef.current = true;
  }, [projectPath, diffScopeState.status]);
  useEffect(() => {
    if (focusComputeAfterCancelRef.current && diffScopeState.status !== 'loading') {
      focusComputeAfterCancelRef.current = false;
      computeDiffScopeButtonRef.current?.focus();
    }
  }, [diffScopeState.status]);

  // P4-4 phase 3b (founder decision 2026-10-04): a section switch with a
  // diff to carry keeps the base ref while the Graph Service checks whether
  // it applies in the new section (`checkDiffScopeCarry`), then re-runs the
  // diff there, announced — or clears the base ref (the diff is already
  // idle from `loadCodeMap`'s reset). A reply for a superseded switch, or
  // after a later load/refresh, is dropped.
  const startDiffScopeCarry = useCallback(
    (carry: DiffScopeCarry) => {
      if (projectPath === null) {
        return;
      }
      const carryId = ++diffCarryRequestIdRef.current;
      setBaseRefInput(carry.input);
      setDiffCarryPending(carry);
      // `applyDiffScopeCarryReply` decides (stale → ignored; PR Review left
      // → no re-run); this only carries it out.
      const settle = (result: DiffScopeCarryResult) =>
        applyDiffScopeCarryReply(
          {
            carryId,
            latestCarryId: diffCarryRequestIdRef.current,
            carryTo: carry.to,
            currentSection: sectionRef.current,
            mode: diffCarrySourceRef.current.mode,
            result,
          },
          {
            done: () => setDiffCarryPending(null),
            rerun: () => {
              setDiffCarryNote(diffScopeCarryAnnouncement(carry));
              runDiffScope(carry.input);
            },
            reset: () => setBaseRefInput(''),
          },
        );
      window.driller
        .checkDiffScopeCarry(projectPath, carry.from, carry.to, carry.ref)
        .then(settle)
        .catch((error: unknown) =>
          settle({ status: 'error', message: error instanceof Error ? error.message : String(error) }),
        );
    },
    [projectPath, runDiffScope],
  );
  startDiffScopeCarryRef.current = startDiffScopeCarry;

  const handleDiffScopeSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // P0-3: belt-and-suspenders on top of the disabled submit button.
      if (!graphServiceAvailable) {
        return;
      }
      handleComputeDiffScope();
    },
    [handleComputeDiffScope, graphServiceAvailable],
  );

  /**
   * Story 3.2 (Phase 2): the auto-trigger — `expandBlastRadius` fires on its
   * own once the diff scope resolves with a non-empty changed-Node set
   * (combined/unioned across every changed Node), the one deliberate
   * exception to this codebase's "no auto-trigger" convention (Always: "a
   * downstream call off an already-explicit diff-scope trigger, not a second
   * unprompted git-adjacent call" — epic-3-context.md Technical Decision).
   *
   * Every guard condition is independent and all are required (Always: "one
   * `expandBlastRadius` call ... auto-triggers once per resolved diff scope
   * with a non-empty changed-Node set"):
   * - `mode === 'prReview'` — never fires while looking at the ordinary Code
   *   Map, mirroring `changedNodeIds`'s own mode gate just below.
   * - `diffScopeState.status === 'resolved'` — nothing to seed this with
   *   otherwise (no changed Nodes yet, or an explicit non-happy-path state).
   * - `diffScopeState.nodeIds.size > 0` — an empty changed-Node set (I/O
   *   Matrix: "Diff scope resolves with zero changed Nodes") has nothing to
   *   seed `expandBlastRadius` with either, even though `status` itself is
   *   `'resolved'`.
   * - `projectPath !== null` — mirrors every other IPC-calling callback in
   *   this file (`handleComputeDiffScope` etc.).
   * - `blastRadiusState.status === 'idle'` — the load-bearing "don't
   *   re-trigger" guard (Never: "No re-triggering `expandBlastRadius` on a
   *   bare `mode` toggle once already resolved for the current diff scope —
   *   guard on the blast-radius state itself, not just `mode`"): once this
   *   effect has moved `blastRadiusState` past `'idle'` for the current
   *   `diffScopeState`, toggling `mode` away and back re-runs this effect
   *   (its dependency list includes `mode`) but this condition alone blocks
   *   a second call — the *only* way back to `'idle'` is one of the three
   *   explicit reset points above, each of which represents the diff scope
   *   genuinely changing.
   *
   * Seeded with every changed-Node id from the resolved diff scope — never a
   * per-Node call (Always: "never per-Node").
   */
  useEffect(() => {
    if (
      mode !== 'prReview' ||
      projectPath === null ||
      // P0-3: `expandBlastRadius` needs the Graph Service. Left `'idle'`, so
      // it fires once the service is live again.
      !graphServiceAvailable ||
      diffScopeState.status !== 'resolved' ||
      diffScopeState.nodeIds.size === 0 ||
      blastRadiusState.status !== 'idle'
    ) {
      return;
    }
    const requestId = ++blastRadiusRequestIdRef.current;
    const seedNodeIds = Array.from(diffScopeState.nodeIds);
    // P4-4 phase 2a: hop distances over the section on screen only (read
    // from the ref, so this effect's dependencies are unchanged).
    const requestedSection = sectionRef.current;
    setBlastRadiusState({ status: 'loading' });
    window.driller
      .expandBlastRadius(projectPath, seedNodeIds, requestedSection ?? undefined)
      .then((reply: BlastRadiusExpansionResult) => {
        if (blastRadiusRequestIdRef.current !== requestId) {
          // Superseded by a later reset/trigger (a project switch, a
          // Retry/reload, or a fresh diff-scope resolution) — discard rather
          // than let a stale reply apply a blast radius keyed to a Node set
          // that may no longer even be on screen.
          return;
        }
        settleSectionScopedReply(reply, requestedSection, sectionRef.current, {
          apply: (result) => {
            if (result.status === 'resolved') {
              const hopDistances = new Map(Object.entries(result.hopDistances));
              // The stepper's own upper bound — "its own 'further'" (Always) —
              // is the maximum hop distance actually present, not an arbitrary
              // constant.
              let maxDepth = 0;
              for (const distance of hopDistances.values()) {
                if (distance > maxDepth) {
                  maxDepth = distance;
                }
              }
              setBlastRadiusState({ status: 'resolved', hopDistances, maxDepth });
              setBlastRadiusDepth(initialBlastRadiusDepth(maxDepth));
            } else {
              setBlastRadiusState({ status: 'error', message: result.message });
            }
          },
          unknownSection: (gone) => {
            // The section left the allowlist after the diff scope resolved in
            // it. Only the shell's fallback to `all` runs here: that reload
            // (`loadCodeMap`, P4-4d) resets the diff scope, this expansion
            // and the table sort together at one reset point. Resetting the
            // diff scope from this mode-keyed effect would add a reset point
            // a mode toggle re-runs. Until then the expansion stays
            // `loading`, which this effect never re-fires from. Review round
            // 1: with no fallback wired, it becomes an explicit error instead.
            const next = blastRadiusStateOnUnknownSection(gone, onUnknownSectionRef.current);
            if (next !== null) {
              setBlastRadiusState(next);
            }
          },
        });
      })
      .catch((error: unknown) => {
        if (blastRadiusRequestIdRef.current !== requestId || requestedSection !== sectionRef.current) {
          return;
        }
        setBlastRadiusState({
          status: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }, [mode, projectPath, diffScopeState, blastRadiusState.status, graphServiceAvailable]);

  const openSourceForNode = useCallback((node: SourceTarget) => {
    const requestId = ++sourceRequestIdRef.current;
    // A fresh source-view open (possibly for a different Node) invalidates
    // any still-in-flight `openInEditor` request from whatever was
    // previously shown, and resets its own idle/error display.
    openInEditorRequestIdRef.current += 1;
    setOpenInEditorState({ status: 'idle' });
    setSourceView({ status: 'loading', node });
    window.driller
      .readSourceRange(node.file, node.startLine, node.endLine)
      .then((result) => {
        if (sourceRequestIdRef.current !== requestId) {
          // Superseded by a later click — this response is stale, discard
          // rather than let it clobber whatever the user is now looking at.
          return;
        }
        if (result.status === 'ok') {
          setSourceView({ status: 'open', node, content: result.content });
        } else {
          setSourceView({ status: 'error', node, message: result.message });
        }
      })
      .catch((error: unknown) => {
        if (sourceRequestIdRef.current !== requestId) {
          return;
        }
        setSourceView({
          status: 'error',
          node,
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }, []);

  // Opens the Node Detail panel for a Node — resets any leftover Regenerate
  // state from a previously-viewed Node so a fresh open never shows a stale
  // error/"Regenerating…" from a different Node.
  //
  // Story 1.8 (Phase 4) reached this only via the stale-only "Details"
  // affordance. P0-1 (2026-09-24) made it the destination of `activateNode`
  // below — i.e. of every card click and Enter/Space — and removed that
  // pill, so it must be declared BEFORE `activateNode`: `activateNode`'s
  // dependency array is evaluated during render, and a `const` referenced
  // there before its own initializer has run is a TDZ ReferenceError, not
  // merely a lint complaint.
  const openNodeDetail = useCallback((node: CodeMapNode) => {
    updateNodeDetail({ status: 'open', node });
    setRegenerateState({ kind: 'idle' });
  }, []);

  // The shared activation path for a Node card — a mouse click
  // (`handleNodeClick`) and the card's own Enter/Space handler both land
  // here.
  //
  // P0-1 (2026-09-24): opens Node Detail rather than the source viewer
  // (EXPERIENCE.md's IA row; source moved to its own pill on the card).
  // Both of this function's side effects survive that retarget unchanged:
  // the `focusedNodeIdRef` write, and the dev-fixture selection timer — now
  // genuinely a selection-to-*detail* measurement, read back by the effect
  // keyed on `nodeDetail` further below.
  // W-140: what a card's Source pill calls — the source open, timed in dev
  // fixture mode. Every other way into the source viewer is untimed.
  const openSourceFromCard = useCallback(
    (node: CodeMapNode) => {
      if (isDevFixtureMode) {
        sourceStartRef.current = performance.now();
      }
      openSourceForNode(node);
    },
    [isDevFixtureMode, openSourceForNode],
  );

  const activateNode = useCallback(
    (node: CodeMapNode) => {
      // Design Notes: a click/keyboard activation counts as "focusing" a
      // Node for the purpose of resolving a later edge click's endpoint.
      focusedNodeIdRef.current = node.id;
      setEdgeAnchorId(node.id);
      if (isDevFixtureMode) {
        selectionStartRef.current = performance.now();
      }
      openNodeDetail(node);
    },
    [openNodeDetail, isDevFixtureMode],
  );

  const closeNodeDetail = useCallback(() => {
    updateNodeDetail({ status: 'closed' });
    setRegenerateState({ kind: 'idle' });
    setTypeGone(false);
  }, []);

  // P4-2 phase 3b: the folded types of the map on screen, and the one lookup
  // every "open a type" affordance resolves through.
  const foldedTypes = fetchState.status === 'ready' ? fetchState.foldedTypes : NO_FOLDED_TYPES;
  const foldedTypesById = useMemo(() => new Map(foldedTypes.map((type) => [type.id, type])), [foldedTypes]);
  const resolveFoldedType = useCallback((id: string) => foldedTypesById.get(id), [foldedTypesById]);
  // Read at call time by async paths (an in-flight Path Trace), so they see
  // the map on screen when they land, not the one they started on.
  const foldedTypesRef = useRef(foldedTypes);
  foldedTypesRef.current = foldedTypes;
  // Opens (or, from another type, replaces) the type detail — it stacks over
  // an open Node detail rather than closing it, so Escape returns to the
  // Node. Every way in goes through `openTypeFromDetail`, which checks the
  // type is still on the map first.
  const openType = useCallback(
    (id: string): boolean =>
      openTypeFromDetail(id, {
        resolveFoldedType,
        openTypeDetail: (type) => {
          setTypeGone(false);
          setTypeDetail({ status: 'open', type });
        },
        onMissing: () => setTypeGone(true),
      }),
    [resolveFoldedType],
  );
  const closeTypeDetail = useCallback(() => {
    setTypeDetail({ status: 'closed' });
    setTypeGone(false);
  }, []);

  /**
   * Wires the Node Detail panel's Regenerate button to
   * `window.driller.regenerateNode` (Story 1.8, Phase 4) — this app's first
   * id-keyed mutating IPC round-trip. On success, patches `fetchState.nodes`
   * in place by id (reusing the `onSummaryProgress` batched-patch idiom
   * above) rather than refetching — unconditionally, the same way an
   * `onSummaryProgress` batch patches the map in the background regardless
   * of what's currently selected/open, since the regeneration genuinely did
   * happen and the map's card for this Node should reflect it either way.
   *
   * **Spec Change Log Round 1:** by contrast, `updateNodeDetail`/
   * `setRegenerateState` — the Node Detail *panel's own* displayed state —
   * are only ever called after checking the panel is still open for the
   * SAME Node ID (`nodeDetailRef.current`, not the `nodeDetail` this
   * callback closed over at click time). Without that check, closing the
   * panel and opening a different stale Node before this request settles
   * would let the first Node's late result overwrite the second Node's
   * displayed panel/button state.
   */
  const handleRegenerate = useCallback(() => {
    // P0-3: `!graphServiceAvailable` is belt-and-suspenders on top of the
    // disabled button.
    if (nodeDetail.status !== 'open' || !graphServiceAvailable) {
      return;
    }
    const targetNode = nodeDetail.node;
    setRegenerateState({ kind: 'regenerating' });
    window.driller
      .regenerateNode(targetNode.id)
      .then((result) => {
        if (result.status === 'ok') {
          setFetchState((previous) => {
            if (previous.status !== 'ready') {
              // The map isn't showing this fetch's Nodes (yet, or anymore)
              // — nothing to patch, same reasoning as the summary-progress
              // patch above.
              return previous;
            }
            // P4-4 phase 1c: the reply is the whole-scope Node; in a section
            // the on-screen Node's own severities are kept
            // (`regeneratedNodeForMap`), keyed on the section of the map
            // being patched.
            const mapSection = previous.section ?? null;
            const nodes = previous.nodes.map((candidate) =>
              candidate.id === result.node.id ? regeneratedNodeForMap(candidate, result.node, mapSection) : candidate,
            );
            return { ...previous, nodes };
          });
        }
        const current = nodeDetailRef.current;
        if (current.status !== 'open' || current.node.id !== targetNode.id) {
          // The panel has since closed, or moved on to a different stale
          // Node — this response is stale for the PANEL's own display
          // (the map card was already patched above regardless), so discard
          // applying it to `nodeDetail`/`regenerateState` rather than let it
          // clobber whatever the user is now looking at (Round 1 fix).
          return;
        }
        if (result.status === 'ok') {
          // P4-4 phase 1c: the panel keeps the section's severities too. The
          // open panel's Node is from the map on screen, whose section is
          // the one in `sectionRef` once its load landed.
          updateNodeDetail({
            status: 'open',
            node: regeneratedNodeForMap(current.node, result.node, sectionRef.current),
          });
          setRegenerateState({ kind: 'idle' });
        } else {
          setRegenerateState({ kind: 'error', message: result.message });
        }
      })
      .catch((error: unknown) => {
        const current = nodeDetailRef.current;
        if (current.status !== 'open' || current.node.id !== targetNode.id) {
          return;
        }
        setRegenerateState({
          kind: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }, [nodeDetail, graphServiceAvailable]);

  const expandCluster = useCallback((cluster: Cluster) => {
    if (cluster.nodeIds.length > CLUSTER_EXPAND_MAX) {
      // Too many real Nodes to ever dissolve into live rich DOM at once
      // (AD-2) — zoom in on the cluster instead (a viewport change only,
      // still no Graph Service call) so `computeLOD` re-buckets it into
      // smaller sub-clusters at the next zoom level; the user drills down
      // click by click. See `CLUSTER_EXPAND_MAX`'s comment for how this was
      // found (a single cluster held ~5,200 of 10,000 fixture Nodes).
      const instance = reactFlowInstanceRef.current;
      if (instance) {
        const currentZoom = instance.getViewport().zoom;
        const desiredZoom = Math.max(currentZoom * 4, 0.1);
        // Defense in depth on top of `computeLOD`'s own `viewportBounds`
        // gating (review finding): this escape-hatch zoom-in must never
        // itself reach/cross `LOD_ZOOM_THRESHOLD` in one step — live-found
        // at 0.05 × 4 = 0.2, exactly at threshold, for the very
        // ~5,200-Node cluster this whole guard exists for. Capped at
        // halfway across the *remaining gap* to the threshold, not a fixed
        // ceiling (review-fix-of-a-review-fix, live-found in the same
        // verification pass): an earlier version of this clamp capped every
        // step at the same absolute value regardless of `currentZoom`,
        // which meant a cluster still over `CLUSTER_EXPAND_MAX` right at
        // that ceiling could never make further progress — every
        // subsequent click landed on the exact same zoom, permanently
        // stuck just below threshold. Halving the remaining gap guarantees
        // real forward progress on every click while still never reaching
        // threshold in one step; after a few clicks the gap is small enough
        // that one ordinary (unclamped) scroll-zoom closes it.
        const halfwayToThreshold = currentZoom + (LOD_ZOOM_THRESHOLD - currentZoom) * 0.5;
        const nextZoom = Math.min(desiredZoom, halfwayToThreshold, 2);
        instance.setCenter(cluster.position.x, cluster.position.y, {
          zoom: nextZoom,
          duration: 300,
        });
      }
      return;
    }
    // Client-side expand only (Boundaries & Constraints) — a cluster's own
    // `id` never reaches this call or anything downstream of it; only its
    // presence in this Set is used, to decide whether to render its real
    // constituent Nodes instead of the cluster card.
    setExpandedClusterIds((previous) => {
      const next = new Set(previous);
      next.add(cluster.id);
      // Defensive cap (review finding) — see `MAX_EXPANDED_CLUSTER_IDS`'s
      // comment. `Set` preserves insertion order, so the first value really
      // is the oldest.
      while (next.size > MAX_EXPANDED_CLUSTER_IDS) {
        const oldest = next.values().next().value;
        if (oldest === undefined) {
          break;
        }
        next.delete(oldest);
      }
      return next;
    });
  }, []);

  const handleInit = useCallback((instance: ReactFlowInstance<CodeMapAnyFlowNode>) => {
    reactFlowInstanceRef.current = instance;
    setCanvasInitialized(true);
    // W-024: back from Health Audit to the same map — the view the user left,
    // not a fresh fit. The first fit counts as done for this mount.
    const parked = parkedViewportRef.current;
    parkedViewportRef.current = null;
    const context = viewContextRef.current;
    if (parked !== null && parked.projectPath === context.projectPath && parked.section === context.section) {
      void instance.setViewport(parked.viewport);
      setViewport(parked.viewport);
      initialFitRef.current = completeInitialFit(parked.projectPath, parked.section);
      fullFitMarkRef.current = null;
      setAwaitingFirstFit(false);
      setInitialFitRetry(0);
      setCanvasInitCount((count) => count + 1);
      return;
    }
    setViewport(instance.getViewport());
    // FIX-3: this canvas mount owes its first fit (see the effect below).
    initialFitRef.current = armInitialFit(initialFitRef.current);
    setAwaitingFirstFit(true);
    setInitialFitRetry(0);
    setCanvasInitCount((count) => count + 1);
  }, []);

  const handleMove = useCallback<OnMove>((_event, nextViewport) => {
    setViewport(nextViewport);
  }, []);

  // FIX-1: the user's own pan/zoom gesture moves the view off the fitted
  // one. `event` is null for a programmatic move (`setViewport`/`setCenter`/
  // `fitBounds`), so the fit's own animation never clears the flag. The
  // `<Controls>` buttons move programmatically too, so they clear it through
  // their own callbacks instead.
  const handleMoveStart = useCallback<OnMove>(
    (event) => {
      if (event) {
        clearRouteClamp();
        // P4-7d review round 1: a refresh's listing won't re-fit over this.
        revealUserMovedRef.current = true;
      }
    },
    [clearRouteClamp],
  );

  // Tracks the `<ReactFlow>` container's own pixel size — the other input
  // (alongside `viewport`) `computeLOD`'s `viewportBounds` is derived from.
  useEffect(() => {
    const el = canvasElement;
    if (!el) {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const { width, height } = entry.contentRect;
      const next = { width, height };
      containerSizeRef.current = next;
      // P4-3b review: mid-drag, only the ref follows the canvas (fits read
      // it); the state and the route-clamp reset wait for the release
      // (`flushCanvasSize`), so a divider drag never re-renders per move.
      const dragging = el.parentElement?.hasAttribute(METRICS_TABLE_DRAGGING_ATTRIBUTE) ?? false;
      if (canvasResizeEffect(dragging, committedContainerSizeRef.current, next) === 'commit') {
        // FIX-1: a resized view is no longer the fitted one.
        clearRouteClamp();
        committedContainerSizeRef.current = next;
        setContainerSize(next);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [canvasElement, clearRouteClamp]);

  // P4-3b: tracks `.code-map`'s height for the metrics divider's clamp; a
  // window resize re-renders, and `metricsTableHeightFor` re-clamps.
  useEffect(() => {
    const el = mapElement;
    if (!el) {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setMapHeight(entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [mapElement]);

  // P4-3b review: on a divider release, commits the canvas size the drag
  // deferred (see the observer above) — one render, one route-clamp reset.
  const flushCanvasSize = useCallback(() => {
    const next = containerSizeRef.current;
    if (canvasResizeEffect(false, committedContainerSizeRef.current, next) === 'commit') {
      clearRouteClamp();
      committedContainerSizeRef.current = next;
      setContainerSize(next);
    }
  }, [clearRouteClamp]);
  const handleMetricsTableResize = useCallback(
    (height: number) => {
      setRequestedMetricsTableHeight(height);
      flushCanvasSize();
    },
    [flushCanvasSize],
  );

  // Dev-only per-frame timing (Code Map's Profiling methodology): a CDP
  // harness drives synthetic pan/zoom against the fixture and reads
  // `window.__drillerPerf.frameDeltas` back out; only runs in fixture mode.
  useEffect(() => {
    if (!isDevFixtureMode) {
      return undefined;
    }
    const perf = getDevPerfState();
    let frameId: number;
    let lastTime = performance.now();
    const tick = (time: number) => {
      recordFrameDelta(perf, time - lastTime);
      lastTime = time;
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [isDevFixtureMode]);

  // Dev-only selection-to-detail latency: fires once the Node Detail panel
  // this activation started is actually open.
  //
  // P0-1 (2026-09-24) retargeted this from `sourceView` to `nodeDetail`,
  // following `activateNode`, so the measurement keeps measuring the thing
  // it names (AD-14: click-to-UI-response latency). It also simplifies:
  // `nodeDetail` has no async/terminal-state problem to work around. The
  // old comment here explained that the fixture's synthetic `file` paths
  // (`fixtures/module-N.ts`, from `devFixture.ts`) back no real file on
  // disk, so `readSourceRange` errored for every fixture Node and `'open'`
  // alone left this array permanently empty — that whole hazard is gone now
  // that what activation opens is rendered from already-fetched Node data
  // with no disk I/O in the path at all.
  // W-140: a card's Source pill, timed until the source view responds.
  useEffect(() => {
    if (!isDevFixtureMode || sourceStartRef.current === null || !sourceViewResponded(sourceView)) {
      return;
    }
    const elapsed = performance.now() - sourceStartRef.current;
    sourceStartRef.current = null;
    getDevPerfState().sourceOpenMs.push(elapsed);
  }, [isDevFixtureMode, sourceView]);

  useEffect(() => {
    if (!isDevFixtureMode || selectionStartRef.current === null) {
      return;
    }
    if (nodeDetail.status === 'closed') {
      return;
    }
    const elapsed = performance.now() - selectionStartRef.current;
    selectionStartRef.current = null;
    getDevPerfState().selectionToDetailMs.push(elapsed);
  }, [isDevFixtureMode, nodeDetail]);

  // Story 1.4 Code Map: "build a local adjacency map ... once per
  // `fetchState.status === 'ready'` ... reused by both edge-click
  // resolution and the affordance's counts/targets." Built directly from
  // the already-fetched `CodeMapEdge[]` — no new IPC surface.
  //
  // Three review-fix exclusions applied while building it:
  // - Self-loop edges (`source === target`) are skipped entirely — a Node
  //   showing itself as its own "called by"/"calls" target isn't a real
  //   traversal destination. `[corrected 2026-10-25]` This comment used to
  //   call a self-loop "a recursive call". It usually isn't: measured on
  //   driller/app, all 37 of the backend's CALLS self-edges came from its
  //   weakest resolver (`strategy: 'callee_suffix'`, `confidence: 0.50`) —
  //   e.g. a `Map.delete(...)` call resolved back to its own enclosing
  //   function. Skipping them is still right, but for the opposite reason:
  //   they are mostly resolution artifacts, not recursion. Genuine
  //   self-recursion lives in the backend's AST-derived `self_recursive`
  //   property, which disagrees with these edges and is the one to trust.
  // - A duplicate `(source, target)` pair (two call sites between the same
  //   two functions) is only counted once per direction — an `includes`
  //   check before pushing — so the affordance's `N` reflects distinct
  //   connected Nodes, not raw edge count.
  // - Either endpoint absent from this fetch's own node set (e.g. an edge
  //   pointing at a filtered external/library target) is skipped — an
  //   affordance must never be able to target an id `flowNodesById` (built
  //   from this same node set) can never resolve.
  const adjacency = useMemo<NodeAdjacency>(() => {
    const map: NodeAdjacency = new Map();
    if (fetchState.status !== 'ready') {
      return map;
    }
    const validNodeIds = new Set(fetchState.nodes.map((node) => node.id));
    const ensure = (id: string) => {
      let entry = map.get(id);
      if (!entry) {
        entry = { callers: [], callees: [] };
        map.set(id, entry);
      }
      return entry;
    };
    for (const edge of fetchState.edges) {
      if (edge.source === edge.target) {
        continue;
      }
      if (!validNodeIds.has(edge.source) || !validNodeIds.has(edge.target)) {
        continue;
      }
      const sourceEntry = ensure(edge.source);
      if (!sourceEntry.callees.includes(edge.target)) {
        sourceEntry.callees.push(edge.target);
      }
      const targetEntry = ensure(edge.target);
      if (!targetEntry.callers.includes(edge.source)) {
        targetEntry.callers.push(edge.source);
      }
    }
    return map;
  }, [fetchState]);

  // Story 3.1 (Phase 2): the changed-Node id set threaded into `layoutNodes`
  // below — `EMPTY_ID_SET` (never a fresh `new Set()`, so this doesn't
  // defeat `flowNodes`' own memoization on every render) whenever the mode
  // isn't `'prReview'` or no `'resolved'` diff scope exists yet (Boundaries
  // & Constraints: "switching back to Code Map Mode ... no changed-Node
  // treatment ... anywhere" — gated on `mode` here rather than in
  // `layoutNodes` itself, so the underlying `diffScopeState.nodeIds` can
  // keep existing across a mode toggle per `CodeMapProps.mode`'s own doc
  // comment, while only its *rendering* is mode-gated).
  const changedNodeIds: ReadonlySet<string> =
    mode === 'prReview' && diffScopeState.status === 'resolved' ? diffScopeState.nodeIds : EMPTY_ID_SET;
  // P4-2 phase 3c: the changed contracts' dependents — marked with their own
  // contract-dependent treatment (never the changed one). Same mode gate as
  // `changedNodeIds`.
  const changedContracts =
    mode === 'prReview' && diffScopeState.status === 'resolved' ? diffScopeState.changedContracts : NO_CHANGED_CONTRACTS;
  const contractDependentsById = useMemo(
    () => contractDependents(changedContracts, changedNodeIds),
    [changedContracts, changedNodeIds],
  );

  // P4-2 phase 3c: "Show types & modules" — the folded kinds as render-only
  // canvas cards. `canvasPopulation` keeps them out of everything that
  // counts: only the card layout, LOD and the rendered edges read
  // `canvasNodes`/`canvasEdges`; adjacency, Path Trace, the blast radius and
  // Health Audit read the fetched map.
  const foldedCanvas = useMemo(
    () =>
      showFoldedKinds && fetchState.status === 'ready'
        ? foldedCanvasElements(fetchState.nodes, fetchState.foldedTypes, fetchState.foldedModules ?? [])
        : NO_FOLDED_CANVAS,
    [showFoldedKinds, fetchState],
  );
  const population = useMemo(
    () => canvasPopulation(fetchState, foldedCanvas, showFoldedKinds),
    [fetchState, foldedCanvas, showFoldedKinds],
  );
  // With the folded kinds drawn, a changed contract's own card is marked
  // changed too (render only — `changedNodeIds` itself is untouched).
  const renderChangedIds = useMemo<ReadonlySet<string>>(() => {
    if (population.foldedNodes.length === 0 || changedContracts.length === 0) {
      return changedNodeIds;
    }
    const ids = new Set(changedNodeIds);
    for (const contract of changedContracts) {
      ids.add(contract.id);
    }
    return ids;
  }, [population, changedContracts, changedNodeIds]);
  // A folded card opens what it stands for: a type's detail, or a Module's
  // top-level code in the source viewer.
  const activateFoldedNodeRef = useRef<(folded: FoldedCanvasNode) => void>(() => {});
  activateFoldedNodeRef.current = (folded: FoldedCanvasNode) => {
    if (folded.kind === 'Module') {
      openSourceForNode({
        file: folded.file,
        startLine: folded.startLine,
        endLine: folded.endLine,
        label: `${folded.file} (top-level)`,
      });
      return;
    }
    openType(folded.id);
  };
  const activateFoldedNode = useCallback((folded: FoldedCanvasNode) => {
    activateFoldedNodeRef.current(folded);
  }, []);

  // P4-7d: the Revealed view — Code Map mode only (PR Review always renders
  // Full; Health Audit mounts no canvas). It filters what the canvas lays
  // out and hands to `computeLOD` (AD-2: before layout; `computeLOD` is
  // untouched); `population.riskNodes`/`riskEdges` — every number — never
  // change. `revealCanvas` is `null` in Full, which then takes exactly
  // today's path below.
  const revealDrawn = revealView === 'revealed' && mode === 'codeMap';
  const revealDrawnRef = useRef(revealDrawn);
  revealDrawnRef.current = revealDrawn;
  // FIX-7 (live pass 2026-10-11, P4-7e): each Revealed card's drawn size, as
  // React Flow measured it, so `layeredLayout` spaces rows and columns by
  // what is drawn (a summary + AI-judgment card is taller than the 110 px
  // grid pitch). Recorded only while Revealed is drawn — Full never reads it
  // and never re-renders for it. Only a change to a card's pitch
  // (`revealCardPitch`, all the layout reads) re-lays out: a card within the
  // grid pitch never causes one, and a re-layout (positions only) never loops.
  const revealCardSizesRef = useRef(new Map<string, RevealCardSize>());
  const [revealCardSizesVersion, setRevealCardSizesVersion] = useState(0);
  // P5-f founder decision (2026-10-19): Full's cards too — each drawn card's
  // measured size, so the community layout spaces Full's columns and rows by
  // what is drawn (a capped, wrapping card is taller than the 110 px pitch).
  // Recorded only while Full is drawn, per map (cleared when the project or
  // section changes). React Flow hands over a ResizeObserver batch at a time;
  // a batch re-lays out only when it actually moves a card (`samePositions`).
  const fullCardSizesRef = useRef(new Map<string, RevealCardSize>());
  const fullCardSizesKeyRef = useRef<string | null>(null);
  const [fullCardSizesVersion, setFullCardSizesVersion] = useState(0);
  const fullGridRef = useRef<FullGrid | null>(null);
  const recordFullCardSizes = useCallback((changes: NodeChange<CodeMapAnyFlowNode>[]) => {
    const full = fullGridRef.current;
    if (full === null) {
      return;
    }
    const sizes = fullCardSizesRef.current;
    let recorded = false;
    for (const change of changes) {
      if (change.type !== 'dimensions' || change.dimensions === undefined || !full.idSet.has(change.id)) {
        continue;
      }
      const before = sizes.get(change.id);
      const { width, height } = change.dimensions;
      if (before !== undefined && Math.abs(before.width - width) < 1 && Math.abs(before.height - height) < 1) {
        continue;
      }
      sizes.set(change.id, { width, height });
      recorded = true;
    }
    if (!recorded) {
      return;
    }
    // Re-place the same communities with the new sizes; a re-render is owed
    // only when a card actually moved. `samePositions` is what stops the
    // measure/re-layout loop (it replaces `sameGridSpacing`, whose row and
    // column pitch arrays a block layout has no equivalent of).
    const next = fullGridOf(full.structure, [], full.extraCardIds, (id) => sizes.get(id));
    if (samePositions(next.positions, full.positions)) {
      return;
    }
    // The fit was computed on the layout before these sizes: while the view
    // is still that fit, over the same map, fit again over the new layout.
    const mark = fullFitMarkRef.current;
    const current = reactFlowInstanceRef.current?.getViewport();
    fullRefitPendingRef.current =
      mark !== null &&
      current !== undefined &&
      mark.key === revealMapRef.current.key &&
      mark.mapStamp === revealMapRef.current.mapStamp &&
      sameViewport(current, mark.viewport);
    setFullCardSizesVersion((version) => version + 1);
  }, []);
  const handleNodesChange = useCallback((changes: NodeChange<CodeMapAnyFlowNode>[]) => {
    if (!revealDrawnRef.current) {
      recordFullCardSizes(changes);
      return;
    }
    const sizes = revealCardSizesRef.current;
    let changed = false;
    for (const change of changes) {
      if (change.type !== 'dimensions' || change.dimensions === undefined) {
        continue;
      }
      const size = { width: change.dimensions.width, height: change.dimensions.height };
      const before = revealCardPitch(sizes.get(change.id));
      const after = revealCardPitch(size);
      sizes.set(change.id, size);
      if (Math.abs(before.row - after.row) >= 1 || Math.abs(before.column - after.column) >= 1) {
        changed = true;
      }
    }
    if (!changed) {
      return;
    }
    // The Revealed fit was computed on the layout before these sizes: while
    // the view is still that fit, over the same drawn state (no expand, no
    // pan, zoom or centring since), fit again over the new layout.
    const mark = revealFitMarkRef.current;
    const current = reactFlowInstanceRef.current?.getViewport();
    if (
      mark !== null &&
      current !== undefined &&
      mark.state === revealDrawnStateRef.current &&
      sameViewport(current, mark.viewport)
    ) {
      revealViewRequestRef.current = {
        target: 'revealed',
        key: revealMapRef.current.key,
        mapStamp: revealMapRef.current.mapStamp,
      };
    }
    setRevealCardSizesVersion((version) => version + 1);
  }, [recordFullCardSizes]);
  const revealMapStamp = fetchState.status === 'ready' ? fetchState.edges : null;
  const revealSection = fetchState.status === 'ready' ? (fetchState.section ?? null) : null;
  const currentRevealKey =
    projectPath !== null && revealMapStamp !== null ? revealKey(projectPath, revealSection) : null;
  revealMapRef.current = { key: currentRevealKey, mapStamp: revealMapStamp };
  revealMapNodesRef.current = fetchState.status === 'ready' ? fetchState.nodes : [];
  // P4-7e: built only while Revealed is drawn — Full never pays for it.
  const revealDrillGraph =
    revealDrawn && fetchState.status === 'ready'
      ? revealDrillGraphFor(revealDrillGraphRef.current, fetchState.nodes, fetchState.edges)
      : null;
  if (revealDrillGraph !== null) {
    revealDrillGraphRef.current = revealDrillGraph;
  }
  // P4-7e: one drill step — expand, collapse or a stub — applied to the held
  // state for the map on screen (`applyRevealTransition`), renderer-local:
  // no Graph Service call, no IPC (AD-14). Never touches what any number
  // reads (`population.riskNodes`/`riskEdges`, adjacency, Path Trace).
  // P4-7f: each step pushes exactly one reveal history entry (`before`/
  // `after` are immutable snapshots that share structure — O(1)) and is
  // announced in the Panel's one `role="status"` line. A request with nothing
  // to do (`+` on a leaf) only says so ("No more callees").
  const applyRevealDrill = useCallback(
    (
      focus: { id: string; name: string },
      plan: (state: RevealState, graph: RevealDrillGraph) => { step: RevealStep; next: RevealState } | { text: string } | null,
    ) => {
      const graph = revealDrillGraphRef.current;
      const { key, mapStamp } = revealMapRef.current;
      if (graph === null || graph.edges !== mapStamp || key === null) {
        return;
      }
      const outcome: { step: RevealStep | null; text: string | null } = { step: null, text: null };
      const applied = applyRevealTransition(revealHeldRef.current, key, (state) => {
        const planned = plan(state, graph);
        if (planned === null) {
          return state;
        }
        if ('text' in planned) {
          outcome.text = planned.text;
          return state;
        }
        outcome.step = planned.step;
        return planned.next;
      });
      const step = outcome.step;
      if (applied === null || step === null) {
        if (outcome.text !== null) {
          announceReveal(outcome.text);
        }
        return;
      }
      revealHeldRef.current = applied.held;
      setRevealHeld(applied.held);
      const entry: RevealHistoryEntry = {
        kind: 'reveal',
        before: applied.before,
        after: applied.after,
        focusId: focus.id,
        name: focus.name,
        step,
        key,
        mapStamp: applied.held.mapStamp,
      };
      setHistory((previous) => pushHistoryEntry(previous, entry));
      announceReveal(formatRevealAnnouncement(applied.before, applied.after, focus.name, { parentId: focus.id, step }));
    },
    [announceReveal],
  );
  const onRevealDrill = useCallback(
    (node: CodeMapNode, action: RevealDrillControl['kind']) =>
      applyRevealDrill(node, (state, graph) => {
        const planned = planRevealDrill(state, graph, node.id, action);
        return planned.kind === 'step' ? planned : planned.kind === 'none' ? { text: planned.text } : null;
      }),
    [applyRevealDrill],
  );
  const onActivateRevealStub = useCallback(
    (stub: Extract<RevealAuxCard, { kind: 'more' }>) =>
      applyRevealDrill({ id: stub.parentId, name: stub.parentName }, (state, graph) => {
        const next = expandStub(state, graph.adjacency, graph.reachById, stub.parentId);
        return next === state ? null : { step: 'stub', next };
      }),
    [applyRevealDrill],
  );
  // A ref card goes to the Node it stands for (drawn, so no switch to Full).
  const onActivateRevealRef = useCallback(
    (ref: Extract<RevealAuxCard, { kind: 'ref' }>) => navigateToNode(ref.targetId),
    [navigateToNode],
  );
  const revealCanvas = useMemo(() => {
    if (!revealDrawn || fetchState.status !== 'ready') {
      return null;
    }
    if (revealDrillGraph === null) {
      // Never while Revealed is drawn on a ready map (built just above).
      return null;
    }
    const state = drawnRevealState(revealHeld, currentRevealKey);
    const sizes = revealCardSizesRef.current;
    const positions = layeredLayout(state, (cardId) => sizes.get(cardId));
    const drawn = revealedPopulation(population, state);
    const nameById = new Map(drawn.mapNodes.map((node) => [node.id, node.name]));
    const auxCards = revealAuxCards(state, (id) => nameById.get(id), revealDrillGraph.adjacency);
    return {
      population: drawn,
      // P4-7h: the drawn state, for the shared-reach edges and Node detail's list.
      state,
      positionOf: (id: string, index: number) =>
        positions.get(id) ?? layoutPosition(index, canvasGridSize(drawn.mapNodes.length, drawn.foldedNodes.length)),
      candidates: candidatesById(state),
      reveal: {
        controls: revealDrillControls(state, revealDrillGraph.adjacency),
        onDrill: onRevealDrill,
        auxCards,
        onActivateRef: onActivateRevealRef,
        onActivateStub: onActivateRevealStub,
      },
    };
  }, [
    revealDrawn,
    fetchState.status,
    revealHeld,
    currentRevealKey,
    population,
    revealDrillGraph,
    revealCardSizesVersion,
    onRevealDrill,
    onActivateRevealRef,
    onActivateRevealStub,
  ]);
  // Review round 1: a ready listing that draws nothing here is the `stale`
  // notice — never an empty canvas without one.
  const revealNotice = revealDrawn
    ? revealNoticeFor(revealHeld, currentRevealKey, revealCanvas?.population.mapNodes.length ?? 0)
    : null;
  const revealStatus = revealStatusText({
    switchStatus: revealSwitchStatus,
    announcement: revealAnnouncement,
    notice: revealNotice,
    capText: revealDrawn ? revealCapText(revealHeld, currentRevealKey) : null,
  });

  // Full's layout (Full only — Revealed has `layeredLayout`). The partition
  // is memoized on the fetched map by itself, so a batch of card
  // measurements re-places the cards without re-running it.
  if (fullCardSizesKeyRef.current !== currentRevealKey) {
    fullCardSizesKeyRef.current = currentRevealKey;
    fullCardSizesRef.current = new Map();
  }
  // --- the collapsed community view (`communityView.ts`) ----------------
  // Which communities are drawn as their own Nodes. Session state, never
  // persisted; empty — the default — collapses every one of them, which is
  // the whole point of the view: a readable number of labelled cards instead
  // of every Node at once.
  const [expandedCommunities, setExpandedCommunities] = useState<ExpandedCommunities>(NO_EXPANDED_COMMUNITIES);
  const communityPartitionRef = useRef<CommunityPartition | null>(null);
  const expandedCommunitiesKeyRef = useRef<string | null>(null);

  const fullStructure = useMemo<CommunityStructure | null>(
    () =>
      revealDrawn || fetchState.status !== 'ready'
        ? null
        : fullStructureOf(population.riskNodes, population.riskEdges),
    [revealDrawn, fetchState.status, population],
  );
  communityPartitionRef.current = fullStructure?.partition ?? null;

  // A new map (project or section) starts collapsed again: the previous
  // map's community ids mean nothing here. Cleared in an effect rather than
  // during render, so no render reads a set built for another map.
  useEffect(() => {
    if (expandedCommunitiesKeyRef.current === currentRevealKey) {
      return;
    }
    expandedCommunitiesKeyRef.current = currentRevealKey;
    setExpandedCommunities(NO_EXPANDED_COMMUNITIES);
  }, [currentRevealKey]);

  /**
   * The mode the Grouped/All Nodes toggle just asked for; consumed once its
   * layout exists, when the view is placed for it. W-026: both directions —
   * Grouped's collapsed layout has coordinates of its own, so a viewport left
   * by All Nodes means nothing there.
   */
  const pendingCommunityModeOpenRef = useRef<CommunityViewMode | null>(null);

  const collapsedCommunities = useMemo(
    () =>
      fullStructure === null
        ? EMPTY_ID_SET
        : collapsedCommunityIds(fullStructure.partition, expandedCommunities),
    [fullStructure, expandedCommunities],
  );

  // What the canvas draws: the Nodes of expanded communities only. Every
  // number still reads `riskNodes`/`riskEdges`, which this passes through as
  // the very same arrays (`communityView.ts`'s boundary, the Revealed
  // view's too).
  const fullPopulation = useMemo(
    () =>
      fullStructure === null
        ? null
        : communityViewPopulation(population, collapsedCommunities, fullStructure.partition.communityOfNode),
    [population, collapsedCommunities, fullStructure],
  );

  /** The Actionable Notice this view owes, or `null`. Both cases are real partitions, not failures. */
  const communityNotice = useMemo<CommunityViewNotice | null>(
    () => (fullStructure === null ? null : communityViewNotice(fullStructure.partition)),
    [fullStructure],
  );

  /**
   * One expand or collapse: a single Back step, pushed into the same
   * renderer-local history a Revealed drill step uses, and announced through
   * the same one `role="status"` region.
   */
  const toggleCommunity = useCallback(
    (communityId: string, action?: CommunityStep) => {
      const partition = communityPartitionRef.current;
      if (partition === null) {
        return;
      }
      setExpandedCommunities((previous) => {
        const plan = planCommunityToggle(partition, previous, communityId, action);
        if (plan.kind === 'none') {
          announceReveal(plan.text);
          return previous;
        }
        setHistory((history) =>
          pushHistoryEntry(history, {
            kind: 'community',
            before: previous,
            after: plan.next,
            communityId,
            label: plan.label,
            memberCount: plan.memberCount,
            step: plan.step,
          }),
        );
        announceReveal(formatCommunityAnnouncement(plan.step, plan.label, plan.memberCount));
        return plan.next;
      });
    },
    [announceReveal],
  );

  /**
   * Back or Forward over a community step. The restored set is intersected
   * with the communities this map actually has, so an entry left over from a
   * map that has since changed restores what still exists rather than
   * resurrecting ids that are gone.
   */
  const applyCommunityHistoryMove = useCallback(
    (move: Extract<HistoryMove, { kind: 'community' }>) => {
      const partition = communityPartitionRef.current;
      const live = new Set(
        [...move.restore].filter((id) => partition?.communities.some((community) => community.id === id) === true),
      );
      setExpandedCommunities(live);
      setHistory((previous) => ({ ...previous, index: move.index }));
      announceReveal(
        formatCommunityHistoryAnnouncement(move.how, move.entry.step, move.entry.label, move.entry.memberCount),
      );
    },
    [announceReveal],
  );

  const communityMode = useMemo<CommunityViewMode>(
    () => (fullStructure === null ? 'all' : communityViewMode(fullStructure.partition, expandedCommunities)),
    [fullStructure, expandedCommunities],
  );
  const communityApplies = fullStructure !== null && communityViewApplies(fullStructure.partition);
  const changeCommunityMode = useCallback(
    (next: CommunityViewMode) => {
      const partition = communityPartitionRef.current;
      if (partition === null) {
        return;
      }
      // The opening view is placed by the effect below, not here: this tick's
      // `fullGrid` still describes the collapsed layout, so the All Nodes
      // coordinates do not exist yet.
      pendingCommunityModeOpenRef.current = next;
      setExpandedCommunities(expandedForMode(partition, next));
      announceReveal(
        next === 'all'
          ? `Showing all ${communityCardNodesText(partitionNodeCount(partition))}`
          : `Showing ${partition.communities.length} communities`,
      );
    },
    [announceReveal],
  );

  /**
   * `−` on a focused Node card collapses the community that Node is in.
   *
   * While a community is open it has no card of its own to press `−` on, and
   * the focused Node is what the engineer is looking at — the same shape as
   * the Revealed view, where `−` on a card collapses what it opened. `+` is
   * handled by the community card itself. Never with Ctrl, Cmd or Alt held
   * (`revealDrillKey`), so app and browser zoom are untouched, and only in
   * Full: Revealed's own `−` already owns the key there.
   */
  const handleCanvasKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (revealDrawn || fullStructure === null || revealDrillKey(event) !== 'collapse') {
        return;
      }
      const cardId = canvasNodeIdOf(event.target);
      // A community card handles both keys itself.
      if (cardId === null || isCommunityCardId(cardId)) {
        return;
      }
      const communityId = fullStructure.partition.communityOfNode.get(cardId);
      if (communityId === undefined) {
        return;
      }
      event.preventDefault();
      toggleCommunity(communityId, 'collapse');
    },
    [revealDrawn, fullStructure, toggleCommunity],
  );

  const fullGrid = useMemo<FullGrid | null>(() => {
    if (fullStructure === null) {
      return null;
    }
    const sizes = fullCardSizesRef.current;
    return fullGridOf(
      fullStructure,
      population.riskNodes,
      population.foldedNodes.map((folded) => folded.id),
      (id) => sizes.get(id),
      collapsedCommunities,
    );
    // `fullCardSizesVersion`: a batch of sizes that moved a card; `currentRevealKey`: the map's sizes were cleared.
  }, [fullStructure, population, fullCardSizesVersion, currentRevealKey, collapsedCommunities]);
  fullGridRef.current = fullGrid;

  const flowNodes = useMemo(
    () =>
      fetchState.status === 'ready'
        ? revealCanvas === null
          ? layoutNodes(
              fullPopulation?.mapNodes ?? population.riskNodes,
              activateNode,
              showNeighbors,
              openSourceFromCard,
              adjacency,
              noSummaryBackendAvailable,
              cloudSelectedNoKey,
              showDeterministicSignals,
              showLlmJudgment,
              showIngestedFindings,
              renderChangedIds,
              fullPopulation?.foldedNodes ?? population.foldedNodes,
              activateFoldedNode,
              contractDependentsById,
              fullGrid === null
                ? undefined
                : // The community layout places every card; `layoutPosition`
                  // stays the fallback for one it somehow did not, exactly as
                  // Revealed's `layeredLayout` has one.
                  (id, index) => fullGrid.positions.get(id) ?? layoutPosition(index, fullGrid.gridSize),
            )
          : layoutNodes(
              revealCanvas.population.mapNodes,
              activateNode,
              showNeighbors,
              openSourceFromCard,
              adjacency,
              noSummaryBackendAvailable,
              cloudSelectedNoKey,
              showDeterministicSignals,
              showLlmJudgment,
              showIngestedFindings,
              renderChangedIds,
              revealCanvas.population.foldedNodes,
              activateFoldedNode,
              contractDependentsById,
              revealCanvas.positionOf,
              revealCanvas.candidates,
              revealCanvas.reveal,
            )
        : [],
    [
      fetchState.status,
      population,
      revealCanvas,
      fullGrid,
      activateNode,
      showNeighbors,
      openSourceFromCard,
      adjacency,
      noSummaryBackendAvailable,
      cloudSelectedNoKey,
      showDeterministicSignals,
      showLlmJudgment,
      showIngestedFindings,
      renderChangedIds,
      activateFoldedNode,
      contractDependentsById,
    ],
  );
  // P4-7e: in Revealed, the real edges among revealed Nodes plus each ref
  // card's faint "shown above" connector — no other edge is drawn.
  const flowEdges = useMemo(
    () =>
      revealCanvas === null
        ? toFlowEdges(fullPopulation?.canvasEdges ?? population.canvasEdges)
        : [
            ...toFlowEdges(revealCanvas.population.canvasEdges),
            ...revealRefConnectorEdges(revealCanvas.reveal.auxCards),
          ],
    [population, fullPopulation, revealCanvas],
  );
  // FIX-2: the map's real `CALLS` edges, for the `'found'` trace highlight.
  const callEdges = useMemo(() => callEdgesOf(population.riskEdges), [population]);

  /**
   * One card per collapsed community, at its block's own position. Kept out
   * of `flowNodes` on purpose: these cards are already aggregates, so they
   * must never be swept into an LOD cluster that would relabel them "Cluster
   * of N Nodes". They are laid out and fitted (`lodInputNodes` below
   * includes them) and drawn directly in `renderedNodes`.
   */
  const communityFlowNodes = useMemo<CodeMapCommunityFlowNode[]>(() => {
    if (fullGrid === null || fullStructure === null) {
      return EMPTY_COMMUNITY_FLOW_NODES;
    }
    const cards = communityCards(fullGrid.blocks, fullStructure.partition);
    if (cards.length === 0) {
      return EMPTY_COMMUNITY_FLOW_NODES;
    }
    return cards.map((card) => ({
      id: card.id,
      type: 'codeMapCommunity' as const,
      position: fullGrid.positions.get(card.id) ?? card.position,
      data: { card, onToggle: toggleCommunity },
    }));
  }, [fullGrid, fullStructure, toggleCommunity]);

  /** The counted call traffic between two collapsed community cards. */
  const communityEdges = useMemo<FlowEdge[]>(
    () =>
      fullStructure === null || collapsedCommunities.size === 0
        ? EMPTY_FLOW_EDGES
        : communityLinkFlowEdges(communityLinkEdges(fullStructure.partition, collapsedCommunities)),
    [fullStructure, collapsedCommunities],
  );

  const flowNodesById = useMemo(() => {
    const byId = new Map<string, CodeMapCardFlowNode>();
    for (const flowNode of flowNodes) {
      byId.set(flowNode.id, flowNode);
    }
    return byId;
  }, [flowNodes]);

  // P4-7d: the entry-candidate listing for the map on screen, fetched with
  // its section while Revealed is shown — once per map fetch (a refresh's
  // new edges array starts a new one; a summary patch doesn't), never on a
  // toggle back to a state already held. The canvas is never blocked on it:
  // a refresh keeps the previous state drawn, and loading has a status line.
  // Out-of-order replies are dropped (`revealListingRequests` +
  // `revealListingReplyOutcome`'s section and held-state checks).
  useEffect(() => {
    if (!revealDrawn || projectPath === null || revealMapStamp === null || currentRevealKey === null) {
      return;
    }
    if (!needsRevealListing(revealHeldRef.current, currentRevealKey, revealMapStamp, entryPinsRevision)) {
      return;
    }
    const key = currentRevealKey;
    const mapStamp = revealMapStamp;
    const mapNodes = revealMapNodesRef.current;
    const requestedSection = revealSection;
    const pinsRevision = entryPinsRevision;
    // P4-7g: a re-listing for the map fetch already held is a pin change,
    // not a refresh — it never moves the view.
    const sameFetch = revealHeldRef.current?.key === key && revealHeldRef.current.mapStamp === mapStamp;
    const requestId = revealListingRequests.begin();
    const started = startRevealListing(revealHeldRef.current, key, mapStamp, pinsRevision);
    revealHeldRef.current = started;
    setRevealHeld(started);
    const settle = (result: EntryCandidatesResult) => {
      // P4-7e: a refresh keeps what was drilled, pruned to the new map.
      // P4-7g: a pin change does too — the new candidates in column 0,
      // the drill beneath those still listed kept.
      const drillGraph =
        started.listing.status === 'loading' && started.listing.previous !== null
          ? revealDrillGraphFor(revealDrillGraphRef.current, mapNodes, mapStamp)
          : null;
      const outcome = revealListingReplyOutcome({
        isLatest: revealListingRequests.isLatest(requestId),
        requestedSection,
        currentSection: sectionRef.current,
        held: revealHeldRef.current,
        key,
        mapStamp,
        result,
        pinsRevision,
        sameFetch,
        drillGraph,
      });
      if (outcome.kind === 'ignore') {
        return;
      }
      if (outcome.kind === 'unknown-section') {
        // The section left the allowlist: the shell falls back to `all`
        // (P4-4d), like every other section-scoped operation.
        const gone: HeldReveal = {
          key,
          mapStamp,
          listing: {
            status: 'error',
            message: codeMapFailureMessage({ status: 'unknown-section', section: outcome.section, knownSections: [] }),
          },
        };
        revealHeldRef.current = gone;
        setRevealHeld(gone);
        onUnknownSectionRef.current?.(outcome.section);
        return;
      }
      // Review round 1: a refresh's listing re-fits once, unless the user
      // has moved the view since Revealed last fitted. A first listing is
      // fitted by the toggle's own request (or the first fit).
      if (
        outcome.held.listing.status === 'ready' &&
        revealRefitOnListing({
          revealDrawn: revealDrawnRef.current,
          hadPrevious: started.listing.status === 'loading' && started.listing.previous !== null,
          userMoved: revealUserMovedRef.current,
          sameFetch,
        })
      ) {
        revealViewRequestRef.current = { target: 'revealed', key, mapStamp };
      }
      const settledFrom = revealHeldRef.current;
      revealHeldRef.current = outcome.held;
      setRevealHeld(outcome.held);
      const landed = outcome.held.listing;
      const drawnBefore =
        settledFrom !== null && settledFrom.listing.status === 'loading' ? settledFrom.listing.previous : null;
      if (landed.status === 'ready' && landed.pinsListingFailed !== undefined) {
        // P4-7g review round 1: a failed pin-change listing kept the drawn
        // state as it was, so every reveal step still applies.
        // FIX-5 (P4-7g review round 1 #2): the failure is the latest event —
        // a drill's announcement no longer outranks it in the Panel line.
        clearRevealAnnouncement();
        return;
      }
      if (sameFetch && landed.status === 'ready' && drawnBefore !== null && drillGraph !== null && drillGraph.edges === mapStamp) {
        // P4-7g review round 1: a pin change on the same map rebases the
        // reveal steps the way it rebased the drawn state; only the steps
        // that no longer apply leave history.
        const graph = drillGraph;
        const { candidates, relations } = landed.state;
        const fresh = initialRevealState({ status: 'found', candidates, totalQualifying: 0, relations: [...relations] });
        setHistory((previous) =>
          rebaseRevealHistory(previous, {
            key,
            mapStamp,
            previous: drawnBefore,
            landed: landed.state,
            rebase: (state) => refreshRevealState(state, fresh, graph),
          }),
        );
        return;
      }
      // P4-7f: a listing that lands replaces the state every reveal snapshot
      // was taken from (a refresh rebases the drill), so no reveal entry
      // survives it — Back never restores a pre-refresh state.
      setHistory((previous) => historyWithoutReveals(previous));
    };
    if (isDevFixtureMode) {
      // A synthetic fixture has no Graph Service map to list candidates from.
      settle({ status: 'error', message: DEV_FIXTURE_NO_ENTRY_CANDIDATES });
      return;
    }
    window.driller.listEntryCandidates(projectPath, requestedSection ?? undefined).then(settle, (error: unknown) =>
      settle({ status: 'error', message: error instanceof Error ? error.message : String(error) }),
    );
  }, [
    revealDrawn,
    projectPath,
    revealMapStamp,
    revealSection,
    currentRevealKey,
    revealListingRequests,
    isDevFixtureMode,
    entryPinsRevision,
    clearRevealAnnouncement,
  ]);

  // P4-7d: a navigation to a Node Revealed doesn't draw switches to Full
  // (keeping the reveal state), says so, and replays once Full is laid out —
  // never a silent no-op. Read through a ref by `navigateToNodeImpl`,
  // `goBack`/`goForward` and `fitViewToPath`, so their identities (and Full's
  // behaviour) don't change: outside Revealed it returns `false` at once.
  const routeThroughFullMapRef = useRef<(ids: readonly string[], action: PendingFullNavigation) => boolean>(
    () => false,
  );
  routeThroughFullMapRef.current = (ids, action) => {
    // P4-7f review round 1: any navigation (not a replay) ends a drill announcement.
    if (!replayingFullNavigationRef.current) {
      clearRevealAnnouncement();
    }
    if (!revealDrawn || fetchState.status !== 'ready') {
      // Review round 1: the next navigation clears the switch status line —
      // but not the replay of the navigation that set it.
      if (!replayingFullNavigationRef.current) {
        setRevealSwitchStatus(null);
      }
      return false;
    }
    const mapNodes = fetchState.nodes;
    const target = hiddenNavigationTarget(
      ids,
      (id) => flowNodesById.has(id),
      (id) => mapNodes.find((node) => node.id === id),
    );
    if (target === null) {
      return false;
    }
    pendingFullNavigationRef.current = action;
    setRevealSwitchStatus(revealSwitchMessage(target.name));
    setExpandedClusterIds(new Set());
    setRevealView('full');
    return true;
  };

  // Shared with both the live render's `lodResult` (below) and
  // `centerOnNode`'s hypothetical-viewport resolution — the same
  // already-laid-out Node-ID/position set `computeLOD` needs (Boundaries &
  // Constraints: never by array index/position — this is the position
  // `layoutNodes` already computed for each content-stable Node id, not a
  // fresh derivation from list order).
  // P4-2 phase 3c: `flowNodes` includes the "Show types & modules" folded
  // cards (canvas only), so they go through LOD — clustered and revealed —
  // and reach `visibleNodeIds` like any card; nothing that counts reads this.
  const lodInputNodes = useMemo<LODInputNode[]>(
    () => [...flowNodes, ...communityFlowNodes].map((flowNode) => ({ id: flowNode.id, position: flowNode.position })),
    [flowNodes, communityFlowNodes],
  );

  /**
   * The laid-out map's own footprint, for `mapMinZoom`'s floor. Positions are
   * card top-left corners, so one card's size is added to put the far edge
   * inside the bounds rather than on them. Reads `lodInputNodes` because that
   * is already "every card that is drawn", collapsed community cards included.
   */
  const layoutBounds = useMemo<Rect>(() => {
    if (lodInputNodes.length === 0) {
      return { x: 0, y: 0, width: 0, height: 0 };
    }
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const { position } of lodInputNodes) {
      minX = Math.min(minX, position.x);
      maxX = Math.max(maxX, position.x);
      minY = Math.min(minY, position.y);
      maxY = Math.max(maxY, position.y);
    }
    return {
      x: minX,
      y: minY,
      width: maxX - minX + NODE_CARD_FALLBACK_WIDTH,
      height: maxY - minY + NODE_CARD_FALLBACK_HEIGHT,
    };
  }, [lodInputNodes]);

  /**
   * Places the view when All Nodes opens. Runs here rather than in
   * `changeCommunityMode` because the All Nodes coordinates do not exist until
   * `fullGrid` has been rebuilt for the expanded partition — in
   * `changeCommunityMode`'s own tick, `fullGrid` still describes the collapsed
   * layout. Fires once per switch (the ref is cleared as it applies), so it
   * never fights the user's own panning afterwards.
   */
  const layoutBoundsRef = useRef(layoutBounds);
  layoutBoundsRef.current = layoutBounds;
  const lodInputNodesRef = useRef(lodInputNodes);
  lodInputNodesRef.current = lodInputNodes;
  useEffect(() => {
    if (pendingCommunityModeOpenRef.current === null || communityMode !== pendingCommunityModeOpenRef.current) {
      return;
    }
    const instance = reactFlowInstanceRef.current;
    const grid = fullGridRef.current;
    const bounds = layoutBoundsRef.current;
    const container = containerSize;
    if (instance === null || grid === null || bounds.width <= 0 || container.width <= 0) {
      return;
    }
    pendingCommunityModeOpenRef.current = null;
    if (communityMode === 'grouped') {
      // W-026: back to the overview Grouped opens at — the same placement as
      // the map's first view, over the collapsed layout.
      const overview = initialViewport({
        nodes: lodInputNodesRef.current,
        cardSize: { width: NODE_CARD_FALLBACK_WIDTH, height: NODE_CARD_FALLBACK_HEIGHT },
        viewport: container,
        minReadableZoom: ROUTE_MIN_READABLE_ZOOM,
        maxZoom: MAP_MAX_ZOOM,
        lodThreshold: LOD_ZOOM_THRESHOLD,
      });
      if (overview !== null) {
        void instance.setViewport({ x: overview.x, y: overview.y, zoom: overview.zoom }, { duration: 300 });
      }
      return;
    }
    const opening = allNodesOpeningView(bounds, grid.blocks, container);
    instance.setCenter(opening.center.x, opening.center.y, { zoom: opening.zoom, duration: 300 });
    if (opening.openedOn !== undefined) {
      // Never leave the earlier "Showing all N Nodes" standing alone when the
      // view in fact opens on one community: that is the map asserting more
      // than the screen shows.
      announceReveal(
        `Showing all ${communityCardNodesText(partitionNodeCount(grid.structure.partition))} — the view opens on ${
          opening.openedOn.label
        }, ${communityCardNodesText(opening.openedOn.memberCount)}`,
      );
    }
    // `[2026-10-25]` Deliberately keyed on the MODE alone, with the layout read
    // through refs. Keying it on `layoutBounds`/`fullGrid` made it fire again
    // every time their identity churned — and `setCenter` moves the viewport,
    // which churns them — so a caller that re-enters All Nodes inside a
    // `waitFor` retry loop (as the section tests do) could never settle: each
    // retry re-armed the flag and the effect animated the viewport again.
  }, [communityMode, announceReveal]);

  /**
   * What `computeLOD` may cluster: the Node and folded cards alone. A
   * collapsed community card is already an aggregate of the call graph's own
   * making, so bucketing it with its neighbours by on-screen proximity would
   * relabel it "Cluster of N Nodes" — the exact conflation arc42.md §8
   * forbids. `lodInputNodes` above still carries them, because the first fit
   * and `centerOnNode` must see every card that is drawn.
   */
  const lodClusterableNodes = useMemo<LODInputNode[]>(
    () => flowNodes.map((flowNode) => ({ id: flowNode.id, position: flowNode.position })),
    [flowNodes],
  );

  // `zoom` is banded (geometric, anchored on `LOD_ZOOM_THRESHOLD`) rather
  // than used raw — see `quantizeZoomBand`'s comment. `worldWidth`/
  // `worldHeight` are derived from the *banded* zoom too, so they (and the
  // `computeLOD` call they feed) stay stable within a band instead of
  // drifting on every animation-frame's exact zoom value.
  // Pan is quantized separately, to a quarter of the current (banded)
  // viewport size — panning less than that doesn't move `viewportBounds`
  // enough to matter, so it doesn't trigger a `computeLOD` recompute either.
  // FIX-7: `liveLODView` places the bounds' origin with the REAL zoom (it
  // used the banded one, which slid the bounds off a far-away centred Node).
  const {
    zoomBand,
    bounds: { x: boundsX, y: boundsY, width: worldWidth, height: worldHeight },
  } = liveLODView(viewport, containerSize, LOD_ZOOM_THRESHOLD);

  // AD-2's clustering half: `computeLOD` grid-buckets the already laid-out
  // Nodes and only ever promotes a bucket to full rendering when it's both
  // at/above `threshold` (or a lone Node in its cell) AND within
  // `viewportBounds` (review finding — see `map/lod/index.ts`'s doc
  // comment for why the viewport gate is load-bearing, not decorative).
  //
  // P0-2b: short-circuited entirely in Health Audit Mode, which mounts no
  // `<ReactFlow>` — this is an O(Nodes) pass, on the app's first-open landing
  // surface, for a canvas that never appears (AD-15's budgets). arc42 §8 now
  // says this mode does not consume the LOD module; this is what makes that
  // true. `computeLOD` and `Cluster` themselves are untouched (the spec's Ask
  // First) — only whether this caller calls them.
  //
  // `lodInputNodes` above is deliberately NOT gated with it: `centerOnNode`
  // reads the same list to resolve a reveal-zoom, and handing that an empty
  // list would be a silent wrong answer rather than a skipped one. It is a
  // projection of an array `flowNodes` already built, not a second traversal.
  const lodResult = useMemo(
    () =>
      mode === 'healthAudit'
        ? EMPTY_LOD_RESULT
        : computeLOD({
            nodes: lodClusterableNodes,
            zoom: zoomBand,
            threshold: LOD_ZOOM_THRESHOLD,
            viewportBounds: { x: boundsX, y: boundsY, width: worldWidth, height: worldHeight },
          }),
    // Depends on the individual quantized numbers, not a `viewportBounds`
    // object literal — a fresh object every render would defeat memoization
    // even when its numeric contents are unchanged.
    [mode, lodClusterableNodes, zoomBand, boundsX, boundsY, worldWidth, worldHeight],
  );

  // Story 1.9 (Phase 2): the `found` trace's Node ids and (FIX-2) every real
  // `CALLS` edge among them — never consecutive `path` pairs — the two Sets
  // `renderedNodes`/`renderedEdges` below consult to thread a distinguishing
  // `className` onto matching rendered nodes/edges. Empty (never recreated) outside `'found'` so the
  // highlight clears the instant a new search starts or a prior result is
  // superseded — no separate cleanup step needed.
  // P2-4: derived by the pure `pathTraceHighlight` (a `'neighbors'` trace
  // reads its stored snapshot, highlighted like `'found'`).
  // FIX-2: the `'found'` highlight is every real `CALLS` edge among the
  // reached Nodes, so it reads the map's own edges (`callEdges`), passed in
  // rather than stored with the trace — the trace stays the engine's result.
  const pathHighlight = useMemo(() => pathTraceHighlight(pathTrace, callEdges), [pathTrace, callEdges]);
  const pathHighlightNodeIds = pathHighlight.nodeIds;

  // Story 3.2 (Phase 2): the combined blast radius's own highlight Set —
  // mirrors `pathHighlightNodeIds`'s own Set-typed, `EMPTY_ID_SET`-outside-
  // its-happy-path precedent just above, sliced locally from the whole
  // already-fetched `hopDistances` at the stepper's current depth
  // (`nodeId → distance <= currentDepth`, Always) rather than a fresh IPC
  // call per step. Gated on `mode === 'prReview'` too, same reasoning as
  // `changedNodeIds` above — a resolved blast radius persists across a mode
  // toggle (Never: "no re-triggering ... on a bare mode toggle"), but only
  // PR Review Mode itself ever renders it.
  const blastRadiusNodeIds = useMemo<ReadonlySet<string>>(() => {
    if (mode !== 'prReview' || blastRadiusState.status !== 'resolved') {
      return EMPTY_ID_SET;
    }
    // P4-3c: the same slice the metrics table's affected rows read.
    return nodesWithinDepth(blastRadiusState.hopDistances, blastRadiusDepth);
  }, [mode, blastRadiusState, blastRadiusDepth]);

  /**
   * P0-2b: Health Audit Mode's cluster-card grid, grouped by P0-2a's pure
   * helper. Keyed only on `[mode, fetchState]` — never on `lodResult` — for
   * the same reason Story 4.1's deleted per-Node count scan was: `lodResult`
   * recomputes on every pan/zoom that crosses a quantization boundary, and
   * this O(total Nodes) grouping's own inputs never change on that cadence.
   * In this mode there is no canvas to pan at all, but the memo must still
   * not re-run for the other two modes' viewport traffic.
   *
   * `null` outside Health Audit Mode, or before the fetch is `ready`, so the
   * JSX gate below is a plain null check and the existing loading/empty/
   * degraded notices keep the surface to themselves (I/O Matrix: "Existing
   * notice only; no grid, no empty card frame").
   *
   * Deliberately NOT gated on the three signal-family toggles — those are
   * Code Map canvas rendering preferences, and this is Health Audit Mode's
   * own Risk Overlay reading of what a Node carries. `family: 'ingested'` is
   * excluded by `riskCountForNode` for the same reason: Epic 3's PR-bot
   * findings are not part of Epic 2's Risk Overlay.
   */
  const healthClusters = useMemo<HealthClusterGrouping | null>(() => {
    if (mode !== 'healthAudit' || fetchState.status !== 'ready') {
      return null;
    }
    return groupNodesIntoHealthClusters(fetchState.nodes);
  }, [mode, fetchState]);

  // W-157: the Health Audit cards the user expanded past the row cap, by
  // directory. Kept for the open project only: another project starts with
  // every card folded.
  const [expandedHealth, setExpandedHealth] = useState<{ projectPath: string | null; directories: ReadonlySet<string> }>({
    projectPath: null,
    directories: new Set(),
  });
  const expandedHealthDirectories = expandedHealth.projectPath === projectPath ? expandedHealth.directories : EMPTY_ID_SET;
  const toggleHealthDirectory = useCallback(
    (directory: string) => {
      setExpandedHealth((previous) => {
        const directories = new Set(previous.projectPath === projectPath ? previous.directories : []);
        if (!directories.delete(directory)) {
          directories.add(directory);
        }
        return { projectPath, directories };
      });
    },
    [projectPath],
  );

  // P0-2b: likewise skipped in Health Audit Mode — see `lodResult` above.
  // Without this, every flow node and the whole `flowEdges` filter/map pass
  // would still be built for a canvas that never mounts.
  const { renderedNodes, renderedEdges, renderedVisibleIds } = useMemo(() => {
    if (mode === 'healthAudit') {
      return { renderedNodes: EMPTY_FLOW_NODES, renderedEdges: EMPTY_FLOW_EDGES, renderedVisibleIds: EMPTY_ID_SET };
    }
    const visibleNodeIds = new Set(lodResult.fullNodeIds);
    const nodes: CodeMapAnyFlowNode[] = [];

    // Story 1.9 (Phase 2): a highlighted path Node gets an additional
    // `className` on the `@xyflow/react` node wrapper itself (no existing
    // highlight mechanism to extend — Code Map) — never mutating the shared
    // `flowNode` object from `flowNodesById` in place, since that same
    // object is reused across renders/clusters.
    // Only applied to a full (non-clustered) rendered card — a path Node
    // still folded into an unexpanded LOD cluster has no card of its own to
    // mark. FIX-1: once a route fit settles, the zoom is at or above
    // `ROUTE_MIN_READABLE_ZOOM` (a sprawling route's fit — measured at 0.14
    // live — clamps to that floor on the route's first Node instead; the
    // unmeasured-viewport `fitBounds` fallback is lifted to it after its
    // animation), so the route's on-screen Nodes render as cards post-fit.
    //
    // Story 3.2 (Phase 2): renamed from `withPathHighlight` and extended to
    // also thread the blast-radius highlight's own `className` onto the same
    // wrapper — both classes can legitimately land on the same Node at once
    // (Boundaries & Constraints: "A Node CAN be both path-highlighted and
    // blast-radius-highlighted at once; that combination must stay visually
    // distinguishable ... via an explicit combined selector"), so this joins
    // whichever of the two apply into one space-separated `className` rather
    // than the two highlights fighting over a single value (only one branch
    // of a ternary could ever win). `styles.css`'s own
    // `.code-map__path-highlight.code-map__blast-radius-highlight` selector
    // is what resolves that combination once both classes are present here.
    const withHighlight = (flowNode: CodeMapCardFlowNode): CodeMapCardFlowNode => {
      const className = nodeHighlightClassName(flowNode.id, pathHighlightNodeIds, blastRadiusNodeIds, contractDependentsById);
      // W-058: only the anchor's card gets a new object; every other card
      // keeps its identity, so moving the mark re-renders two cards at most.
      const marked: CodeMapCardFlowNode =
        flowNode.type === 'codeMapNode' && flowNode.id === edgeAnchorId
          ? { ...flowNode, data: { ...flowNode.data, lastOpened: true } }
          : flowNode;
      return className !== null ? { ...marked, className } : marked;
    };

    for (const id of lodResult.fullNodeIds) {
      const flowNode = flowNodesById.get(id);
      if (flowNode) {
        nodes.push(withHighlight(flowNode));
      }
    }

    for (const cluster of lodResult.clusters) {
      if (expandedClusterIds.has(cluster.id)) {
        // Client-side expand (Boundaries & Constraints): render this
        // cluster's real constituent Nodes instead of the cluster card —
        // never a Graph Service call.
        for (const nodeId of cluster.nodeIds) {
          const flowNode = flowNodesById.get(nodeId);
          if (flowNode) {
            nodes.push(withHighlight(flowNode));
            visibleNodeIds.add(nodeId);
          }
        }
        continue;
      }
      // P3-11: PR Review's changed marker (`0` everywhere else).
      const changedCount = changedMemberCount(cluster.nodeIds, renderChangedIds);
      // P4-2 phase 3c: and its changed-contract dependents marker.
      const affectedCount = changedMemberCount(cluster.nodeIds, contractDependentsById);
      // W-020: and the members the blast radius reaches, beyond the changed ones.
      const reachedCount = reachedMemberCount(cluster.nodeIds, blastRadiusNodeIds, renderChangedIds);
      const clusterNode: CodeMapClusterFlowNode = {
        id: cluster.id,
        type: 'codeMapCluster',
        position: cluster.position,
        data: {
          cluster,
          onExpand: expandCluster,
          changedCount,
          ...(affectedCount > 0 ? { affectedCount } : {}),
          ...(reachedCount > 0 ? { reachedCount } : {}),
        },
      };
      nodes.push(clusterNode);
    }

    // The collapsed community cards, drawn as they are: never clustered
    // (they are not in `lodClusterableNodes`), never highlight-threaded
    // (a community carries no risk, no blast radius and no path).
    for (const communityNode of communityFlowNodes) {
      nodes.push(communityNode);
      visibleNodeIds.add(communityNode.id);
    }

    // P3-11: see `assembleRenderedEdges` — card-to-card edges, plus a
    // changed Node's edges re-anchored on a cluster, all highlight-threaded.
    const edges = assembleRenderedEdges({
      flowEdges,
      clusters: lodResult.clusters,
      expandedClusterIds,
      visibleNodeIds,
      changedNodeIds: renderChangedIds,
      pathHighlight,
    });

    return { renderedNodes: nodes, renderedEdges: edges, renderedVisibleIds: visibleNodeIds };
  }, [
    mode,
    lodResult,
    flowNodesById,
    communityFlowNodes,
    expandedClusterIds,
    expandCluster,
    flowEdges,
    pathHighlightNodeIds,
    pathHighlight,
    blastRadiusNodeIds,
    contractDependentsById,
    renderChangedIds,
    edgeAnchorId,
  ]);

  // P4-7h (founder decision 2026-10-05): the "shares N" edges are drawn only
  // for the hovered — else the keyboard-focused — candidate card, to its
  // strongest partners (at most 3). Separate from the node memos above, so a
  // hover never re-lays out or re-measures a card: only this short edge list
  // changes. Only candidate ids are ever stored, so hovering other cards
  // doesn't re-render.
  const [hoveredCandidateId, setHoveredCandidateId] = useState<string | null>(null);
  const [focusedCandidateId, setFocusedCandidateId] = useState<string | null>(null);
  const revealCandidatesRef = useRef<ReadonlyMap<string, EntryCandidate> | null>(null);
  revealCandidatesRef.current = revealCanvas?.candidates ?? null;
  revealDrawnStateRef.current = revealCanvas?.state ?? null;
  const handleNodeMouseEnter: NodeMouseHandler<CodeMapAnyFlowNode> = useCallback((_event, flowNode) => {
    if (revealCandidatesRef.current?.has(flowNode.id) === true) {
      setHoveredCandidateId(flowNode.id);
    }
  }, []);
  const handleNodeMouseLeave: NodeMouseHandler<CodeMapAnyFlowNode> = useCallback((_event, flowNode) => {
    setHoveredCandidateId((current) => (current === flowNode.id ? null : current));
  }, []);
  const handleCanvasFocus = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const id = canvasNodeIdOf(event.target);
    setFocusedCandidateId(id !== null && revealCandidatesRef.current?.has(id) === true ? id : null);
  }, []);
  const handleCanvasBlur = useCallback(() => setFocusedCandidateId(null), []);
  const sharedReachEdges = useMemo(
    () =>
      revealCanvas === null
        ? EMPTY_FLOW_EDGES
        : sharedReachFlowEdges(relationEdges(revealCanvas.state, hoveredCandidateId ?? focusedCandidateId)),
    [revealCanvas, hoveredCandidateId, focusedCandidateId],
  );
  const canvasEdges = useMemo(
    () =>
      // The community link edges join the same filter the shared-reach ones
      // do: drawn only while both their cards are.
      withSharedReachEdges(
        withSharedReachEdges(renderedEdges, communityEdges, renderedVisibleIds),
        sharedReachEdges,
        renderedVisibleIds,
      ),
    [renderedEdges, communityEdges, sharedReachEdges, renderedVisibleIds],
  );

  const handleNodeClick: NodeMouseHandler<CodeMapAnyFlowNode> = useCallback(
    (_event, flowNode) => {
      // P4-2 phase 3c: see `activateCanvasCard` — a map card's `onActivate`
      // is `activateNode`; a folded card's is `activateFoldedNode`.
      activateCanvasCard(flowNode, expandCluster);
    },
    [expandCluster],
  );

  // The shared traversal primitive (Story 1.4 Code Map: `navigateToNode`)
  // both a fresh edge/affordance click and a Back/Forward replay funnel
  // through — everything except history bookkeeping, which only the
  // former does (see `navigateToNodeImpl` vs. `goBack`/`goForward` below).
  // Returns whether it actually moved the viewport (false if the target
  // Node or the `<ReactFlow>` instance can't be resolved — defensive; every
  // edge/affordance target is a real Node ID sourced from the already-
  // fetched map, so this should not happen in practice).
  const centerOnNode = useCallback(
    (id: string): boolean => {
      const flowNode = flowNodesById.get(id);
      const instance = reactFlowInstanceRef.current;
      if (!flowNode || !instance) {
        // Review fix: was a fully silent no-op — this is the one signal
        // that surfaces a stale/unresolvable traversal target during
        // development (e.g. a history entry left over from a discarded map
        // before fix #1, or an adjacency id that somehow still doesn't
        // resolve despite fix #10's validation).
        console.warn(
          `CodeMap: navigateToNode couldn't center on "${id}" — ${
            !flowNode ? 'no Node with that id in the current map' : 'the ReactFlow instance is not ready yet'
          }.`,
        );
        return false;
      }
      const currentZoom = instance.getViewport().zoom;
      // Boundaries & Constraints: "Re-centering onto a Node currently
      // inside a collapsed LOD cluster also zooms in enough to cross the
      // cluster threshold at that position — never a re-center that lands
      // on a still-clustered point." `resolveZoomToRevealNode` is a no-op
      // (returns `currentZoom` unchanged) when the target already resolves
      // full at the current zoom.
      const zoom = resolveZoomToRevealNode({
        targetId: id,
        targetPosition: flowNode.position,
        nodes: lodInputNodes,
        currentZoom,
        threshold: LOD_ZOOM_THRESHOLD,
        containerWidth: containerSize.width,
        containerHeight: containerSize.height,
      });
      instance.setCenter(flowNode.position.x, flowNode.position.y, { zoom, duration: 300 });
      focusedNodeIdRef.current = id;
      setEdgeAnchorId(id);
      return true;
    },
    [flowNodesById, lodInputNodes, containerSize],
  );

  // Pure history-stack update (no side effects — safe under React's dev-
  // mode double-invocation of state updaters): truncates any forward
  // entries past the current position before appending, exactly like a
  // browser's own history stack. Review fixes kept in `pushHistoryEntry`:
  // a navigation to the Node already current is a no-op (forward entries
  // kept), and the stack is capped at `MAX_HISTORY_LENGTH`, oldest first.
  // P4-7f: it takes the entry union; a reveal entry is never deduped.
  const pushHistory = useCallback((entry: HistoryEntry) => {
    setHistory((previous) => pushHistoryEntry(previous, entry));
  }, []);

  const navigateToNodeImpl = useCallback(
    (id: string) => {
      if (routeThroughFullMapRef.current([id], { kind: 'navigate', id })) {
        return;
      }
      if (centerOnNode(id)) {
        pushHistory({ kind: 'node', id });
      }
    },
    [centerOnNode, pushHistory],
  );

  // Keeps `navigateToNode`'s stable wrapper (see its declaration above)
  // pointed at the current implementation — see that declaration's comment
  // for why this indirection exists.
  useEffect(() => {
    navigateToNodeImplRef.current = navigateToNodeImpl;
  }, [navigateToNodeImpl]);

  // P4-7f: Back/Forward over a reveal entry — restores the snapshot into the
  // held state (renderer-local: no IPC, never a re-listing), switches to
  // Revealed if Full is shown, centres on the step's Node once it is laid out
  // (if still revealed), and says what happened in the Panel's status line.
  // A snapshot that isn't for the map on screen is never applied: the stale
  // reveal entries leave history instead (`restoreRevealSnapshot`).
  const applyRevealHistoryMove = useCallback(
    (move: Extract<HistoryMove, { kind: 'reveal' }>) => {
      const { key, mapStamp } = revealMapRef.current;
      const expected = move.how === 'redo' ? move.entry.before : move.entry.after;
      if (mode !== 'codeMap') {
        // Review round 1: never touched from PR Review (`skipReveals`).
        return;
      }
      const restored = restoreRevealSnapshot(revealHeldRef.current, key, move.entry, expected, move.restore);
      if (restored === null) {
        // Review round 1: only this step leaves history, and it says so.
        console.warn('CodeMap: a reveal history step is not for the map on screen — dropped from history.');
        setHistory((previous) => historyWithoutEntry(previous, move.entry));
        announceReveal(REVEAL_STEP_STALE_TEXT);
        return;
      }
      const active = document.activeElement;
      const focusedCard =
        active instanceof HTMLElement && active.closest('.react-flow__node') !== null ? active : null;
      revealHeldRef.current = restored;
      setRevealHeld(restored);
      const at = move.how === 'undo' ? move.index + 1 : move.index;
      setHistory((previous) => (previous.stack[at] === move.entry ? { ...previous, index: move.index } : previous));
      pendingFullNavigationRef.current = null;
      if (revealViewRef.current !== 'revealed') {
        // Like an explicit toggle, keep the Full viewport to come back to —
        // but ask for no fit: the centring below moves the view.
        fullViewportRef.current = revealViewRequestForToggle({
          from: revealViewRef.current,
          to: 'revealed',
          key,
          mapStamp,
          viewport: reactFlowInstanceRef.current?.getViewport() ?? null,
          saved: fullViewportRef.current,
        }).saved;
        setExpandedClusterIds(new Set());
        setRevealView('revealed');
      }
      setRevealFocusRequest({ id: move.centerId, fallbackId: move.entry.focusId, focusedCard });
      announceReveal(formatRevealHistoryAnnouncement(move.how, move.entry));
    },
    [mode, announceReveal],
  );

  const handleEdgeClick: EdgeMouseHandler<FlowEdge> = useCallback(
    (_event, edge) => {
      // P4-7e review round 1: a ref connector joins a Node to a render-only
      // ref card — never a Node pair, so it never navigates (and no ref card
      // id ever enters history). Connectors are also non-interactive.
      if (isRevealConnectorEdgeId(edge.id)) {
        return;
      }
      // A community link edge joins two community cards, not a Node pair, so
      // it never navigates — and its endpoints are community ids, which must
      // never reach `navigateToNode`, the history or a Graph Service call
      // (AD-2), exactly as a cluster id must not.
      if (isCommunityLinkEdgeId(edge.id)) {
        return;
      }
      // P3-11: a synthetic cluster edge's rendered endpoints include a
      // cluster id, which must never reach `navigateToNode` — resolve on the
      // real Node pair it stands in for. `navigateToNode` → `centerOnNode`
      // is LOD-aware (`resolveZoomToRevealNode`), so a folded target is
      // zoomed into view as a card.
      navigateToNode(edgeClickTarget(edge, focusedNodeIdRef.current));
    },
    [navigateToNode],
  );

  // Back/Forward only move `history.index` and replay the viewport move via
  // `centerOnNode` — they never call `navigateToNode`/`pushHistory`, which
  // would truncate-and-append a fresh entry and make Forward permanently
  // unreachable after every Back.
  // P4-7f: a reveal entry goes through `applyRevealHistoryMove` instead —
  // Back undoes the step (its `before`), Forward redoes it (its `after`).
  // FIX-7: only a press of a focused button is recorded (a mouse press in
  // Chromium focuses it first; a keyboard press already has it).
  const recordHistoryFocusRequest = (
    button: 'back' | 'forward',
    element: HTMLButtonElement | null,
    move: HistoryMove,
  ): void => {
    if (element === null || document.activeElement !== element || move.kind === 'none') {
      historyFocusRequestRef.current = null;
      return;
    }
    // A community step happens in place and names no Node, so it asks for
    // no card focus — the focused card is the one that was just pressed.
    const stepIds =
      move.kind === 'center' ? [move.id] : move.kind === 'community' ? [] : [move.centerId, move.entry.focusId];
    if (stepIds.length === 0) {
      historyFocusRequestRef.current = null;
      return;
    }
    historyFocusRequestRef.current = { button, stepIds, at: Date.now() };
  };
  const goBack = useCallback(() => {
    const move = historyMove(history, 'back', { skipReveals: mode !== 'codeMap' });
    recordHistoryFocusRequest('back', historyBackButtonRef.current, move);
    if (move.kind === 'reveal') {
      applyRevealHistoryMove(move);
      return;
    }
    if (move.kind === 'community') {
      applyCommunityHistoryMove(move);
      return;
    }
    if (move.kind !== 'center') {
      return;
    }
    const nextIndex = move.index;
    const id = move.id;
    if (routeThroughFullMapRef.current([id], { kind: 'history', id, index: nextIndex })) {
      return;
    }
    // Review fix: only move `history.index` if `centerOnNode` actually
    // succeeded — a stale id (e.g. one somehow left over across a map
    // reload) or the ReactFlow instance not being ready would otherwise
    // move the toolbar's position without moving the viewport, permanently
    // desyncing that history slot. `centerOnNode` itself already logs a
    // `console.warn` on failure (fix #5).
    if (!centerOnNode(id)) {
      return;
    }
    setHistory((previous) => ({ ...previous, index: nextIndex }));
  }, [history, centerOnNode, applyRevealHistoryMove, applyCommunityHistoryMove, mode]);

  const goForward = useCallback(() => {
    const move = historyMove(history, 'forward', { skipReveals: mode !== 'codeMap' });
    recordHistoryFocusRequest('forward', historyForwardButtonRef.current, move);
    if (move.kind === 'reveal') {
      applyRevealHistoryMove(move);
      return;
    }
    if (move.kind === 'community') {
      applyCommunityHistoryMove(move);
      return;
    }
    if (move.kind !== 'center') {
      return;
    }
    const nextIndex = move.index;
    const id = move.id;
    if (routeThroughFullMapRef.current([id], { kind: 'history', id, index: nextIndex })) {
      return;
    }
    // Review fix: see `goBack`'s matching comment — only advance on success.
    if (!centerOnNode(id)) {
      return;
    }
    setHistory((previous) => ({ ...previous, index: nextIndex }));
  }, [history, centerOnNode, applyRevealHistoryMove, applyCommunityHistoryMove, mode]);

  // FIX-1: the map's measured size — this component's ResizeObserver first,
  // then `@xyflow/react`'s store — or 0×0 when neither has measured yet.
  // Reads refs only, so it is stable across renders.
  //
  // W-165: React Flow writes 500×500 into its store when its container
  // measures 0 (`useResizeHandler`'s `size.width || 500`), so the store is
  // trusted only while its own container really has a size — the same
  // `offsetWidth`/`offsetHeight` React Flow reads. A first fit to the
  // stand-in was marked done and never redone when the real size came.
  const measuredViewportSize = useCallback((): { width: number; height: number } => {
    const own = containerSizeRef.current;
    if (own.width > 0 && own.height > 0) {
      return own;
    }
    const store = reactFlowStoreRef.current?.getState();
    const container = store?.domNode;
    if (container !== null && container !== undefined && (container.offsetWidth === 0 || container.offsetHeight === 0)) {
      return { width: 0, height: 0 };
    }
    return { width: store?.width ?? 0, height: store?.height ?? 0 };
  }, []);

  // FIX-3: the first view of a mounted canvas. `initialFitDecision` gates it
  // (instance, current project's laid-out map, measured size — own
  // ResizeObserver, else React Flow's store); `initialViewport` computes it.
  // A layout effect, so the fit is applied before the browser paints; the
  // canvas is also hidden until then (`awaitingFirstFit`). The component's own
  // `viewport` state is set explicitly too: React Flow does fire `onMove` for
  // a programmatic `setViewport` (its pan-zoom handler skips only `internal`
  // events), but the LOD pass must not depend on that to leave the pre-fit
  // zoom. Instant, like the `fitView` it replaces.
  // P4-4 phase 1c: keyed on the section of the map ON SCREEN (its reply's
  // `section`), not the prop — in the render where the prop has changed, the
  // previous section's Nodes are still laid out, and fitting those would
  // spend the fit the new section's Nodes are owed.
  const shownSection = fetchState.status === 'ready' ? (fetchState.section ?? null) : null;
  viewContextRef.current = { viewport, projectPath, section: shownSection };
  useLayoutEffect(() => {
    const instance = reactFlowInstanceRef.current;
    const size = measuredViewportSize();
    const decision = initialFitDecision({
      pending: initialFitRef.current.pending,
      instanceReady: instance !== null,
      projectPath,
      fittedProjectPath: initialFitRef.current.fittedProjectPath,
      section: shownSection,
      fittedSection: initialFitRef.current.fittedSection,
      nodesCount: lodInputNodes.length,
      size,
    });
    if (decision === 'done' || instance === null) {
      return undefined;
    }
    if (decision === 'wait') {
      // Review round 1: Revealed with nothing to draw yet shows the canvas
      // (and its Panel status) at once; the fit stays armed for the cards.
      if (initialFitRetry >= INITIAL_FIT_MAX_RETRIES || revealEndsFirstFitWait(revealDrawn, lodInputNodes.length)) {
        // Never became fittable: reveal what's there rather than leave the
        // canvas hidden. The fit stays armed, so it still lands if it can.
        setAwaitingFirstFit(false);
        return undefined;
      }
      const frame = requestAnimationFrame(() => setInitialFitRetry((retry) => retry + 1));
      return () => cancelAnimationFrame(frame);
    }
    const next = initialViewport({
      nodes: lodInputNodes,
      cardSize: { width: NODE_CARD_FALLBACK_WIDTH, height: NODE_CARD_FALLBACK_HEIGHT },
      viewport: size,
      minReadableZoom: ROUTE_MIN_READABLE_ZOOM,
      maxZoom: MAP_MAX_ZOOM,
      lodThreshold: LOD_ZOOM_THRESHOLD,
    });
    if (next === null) {
      return undefined;
    }
    initialFitRef.current = completeInitialFit(projectPath, shownSection);
    const nextViewport = { x: next.x, y: next.y, zoom: next.zoom };
    // P5-f: a first fit of Full may be redone once its cards are measured.
    fullFitMarkRef.current = revealDrawn
      ? null
      : { viewport: nextViewport, key: revealMapRef.current.key, mapStamp: revealMapRef.current.mapStamp };
    void instance.setViewport(nextViewport);
    setViewport(nextViewport);
    setAwaitingFirstFit(false);
    return undefined;
  }, [canvasInitCount, initialFitRetry, lodInputNodes, containerSize, measuredViewportSize, projectPath, shownSection, revealDrawn]);

  // P5-f founder decision (2026-10-19): Full's cards were measured after its
  // automatic fit and spread the grid (`recordFullCardSizes`), while the view
  // was still exactly that fit: fit again over the measured layout, as the
  // first fit would have. A pan, zoom, centring or route fit since then means
  // the view never moves. The re-fit is a fit too, so a later batch (cards
  // newly on screen after it) may refine it while nothing else has moved.
  useLayoutEffect(() => {
    if (!fullRefitPendingRef.current) {
      return;
    }
    fullRefitPendingRef.current = false;
    const instance = reactFlowInstanceRef.current;
    const mark = fullFitMarkRef.current;
    if (instance === null || mark === null || revealDrawn || !sameViewport(instance.getViewport(), mark.viewport)) {
      return;
    }
    const fit = initialViewport({
      nodes: lodInputNodes,
      cardSize: { width: NODE_CARD_FALLBACK_WIDTH, height: NODE_CARD_FALLBACK_HEIGHT },
      viewport: measuredViewportSize(),
      minReadableZoom: ROUTE_MIN_READABLE_ZOOM,
      maxZoom: MAP_MAX_ZOOM,
      lodThreshold: LOD_ZOOM_THRESHOLD,
    });
    if (fit === null) {
      return;
    }
    const next = { x: fit.x, y: fit.y, zoom: fit.zoom };
    fullFitMarkRef.current = { ...mark, viewport: next };
    routeFitSeqRef.current += 1;
    void instance.setViewport(next);
    setViewport(next);
  }, [lodInputNodes, revealDrawn, measuredViewportSize]);

  // P4-7d (review round 1): applies the view an explicit toggle owes
  // (`changeRevealView`, or a refresh's re-fit) once its cards are laid out,
  // after the first fit — `decideRevealView` decides. Entering PR Review never
  // moves the viewport (it waits); a request for another project or section
  // is dropped. Bumps `routeFitSeqRef`, so a route fit's late lift can't land
  // over it. A session that never toggles never gets a request.
  useLayoutEffect(() => {
    const instance = reactFlowInstanceRef.current;
    const decision = decideRevealView({
      request: revealViewRequestRef.current,
      codeMapMode: mode === 'codeMap',
      revealDrawn,
      key: currentRevealKey,
      mapStamp: revealMapStamp,
      canvasReady: instance !== null,
      nodesCount: lodInputNodes.length,
      awaitingFirstFit,
      saved: fullViewportRef.current,
    });
    if (decision.kind === 'none' || decision.kind === 'wait' || instance === null) {
      return;
    }
    if (decision.kind === 'drop') {
      revealViewRequestRef.current = null;
      return;
    }
    let next: Viewport | null = decision.kind === 'restore' ? decision.viewport : null;
    if (decision.kind === 'fit') {
      const fit = initialViewport({
        nodes: lodInputNodes,
        cardSize: { width: NODE_CARD_FALLBACK_WIDTH, height: NODE_CARD_FALLBACK_HEIGHT },
        viewport: measuredViewportSize(),
        minReadableZoom: ROUTE_MIN_READABLE_ZOOM,
        maxZoom: MAP_MAX_ZOOM,
        lodThreshold: LOD_ZOOM_THRESHOLD,
      });
      next = fit === null ? null : { x: fit.x, y: fit.y, zoom: fit.zoom };
    }
    if (next === null) {
      return;
    }
    revealViewRequestRef.current = null;
    revealUserMovedRef.current = false;
    routeFitSeqRef.current += 1;
    // FIX-7: a fit into Revealed may be redone once its cards are measured.
    revealFitMarkRef.current =
      decision.kind === 'fit' && revealDrawn ? { viewport: next, state: revealDrawnStateRef.current } : null;
    // P5-f: so may a fit into Full (never a restored view).
    fullFitMarkRef.current =
      decision.kind === 'fit' && !revealDrawn
        ? { viewport: next, key: revealMapRef.current.key, mapStamp: revealMapRef.current.mapStamp }
        : null;
    void instance.setViewport(next);
    setViewport(next);
  }, [mode, revealDrawn, revealHeld, currentRevealKey, lodInputNodes, revealMapStamp, awaitingFirstFit, measuredViewportSize]);

  /**
   * Story 1.9 (Phase 2): fits the viewport to show every Node in a `found`
   * path at once (Boundaries & Constraints: "an off-screen highlight isn't
   * one"). Computes the bounding box directly from `flowNodesById`'s own
   * laid-out positions — the same world-space source `centerOnNode`/
   * `resolveZoomToRevealNode` already read from above — rather than
   * `reactFlowInstance.fitView({ nodes })`, which can only resolve Nodes
   * currently registered in `@xyflow/react`'s own internal store (i.e.
   * already present in `renderedNodes`); a path Node still folded into an
   * unexpanded LOD cluster wouldn't be in that store yet, so `fitView`
   * alone could silently fail to include it. `fitBounds` has no such
   * requirement — it just needs the raw rectangle.
   *
   * FIX-1: `routeFitRequest` + `routeViewport` decide the target viewport,
   * applied with `setViewport` — a route that would only fit below
   * `ROUTE_MIN_READABLE_ZOOM` is clamped to that floor and anchored on the
   * centre of its first Node's card, and `routeFit` records the clamp for
   * the step panel. With no measured size at all it falls back to
   * `fitBounds`, then lifts that result to the floor once it settles.
   */
  const fitViewToPath = useCallback(
    (path: string[]) => {
      // P4-7d: a route through a Node Revealed doesn't draw is fitted on Full.
      if (routeThroughFullMapRef.current(path, { kind: 'fit', ids: path })) {
        return;
      }
      const instance = reactFlowInstanceRef.current;
      if (!instance) {
        console.warn('CodeMap: tracePath found a path but the ReactFlow instance is not ready yet.');
        return;
      }
      const seq = ++routeFitSeqRef.current;
      // Absolute positions: `internals.positionAbsolute` when the card is in
      // `@xyflow/react`'s store (it accounts for a `parentId`, though
      // `layoutNodes` never sets one), else the laid-out world position
      // (a card folded into an LOD cluster isn't in the store).
      const positionsById = new Map<string, { x: number; y: number }>();
      for (const id of path) {
        const position = instance.getInternalNode(id)?.internals.positionAbsolute ?? flowNodesById.get(id)?.position;
        if (position) {
          positionsById.set(id, position);
        }
      }
      const firstMeasured = path[0] !== undefined ? instance.getInternalNode(path[0])?.measured : undefined;
      const cardSize =
        firstMeasured?.width && firstMeasured.height
          ? { width: firstMeasured.width, height: firstMeasured.height }
          : { width: NODE_CARD_FALLBACK_WIDTH, height: NODE_CARD_FALLBACK_HEIGHT };
      const request = routeFitRequest(path, positionsById, cardSize, measuredViewportSize());
      if (request === null) {
        return;
      }
      if ('params' in request) {
        const next = routeViewport(request.params);
        setRouteFit({ route: path, clamped: next.clamped });
        void instance.setViewport({ x: next.x, y: next.y, zoom: next.zoom }, { duration: 300 });
        return;
      }
      // FIX-1 (I/O Matrix: viewport not measured yet): neither this
      // component's ResizeObserver nor `@xyflow/react`'s store has a size, so
      // fall back to the pre-FIX-1 `fitBounds` — then, once it settles, lift
      // its zoom to the readable floor on the anchor if it landed below.
      //
      // `console.warn` rather than `window.driller.logDiagnosticEvent`: that
      // AD-21 sink's `DiagnosticLogEntry` is a closed union with one member
      // (`'path-trace-dismissed'`) that main validates, so logging this would
      // mean a new IPC contract event type — out of FIX-1's scope.
      if (!routeFitFallbackWarnedRef.current) {
        routeFitFallbackWarnedRef.current = true;
        console.warn('CodeMap: fitting a traced route before the map viewport was measured; using fitBounds.');
      }
      const { bounds, anchor } = request.fallback;
      setRouteFit({ route: path, clamped: false });
      void instance.fitBounds(bounds, { duration: 300 }).then(() => {
        if (routeFitSeqRef.current !== seq || reactFlowInstanceRef.current !== instance) {
          return;
        }
        if (instance.getViewport().zoom >= ROUTE_MIN_READABLE_ZOOM) {
          return;
        }
        // Anchored as a clamped `routeViewport` result would be: the floor,
        // centred on the anchor in whatever size has been measured by now.
        const size = measuredViewportSize();
        const zoom = Math.min(ROUTE_MIN_READABLE_ZOOM, MAP_MAX_ZOOM);
        setRouteFit({ route: path, clamped: true });
        void instance.setViewport(
          { x: size.width / 2 - anchor.x * zoom, y: size.height / 2 - anchor.y * zoom, zoom },
          { duration: 300 },
        );
      });
    },
    // FIX-1: deliberately not `containerSize` — see `containerSizeRef`.
    [flowNodesById, measuredViewportSize],
  );

  /**
   * P2-4: a Node card pill's 1-hop neighbour trace. Replaces whatever Path
   * Trace state is showing (a search result, or another pill's trace) and
   * fits the view to the origin plus its neighbours, as `'found'` does.
   * Bumping `pathTraceRequestIdRef` means a search still in flight can't
   * land on top of it afterwards — the pill is the newer intent.
   */
  const showNeighborsImpl = useCallback(
    (originId: string, direction: NeighborDirection) => {
      const trace = neighborTrace(adjacency, originId, direction);
      if (trace.neighborIds.length === 0) {
        return;
      }
      pathTraceRequestIdRef.current += 1;
      setPathTrace({ status: 'neighbors', originId, direction, ...trace });
      fitViewToPath(trace.nodeIds);
    },
    [adjacency, fitViewToPath],
  );
  useEffect(() => {
    showNeighborsImplRef.current = showNeighborsImpl;
  }, [showNeighborsImpl]);

  // P4-7d: replays a navigation that switched to Full (`routeThroughFullMapRef`)
  // once Full is laid out — after the view effects above restored the Full
  // viewport, and after `navigateToNodeImplRef` is synced (both declared
  // earlier, so they run first in the same commit).
  useEffect(() => {
    if (revealDrawn) {
      return;
    }
    const pending = pendingFullNavigationRef.current;
    if (pending === null) {
      return;
    }
    pendingFullNavigationRef.current = null;
    replayingFullNavigationRef.current = true;
    try {
      switch (pending.kind) {
        case 'navigate':
          navigateToNodeImplRef.current(pending.id);
          break;
        case 'history':
          if (centerOnNode(pending.id)) {
            setHistory((previous) => {
              const entry = previous.stack[pending.index];
              return entry?.kind === 'node' && entry.id === pending.id ? { ...previous, index: pending.index } : previous;
            });
          }
          break;
        case 'fit':
          fitViewToPath([...pending.ids]);
          break;
      }
    } finally {
      replayingFullNavigationRef.current = false;
    }
  }, [revealDrawn, flowNodesById, centerOnNode, fitViewToPath]);
  // P4-7f: after a Back/Forward over a reveal entry, centre on its Node once
  // the restored state is laid out — only if it is still revealed, and only
  // while Revealed is drawn (PR Review never moves for it).
  useEffect(() => {
    if (revealFocusRequest === null) {
      return;
    }
    setRevealFocusRequest(null);
    // FIX-5 review round 1: a new step supersedes a rescue still waiting.
    cancelRevealFocusRescue();
    if (!revealDrawn) {
      return;
    }
    const { id, fallbackId, focusedCard } = revealFocusRequest;
    const centreId = flowNodesById.has(id) ? id : flowNodesById.has(fallbackId) ? fallbackId : null;
    if (centreId !== null) {
      centerOnNode(centreId);
    }
    // Review round 1: a restore that removed the keyboard-focused card moves
    // focus to the step's Node card if shown, else the Back button.
    // FIX-5: React Flow removes the card only in a later render (it copies
    // the `nodes` prop into its store in a passive effect), so whether the
    // card stays is read from the laid-out Nodes, and focus is moved only
    // once the card has really left the DOM — never before (focus would then
    // fall to <body> when it goes), and not if the user has moved it since.
    // Review round 1: "stays" also counts the cards drawn (a cluster card's
    // id is in the rendered set only), so no rescue waits on a card that
    // never goes.
    const focusedId = focusedCard?.closest('.react-flow__node')?.getAttribute('data-id') ?? null;
    const focusedCardStays =
      focusedCard?.isConnected === true &&
      focusedId !== null &&
      (flowNodesById.has(focusedId) || renderedNodes.some((node) => node.id === focusedId));
    if (focusedCard === null || focusedCardStays) {
      return;
    }
    const rescue = () => {
      const active = document.activeElement;
      if (active !== null && active !== document.body && active !== focusedCard) {
        return;
      }
      const stepCard =
        canvasElement?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(fallbackId)}"] .code-map__node-open`) ??
        null;
      switch (
        revealFocusRescue({
          focusWasOnCard: true,
          focusedCardStillShown: false,
          stepCardShown: stepCard !== null,
        })
      ) {
        case 'step-card':
          stepCard?.focus({ preventScroll: true });
          if (document.activeElement !== stepCard) {
            // Not focusable yet (e.g. unmeasured, so still hidden): Back.
            historyBackButtonRef.current?.focus();
          }
          break;
        case 'back-button':
          historyBackButtonRef.current?.focus();
          break;
        case 'none':
          break;
      }
    };
    if (!focusedCard.isConnected || canvasElement === null) {
      rescue();
      return;
    }
    const observer = new MutationObserver(() => {
      if (!focusedCard.isConnected) {
        cancelRevealFocusRescue();
        rescue();
      }
    });
    observer.observe(canvasElement, { childList: true, subtree: true });
    // Review round 1: never long after the step — React Flow removes the
    // card within a frame or two.
    const cap = setTimeout(cancelRevealFocusRescue, REVEAL_FOCUS_RESCUE_CAP_MS);
    revealFocusRescueRef.current = { observer, cap };
  }, [
    revealFocusRequest,
    revealDrawn,
    flowNodesById,
    renderedNodes,
    centerOnNode,
    canvasElement,
    cancelRevealFocusRescue,
  ]);
  // FIX-5: a rescue still waiting for its card to go never outlives the
  // canvas it observes (review round 1), nor the map.
  useEffect(() => cancelRevealFocusRescue, [canvasElement, cancelRevealFocusRescue]);
  // P4-7f: a reveal step belongs to one map fetch — a new fetch (a refresh)
  // drops the reveal entries taken on another one (node entries stay: Node
  // ids are content-stable across re-index). A section switch, Retry or
  // project change already clears all of history (`loadCodeMap`).
  useEffect(() => {
    setHistory((previous) =>
      historyWithoutReveals(previous, (entry) => entry.key === currentRevealKey && entry.mapStamp === revealMapStamp),
    );
  }, [currentRevealKey, revealMapStamp]);
  // Review round 1: the switch status line clears itself after
  // `REVEAL_SWITCH_STATUS_MS`, and on any mode change.
  useEffect(() => {
    if (revealSwitchStatus === null) {
      return undefined;
    }
    const timer = setTimeout(() => setRevealSwitchStatus(null), REVEAL_SWITCH_STATUS_MS);
    return () => clearTimeout(timer);
  }, [revealSwitchStatus]);
  const revealStatusModeRef = useRef(mode);
  useEffect(() => {
    if (revealStatusModeRef.current !== mode) {
      revealStatusModeRef.current = mode;
      setRevealSwitchStatus(null);
      clearRevealAnnouncement();
    }
  }, [mode, clearRevealAnnouncement]);

  /**
   * The shared "run a trace, apply the result" round trip (Story 1.9, Phase
   * 3 extraction — Phase 2 had this inlined directly in
   * `handlePathTraceSubmit` below, but a disambiguation-candidate click
   * needs the identical staleness-guarded round trip with a different query
   * source: the picked candidate's exact `id`, not the input field's typed
   * text). Boundaries & Constraints: transitions to `searching` before
   * `tracePath` resolves — which also clears any previous
   * highlight/step-list/notice, since those are all derived from
   * `pathTrace`, and setting it to `searching` moves it away from whatever
   * `'found'`/`'ambiguous'`/`'no-path-found'`/`'error'` it last held the
   * instant this fires — and no-ops entirely while already `searching`
   * (also belt-and-suspenders disabled on the input/button/candidate
   * buttons themselves below).
   *
   * Review fix (Phase 2, still applies): `pathTraceRequestIdRef` is bumped
   * and captured before the async call, then checked again once it
   * resolves/rejects — a Retry/reload in the meantime (`loadCodeMap`, which
   * bumps this same ref) must not let a since-superseded response apply a
   * highlight/step-list for a Node id that no longer belongs to the current
   * map.
   */
  // P4-2 phase 3b: the Nodes `resolvePathTraceQuery` checks a query against.
  const mapNodesForTrace = fetchState.status === 'ready' ? fetchState.nodes : NO_MAP_NODES;
  // W-109: the open Node's file, when its name is not unique on the map.
  const nodeDetailSharedNameFile = useMemo(
    () => (nodeDetail.status === 'open' ? sharedNameFile(nodeDetail.node, mapNodesForTrace) : null),
    [nodeDetail, mapNodesForTrace],
  );
  // W-147: how to name a Node in the search field — its name when that is
  // unique on the map, else its id.
  const traceTermFor = useCallback(
    (node: PathTraceCandidate): string => {
      const name = node.name.toLowerCase();
      return mapNodesForTrace.filter((mapNode) => mapNode.name.toLowerCase() === name).length === 1 ? node.name : node.id;
    },
    [mapNodesForTrace],
  );
  const runPathTrace = useCallback(
    (rawQuery: string) => {
      if (pathTrace.status === 'searching') {
        return;
      }
      // W-147: `from -> to` traces only the call routes between two Nodes.
      const { query, target } = parseTraceQuery(rawQuery);
      if (query.length === 0) {
        setPathTrace({ status: 'error', message: TRACE_FROM_MISSING });
        return;
      }
      const requestId = ++pathTraceRequestIdRef.current;
      // Review fix (Phase 4): captured here, not from `pathQuery` state — see
      // `lastTracedQueryRef`'s own doc comment for why the two can diverge.
      lastTracedQueryRef.current = rawQuery.trim();
      setTypeGone(false);
      // P4-2 phase 3b: a query naming a folded type (and no map Node) has no
      // call path — say it is a type, with a way to its detail, instead of
      // tracing to "No path found". The decision is `resolvePathTraceQuery`'s.
      const preCheck = resolvePathTraceQuery(query, mapNodesForTrace, foldedTypesRef.current);
      if (preCheck.skipTrace) {
        setPathTrace(preCheck.state);
        return;
      }
      setPathTrace({ status: 'searching' });
      setRouteShownAnnouncement(null);
      // P4-4 phase 2a: the trace stays inside the section on screen.
      const requestedSection = sectionRef.current;
      // W-147: the target only when there is one, so a plain trace is the call it always was.
      (target === undefined
        ? window.driller.tracePath(query, requestedSection ?? undefined)
        : window.driller.tracePath(query, requestedSection ?? undefined, target)
      )
        .then((reply) => {
          if (pathTraceRequestIdRef.current !== requestId) {
            // Superseded by a Retry/reload (or another search) — discard
            // rather than let it clobber the map the user is now looking at.
            return;
          }
          settleSectionScopedReply(reply, requestedSection, sectionRef.current, {
            apply: (result) => {
              // P4-2 phase 3b: a "no-path-found" whose query a folded type's
              // name contains becomes the "is a type" notice (current map's types).
              // W-147: a target that matched nothing is checked against the types by its own text.
              const targetMissed = result.status === 'no-path-found' && result.role === 'to' && target !== undefined;
              const state = resolvePathTraceQuery(targetMissed ? target : query, mapNodesForTrace, foldedTypesRef.current, result);
              setPathTrace(
                state.status === 'no-path-found' && targetMissed
                  ? { ...state, query: target }
                  : state.status === 'ambiguous'
                    ? { ...state, query: state.role === 'to' ? (target ?? query) : query }
                    : state,
              );
              // W-016: a route found from Health Audit goes to the map, which
              // fits it once its canvas has mounted (the deferred reveal);
              // anything else stays where the user searched.
              const showOnMap = showFoundRouteOnMapRef.current && modeRef.current === 'healthAudit';
              showFoundRouteOnMapRef.current = false;
              if (result.status === 'found') {
                if (showOnMap) {
                  pendingRouteRevealRef.current = result.path;
                  onRequestCodeMapModeRef.current();
                } else {
                  fitViewToPath(result.path);
                }
              }
            },
            unknownSection: (gone) => {
              // The section left the allowlist: no trace; the shell falls
              // back to `all`.
              setPathTrace({ status: 'idle' });
              onUnknownSectionRef.current?.(gone);
            },
          });
        })
        .catch((error: unknown) => {
          if (pathTraceRequestIdRef.current !== requestId || requestedSection !== sectionRef.current) {
            return;
          }
          setPathTrace({
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        });
    },
    [pathTrace.status, fitViewToPath, mapNodesForTrace],
  );

  /**
   * The search toolbar's submit handler (Story 1.9, Phase 2) — now a thin
   * wrapper around `runPathTrace` (Phase 3 extraction, see its doc comment
   * above).
   *
   * Review fix: a trimmed-empty query is rejected client-side before ever
   * calling `tracePath` — `traceCallPath`'s own substring-match tier
   * (`name.includes(normalizedQuery)`) is vacuously true for `''`, so an
   * empty/whitespace-only query would otherwise silently match every Node
   * and trace from whichever sorts first by id, rather than reaching
   * `'no-path-found'`. Mirrors the same trim+reject-empty guard Phase 1's
   * own `apps/desktop/main/index.ts` IPC handler already applies for this
   * exact reason. A disambiguation candidate's `id` (`runPathTrace`'s other
   * call site, in the JSX below) needs no such guard — it's always a real,
   * non-empty Node id, never user-typed free text.
   *
   * P0-2b: what to do — including whether to leave Health Audit Mode first,
   * and in which order — is `resolvePathTraceSubmit`'s, not this handler's.
   * This is only the interpreter that performs the effects it returns, so the
   * decision is pure, exported and directly testable rather than something a
   * test can only re-transcribe. Both the trimmed-empty rejection and the
   * "switch before you trace" ordering live there; see its doc comment.
   *
   * Only the submit path resolves effects, never `runPathTrace` itself: its
   * other caller is a disambiguation-candidate click, which now renders only
   * while the canvas does (`CodeMapSurfaces.pathTraceResult`).
   */
  const handlePathTraceSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // P0-3: belt-and-suspenders on top of the disabled submit button.
      if (!graphServiceAvailable) {
        return;
      }
      for (const effect of resolvePathTraceSubmit(mode, pathQuery)) {
        showFoundRouteOnMapRef.current = effect.onFound === 'showOnMap';
        runPathTrace(effect.query);
      }
    },
    [pathQuery, runPathTrace, mode, graphServiceAvailable],
  );

  /**
   * Story 1.9 (Phase 4): "Dismiss" — shown only on `found`/`no-path-found`/
   * `ambiguous` results (the AC's explicit list; never `searching`/`idle`/
   * `error`). Fires a fire-and-forget diagnostic-log write for driller's
   * first local-only signal-accuracy sink (AD-21) and unconditionally resets
   * the panel to `idle` — the reset never waits on the log write settling,
   * and a write failure (swallowed/console-logged in main only) never blocks
   * or surfaces here (Boundaries & Constraints). Also resolves Phase 2's
   * deferred "no clear-search affordance" gap as a side effect (Always).
   */
  const handleDismissPathTrace = useCallback(
    (resultStatus: 'found' | 'no-path-found' | 'ambiguous' | 'no-route') => {
      window.driller
        .logDiagnosticEvent({
          eventType: 'path-trace-dismissed',
          timestamp: new Date().toISOString(),
          // Review fix: the query that actually produced the currently-
          // displayed result, not live `pathQuery` input-field state — see
          // `lastTracedQueryRef`'s own doc comment.
          query: lastTracedQueryRef.current,
          resultStatus,
        })
        .catch(() => {
          // Fire-and-forget (Boundaries & Constraints): a log-write failure
          // is already swallowed/console-logged in main; nothing further to
          // do here, and this must never block the reset below.
        });
      setPathTrace({ status: 'idle' });
    },
    [],
  );

  // P2-4: the neighbour trace's own Dismiss. Not a Path Trace search result,
  // so there is no traced query to log (Story 1.9 Phase 4's sink records
  // search dismissals only) — it just clears.
  const handleDismissNeighborTrace = useCallback(() => {
    setPathTrace({ status: 'idle' });
  }, []);

  const closeSourceView = useCallback(() => {
    // Invalidate any in-flight `openInEditor` request the same way a fresh
    // `openSourceForNode` call does — a late reply must never resurrect
    // `openInEditorState` after the overlay it belonged to is gone.
    openInEditorRequestIdRef.current += 1;
    setOpenInEditorState({ status: 'idle' });
    setSourceView({ status: 'closed' });
  }, []);

  /**
   * Wires the source overlay's "Open in external editor" button to
   * `window.driller.openInEditor` (Story 1.10, Phase 2) — main resolves
   * `node.file` to an absolute path and launches the Phase 1-configured
   * editor at `node.startLine`. Every failure surfaces as an explicit
   * Actionable Notice via `openInEditorState`, rendered next to the source
   * panel's own error convention — never a silent no-op.
   *
   * Review fix: the "Editor not found / handler unavailable... check
   * install or Settings" framing is only accurate for a `result.stage ===
   * 'launch'` failure (an `openExternal` rejection, or a non-empty
   * `openPath` result) — a `'validate'`/`'resolve'` failure (a malformed
   * request, no project open, or a containment violation) never even
   * reached the launch attempt, so those are shown plainly instead (same
   * convention as the source panel's own `Couldn't open source:` message
   * just above), rather than misattributing the cause and suggesting an
   * install/Settings fix that wouldn't address it.
   */
  const handleOpenInEditor = useCallback((node: SourceTarget) => {
    const requestId = ++openInEditorRequestIdRef.current;
    setOpenInEditorState({ status: 'opening' });
    window.driller
      .openInEditor(node.file, node.startLine)
      .then((result) => {
        if (openInEditorRequestIdRef.current !== requestId) {
          // Superseded by closing the overlay or opening a different Node —
          // discard rather than let a stale reply clobber the current view.
          return;
        }
        if (result.status === 'ok') {
          setOpenInEditorState({ status: 'opened', editor: result.editor, startLine: node.startLine });
        } else if (result.stage === 'launch') {
          setOpenInEditorState({
            status: 'error',
            message: `Editor not found / handler unavailable: ${result.message}. Check that it's installed, or change the editor in Settings.`,
          });
        } else {
          setOpenInEditorState({ status: 'error', message: result.message });
        }
      })
      .catch((error: unknown) => {
        if (openInEditorRequestIdRef.current !== requestId) {
          return;
        }
        // The IPC call itself rejected, rather than resolving with an
        // explicit `OpenInEditorResult` — an unexpected lower-level
        // failure with no `stage` to check, so this also uses the plain
        // framing rather than assuming the cause was a launch failure.
        setOpenInEditorState({
          status: 'error',
          message: `Couldn't open in editor: ${error instanceof Error ? error.message : String(error)}`,
        });
      });
  }, []);

  // P2-7 + P2-8: the source overlay and Node Detail are layers on the
  // shared modal stack (`useModalLayer`) — one Escape closes only the top
  // layer, Tab stays inside it, focus returns to whatever opened it, and a
  // press on a layer's own dimmed backdrop closes that layer only.
  const sourceOverlayRef = useRef<HTMLDivElement | null>(null);
  const sourceScrimProps = useModalLayer({
    open: sourceOverlayOpen(sourceView),
    onClose: closeSourceView,
    containerRef: sourceOverlayRef,
  });
  const nodeDetailOverlayRef = useRef<HTMLDivElement | null>(null);
  const nodeDetailScrimProps = useModalLayer({
    open: nodeDetailOverlayOpen(nodeDetail),
    onClose: closeNodeDetail,
    containerRef: nodeDetailOverlayRef,
  });
  // P4-2 phase 3b: the type detail is a layer of its own on the same stack.
  const typeDetailOverlayRef = useRef<HTMLDivElement | null>(null);
  const typeDetailScrimProps = useModalLayer({
    open: typeDetail.status === 'open',
    onClose: closeTypeDetail,
    containerRef: typeDetailOverlayRef,
  });
  // Following a link to another type replaces the open layer, so the hook's
  // open-time focus move doesn't run again: move focus into the dialog here,
  // so it never stays on the link that just unmounted. (Closing still
  // returns focus to whatever opened the layer first.)
  const shownTypeIdRef = useRef<string | null>(null);
  useEffect(() => {
    const id = typeDetail.status === 'open' ? typeDetail.type.id : null;
    const previous = shownTypeIdRef.current;
    shownTypeIdRef.current = id;
    if (id !== null && previous !== null && previous !== id) {
      typeDetailOverlayRef.current?.focus();
    }
  }, [typeDetail]);

  // Review fix: a plain boolean, computed once here rather than re-reading
  // `pathTrace.status === 'searching'` inline inside the `ambiguous` JSX
  // branch below — TS narrows `pathTrace` to its `'ambiguous'` member for
  // the whole of that branch (it's how `pathTrace.candidates` is accessible
  // there at all), so a literal `pathTrace.status === 'searching'` comparison
  // written inside it doesn't type-check (the two members never overlap).
  // Hoisting the read to here, before any narrowing, keeps the candidate
  // buttons' `disabled` belt-and-suspenders guard consistent with the
  // search input/submit button just below without fighting the type
  // checker — always `false` while the `ambiguous` panel is actually
  // rendered (searching moves `pathTrace` away from `'ambiguous'` and
  // unmounts it), same defense-in-depth reasoning as those two.
  const pathTraceIsSearching = pathTrace.status === 'searching';

  // The PR Review notice (if any) and which surfaces are on, from one pure
  // derivation (`resolvePrReviewView`) that a test pins. The canvas, the
  // history toolbar and Path Trace each read a named property of `surfaces`
  // rather than restating the condition, so no copy can drift. The notice
  // annotates the map; it never gates a surface. A diff-scope `'error'` is
  // not a notice status: it renders inline in the PR Review toolbar, same
  // convention as `pathTrace.status === 'error'`.
  // P4-3a: memoised — the metrics rows are an O(Nodes) pass over the map.
  // P4-3c: the blast radius and the stepper's depth give the affected rows,
  // so a step re-derives them locally — no IPC call.
  const prReviewView = useMemo(
    () => resolvePrReviewView(mode, fetchState, diffScopeState, blastRadiusState, blastRadiusDepth),
    [mode, fetchState, diffScopeState, blastRadiusState, blastRadiusDepth],
  );
  const {
    noticeStatus: prReviewNoticeStatus,
    topLevelFiles: prReviewTopLevelFiles,
    changedContracts: prReviewChangedContracts,
    changedContractsApproximate: prReviewChangedContractsApproximate,
    changedInOtherSections: prReviewChangedInOtherSections,
    surfaces,
  } = prReviewView;
  const prReviewMetricsTableProps = prReviewMetricsTableFor(prReviewView);
  // W-149: the diff's size for one review — its changed Nodes, and the files
  // they and any top-level-only change are in (a changed Node off this map
  // counts as a Node; its file is not known here).
  const prSize = useMemo(() => {
    if (diffScopeState.status !== 'resolved') {
      return null;
    }
    const files = new Set(diffScopeState.topLevelFiles.map((changed) => changed.file));
    if (fetchState.status === 'ready') {
      for (const node of fetchState.nodes) {
        if (diffScopeState.nodeIds.has(node.id)) files.add(node.file);
      }
    }
    return prSizeAdvice(diffScopeState.nodeIds.size, files.size);
  }, [diffScopeState, fetchState]);
  const metricsTableHeight = metricsTableHeightFor(requestedMetricsTableHeight, mapHeight);

  // P0-2b: `reactFlowInstanceRef` is written once, in `handleInit`, and was
  // never cleared because before this spec the canvas only ever unmounted with
  // the whole component. It now unmounts on every switch into Health Audit
  // Mode, so without this the ref would keep a dead instance and the
  // `if (!instance)` guards in `fitViewToPath`/`centerOnNode` could never fire
  // again — they would call `fitBounds`/`setCenter` on an unmounted instance,
  // silently, with not even the warning those guards exist to print.
  useEffect(() => {
    if (!surfaces.canvas) {
      // W-024: a canvas that was showing a map is parked with its view, so
      // coming back to it (from Health Audit) restores that view.
      if (reactFlowInstanceRef.current !== null && initialFitRef.current.fittedProjectPath !== null) {
        const context = viewContextRef.current;
        parkedViewportRef.current = { viewport: context.viewport, projectPath: context.projectPath, section: context.section };
      }
      reactFlowInstanceRef.current = null;
      // W-079: the next mount waits for its own `onInit`.
      setCanvasInitialized(false);
    }
  }, [surfaces.canvas]);

  // P4-4 phase 3b: Node detail's cross-section switch — App switched the
  // section and hands the callee back as `pendingFocusNodeId`. It is applied
  // only once the map of THAT section is ready (and its canvas has had its
  // first fit, so the fit can't move the view off it): `decidePendingFocus`.
  // Then App is told, once, so it never re-applies.
  const onPendingFocusConsumedRef = useRef(onPendingFocusConsumed);
  useEffect(() => {
    onPendingFocusConsumedRef.current = onPendingFocusConsumed;
  }, [onPendingFocusConsumed]);
  const focusCardFrameRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (focusCardFrameRef.current !== null) {
        cancelAnimationFrame(focusCardFrameRef.current);
      }
    },
    [],
  );
  /**
   * Keyboard users land on the Node the map was just centred on: focuses its
   * card once React Flow has rendered it (it can be culled, or still an LOD
   * cluster, until the centring brings it into view), for at most
   * `CARD_FOCUS_MAX_FRAMES` frames; then `onMissing` (review round 1: never
   * left on <body> — the canvas wrapper by default). A newer call supersedes
   * a wait still running. FIX-7: shared by the cross-section switch, Node
   * detail's "Go to …" links and a Back/Forward that disables its button.
   */
  const focusCardWhenRendered = useCallback(
    (id: string, onMissing?: () => void) => {
      if (focusCardFrameRef.current !== null) {
        cancelAnimationFrame(focusCardFrameRef.current);
      }
      let frames = 0;
      const selector = `.react-flow__node[data-id="${CSS.escape(id)}"] .code-map__node-open`;
      const tryFocus = () => {
        focusCardFrameRef.current = null;
        const card = canvasElement?.querySelector<HTMLElement>(selector) ?? null;
        // FIX-7: a drawn card React Flow hasn't measured yet is still hidden,
        // and `focus()` on it is a silent no-op — so a card that didn't take
        // focus counts as not there yet, and the wait goes on.
        card?.focus({ preventScroll: true });
        const focused = card !== null && document.activeElement === card;
        switch (cardFocusStep(focused, frames)) {
          case 'focus-card':
            return;
          case 'focus-canvas':
            if (onMissing !== undefined) {
              onMissing();
            } else {
              canvasElement?.focus({ preventScroll: true });
            }
            return;
          case 'retry':
            frames += 1;
            focusCardFrameRef.current = requestAnimationFrame(tryFocus);
            return;
        }
      };
      focusCardFrameRef.current = requestAnimationFrame(tryFocus);
    },
    [canvasElement],
  );
  // W-016: a route found from Health Audit, fitted once the Code Map canvas
  // it was sent to has mounted and had its first view (a restored one, W-024,
  // or a fit) — after which the route's fit takes over.
  // W-017: the grid giving way to the canvas is a whole-surface change, so it
  // is said (a polite status naming the route) and focus lands on the route's
  // first card, never left where the search was.
  useEffect(() => {
    const path = pendingRouteRevealRef.current;
    if (path === null || !surfaces.canvas || awaitingFirstFit || reactFlowInstanceRef.current === null) {
      return;
    }
    pendingRouteRevealRef.current = null;
    fitViewToPath(path);
    setRouteShownAnnouncement(routeShownAnnouncementText(path, (id) => mapNodeOf(flowNodesById.get(id))?.name ?? id));
    if (path[0] !== undefined) {
      focusCardWhenRendered(path[0]);
    }
  }, [surfaces.canvas, awaitingFirstFit, canvasInitCount, fitViewToPath, focusCardWhenRendered, flowNodesById]);
  // Carry review: on unmount, a carry check or diff run still in flight must
  // never apply (nor re-run a diff) — their request ids move on.
  useEffect(() => {
    const carryIds = diffCarryRequestIdRef;
    const diffIds = diffScopeRequestIdRef;
    return () => {
      carryIds.current += 1;
      diffIds.current += 1;
    };
  }, []);
  // FIX-7 (live pass 2026-10-11, FIX-5 follow-up): a Back/Forward press that
  // disables its own (focused) button — the end of history that way — moves
  // focus to the step's Node card, else the other history button, else the
  // canvas (`historyButtonFocusTarget`), so it never falls to <body>. Runs on
  // the history update the press caused (the request is at most
  // `HISTORY_FOCUS_REQUEST_MS` old); the laid-out Nodes are read through a
  // ref so a re-layout alone never consumes the request early.
  const flowNodesByIdRef = useRef(flowNodesById);
  flowNodesByIdRef.current = flowNodesById;
  useEffect(() => {
    const request = historyFocusRequestRef.current;
    if (request === null) {
      return;
    }
    historyFocusRequestRef.current = null;
    if (Date.now() - request.at > HISTORY_FOCUS_REQUEST_MS) {
      return;
    }
    const options = { skipReveals: mode !== 'codeMap' };
    const backEnabled = canGoBack(history, options);
    const forwardEnabled = canGoForward(history, options);
    const pressed = request.button === 'back' ? historyBackButtonRef.current : historyForwardButtonRef.current;
    const other = request.button === 'back' ? historyForwardButtonRef.current : historyBackButtonRef.current;
    const otherEnabled = request.button === 'back' ? forwardEnabled : backEnabled;
    const active = document.activeElement;
    const stepId = request.stepIds.find((id) => flowNodesByIdRef.current.has(id));
    const fallback = () => {
      const current = document.activeElement;
      if (current !== null && current !== document.body && current !== pressed) {
        return;
      }
      if (historyFocusFallback(otherEnabled && other !== null) === 'other-button') {
        other?.focus();
      } else {
        canvasElement?.focus({ preventScroll: true });
      }
    };
    switch (
      historyButtonFocusTarget({
        pressedButtonDisabled: request.button === 'back' ? !backEnabled : !forwardEnabled,
        focusStillOnPressedButtonOrBody: active === null || active === document.body || active === pressed,
        stepNodeOnMap: stepId !== undefined,
      })
    ) {
      case 'stay':
        return;
      case 'step-card':
        if (stepId !== undefined) {
          focusCardWhenRendered(stepId, fallback);
        }
        return;
      case 'fallback':
        fallback();
        return;
    }
  }, [history, mode, canvasElement, focusCardWhenRendered]);

  // FIX-7 (live pass 2026-10-11, P4-2f): a "Go to …" link in Node detail or
  // type detail closes its panel, which takes the focused link with it — so
  // focus lands on the card the map is centred on, never <body>.
  const navigateAndFocusCard = useCallback(
    (id: string) => {
      navigateToNode(id);
      focusCardWhenRendered(id);
    },
    [navigateToNode, focusCardWhenRendered],
  );
  // P4-7d: a map Node the Revealed view doesn't draw (`undefined` in Full,
  // where every map Node is drawn).
  const revealHiddenMapNode = (id: string): CodeMapNode | undefined =>
    revealDrawn && fetchState.status === 'ready' ? fetchState.nodes.find((node) => node.id === id) : undefined;
  useEffect(() => {
    const decision = decidePendingFocus({
      pendingFocusNodeId,
      section,
      fetchState,
      canvas: surfaces.canvas,
      canvasReady: reactFlowInstanceRef.current !== null && !awaitingFirstFit,
      // P4-7d: in Revealed, a Node it doesn't draw is still on the map —
      // `navigateToNode` switches to Full to reach it.
      resolveMapNode: (id) => mapNodeOf(flowNodesById.get(id)) ?? revealHiddenMapNode(id),
    });
    if (decision.kind === 'none' || decision.kind === 'wait') {
      return;
    }
    onPendingFocusConsumedRef.current?.();
    switch (decision.kind) {
      case 'focus': {
        navigateToNode(decision.id);
        // Keyboard users land on the selected card (`focusCardWhenRendered`).
        focusCardWhenRendered(decision.id);
        return;
      }
      case 'open-detail': {
        // Review round 1: the panel returns focus to whatever held it when it
        // opened — the selected Section bar tab, never <body>.
        const tabId =
          fetchState.status === 'ready' ? selectedSectionTabId(fetchState.sections ?? [], section) : undefined;
        if (tabId !== undefined) {
          document.getElementById(tabId)?.focus();
        }
        focusedNodeIdRef.current = decision.node.id;
        setEdgeAnchorId(decision.node.id);
        openNodeDetail(decision.node);
        return;
      }
      case 'missing': {
        const target = crossSectionTargetRef.current;
        setCrossSectionMiss({
          name: target !== null && target.id === decision.id ? target.name : decision.id,
          section: section ?? '',
        });
        return;
      }
    }
  }, [
    pendingFocusNodeId,
    section,
    fetchState,
    revealDrawn,
    surfaces.canvas,
    awaitingFirstFit,
    canvasInitCount,
    flowNodesById,
    navigateToNode,
    openNodeDetail,
    focusCardWhenRendered,
  ]);
  // Review round 1: the missed-callee notice takes focus (its Dismiss button,
  // described by the notice's text) when it appears.
  useEffect(() => {
    if (crossSectionMiss !== null) {
      document.getElementById(CROSS_SECTION_MISS_DISMISS_ID)?.focus();
    }
  }, [crossSectionMiss]);
  // Review round 1: PR Review's "Switch to …" — once that section's map is
  // ready, focus lands on the base-ref input (or the selected Section bar
  // tab), never <body> (`prReviewSwitchFocusTarget`).
  useEffect(() => {
    const targetSection = prReviewSwitchFocusRef.current;
    if (targetSection === null) {
      return;
    }
    const input = baseRefInputRef.current;
    const target = prReviewSwitchFocusTarget({
      targetSection,
      section,
      fetchState,
      baseRefFocusable: mode === 'prReview' && input !== null && !input.disabled,
    });
    if (target === 'wait') {
      return;
    }
    prReviewSwitchFocusRef.current = null;
    if (target === 'base-ref') {
      input?.focus();
    } else if (target === 'section-tab' && fetchState.status === 'ready') {
      const tabId = selectedSectionTabId(fetchState.sections ?? [], section);
      if (tabId !== undefined) {
        document.getElementById(tabId)?.focus();
      }
    }
  }, [section, fetchState, mode, diffScopeState.status]);
  // Review round 1: dismissing the missed-callee notice hands focus to the
  // selected Section bar tab (the notice, and its button, unmount).
  const dismissCrossSectionMiss = useCallback(() => {
    setCrossSectionMiss(null);
    const tabId = fetchState.status === 'ready' ? selectedSectionTabId(fetchState.sections ?? [], section) : undefined;
    if (tabId !== undefined) {
      document.getElementById(tabId)?.focus();
    }
  }, [fetchState, section]);
  const handleSwitchSectionFromPrReview = useCallback(
    (targetSection: string) => {
      prReviewSwitchFocusRef.current = targetSection;
      onSwitchSection(targetSection);
    },
    [onSwitchSection],
  );
  // P4-4 phase 3b: a "Calls into other sections" row's switch. Remembers the
  // callee's name for a "not on the current map" notice.
  const handleSwitchSectionFromDetail = useCallback(
    (targetSection: string, focusNodeId: string) => {
      const call = nodeDetailRef.current.status === 'open'
        ? nodeDetailRef.current.node.crossSectionCalls?.find((entry) => entry.id === focusNodeId)
        : undefined;
      crossSectionTargetRef.current = { id: focusNodeId, name: call?.name ?? focusNodeId };
      switchSectionFromDetail(targetSection, focusNodeId, { closeNodeDetail, onSwitchSection });
    },
    [closeNodeDetail, onSwitchSection],
  );

  // Story 3.2 (Phase 2): the stepper's own upper bound — "its own 'further'"
  // (Always: "the stepper's upper bound is the maximum hop distance actually
  // present in the result"), `0` whenever there's no resolved blast radius to
  // bound at all. Hoisted here (mirrors `surfaces`' own
  // hoist-before-return reasoning) as a plain number so the "+" button's
  // `disabled` check and its `onClick` handler below can both close over it
  // without re-narrowing `blastRadiusState.status` inside a nested callback.
  const blastRadiusMaxDepth = blastRadiusState.status === 'resolved' ? blastRadiusState.maxDepth : 0;

  // P1-2: the Node Detail panel's summary action (Regenerate / Generate
  // summary / none) — hoisted here, like `blastRadiusMaxDepth`, rather than
  // computed in an IIFE inside the JSX below.
  const nodeDetailAction =
    nodeDetail.status === 'open' ? nodeDetailSummaryAction(nodeDetail.node.summaryStatus) : null;

  return (
    // P2-7 + P2-8: the id (and `tabIndex={-1}`) make this the modal layers'
    // focus fallback when a closed layer's opener has left the document.
    // P4-3b: the inline `--code-map-table-height` is the divider's height;
    // the canvas frame, bottom clearance and refresh error all follow it.
    <div
      className="code-map"
      id={MODAL_FOCUS_FALLBACK_ID}
      tabIndex={-1}
      ref={setMapElement}
      style={codeMapTableHeightStyle(prReviewMetricsTableProps !== null, metricsTableHeight, mapHeight)}
    >
      {/* Story 3.1 (Phase 2): the base-ref input + trigger — rendered
          whenever `mode === 'prReview'`, independent of `fetchState`
          entirely (Boundaries & Constraints: "the base-ref input/trigger
          stays visible alongside the notice"), so it survives every
          notice/map state below it. The three diff-scope Actionable Notices
          render inside this block, under the input, so they sit above the
          map rather than in its place. Positioned top-center (its own
          `.code-map__pr-review`, absolute + `z-index: 5`, styles.css) —
          every other corner is already claimed (`.code-map__history-
          toolbar` top-right, `.code-map__path-trace` top-left,
          `.code-map__signal-toggle-panel` bottom-right via `@xyflow/react`'s
          own `Panel`, `<Controls>`'s default bottom-left). FIX-4: on a map
          narrower than 1040px it moves top-right and the history toolbar
          drops below the search row (styles.css container queries) — and rendered as
          a plain absolutely-positioned sibling here, not inside `<ReactFlow>`
          via its own `Panel` the way the signal toggles are: a `Panel` only
          exists while `<ReactFlow>` itself is mounted, which the fetch-error
          and empty-map notices below replace. */}
      {mode === 'prReview' && (
        <div className="code-map__pr-review">
          <form
            className="code-map__pr-review-toolbar"
            role="group"
            aria-label="PR Review base ref"
            onSubmit={handleDiffScopeSubmit}
          >
            <input
              type="text"
              className="code-map__pr-review-input"
              ref={baseRefInputRef}
              placeholder="Base ref (leave blank to auto-resolve)…"
              aria-label="Base ref"
              value={baseRefInput}
              onChange={(event) => {
                // Carry review: typing cancels a carry check in flight — its
                // late reply must never wipe or override what was typed.
                diffCarryRequestIdRef.current += 1;
                setDiffCarryPending(null);
                setBaseRefInput(event.target.value);
              }}
              disabled={projectPath === null || diffScopeState.status === 'loading'}
              aria-describedby={prReviewNoticeStatus !== null ? PR_REVIEW_NOTICE_ID : undefined}
            />
            {/* W-110: unavailable, not disabled, while the service is down;
                \`handleDiffScopeSubmit\` ignores it then. */}
            <button
              ref={computeDiffScopeButtonRef}
              type="submit"
              disabled={projectPath === null || diffScopeState.status === 'loading'}
              {...serviceActionProps(graphServiceAvailable)}
            >
              {diffScopeState.status === 'loading' ? 'Computing…' : 'Compute diff scope'}
            </button>
            {/* W-029 / W-030: only while a computation is in flight. Its
                accessible name says what it cancels — "Cancel" alone, beside
                a base-ref field, would not. `type="button"` so it can never
                submit the form it sits in. */}
            {diffScopeState.status === 'loading' && (
              <button
                type="button"
                className="code-map__pr-review-cancel"
                aria-label="Cancel the diff-scope computation"
                onClick={handleCancelDiffScope}
              >
                Cancel
              </button>
            )}
          </form>

          {/* Story 3.1 (Phase 2): the three non-happy-path diff-scope
              Actionable Notices — each its own distinct sentence
              (`formatDiffScopeNotice`), shown ABOVE the map, directly under
              the base-ref input that resolves it (which names it in
              `aria-describedby`), never in the map's place. The canvas,
              Back/Forward history and Path Trace all stay: a benign "no
              changes" must not look like the project was lost, and search is
              always reachable. "Never an empty map with no explanation"
              (UX-DR15) holds because the map is not empty; with no resolved
              scope it carries no changed-Node or blast-radius treatment.
              `prReviewNoticeStatus` is `null` without a showable map — a
              fetch failure/empty map has its own notice below. The live
              region is always mounted; only its content changes. The line
              uses the toolbar's status-line styling, not the full-canvas
              `.code-map__notice`, which would cover the canvas and swallow
              its clicks. */}
          <PrReviewDiffScopeNoticeRegion
            status={prReviewNoticeStatus}
            topLevelFiles={prReviewTopLevelFiles}
            onOpenFile={openSourceForNode}
            changedContracts={prReviewChangedContracts}
            changedContractsApproximate={prReviewChangedContractsApproximate}
            onOpenType={openType}
          />

          {/* Review finding (Blind Hunter): the `'idle'` state (before the
              user's first trigger click) previously rendered nothing at
              all — the ordinary map, no hint that a diff hasn't been
              computed yet. One concrete next action, matching this file's
              own Actionable Notice convention. */}
          {diffScopeState.status === 'idle' && (
            <p className="code-map__pr-review-resolved" role="status">
              {/* Carry review: a section switch's base-ref check says so. */}
              {diffCarryPending !== null
                ? diffScopeCarryCheckingText(diffCarryPending)
                : 'Enter a base ref (or leave it blank to auto-resolve) and compute the diff scope to see changed Nodes.'}
            </p>
          )}
          {/* Review finding (Blind Hunter): the button's own text changing
              to "Computing…" isn't reliably announced by assistive tech on
              its own — a dedicated `role="status"` (implicit `aria-live`)
              announcement, same convention as the resolved/idle messages
              here. */}
          {diffScopeState.status === 'loading' && (
            <p className="code-map__pr-review-resolved" role="status">
              {/* P4-4 phase 3b: a section switch's automatic re-run says so. */}
              {diffCarryNote ?? 'Computing diff scope…'}
            </p>
          )}

          {diffScopeState.status === 'resolved' && (
            <p className="code-map__pr-review-resolved" role="status">
              Diffed against <code>{diffScopeState.resolvedBaseRef}</code> —{' '}
              {formatDiffScopeChangeCount(
                diffScopeState.nodeIds.size,
                diffScopeState.topLevelFiles.length,
                diffScopeState.changedContracts.length,
              )}
              .
              {/* P4-4 phase 3b: the "changed elsewhere" line below sits
                  outside this live region (its buttons aren't read out); its
                  text is announced here. */}
              <span className="visually-hidden">{changedElsewhereAnnouncement(prReviewChangedInOtherSections)}</span>
            </p>
          )}
          {/* P4-4 phase 3b: what the diff changed in other sections of the
              same repository, beneath the change count — "3 changed Nodes in
              `api/` — Switch to `api`". Only on a section map; absent for
              none. The switch keeps PR Review. */}
          <ChangedElsewhereLine
            changedInOtherSections={prReviewChangedInOtherSections}
            onSwitchSection={handleSwitchSectionFromPrReview}
            graphServiceAvailable={graphServiceAvailable}
          />
          {/* W-149: whether this is still a size one review can cover — after
              the "changed elsewhere" line, which stays right under the count. */}
          {diffScopeState.status === 'resolved' && prSize !== null && (
            <p className={`code-map__pr-size${prSize.large ? ' code-map__pr-size--large' : ''}`}>{prSize.text}</p>
          )}

          {/* Story 3.2 (Phase 2): the combined blast radius's own status
              line + stepper — only ever relevant once a diff scope is
              actually `'resolved'` (nothing to expand otherwise), so every
              branch here is additionally gated on that. Mirrors the
              diff-scope status line's own idle/loading/resolved/error
              rendering convention immediately above rather than introducing
              a new pattern. */}
          {diffScopeState.status === 'resolved' && blastRadiusState.status === 'loading' && (
            <p className="code-map__pr-review-resolved" role="status">
              Computing blast radius…
            </p>
          )}
          {/* Review fix (Blind Hunter + Edge Case Hunter, Medium): a
              `'resolved'` result with an empty `hopDistances` (nothing
              reachable from any changed Node) previously still rendered the
              full stepper block — "Blast radius: 0 Nodes within 1-hop."
              with both `+`/`−` permanently disabled — indistinguishable in
              shape from a working, steppable result. `blastRadiusMaxDepth`
              is `0` exactly in this case (hoisted above), so it doubles as
              the "nothing reachable" check here — a distinct short message
              instead, mirroring this toolbar's own diff-scope notice tone,
              rather than a stepper with nothing to step through. */}
          {diffScopeState.status === 'resolved' &&
            blastRadiusState.status === 'resolved' &&
            blastRadiusMaxDepth === 0 && (
              <p className="code-map__pr-review-resolved" role="status">
                No Nodes found in the blast radius.
              </p>
            )}
          {diffScopeState.status === 'resolved' &&
            blastRadiusState.status === 'resolved' &&
            blastRadiusMaxDepth > 0 && (
              <div className="code-map__blast-radius-stepper">
                <p className="code-map__pr-review-resolved" role="status">
                  {blastRadiusSummary(blastRadiusNodeIds.size, blastRadiusDepth)}
                </p>
                {/* Always: "one shared depth stepper for the whole combined
                    result — never per-Node" — a single control pair, not
                    repeated per Node. Slices the already-fetched
                    `hopDistances` locally via `blastRadiusNodeIds` above —
                    never a new IPC call per click (Never: "No per-hop-depth
                    IPC re-request"). */}
                <div
                  className="code-map__blast-radius-stepper-controls"
                  role="group"
                  aria-label="Blast radius depth"
                >
                  {/* W-108: a press that reaches the limit hands focus to the
                      other button before this one disables, so a keyboard
                      user is never dropped onto the page. */}
                  <button
                    type="button"
                    ref={shallowerButtonRef}
                    onClick={() => {
                      const next = Math.max(1, blastRadiusDepth - 1);
                      if (next <= 1) deeperButtonRef.current?.focus();
                      setBlastRadiusDepth(next);
                    }}
                    disabled={blastRadiusDepth <= 1}
                    aria-label="Show a shallower blast radius"
                  >
                    −
                  </button>
                  <span className="code-map__blast-radius-stepper-depth">
                    {blastRadiusDepth}-hop{blastRadiusDepth === 1 ? '' : 's'}
                  </span>
                  {/* I/O Matrix: "Stepper '+' at the result's max hop ...
                      '+' control disabled; no-op" — `blastRadiusMaxDepth` is
                      the maximum hop distance actually present in this
                      result (hoisted above, Always: "its own 'further'"),
                      not an arbitrary cap. */}
                  <button
                    type="button"
                    ref={deeperButtonRef}
                    onClick={() => {
                      const next = Math.min(blastRadiusMaxDepth, blastRadiusDepth + 1);
                      if (next >= blastRadiusMaxDepth) shallowerButtonRef.current?.focus();
                      setBlastRadiusDepth(next);
                    }}
                    disabled={blastRadiusDepth >= blastRadiusMaxDepth}
                    aria-label="Expand the blast radius further"
                  >
                    +
                  </button>
                </div>
              </div>
            )}
          {/* `BlastRadiusExpansionResult['error']` renders as an inline
              error `ActionableNotice`, the same shape the
              `DiffScopeResult['error']` notice just below uses (I/O Matrix: "`expandBlastRadius`
              fails ... inline error notice in the PR Review toolbar, mirrors
              `diffScopeState`'s own error notice"). */}
          {diffScopeState.status === 'resolved' && blastRadiusState.status === 'error' && (
            <ActionableNotice
              tone="error"
              role="alert"
              action={
                // W-065: back to 'idle' is the expansion effect's trigger, so
                // a retry is one more explicit reset point — the user's.
                <button
                  type="button"
                  onClick={() => {
                    if (graphServiceAvailable) setBlastRadiusState({ status: 'idle' });
                  }}
                  {...serviceActionProps(graphServiceAvailable)}
                >
                  Retry the blast radius
                </button>
              }
            >
              {blastRadiusState.message}
            </ActionableNotice>
          )}

          {/* `DiffScopeResult['error']` renders as an inline error
              `ActionableNotice`, the same shape the `pathTrace.status ===
              'error'` notice further down this file uses, rather than the
              full-canvas `.code-map__notice` — a genuine subprocess/`git`
              failure here still needs to surface somewhere (NFR4: no silent
              failure), but never blocks the still-interactive map. */}
          {diffScopeState.status === 'error' && (
            <ActionableNotice tone="error" role="alert">
              {diffScopeState.message}
            </ActionableNotice>
          )}
        </div>
      )}

      {/* W-060: why a trace or diff vanished on a refresh. */}
      {refreshClearedNoteText !== null && fetchState.status === 'ready' && (
        <div className="code-map__refresh-error" role="status">
          <ActionableNotice
            tone="info"
            action={
              <button type="button" aria-label="Dismiss" onClick={() => setRefreshClearedNoteText(null)}>
                ×
              </button>
            }
          >
            {refreshClearedNoteText}
          </ActionableNotice>
        </div>
      )}

      {/* P0-3: a failed refresh keeps the last completed map (above) and
          says so here, with a Retry that re-runs only the refresh — never
          `loadCodeMap`'s full reset of viewport and history. */}
      {refreshError !== null && fetchState.status === 'ready' && (
        <div className="code-map__refresh-error" role="status">
          <RefreshErrorNotice
            graphServiceAvailable={graphServiceAvailable}
            message={refreshError}
            onRetry={retryRefresh}
          />
        </div>
      )}

      {/* W-178: always on the page, so its words arriving are announced. */}
      <div className={loadingSpoken ? 'code-map__notice' : 'visually-hidden'} role="status">
        {loadingSpoken ? 'Loading Code Map…' : null}
      </div>

      {fetchState.status === 'error' && (
        <div className="code-map__notice code-map__notice--error" role="alert">
          <p>
            <span aria-hidden="true">{ACTIONABLE_NOTICE_GLYPHS.error}</span>{' '}
            <span className="visually-hidden">{`${ACTIONABLE_NOTICE_SPOKEN_PREFIX.error} `}</span>
            Couldn&rsquo;t load the Code Map: {fetchState.message}
          </p>
          <button type="button" onClick={retryLoad}>
            Retry
          </button>
        </div>
      )}

      {fetchState.status === 'ready' && fetchState.nodes.length === 0 && (
        <div className="code-map__notice" role="status">
          <EmptyMapNotice
            hiddenByScope={fetchState.hiddenByScope}
            appliedScope={fetchState.appliedScope}
            section={fetchState.section ?? null}
            graphServiceAvailable={graphServiceAvailable}
            reindexPending={reindexPending}
            onOpenSettings={onOpenSettings}
            onReindex={handleReindex}
          />
        </div>
      )}

      {/* P0-2b: Health Audit Mode's own surface, rendered in place of the
          `<ReactFlow>` canvas below (and of the history toolbar further down)
          — a genuinely different surface, visible at the default zoom with no
          panning or zooming, rather than Story 4.1's cluster tint, which only
          ever appeared below `LOD_ZOOM_THRESHOLD` (0.2) and so was invisible
          at a real repo's `fitView`. */}
      {/* P0-2c: `openNodeDetail`, not `activateNode`. Calling the open path
          directly is what keeps the promise that a row activation is not a
          mode switch, a canvas mount or a Path Trace side effect — but be
          precise about what skipping `activateNode` costs, because neither of
          its two side effects is scoped to the canvas:

          - `focusedNodeIdRef` is component-wide and outlives a mode change.
            A grid activation deliberately does not write it, so after opening
            Nodes here and switching to Code Map Mode, `resolveEdgeClickTarget`
            still resolves against whatever was last activated ON THE CANVAS
            (or nothing). That is a degradation, not a defect: the resolver's
            final branch returns `edge.target` whenever the focused id matches
            neither endpoint, which is the same answer a fresh session gives.
            Writing it from here would be the worse option — it would claim a
            Node as the canvas's traversal origin without the user ever having
            been on the canvas.
          - The dev-fixture `selectionToDetailMs` timer is likewise skipped;
            see `DrillerDevPerfWindow`'s note on what that excludes. */}
      {/* W-110: what every action unavailable while the service is down is
          described by (\`serviceActionProps\`). */}
      {!graphServiceAvailable && (
        <span id={GRAPH_SERVICE_UNAVAILABLE_HINT_ID} className="visually-hidden">
          {GRAPH_SERVICE_UNAVAILABLE_TITLE}
        </span>
      )}
      {/* W-017: always mounted, so its first text is announced. */}
      <p className="visually-hidden" role="status">
        {routeShownAnnouncement ?? ''}
      </p>

      {surfaces.healthAuditGrid && healthClusters !== null && (
        <HealthAuditClusterGrid
          grouping={healthClusters}
          onActivateNode={openNodeDetail}
          projectPath={projectPath}
          expandedDirectories={expandedHealthDirectories}
          onToggleDirectory={toggleHealthDirectory}
        />
      )}

      {surfaces.canvas && (
        // React Flow does not size itself from CSS alone — the parent
        // `.code-map` div is sized via `position: absolute; inset: 0`
        // (styles.css), but `<ReactFlow>`'s own root element still needs an
        // explicit width/height or it collapses to 0×0 and renders nothing.
        // P4-3a: the frame is the canvas's size — `.code-map` minus the
        // metrics table's band — and the element the ResizeObserver
        // measures, so fits, LOD bounds and zoom-to-reveal all see the canvas
        // the user sees, and `<Controls>`/the signal toggles sit above the table.
        <CodeMapCanvasFrame canvasRef={setCanvasElement} onKeyDown={handleCanvasKeyDown}>
          <ReactFlow<CodeMapAnyFlowNode>
            className={edgeLabelsReadable(viewport.zoom) ? undefined : 'code-map__flow--labels-too-small'}
            style={{ width: '100%', height: '100%', visibility: awaitingFirstFit || !canvasInitialized ? 'hidden' : undefined }}
            nodes={renderedNodes}
            edges={canvasEdges}
            nodeTypes={nodeTypes}
            // P4-7h: the shared-reach arc, and the cards that show it.
            edgeTypes={edgeTypes}
            // FIX-7: only reads the measured sizes (Revealed's spacing); the
            // Nodes stay controlled by `renderedNodes`.
            onNodesChange={handleNodesChange}
            onNodeMouseEnter={handleNodeMouseEnter}
            onNodeMouseLeave={handleNodeMouseLeave}
            onFocus={handleCanvasFocus}
            onBlur={handleCanvasBlur}
            onNodeClick={handleNodeClick}
            // Story 1.4, FR4: clicking an edge re-centers the map on the
            // connected Node without leaving map context — additive to
            // Story 1.3's existing click-a-Node's-body-opens-source
            // behavior (`onNodeClick`), never a replacement for it.
            onEdgeClick={handleEdgeClick}
            onInit={handleInit}
            onMove={handleMove}
            onMoveStart={handleMoveStart}
            maxZoom={MAP_MAX_ZOOM}
            // Without this, `@xyflow/react`'s default `minZoom` (0.5) clamps
            // `fitView` (and manual zoom-out) well above `LOD_ZOOM_THRESHOLD`
            // at any map size — found via live CDP verification. Only fixture
            // sessions get the very low floor; real usage keeps a much higher
            // one (`MIN_ZOOM_REAL`'s comment above — review finding).
            minZoom={mapMinZoom(layoutBounds, containerSize, isDevFixtureMode ? MIN_ZOOM_FIXTURE : MIN_ZOOM_REAL)}
            // AD-2's viewport-culling half — confirmed present on the
            // installed `@xyflow/react` (12.11.6); this phase's own code only
            // needed to build the clustering half (`computeLOD`) alongside it.
            onlyRenderVisibleElements
            // W-179: React Flow's wrapper around each card is not a Tab stop.
            // It has no name of its own (VoiceOver called it "application"
            // or "group"), and every card type already has its own focusable
            // control that is named, so the wrapper doubled a keyboard
            // user's Tabs. The call edges stay focusable: each is named.
            nodesFocusable={false}
            // FIX-3: no `fitView` — the first view comes from `initialViewport`
            // (the effect after `measuredViewportSize`), which never opens
            // below `ROUTE_MIN_READABLE_ZOOM`.
            colorMode="dark"
            // No editing surface (Non-Goal) — the Handles on each Node card
            // exist only so edges can attach visually; without this, they
            // render as live, draggable connection points, implying an
            // editing capability that doesn't exist (review finding).
            proOptions={{ hideAttribution: true }}
          >
            {/* DESIGN.md `canvas.grid`: a `{colors.border}` dot grid at the
                `{spacing.canvas-grid}` (40px) cell size — the "dot-grid canvas
                like a schematic notebook" Brand & Style calls out. `gap`/
                `color` are `@xyflow/react`'s own props for this (no CSS hook
                exists for either); the canvas background itself is set via
                `.code-map .react-flow` in styles.css, not here. */}
            <Background gap={40} color="var(--border)" />
            <Controls
              showInteractive={false}
              onZoomIn={clearRouteClamp}
              onZoomOut={clearRouteClamp}
              onFitView={clearRouteClamp}
            />
            <ReactFlowStoreBridge storeRef={reactFlowStoreRef} />
            {/* Story 2.1 (Phase 3): driller's first custom map-level control —
                a `Panel`-hosted checkbox toggling the whole deterministic
                `riskSignals` layer's visibility (Boundaries & Constraints:
                renderer-local `useState`, no persistence, no IPC — only the
                whole family toggles, never individual signal types within
                it). Review round (patch): `bottom-right`, not `top-right` —
                every other corner is already claimed by pre-existing chrome
                this phase doesn't touch: `.code-map__history-toolbar`
                (top-right, Story 1.4), `.code-map__path-trace` (top-left,
                Story 1.9), and React Flow's own `<Controls>` default
                (bottom-left) — `top-right` would have sat directly on top of
                the history toolbar (same corner, same `z-index: 5`, nearly
                identical offset). `bottom-right` is the one corner nothing
                else claims. Review round (patch): `role="group"
                aria-label="Risk signal layer controls"` — this Panel had
                neither, unlike `.code-map__history-toolbar`'s own
                `role="toolbar" aria-label=...` a few lines below, which this
                comment already cites as the chrome convention to match (Blind
                Hunter). Visible label reads "Risk signals", not "Deterministic
                signals" — `family: 'deterministic'` is this codebase's own
                internal taxonomy (distinguishing it from Story 2.2/2.3's
                future `llm-judgment`/`ingested` families), not end-user
                copy — a user with no visibility into that distinction
                couldn't infer what the checkbox does from the internal term
                alone (Blind Hunter). */}
            <Panel
              position="bottom-right"
              className={
                mapControlsFolded && mapControlsOpen
                  ? 'code-map__signal-toggle-panel code-map__signal-toggle-panel--unfolded'
                  : 'code-map__signal-toggle-panel'
              }
              role="group"
              aria-label="Map controls"
            >
              {/* W-171: on a small canvas everything below folds behind this
                  one button (`mapControlsFold`), except the status line,
                  which stays mounted so a Revealed / Full change is still
                  announced. */}
              {mapControlsFolded && (
                <button
                  type="button"
                  className="code-map__controls-fold"
                  aria-expanded={mapControlsOpen}
                  onClick={() => setMapControlsOpen((open) => !open)}
                >
                  Map controls
                </button>
              )}
              {mapControlsShown && (
                <>
                  <label className="code-map__signal-toggle">
                    <input
                      type="checkbox"
                      checked={showDeterministicSignals}
                      onChange={(event) => setShowDeterministicSignals(event.target.checked)}
                    />
                    Risk signals
                  </label>
                  {/* Story 2.2 (Phase 3): the LLM-judgment layer's own checkbox —
                      added to this same Panel rather than a new one (Boundaries &
                      Constraints: "not a second floating Panel" — every remaining
                      map corner is already claimed, per Story 2.1 Phase 3's own
                      review-round finding cited on the Panel above). A fully
                      independent `useState`/handler — never reads or writes
                      `showDeterministicSignals`. Visible label reads "AI
                      judgment", matching the callout's own "AI judgment:" framing
                      (this story's Intent) rather than the internal `'llm-
                      judgment'` family name. */}
                  <label className="code-map__signal-toggle">
                    <input
                      type="checkbox"
                      checked={showLlmJudgment}
                      onChange={(event) => setShowLlmJudgment(event.target.checked)}
                    />
                    AI judgment
                  </label>
                  {/* Story 2.3 (Phase 4): the ingested-PR-bot-findings layer's own
                      checkbox — added to this same Panel rather than a new one
                      (same "not a second floating Panel" reasoning Story 2.2
                      Phase 3's own comment above already cites), a fully
                      independent `useState`/handler that never reads or writes
                      `showDeterministicSignals`/`showLlmJudgment`. Visible label
                      reads "PR-bot findings" — a user with no visibility into the
                      internal `'ingested'` family name couldn't infer what the
                      checkbox does from that term alone (same reasoning the
                      Panel's own doc comment above applies to "Risk signals"/"AI
                      judgment"). */}
                  <label className="code-map__signal-toggle">
                    <input
                      type="checkbox"
                      checked={showIngestedFindings}
                      onChange={(event) => setShowIngestedFindings(event.target.checked)}
                    />
                    PR-bot findings
                  </label>
                  {/* P4-2 phase 3c: "Show types & modules" — draws the folded
                      Types/Interfaces/Modules back on the canvas, render only; off
                      by default and remembered per project. The hint says what it
                      doesn't do: no risk number moves. */}
                  <label className="code-map__signal-toggle" title={SHOW_FOLDED_KINDS_HINT}>
                    <input
                      type="checkbox"
                      checked={showFoldedKinds}
                      onChange={(event) => changeShowFoldedKinds(event.target.checked)}
                      aria-describedby={SHOW_FOLDED_KINDS_HINT_ID}
                    />
                    Show types &amp; modules
                  </label>
                  <span id={SHOW_FOLDED_KINDS_HINT_ID} className="code-map__signal-toggle-hint">
                    Risk numbers unchanged
                    <span className="visually-hidden">: {SHOW_FOLDED_KINDS_HINT}</span>
                  </span>
                  {/* P4-7d: "Revealed / Full map" — Code Map mode only (PR Review
                      always renders Full; Health Audit has no canvas). The status
                      line is always mounted with it, so its text is announced:
                      the listing's loading line, or the switch to Full a
                      navigation to a hidden Node made. */}
                  {/* W-021: what the markings on the canvas mean — only the ones
                      drawn right now (`canvasHighlightLegend.tsx`). */}
                  <CanvasHighlightLegend
                    highlights={{
                      changed: renderChangedIds.size > 0,
                      traced: pathHighlightNodeIds.size > 0,
                      blastRadiusHops: blastRadiusNodeIds.size > 0 ? blastRadiusDepth : null,
                      lastOpened: edgeAnchorId !== null && renderedVisibleIds.has(edgeAnchorId),
                    }}
                  />
                </>
              )}
              {mode === 'codeMap' && (
                <>
                  {mapControlsShown && <RevealViewToggle view={revealView} onChange={changeRevealView} />}
                  <p
                    className={mapControlsShown ? 'code-map__reveal-status' : 'code-map__reveal-status visually-hidden'}
                    role="status"
                  >
                    {revealStatus}
                  </p>
                  {mapControlsShown && (
                    <>
                      {/* Full map's collapsed community view: grouped cards, or
                          every Node as Full always drew it. */}
                      {!revealDrawn && communityApplies && (
                        <CommunityViewToggle mode={communityMode} onChange={changeCommunityMode} />
                      )}
                      {/* Full map's collapsed community view, when it has no
                          community cards to show and owes the reason. */}
                      {!revealDrawn && communityNotice !== null && <CommunityNoticeLine notice={communityNotice} />}
                      {/* P4-7h: the shared-reach edge's legend, Revealed only. */}
                      {revealDrawn && <RevealEdgeLegend />}
                    </>
                  )}
                </>
              )}
            </Panel>
          </ReactFlow>
        </CodeMapCanvasFrame>
      )}

      {/* P4-7d: a Revealed listing with no candidates, or a failed one — the
          shared Actionable Notice with "Show full map", over the canvas that
          has nothing to draw. Never an empty canvas without it. */}
      {surfaces.canvas && revealDrawn && isCanvasRevealNotice(revealNotice) && (
        <div className="code-map__notice code-map__notice--reveal">
          <RevealListingNotice
            notice={revealNotice}
            onShowFullMap={() => changeRevealView('full')}
          />
        </div>
      )}

      {/* P0-2b: `pathTraceInput`, NOT `canvas` — search stays reachable in
          Health Audit Mode too; submitting there switches to Code Map Mode so
          the route lands on a canvas (`resolvePathTraceSubmit`). The RESULT
          surfaces inside this wrapper follow `pathTraceResult` instead, which
          does track the canvas — see `CodeMapSurfaces`. */}
      {/* Review round 1: with no showable map (an empty section) the Path
          Trace wrapper below isn't rendered — the missed-callee notice still
          is, in the same corner. */}
      {!surfaces.pathTraceInput && crossSectionMiss !== null && (
        <div className="code-map__path-trace">
          <CrossSectionMissNotice
            name={crossSectionMiss.name}
            section={crossSectionMiss.section}
            onDismiss={dismissCrossSectionMiss}
          />
        </div>
      )}
      {surfaces.pathTraceInput && (
        // Story 1.9 (Phase 2): the always-reachable Path Trace search
        // affordance — persistent/non-modal, mirroring the history
        // toolbar's own `role="toolbar"`/absolute-over-canvas pattern just
        // below (Boundaries & Constraints: "never a `role="dialog"`
        // overlay ... must stay usable while the map is still interacted
        // with"). Positioned opposite the history toolbar (top-left vs.
        // top-right); on a narrow map (FIX-4, styles.css container queries)
        // the history toolbar drops below this search row instead, so the
        // two never overlap — which is why the history toolbar follows this
        // block in the DOM: Tab order then matches that narrow visual order
        // (search, results, history). A PR Review diff-scope notice
        // does not gate it — search stays reachable in exactly those
        // states.
        <div className="code-map__path-trace">
          <PathTraceSearchRow
            query={pathQuery}
            onQueryChange={setPathQuery}
            onSubmit={handlePathTraceSubmit}
            searching={pathTrace.status === 'searching'}
            graphServiceAvailable={graphServiceAvailable}
          />

          {/* P4-4 phase 3b: a cross-section switch's callee isn't on the new
              map — said, never a silent no-op. Outside the result gate, so it
              shows over Health Audit's grid too. */}
          {crossSectionMiss !== null && (
            <CrossSectionMissNotice
              name={crossSectionMiss.name}
              section={crossSectionMiss.section}
              onDismiss={dismissCrossSectionMiss}
            />
          )}

          {/* W-016: the OUTCOME surfaces (no-path / "is a type" / error
              notices, the candidate list) answer the search wherever it was
              typed, Health Audit included; the ROUTE surfaces below (found
              steps, neighbour steps) stay gated on `pathTraceResult`, which
              tracks the canvas they act on (P0-2b). See `CodeMapSurfaces`. */}
          {surfaces.pathTraceOutcome && (
            <>
            {/* `no-path-found`/`error` use the shared `ActionableNotice`
                shape (P1-7) — the same one the Node Detail panel's own
                Regenerate error uses, rather than the full-canvas
                `.code-map__notice` reserved above for a whole-map-replacing
                state (loading/fetch-error/empty-map): this notice sits
                alongside a still-interactive map, never over it. */}
            {pathTrace.status === 'no-path-found' && (
              <div className="code-map__path-trace-dismissable-notice">
                <ActionableNotice tone="info" role="status">
                  {pathTrace.role === 'to'
                    ? pathTraceTargetNotFoundText(pathTrace.query ?? '', section)
                    : pathTraceNotFoundText(section)}
                </ActionableNotice>
                <DismissButton onDismiss={() => handleDismissPathTrace('no-path-found')} />
              </div>
            )}
            {pathTrace.status === 'no-route' && (
              <NoRouteNotice
                from={pathTrace.from}
                to={pathTrace.to}
                reverse={pathTrace.reverse}
                section={section}
                traceReverse={`${traceTermFor(pathTrace.to)} -> ${traceTermFor(pathTrace.from)}`}
                onTraceReverse={() => {
                  const reversed = `${traceTermFor(pathTrace.to)} -> ${traceTermFor(pathTrace.from)}`;
                  setPathQuery(reversed);
                  runPathTrace(reversed);
                }}
                onDismiss={() => handleDismissPathTrace('no-route')}
              />
            )}
            {pathTrace.status === 'folded-type' && (
              <PathTraceFoldedTypeNotice
                query={pathTrace.query}
                types={pathTrace.types}
                onOpenType={(id) => {
                  // The notice has done its job once the detail opens.
                  if (openType(id)) {
                    setPathTrace({ status: 'idle' });
                  }
                }}
                onDismiss={() => setPathTrace({ status: 'idle' })}
              />
            )}
            {typeGone && typeDetail.status === 'closed' && nodeDetail.status === 'closed' && <TypeGoneNotice />}
            {pathTrace.status === 'error' && (
              <ActionableNotice tone="error" role="alert">
                {pathTrace.message}
              </ActionableNotice>
            )}

            {pathTrace.status === 'ambiguous' && (
              // Story 1.9 (Phase 3): the disambiguation Actionable Notice —
              // one sentence plus one next action (pick a candidate), same
              // Actionable Notice shape every other "needs attention" state
              // in the app already uses (Epic 1 context, UX & Interaction
              // Patterns). Reuses the `code-map__path-trace-steps` list class
              // (the `<ol>` wrapper) from the `found` step list just below —
              // the row button itself no longer shares a class with that
              // list's own row (renamed to `code-map__path-trace-stack-row`,
              // this pass's DESIGN.md restyle) since candidates and traced
              // hops now have genuinely different visual shapes, not because
              // this list stopped reusing shared structure (Boundaries &
              // Constraints) — a clickable named list is still the same shape
              // either way, it's just candidates instead of path steps. Each
              // candidate's click
              // re-runs the trace pinned to that exact `id` via the shared
              // `runPathTrace` (resolves deterministically through the
              // untouched exact-id tier) — never a new "resume" IPC
              // parameter (Never).
              <div
                className="code-map__path-trace-steps-panel"
                role="region"
                aria-label={pathTrace.role === 'to' ? 'Multiple matches for the target — pick one' : 'Multiple matches — pick one'}
              >
                <ActionableNotice tone="info" role="status">
                  {ambiguousNoticeText(pathTrace.candidates.length, pathTrace.role, pathTrace.query)}
                </ActionableNotice>
                <ol className="code-map__path-trace-steps">
                  {/* Review fix: render-layer cap (`MAX_RENDERED_AMBIGUOUS_CANDIDATES`,
                      see its own doc comment above) — `pathTrace.candidates`
                      itself is never truncated (the engine's own `ambiguous`
                      contract stays the full, honest match list), only what
                      gets rendered into this small fixed-width panel is. */}
                  {pathTrace.candidates.slice(0, MAX_RENDERED_AMBIGUOUS_CANDIDATES).map((candidate) => (
                    <li key={candidate.id}>
                      <button
                        type="button"
                        className="code-map__path-trace-step code-map__path-trace-candidate"
                        disabled={pathTraceIsSearching}
                        onClick={() => {
                          // W-016: picked on the grid, a found route is shown on the map.
                          showFoundRouteOnMapRef.current = mode === 'healthAudit';
                          // W-088: the box names the pick — its id, which is
                          // unique — so submitting again traces exactly it,
                          // never the ambiguous text it was picked from.
                          // W-147: on a two-Node trace the pick replaces only its own end.
                          const picked = withPickedTraceEnd(lastTracedQueryRef.current, pathTrace.role, candidate.id);
                          setPathQuery(picked);
                          runPathTrace(picked);
                        }}
                      >
                        {/* Review fix: every candidate in one `ambiguous`
                            result shares the same `name` by construction —
                            `formatCandidateLocation` surfaces the
                            distinguishing file/location part of `candidate.id`
                            so two same-named candidates never render as
                            identical, unlabeled buttons. */}
                        <code>{nodeDisplayName(candidate)}</code>
                        <span className="code-map__path-trace-candidate-location">
                          {formatCandidateLocation(candidate)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
                {pathTrace.candidates.length > MAX_RENDERED_AMBIGUOUS_CANDIDATES && (
                  <p className="code-map__path-trace-candidates-truncated">
                    Showing the first {MAX_RENDERED_AMBIGUOUS_CANDIDATES} of {pathTrace.candidates.length} matches —
                    refine your query for a shorter list.
                  </p>
                )}
                <DismissButton onDismiss={() => handleDismissPathTrace('ambiguous')} />
              </div>
            )}

            {surfaces.pathTraceResult && pathTrace.status === 'found' && (
              <FoundTraceSteps
                path={pathTrace.path}
                parents={pathTrace.parents}
                depths={pathTrace.depths}
                resolveNode={(id) => {
                  const node = mapNodeOf(flowNodesById.get(id));
                  return { name: node === undefined ? id : nodeDisplayName(node), file: node?.file };
                }}
                onNavigate={navigateToNode}
                onDismiss={() => handleDismissPathTrace('found')}
                routeClamped={routeClamped}
                target={pathTrace.target}
                totalReached={pathTrace.totalReached}
              />
            )}

            {surfaces.pathTraceResult && pathTrace.status === 'neighbors' && (
              <NeighborTraceSteps
                originId={pathTrace.originId}
                originName={nameOrId(mapNodeOf(flowNodesById.get(pathTrace.originId)), pathTrace.originId)}
                direction={pathTrace.direction}
                neighborIds={pathTrace.neighborIds}
                resolveNode={(id) => {
                  const node = mapNodeOf(flowNodesById.get(id));
                  return { name: node === undefined ? id : nodeDisplayName(node), file: node?.file };
                }}
                onNavigate={navigateToNode}
                onDismiss={handleDismissNeighborTrace}
                routeClamped={routeClamped}
              />
            )}
            </>
          )}
        </div>
      )}

      {/* P0-2b: also gated off Health Audit Mode — this floats over the
          canvas, and there is no canvas there to traverse. */}
      {surfaces.canvas && (
        // Story 1.4 Code Map: "New lightweight Back/Forward toolbar ...
        // disabled at either end of history" — renderer-local chrome over
        // the ephemeral `history` state, never persisted/IPC'd (AD-2
        // restated). Gated on `surfaces.canvas`, the same flag as the
        // `<ReactFlow>` it floats over, so Back/Forward never renders
        // without a map underneath to traverse. A PR Review diff-scope
        // notice does not gate it: that notice sits above the map. FIX-4:
        // rendered after the Path Trace block so Tab order follows the
        // narrow-map layout, where this drops below the search row; its
        // wide-map placement (top-right) is absolute, so order doesn't move it.
        <div className="code-map__history-toolbar" role="toolbar" aria-label="Map traversal history">
          <button
            type="button"
            ref={historyBackButtonRef}
            onClick={goBack}
            disabled={!canGoBack(history, { skipReveals: mode !== 'codeMap' })}
            aria-label="Back"
          >
            ← Back
          </button>
          <button
            type="button"
            ref={historyForwardButtonRef}
            onClick={goForward}
            disabled={!canGoForward(history, { skipReveals: mode !== 'codeMap' })}
            aria-label="Forward"
          >
            Forward →
          </button>
        </div>
      )}

      {/* P4-3a: the changed-Node metrics table, in the fixed-height band
          `--code-map-table-height` (styles.css) keeps free below the canvas.
          `prReviewMetricsTableFor` gates it: PR Review, a showable map with
          its canvas, a resolved diff scope and at least one row. After the
          history toolbar and before the overlays, so Tab order follows the
          layout: the top toolbars first, then the table at the bottom.
          P4-3b: its divider comes right before it, in the DOM and Tab order,
          and only with it.
          P4-3e: a row opens Node detail through `openNodeDetail`, never
          `activateNode` — no mode switch, no Path Trace side effect, no
          viewport move, and no `focusedNodeIdRef` write (P0-2c's accepted
          degradation, above). `useModalLayer` returns focus to the row's
          button on close, or to `.code-map` if the row has gone.
          P4-3g: the gate also opens for changed contracts alone; a contract
          row opens its type detail through `openType`, as the toolbar's
          contract lines (`PrReviewDiffScopeNoticeRegion`) do. */}
      {prReviewMetricsTableProps !== null && (
        <>
          <MetricsTableDivider
            height={metricsTableHeight}
            mapHeight={mapHeight}
            onResize={handleMetricsTableResize}
          />
          <PrReviewMetricsTable
            {...prReviewMetricsTableProps}
            sort={prReviewMetricSort}
            onSort={setPrReviewMetricSort}
            onActivateNode={openNodeDetail}
            onOpenType={openType}
          />
        </>
      )}

      {sourceOverlayOpen(sourceView) && (
        <div
          ref={sourceOverlayRef}
          className="code-map__source-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Node source"
          tabIndex={-1}
          {...sourceScrimProps}
        >
          <div className="code-map__source-panel">
            <div className="code-map__source-header">
              <code>
                {sourceView.node.label !== undefined && (
                  <span className="code-map__source-label">{sourceView.node.label} — </span>
                )}
                {sourceView.node.file}:{sourceView.node.startLine}-{sourceView.node.endLine}
              </code>
              <div className="code-map__source-header-actions">
                <button
                  type="button"
                  className="code-map__source-open-in-editor"
                  onClick={() => handleOpenInEditor(sourceView.node)}
                  disabled={openInEditorState.status === 'opening'}
                >
                  {openInEditorState.status === 'opening' ? 'Opening…' : 'Open in external editor'}
                </button>
                <button
                  type="button"
                  className="code-map__source-close"
                  onClick={closeSourceView}
                  aria-label="Close source view"
                >
                  ×
                </button>
              </div>
            </div>
            {openInEditorState.status === 'opened' && (
              <p role="status" className="code-map__source-opened">
                {openedInEditorText(openInEditorState.editor, openInEditorState.startLine)}
              </p>
            )}
            {sourceView.status === 'loading' && <p role="status">Loading source…</p>}
            {sourceView.status === 'error' && (
              <p role="alert" className="code-map__source-error">
                Couldn&rsquo;t open source: {sourceView.message}
              </p>
            )}
            {openInEditorState.status === 'error' && (
              <p role="alert" className="code-map__source-error">
                {openInEditorState.message}
              </p>
            )}
            {sourceView.status === 'open' && (
              <pre className="code-map__source-content">
                <code>{sourceView.content}</code>
              </pre>
            )}
          </div>
        </div>
      )}

      {/* Story 1.8 (Phase 4): the Node Detail panel — inline overlay JSX
          matching the source overlay's own pattern immediately above
          (Never: no shared Modal/Panel component extracted — no such
          component exists yet elsewhere in this codebase). Regenerate
          reuses Story 1.5/1.6's existing generation pipeline for this one
          Node via `window.driller.regenerateNode`.

          P0-1 (2026-09-24): this is now the Node's primary surface, opened
          by activating any Node card at all rather than only by a
          stale-Node-only "Details" pill — so it carries what the IA row
          promises: summary, staleness, risk signals and a one-click route
          to source. Its Coverage Gap state is reachable for the first time
          as a result (a `'coverage-gap'` Node is never stale, so the old
          entry point could never open it). */}
      {/* P0-1 (2026-09-24): the overlay's accessible name carries the Node's
          own identifier. A static "Node detail" was survivable while this
          opened from a per-Node "Details" pill the user had just aimed at;
          now that it is what every card click lands on, a screen-reader user
          would otherwise be told only that *a* detail dialog opened, with
          nothing saying which Node they hit. */}
      {/* P0-2c (2026-09-24): this gate reads `nodeDetail` and NOTHING else —
          verified, not assumed, when Health Audit's grid became a second
          caller. It is a sibling of the surface gates above, never nested
          inside `surfaces.canvas`, so a row activated on the cluster grid
          opens the panel over that grid exactly as a card click opens it over
          the canvas. Do not fold it under a surface flag: the grid and the
          canvas both open THIS panel, and gating it on either one silently
          turns the other surface's rows into controls that open nothing.
          Because it is a sibling rather than a replacement, the grid stays
          mounted underneath while the panel is open and still holds its own
          scroll offset when the panel closes. */}
      {nodeDetailOverlayOpen(nodeDetail) && (
        <div
          ref={nodeDetailOverlayRef}
          className="code-map__node-detail-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Node detail: ${nodeDisplayName(nodeDetail.node)}${nodeDetailSharedNameFile === null ? '' : ` (${nodeDetailSharedNameFile})`}`}
          tabIndex={-1}
          {...nodeDetailScrimProps}
        >
          <div className="code-map__node-detail-panel">
            <NodeDetailHead node={nodeDetail.node} onClose={closeNodeDetail} sharedNameFile={nodeDetailSharedNameFile} />
            {/* P2-12: the mockup's composition — labelled, divided sections
                scrolling between the head above and the pinned View source
                footer below. Presentation only (see `NodeDetailBody`). */}
            <NodeDetailBody
              node={nodeDetail.node}
              toggles={riskSignalToggles}
              cloudSelectedNoKey={cloudSelectedNoKey}
              noSummaryBackendAvailable={noSummaryBackendAvailable}
              summaryAction={nodeDetailAction}
              regenerateState={regenerateState}
              graphServiceAvailable={graphServiceAvailable}
              onRegenerate={handleRegenerate}
              onOpenTest={(target) => openTestFromDetail(target, { closeNodeDetail, openSourceForNode })}
              // P4-2 phase 3a: the rendered population `navigateToNode`
              // centres on, so only a navigable Node becomes a button.
              // FIX-5 (P4-7d): in Revealed, a map Node it doesn't draw is
              // navigable too — `navigateToNode` switches to Full to reach it.
              resolveMapNode={(id) => mapNodeOf(flowNodesById.get(id)) ?? revealHiddenMapNode(id)}
              onNavigateToNode={(id) => navigateFromDetail(id, { closeNodeDetail, navigateToNode: navigateAndFocusCard })}
              // P4-2 phase 3b: a "Uses" entry opens its type's detail in
              // place of this panel.
              resolveFoldedType={resolveFoldedType}
              onOpenType={openType}
              // P4-4 phase 3b: "Calls into other sections" — only on a
              // section map; a row's switch closes this panel, switches
              // through App and selects the callee on the new map.
              mapSection={fetchState.status === 'ready' ? (fetchState.section ?? null) : null}
              onSwitchSection={handleSwitchSectionFromDetail}
              // P4-7g: pin or unpin this Node as an entry point.
              entryPin={
                projectPath === null
                  ? undefined
                  : {
                      pinned: entryPins?.includes(nodeDetail.node.id) ?? false,
                      busy: entryPinBusy || entryPins === null,
                      message: entryPinMessage?.nodeId === nodeDetail.node.id ? entryPinMessage.text : null,
                      onToggle: () => toggleEntryPin(nodeDetail.node.id),
                    }
              }
              // P4-7h: a candidate's shared reach, while Revealed draws it.
              sharedReach={
                revealCanvas?.candidates.has(nodeDetail.node.id) === true
                  ? sharedReachPartners(revealCanvas.state, nodeDetail.node.id)
                  : undefined
              }
            />
            {typeGone && typeDetail.status === 'closed' && <TypeGoneNotice />}
            {/* P0-1: the one-click source action this panel's IA row
                promises — reuses `openSourceForNode` unchanged, at this
                Node's exact range. Closes the panel on the way (P0-1's
                behaviour, kept: the Node's own source replaces its detail).
                P4-2 phase 2's "Tested by" rows instead stack the source
                viewer (z-index 11) over this panel. P2-12: pinned as the
                panel's full-width footer, outside the scrolling body, so it
                stays one click away however long the summary. Still "View
                source" — it opens the in-app viewer, not the external
                editor the mockup's wording names. */}
            <button
              type="button"
              className="code-map__node-detail-source"
              onClick={() => {
                const target = nodeDetail.node;
                closeNodeDetail();
                openSourceForNode(target);
              }}
            >
              View source
            </button>
          </div>
        </div>
      )}
      {/* P4-2 phase 3b: the type detail — the Node detail surface's type
          variant, for a Type/Interface folded off the map. Opened from Node
          detail's "Uses" / "File top-level", another type's links or Path
          Trace's "is a type" notice; a sibling of the Node detail overlay for
          the same reason that one is a sibling of the surface gates. It is
          its own modal layer, STACKED over an open Node detail (z-index
          above it), so Escape returns to the Node and focus to the link that
          opened it. Following a link to another type REPLACES this top layer
          (no deeper stack): Escape from there still returns to the Node
          detail (or the map) beneath. */}
      {typeDetail.status === 'open' && (
        <div
          ref={typeDetailOverlayRef}
          className="code-map__node-detail-overlay code-map__node-detail-overlay--type"
          role="dialog"
          aria-modal="true"
          aria-label={`Type detail: ${typeDetail.type.name}`}
          tabIndex={-1}
          {...typeDetailScrimProps}
        >
          <div className="code-map__node-detail-panel">
            <TypeDetailHead type={typeDetail.type} onClose={closeTypeDetail} />
            <TypeDetailBody
              type={typeDetail.type}
              // FIX-5 (P4-7d): as Node detail — a Node Revealed hides is reached through Full.
              resolveMapNode={(id) => mapNodeOf(flowNodesById.get(id)) ?? revealHiddenMapNode(id)}
              onNavigateToNode={(id) =>
                navigateFromTypeDetail(id, { closeTypeDetail, closeNodeDetail, navigateToNode: navigateAndFocusCard })
              }
              resolveFoldedType={resolveFoldedType}
              onOpenType={openType}
            />
            {typeGone && <TypeGoneNotice />}
            <button
              type="button"
              className="code-map__node-detail-source"
              onClick={() => {
                const target = foldedTypeSourceTarget(typeDetail.type);
                closeTypeDetail();
                openSourceForNode(target);
              }}
            >
              View source
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
