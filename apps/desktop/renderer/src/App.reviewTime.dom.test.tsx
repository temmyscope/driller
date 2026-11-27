/**
 * W-151: how long a review takes, for the local usage log — measured as one
 * stretch in PR Review Mode, and reported to main when the engineer leaves
 * it. A glance (under 10 s) is not a review and is not reported. Main records
 * it only while the log is switched on (`usage-log.test.ts`).
 *
 * Drives the real `App` against a fake `window.driller`; `Date.now` is
 * stubbed so a twelve-minute review takes no time. Not `mock.timers`: on
 * Node 22 (a CI leg) it prints an ExperimentalWarning, which the DOM test
 * environment fails as a console error.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import type { RecentProject } from '@driller/ipc-contracts';

import { App } from './App';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { sectionedMap } from './test/mapFixture';
import { TIME_SCALE } from './test/timeScale';

const realDateNow = Date.now;
let clock = 0;

/** From here on `Date.now()` reads `clock`, which `advance` moves. */
function freezeClock(at: string): void {
  clock = Date.parse(at);
  Date.now = () => clock;
}
const advance = (ms: number) => {
  clock += ms;
};

afterEach(() => {
  Date.now = realDateNow;
  return cleanupAfterEach();
});

const FIND = { timeout: 1_500 * TIME_SCALE };
const project: RecentProject = { path: '/work/payments', name: 'payments', lastOpenedAt: '2026-11-23T09:00:00.000Z' };

async function openProject(): Promise<FakeDrillerApi> {
  const fake = createFakeDrillerApi({
    listRecentProjects: async () => [project],
    getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
    openFolder: async () => ({ status: 'opened', project, git: { isGitRepo: true }, firstOpen: false }),
    closeProject: async () => {},
    getActiveSection: async () => null,
    getProjectScope: async () => ({ includedPaths: [] }),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    getCodeMap: async () => sectionedMap(null),
    recordReview: async () => {},
  });
  fake.install();
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
  await screen.findByRole('button', { name: 'Close project' }, FIND);
  return fake;
}

function chooseMode(label: string): void {
  const modes = screen.getByRole('radiogroup', { name: 'View mode' });
  act(() => {
    fireEvent.click(within(modes).getByRole('radio', { name: label }));
  });
}

describe('W-151: a review’s length is reported when PR Review Mode is left', () => {
  it('twelve minutes in PR Review Mode, then back to Code Map: one review of twelve minutes', async () => {
    const fake = await openProject();
    freezeClock('2026-11-23T10:00:00.000Z');
    chooseMode('PR Review Mode');
    advance(12 * 60_000);
    chooseMode('Code Map');
    assert.deepEqual(fake.calls.recordReview, [[12 * 60_000]]);
  });

  it('closing the project ends the review too', async () => {
    const fake = await openProject();
    freezeClock('2026-11-23T10:00:00.000Z');
    chooseMode('PR Review Mode');
    advance(3 * 60_000);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close project' }));
    });
    assert.deepEqual(fake.calls.recordReview, [[3 * 60_000]]);
  });

  it('a glance — five seconds — is not a review', async () => {
    const fake = await openProject();
    freezeClock('2026-11-23T10:00:00.000Z');
    chooseMode('PR Review Mode');
    advance(5_000);
    chooseMode('Code Map');
    assert.deepEqual(fake.calls.recordReview, []);
  });
});
