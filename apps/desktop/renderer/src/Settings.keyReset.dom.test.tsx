/**
 * W-054: a key typed but not saved, and the warning or error it produced,
 * stayed in Settings after the user moved the backend away from Cloud and
 * back — the panel does not unmount, so its draft survived a choice that
 * made it moot. Leaving Cloud now clears it.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BackendConfig, CloudBackend } from '@driller/ipc-contracts';
import { Settings } from './Settings';
import { createFakeDrillerApi } from './test/fakeDrillerApi';

afterEach(cleanupAfterEach);

function settingsOnCloud(): void {
  let current: BackendConfig = { activeBackend: 'cloud', hasCloudKey: false, isLinuxInsecureBackend: false };
  createFakeDrillerApi({
    getBackendConfig: async () => current,
    setActiveBackend: async (backend: CloudBackend) => {
      current = { ...current, activeBackend: backend };
    },
    getEditorPreference: async () => 'system-default',
  }).install();
  const noop = () => {};
  render(<Settings onClose={noop} onBackendSwitched={noop} onProjectScopeApplied={noop} projectPath={null} />);
}

const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>('radio', { name });
const keyField = () => screen.getByLabelText<HTMLInputElement>('API key');

describe('W-054: leaving Cloud clears an unsaved key', () => {
  it('a key typed but not saved is gone after switching to Local and back to Cloud', async () => {
    settingsOnCloud();
    await waitFor(() => assert.ok(keyField()));
    fireEvent.change(keyField(), { target: { value: 'sk-ant-typed-but-not-saved' } });

    await act(async () => {
      fireEvent.click(radio(/^Local model/));
    });
    await waitFor(() => assert.equal(radio(/^Local model/).checked, true));
    await act(async () => {
      fireEvent.click(radio(/^Cloud/));
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Send code to Cloud' }));
    });
    await waitFor(() => assert.equal(radio(/^Cloud/).checked, true));
    assert.equal(keyField().value, '', 'the draft did not survive leaving Cloud');
  });
});
