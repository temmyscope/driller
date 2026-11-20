/**
 * W-141: which external editors a preference may name, said once. The IPC
 * handler, `setEditorPreference` and the stored-value coercion each spelled
 * the three out by hand.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EDITOR_PREFERENCES, isEditorPreference } from './index';

describe('W-141: an editor preference', () => {
  it('is one of VS Code, a JetBrains IDE or the system default', () => {
    assert.deepEqual([...EDITOR_PREFERENCES], ['vscode', 'jetbrains', 'system-default']);
    for (const editor of EDITOR_PREFERENCES) assert.equal(isEditorPreference(editor), true, editor);
  });

  it('is nothing else a renderer or a hand-edited settings file might hold', () => {
    for (const value of ['VSCode', 'sublime', '', null, undefined, 3, ['vscode'], { editor: 'vscode' }]) {
      assert.equal(isEditorPreference(value), false, JSON.stringify(value));
    }
  });
});
