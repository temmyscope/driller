/**
 * W-182: architecture tests for the decisions in `docs/arc42.md` §9 that had
 * no structural test yet. AD-13 has `contractHome.test.ts`, AD-4's key hop
 * has the three `key-boundary.test.ts` files, and ESLint keeps `electron`
 * imports out of the renderer (AD-11). This file adds:
 *
 *  1. AD-1 / AD-11 layering: shipped renderer code imports nothing from main,
 *     preload, the Graph Service, `electron` or a Node built-in; `packages/`
 *     import nothing from `apps/` or `services/`; `services/` import nothing
 *     from `apps/`.
 *  2. AD-11, every window: each `new BrowserWindow(…)` (and `BrowserView`,
 *     `WebContentsView`) takes its options from a known builder, whose own
 *     test pins `contextIsolation`, `nodeIntegration` and `sandbox`.
 *  3. AD-12 / AD-17 shell-outs: only an allowlist may import `child_process`
 *     (or the MCP SDK's stdio transport, which spawns).
 *  4. AD-17 writes: in the Graph Service and main, only an allowlist may call
 *     a file-write API, each entry with the reason it never writes into the
 *     user's project.
 *  5. AD-4 / AD-21 dependencies: no `package.json` lists `keytar` or a
 *     telemetry or crash-reporting SDK, and no source uses Electron's own
 *     `crashReporter`, which uploads crash dumps to a server.
 *
 * Each failure names the decision, the offending file:line, and what to do
 * instead. The detectors live in `rules.ts`; the self-checks at the end plant
 * a violation for each rule and watch it fire, so a green run means something.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import type ts from 'typescript';

import {
  abs,
  callsOf,
  callsOutsideAllowlist,
  constructions,
  constructionsOutsideBuilders,
  electronApiUses,
  exportsFunction,
  filesNamed,
  forbiddenDependencies,
  forbiddenImports,
  importersOf,
  importsOutsideAllowlist,
  isInside,
  isNodeBuiltin,
  moduleReferences,
  parseSource,
  rel,
  report,
  resolveInRepo,
  sourceFiles,
  tsconfigFiles,
  type OptionsBuilder,
  type Violation,
  workspacePackages,
} from './rules';

function assertNone(decision: string, violations: readonly Violation[], instead: string): void {
  assert.equal(violations.length, 0, report(decision, violations, instead));
}

function parseAll(files: readonly string[]): ts.SourceFile[] {
  return files.map((file) => parseSource(file));
}

const packages = workspacePackages();

// ---------------------------------------------------------------------------
// 1. AD-1 / AD-11 layering
// ---------------------------------------------------------------------------

/** The renderer's shipped files: exactly what `renderer/tsconfig.json` checks with no Node types (it leaves out tests and `src/test/**`). */
const RENDERER_TSCONFIG = 'apps/desktop/renderer/tsconfig.json';

const RENDERER_DECISION = 'AD-1 / AD-11: renderer code reaches main only through the preload contextBridge API.';
const RENDERER_INSTEAD =
  "call main through `window.driller` (typed in @driller/ipc-contracts); put code both sides need in packages/. The renderer has nodeIntegration off and a sandbox, so a Node or Electron import cannot work there.";

function rendererForbidden(specifier: string, fromFile: string): string | undefined {
  if (specifier === 'electron' || specifier.startsWith('electron/')) return 'Electron API';
  if (isNodeBuiltin(specifier)) return 'a Node built-in';
  const target = resolveInRepo(specifier, fromFile, packages);
  if (target === undefined) return undefined;
  if (isInside(target, abs('apps/desktop/main'))) return 'main-process code';
  if (isInside(target, abs('apps/desktop/preload'))) return 'the preload script';
  if (isInside(target, abs('services'))) return 'the Graph Service';
  return undefined;
}

const PACKAGES_DECISION = 'AD-1: packages/ hold the shared contracts that apps/ and services/ depend on, never the reverse.';
const PACKAGES_INSTEAD = 'move the piece both sides need into packages/, or pass it in from the caller.';

