/**
 * W-151 (founder decision 2026-11-20): Settings shows the local usage log —
 * how often driller was opened and how long reviews took — and is where it is
 * switched on, off and cleared. It is off until the user switches it on, and
 * says that nothing leaves the computer.
 *
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { UsageLogSummary } from '@driller/ipc-contracts';

import { Settings } from './Settings';
import { createFakeDrillerApi, deferred, type FakeDrillerApi } from './test/fakeDrillerApi';

afterEach(cleanupAfterEach);

const EMPTY_OFF: UsageLogSummary = { enabled: false, opensLast7Days: 0, opensLast30Days: 0, reviewsLast30Days: 0, medianReviewMs: null, since: null };
const A_MONTH: UsageLogSummary = {
  enabled: true,
  opensLast7Days: 2,
  opensLast30Days: 9,
  reviewsLast30Days: 3,
  medianReviewMs: 20 * 60_000,
  since: '2026-11-01T09:00:00.000Z',
};

function settingsWith(log: UsageLogSummary): FakeDrillerApi {
  let current = log;
  const fake = createFakeDrillerApi({
    getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
    getEditorPreference: async () => 'system-default',
    getJetBrainsProducts: async () => ({ installed: [], chosen: null }),
    getUsageLog: async () => current,
    setUsageLogEnabled: async (enabled: boolean) => (current = { ...current, enabled }),
    clearUsageLog: async () => (current = { ...EMPTY_OFF, enabled: current.enabled }),
  });
  fake.install();
  const noop = () => {};
  render(<Settings onClose={noop} onBackendSwitched={noop} onProjectScopeApplied={noop} projectPath={null} />);
  return fake;
}

async function openUsageLog(): Promise<HTMLElement> {
  const summary = await screen.findByText('Usage log (this computer only)');
  await act(async () => {
    fireEvent.click(summary);
  });
  const section = summary.closest('details') as HTMLElement;
  await waitFor(() => within(section).getByRole('checkbox', { name: 'Keep a usage log on this computer' }));
  return section;
}

describe('W-151: the usage log in Settings', () => {
  it('is not read until its section is opened', async () => {
    const fake = settingsWith(EMPTY_OFF);
    await screen.findByText('Usage log (this computer only)');
    assert.equal(fake.calls.getUsageLog.length, 0);
    await openUsageLog();
    assert.equal(fake.calls.getUsageLog.length, 1);
  });

  it('off by default, it says what it would record and that nothing is sent', async () => {
    settingsWith(EMPTY_OFF);
    const section = await openUsageLog();
    assert.equal(within(section).getByRole<HTMLInputElement>('checkbox', { name: 'Keep a usage log on this computer' }).checked, false);
    assert.match(section.textContent ?? '', /how often driller is opened and how long your PR reviews take/);
    assert.match(section.textContent ?? '', /Nothing is sent anywhere\./);
    assert.match(section.textContent ?? '', /Nothing recorded yet\./);
  });

  it('switching it on asks main to keep it', async () => {
    const fake = settingsWith(EMPTY_OFF);
    const section = await openUsageLog();
    await act(async () => {
      fireEvent.click(within(section).getByRole('checkbox', { name: 'Keep a usage log on this computer' }));
    });
    assert.deepEqual(fake.calls.setUsageLogEnabled, [[true]]);
    await waitFor(() => assert.equal(within(section).getByRole<HTMLInputElement>('checkbox', { name: 'Keep a usage log on this computer' }).checked, true));
  });

  it('shows what it holds: opens over 7 and 30 days, the month’s reviews and their median, and since when', async () => {
    settingsWith(A_MONTH);
    const section = await openUsageLog();
    await waitFor(() => assert.match(section.textContent ?? '', /Opened 2 times in the last 7 days, 9 in the last 30\./));
    assert.match(section.textContent ?? '', /3 reviews in the last 30 days; the median took 20 min\./);
    assert.match(section.textContent ?? '', /Kept since 2026-11-01\./);
  });

  it('Clear the log empties it', async () => {
    const fake = settingsWith(A_MONTH);
    const section = await openUsageLog();
    await waitFor(() => assert.match(section.textContent ?? '', /Opened 2 times/));
    await act(async () => {
      fireEvent.click(within(section).getByRole('button', { name: 'Clear the log' }));
    });
    assert.equal(fake.calls.clearUsageLog.length, 1);
    await waitFor(() => assert.match(section.textContent ?? '', /Nothing recorded yet\./));
  });

  // Found by the live pass (e2e nov23): the switch stayed unchanged until main
  // answered, so a click looked ignored. It now changes at once, and goes back
  // with an error if main could not save it.
  it('the switch changes at once, before main answers', async () => {
    const fake = settingsWith(EMPTY_OFF);
    const answer = deferred<UsageLogSummary>();
    fake.stub('setUsageLogEnabled', () => answer.promise);
    const section = await openUsageLog();
    const checkbox = within(section).getByRole<HTMLInputElement>('checkbox', { name: 'Keep a usage log on this computer' });
    await act(async () => {
      fireEvent.click(checkbox);
    });
    assert.equal(checkbox.checked, true, 'on as soon as it is clicked');
    await act(async () => answer.resolve({ ...EMPTY_OFF, enabled: true }));
    assert.equal(checkbox.checked, true);
  });

  it('a save main refuses puts the switch back and says why', async () => {
    const fake = settingsWith(EMPTY_OFF);
    fake.stub('setUsageLogEnabled', async () => {
      throw new Error('Could not write the usage log.');
    });
    const section = await openUsageLog();
    const checkbox = within(section).getByRole<HTMLInputElement>('checkbox', { name: 'Keep a usage log on this computer' });
    await act(async () => {
      fireEvent.click(checkbox);
    });
    await waitFor(() => assert.equal(checkbox.checked, false, 'back off'));
    assert.match(within(section).getByRole('alert').textContent ?? '', /Could not write the usage log\./);
  });
});
