/**
 * W-177: VoiceOver never spoke the landing's "is not a git repository"
 * warning. Found in the 2026-11-27 VoiceOver pass (W-152): the warning
 * appeared, with its spoken "Warning:" prefix, as the folder picker closed —
 * and VoiceOver, announcing the window and the focused button coming back,
 * talked over it. A polite status waits its turn and was lost; nothing told a
 * VoiceOver user why no project had opened.
 *
 * It is now an alert: announced at once, over the focus coming back.
 *
 * Drives the real `App` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fireEvent, render, screen } from '@testing-library/react';

import { App } from './App';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { TIME_SCALE } from './test/timeScale';

afterEach(cleanupAfterEach);

/** The text a screen reader speaks: without what is hidden from it, such as the ⚠ glyph. */
function spokenText(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return (copy.textContent ?? '').trim();
}

const BUDGET = { timeout: 3_000 * TIME_SCALE };
const FIND = { timeout: 1_500 * TIME_SCALE };

describe('W-177: choosing a folder that is not a git repository', () => {
  it('interrupts with the warning, so it is heard over the window regaining focus', BUDGET, async () => {
    createFakeDrillerApi({
      listRecentProjects: async () => [],
      getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
      openFolder: async () => ({ status: 'not-a-git-repo', path: '/Users/me/Downloads/notes' }),
    }).install();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));

    const alert = await screen.findByRole('alert', {}, FIND);
    assert.match(spokenText(alert), /^Warning: \/Users\/me\/Downloads\/notes is not a git repository\. Choose another folder\.$/);
    assert.equal(screen.getByRole('button', { name: 'Open a folder' }).textContent, 'Open a folder', 'and the landing is still there to choose again');
  });
});