function packagesForbidden(specifier: string, fromFile: string): string | undefined {
  const target = resolveInRepo(specifier, fromFile, packages);
  if (target === undefined) return undefined;
  if (isInside(target, abs('apps'))) return 'an app';
  if (isInside(target, abs('services'))) return 'a service';
  return undefined;
}

const SERVICES_DECISION = 'AD-1: the Graph Service runs in its own utilityProcess and depends on no app code.';
const SERVICES_INSTEAD =
  'exchange it with main over the message port (the graphService:* messages typed in @driller/ipc-contracts), or move shared code into packages/.';

function servicesForbidden(specifier: string, fromFile: string): string | undefined {
  const target = resolveInRepo(specifier, fromFile, packages);
  return target !== undefined && isInside(target, abs('apps')) ? 'an app' : undefined;
}

describe('AD-1 / AD-11: layering', () => {
  it('shipped renderer code imports nothing from main, preload, services, electron or Node', () => {
    const files = tsconfigFiles(RENDERER_TSCONFIG);
    const names = files.map(rel);
    // The scan must reach real renderer code, and only shipped code.
    assert.ok(names.includes('apps/desktop/renderer/src/App.tsx'), 'the renderer scan did not reach App.tsx');
    assert.ok(!names.some((name) => /\.test\.tsx?$/.test(name) || name.includes('/src/test/')), 'the renderer scan picked up test code');
    assertNone(RENDERER_DECISION, forbiddenImports(parseAll(files), rendererForbidden), RENDERER_INSTEAD);
  });

  it('packages/ import nothing from apps/ or services/', () => {
    const files = sourceFiles('packages');
    assert.ok(files.map(rel).includes('packages/ipc-contracts/src/index.ts'), 'the packages scan did not reach ipc-contracts');
    assertNone(PACKAGES_DECISION, forbiddenImports(parseAll(files), packagesForbidden), PACKAGES_INSTEAD);
  });

  it('services/ import nothing from apps/', () => {
    const files = sourceFiles('services');
    assert.ok(files.map(rel).includes('services/graph-service/index.ts'), 'the services scan did not reach graph-service');
    assertNone(SERVICES_DECISION, forbiddenImports(parseAll(files), servicesForbidden), SERVICES_INSTEAD);
  });
});

// ---------------------------------------------------------------------------
// 2. AD-11: every window's options come from a tested builder
// ---------------------------------------------------------------------------

const WINDOW_CLASSES = ['BrowserWindow', 'BrowserView', 'WebContentsView'] as const;

/**
 * The window-options builders. Each one's own test pins `contextIsolation:
 * true`, `nodeIntegration: false` and `sandbox: true` on what it returns.
 */
const WINDOW_OPTION_BUILDERS: readonly OptionsBuilder[] = [
  // The main window (P5-g); pinned by `window-options.test.ts`.
  { name: 'mainWindowOptions', module: 'apps/desktop/main/window-options.ts' },
];

const WINDOW_DECISION =
  'AD-11: every BrowserWindow runs with contextIsolation: true, nodeIntegration: false and sandbox enabled.';
const WINDOW_INSTEAD =
  'build the options with a function in apps/desktop/main/window-options.ts (or call mainWindowOptions), test its webPreferences there, add it to WINDOW_OPTION_BUILDERS, and pass its result straight to the constructor.';

