/**
 * W-047 (founder decision 2026-11-13): with JetBrains as the editor, Settings
 * says which installed JetBrains IDE a file opens in, and offers a choice
 * only when there is one to make — more than one installed. Main detects
 * what is installed (`jetbrains-editor.ts`); the choice is persisted and
 * used for every later open.
 *
 * Drives the real `Settings` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EditorPreference, JetBrainsProduct } from '@driller/ipc-contracts';
import { Settings } from './Settings';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';

afterEach(cleanupAfterEach);

const IDEA: JetBrainsProduct = { scheme: 'idea', name: 'IntelliJ IDEA' };
const WEBSTORM: JetBrainsProduct = { scheme: 'webstorm', name: 'WebStorm' };

function settingsWith(preference: EditorPreference, installed: JetBrainsProduct[], chosen: string | null = null): FakeDrillerApi {
  let current = chosen;
  let editor = preference;
  const fake = createFakeDrillerApi({
    getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
    getEditorPreference: async () => editor,
    setEditorPreference: async (value: EditorPreference) => {
      editor = value;
    },
    getJetBrainsProducts: async () => ({ installed, chosen: current }),
    setJetBrainsProduct: async (scheme: string) => {
      current = scheme;
    },
  });
  fake.install();
  const noop = () => {};
  render(<Settings onClose={noop} onBackendSwitched={noop} onProjectScopeApplied={noop} projectPath={null} />);
  return fake;
}

const picker = () => screen.queryByRole<HTMLSelectElement>('combobox', { name: 'JetBrains IDE' });

describe('W-047: choosing the JetBrains IDE a file opens in', () => {
  it('with two installed, a picker lists both, the first one chosen by default', async () => {
    settingsWith('jetbrains', [IDEA, WEBSTORM]);
    await waitFor(() => assert.ok(picker()));
    const select = picker()!;
    assert.deepEqual(
      [...select.options].map((option) => option.textContent),
      ['IntelliJ IDEA', 'WebStorm'],
    );
    assert.equal(select.value, 'idea');
  });

  it('picking one saves it, and the picker shows it', async () => {
    const fake = settingsWith('jetbrains', [IDEA, WEBSTORM]);
    await waitFor(() => assert.ok(picker()));

    fireEvent.change(picker()!, { target: { value: 'webstorm' } });

    await waitFor(() => assert.deepEqual(fake.calls.setJetBrainsProduct, [['webstorm']]));
    assert.equal(picker()!.value, 'webstorm');
  });

  it('a saved choice is what the picker opens on', async () => {
    settingsWith('jetbrains', [IDEA, WEBSTORM], 'webstorm');
    await waitFor(() => assert.equal(picker()?.value, 'webstorm'));
  });

  it('with only one installed there is nothing to choose: it says which IDE opens', async () => {
    settingsWith('jetbrains', [WEBSTORM]);
    await screen.findByText('Opens in WebStorm.');
    assert.equal(picker(), null);
  });

  it('with none detected it says what will be tried', async () => {
    settingsWith('jetbrains', []);
    await screen.findByText(/No JetBrains IDE was detected/);
    assert.equal(picker(), null);
  });

  it('nothing is looked up until JetBrains is the editor, and then it is', async () => {
    const fake = settingsWith('system-default', [IDEA, WEBSTORM]);
    await waitFor(() => assert.equal(screen.getByRole<HTMLInputElement>('radio', { name: 'JetBrains' }).checked, false));
    assert.deepEqual(fake.calls.getJetBrainsProducts, []);

    fireEvent.click(screen.getByRole('radio', { name: 'JetBrains' }));

    await waitFor(() => assert.ok(picker()));
  });
});
