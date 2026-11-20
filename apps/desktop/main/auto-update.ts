/**
 * W-146: whether this install updates itself, and from where. Pure, so the
 * rule is testable apart from Electron; main/index.ts acts on it with
 * update-electron-app, which asks update.electronjs.org for the latest
 * published (never draft) GitHub release of `AUTO_UPDATE_REPO`.
 *
 * Only Windows (founder, 2026-11-20): it is the one released platform with an
 * updater. macOS is packaged locally and unsigned, which Squirrel.Mac
 * refuses; Linux installs come as .deb/.rpm with no updater.
 */
export const AUTO_UPDATE_REPO = 'temmyscope/driller';

export type AutoUpdatePlan =
  | { update: true; repo: string }
  | { update: false; reason: 'development' | 'not-released' | 'no-updater' };

export function autoUpdatePlan({ platform, isPackaged }: { platform: NodeJS.Platform; isPackaged: boolean }): AutoUpdatePlan {
  if (!isPackaged) {
    return { update: false, reason: 'development' };
  }
  if (platform === 'win32') {
    return { update: true, repo: AUTO_UPDATE_REPO };
  }
  return { update: false, reason: platform === 'darwin' ? 'not-released' : 'no-updater' };
}
