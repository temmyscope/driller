import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  BackendConfig,
  GraphServiceStatusMessage,
  HardwareAdvisoryMessage,
  McpServerStatusMessage,
  ModelStatusMessage,
  PrBotId,
  PrBotIngestionResult,
  ProjectOpenResult,
  RecentProject,
} from '@driller/ipc-contracts';
import { ActionableNotice } from './ActionableNotice';
import { headMoveNoticeClearsOnUserAction, nextHeadMoveNotice, shownHeadMoveNotice, type HeadMoveNotice } from './headMoveNotice';
import { formatElapsedMs, hasCoverageGap, statusLineText } from './statusLine';
import {
  INITIAL_FRAME_MAP_STATE,
  INITIAL_FRAME_SYNC_STATE,
  INITIAL_SECTION_SHELL_STATE,
  applyDiffScopeSyncToFrame,
  applyMapReportToFrame,
  applyProjectClosedToFrame,
  applyProjectClosedToFrameSync,
  applyProjectOpenedToFrame,
  applyProjectOpenedToFrameSync,
  applyMapReportToSectionShell,
  applyScopeSavedToSectionShell,
  applySectionActivated,
  applyUnknownSection,
  deriveFooterBar,
  deriveTitle,
  footerAvailability,
  footerBarRightTitle,
  frameMapFor,
  mapShowsPreviousIndex,
  frameSectionBarFor,
  frameSyncFor,
  isDifferentProjectOpen,
  loadSavedSection,
  mapNodesForStatusLine,
  nextFooterCrossSectionLine,
  nextSyncAgeTickMs,
  pendingFocusForSwitch,
  pendingFocusNodeIdFor,
  rememberSection,
  restoredSectionShell,
  sectionRestoreSettled,
  sectionToRemember,
  type FrameMapState,
  type PendingSectionFocus,
  type SectionRestore,
  type SectionShellState,
  type FrameSyncState,
  type MapFooterState,
} from './appFrame';
import { CodeMap, createLatestRequestGuard, type CodeMapMode } from './CodeMap';
import { createMenuOpenFolderHandler } from './menuOpenFolder';
import { visibleModelStatus } from './modelStatusView';
import { openModalLayers } from './modalStack';
import { ModeSwitcher } from './ModeSwitcher';
import { SECTION_PANEL_ID, SectionBar, selectedSectionTabId, showSectionBar } from './SectionBar';
import { Settings } from './Settings';
import {
  INITIAL_SESSION_MAP_STATE,
  applyBackendSwitchedToSessionMap,
  applyProjectScopeAppliedToSessionMap,
  applyProjectClosedToSessionMap,
  applyProjectOpenedToSessionMap,
  applyStatusToSessionMap,
  degradedNoticeRetryShown,
  deriveSessionView,
  isStatusForCurrentProject,
  modeSwitcherEnabled,
  statusLineRetryVisible,
  type SessionAvailability,
  type SessionMapState,
} from './sessionView';

type Notice =
  | { kind: 'not-a-git-repo'; path: string }
  | { kind: 'error'; message: string };

/**
 * Story 3.1 (Phase 2): driller's first mode concept — a persistent 3-way
 * switcher (Code Map / PR Review Mode / Health Audit Mode).
 *
 * Story 4.1: `'healthAudit'` is now a real, reachable third value — Health
 * Audit Mode's radio is no longer disabled (Epic 4 exists).
 *
 * P0-2b: this used to be an independent copy of `CodeMap.tsx`'s own prop
 * union, kept in step by a comment saying the two "must change together". It
 * is now an alias of that type, so they change together structurally: adding a
 * fourth mode here without teaching `CodeMap` about it is a compile error, not
 * a review catch. The local name stays because this shell reads better talking
 * about `Mode`.
 */
type Mode = CodeMapMode;

/**
 * Story 4.1 (review finding, Medium): mirrors `apps/desktop/main/settings.ts`'s
 * own `normalizePathForComparison` exactly (strip a trailing separator,
 * case-fold) — case-insensitive filesystems would otherwise let a
 * differently-cased or trailing-slash path variant slip past a raw `===`
 * comparison as if it were a different project. Duplicated here rather than
 * imported because the renderer can't reach across the main/renderer
 * process boundary to that module.
 */
function normalizePathForComparisonLocal(projectPath: string): string {
  return projectPath.replace(/[\\/]+$/, '').toLowerCase();
}

/**
 * P1-7: the degraded-session Actionable Notice — the Graph Service is down.
 * Its Retry is named "Retry the Graph Service" so it never shares an
 * accessible name with the map-refresh Retry (P0-3 follow-up). MUST STAY
 * HOOKLESS: `ActionableNotice.test.ts` calls it directly.
 */
/** W-064: AD-15's indexing target for a large project. */
export const INDEXING_TARGET_MS = 3 * 60_000;

/** W-064: what the "Indexing…" badge adds once a run passes the target, or `null` within it. */
export function indexingTakingLongNote(elapsedMs: number): string | null {
  return elapsedMs > INDEXING_TARGET_MS ? 'taking longer than usual — still working' : null;
}

export function DegradedSessionNotice({ showRetry, onRetry }: { showRetry: boolean; onRetry: () => void }) {
  return (
    <ActionableNotice
      tone="warning"
      action={
        showRetry ? (
          <button type="button" onClick={onRetry} aria-label="Retry the Graph Service">
            Retry
          </button>
        ) : undefined
      }
    >
      The Graph Service is unavailable — the map shows the last completed index, and Path Trace, diff scope and
      Regenerate are unavailable until it recovers.
    </ActionableNotice>
  );
}

/** W-151: the shortest stretch in PR Review Mode that counts as a review in the usage log. */
const MIN_REVIEW_MS = 10_000;

