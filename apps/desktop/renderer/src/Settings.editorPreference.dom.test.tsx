/**
 * W-103 / W-051: the External editor choice.
 *  - A failed save is announced once (role="alert") and then stays tied to
 *    the radio group, so a screen-reader user tabbing back in later hears
 *    that the last save did not stick.
 *  - Two quick picks: a late failure of the first must not undo the second.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EditorPreference } from '@driller/ipc-contracts';
import { Settings } from './Settings';
import { createFakeDrillerApi } from './test/fakeDrillerApi';

afterEach(cleanupAfterEach);

function settings(setEditorPreference: (value: EditorPreference) => Promise<void>, initial: EditorPreference = 'system-default'): void {
  let saved = initial;
  createFakeDrillerApi({
    getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
    getEditorPreference: async () => saved,
    setEditorPreference: async (value: EditorPreference) => {
      await setEditorPreference(value);
      saved = value;
    },
    getJetBrainsProducts: async () => ({ installed: [], chosen: null }),
  }).install();
  const noop = () => {};
  render(<Settings onClose={noop} onBackendSwitched={noop} onProjectScopeApplied={noop} projectPath={null} />);
}

const group = () => screen.getByRole('group', { name: 'External editor' });
const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>('radio', { name });
/** The text of everything `element`'s aria-describedby points at. */
const description = (element: HTMLElement) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

describe('W-103: a failed editor save stays tied to the choice', () => {
  it('the error describes the radio group until a save succeeds', async () => {
    let fail = true;
    settings(async () => {
      if (fail) throw new Error('Could not save the editor preference.');
    });
    await waitFor(() => assert.ok(radio(/VS Code/)));
    await act(async () => {
      fireEvent.click(radio(/VS Code/));
    });
    await waitFor(() => assert.match(description(group()), /Could not save the editor preference\./));
    assert.equal(radio(/System default/).checked, true, 'rolled back to what is saved');

    fail = false;
    await act(async () => {
      fireEvent.click(radio(/VS Code/));
    });
    await waitFor(() => assert.equal(radio(/VS Code/).checked, true));
    assert.doesNotMatch(description(group()), /Could not save/);
  });
});

describe('W-051: two quick picks', () => {
  it('a late failure of the first pick does not undo the second, nor show an error for it', async () => {
    let rejectFirst!: (error: Error) => void;
    let calls = 0;
    settings(async () => {
      calls += 1;
      if (calls === 1) {
        await new Promise<void>((_, reject) => {
          rejectFirst = reject;
        });
      }
    });
    await waitFor(() => assert.ok(radio(/VS Code/)));
    await act(async () => {
      fireEvent.click(radio(/VS Code/));
    });
    await act(async () => {
      fireEvent.click(radio(/JetBrains/));
    });
    await waitFor(() => assert.equal(radio(/JetBrains/).checked, true));
    await act(async () => {
      rejectFirst(new Error('the first save failed late'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.equal(radio(/JetBrains/).checked, true, 'the second pick stands');
    assert.equal(screen.queryByRole('alert'), null, 'no error for a superseded save');
  });
});
