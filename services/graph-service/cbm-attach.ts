/**
 * W-083 (founder decision 2026-11-13): attach to a codebase-memory-mcp that
 * is already running instead of failing to index.
 *
 * CBM runs one native daemon per user, shared by every client — a stdio
 * client is a thin shim onto it. A client from a different *build* is
 * refused even at the same version ("a conflicting CBM process is active
 * (build; active version 0.10.8, build …; requested version 0.10.8, build
 * …)"), and the user's own editor tooling usually installs a different
 * build from the one driller bundles. Probed live (2026-11-13): a client
 * spawned from the running daemon's own executable attaches in ~1.3 s, and
 * the daemon carries on afterwards.
 *
 * So: on a build conflict at the SAME version, find the running daemon's
 * executable — this user's own process only, and only a file actually named
 * `codebase-memory-mcp` — and spawn the client from it. Never across
 * versions: driller parses tool output whose shape a version can change.
 */
import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';

/** The two versions a build-conflict refusal names. */
export interface BuildConflict {
  activeVersion: string;
  requestedVersion: string;
}

const BUILD_CONFLICT =
  /conflicting CBM process is active \(build; active version ([^,\s]+), build [^;]*; requested version ([^,\s]+), build/;

/** CBM's build-conflict refusal, read from its stderr line, or `undefined` for anything else. */
export function parseBuildConflict(line: string | undefined): BuildConflict | undefined {
  const match = line === undefined ? null : BUILD_CONFLICT.exec(line);
  return match === null ? undefined : { activeVersion: match[1]!, requestedVersion: match[2]! };
}

/** The flag CBM's shim starts its daemon with. */
const DAEMON_FLAG = ' --cbm-daemon-internal';
const EXECUTABLE_NAMES = new Set(['codebase-memory-mcp', 'codebase-memory-mcp.exe']);

/**
 * The executable `uid`'s running CBM daemon was started from, read from
 * `ps -axo uid=,command=` output, or `undefined`. Only an absolute path to a
 * file named `codebase-memory-mcp` counts — never another user's process,
 * a bare name, or anything else that happens to carry the flag. A path
 * with spaces is kept whole (everything before the flag). Pure.
 */
export function cbmDaemonExecutable(psOutput: string, uid: number): string | undefined {
  for (const raw of psOutput.split('\n')) {
    const line = raw.trim();
    const match = /^(\d+)\s+(.*)$/.exec(line);
    if (match === null || Number(match[1]) !== uid || !match[2]!.endsWith(DAEMON_FLAG)) {
      continue;
    }
    const executable = match[2]!.slice(0, -DAEMON_FLAG.length).trim();
    if (path.isAbsolute(executable) && EXECUTABLE_NAMES.has(path.basename(executable))) {
      return executable;
    }
  }
  return undefined;
}

/**
 * This user's running CBM daemon, as the backend command a client spawns to
 * attach to it, or `undefined` — no daemon, a platform without `ps` or a
 * uid (Windows), an executable that is not there, or any failure. Never
 * throws.
 */
export async function findRunningCbmDaemon(): Promise<{ command: string; args: string[] } | undefined> {
  const uid = process.getuid?.();
  if (uid === undefined) {
    return undefined;
  }
  const psOutput = await new Promise<string | undefined>((resolve) => {
    execFile('ps', ['-axo', 'uid=,command='], { timeout: 5_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? undefined : stdout);
    });
  });
  const executable = psOutput === undefined ? undefined : cbmDaemonExecutable(psOutput, uid);
  if (executable === undefined) {
    return undefined;
  }
  try {
    await access(executable, constants.X_OK);
  } catch {
    return undefined;
  }
  return { command: executable, args: [] };
}
