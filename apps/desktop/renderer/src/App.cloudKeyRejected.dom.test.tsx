/**
 * W-037: a cloud key Anthropic rejects (invalid, revoked, expired) fails
 * every Node, and the map used to read "Summary pending…" forever — the only
 * notice needed the key to be *absent*. The Graph Service now reports the
 * rejection (`onCloudKeyRejected`); the app says so plainly, and each pending
 * Node gives the cloud-key notice instead of pending. Saving another key
 * (Settings reports it as a backend change) clears it: the next run reports
 * again if that key is refused too.
 *
 * Drives the real `App` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { CloudBackend, RecentProject } from '@driller/ipc-contracts';

import { App } from './App';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { sectionedMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const PROJECT = '/work/rejected-key';
const OTHER = '/work/some-other-project';
const recent: RecentProject = { path: PROJECT, name: 'rejected-key', lastOpenedAt: '2026-11-13T09:00:00.000Z' };
const REJECTED = 'Anthropic rejected the saved Cloud API key — replace it in Settings.';
const NO_WORKING_KEY = '☁ Cloud is selected but has no working API key — add or replace it in Settings.';
const PENDING = 'Summary pending…';

function app(): FakeDrillerApi {
  let activeBackend: CloudBackend = 'cloud';
  const fake = createFakeDrillerApi({
    listRecentProjects: async () => [recent],
    getBackendConfig: async () => ({ activeBackend, hasCloudKey: true, isLinuxInsecureBackend: false }),
    openFolder: async () => ({ status: 'opened', project: recent, git: { isGitRepo: true } }),
    closeProject: async () => {},
    getActiveSection: async () => null,
    getProjectScope: async () => ({ includedPaths: [] }),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    getCodeMap: async () => sectionedMap(null),
    getEditorPreference: async () => 'system-default',
    getPrBotConfig: async () => ({ codeRabbitEnabled: false, qodoEnabled: false }),
    setActiveBackend: async (backend: CloudBackend) => {
      activeBackend = backend;
    },
  });
  fake.install();
  render(<App />);
  return fake;
}

async function openAndIndex(fake: FakeDrillerApi): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
  await screen.findByRole('button', { name: 'Close project' }, FIND);
  act(() =>
    fake.emit.onGraphServiceStatus({ state: 'indexed', path: PROJECT, at: '2026-11-13T10:00:00.000Z', nodes: 4, edges: 3, elapsedMs: 1_000 }),
  );
  await waitFor(() => {
    resizeObservers.resizeAll(elementSize.width, elementSize.height);
    assert.ok(document.querySelectorAll('.react-flow__node[data-id]').length > 0, 'a map is drawn');
  }, FIND);
}

const cardSummaries = () =>
  [...document.querySelectorAll('.react-flow__node .code-map__node-summary')].map((element) => element.textContent?.trim());
const allRead = (text: string) => () => assert.ok(cardSummaries().length > 0 && cardSummaries().every((line) => line === text), JSON.stringify(cardSummaries()));
const rejected = (path: string) => ({ type: 'graphService:cloudKeyRejected' as const, path, at: '2026-11-13T10:00:02.000Z' });

describe('W-037: Anthropic rejects the saved cloud key', () => {
  it('says the key was rejected, and the pending Nodes stop saying "pending"', BUDGET, async () => {
    const fake = app();
    await openAndIndex(fake);
    await waitFor(allRead(PENDING), FIND);

    act(() => fake.emit.onCloudKeyRejected(rejected(PROJECT)));

    await screen.findByText(REJECTED, { exact: false }, FIND);
    await waitFor(allRead(NO_WORKING_KEY), FIND);
  });

  it("a report for some other project changes nothing here", BUDGET, async () => {
    const fake = app();
    await openAndIndex(fake);
    act(() => fake.emit.onCloudKeyRejected(rejected(OTHER)));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(screen.queryByText(REJECTED, { exact: false }), null);
    await waitFor(allRead(PENDING), FIND);
  });

  it('a change reported from Settings clears it, so Cloud chosen again is not called rejected until a run says so', BUDGET, async () => {
    const fake = app();
    await openAndIndex(fake);
    act(() => fake.emit.onCloudKeyRejected(rejected(PROJECT)));
    await screen.findByText(REJECTED, { exact: false }, FIND);

    // A backend change Settings reports (a key saved reports the same way): Local, then Cloud again.
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('radio', { name: /^Local model/ }, FIND));
    await waitFor(() => assert.deepEqual(fake.calls.setActiveBackend, [['local']]), FIND);
    fireEvent.click(await screen.findByRole('radio', { name: /^Cloud/ }, FIND));
    fireEvent.click(await screen.findByRole('button', { name: 'Send code to Cloud' }, FIND));
    await waitFor(() => assert.deepEqual(fake.calls.setActiveBackend, [['local'], ['cloud']]), FIND);

    await waitFor(() => assert.equal(screen.queryByText(REJECTED, { exact: false }), null), FIND);
  });
});