describe('AD-11: every window takes its options from a tested builder', () => {
  const sources = parseAll(sourceFiles('apps', 'services', 'packages'));

  it('each builder exists and has its own test', () => {
    for (const builder of WINDOW_OPTION_BUILDERS) {
      assert.ok(
        exportsFunction(parseSource(abs(builder.module)), builder.name),
        `${builder.module} no longer exports ${builder.name}: update WINDOW_OPTION_BUILDERS`,
      );
      const testFile = builder.module.replace(/\.ts$/, '.test.ts');
      assert.ok(existsSync(abs(testFile)), `${builder.name} has no test (${testFile}) pinning its webPreferences`);
    }
  });

  it('no window is constructed with options of its own', () => {
    const found = constructions(sources, WINDOW_CLASSES, WINDOW_OPTION_BUILDERS);
    // The main window must be seen, or the scan is proving nothing.
    assert.ok(
      found.some((site) => site.file === 'apps/desktop/main/index.ts' && site.viaBuilder),
      "the scan found no `new BrowserWindow(mainWindowOptions(…))` in apps/desktop/main/index.ts",
    );
    assertNone(WINDOW_DECISION, constructionsOutsideBuilders(sources, WINDOW_CLASSES, WINDOW_OPTION_BUILDERS), WINDOW_INSTEAD);
  });
});

// ---------------------------------------------------------------------------
// 3. AD-12 / AD-17: shell-outs
// ---------------------------------------------------------------------------

/** Modules that start processes: Node's, and the MCP SDK's stdio transport (it spawns its server). */
const SPAWNING_MODULES = new Set(['child_process', 'node:child_process', '@modelcontextprotocol/client/stdio']);

/** The files that may start a process, each with its reason. */
const CHILD_PROCESS_ALLOWLIST = new Map<string, string>([
  [
    'services/graph-service/subprocess-runner.ts',
    'runSafeSubprocess itself: execFile with an argument array, no shell, a timeout and an explicit result state (AD-12, §8).',
  ],
  [
    'services/graph-service/mcp-client.ts',
    "starts the codebase-memory-mcp backend (its resolved bin under process.execPath, never a shell) as a long-lived MCP stdio child, and its `daemon stop`; runSafeSubprocess runs only one-shot commands (AD-3, AD-6).",
  ],
  [
    'services/graph-service/cbm-attach.ts',
    "runs `ps -axo uid=,command=` (argument array, 5 s timeout) to find a running CBM daemon's executable to attach to (W-083); reads process state, never a project.",
  ],
  [
    'apps/desktop/packaging/target-natives.ts',
    "build time only (forge.config.ts): extracts the target's native archives with tar/unzip into a staging folder; not part of the shipped app (W-169).",
  ],
]);

const SHELL_DECISION = 'AD-12 / AD-17: third-party CLIs run through one safe, non-mutating path.';
const SHELL_INSTEAD =
  "call runSafeSubprocess (services/graph-service/subprocess-runner.ts): an argument array, no shell, a timeout. If a process truly cannot go through it, add the file to CHILD_PROCESS_ALLOWLIST with its reason, and say how it squares with AD-17.";

