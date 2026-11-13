/**
 * W-049 (founder decision 2026-11-13: "the utmost transparency"): choosing
 * the Cloud backend sends each function's source code to Anthropic's API,
 * so Settings says so plainly, and says it before the choice takes effect —
 * picking the Cloud radio shows the disclosure and switches nothing until
 * the user confirms, the same disclose-then-confirm shape as the PR-bot
 * opt-in. Going back to Local needs no confirmation.
 *
 * Drives the real `Settings` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BackendConfig, CloudBackend } from '@driller/ipc-contracts';
import { Settings } from './Settings';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';

afterEach(cleanupAfterEach);

const DISCLOSURE = /sends the source code of each function on the map to Anthropic/i;

function settingsWith(activeBackend: CloudBackend): FakeDrillerApi {
  let current: BackendConfig = { activeBackend, hasCloudKey: true, isLinuxInsecureBackend: false };
  const fake = createFakeDrillerApi({
    getBackendConfig: async () => current,
    setActiveBackend: async (backend: CloudBackend) => {
      current = { ...current, activeBackend: backend };
    },
    getEditorPreference: async () => 'system-default',
  });
  fake.install();
  const noop = () => {};
  render(
    <Settings onClose={noop} onBackendSwitched={noop} onProjectScopeApplied={noop} projectPath={null} />,
  );
  return fake;
}

const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>('radio', { name });

describe('W-049: the Cloud backend discloses that source code leaves the machine', () => {
  it('picking Cloud shows the disclosure and switches nothing yet', async () => {
    const fake = settingsWith('local');
    await waitFor(() => assert.equal(radio(/^Local model/).checked, true));

    fireEvent.click(radio(/^Cloud/));

    const disclosure = await screen.findByText(DISCLOSURE);
    assert.match(disclosure.textContent ?? '', /outside driller's control/i);
    assert.deepEqual(fake.calls.setActiveBackend, [], 'nothing is switched before the user confirms');
    assert.equal(radio(/^Local model/).checked, true, 'Local stays the chosen backend');
  });

  it('confirming switches to Cloud', async () => {
    const fake = settingsWith('local');
    await waitFor(() => assert.equal(radio(/^Local model/).checked, true));

    fireEvent.click(radio(/^Cloud/));
    fireEvent.click(await screen.findByRole('button', { name: 'Send code to Cloud' }));

    await waitFor(() => assert.deepEqual(fake.calls.setActiveBackend, [['cloud']]));
    await waitFor(() => assert.equal(radio(/^Cloud/).checked, true));
    assert.equal(screen.queryByRole('button', { name: 'Send code to Cloud' }), null, 'the confirmation is gone');
  });

  it('keeping Local closes the disclosure and leaves Local chosen', async () => {
    const fake = settingsWith('local');
    await waitFor(() => assert.equal(radio(/^Local model/).checked, true));

    fireEvent.click(radio(/^Cloud/));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep Local' }));

    assert.equal(screen.queryByText(DISCLOSURE), null);
    assert.equal(radio(/^Local model/).checked, true);
    assert.deepEqual(fake.calls.setActiveBackend, []);
  });

  it('while Cloud is the backend, the panel keeps saying what it sends', async () => {
    settingsWith('cloud');
    await waitFor(() => assert.equal(radio(/^Cloud/).checked, true));
    assert.ok(screen.getByText(DISCLOSURE));
  });

  it('going back to Local switches at once, with no confirmation', async () => {
    const fake = settingsWith('cloud');
    await waitFor(() => assert.equal(radio(/^Cloud/).checked, true));

    fireEvent.click(radio(/^Local model/));

    await waitFor(() => assert.deepEqual(fake.calls.setActiveBackend, [['local']]));
    assert.equal(screen.queryByRole('button', { name: 'Send code to Cloud' }), null);
  });
});
