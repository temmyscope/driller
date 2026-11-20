/**
 * W-081: what the canvas is SHOWING, for DOM tests that ask whether cards are
 * drawn.
 *
 * React Flow keeps a card in the DOM at `visibility: hidden` until it is
 * measured, and Revealed re-lays out once measured sizes differ from
 * CodeMap's 200 × 80 estimate, so a card can be in the DOM and not yet on
 * screen, and is shown only a tick after it is measured. A test that checked
 * "in the DOM" straight after measuring held only at the default card size,
 * where nothing re-lays out: changed to 260 × 130, 23 tests looked for
 * buttons on cards still hidden.
 *
 * Its own module, imported after `./domEnv` like React Testing Library itself,
 * so both use the one React Testing Library the tests render with.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';

import { animatingElements, cardSize, elementSize, resizeObservers } from './domEnv';

/**
 * Sizes the canvas for a test that needs the cards it checks on screen:
 * `width` × `height` is the canvas that holds them at the default 200 × 80
 * card, scaled by the card size this run measures. At the default card it is
 * exactly `elementSize.set(width, height)`; at any other it still holds them,
 * where a fixed size held them only at the size it was chosen for.
 */
export function setCanvasForCards(width: number, height: number): void {
  elementSize.set(Math.ceil((width * cardSize.width) / 200), Math.ceil((height * cardSize.height) / 80));
}

/** The canvas cards React Flow is showing — not those it still hides while it sizes them. */
export function shownCards(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')].filter(
    (card) => card.style.visibility !== 'hidden',
  );
}

/** For a failure message: the expected card ids still hidden, and those not in the DOM at all. */
export function describeUnshown(expected: readonly string[]): string {
  const inDom = new Map(
    [...document.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')].map((card) => [card.getAttribute('data-id') ?? '', card]),
  );
  const hidden = expected.filter((id) => inDom.get(id)?.style.visibility === 'hidden');
  const missing = expected.filter((id) => !inDom.has(id));
  return `still hidden: ${hidden.join(', ') || 'none'}; not in the DOM: ${missing.join(', ') || 'none'}`;
}

/**
 * Waits until `check` holds over what is shown: each look measures the
 * canvas and its cards, then gives React Flow a tick to apply the sizes.
 */
export async function waitForShown<T>(check: () => T, limitMs: number): Promise<T> {
  return waitFor(
    async () => {
      act(() => resizeObservers.resizeAll(elementSize.width, elementSize.height));
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      return check();
    },
    { timeout: limitMs },
  );
}

/**
 * Waits for exactly `expected` to be the cards shown. A drill can reveal
 * more than the view holds — a layer of 30 callees runs past the canvas, and
 * React Flow culls cards it cannot see — so when they are not all shown, this
 * fits the view to the revealed cards once with the canvas's own Fit View
 * control, as a user would (and as the p4-7de journey does), and looks again.
 * `fit: false` for a test whose subject is the view itself (where it moved,
 * what it centred): it only waits for the cards to be shown.
 */
export async function waitForAllShown(
  expected: readonly string[],
  shownIds: () => string[],
  limitMs: number,
  { fit = true }: { fit?: boolean } = {},
): Promise<void> {
  const want = [...expected].sort();
  const all = () => {
    const shown = [...shownIds()].sort();
    if (shown.length !== want.length || shown.some((id, index) => id !== want[index])) {
      throw new Error(`shown ${shown.join(', ')}; ${describeUnshown(expected)}`);
    }
  };
  if (!fit) {
    await waitForShown(all, limitMs);
    return;
  }
  try {
    await waitForShown(all, limitMs);
  } catch {
    await fitView(limitMs);
    await waitForShown(all, limitMs);
  }
}

/** Presses the canvas's Fit View control and waits for the view to stop moving. */
async function fitView(limitMs: number): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Fit View' }));
  await waitFor(() => {
    if (animatingElements().length > 0) throw new Error('the view is still fitting');
  }, { timeout: limitMs });
  // React Flow redraws its background once more for the final view.
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 16));
  });
}

/**
 * A button on the canvas named `name`, once shown — a card's own control, or
 * a card that is itself a button. If it is not shown (a drill ran past the
 * view and React Flow culled it), fits the view once and looks again, as
 * `waitForAllShown` does.
 */
export async function findShown(name: string | RegExp, limitMs: number): Promise<HTMLElement> {
  const find = () => screen.getByRole('button', { name });
  try {
    return await waitForShown(find, limitMs);
  } catch {
    await fitView(limitMs);
    return waitForShown(find, limitMs);
  }
}
