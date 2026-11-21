/**
 * W-119: resolving a Node's `file` under the open project, and reading its
 * lines — moved out of main/index.ts (the Electron entry) so they can be
 * tested on real folders (`source-files.test.ts`).
 */
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import type { ReadSourceRangeResult } from '@driller/ipc-contracts';

/**
 * Result of `resolveProjectFilePath`: either the `realpath`-resolved
 * absolute path (containment-checked, safe to pass to `readFile`/
 * `shell.openPath`/an editor URI), or an explicit containment-violation
 * error.
 */
export type ResolveProjectFilePathResult =
  | { status: 'ok'; absolutePath: string }
  | { status: 'error'; message: string };

/**
 * Resolves a Node's POSIX-relative `file` (AD-19) to an absolute, OS-native
 * path under `projectRoot` — the shared containment-checked resolution both
 * `handleReadSourceRange` (one-click-to-source, FR3/FR17 groundwork) and
 * `requestOpenInEditor` (Story 1.10, Phase 2, the external-editor hand-off)
 * call, extracted rather than duplicated (Boundaries & Constraints: "never
 * duplicated").
 *
 * Rejects a path that would resolve outside `projectRoot` — the Graph
 * Service backend is trusted for graph *content*, but a `file` value
 * reaching either caller still crosses the same untrusted IPC boundary as
 * any other renderer-supplied input (main/index.ts's existing
 * `projectOpenPath` validation is the precedent), so it's checked here
 * rather than assumed safe. Checked twice: once lexically (cheap, catches
 * an obvious `../`-escape even for a path that doesn't exist on disk), and
 * once against the `realpath`-resolved path (review finding: a symlink
 * *inside* `projectRoot` pointing outside it passes the lexical check alone
 * — `path.resolve()` never follows symlinks — and a consumer would then
 * happily follow it). `projectRoot` itself is resolved the same way before
 * the second comparison, since a legitimate project root can itself sit
 * behind a symlinked ancestor (e.g. macOS's `/tmp` -> `/private/tmp`) —
 * otherwise a perfectly legitimate file would fail containment because only
 * one side of the comparison got de-symlinked.
 */
export async function resolveProjectFilePath(
  projectRoot: string,
  file: string,
): Promise<ResolveProjectFilePathResult> {
  const absolutePath = path.resolve(projectRoot, file);
  const rootWithSep = projectRoot.endsWith(path.sep) ? projectRoot : projectRoot + path.sep;
  if (absolutePath !== projectRoot && !absolutePath.startsWith(rootWithSep)) {
    return { status: 'error', message: 'Resolved path is outside the project root.' };
  }

  let realAbsolutePath: string;
  let realRoot: string;
  try {
    [realAbsolutePath, realRoot] = await Promise.all([
      resolveRealPathIfExists(absolutePath),
      resolveRealPathIfExists(projectRoot),
    ]);
  } catch (error) {
    // An unexpected realpath failure (e.g. a permission error on an
    // intermediate directory) — reject explicitly rather than falling
    // through to a containment check against an unresolved path.
    return { status: 'error', message: error instanceof Error ? error.message : String(error) };
  }
  const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  if (realAbsolutePath !== realRoot && !realAbsolutePath.startsWith(realRootWithSep)) {
    return { status: 'error', message: 'Resolved path is outside the project root.' };
  }

  return { status: 'ok', absolutePath: realAbsolutePath };
}

/**
 * Resolves a Node's POSIX-relative `file` (AD-19) to an absolute, OS-native
 * path under `projectRoot` (via `resolveProjectFilePath`), and reads back
 * the `[startLine, endLine]` line range (1-indexed, inclusive) as read-only
 * raw source (Non-Goal: no editing surface). Line endings are normalized to
 * `\n` for display (see the `readFile` block below) — this returns the
 * requested lines' *content* verbatim, not necessarily the source file's
 * original bytes, so a CRLF/CR file's line terminators are not reproduced
 * byte-for-byte.
 *
 * This is a pure refactor of already-shipped, already-reviewed logic (Design
 * Notes) — `resolveProjectFilePath`'s extraction changes nothing about this
 * function's own behavior.
 */
