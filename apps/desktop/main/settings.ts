/**
 * App settings persistence (AD-5).
 *
 * Structured app settings — here, just the Recent Projects list — are
 * persisted via `electron-store` under `app.getPath('userData')` (its
 * default `cwd`). driller is single-repo-at-a-time (UX-DR30): this list is
 * history to reopen from, not multiple simultaneously-open projects.
 */

import Store from 'electron-store';
import type { RecentProject } from '@driller/ipc-contracts';

import { isFirstOpen, withProjectKnown, withProjectOpened } from './recent-projects';

interface SettingsSchema {
  recentProjects: RecentProject[];
  /** W-085: every project opened (most recent first, capped), for the first-open rule. */
  knownProjects: string[];
}

/** The subset of electron-store's API this module actually uses. */
interface SettingsStore {
  get<K extends keyof SettingsSchema>(key: K, defaultValue: SettingsSchema[K]): SettingsSchema[K];
  set<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): void;
}

/**
 * Constructs the persisted settings store. A corrupted settings file (e.g.
 * hand-edited into invalid JSON) or an unwritable `userData` directory must
 * not crash the app before any window opens — fall back to an in-memory
 * store for the session instead.
 */
function createStore(): SettingsStore {
  try {
    return new Store<SettingsSchema>({
      name: 'driller-settings',
      defaults: {
        recentProjects: [],
        knownProjects: [],
      },
    });
  } catch (error) {
    console.error(
      'Failed to initialize persisted settings store; falling back to an in-memory store for this session.',
      error,
    );
    const inMemory: Partial<SettingsSchema> = {};
    return {
      get: (key, defaultValue) => inMemory[key] ?? defaultValue,
      set: (key, value) => {
        inMemory[key] = value;
      },
    };
  }
}

const store = createStore();

/** Returns recent projects, most-recently-opened first. */
export function listRecentProjects(): RecentProject[] {
  const value = store.get('recentProjects', []);
  // Guard against a corrupted/hand-edited persisted value that isn't
  // actually an array (would otherwise throw inside recordProjectOpened's
  // .filter() below).
  return Array.isArray(value) ? value : [];
}

/**
 * Records a project as just-opened, moving it to the front of the list, and
 * says whether it is the project's first-ever open (W-085: judged against
 * every project driller remembers opening, not only the ten listed).
 */
export function recordProjectOpened(projectPath: string): { project: RecentProject; firstOpen: boolean } {
  const project: RecentProject = {
    path: projectPath,
    name: pathBasename(projectPath),
    lastOpenedAt: new Date().toISOString(),
  };
  const recent = listRecentProjects();
  const known = store.get('knownProjects', []);
  const firstOpen = isFirstOpen(known, recent, projectPath);

  store.set('recentProjects', withProjectOpened(recent, project));
  store.set('knownProjects', withProjectKnown(known, projectPath));

  return { project, firstOpen };
}

function pathBasename(projectPath: string): string {
  // Trim a trailing separator so basename doesn't return '' for e.g. "/foo/".
  const trimmed = projectPath.replace(/[\\/]+$/, '');
  const segments = trimmed.split(/[\\/]/);
  return segments[segments.length - 1] || trimmed;
}


