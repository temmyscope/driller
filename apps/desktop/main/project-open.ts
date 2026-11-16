/**
 * W-170: whether a folder can be opened as a project, decided before anything
 * is recorded, spawned or indexed. Free of Electron imports so it runs under
 * `npm test` (the same reason `project-close.ts` sits beside `index.ts`).
 *
 * The folder is checked to exist first, because git detection cannot tell:
 * `detectGitRepo` walks up from a missing folder to an enclosing repository's
 * `.git` and reports a git repo. Found live on 2026-11-16 with a Recent
 * Projects entry deleted from its repository, which driller then asked the
 * backend to index, showing the user the backend's generic "Pipeline failed".
 *
 * A refused open leaves Recent Projects as it is: a folder on a drive that is
 * not mounted, or one moved and moved back, is there again next time.
 */
import fs from 'node:fs';
import type { GitDetectionResult, ProjectOpenResult } from '@driller/ipc-contracts';
import { detectGitRepo } from './git-detect';

export type FolderOpenDecision =
  | { kind: 'open'; git: GitDetectionResult }
  | { kind: 'refuse'; result: ProjectOpenResult };

/** The error codes that mean nothing is at the path any more. */
const GONE = new Set(['ENOENT', 'ENOTDIR']);

const refuse = (message: string): FolderOpenDecision => ({ kind: 'refuse', result: { status: 'error', message } });

/** Whether `folderPath` can be opened as a project, and its git relation when it can. */
export function decideFolderOpen(folderPath: string): FolderOpenDecision {
  let stats: fs.Stats;
  try {
    stats = fs.statSync(folderPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error';
    return GONE.has(code)
      ? refuse(`That folder no longer exists: ${folderPath}. It may have been moved or deleted.`)
      : refuse(`driller can't read that folder (${code}): ${folderPath}.`);
  }
  if (!stats.isDirectory()) {
    return refuse(`That is a file, not a folder: ${folderPath}.`);
  }

  const git = detectGitRepo(folderPath);
  return git.isGitRepo ? { kind: 'open', git } : { kind: 'refuse', result: { status: 'not-a-git-repo', path: folderPath } };
}
