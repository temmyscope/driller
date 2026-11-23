/**
 * W-118: the Recent Projects list rule, apart from the persisted store
 * (`settings.ts`) so it can be tested: most recently opened first, one entry
 * per folder however its path is spelled (`normalizePathForComparison`), and
 * at most `MAX_RECENT_PROJECTS`.
 */
import type { RecentProject } from '@driller/ipc-contracts';

import { normalizePathForComparison } from './project-path';

export const MAX_RECENT_PROJECTS = 10;

/** `stored` with `project` moved to the front; a stored value that is not a list counts as empty. */
export function withProjectOpened(stored: readonly RecentProject[], project: RecentProject): RecentProject[] {
  const existing = Array.isArray(stored) ? stored : [];
  const key = normalizePathForComparison(project.path);
  const others = existing.filter((entry) => normalizePathForComparison(entry.path) !== key);
  return [project, ...others].slice(0, MAX_RECENT_PROJECTS);
}

/**
 * W-085: how many projects driller remembers having opened, for the
 * first-open rule — far more than the ten the Recent list shows, so a
 * project that merely fell off that list is not greeted as new.
 */
export const MAX_KNOWN_PROJECTS = 1000;

/** `known` (most recently opened first) with `projectPath` moved to the front, at most `MAX_KNOWN_PROJECTS`; a stored value that is not a list counts as empty. */
export function withProjectKnown(known: readonly string[], projectPath: string): string[] {
  const existing = Array.isArray(known) ? known.filter((entry): entry is string => typeof entry === 'string') : [];
  const key = normalizePathForComparison(projectPath);
  return [projectPath, ...existing.filter((entry) => normalizePathForComparison(entry) !== key)].slice(0, MAX_KNOWN_PROJECTS);
}

/**
 * W-085: whether opening `projectPath` is its first-ever open — in neither
 * the projects driller remembers nor the Recent list (which an installation
 * from before W-085 remembered nothing beside).
 */
export function isFirstOpen(known: readonly string[], recent: readonly RecentProject[], projectPath: string): boolean {
  const key = normalizePathForComparison(projectPath);
  const knownPaths = Array.isArray(known) ? known.filter((entry): entry is string => typeof entry === 'string') : [];
  const recentPaths = Array.isArray(recent) ? recent.map((entry) => entry.path) : [];
  return ![...knownPaths, ...recentPaths].some((entry) => normalizePathForComparison(entry) === key);
}
