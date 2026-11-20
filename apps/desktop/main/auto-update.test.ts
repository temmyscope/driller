/**
 * W-146 (founder, 2026-11-20): Windows installs update themselves from the
 * published GitHub releases, through update.electronjs.org. Nothing else
 * does: macOS is packaged locally and unsigned (Squirrel.Mac would refuse
 * it), Linux has no updater, and a development run must never update.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { AUTO_UPDATE_REPO, autoUpdatePlan } from './auto-update';

describe('W-146: which installs update themselves', () => {
  it('a packaged Windows app checks driller’s published releases', () => {
    assert.deepEqual(autoUpdatePlan({ platform: 'win32', isPackaged: true }), { update: true, repo: AUTO_UPDATE_REPO });
    assert.equal(AUTO_UPDATE_REPO, 'temmyscope/driller');
  });

  it('a development run never updates, even on Windows', () => {
    assert.deepEqual(autoUpdatePlan({ platform: 'win32', isPackaged: false }), { update: false, reason: 'development' });
  });

  it('a packaged macOS or Linux app does not, and says why', () => {
    assert.deepEqual(autoUpdatePlan({ platform: 'darwin', isPackaged: true }), { update: false, reason: 'not-released' });
    assert.deepEqual(autoUpdatePlan({ platform: 'linux', isPackaged: true }), { update: false, reason: 'no-updater' });
  });
});
