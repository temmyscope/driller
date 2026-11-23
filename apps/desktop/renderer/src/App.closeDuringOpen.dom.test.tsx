/**
 * W-011: Close project while a Recent open is still on its way.
 *
 * On the pre-load screen of a project that is still indexing, Close project
 * and the Recent Projects list are on screen together. An engineer who clicks
 * a Recent project and then thinks better of it and clicks Close has closed:
 * main handles the open and then the close, in that order, so it ends with no
 * project open. Before this fix the open's reply, arriving after the Close,
 * re-opened that project in the window anyway — a project main had already
 * closed, waiting on an index that would never come.
 *
 * Drives the real `App` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { ProjectOpenResult, RecentProject } from '@driller/ipc-contracts';

import { App } from './App';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { sectionedMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };

const indexing: RecentProject = { path: '/work/still-indexing', name: 'still-indexing', lastOpenedAt: '2026-11-23T09:00:00.000Z' };
const other: RecentProject = { path: '/work/the-other-one', name: 'the-other-one', lastOpenedAt: '2026-11-22T09:00:00.000Z' };

/** Whether the window has a project open: Close project is offered only then. */
const projectOpenInWindow = () => screen.queryByRole('button', { name: 'Close project' }) !== null;

describe('W-011: a Recent open followed by Close project', () => {
  it('stays closed when the open’s reply arrives after the Close', BUDGET, async () => {
    let answerOpen: (result: ProjectOpenResult) => void = () => {};
    const fake = createFakeDrillerApi({
      listRecentProjects: async () => [indexing, other],
      getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
      openFolder: async () => ({ status: 'opened', project: indexing, git: { isGitRepo: true } }),
      openRecentProject: () => new Promise<ProjectOpenResult>((resolve) => (answerOpen = resolve)),
      closeProject: async () => {},
      getActiveSection: async () => null,
      getProjectScope: async () => ({ includedPaths: [] }),
      getShowFoldedKinds: async () => false,
      getEntryPins: async () => [],
      getCodeMap: async () => sectionedMap(null),
    });
    fake.install();
    render(<App />);

    // A project is open and still indexing: Close and the Recent list are both on screen.
    fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
    const close = await screen.findByRole('button', { name: 'Close project' }, FIND);
    const openOther = screen.getByRole('button', { name: /the-other-one/ });

    fireEvent.click(openOther);
    fireEvent.click(close);
    await waitFor(() => assert.equal(projectOpenInWindow(), false), FIND);

    // main opened it, then closed it; the reply to the open arrives only now.
    await act(async () => answerOpen({ status: 'opened', project: other, git: { isGitRepo: true } }));

    assert.equal(projectOpenInWindow(), false, 'no project is open in the window');
    assert.equal(screen.queryByRole('button', { name: 'Open a folder' }) !== null, true, 'the landing screen is still there');
    assert.equal((screen.getByRole('button', { name: /the-other-one/ }) as HTMLButtonElement).disabled, false, 'and its Recent list is usable again');
  });
});