describe('AD-12 / AD-17: only allowlisted files start processes', () => {
  const sources = parseAll(sourceFiles('apps', 'services', 'packages'));

  it('no other source imports child_process or a spawning transport', () => {
    assertNone(SHELL_DECISION, importsOutsideAllowlist(sources, (s) => SPAWNING_MODULES.has(s), CHILD_PROCESS_ALLOWLIST), SHELL_INSTEAD);
  });

  it('every allowlist entry still starts processes (no stale entries)', () => {
    for (const file of CHILD_PROCESS_ALLOWLIST.keys()) {
      assert.ok(existsSync(abs(file)), `CHILD_PROCESS_ALLOWLIST names ${file}, which no longer exists: remove the entry`);
      const imports = moduleReferences(parseSource(abs(file))).some(({ specifier }) => SPAWNING_MODULES.has(specifier));
      assert.ok(imports, `${file} no longer imports a spawning module: remove it from CHILD_PROCESS_ALLOWLIST`);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. AD-17: file writes
// ---------------------------------------------------------------------------

/** The scope: the processes that hold the project open. */
const WRITE_SCOPE = ['services/graph-service', 'apps/desktop/main'] as const;

/** File-write APIs, by name: `fs`, `fs/promises` and `fs.promises` all share these. */
const WRITE_APIS = new Set(
  [
    'writeFile',
    'appendFile',
    'rename',
    'mkdir',
    'mkdtemp',
    'rm',
    'rmdir',
    'unlink',
    'copyFile',
    'cp',
    'truncate',
    'symlink',
    'link',
  ].flatMap((name) => [name, `${name}Sync`]).concat(['createWriteStream']),
);

/** Modules an aliased write API (`import { writeFile as save }`) is followed from. */
const FS_MODULES = new Set(['fs', 'node:fs', 'fs/promises', 'node:fs/promises', 'original-fs', 'graceful-fs', 'fs-extra']);

/**
 * The files that may write, each with where it writes and why that is never
 * the user's project on driller's own initiative.
 */
const WRITE_ALLOWLIST = new Map<string, string>([
  [
    'services/graph-service/node-record-store.ts',
    'the Node record store: <userData>/node-records/<slug>.json, written to a temp file and renamed into place (AD-20).',
  ],
  [
    'services/graph-service/model-manager.ts',
    'deletes a downloaded model that fails its SHA-256 check, in <userData>/models (AD-18); the download itself is node-llama-cpp writing into that folder.',
  ],
  [
    'services/graph-service/qodo-adapter.ts',
    "PR-Agent's review goes to a driller-owned mkdtemp folder under the OS temp root, removed afterwards (W-001).",
  ],
  [
    'services/graph-service/scoped-code-map-harness.ts',
    "test-only harness (imported by tests and section-switch.bench.ts only, checked below): builds fixture projects in its own mkdtemp folders and removes them.",
  ],
  [
    'apps/desktop/main/map-export.ts',
    'W-148: writes the exported Markdown only to the file the user picks in the save dialog (the AD-17 note).',
  ],
  [
    'apps/desktop/main/usage-log.ts',
    'the opt-in usage log, <userData>/driller-usage-log.json, written to a temp file and renamed (AD-21, W-151).',
  ],
  [
    'apps/desktop/main/diagnostic-log-file.ts',
    'the local diagnostic log, <userData>/diagnostic.log, appended to and rotated to diagnostic.log.1 (AD-21).',
  ],
]);

/** Allowlisted writers that only tests may load, and who else may import them. */
const TEST_ONLY_WRITERS = new Map<string, (importer: string) => boolean>([
  ['services/graph-service/scoped-code-map-harness.ts', (importer) => importer.endsWith('.bench.ts')],
]);

const WRITE_DECISION = "AD-17: driller's own code treats the user's project as read-only.";
const WRITE_INSTEAD =
  "write only under userData (app.getPath('userData'), passed to the Graph Service) or a driller-owned temp folder, or to a file the user chose in a dialog (W-148). Then add the file to WRITE_ALLOWLIST in architecture/architecture.test.ts with where it writes. Never write into the opened project on driller's own initiative.";

describe('AD-17: only allowlisted files in the Graph Service and main write files', () => {
  const sources = parseAll(sourceFiles(...WRITE_SCOPE));

  it('no other source calls a file-write API', () => {
    assert.ok(sources.map((s) => rel(s.fileName)).includes('apps/desktop/main/index.ts'), 'the write scan did not reach main');
    assertNone(WRITE_DECISION, callsOutsideAllowlist(sources, WRITE_APIS, FS_MODULES, WRITE_ALLOWLIST), WRITE_INSTEAD);
  });

  it('every allowlist entry still writes (no stale entries)', () => {
    for (const file of WRITE_ALLOWLIST.keys()) {
      assert.ok(existsSync(abs(file)), `WRITE_ALLOWLIST names ${file}, which no longer exists: remove the entry`);
      assert.ok(
        WRITE_SCOPE.some((dir) => file.startsWith(`${dir}/`)),
        `WRITE_ALLOWLIST names ${file}, outside ${WRITE_SCOPE.join(' and ')}: remove the entry`,
      );
      assert.ok(
        callsOf(parseSource(abs(file)), WRITE_APIS, FS_MODULES).length > 0,
        `${file} no longer calls a file-write API: remove it from WRITE_ALLOWLIST`,
      );
    }
  });

  it('a test-only writer is loaded by tests only', () => {
    const shipped = parseAll(sourceFiles('apps', 'services', 'packages'));
    for (const [harness, mayImport] of TEST_ONLY_WRITERS) {
      assertNone(
        `AD-17: ${harness} writes fixture projects and is allowlisted as test-only.`,
        importersOf(shipped, harness, mayImport),
        'import it from tests only; app code that needs a write goes through its own WRITE_ALLOWLIST entry.',
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 5. AD-4 / AD-21: dependencies
// ---------------------------------------------------------------------------

const KEYTAR_REASON = 'AD-4: keys are stored only as safeStorage ciphertext; keytar is prohibited';
const TELEMETRY_REASON = 'AD-21: no telemetry or crash reporting';

const FORBIDDEN_DEPENDENCIES: readonly [RegExp, string][] = [
  [/^keytar$/, KEYTAR_REASON],
  [/^@sentry\//, TELEMETRY_REASON],
  [/^(@\S+\/)?sentry/, TELEMETRY_REASON],
  [/^posthog/, TELEMETRY_REASON],
  [/^mixpanel/, TELEMETRY_REASON],
  [/^@segment\//, TELEMETRY_REASON],
  [/^analytics-node$/, TELEMETRY_REASON],
  [/^applicationinsights$/, TELEMETRY_REASON],
  [/^newrelic$/, TELEMETRY_REASON],
  [/^@newrelic\//, TELEMETRY_REASON],
  [/^bugsnag/, TELEMETRY_REASON],
  [/^@bugsnag\//, TELEMETRY_REASON],
  [/^@datadog\//, TELEMETRY_REASON],
  [/^dd-trace$/, TELEMETRY_REASON],
  [/^@amplitude\//, TELEMETRY_REASON],
  [/^amplitude/, TELEMETRY_REASON],
  [/^logrocket/, TELEMETRY_REASON],
  [/^rollbar$/, TELEMETRY_REASON],
  [/^@honeybadger-io\//, TELEMETRY_REASON],
  [/^raygun/, TELEMETRY_REASON],
];

function dependencyForbidden(dependency: string): string | undefined {
  return FORBIDDEN_DEPENDENCIES.find(([pattern]) => pattern.test(dependency))?.[1];
}

const DEPENDENCY_DECISION = 'AD-4 / AD-21: no keytar, and nothing that reports usage or crashes off the machine.';
const DEPENDENCY_INSTEAD =
  "store keys with Electron's safeStorage (apps/desktop/main/cloud-key-store.ts); keep diagnostics in the local diagnostic log (apps/desktop/main/diagnostic-log.ts). Changing either decision is the founder's call, in docs/arc42.md first.";

describe('AD-4 / AD-21: no package.json lists keytar or a telemetry SDK', () => {
  it('every package.json in the repo is clean', () => {
    const manifests = filesNamed('package.json');
    const names = manifests.map(rel);
    for (const expected of ['package.json', 'apps/desktop/package.json', 'services/graph-service/package.json']) {
      assert.ok(names.includes(expected), `the manifest scan did not reach ${expected}`);
    }
    const violations = manifests.flatMap((file) => forbiddenDependencies(rel(file), readFileSync(file, 'utf8'), dependencyForbidden));
    assertNone(DEPENDENCY_DECISION, violations, DEPENDENCY_INSTEAD);
  });
});

/** Electron's built-in crash reporting: it uploads minidumps to a submit URL, so it needs no dependency to break AD-21. */
const CRASH_REPORTING_APIS = new Set(['crashReporter']);

const CRASH_REPORTER_DECISION = "AD-21: no crash reporting in v1, Electron's built-in crashReporter included.";
const CRASH_REPORTER_INSTEAD =
  "record the failure in the local diagnostic log (apps/desktop/main/diagnostic-log.ts), which never leaves the machine. Turning crash reporting on is the founder's call, in docs/arc42.md first.";

describe("AD-21: no source uses Electron's crashReporter", () => {
  it('no source in apps/, services/ or packages/ imports or reaches it', () => {
    const sources = parseAll(sourceFiles('apps', 'services', 'packages'));
    assert.ok(sources.map((s) => rel(s.fileName)).includes('apps/desktop/main/index.ts'), 'the scan did not reach main');
    assertNone(CRASH_REPORTER_DECISION, electronApiUses(sources, CRASH_REPORTING_APIS), CRASH_REPORTER_INSTEAD);
  });
});

// ---------------------------------------------------------------------------
// Self-checks: each rule, given a planted violation, fails with the message
// it exists for. A rule that cannot fail proves nothing by passing.
// ---------------------------------------------------------------------------

/** A source at repo-relative `file` with the given text, never read from disk. */
function planted(file: string, text: string): ts.SourceFile {
  return parseSource(abs(file), text);
}

describe('architecture rule self-checks', () => {
  it('layering: flags each forbidden renderer import, and not a comment naming a path', () => {
    const fake = planted(
      'apps/desktop/renderer/src/Planted.tsx',
      [
        "// mirrors apps/desktop/main/settings.ts — a comment, not an import",
        "import { settings } from '../../main/settings';",
        "import type { DrillerApi } from '../../preload/index';",
        "import { runSafeSubprocess } from '../../../../services/graph-service/subprocess-runner';",
        "import { ipcRenderer } from 'electron';",
        "import { readFileSync } from 'node:fs';",
        "const path = require('path');",
        "const lazy = await import('@driller/graph-service');",
        "import type { CodeMapNode } from '@driller/ipc-contracts';",
        "import { useState } from 'react';",
      ].join('\n'),
    );
    const violations = forbiddenImports([fake], rendererForbidden);
    assert.deepEqual(
      violations.map((v) => `${v.line}: ${v.detail}`),
      [
        "2: imports '../../main/settings' (main-process code)",
        "3: imports '../../preload/index' (the preload script)",
        "4: imports '../../../../services/graph-service/subprocess-runner' (the Graph Service)",
        "5: imports 'electron' (Electron API)",
        "6: imports 'node:fs' (a Node built-in)",
        "7: imports 'path' (a Node built-in)",
        "8: imports '@driller/graph-service' (the Graph Service)",
      ],
    );
    const message = report(RENDERER_DECISION, violations, RENDERER_INSTEAD);
    assert.match(message, /^AD-1 \/ AD-11:/);
    assert.match(message, /apps\/desktop\/renderer\/src\/Planted\.tsx:2: imports/);
    assert.match(message, /Instead: call main through `window\.driller`/);
  });

  it('layering: flags packages reaching into apps or services, and services into apps', () => {
    const pkg = planted(
      'packages/ipc-contracts/src/planted.ts',
      "import { x } from '../../../apps/desktop/main/settings';\nexport * from '@driller/graph-service';\nexport * from '@driller/graph-contracts';\n",
    );
    assert.deepEqual(
      forbiddenImports([pkg], packagesForbidden).map((v) => `${v.file}:${v.line}: ${v.detail}`),
      [
        "packages/ipc-contracts/src/planted.ts:1: imports '../../../apps/desktop/main/settings' (an app)",
        "packages/ipc-contracts/src/planted.ts:2: imports '@driller/graph-service' (a service)",
      ],
    );
    const service = planted(
      'services/graph-service/planted.ts',
      "import type { X } from '@driller/desktop/main/settings';\nimport { y } from './subprocess-runner';\n",
    );
    assert.deepEqual(
      forbiddenImports([service], servicesForbidden).map((v) => `${v.line}: ${v.detail}`),
      ["1: imports '@driller/desktop/main/settings' (an app)"],
    );
  });

  it('windows: flags inline options, a wrong builder and an aliased class; accepts the builder', () => {
    const fake = planted(
      'apps/desktop/main/planted.ts',
      [
        "import { BrowserWindow, BrowserWindow as Win } from 'electron';",
        "import * as electron from 'electron';",
        "import { mainWindowOptions } from './window-options';",
        "import { otherOptions } from './other-options';",
        'const ok = new BrowserWindow(mainWindowOptions({ iconPath: undefined, platform: "linux", preloadPath: "", zoomFactor: 1 }));',
        'const inline = new BrowserWindow({ webPreferences: { nodeIntegration: true } });',
        'const wrong = new BrowserWindow(otherOptions());',
        'const aliased = new Win({});',
        'const namespaced = new electron.BrowserView();',
        'const opts = mainWindowOptions(input);',
        'const indirect = new BrowserWindow(opts);',
      ].join('\n'),
    );
    const violations = constructionsOutsideBuilders([fake], WINDOW_CLASSES, WINDOW_OPTION_BUILDERS);
    assert.deepEqual(
      violations.map((v) => v.line),
      [6, 7, 8, 9, 11],
    );
    const message = report(WINDOW_DECISION, violations, WINDOW_INSTEAD);
    assert.match(message, /^AD-11:/);
    assert.match(message, /apps\/desktop\/main\/planted\.ts:6: new BrowserWindow\(…\) takes options that are not a direct call of mainWindowOptions/);
    assert.match(message, /Instead: build the options with a function in apps\/desktop\/main\/window-options\.ts/);
  });

  it('shell-outs: flags every way to reach child_process outside the allowlist', () => {
    const fake = planted(
      'apps/desktop/main/planted.ts',
      [
        "import { execFile } from 'node:child_process';",
        "const cp = require('child_process');",
        "const later = await import('node:child_process');",
        "import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';",
        "import { runSafeSubprocess } from '../../../services/graph-service/subprocess-runner';",
      ].join('\n'),
    );
    const allowed = planted('services/graph-service/subprocess-runner.ts', "import { execFile } from 'node:child_process';\n");
    const violations = importsOutsideAllowlist([fake, allowed], (s) => SPAWNING_MODULES.has(s), CHILD_PROCESS_ALLOWLIST);
    assert.deepEqual(
      violations.map((v) => `${v.file}:${v.line}`),
      ['apps/desktop/main/planted.ts:1', 'apps/desktop/main/planted.ts:2', 'apps/desktop/main/planted.ts:3', 'apps/desktop/main/planted.ts:4'],
    );
    const message = report(SHELL_DECISION, violations, SHELL_INSTEAD);
    assert.match(message, /^AD-12 \/ AD-17:/);
    assert.match(message, /Instead: call runSafeSubprocess/);
  });

  it('writes: flags each write API, by name, through fs.promises and through an alias', () => {
    const fake = planted(
      'services/graph-service/planted.ts',
      [
        "import fs, { promises } from 'node:fs';",
        "import { writeFile as save, readFile } from 'node:fs/promises';",
        '// fs.writeFile(project) — a comment, not a call',
        "await fs.promises.writeFile(path.join(projectRoot, 'x'), '');",
        "await save('x', '');",
        "fs.mkdirSync('d', { recursive: true });",
        "await promises.rm('d', { recursive: true });",
        "fs.createWriteStream('x');",
        "await readFile('x');",
        "fs['unlinkSync']('x');",
      ].join('\n'),
    );
    const violations = callsOutsideAllowlist([fake], WRITE_APIS, FS_MODULES, WRITE_ALLOWLIST);
    assert.deepEqual(
      violations.map((v) => `${v.line}: ${v.detail}`),
      ['4: calls writeFile()', '5: calls writeFile()', '6: calls mkdirSync()', '7: calls rm()', '8: calls createWriteStream()', '10: calls unlinkSync()'],
    );
    const message = report(WRITE_DECISION, violations, WRITE_INSTEAD);
    assert.match(message, /^AD-17:/);
    assert.match(message, /services\/graph-service\/planted\.ts:4: calls writeFile\(\)/);
    assert.match(message, /Instead: write only under userData/);
  });

  it('writes: an allowlisted file is not flagged; a shipped importer of a test-only writer is', () => {
    const allowed = planted('apps/desktop/main/usage-log.ts', "await fs.writeFile(temp, '');\n");
    assert.deepEqual(callsOutsideAllowlist([allowed], WRITE_APIS, FS_MODULES, WRITE_ALLOWLIST), []);
    const importer = planted('services/graph-service/index.ts', "import { makeFixtureProject } from './scoped-code-map-harness';\n");
    const bench = planted('services/graph-service/x.bench.ts', "import { makeFixtureProject } from './scoped-code-map-harness.ts';\n");
    const harness = 'services/graph-service/scoped-code-map-harness.ts';
    const mayImport = TEST_ONLY_WRITERS.get(harness);
    assert.ok(mayImport);
    assert.deepEqual(
      importersOf([importer, bench], harness, mayImport).map((v) => `${v.file}:${v.line}`),
      ['services/graph-service/index.ts:1'],
    );
  });

  it('dependencies: flags keytar and telemetry SDKs in any dependency field, naming the line', () => {
    const text = JSON.stringify(
      {
        name: 'planted',
        dependencies: { keytar: '^7.0.0', react: '^19.0.0' },
        devDependencies: { '@sentry/electron': '^5.0.0', typescript: '5.9.3' },
        optionalDependencies: { 'posthog-node': '^4.0.0' },
        peerDependencies: { '@datadog/browser-rum': '^5.0.0' },
      },
      null,
      2,
    );
    const violations = forbiddenDependencies('apps/planted/package.json', text, dependencyForbidden);
    assert.deepEqual(
      violations.map((v) => `${v.file}:${v.line}: ${v.detail}`),
      [
        `apps/planted/package.json:4: dependencies lists 'keytar' (${KEYTAR_REASON})`,
        `apps/planted/package.json:8: devDependencies lists '@sentry/electron' (${TELEMETRY_REASON})`,
        `apps/planted/package.json:15: peerDependencies lists '@datadog/browser-rum' (${TELEMETRY_REASON})`,
        `apps/planted/package.json:12: optionalDependencies lists 'posthog-node' (${TELEMETRY_REASON})`,
      ],
    );
    assert.match(report(DEPENDENCY_DECISION, violations, DEPENDENCY_INSTEAD), /Instead: store keys with Electron's safeStorage/);
  });

  it("crash reporting: flags every way to reach Electron's crashReporter, and not a comment or another export", () => {
    const fake = planted(
      'apps/desktop/main/planted.ts',
      [
        "// crashReporter.start() — a comment, not a use",
        "import { app, crashReporter } from 'electron';",
        "import { crashReporter as reporter } from 'electron/main';",
        "import * as electron from 'electron';",
        "crashReporter.start({ submitURL: 'https://example.invalid' });",
        'electron.crashReporter.start({ uploadToServer: false });',
        "const { crashReporter: viaRequire } = require('electron');",
        "app.getPath('crashDumps');",
      ].join('\n'),
    );
    const violations = electronApiUses([fake], CRASH_REPORTING_APIS);
    assert.deepEqual(
      violations.map((v) => `${v.line}: ${v.detail}`),
      [
        "2: imports electron's crashReporter",
        "3: imports electron's crashReporter",
        "6: uses electron's crashReporter",
        "7: destructures electron's crashReporter",
      ],
    );
    const message = report(CRASH_REPORTER_DECISION, violations, CRASH_REPORTER_INSTEAD);
    assert.match(message, /^AD-21:/);
    assert.match(message, /apps\/desktop\/main\/planted\.ts:2: imports electron's crashReporter/);
    assert.match(message, /Instead: record the failure in the local diagnostic log/);
  });
});