export function App() {
  const [recentProjects, setRecentProjects] = useState<RecentProject[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // P5-a review round 1: why the map re-indexed — the checkout moved.
  const [headMoveNotice, setHeadMoveNotice] = useState<HeadMoveNotice | null>(null);
  const [isOpening, setIsOpening] = useState(false);
  // Story 1.6 (Phase 1): the Settings panel — driller's first Settings UI
  // surface, opened via the gear-icon button in the header below.
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  // P2-5: Settings opened from the empty map's "Edit indexing scope" focuses
  // the scope field; opened from the titlebar it doesn't.
  const [settingsFocusProjectScope, setSettingsFocusProjectScope] = useState(false);
  const handleOpenSettingsForScope = useCallback(() => {
    setSettingsFocusProjectScope(true);
    setIsSettingsOpen(true);
  }, []);
  const [graphServiceStatus, setGraphServiceStatus] =
    useState<GraphServiceStatusMessage | null>(null);
  // The local-model download/verify status (Story 1.5 Phase 1, AD-18) — a
  // separate stream from graphServiceStatus (the two run in parallel and
  // either can fail independently), so it isn't project-path-correlated the
  // way graphServiceStatus is: there's exactly one local model per
  // installation, not one per project.
  const [modelStatus, setModelStatus] = useState<ModelStatusMessage | null>(null);
  // The MCP listener's own bind/error status (Story 5.2) — like modelStatus,
  // not project-scoped: the listener binds once per subprocess lifetime,
  // independent of which project is open, so this isn't reset on project
  // open the way `hardwareAdvisories` is. `null` until the first post
  // arrives (no footer renders until then; see the render below, which only
  // ever shows a notice for the degraded `'unavailable'` case).
  const [mcpServerStatus, setMcpServerStatus] = useState<McpServerStatusMessage | null>(null);
  // Story 1.6 (Phase 2): the backend config (already used by Settings) —
  // fetched once here too so App.tsx can derive the two new Actionable
  // Notice conditions (`noSummaryBackendAvailable`/`cloudSelectedNoKey`,
  // below) without CodeMap needing its own `getBackendConfig()` fetch.
  // Refetched whenever Settings closes (see `isSettingsOpen`'s `onClose`
  // below), since that's the only place `activeBackend`/`hasCloudKey` can
  // actually change during a session.
  const [backendConfig, setBackendConfig] = useState<BackendConfig | null>(null);
  // The hardware-adequacy advisory reasons currently active (Story 1.5
  // Phase 3) — a `Set`, not a single value, since the two signal sources
  // (constrained-tier, degenerate-results) are independent and can both be
  // true at once; each renders its own honest, reason-specific sentence
  // (Boundaries & Constraints: "wording distinguishes the two reasons
  // honestly"). Like `modelStatus`, there's one local model/generation run
  // per project, so this is reset on every fresh 'opened' project result
  // (see `applyOpenResult`) rather than lingering from a previously open
  // project.
  const [hardwareAdvisories, setHardwareAdvisories] = useState<Set<HardwareAdvisoryMessage['reason']>>(
    () => new Set(),
  );
  // Story 2.3 (Phase 4): which PR-bots' CLIs were last reported not found on
  // this machine — a `Set`, mirroring `hardwareAdvisories`' own shape,
  // since both bots' tool-not-found state is independent and can be
  // simultaneously true. Deliberately NOT reset per-project the way
  // `hardwareAdvisories` is (see `applyOpenResult` below, which never
  // touches this Set): whether a bot's CLI is on PATH is a genuine
  // machine-level fact, not a per-project one, so switching projects must
  // never make an accurate "not found" notice disappear just because a
  // different project is now open. Cleared per-bot only once that bot's own
  // next ingestion attempt (from any project) returns anything other than
  // `'tool-not-found'` (Boundaries & Constraints), via `handleIngestionResult`
  // below.
  const [prBotToolNotFound, setPrBotToolNotFound] = useState<Set<PrBotId>>(() => new Set());
  // The currently-open project's path, so a status correlated to a
  // different (superseded) project can be told apart from one about the
  // project actually on screen. Mirrored into a ref because the status
  // subscription below is registered once (empty deps) and would otherwise
  // close over a stale value.
  const [currentProjectPath, setCurrentProjectPath] = useState<string | null>(null);
  const currentProjectPathRef = useRef<string | null>(null);
  // P4-4i review round 1: the project whose shell state (mode, section) is
  // in effect — set only where an open is applied and on Close. Unlike
  // `currentProjectPathRef`, `handleOpenRecent` never sets it early, so an
  // open from Recent Projects is still recognised as a different project
  // (`isDifferentProjectOpen`).
  const openProjectPathRef = useRef<string | null>(null);
  // Story 3.1 (Phase 2): the active mode — first-class shell state (UX-DR9:
  // "never a settings toggle"), independent of `showMap`, so the switcher
  // itself always renders regardless of whether a project is even open yet.
  // Reset on every fresh 'opened' project result (see `applyOpenResult`
  // below) — a newly-opened project must never silently land in a stale PR
  // Review state carried over from whatever project was open before it
  // (Always). Story 4.1: that reset now lands on either `'codeMap'` or
  // `'healthAudit'` depending on the first-open landing rule, never on a
  // fixed `'codeMap'` — see `applyOpenResult`'s own comment for the two
  // outcomes.
  const [mode, setMode] = useState<Mode>('codeMap');
  // W-151: one stretch in PR Review Mode is a review — its length goes to
  // main's local usage log when the engineer leaves the mode or the project,
  // and main keeps it only while the log is switched on. A glance (under
  // `MIN_REVIEW_MS`) is not a review. A window closed mid-review is not
  // counted: nothing is sent while the page unloads.
  useEffect(() => {
    if (mode !== 'prReview' || currentProjectPath === null) {
      return undefined;
    }
    const startedAt = Date.now();
    return () => {
      const ms = Date.now() - startedAt;
      if (ms >= MIN_REVIEW_MS) {
        window.driller.recordReview(ms).catch((error: unknown) => {
          console.warn('Could not record the review in the usage log.', error instanceof Error ? error.message : String(error));
        });
      }
    };
  }, [mode, currentProjectPath]);
  // P4-4 phase 1c: the selected section (`null` = `all`) — shell state like
  // `mode`, kept across a mode switch — plus the text of its one
  // `role="status"` announcement. Every transition is a pure function in
  // appFrame.ts. Reset with `mode` when a different project opens and on
  // Close. P4-4i: remembered per project (AD-5) — restored on open before
  // `CodeMap` mounts, saved after a successful switch, cleared by every
  // fallback to `all`. The ref is the synchronous source of truth, so a
  // transition can be compared with the state it came from (same shape as
  // `sessionMapRef`); every change goes through `commitSectionShell`.
  const sectionShellRef = useRef<SectionShellState>(INITIAL_SECTION_SHELL_STATE);
  const [sectionShell, setSectionShell] = useState(INITIAL_SECTION_SHELL_STATE);
  const commitSectionShell = useCallback((next: SectionShellState) => {
    if (next === sectionShellRef.current) {
      return;
    }
    sectionShellRef.current = next;
    setSectionShell(next);
  }, []);
  const section = sectionShell.section;
  // P4-4i: the open project's saved section as this session last read or
  // wrote it (`sectionToRemember` writes only a change), and the section
  // restored on open until its first ready map lands — an `unknown-section`
  // for it on that launch path falls back to `all` silently.
  const savedSectionRef = useRef<string | null>(null);
  const launchSectionRef = useRef<string | null>(null);
  // P4-4i: whose saved-section read has settled — `CodeMap` mounts only
  // after it (`sectionRestoreSettled`), so its first fetch asks for the
  // remembered section.
  const sectionRestoreRequests = useRef(createLatestRequestGuard()).current;
  const [sectionRestore, setSectionRestore] = useState<SectionRestore | null>(null);
  /** P4-4i: saves `next` for the open project (`null` = `all`, which removes the entry). */
  const rememberSectionForCurrentProject = useCallback((next: string | null) => {
    const projectPath = currentProjectPathRef.current;
    if (projectPath === null) {
      return;
    }
    savedSectionRef.current = next;
    void rememberSection(projectPath, next, (path, value) => window.driller.setActiveSection(path, value));
  }, []);
  /**
   * P4-4i: one section-shell transition, and whatever it means for the
   * saved section (`sectionToRemember`).
   */
  const transitionSectionShell = useCallback(
    (transition: (current: SectionShellState) => SectionShellState, map: MapFooterState | null = null) => {
      const previous = sectionShellRef.current;
      const next = transition(previous);
      commitSectionShell(next);
      const remember = sectionToRemember(previous, next, map, savedSectionRef.current);
      if (remember !== undefined) {
        rememberSectionForCurrentProject(remember);
      }
    },
    [commitSectionShell, rememberSectionForCurrentProject],
  );
  // P4-4 phase 3b: Node detail's cross-section switch asks for its callee to
  // be selected once the new section's map is ready — handed to `CodeMap` as
  // the one-shot `pendingFocusNodeId` while that section is selected, and
  // cleared when `CodeMap` consumes it, on any other switch, open or Close.
  const [pendingSectionFocus, setPendingSectionFocus] = useState<PendingSectionFocus | null>(null);
  // P0-3: the map's lifetime — `loadedProjectPath` (set when an `indexed`
  // for the current project passes the correlation filter below, cleared only
  // on Close or a project switch) and `dataVersion` (bumped once per NEW
  // `indexed`, the one refresh path into `CodeMap`). This, not the live
  // status, keeps the Code Map mounted: a crash or re-index relabels the map
  // as the last completed index instead of stranding the session on the
  // pre-load screen. Every transition is a pure function in sessionView.ts;
  // the ref is the synchronous source of truth for the once-registered
  // status subscription (same shape as `currentProjectPathRef`), the state
  // drives rendering.
  const sessionMapRef = useRef<SessionMapState>(INITIAL_SESSION_MAP_STATE);
  const [sessionMap, setSessionMap] = useState<SessionMapState>(INITIAL_SESSION_MAP_STATE);
  const commitSessionMap = useCallback((next: SessionMapState) => {
    if (next === sessionMapRef.current) {
      return;
    }
    sessionMapRef.current = next;
    setSessionMap(next);
  }, []);
  // P0-3: set by Close project so focus lands on "Open a folder" once
  // the pre-load screen has rendered, rather than falling to <body> when the
  // Close button unmounts.
  const focusOpenFolderAfterCloseRef = useRef(false);
  // P2-3: the open project's map state, reported by `CodeMap`'s `onMapState`,
  // for the frame's footer bar. Every transition is a pure function in
  // appFrame.ts: a report for any project but the current one is dropped, and
  // a switch or Close resets it, so no project ever shows another's counts.
  const [frameMap, setFrameMap] = useState<FrameMapState>(INITIAL_FRAME_MAP_STATE);
  const handleMapState = useCallback((reportPath: string | null, state: MapFooterState) => {
    setFrameMap((current) => applyMapReportToFrame(current, currentProjectPathRef.current, reportPath, state));
    // P4-4d review round 1: the open project's map reports also settle a
    // pending section switch's announcement, and drop a section whose bar
    // the reply hides (`applyMapReportToSectionShell`).
    if (reportPath !== null && reportPath === currentProjectPathRef.current) {
      transitionSectionShell((current) => applyMapReportToSectionShell(current, state), state);
      // P4-4i: the restored section's map landed — the launch path is over.
      if (state.status === 'ready' && state.section === launchSectionRef.current) {
        launchSectionRef.current = null;
      }
    }
  }, [transitionSectionShell]);
  // P3-10: when the open project's diff scope last synced, reported by
  // `CodeMap`'s `onDiffScopeSynced` — same drop-other-projects and
  // reset-on-switch/Close rules as `frameMap`. Session-only, never persisted.
  const [frameSync, setFrameSync] = useState<FrameSyncState>(INITIAL_FRAME_SYNC_STATE);
  const handleDiffScopeSynced = useCallback((reportPath: string | null, at: number | null) => {
    setFrameSync((current) => applyDiffScopeSyncToFrame(current, currentProjectPathRef.current, reportPath, at));
  }, []);
  const openFolderButtonRef = useRef<HTMLButtonElement | null>(null);

  /**
   * P0-2b: Health Audit Mode renders a cluster-card grid instead of the
   * canvas, so a Path Trace submitted there has nowhere to draw its route
   * (FR-10). `CodeMap` calls this on submit; search itself stays reachable in
   * every mode, only the surface the result lands on moves. Nothing else may
   * call it — this is not a general "set the mode" escape hatch for the child,
   * which would put shell state back in two owners.
   */
  const handleRequestCodeMapMode = useCallback(() => {
    setMode('codeMap');
  }, []);
  useEffect(() => {
    currentProjectPathRef.current = currentProjectPath;
  }, [currentProjectPath]);

  // P4-4i: on a project open, read its saved section and its persisted
  // allowlist (one round trip) before `CodeMap` mounts. A valid section is
  // restored quietly — not through a Section bar activation: nothing is on
  // screen to switch from, so there is no loading/result announcement, no
  // PR Review diff to carry, and never a pending cross-section focus. A
  // stale one opens in `all` silently and is cleared. A superseded read
  // (another open, or Close) is dropped.
  useEffect(() => {
    const requestId = sectionRestoreRequests.begin();
    if (currentProjectPath === null) {
      return;
    }
    const projectPath = currentProjectPath;
    void loadSavedSection(
      projectPath,
      (path) => window.driller.getActiveSection(path),
      (path) => window.driller.getProjectScope(path),
    ).then((read) => {
      if (!sectionRestoreRequests.isLatest(requestId) || currentProjectPathRef.current !== projectPath) {
        return;
      }
      savedSectionRef.current = read.section;
      launchSectionRef.current = read.section;
      if (read.clear) {
        void rememberSection(projectPath, null, (path, value) => window.driller.setActiveSection(path, value));
      }
      commitSectionShell(restoredSectionShell(read.section));
      setPendingSectionFocus(null);
      setSectionRestore({ projectPath, requestId });
    }).catch((error: unknown) => {
      // Review round 1: `loadSavedSection` never rejects, but should anything
      // above throw, the project still opens (in `all`) — `CodeMap` must
      // always mount.
      console.warn('App: could not restore the remembered section.', error);
      if (sectionRestoreRequests.isLatest(requestId) && currentProjectPathRef.current === projectPath) {
        savedSectionRef.current = null;
        launchSectionRef.current = null;
        commitSectionShell(INITIAL_SECTION_SHELL_STATE);
        setSectionRestore({ projectPath, requestId });
      }
    });
  }, [currentProjectPath, sectionRestoreRequests, commitSectionShell]);

  useEffect(() => {
    let cancelled = false;
    window.driller
      .listRecentProjects()
      .then((projects) => {
        if (!cancelled) {
          setRecentProjects(projects);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRecentProjects([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Story 1.6 (Phase 2): fetched once on mount, and again whenever Settings
  // closes (its own `onClose` below) — the only place `activeBackend`/
  // `hasCloudKey` can change during a session. A failed fetch leaves
  // `backendConfig` at `null` rather than throwing; the derived booleans
  // below already treat `null` as "nothing to warn about yet" (same
  // conservative default a not-yet-loaded `modelStatus` gets).
  //
  // P0-4: `backendConfigRequestRef` sequences overlapping fetches (the one on
  // mount and the one on Settings close can resolve out of order) so only
  // the latest request's reply is applied.
  const backendConfigRequestRef = useRef(0);
  const refetchBackendConfig = useCallback(() => {
    backendConfigRequestRef.current += 1;
    const request = backendConfigRequestRef.current;
    window.driller
      .getBackendConfig()
      .then((config) => {
        if (request !== backendConfigRequestRef.current) {
          return;
        }
        setBackendConfig(config);
      })
      .catch(() => {
        // No explicit error surface for this — `noSummaryBackendAvailable`/
        // `cloudSelectedNoKey` simply stay false (via the `null` fallback in
        // their derivation below) rather than showing a wrong/stale notice.
      });
  }, []);

  // P0-4: Settings reports each backend switch main actually relayed (never a
  // net before/after diff, which a local→cloud→local round trip nets to
  // "unchanged" although the Graph Service cleared summaries twice). A
  // loaded map is refetched through P0-3's `dataVersion` path so the human
  // sees the cleared (`pending`) state, same as `lookup_node`.
  const handleBackendSwitched = useCallback(() => {
    // W-037: a new key or backend — the rejection was about the old one.
    setCloudKeyRejectedFor(null);
    commitSessionMap(applyBackendSwitchedToSessionMap(sessionMapRef.current));
    // P5-c review round 1: the model badge follows the backend at once
    // (hidden under Cloud), not only when Settings closes.
    refetchBackendConfig();
  }, [commitSessionMap, refetchBackendConfig]);

  // P2-1: Settings reports each scope save main handed to the running Graph
  // Service. The scope is a query-time filter, so the loaded map is refetched
  // through the same `dataVersion` path — no re-index, no `indexing` status.
  //
  // P4-4i: a selected section the saved allowlist no longer offers (or one
  // left with fewer than 2 entries) falls back to `all` first, and that is
  // saved — so the refetch asks for `all`.
  const handleProjectScopeApplied = useCallback(
    (includedPaths: readonly string[]) => {
      const before = sectionShellRef.current;
      transitionSectionShell((current) => applyScopeSavedToSectionShell(current, includedPaths));
      if (sectionShellRef.current !== before) {
        launchSectionRef.current = null;
        setPendingSectionFocus(null);
      }
      commitSessionMap(applyProjectScopeAppliedToSessionMap(sessionMapRef.current));
    },
    [commitSessionMap, transitionSectionShell],
  );

  useEffect(() => {
    refetchBackendConfig();
  }, [refetchBackendConfig]);

  useEffect(() => {
    const unsubscribe = window.driller.onGraphServiceStatus((status) => {
      // A status correlated to a project (indexing/indexed/an index-attempt
      // error) that isn't the one currently open is stale — e.g. a prior
      // project's attempt resolving after the user has already moved on to
      // another one. Discard it rather than showing project B's screen
      // with project A's counts or error (review round 1's concurrency bug).
      if (!isStatusForCurrentProject(status, currentProjectPathRef.current)) {
        return;
      }
      setGraphServiceStatus(status);
      setHeadMoveNotice((current) => nextHeadMoveNotice(current, status));
      const next = applyStatusToSessionMap(sessionMapRef.current, status);
      if (next !== sessionMapRef.current) {
        commitSessionMap(next);
        // A fresh index means any earlier Retry failure is resolved — don't
        // leave its error on the now-live map.
        setNotice((current) => (current?.kind === 'error' ? null : current));
      }
    });
    return unsubscribe;
  }, [commitSessionMap]);

  useEffect(() => {
    const unsubscribe = window.driller.onModelStatus((status) => {
      setModelStatus(status);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const unsubscribe = window.driller.onMcpServerStatus((message) => {
      setMcpServerStatus(message);
    });
    return unsubscribe;
  }, []);

  // W-037: the project a run was refused for because Anthropic rejected the
  // saved cloud key — `null` when none was. Cleared when Settings reports a
  // backend or key change (`handleBackendSwitched`); the next run reports
  // again if the new key is refused too.
  const [cloudKeyRejectedFor, setCloudKeyRejectedFor] = useState<string | null>(null);
  useEffect(() => {
    const unsubscribe = window.driller.onCloudKeyRejected((message) => {
      setCloudKeyRejectedFor(message.path);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const unsubscribe = window.driller.onHardwareAdvisory((message) => {
      // Additive, not replace: a second, different-reason advisory this
      // session must not clobber a still-relevant earlier one (Boundaries &
      // Constraints: both reasons can be independently true).
      setHardwareAdvisories((current) => {
        if (current.has(message.reason)) {
          return current;
        }
        const next = new Set(current);
        next.add(message.reason);
        return next;
      });
    });
    return unsubscribe;
  }, []);

  const applyOpenResult = useCallback((result: ProjectOpenResult) => {
    // Any outcome here (review finding, Low — not just 'opened') is a
    // transition away from whatever project/attempt the current
    // `hardwareAdvisories` belonged to: a stale advisory must not survive a
    // not-a-git-repo/error/cancelled result any more than it should survive
    // opening a genuinely new project. The Graph Service subprocess posts a
    // fresh advisory of its own for a newly-opened project if/when it's
    // actually warranted again.
    setHardwareAdvisories(new Set());
    setHeadMoveNotice(null);
    switch (result.status) {
      case 'opened':
        setNotice(null);
        // Story 3.1 (Phase 2, Always): a fresh project open always resets
        // `mode` away from whatever a previous project left it in, never
        // silently carrying over a previous project's PR Review state —
        // `CodeMap.tsx`'s own `projectPath`-keyed reset effect clears the
        // base-ref input/diff-scope result the moment `currentProjectPath`
        // below actually changes, but `mode` itself is App.tsx's own shell
        // state (Design Notes), so it's reset here too. Story 4.1: which of
        // `'codeMap'`/`'healthAudit'` it resets to is decided by the
        // first-open check just below — no longer unconditionally
        // `'codeMap'`.
        //
        // Review finding (Edge Case Hunter): guarded on the path actually
        // differing — `resolveOpenedFolder` (main process) has no
        // already-open dedup of its own, so re-selecting the SAME
        // already-open project (the folder picker, or re-clicking its own
        // Recent Projects entry) reaches this same `'opened'` case with an
        // unchanged path. Without this guard, that action would silently
        // discard an in-progress PR Review Mode session even though nothing
        // about the project actually changed — checked against
        // `openProjectPathRef` before it's overwritten just below (P4-4i
        // review round 1: not `currentProjectPathRef`, which
        // `handleOpenRecent` sets before this runs).
        //
        // Story 4.1 (UX-DR32): composed with the same guard — a genuinely
        // new open lands on Health Audit Mode by default when this is the
        // very first time this installation has ever opened this path,
        // Code Map Mode otherwise. "First-ever open" is a Recent-Projects-
        // list proxy (Design Notes: no backend "has this project been
        // indexed before" signal exists) — `recentProjects` here is the
        // closed-over snapshot from the render this callback was last
        // created in, i.e. the state as loaded BEFORE this open, never a
        // post-open one (which would always already contain the
        // just-opened project via the `setRecentProjects` call below).
        //
        // Review finding (High, confirmed by 3 independent reviewers): the
        // OS folder picker has no dependency on `listRecentProjects()`
        // having resolved, so a project can be opened while `recentProjects`
        // is still `null`. Treating `null` as "empty" would misclassify a
        // well-known returning project as first-ever-open. Flipped to the
        // safer assumption instead — `recentProjects === null` reads as
        // "already known" (`true`), never as "first-ever open": the cost is
        // a brand-new install's genuine first open occasionally racing into
        // `'codeMap'` instead of `'healthAudit'` (a one-time cosmetic miss),
        // which is a far lower-stakes failure than surprising a returning
        // user with an unfamiliar mode.
        //
        // Review finding (Medium, confirmed by 2 independent reviewers):
        // `RecentProject.path` is stored raw/unnormalized, so a raw `===`
        // comparison would treat differently-cased or trailing-separator
        // path variants (common on case-insensitive filesystems) as
        // distinct paths — the exact bug class `settings.ts`'s
        // `recordProjectOpened` already patches via its own
        // `normalizePathForComparison`. Mirrored here as
        // `normalizePathForComparisonLocal` (see its own doc comment for why
        // this can't just import that function) and applied to both sides.
        if (isDifferentProjectOpen(openProjectPathRef.current, result.project.path)) {
          // W-085: main says whether this is a first-ever open, judged against
          // every project it has opened — the Recent list keeps only ten, so a
          // well-worn project that fell off it read as new. The list is the
          // fallback only when main does not say.
          const normalizedNewPath = normalizePathForComparisonLocal(result.project.path);
          const wasAlreadyInRecentProjects =
            recentProjects === null
              ? true
              : recentProjects.some(
                  (project) => normalizePathForComparisonLocal(project.path) === normalizedNewPath,
                );
          const firstOpen = result.firstOpen ?? !wasAlreadyInRecentProjects;
          setMode(firstOpen ? 'healthAudit' : 'codeMap');
          commitSectionShell(INITIAL_SECTION_SHELL_STATE);
          setPendingSectionFocus(null);
        }
        // P2-3: the previous project's map state never labels this one (a
        // no-op when the same project is re-selected).
        setFrameMap((current) => applyProjectOpenedToFrame(current, result.project.path));
        setFrameSync((current) => applyProjectOpenedToFrameSync(current, result.project.path));
        // Synchronous, not just via the ref-sync effect below: a status
        // push for this project (main sends the index-start request as
        // part of producing this very result) could in principle reach
        // this window before React has re-rendered and run that effect.
        currentProjectPathRef.current = result.project.path;
        openProjectPathRef.current = result.project.path;
        setCurrentProjectPath(result.project.path);
        // P0-3: a map loaded for a different project never survives a switch
        // — but an `indexed` for the NEW project that landed before this
        // result (`handleOpenRecent` sets the ref optimistically) does. See
        // `applyProjectOpenedToSessionMap`.
        commitSessionMap(applyProjectOpenedToSessionMap(sessionMapRef.current, result.project.path));
        setRecentProjects((current) => {
          const withoutDuplicate = (current ?? []).filter(
            (p) => p.path !== result.project.path,
          );
          return [result.project, ...withoutDuplicate];
        });
        break;
      case 'not-a-git-repo':
        setNotice({ kind: 'not-a-git-repo', path: result.path });
        break;
      case 'error':
        setNotice({ kind: 'error', message: result.message });
        break;
      case 'cancelled':
        // The user backed out of the folder picker — clear any stale notice
        // from a previous attempt so it doesn't linger on screen.
        setNotice(null);
        break;
    }
    // `recentProjects` is a real dependency (Story 4.1): the first-open
    // check above reads it, and it must be the value from the render this
    // closure was created in — not a stale one frozen at mount, which would
    // permanently read as "always empty" and misclassify every open after
    // the first as a first-ever open.
  }, [recentProjects, commitSessionMap, commitSectionShell]);

  const reportUnexpectedError = useCallback((error: unknown) => {
    setNotice({
      kind: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }, []);

  // W-011: bumped by Close project. An open started before a Close has its
  // reply dropped: main handled that open and then the close, in order, so it
  // has no project open, and the window must not re-open one behind the
  // engineer's back.
  const closeCountRef = useRef(0);

  const handleOpenFolder = useCallback(async () => {
    setIsOpening(true);
    const closesBefore = closeCountRef.current;
    try {
      const result = await window.driller.openFolder();
      if (closeCountRef.current !== closesBefore) {
        return;
      }
      applyOpenResult(result);
    } catch (error) {
      // NFR4: no silent failure states — a rejected IPC call surfaces here
      // rather than becoming an unhandled promise rejection.
      reportUnexpectedError(error);
    } finally {
      setIsOpening(false);
    }
  }, [applyOpenResult, reportUnexpectedError]);

  // P2-9: File ▸ Open Folder… (Cmd/Ctrl+O) runs the same flow as the Open a
  // folder button, on the landing screen only — the not-a-git-repo and error
  // notices it can produce render only there. It's ignored while a project is
  // open, while a modal is open, or while an open is already in flight
  // (the handler's own flag for menu-started opens, `isOpening` for
  // button-started ones). The refs are synced in an effect, never during
  // render, so the subscription registers once.
  const menuOpenBlockedRef = useRef(false);
  const handleOpenFolderRef = useRef(handleOpenFolder);
  useEffect(() => {
    menuOpenBlockedRef.current = isOpening || currentProjectPath !== null;
    handleOpenFolderRef.current = handleOpenFolder;
  }, [isOpening, currentProjectPath, handleOpenFolder]);
  useEffect(() => {
    const handleMenuOpenFolder = createMenuOpenFolderHandler({
      isBlocked: () => menuOpenBlockedRef.current || openModalLayers().length > 0,
      open: () => handleOpenFolderRef.current(),
    });
    const unsubscribe = window.driller.onMenuOpenFolder(() => {
      void handleMenuOpenFolder();
    });
    return unsubscribe;
  }, []);

  const handleOpenRecent = useCallback(
    async (path: string) => {
      setIsOpening(true);
      // Set optimistically, synchronously, and before the IPC round-trip:
      // main sends the graph service its index-start request as part of
      // handling this same call, and that subprocess's first 'indexing'
      // push could in principle reach this window before this function's
      // own `await` resolves. Setting the ref immediately (the known
      // target path, not just on the eventual 'opened' result) keeps the
      // status-correlation filter above from discarding that legitimate,
      // freshly-arrived status as if it belonged to a stale/previous project.
      currentProjectPathRef.current = path;
      const closesBefore = closeCountRef.current;
      try {
        const result = await window.driller.openRecentProject(path);
        if (closeCountRef.current !== closesBefore) {
          return;
        }
        applyOpenResult(result);
      } catch (error) {
        reportUnexpectedError(error);
      } finally {
        setIsOpening(false);
      }
    },
    [applyOpenResult, reportUnexpectedError],
  );

  /**
   * The Graph Service Retry: restarts the subprocess if it died and re-sends
   * the index request (`restartGraphService()`, no force). Resolves whether
   * the restart went out; a rejection is reported to the error notice.
   * P2-5: shared by the degraded-session/footer Retry and the empty map's
   * Re-index, which uses the result to end its pending state.
   */
  const restartGraphServiceForRetry = useCallback((): Promise<boolean> => {
    // A restart respawns the Graph Service subprocess with fresh module
    // state (review finding, Medium) — any advisory shown before Retry
    // belonged to the pre-restart session and must not linger on screen
    // through it, matching `applyOpenResult`'s own "any transition away"
    // clearing. The fresh subprocess re-posts an advisory of its own, for
    // the current project, if/when the condition is still actually true.
    setHardwareAdvisories(new Set());
    // P0-3: a previous Retry's failure is superseded by this attempt. Only an
    // `error` notice — e.g. a `not-a-git-repo` one is unrelated and stays.
    setNotice((current) => (current?.kind === 'error' ? null : current));
    return window.driller.restartGraphService().then(
      (result) => result.ok,
      (error: unknown) => {
        reportUnexpectedError(error);
        return false;
      },
    );
  }, [reportUnexpectedError]);

  const handleRetryGraphService = useCallback(() => {
    void restartGraphServiceForRetry();
  }, [restartGraphServiceForRetry]);

  /**
   * P1-3: the model-status footer's Retry — retries only the local-model
   * download/verify in the running Graph Service. Deliberately NOT
   * `handleRetryGraphService`: that restarts the subprocess and re-indexes
   * the whole repository, a multi-minute cost a model retry must never pay.
   * Progress arrives via the existing `onModelStatus` stream; an `ok: false`
   * (e.g. "Graph Service is not running.") or a rejection surfaces through
   * the same error notice every other failed IPC call uses.
   */
  const handleRetryLocalModel = useCallback(() => {
    setNotice((current) => (current?.kind === 'error' ? null : current));
    window.driller
      .retryLocalModel()
      .then((result) => {
        if (!result.ok) {
          reportUnexpectedError(new Error(result.message ?? 'The model retry could not be started.'));
        }
      })
      .catch(reportUnexpectedError);
  }, [reportUnexpectedError]);

  /**
   * P0-3: Close project — the route back to Recent Projects now that the map
   * no longer unmounts on its own. Clearing the ref synchronously is what
   * makes any later status for the closed project inert: the correlation
   * filter in the status subscription drops every path-correlated status
   * that doesn't match the (now `null`) current project. Path-less
   * (subprocess-level) statuses still arrive, but their footer only renders
   * while a project is current or opening. See
   * `applyProjectClosedToSessionMap` for why reopening waits for a fresh
   * `indexed`.
   */
  const handleCloseProject = useCallback(() => {
    // W-032: Close used to stop here, in the renderer. main went on treating
    // the project as open and the Graph Service went on generating for it.
    // Fire-and-forget: the view has closed whatever main answers, so a
    // rejection is logged, never surfaced as a failed Close.
    closeCountRef.current += 1;
    window.driller.closeProject().catch((error: unknown) => {
      console.error('Failed to tell main the project was closed.', error instanceof Error ? error.message : String(error));
    });
    currentProjectPathRef.current = null;
    openProjectPathRef.current = null;
    setCurrentProjectPath(null);
    commitSessionMap(applyProjectClosedToSessionMap(sessionMapRef.current));
    setFrameMap(applyProjectClosedToFrame);
    setFrameSync(applyProjectClosedToFrameSync);
    setGraphServiceStatus(null);
    setNotice(null);
    setHeadMoveNotice(null);
    setHardwareAdvisories(new Set());
    // P2-2: with no project open the (disabled) switcher shows Code Map, not
    // the closed project's mode; the first-open rule picks again on open.
    setMode('codeMap');
    commitSectionShell(INITIAL_SECTION_SHELL_STATE);
    setPendingSectionFocus(null);
    focusOpenFolderAfterCloseRef.current = true;
  }, [commitSessionMap, commitSectionShell]);

  // P5-a review round 1: once its re-index has ended, the checkout-moved
  // notice goes on the next user action (a pointer press or a key). The press
  // clears it when it ENDS (`pointerup`), not when it starts: removing the
  // notice row on `pointerdown` moved everything below it up mid-press, so
  // the release landed on another element and the press never became a
  // click (live pass 2026-10-19: "Compute diff scope" did nothing).
  // W-004: whether the map on screen still lags the latest `indexed`.
  const mapLagsIndex = mapShowsPreviousIndex(frameMapFor(frameMap, currentProjectPath), sessionMap.dataVersion);
  // W-059: a "re-indexed; compute the diff again" notice waits for the map
  // to catch up, as Compute does — and is not cleared while it waits.
  const shownHeadMove = shownHeadMoveNotice(headMoveNotice, mapLagsIndex);
  const headMoveNoticeClears = headMoveNoticeClearsOnUserAction(shownHeadMove);
  useEffect(() => {
    if (!headMoveNoticeClears) {
      return undefined;
    }
    const clear = () => setHeadMoveNotice(null);
    window.addEventListener('pointerup', clear, true);
    window.addEventListener('keydown', clear, true);
    return () => {
      window.removeEventListener('pointerup', clear, true);
      window.removeEventListener('keydown', clear, true);
    };
  }, [headMoveNoticeClears]);

  // P2-3: the window title follows the titlebar.
  const title = deriveTitle({ currentProjectPath });
  useEffect(() => {
    document.title = title;
  }, [title]);

  // P0-3: after Close, the button that had focus is gone — hand focus to
  // "Open a folder", the first control of the Recent Projects screen.
  useEffect(() => {
    if (currentProjectPath === null && focusOpenFolderAfterCloseRef.current) {
      focusOpenFolderAfterCloseRef.current = false;
      openFolderButtonRef.current?.focus();
    }
  }, [currentProjectPath]);

  /**
   * The MCP-status footer's own Retry handler (Story 5.2, review finding,
   * Critical) — deliberately NOT `handleRetryGraphService` above. That
   * handler's default `restartGraphService()` call no-ops whenever the
   * subprocess is still alive (`spawnGraphService`'s own guard), which it
   * always is at the moment an `'unavailable'` McpServerStatusMessage is
   * shown: the MCP listener is just a sub-component of an otherwise-healthy
   * subprocess, so that status is, by construction, posted from a subprocess
   * that hasn't died. `restartGraphService(true)` forces an actual respawn
   * instead. Clears `mcpServerStatus` immediately (mirrors
   * `handleRetryGraphService`'s own `setHardwareAdvisories(new Set())`
   * clear-before-retry, for the identical reason: a stale banner from the
   * pre-restart subprocess must not linger on screen through it) — the fresh
   * subprocess posts its own status once its own listener bind/error path
   * runs again.
   */
  const handleRetryMcpServer = useCallback(() => {
    setMcpServerStatus(null);
    window.driller.restartGraphService(true).catch(reportUnexpectedError);
  }, [reportUnexpectedError]);

  // Review finding (Edge Case Hunter, major): Settings' own request-id-ref
  // resets every time it remounts (e.g. across a project switch), so it
  // can't order replies for App.tsx's benefit — two overlapping
  // `runPrBotIngestion` calls for the SAME bot from two different Settings
  // sessions (start one, switch projects, start another before the first
  // resolves) could resolve out of order and leave this state reflecting
  // the OLDER reply. Tracks the `requestedAt` (wall-clock, never resets)
  // of the last reply actually applied per bot, so an out-of-order stale
  // reply can be detected and ignored regardless of Settings' own
  // mount/unmount history.
  const lastAppliedIngestionAt = useRef<Record<PrBotId, number>>({ codeRabbit: 0, qodo: 0 });

  /**
   * Passed to `<Settings onIngestionResult>` (Story 2.3, Phase 4) — fired
   * on every settled `runPrBotIngestion` result Settings observes (Settings'
   * own `handleRunIngestion`), regardless of whether Settings' own local
   * request-id-ref treats that particular reply as stale: whether a bot's
   * CLI is actually on PATH is real, current, machine-level information
   * this notice needs to reflect either way. Adds `bot` to
   * `prBotToolNotFound` on `'tool-not-found'`; removes it on every other
   * status (Boundaries & Constraints: "cleared once that bot's next
   * ingestion attempt returns anything other than 'tool-not-found'") — an
   * `'ok'`/`'no-base-ref-resolvable'`/`'error'` result all equally prove the
   * tool itself was found and ran, so all three clear it the same way.
   *
   * Discards a reply older than the last one already applied for this bot
   * (`requestedAt < lastAppliedIngestionAt.current[bot]`) — see
   * `lastAppliedIngestionAt`'s own doc comment for why this can't be Settings'
   * own request-id-ref.
   */
  const handleIngestionResult = useCallback((bot: PrBotId, result: PrBotIngestionResult, requestedAt: number) => {
    if (requestedAt < lastAppliedIngestionAt.current[bot]) {
      return;
    }
    lastAppliedIngestionAt.current[bot] = requestedAt;
    setPrBotToolNotFound((current) => {
      const shouldHave = result.status === 'tool-not-found';
      const alreadyHas = current.has(bot);
      if (shouldHave === alreadyHas) {
        return current;
      }
      const next = new Set(current);
      if (shouldHave) {
        next.add(bot);
      } else {
        next.delete(bot);
      }
      return next;
    });
  }, []);

  const isLoadingRecents = recentProjects === null;
  const hasRecentProjects = (recentProjects?.length ?? 0) > 0;
  // Once `indexed`, the Code Map replaces the open-folder/Recent Projects
  // screen as the only landing view (FR3) — never a file-tree/editor-first
  // view. The status badge stays visible, just demoted to a small
  // persistent footer rather than the main content (Code Map task list).
  //
  // P0-3: that switch is now keyed on the map having loaded for the current
  // project (`loadedProjectPath`), not on the live status — see
  // `deriveSessionView`.
  const sessionView = deriveSessionView({
    currentProjectPath,
    loadedProjectPath: sessionMap.loadedProjectPath,
    status: graphServiceStatus,
    // W-004: `indexed` alone does not mean the map on screen reflects it —
    // `refreshCodeMap` keeps the previous index's data drawn while its own
    // fetch is in flight (P0-3). Until that lands the session stays
    // `refreshing`, which keeps the "the map shows the last completed index"
    // notice up and Graph-Service-backed actions disabled, instead of
    // re-enabling them against a map the service itself would refuse to
    // answer about.
    mapShowsPreviousIndex: mapLagsIndex,
  });

  // P0-3: the Graph Service / model footers belong to a project session. With
  // none current and none opening (e.g. just after Close), a path-less
  // `exited`/`error` would otherwise bring back a footer Retry that restarts
  // the backend for the project the user just closed. `isOpening` keeps a
  // spawn error during an open visible.
  const showServiceFooters = currentProjectPath !== null || isOpening;
  const showMap = sessionView.showMap;
  const graphServiceLive = sessionView.availability === 'live';

  // Story 1.6 (Phase 2): the two new Actionable Notice conditions (Boundaries
  // & Constraints), derived entirely from already-fetched/subscribed state —
  // no new Graph Service message exists for either, by design (the Graph
  // Service just silently skips generation in both cases; see
  // services/graph-service/index.ts's `startSummaryGenerationForProject`).
  //
  // `localUnusable` only ever reflects a genuine reported failure
  // (`modelStatus?.state === 'error'`) — `null`/'downloading'/'verifying'/
  // 'ready' all read as "not (yet) unusable," never a false-positive notice
  // while the local model attempt is still in flight or hasn't been
  // observed yet this session.
  const localUnusable = modelStatus?.state === 'error';
  // P5-c review round 1: never a model badge under Cloud (see `visibleModelStatus`).
  const shownModelStatus = visibleModelStatus(modelStatus, backendConfig?.activeBackend);
  const hasCloudKey = backendConfig?.hasCloudKey ?? false;
  // "cloud selected, no key" — the currently *active* backend is cloud but
  // has no key to generate with, regardless of whether local happens to be
  // usable (Boundaries & Constraints: cloud being selected means the user
  // wants cloud, not a silent local fallback).
  // W-037: a saved key Anthropic rejected is no working key either — the
  // flag keeps its older name. Only this project's report counts.
  const cloudKeyRejected = cloudKeyRejectedFor !== null && cloudKeyRejectedFor === currentProjectPath;
  const cloudSelectedNoKey = backendConfig?.activeBackend === 'cloud' && (!hasCloudKey || cloudKeyRejected);
  // "the local model is unavailable" (the flag keeps its older name) — the
  // backend that would summarize can't: Local is what's selected (or no
  // config was read) and its model failed. W-034: whether a cloud key is
  // saved doesn't matter — the Graph Service never falls back to Cloud on its
  // own, so with a key saved this used to read "Summary pending…" forever.
  // With Cloud selected, Local's state is irrelevant. The more specific
  // `cloudSelectedNoKey` takes priority when both apply (UX-DR17) — resolved
  // here, once, rather than leaving CodeMap to re-derive the same rule.
  const noSummaryBackendAvailable =
    !cloudSelectedNoKey && localUnusable && backendConfig?.activeBackend !== 'cloud';

  // P3-10: the clock the footer's "synced …" age is measured against.
  // Re-read in a layout effect the moment PR Review starts showing a sync
  // time (entering PR Review, or a fresh sync) — React re-renders a layout
  // effect's state update before the browser paints, so a returning view
  // never paints an old age. After that it only ticks while PR Review shows
  // a sync time and the window is visible: each tick is scheduled for the
  // next moment the text can change (`nextSyncAgeTickMs`, at most 60s), and
  // becoming visible again re-reads the clock at once.
  const lastSyncedAt = frameSyncFor(frameSync, currentProjectPath);
  const [syncClock, setSyncClock] = useState(() => Date.now());
  const showsSyncAge = mode === 'prReview' && lastSyncedAt !== null;
  useLayoutEffect(() => {
    if (showsSyncAge) {
      setSyncClock(Date.now());
    }
  }, [showsSyncAge, lastSyncedAt]);
  useEffect(() => {
    if (!showsSyncAge || lastSyncedAt === null) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = undefined;
      if (document.visibilityState === 'hidden') {
        return;
      }
      timer = setTimeout(() => {
        setSyncClock(Date.now());
        schedule();
      }, nextSyncAgeTickMs(Date.now() - lastSyncedAt));
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setSyncClock(Date.now());
      }
      schedule();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    schedule();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [showsSyncAge, lastSyncedAt]);

  // P2-3: the one frame's text — all rules live in appFrame.ts.
  const footerBar = deriveFooterBar({
    currentProjectPath,
    isOpening,
    availability: footerAvailability(graphServiceStatus, currentProjectPath),
    map: frameMapFor(frameMap, currentProjectPath),
    mode,
    lastSyncedAt,
    now: syncClock,
  });
  const footerBarRightTooltip = footerBarRightTitle({ currentProjectPath, mode, lastSyncedAt });

  // P4-4 phase 1c: the Section bar is drawn from the last ready map's reply
  // (its applied scope and per-section counts), never the persisted setting.
  const sectionBarSource = frameSectionBarFor(frameMap, currentProjectPath);
  const sectionBarShown = showMap && sectionBarSource !== null && showSectionBar(sectionBarSource.appliedScope);
  // P4-4d review round 1: while the bar is shown, the map region is the
  // tabpanel the tabs control, labelled by the selected tab.
  const sectionPanelLabelledBy = sectionBarShown ? selectedSectionTabId(sectionBarSource.sections, section) : undefined;
  const handleSectionChange = useCallback((next: string | null) => {
    launchSectionRef.current = null;
    transitionSectionShell((current) => applySectionActivated(current, next));
    setPendingSectionFocus(null);
  }, [transitionSectionShell]);
  // P4-4 phase 3b: a switch asked for by `CodeMap` — PR Review's "changed
  // elsewhere" line, or Node detail's "Calls into other sections" with the
  // callee to select. The Section bar's own switch path: the same section
  // shell transition (full reset in `CodeMap`, the loading and result
  // announcements), plus the pending focus.
  const handleSwitchSection = useCallback((next: string, focusNodeId?: string) => {
    launchSectionRef.current = null;
    transitionSectionShell((current) => applySectionActivated(current, next));
    setPendingSectionFocus(pendingFocusForSwitch(next, focusNodeId));
  }, [transitionSectionShell]);
  const handlePendingFocusConsumed = useCallback(() => {
    setPendingSectionFocus(null);
  }, []);
  // P4-4 phase 3b: the footer's cross-section line — only for the ready
  // section map on screen (never `all`), from its reply's own counts.
  // Review round 1: held through a pending switch or a reload
  // (`nextFooterCrossSectionLine`), so it is announced only when its text
  // really changes — the "adjust state while rendering" pattern.
  const [crossSectionLine, setCrossSectionLine] = useState<string | null>(null);
  const nextCrossSectionLine = showMap
    ? nextFooterCrossSectionLine(crossSectionLine, frameMapFor(frameMap, currentProjectPath), sectionShell.pending)
    : null;
  if (nextCrossSectionLine !== crossSectionLine) {
    setCrossSectionLine(nextCrossSectionLine);
  }
  // P4-4 phase 1c: a reply said the selected section left the allowlist —
  // back to `all`, announced as status text (never an error notice); the
  // section change reloads the map. Wired to `CodeMap`'s fetch, Path Trace,
  // diff scope and Blast Radius expansion alike.
  //
  // P4-4i: the persisted value is cleared too. On the launch path (the
  // restored section, rejected before its first map landed) the fallback is
  // silent — AD-5: a stale saved section never produces a notice.
  const handleUnknownSection = useCallback((gone: string) => {
    const silent = launchSectionRef.current === gone;
    launchSectionRef.current = null;
    transitionSectionShell((current) => applyUnknownSection(current, gone, silent));
    // Review round 1: a pending cross-section focus goes with the section.
    setPendingSectionFocus(null);
  }, [transitionSectionShell]);

  return (
    // P2-3: one frame on both screens — titlebar, a body (the landing column
    // or the map), the existing status footers, then the footer bar. Only the
    // body scrolls.
    <main className="app">
      <header className="app__header">
        <div className="app__header-text">
          <h1 className="app__title">{title}</h1>
        </div>
        {/* Story 3.1 (Phase 2): the mode switcher — always visible in the
            header, enabled once a project is open (see `ModeSwitcher.tsx`). */}
        <ModeSwitcher mode={mode} enabled={modeSwitcherEnabled({ currentProjectPath })} onChange={setMode} />
        {/* P0-3: reachable whenever a project is open — including while it
            is still indexing on the pre-load screen — and the only route back
            to Recent Projects once its map has loaded. */}
        {currentProjectPath !== null && (
          <button
            type="button"
            className="app__close-project-button"
            onClick={handleCloseProject}
            title="Close this project and return to Recent Projects"
          >
            Close project
          </button>
        )}
        <button
          type="button"
          className="app__settings-button"
          onClick={() => {
            setSettingsFocusProjectScope(false);
            setIsSettingsOpen(true);
          }}
          aria-label="Settings"
          title="Settings"
        >
          <span aria-hidden="true">⚙</span>
        </button>
      </header>

      {/* P4-4 phase 1c: the Section bar — only with a ready map whose applied
          scope has 2 or more entries. */}
      {sectionBarShown && (
        // P4-4d review round 1: a switch is only offered while the session
        // is live — otherwise it would throw away the last completed map.
        <SectionBar
          sections={sectionBarSource.sections}
          section={section}
          enabled={graphServiceLive}
          onChange={handleSectionChange}
        />
      )}
      {/* P4-4 phase 1c: the one region that announces a section switch (or
          the fallback to `all`) — always mounted, since a live region only
          reliably announces a change it already existed for. */}
      <p className="visually-hidden" role="status">
        {sectionShell.announcement}
      </p>

      {!showMap && (
        <div className="app__body">
          <div className="app__column">
            <p className="app__subtitle">A browsable, honestly-indexed Code Map for a local codebase.</p>
            <section className="open-folder" aria-label="Open a project folder">
              <button
                ref={openFolderButtonRef}
                type="button"
                className="open-folder__button"
                onClick={handleOpenFolder}
                disabled={isOpening}
              >
                {isOpening ? 'Opening…' : 'Open a folder'}
              </button>

              {notice?.kind === 'not-a-git-repo' && (
                // W-177: an alert, not a polite status. It appears as the
                // folder picker closes, and VoiceOver's announcement of the
                // window and button regaining focus talked over a status.
                <ActionableNotice tone="warning" role="alert">
                  <code>{notice.path}</code> is not a git repository. Choose another folder.
                </ActionableNotice>
              )}
              {notice?.kind === 'error' && (
                <ActionableNotice tone="error" role="alert">
                  {notice.message}
                </ActionableNotice>
              )}
            </section>

            {!isLoadingRecents && hasRecentProjects && (
              <section className="recent-projects" aria-label="Recent projects">
                <h2 className="recent-projects__heading">Recent Projects</h2>
                <ul className="recent-projects__list">
                  {recentProjects!.map((project) => (
                    <li key={project.path} className="recent-projects__item">
                      <button
                        type="button"
                        className="recent-projects__open"
                        onClick={() => handleOpenRecent(project.path)}
                        disabled={isOpening}
                      >
                        <span className="recent-projects__name">{project.name}</span>
                        <span className="recent-projects__path"><code>{project.path}</code></span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}

      {showMap && (
        <div className="app__body app__body--map">
          {/* P0-3: the map-level Actionable Notice (icon + one sentence + at
              most one action) whenever the map isn't live — always mounted
              with the map (a live region only reliably announces a change it
              already existed for), empty and collapsed while live.
              "Refreshing" and "degraded" are deliberately different states: a
              normal re-index must not read as a failure. A rejected Retry
              shows here too, since the pre-load screen that used to host it
              isn't on screen. */}
          <div className="session-notice" role="status">
            {sessionView.availability === 'refreshing' && (
              <ActionableNotice tone="progress">
                Re-indexing — the map shows the last completed index until it finishes.
              </ActionableNotice>
            )}
            {sessionView.availability === 'degraded' && (
              // FIX-3: `degradedNoticeRetryShown` — the one predicate the
              // status line's Retry is the complement of.
              <DegradedSessionNotice
                showRetry={degradedNoticeRetryShown(sessionView)}
                onRetry={handleRetryGraphService}
              />
            )}
            {/* No nested `role="alert"` — the enclosing `role="status"` region
                announces it. */}
            {notice?.kind === 'error' && <ActionableNotice tone="error">{notice.message}</ActionableNotice>}
            {/* P5-a review round 1: never a silent reset — why it re-indexed. */}
            {shownHeadMove !== null && (
              <ActionableNotice tone={shownHeadMove.phase === 'failed' ? 'warning' : shownHeadMove.phase === 'reindexing' ? 'progress' : 'info'}>
                {shownHeadMove.text}
              </ActionableNotice>
            )}
          </div>

          <section
            className="app__map"
            id={SECTION_PANEL_ID}
            role={sectionBarShown ? 'tabpanel' : undefined}
            aria-labelledby={sectionPanelLabelledBy}
            aria-label={sectionPanelLabelledBy === undefined ? 'Code Map' : undefined}
          >
            {/* `projectPath` (review finding, Medium) lets CodeMap reject a
                stale `graphService:summaryProgress` message for a project the
                user has since navigated away from — reliably non-null here:
                `showMap` requires `currentProjectPath` to equal the
                non-null `loadedProjectPath` (P0-3). */}
            {/* P4-4i: mounted once the saved section has been read, so the
                first fetch asks for it. */}
            {sectionRestoreSettled(sectionRestore, currentProjectPath, sectionRestoreRequests.isLatest) && (
              <CodeMap
                projectPath={currentProjectPath}
                noSummaryBackendAvailable={noSummaryBackendAvailable}
                cloudSelectedNoKey={cloudSelectedNoKey}
                mode={mode}
                onRequestCodeMapMode={handleRequestCodeMapMode}
                graphServiceAvailable={graphServiceLive}
                dataVersion={sessionMap.dataVersion}
                onMapState={handleMapState}
                onDiffScopeSynced={handleDiffScopeSynced}
                onOpenSettings={handleOpenSettingsForScope}
                onReindex={restartGraphServiceForRetry}
                section={section}
                onUnknownSection={handleUnknownSection}
                onSwitchSection={handleSwitchSection}
                pendingFocusNodeId={pendingFocusNodeIdFor(pendingSectionFocus, section)}
                onPendingFocusConsumed={handlePendingFocusConsumed}
              />
            )}
          </section>
        </div>
      )}

      {showServiceFooters && graphServiceStatus && (
        <footer className="graph-service-status" role="status">
          <GraphServiceStatusBadge
            status={graphServiceStatus}
            mapNodes={mapNodesForStatusLine(frameMapFor(frameMap, currentProjectPath))}
            availability={footerAvailability(graphServiceStatus, currentProjectPath)}
          />
          {/* P0-3: `exited` gets Retry too — it was the one terminal state
              that used to leave the session with no way back. FIX-3: hidden
              while the degraded notice's own "Retry the Graph Service" is on
              screen — both run `handleRetryGraphService`, so one button per
              action (`statusLineRetryVisible`). */}
          {statusLineRetryVisible(sessionView) && (
            <button type="button" className="graph-service-status__retry" onClick={handleRetryGraphService}>
              Retry
            </button>
          )}
        </footer>
      )}

      {showServiceFooters && shownModelStatus && (
        <footer className="model-status" role="status">
          <ModelStatusBadge status={shownModelStatus} />
          {shownModelStatus.state === 'error' && (
            // P1-3: its own model-only retry path — no restart, no
            // re-index, map untouched (see `handleRetryLocalModel`).
            <button type="button" className="model-status__retry" onClick={handleRetryLocalModel}>
              Retry
            </button>
          )}
        </footer>
      )}

      {/* Story 5.2: the MCP listener's own bind/error notice — minimal and
          rendered ONLY in the degraded `'unavailable'` case (Boundaries &
          Constraints: no happy-path "Agent surface OK" badge; the human
          doesn't need a permanent indicator for a healthy background
          surface). Its own `handleRetryMcpServer` (review finding, Critical
          — NOT `handleRetryGraphService`, whose default no-op-if-alive
          behavior would do nothing here) forces an actual subprocess
          respawn via `restartGraphService(true)`. Rendered as a warning
          `ActionableNotice` (P1-7), never `.badge` — a pill sized for short
          labels, not a variable-length sentence — with its Retry named
          "Retry the agent query surface" so it never shares an accessible
          name with the other Retry buttons. */}
      {mcpServerStatus && mcpServerStatus.state === 'unavailable' && (
        <footer className="mcp-server-status" role="status">
          <ActionableNotice
            tone="warning"
            action={
              <button type="button" onClick={handleRetryMcpServer} aria-label="Retry the agent query surface">
                Retry
              </button>
            }
          >
            Agent-Facing Query Surface unavailable: {mcpServerStatus.message}
          </ActionableNotice>
        </footer>
      )}

      {/* Story 1.5 Phase 3: the hardware-adequacy advisory — a real
          Actionable-Notice-shaped element (icon+text, never color-only) near
          the model-status indicator above (Code Map/Design Notes). Still
          purely informational, with no button/action of its own (review
          finding, Low — comment updated for Story 1.6 Phase 2, which
          shipped the real cloud backend this advisory nudges toward):
          `formatHardwareAdvisory` below now correctly says cloud is a real,
          switchable option (Settings) rather than the pre-Phase-2 "isn't
          available yet" wording, but this footer itself still renders no
          button — the nudge only ever points the user at Settings by name,
          it doesn't add a shortcut into it.

          The `role="status"` region itself is always mounted (review
          finding, Low) — unlike `graphServiceStatus`/`modelStatus`'s own
          footers, which only mount once real content exists — because a
          live region reliably announces a change only if it already
          existed in the DOM before that change; mounting it for the first
          time in the same update that adds its first text risks that first
          advisory going unannounced by some screen readers. Empty (no
          advisories yet) renders no `<p>` children and collapses to zero
          visual footprint via `.hardware-advisory:empty` in styles.css,
          so this is invisible, not just empty-of-text, until the first
          advisory actually arrives. */}
      <footer className="hardware-advisory" role="status">
        {/* W-043: information, so the informational style; W-042: and
            dismissible — a later advisory (a new session) shows again. */}
        {[...hardwareAdvisories].map((reason) => (
          <p key={reason} className="hardware-advisory__notice hardware-advisory__notice--info">
            <span aria-hidden="true">☁</span> {formatHardwareAdvisory(reason)}
            <button
              type="button"
              className="hardware-advisory__dismiss"
              onClick={() =>
                setHardwareAdvisories((current) => {
                  const next = new Set(current);
                  next.delete(reason);
                  return next;
                })
              }
            >
              Dismiss<span className="visually-hidden"> this advice</span>
            </button>
          </p>
        ))}
        {/* W-037: the same always-mounted cloud-backend notice region. */}
        {cloudKeyRejected && backendConfig?.activeBackend === 'cloud' && (
          <p className="hardware-advisory__notice">
            <span aria-hidden="true">☁</span> Anthropic rejected the saved Cloud API key — replace it in Settings.
          </p>
        )}
      </footer>

      {/* Story 2.3 (Phase 4): the PR-bot "tool not found" Actionable Notice
          — same always-mounted `role="status"`/collapses-to-nothing-while-
          empty shape as `hardware-advisory` above (this footer's own doc
          comment explains why: a live region only reliably announces a
          change if it already existed in the DOM before that change), one
          `<p>` per `PrBotId` currently in `prBotToolNotFound`. Rendered as
          its own footer, not folded into `hardware-advisory` (Design Notes:
          "not buried inside Settings alone, since it affects what the user
          sees on the map" — this is a distinct condition from the hardware/
          model-backend advisories above, so it gets its own row rather than
          being conflated with either). */}
      <footer className="app__pr-bot-tool-notice" role="status">
        {[...prBotToolNotFound].map((bot) => (
          <p key={bot} className="app__pr-bot-tool-notice-item">
            <span aria-hidden="true">⚠</span> {formatPrBotToolNotFound(bot)}
          </p>
        ))}
      </footer>

      {/* P2-3: the tmux-style status line — facts only (see appFrame.ts).
          Labelled but deliberately not a live region: state changes are
          announced by `session-notice` and the status footers above, and
          re-announcing counts on every refresh would be noise — and so
          would the PR Review sync age re-rendering as it ages (P3-10). */}
      {/* P4-4 phase 3b: the edges a section map drops, per other section and
          direction — text only (the Section bar is right there). Always
          mounted so it is announced politely when its text changes; empty
          (and collapsed by CSS) with no line. */}
      <p className="app__cross-section-line" role="status">
        {nextCrossSectionLine}
      </p>
      <footer className="app__footerbar" aria-label="Status line">
        <span className="app__footerbar-left">{footerBar.left}</span>
        <span className="app__footerbar-right" title={footerBarRightTooltip}>
          {footerBar.right}
        </span>
      </footer>

      {isSettingsOpen && (
        <Settings
          projectPath={currentProjectPath}
          localModelStatus={modelStatus}
          onIngestionResult={handleIngestionResult}
          onBackendSwitched={handleBackendSwitched}
          onProjectScopeApplied={handleProjectScopeApplied}
          focusProjectScope={settingsFocusProjectScope}
          onClose={() => {
            setIsSettingsOpen(false);
            // P2-5: the scope-field focus request belongs to one open only.
            setSettingsFocusProjectScope(false);
            // Story 1.6 (Phase 2): the backend choice/key may have just
            // changed inside Settings — refresh `backendConfig` so
            // `noSummaryBackendAvailable`/`cloudSelectedNoKey` reflect it
            // immediately rather than waiting for some unrelated re-render.
            refetchBackendConfig();
          }}
        />
      )}
    </main>
  );
}

/**
 * Honest, reason-specific advisory text (Boundaries & Constraints: "wording
 * distinguishes the two reasons honestly") — updated for Story 1.6 Phase 2
 * (review finding, Low): the cloud backend is now real and switchable from
 * Settings, so the wording says so, rather than the pre-Phase-2 "isn't
 * available yet." Still purely a nudge, not a literal action: it names
 * where to go (Settings), not a button this component itself renders.
 */
function formatHardwareAdvisory(reason: HardwareAdvisoryMessage['reason']): string {
  switch (reason) {
    case 'constrained-tier':
      return 'This machine may be slow for local summaries — switching to the cloud backend in Settings would likely help.';
    case 'degenerate-results':
      return 'Local summaries are returning empty or slow results — switching to the cloud backend in Settings would likely help.';
    default: {
      // W-114: exhaustive by the `never` check, the same idiom as
      // `backendLabel`/`deriveSessionView`. Unreachable at runtime: main
      // refuses to relay an advisory whose reason this build cannot word
      // (`toRelayableHardwareAdvisory`), so a new `HardwareAdvisoryReason`
      // fails to compile here rather than rendering an empty advisory.
      const unreachable: never = reason;
      throw new Error(`Unknown hardware advisory reason: ${String(unreachable)}`);
    }
  }
}

/** This bot's own display name — matches Settings.tsx's `PR_BOTS` labels verbatim, distinct per bot (Always: "distinct per bot"). */
function prBotDisplayName(bot: PrBotId): string {
  return bot === 'codeRabbit' ? 'CodeRabbit' : 'Qodo';
}

/**
 * The PR-bot "tool not found" notice text (Boundaries & Constraints: "icon +
 * one sentence + install guidance") — names the bot and gives one concrete
 * next action, mirroring `formatHardwareAdvisory`'s own "name the condition,
 * point at the fix" shape but for an actually-missing local CLI rather than
 * a switchable backend choice.
 */
function formatPrBotToolNotFound(bot: PrBotId): string {
  const name = prBotDisplayName(bot);
  // Named per the exact binary/module each adapter actually invokes
  // (coderabbit-adapter.ts's "cr review --base <branch> --agent";
  // qodo-adapter.ts's "python3 -m pr_agent.cli") — honest about which
  // command driller looked for, without asserting an unverified install
  // command of its own (neither adapter's own doc comments confirm one).
  //
  // Review finding (Blind Hunter, minor): no markdown backticks here — this
  // string is interpolated directly into a plain <p> (below), which React
  // renders as a literal text node, not parsed markdown; backticks would
  // show up as literal characters in the UI instead of styled code.
  const cliHint = bot === 'codeRabbit' ? 'the CodeRabbit CLI ("cr")' : "PR-Agent's pr_agent Python package";
  return `${name}'s CLI wasn't found on this machine — install ${cliHint} and make sure it's on PATH, then run ingestion again from Settings.`;
}

/**
 * The Graph Service status line. Its text is `statusLineText`
 * (`statusLine.ts`); this component adds only the badge tone and the ticking
 * elapsed span while indexing. `mapNodes` (FIX-3) is the map-eligible Node
 * count from the same map state the footer bar reports (or `null` before the
 * map has loaded) and `availability` the footer's, which together decide
 * whether the `indexed` line cites "(N on the map)".
 */
function GraphServiceStatusBadge({
  status,
  mapNodes,
  availability,
}: {
  status: GraphServiceStatusMessage;
  mapNodes: number | null;
  availability: SessionAvailability;
}) {
  // Drives the live-ticking elapsed display while `state === 'indexing'`
  // (derived from `status.at`, no new IPC data needed) so a repo that
  // legitimately runs well past the ~3min target-scale budget still shows
  // visible progress rather than an unchanging "Indexing…" that reads as
  // hung. Inert for every other state.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status.state !== 'indexing') {
      return undefined;
    }
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [status.state, status.at]);

  const text = statusLineText(status, mapNodes, availability);
  switch (status.state) {
    case 'starting':
      return <span className="badge badge--pending">{text}</span>;
    case 'indexing': {
      const elapsedMs = now - new Date(status.at).getTime();
      // W-064: past the target the badge says so (outside the ticking span,
      // so it is announced once) and turns to the warning style.
      const longNote = indexingTakingLongNote(elapsedMs);
      return (
        <span className={`badge ${longNote === null ? 'badge--pending' : 'badge--warning'}`}>
          {text}{' '}
          {/*
           * `aria-live="off"` on just this ticking span, nested inside the
           * page's `<footer role="status">` (an implicit `aria-live="polite"`
           * region): without it, a screen reader would re-announce this
           * badge roughly every second for the whole indexing run. The
           * meaningful state transition (this "Indexing…" text later being
           * replaced by "Indexed — …") still happens in the enclosing
           * `polite` region and is still announced once, since it isn't
           * inside this `off` span.
           */}
          <span aria-live="off">({formatElapsedMs(elapsedMs)})</span>
          {longNote !== null && ` — ${longNote}`}
        </span>
      );
    }
    case 'alive':
      return <span className="badge badge--ok">{text}</span>;
    case 'indexed': {
      const gap = status.coverage ? hasCoverageGap(status.coverage) : false;
      return <span className={`badge ${gap ? 'badge--warning' : 'badge--ok'}`}>{text}</span>;
    }
    case 'exited':
      return <span className="badge badge--muted">{text}</span>;
    case 'error':
      return <span className="badge badge--error">{text}</span>;
  }
}

/**
 * "512 B" / "512.0 MB" / "1.2 GB" — bytes formatted for the model-download
 * progress text. Renders raw bytes below the 1KB threshold (review finding:
 * a sub-1KB value — plausible right as a download connection opens, before
 * any real progress has landed — used to render as a misleading "0 KB"
 * rather than something that reads sensibly at that size).
 */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Story 1.5 Phase 1's small, persistent local-model status indicator
 * (Design Notes / Code Map: text only, no Node-card rendering yet — this
 * phase's model-ready signal has no consumer beyond this badge). Mirrors
 * `GraphServiceStatusBadge`'s shape but is otherwise fully independent —
 * the two statuses run in parallel and are never conflated.
 *
 * Accessibility balance (review finding, matching `GraphServiceStatusBadge`'s
 * ticking elapsed-time indicator): the meaningful state transitions
 * (downloading → verifying → ready/error) are plain text, direct children of
 * this badge — never wrapped in `aria-live="off"` — so they're announced by
 * the enclosing `<footer role="status">` (an implicit `aria-live="polite"`
 * region) exactly once per transition, the same as any other status text.
 * Only the fast-changing byte-counter detail is suppressed, and is nested in
 * its *own* `aria-live="off"` span (with `aria-atomic="false"` alongside it,
 * belt-and-suspenders against a `role="status"` ancestor's implicit
 * `aria-atomic="true"` otherwise re-reading this nested span's every tick as
 * part of the ancestor's own atomic announcement) — never suppressing the
 * badge's own state-transition text itself.
 */
function ModelStatusBadge({ status }: { status: ModelStatusMessage }) {
  switch (status.state) {
    case 'downloading': {
      const percent =
        status.totalBytes > 0
          ? Math.min(100, Math.round((status.downloadedBytes / status.totalBytes) * 100))
          : undefined;
      return (
        <span className="badge badge--pending">
          Downloading model…{' '}
          <span aria-live="off" aria-atomic="false">
            ({formatBytes(status.downloadedBytes)} / {formatBytes(status.totalBytes)}
            {percent !== undefined && <> · {percent}%</>})
          </span>
        </span>
      );
    }
    case 'verifying':
      return <span className="badge badge--pending">Verifying model…</span>;
    case 'ready':
      return <span className="badge badge--ok">Model ready</span>;
    case 'error':
      return <span className="badge badge--error">Model unavailable: {status.message}</span>;
  }
}
