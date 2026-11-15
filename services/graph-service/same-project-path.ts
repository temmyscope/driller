/**
 * W-067: whether two project paths name the same folder. The project-scoped
 * operations (the MCP tools among them) compared a caller's `projectPath` to
 * the active one with a raw `!==`, so a trailing separator, a `.`/`..`
 * segment, a symlink or — on a volume that ignores case — another case gave a
 * spurious "not the currently active project".
 *
 * Each path is resolved, then made real with the OS's own `realpath`
 * (`realpathSync.native`): it follows symlinks and returns the on-disk case,
 * so two spellings match exactly when the OS says they name one folder — on a
 * case-sensitive volume, two cases stay two folders. A path that cannot be
 * made real (missing, unreadable) is compared by its resolved form. Never
 * throws.
 */
import { realpathSync } from 'node:fs';
import path from 'node:path';

function canonical(projectPath: string): string {
  const resolved = path.resolve(projectPath);
  try {
    return realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

/** Whether `a` and `b` name the same project folder; `false` when `a` is absent. */
export function sameProjectPath(a: string | null | undefined, b: string): boolean {
  if (a === null || a === undefined) {
    return false;
  }
  return a === b || canonical(a) === canonical(b);
}