export async function readSourceRange(
  projectRoot: string,
  file: string,
  startLine: number,
  endLine: number,
): Promise<ReadSourceRangeResult> {
  if (
    typeof file !== 'string' ||
    file.length === 0 ||
    !Number.isFinite(startLine) ||
    !Number.isFinite(endLine) ||
    startLine < 1 ||
    endLine < startLine
  ) {
    return { status: 'error', message: 'Invalid source range request.' };
  }

  const resolved = await resolveProjectFilePath(projectRoot, file);
  if (resolved.status === 'error') {
    return resolved;
  }

  try {
    const bytes = await readFile(resolved.absolutePath);
    // W-091: source is shown as UTF-8 text. A NUL byte early on marks a
    // binary file; bytes that are not valid UTF-8 mark another encoding.
    // Either would otherwise come back as replacement characters, unsaid.
    if (bytes.subarray(0, 8192).includes(0)) {
      return { status: 'error', message: `${file} looks like a binary file, so it has no source to show.` };
    }
    let raw: string;
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return { status: 'error', message: `${file} is not UTF-8 text; driller shows UTF-8 source only.` };
    }
    const lines = raw.split(/\r\n|\r|\n/);
    // A final line ending ends the last line; it does not start another.
    if (lines.length > 1 && lines.at(-1) === '') {
      lines.pop();
    }
    if (lines.length < endLine) {
      // The file is shorter than the Node's indexed range — it likely
      // shrank since the last index. Silently clamping and returning
      // whatever's left would look confident but be wrong (review finding
      // — the same honesty principle behind Story 1.2's coverage-gap
      // reporting), so this says so explicitly instead of guessing.
      return {
        status: 'error',
        message: `The file now has only ${lines.length} line(s), fewer than the requested range (${startLine}-${endLine}). It may have changed since the last index — try re-indexing.`,
      };
    }
    const content = lines.slice(startLine - 1, endLine).join('\n');
    return { status: 'ok', content };
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * `fs.promises.realpath`, tolerant of a not-yet-existing path: `readFile`
 * (the actual consumer, right after the containment check this feeds) will
 * itself fail with its own clear ENOENT-based error, so there's nothing
 * useful to resolve here — `candidate` is returned as-is rather than
 * treating "doesn't exist" as the same kind of failure as a genuine
 * realpath error (e.g. a permission error on an intermediate directory),
 * which the caller does still want to know about.
 */
async function resolveRealPathIfExists(candidate: string): Promise<string> {
  try {
    return await realpath(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return candidate;
    }
    throw error;
  }
}

/**
 * W-052: where "Open in external editor" should open `file` — resolved and
 * contained like `readSourceRange`, and refused when `startLine` is past the
 * file's end (the file shrank since it was indexed), rather than handing the
 * editor a line that no longer exists.
 */
export async function resolveEditorTarget(projectRoot: string, file: string, startLine: number): Promise<ResolveProjectFilePathResult> {
  const resolved = await resolveProjectFilePath(projectRoot, file);
  if (resolved.status === 'error') {
    return resolved;
  }
  let lineCount: number;
  try {
    const text = await readFile(resolved.absolutePath, 'utf8');
    const lines = text.split(/\r\n|\r|\n/);
    lineCount = lines.length > 1 && lines.at(-1) === '' ? lines.length - 1 : lines.length;
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : String(error) };
  }
  if (startLine > lineCount) {
    return {
      status: 'error',
      message: `${file} now has only ${lineCount} line(s), so line ${startLine} is gone. It may have changed since the last index — try re-indexing.`,
    };
  }
  return resolved;
}
