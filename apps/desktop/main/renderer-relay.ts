/**
 * W-063: main's one path for messages the Graph Service relays to the window.
 *
 * Every relay used to send straight to `mainWindow.webContents`, guarded only
 * against a destroyed one. Two gaps lost messages: no window at all (macOS
 * keeps the app running after its window closes), and a window whose page is
 * still loading, so nothing has subscribed yet. The Graph Service posts some
 * messages once — the hardware advisory — and those were then lost for the
 * session.
 *
 * Sends reach a page only between its `did-finish-load` (`pageLoaded`) and
 * its next `did-start-loading` or close (`pageUnloaded`). On each channel in
 * `stateChannels` the latest message is kept and delivered to every page that
 * loads after it. Other channels — the progress batches — are not kept: a
 * page that loads fetches the Code Map, which already holds every summary,
 * judgment and staleness verdict they carried.
 *
 * Pure, with no Electron import, so it runs under `npm test`.
 */

/** Whatever can receive a message: a loaded page's `webContents`. */
export interface RelayPage {
  send(channel: string, message: unknown): void;
}

export interface RendererRelay {
  /** Delivers now if a page is listening; keeps it if `channel` is a state channel. */
  send(channel: string, message: unknown): void;
  /** A page finished loading: it listens from now on, and is told the current state first. */
  pageLoaded(page: RelayPage): void;
  /** The page started reloading, or its window closed: nothing listens until the next load. */
  pageUnloaded(): void;
  /** The kept state on `channel` no longer holds (a refused key since replaced): no later page is told it. */
  forget(channel: string): void;
}

export function createRendererRelay(stateChannels: Iterable<string>): RendererRelay {
  const kept = new Set(stateChannels);
  const latest = new Map<string, unknown>();
  let listening: RelayPage | null = null;
  return {
    send(channel, message) {
      if (kept.has(channel)) {
        latest.set(channel, message);
      }
      listening?.send(channel, message);
    },
    pageLoaded(page) {
      listening = page;
      for (const [channel, message] of latest) {
        page.send(channel, message);
      }
    },
    pageUnloaded() {
      listening = null;
    },
    forget(channel) {
      latest.delete(channel);
    },
  };
}
