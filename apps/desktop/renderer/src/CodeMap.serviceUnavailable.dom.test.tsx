/**
 * W-110: while the Graph Service is not live, the actions that need it used
 * to be natively `disabled`, their reason only in a `title` — so a keyboard
 * user could not reach them at all, and a screen-reader user never heard
 * why. Now they stay reachable, say they are unavailable (`aria-disabled`)
 * and why (their description), and do nothing when pressed.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { waitForShown } from './test/canvasShown';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const REASON = /Unavailable while the Graph Service is not live/;

function mountDegraded(mode: CodeMapProps['mode']): FakeDrillerApi {
  const fake = createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
  });
  fake.install();
  const noop = () => {};
  render(
    <CodeMap
      projectPath={FIXTURE_PROJECT_PATH}
      noSummaryBackendAvailable={false}
      cloudSelectedNoKey={false}
      mode={mode}
      onRequestCodeMapMode={noop}
      graphServiceAvailable={false}
      dataVersion={0}
      onMapState={noop}
      onDiffScopeSynced={noop}
      onOpenSettings={noop}
      onReindex={async () => true}
      onSwitchSection={noop}
    />,
  );
  return fake;
}

/** The text of everything `element`'s aria-describedby points at. */
const description = (element: HTMLElement) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

function assertUnavailableButReachable(button: HTMLElement): void {
  assert.equal((button as HTMLButtonElement).disabled, false, 'still reachable by Tab');
  assert.equal(button.getAttribute('aria-disabled'), 'true', 'says it is unavailable');
  assert.match(description(button), REASON, 'and says why');
  button.focus();
  assert.equal(document.activeElement, button, 'it takes focus');
}

describe('W-110: actions that need the Graph Service, while it is down', () => {
  it('Trace is reachable, says why it is unavailable, and pressing it traces nothing', BUDGET, async () => {
    const fake = mountDegraded('codeMap');
    const trace = await screen.findByRole('button', { name: 'Trace' }, FIND);
    assertUnavailableButReachable(trace);
    fireEvent.change(screen.getByRole('textbox', { name: 'Path Trace query' }), { target: { value: 'handleRequest' } });
    await act(async () => {
      fireEvent.click(trace);
    });
    assert.equal(fake.calls.tracePath.length, 0);
  });

  it('Compute diff scope is reachable, says why, and pressing it computes nothing', BUDGET, async () => {
    const fake = mountDegraded('prReview');
    const compute = await screen.findByRole('button', { name: 'Compute diff scope' }, FIND);
    assertUnavailableButReachable(compute);
    await act(async () => {
      fireEvent.click(compute);
    });
    assert.equal(fake.calls.computeDiffScope.length, 0);
  });

  it('Node detail’s summary action is reachable, says why, and pressing it regenerates nothing', BUDGET, async () => {
    const fake = mountDegraded('codeMap');
    const id = FIXTURE_NODES.serviceA.id;
    const card = await waitForShown(() => {
      const found = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] [role="button"][aria-label$="open Node detail"]`);
      assert.ok(found);
      return found;
    }, FIND.timeout);
    await act(async () => {
      fireEvent.click(card);
    });
    const action = screen.getByRole('button', { name: /^(Regenerate|Generate summary)$/ });
    assertUnavailableButReachable(action);
    await act(async () => {
      fireEvent.click(action);
    });
    assert.equal(fake.calls.regenerateNode.length, 0);
  });
});
