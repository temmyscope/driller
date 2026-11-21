/**
 * W-104: after "Open in external editor", the source view says where the
 * file went — and, for the system's default app, that it could not jump to
 * the Node's line, which the user would otherwise discover only by
 * scrolling.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { OpenInEditorResult } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { findShown } from './test/canvasShown';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;

async function openSourceThenEditor(result: OpenInEditorResult): Promise<HTMLElement> {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
    readSourceRange: async () => ({ status: 'ok', content: 'export function serviceA() {\n  return repository();\n}' }),
    openInEditor: async () => result,
  }).install();
  const noop = () => {};
  const props: CodeMapProps = {
    projectPath: FIXTURE_PROJECT_PATH,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode: 'codeMap',
    onRequestCodeMapMode: noop,
    graphServiceAvailable: true,
    dataVersion: 0,
    onMapState: noop,
    onDiffScopeSynced: noop,
    onOpenSettings: noop,
    onReindex: async () => true,
    onSwitchSection: noop,
  };
  render(<CodeMap {...props} />);
  const pill = await findShown(`Open source for ${N.serviceA.name}`, FIND.timeout);
  await act(async () => {
    fireEvent.click(pill);
  });
  const view = await screen.findByRole('dialog', { name: 'Node source' }, FIND);
  await act(async () => {
    fireEvent.click(within(view).getByRole('button', { name: 'Open in external editor' }));
  });
  return view;
}

describe('W-104: the source view says where the file was opened', () => {
  it('VS Code: opened at the Node’s line', BUDGET, async () => {
    const view = await openSourceThenEditor({ status: 'ok', editor: 'vscode' });
    await waitFor(() => assert.equal(within(view).getByRole('status').textContent, `Opened in VS Code at line ${N.serviceA.startLine}.`), FIND);
  });

  it('JetBrains: opened at the Node’s line', BUDGET, async () => {
    const view = await openSourceThenEditor({ status: 'ok', editor: 'jetbrains' });
    await waitFor(() => assert.equal(within(view).getByRole('status').textContent, `Opened in your JetBrains IDE at line ${N.serviceA.startLine}.`), FIND);
  });

  it('the system default: opened, but it cannot jump to the line — and says which line to look for', BUDGET, async () => {
    const view = await openSourceThenEditor({ status: 'ok', editor: 'system-default' });
    await waitFor(
      () =>
        assert.equal(
          within(view).getByRole('status').textContent,
          `Opened with your system’s default app, which can’t jump to a line: the Node starts at line ${N.serviceA.startLine}.`,
        ),
      FIND,
    );
  });
});
