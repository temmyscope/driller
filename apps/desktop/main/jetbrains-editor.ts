/**
 * W-047 (founder decision 2026-11-13): which JetBrains IDE "Open in editor"
 * dispatches to. Every IntelliJ-platform IDE registers its own URL scheme
 * (`webstorm://`, `pycharm://`, …) taking the same `open?file=…&line=…`
 * query as IntelliJ IDEA's `idea://`. driller used to dispatch `idea://`
 * only, so a machine with WebStorm or PyCharm but no IDEA got "Editor not
 * found". Now the scheme is the one an installed IDE answers to.
 *
 * Electron-free: `handlerFor` is `app.getApplicationNameForProtocol` in
 * main (the app registered for a URL's scheme, '' for none), so this is
 * testable without Electron.
 */

/**
 * The IntelliJ-platform IDE schemes, in the order one is picked when the
 * user has not chosen: IntelliJ IDEA first, so a machine with IDEA behaves
 * exactly as before.
 */
export const JETBRAINS_SCHEMES = [
  'idea',
  'webstorm',
  'pycharm',
  'goland',
  'phpstorm',
  'rubymine',
  'clion',
  'rider',
] as const;

export interface InstalledJetBrainsProduct {
  /** The URL scheme, without `://`. */
  scheme: string;
  /** The registered app's display name, as the OS reports it. */
  name: string;
}

/**
 * Every JetBrains IDE registered on this machine, in `JETBRAINS_SCHEMES`
 * order. A lookup that throws counts as not installed. Never throws.
 */
export function installedJetBrainsProducts(handlerFor: (url: string) => string): InstalledJetBrainsProduct[] {
  const installed: InstalledJetBrainsProduct[] = [];
  for (const scheme of JETBRAINS_SCHEMES) {
    let name = '';
    try {
      name = handlerFor(`${scheme}://`).trim();
    } catch {
      name = '';
    }
    if (name.length > 0) {
      installed.push({ scheme, name });
    }
  }
  return installed;
}

/**
 * The URL that opens `encodedPath` at `line` in a JetBrains IDE: the
 * `preferred` scheme when it is installed, else the first installed one,
 * else `idea://` — when nothing can be detected (a platform whose handler
 * lookup finds nothing) driller still tries what it always did, never less.
 */
export function jetbrainsOpenUrl(
  installed: readonly InstalledJetBrainsProduct[],
  encodedPath: string,
  line: number,
  preferred?: string,
): string {
  const scheme =
    installed.find((product) => product.scheme === preferred)?.scheme ?? installed[0]?.scheme ?? 'idea';
  return `${scheme}://open?file=${encodedPath}&line=${line}`;
}

/**
 * A JetBrains choice that crossed the contextBridge or was read back from
 * the hand-editable settings file: one of `JETBRAINS_SCHEMES`, else `null`
 * (none chosen) — never an arbitrary string that would end up as the
 * scheme of a URL handed to the OS.
 */
export function coerceJetBrainsProduct(value: unknown): string | null {
  return typeof value === 'string' && (JETBRAINS_SCHEMES as readonly string[]).includes(value) ? value : null;
}
