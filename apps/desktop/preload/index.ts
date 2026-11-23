/**
 * Preload script — the renderer's only path out (AD-11).
 *
 * Exposes a small, explicitly-typed `window.driller` API via
 * `contextBridge`. Renderer code never sees `ipcRenderer` or any other
 * Node/Electron API directly; every call here is a thin, typed forward to
 * an `ipcMain` handler registered in main/index.ts.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  withoutIpcErrorPrefix,
  IpcChannels,
  type BackendConfig,
  type ClearCloudApiKeyResult,
  type CloudKeyRejectedMessage,
  type BlastRadiusExpansionResult,
  type EntryCandidatesResult,
  type EntryPinUpdateResult,
  type GetCodeMapOptions,
  type CloudBackend,
  type CodeMapResult,
  type DiagnosticLogEntry,
  type DiffScopeCarryResult,
  type DiffScopeResult,
  type DrillerApi,
  type EditorPreference,
  type GraphServiceStatusMessage,
  type HardwareAdvisoryMessage,
  type JetBrainsProducts,
  type UsageLogSummary,
  type LlmJudgmentProgressMessage,
  type McpServerStatusMessage,
  type ModelRetryResult,
  type ModelStatusMessage,
  type OpenInEditorResult,
  type PathTraceResult,
  type PrBotConfig,
  type PrBotId,
  type PrBotIngestionResult,
  type ProjectOpenResult,
  type ProjectScopeConfig,
  type ProjectScopeSaveResult,
  type ReadSourceRangeResult,
  type RecentProject,
  type RegenerateNodeResult,
  type SetCloudApiKeyResult,
  type StalenessProgressMessage,
  type SummaryProgressMessage,
} from '@driller/ipc-contracts';

// P2-9: main waits for `did-finish-load` before sending `menu:openFolder`
// (e.g. a Cmd+O that created the window on macOS), but React's subscribing
// effect can still run after that. This listener is registered before any
// page script runs, and holds one request until a subscriber arrives, so
// it's never dropped.
// W-129: every request crosses here, so Electron's "Error invoking remote
// method '<channel>': Error: …" wrapper comes off once, for every caller —
// never shown to the user in a notice built from `error.message`.
const invoke = withoutIpcErrorPrefix((channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args));

const menuOpenFolderSubscribers = new Set<() => void>();
let menuOpenFolderPending = false;
ipcRenderer.on(IpcChannels.menuOpenFolder, () => {
  if (menuOpenFolderSubscribers.size === 0) {
    menuOpenFolderPending = true;
    return;
  }
  for (const subscriber of menuOpenFolderSubscribers) {
    subscriber();
  }
});

const drillerApi: DrillerApi = {
  openFolder: (): Promise<ProjectOpenResult> =>
    invoke(IpcChannels.projectOpen),

  // W-032: Close project reaches main (it used to stop in the renderer).
  closeProject: (): Promise<void> => invoke(IpcChannels.projectClose),

  openRecentProject: (path: string): Promise<ProjectOpenResult> =>
    invoke(IpcChannels.projectOpenPath, path),

  listRecentProjects: (): Promise<RecentProject[]> =>
    invoke(IpcChannels.projectListRecent),

  restartGraphService: (forceRespawn?: boolean): Promise<{ ok: boolean }> =>
    invoke(IpcChannels.graphServiceRestart, forceRespawn),

  retryLocalModel: (): Promise<ModelRetryResult> =>
    invoke(IpcChannels.modelRetry),

  onGraphServiceStatus: (callback: (status: GraphServiceStatusMessage) => void) => {
    const listener = (_event: IpcRendererEvent, status: GraphServiceStatusMessage) =>
      callback(status);
    ipcRenderer.on(IpcChannels.graphServiceStatus, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.graphServiceStatus, listener);
    };
  },

  onModelStatus: (callback: (status: ModelStatusMessage) => void) => {
    const listener = (_event: IpcRendererEvent, status: ModelStatusMessage) => callback(status);
    ipcRenderer.on(IpcChannels.modelStatus, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.modelStatus, listener);
    };
  },

  onSummaryProgress: (callback: (message: SummaryProgressMessage) => void) => {
    const listener = (_event: IpcRendererEvent, message: SummaryProgressMessage) => callback(message);
    ipcRenderer.on(IpcChannels.summaryProgress, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.summaryProgress, listener);
    };
  },

  // Story 2.2 (Phase 2): forwards batched LLM-judgment generation progress —
  // one-line subscription mirroring `onSummaryProgress` above. No renderer
  // consumer subscribes to this yet (Phase 3's job).
  onLlmJudgmentProgress: (callback: (message: LlmJudgmentProgressMessage) => void) => {
    const listener = (_event: IpcRendererEvent, message: LlmJudgmentProgressMessage) => callback(message);
    ipcRenderer.on(IpcChannels.llmJudgmentProgress, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.llmJudgmentProgress, listener);
    };
  },
  // W-005: the staleness stream, same one-line subscription shape. Consumed
  // by `CodeMap.tsx`, which patches the verdict onto the drawn Node.
  onStalenessProgress: (callback: (message: StalenessProgressMessage) => void) => {
    const listener = (_event: IpcRendererEvent, message: StalenessProgressMessage) => callback(message);
    ipcRenderer.on(IpcChannels.stalenessProgress, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.stalenessProgress, listener);
    };
  },

  // W-037: the cloud key was rejected during a run, same one-line subscription shape.
  onCloudKeyRejected: (callback: (message: CloudKeyRejectedMessage) => void) => {
    const listener = (_event: IpcRendererEvent, message: CloudKeyRejectedMessage) => callback(message);
    ipcRenderer.on(IpcChannels.cloudKeyRejected, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.cloudKeyRejected, listener);
    };
  },

  onHardwareAdvisory: (callback: (message: HardwareAdvisoryMessage) => void) => {
    const listener = (_event: IpcRendererEvent, message: HardwareAdvisoryMessage) => callback(message);
    ipcRenderer.on(IpcChannels.hardwareAdvisory, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.hardwareAdvisory, listener);
    };
  },

  onMcpServerStatus: (callback: (message: McpServerStatusMessage) => void) => {
    const listener = (_event: IpcRendererEvent, message: McpServerStatusMessage) => callback(message);
    ipcRenderer.on(IpcChannels.mcpServerStatus, listener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.mcpServerStatus, listener);
    };
  },

  // P2-9: the menu's Open Folder… (Cmd/Ctrl+O) — no payload. See the
  // buffered listener below for why this isn't a plain `ipcRenderer.on`.
  onMenuOpenFolder: (callback: () => void) => {
    menuOpenFolderSubscribers.add(callback);
    if (menuOpenFolderPending) {
      menuOpenFolderPending = false;
      queueMicrotask(callback);
    }
    return () => {
      menuOpenFolderSubscribers.delete(callback);
    };
  },

  // P4-4 phase 1b: the section is passed only when given, so an omitted one
  // reaches main as no argument at all (the whole scope).
  // P5-b founder decision 2: `{force: true}` (the map's Retry) is passed as a
  // second argument, only when set; every other call is unchanged.
  getCodeMap: (section?: string, options?: GetCodeMapOptions): Promise<CodeMapResult> =>
    options?.force === true
      ? invoke(IpcChannels.codeMapGet, section, { force: true })
      : section === undefined
        ? invoke(IpcChannels.codeMapGet)
        : invoke(IpcChannels.codeMapGet, section),

  readSourceRange: (file: string, startLine: number, endLine: number): Promise<ReadSourceRangeResult> =>
    invoke(IpcChannels.sourceReadRange, file, startLine, endLine),

  openInEditor: (file: string, startLine: number): Promise<OpenInEditorResult> =>
    invoke(IpcChannels.shellOpenInEditor, file, startLine),

  getBackendConfig: (): Promise<BackendConfig> =>
    invoke(IpcChannels.settingsGetBackendConfig),

  setActiveBackend: (backend: CloudBackend): Promise<void> =>
    invoke(IpcChannels.settingsSetActiveBackend, backend),

  setCloudApiKey: (key: string, acknowledgeInsecureStorage?: boolean): Promise<SetCloudApiKeyResult> =>
    invoke(IpcChannels.settingsSetCloudApiKey, key, acknowledgeInsecureStorage),

  clearCloudApiKey: (): Promise<ClearCloudApiKeyResult> => invoke(IpcChannels.settingsClearCloudApiKey),

  getEditorPreference: (): Promise<EditorPreference> =>
    invoke(IpcChannels.settingsGetEditorPreference),

  setEditorPreference: (value: EditorPreference): Promise<void> =>
    invoke(IpcChannels.settingsSetEditorPreference, value),
  getJetBrainsProducts: (): Promise<JetBrainsProducts> => invoke(IpcChannels.settingsGetJetBrainsProducts),
  // W-151: the local, opt-in usage log.
  getUsageLog: (): Promise<UsageLogSummary> => invoke(IpcChannels.usageLogGet),
  setUsageLogEnabled: (enabled: boolean): Promise<UsageLogSummary> => invoke(IpcChannels.usageLogSetEnabled, enabled),
  clearUsageLog: (): Promise<UsageLogSummary> => invoke(IpcChannels.usageLogClear),
  recordReview: (ms: number): Promise<void> => invoke(IpcChannels.usageLogRecordReview, ms),
  setJetBrainsProduct: (scheme: string): Promise<void> =>
    invoke(IpcChannels.settingsSetJetBrainsProduct, scheme),

  getPrBotConfig: (projectPath: string): Promise<PrBotConfig> =>
    invoke(IpcChannels.settingsGetPrBotConfig, projectPath),

  setPrBotEnabled: (projectPath: string, bot: PrBotId, enabled: boolean): Promise<PrBotConfig> =>
    invoke(IpcChannels.settingsSetPrBotEnabled, projectPath, bot, enabled),

  runPrBotIngestion: (projectPath: string, bot: PrBotId): Promise<PrBotIngestionResult> =>
    invoke(IpcChannels.prBotRunIngestion, projectPath, bot),

  getProjectScope: (projectPath: string): Promise<ProjectScopeConfig> =>
    invoke(IpcChannels.settingsGetProjectScope, projectPath),

  setProjectScope: (projectPath: string, includedPaths: string[]): Promise<ProjectScopeSaveResult> =>
    invoke(IpcChannels.settingsSetProjectScope, projectPath, includedPaths),

  // P4-2 phase 3c: the per-project "Show types & modules" canvas toggle.
  getShowFoldedKinds: (projectPath: string): Promise<boolean> =>
    invoke(IpcChannels.settingsGetShowFoldedKinds, projectPath),

  setShowFoldedKinds: (projectPath: string, show: boolean): Promise<boolean> =>
    invoke(IpcChannels.settingsSetShowFoldedKinds, projectPath, show),

  // P4-4i: the last Section bar selection per project.
  getActiveSection: (projectPath: string): Promise<string | null> =>
    invoke(IpcChannels.settingsGetActiveSection, projectPath),

  setActiveSection: (projectPath: string, section: string | null): Promise<string | null> =>
    invoke(IpcChannels.settingsSetActiveSection, projectPath, section),

  // P4-7g (AD-5 "Entry pins").
  getEntryPins: (projectPath: string): Promise<string[]> =>
    invoke(IpcChannels.settingsGetEntryPins, projectPath),

  setEntryPins: (projectPath: string, nodeId: string, pinned: boolean): Promise<EntryPinUpdateResult> =>
    invoke(IpcChannels.settingsSetEntryPins, projectPath, nodeId, pinned),

  regenerateNode: (nodeId: string): Promise<RegenerateNodeResult> =>
    invoke(IpcChannels.nodeRegenerate, nodeId),

  // P4-4 phase 2a: like `getCodeMap`, the section is passed only when
  // given, so an omitted one reaches main exactly as before (no argument).
  // W-147: likewise a `target`; with one, the section slot is always sent
  // (`undefined` when there is none), so main reads it in third place.
  tracePath: (query: string, section?: string, target?: string): Promise<PathTraceResult> =>
    target !== undefined
      ? invoke(IpcChannels.pathTrace, query, section, target)
      : section === undefined
        ? invoke(IpcChannels.pathTrace, query)
        : invoke(IpcChannels.pathTrace, query, section),

  // Review fix: `.catch` here is what actually makes `DrillerApi.
  // logDiagnosticEvent`'s documented "never rejects" contract hold at this
  // boundary — without it, the guarantee only held by accident of the sole
  // current caller (CodeMap.tsx) adding its own `.catch`.
  logDiagnosticEvent: (entry: DiagnosticLogEntry): Promise<void> =>
    invoke(IpcChannels.diagnosticLog, entry).catch(() => undefined),

  computeDiffScope: (projectPath: string, baseRef?: string, section?: string): Promise<DiffScopeResult> =>
    section === undefined
      ? invoke(IpcChannels.diffScopeCompute, projectPath, baseRef)
      : invoke(IpcChannels.diffScopeCompute, projectPath, baseRef, section),

  // W-029 / W-030: frees main's pending slot for this project's diff scope.
  cancelDiffScope: (projectPath: string): Promise<void> =>
    invoke(IpcChannels.diffScopeCancel, projectPath),

  // P4-4 phase 3b: may PR Review's base ref carry over a section switch?
  checkDiffScopeCarry: (
    projectPath: string,
    fromSection: string | null,
    toSection: string | null,
    baseRef: string,
  ): Promise<DiffScopeCarryResult> =>
    invoke(IpcChannels.diffScopeCarry, projectPath, fromSection, toSection, baseRef),
  expandBlastRadius: (projectPath: string, nodeIds: string[], section?: string): Promise<BlastRadiusExpansionResult> =>
    section === undefined
      ? invoke(IpcChannels.blastRadiusExpand, projectPath, nodeIds)
      : invoke(IpcChannels.blastRadiusExpand, projectPath, nodeIds, section),

  // P4-7c: like `expandBlastRadius`, the section is passed only when given.
  listEntryCandidates: (projectPath: string, section?: string): Promise<EntryCandidatesResult> =>
    section === undefined
      ? invoke(IpcChannels.entryCandidatesList, projectPath)
      : invoke(IpcChannels.entryCandidatesList, projectPath, section),
};

contextBridge.exposeInMainWorld('driller', drillerApi);
