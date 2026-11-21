/**
 * W-042 / W-043: the hardware advisory is information, not an alarm, and it
 * could not be put away — once shown it stayed for the rest of the session,
 * even after the burst of slow summaries that caused it had passed. It now
 * has a Dismiss, and reads in the informational style; a new advisory (the
 * next session's) still shows.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from './App';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';

afterEach(cleanupAfterEach);

function landing(): FakeDrillerApi {
  const fake = createFakeDrillerApi({
    listRecentProjects: async () => [],
    getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
  });
  fake.install();
  render(<App />);
  return fake;
}

const advisoryRegion = () => document.querySelector<HTMLElement>('footer.hardware-advisory')!;

describe('W-042 / W-043: the hardware advisory', () => {
  it('shows in the informational style, with a Dismiss that puts it away', async () => {
    const fake = landing();
    await act(async () => {
      fake.emit.onHardwareAdvisory({ type: 'graphService:hardwareAdvisory', reason: 'degenerate-results' });
    });
    const notice = advisoryRegion().querySelector<HTMLElement>('.hardware-advisory__notice')!;
    assert.ok(notice, 'the advisory shows');
    assert.match(notice.className, /hardware-advisory__notice--info/);

    await act(async () => {
      fireEvent.click(within(notice).getByRole('button', { name: /^Dismiss/ }));
    });
    assert.equal(advisoryRegion().querySelector('.hardware-advisory__notice'), null, 'put away');
  });

  it('a dismissed advisory that comes again (a new session) shows again', async () => {
    const fake = landing();
    const advise = () => fake.emit.onHardwareAdvisory({ type: 'graphService:hardwareAdvisory', reason: 'constrained-tier' });
    await act(async () => advise());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Dismiss/ }));
    });
    await act(async () => advise());
    assert.ok(advisoryRegion().querySelector('.hardware-advisory__notice'), 'shown again');
  });
});
