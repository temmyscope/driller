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
