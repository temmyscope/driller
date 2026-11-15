/**
 * W-164: the command that starts driller's own codebase-memory-mcp.
 *
 * The package's npm `bin.js` is only a shim: it finds the native binary the
 * package's postinstall downloaded into `bin/` and runs it with the same
 * argv. Running the shim meant running Node, and driller only had
 * `process.execPath` for that, which in a packaged app is the Electron
 * binary with the `RunAsNode` fuse off, so a packaged app could never start
 * its backend. Running the native binary directly needs no Node at all, and
 * is what W-083's attach path already does for a running daemon
 * (`cbm-attach.ts`), probed live on 2026-11-13.
 *
 * In a packaged app, module resolution finds the package inside `app.asar`,
 * but nothing inside an asar can be executed, so the binary is unpacked
 * beside it (forge.config.ts) and run from `app.asar.unpacked`.
 *
 * Pure: the filesystem check is passed in.
 */
import path from 'node:path';

/** A backend to spawn: the command and its arguments. */
export interface BackendBinaryCommand {
  command: string;
  args: string[];
}

export interface BackendBinaryInputs {
  /** codebase-memory-mcp's package directory, as module resolution found it. */
  packageDir: string;
  platform: NodeJS.Platform;
  /** Whether a file exists on disk. */
  exists: (file: string) => boolean;
}

/** The `app.asar` path segment exactly — never a folder whose name only starts with it. */
const ASAR_SEGMENT = /([\\/])app\.asar(?=[\\/]|$)/;

/** `file` as it sits on disk outside the asar: inside `app.asar.unpacked` when it was packed. */
function outsideAsar(file: string): string {
  return file.replace(ASAR_SEGMENT, '$1app.asar.unpacked');
}

/**
 * The native binary to spawn as driller's backend: no arguments of its own
 * (callers append theirs, such as `daemon stop`). Throws, naming the path and
 * how to get the binary, when it is not on disk — the package was installed
 * with `--ignore-scripts`, or a packaged app was built without it.
 */
export function backendBinaryCommand({ packageDir, platform, exists }: BackendBinaryInputs): BackendBinaryCommand {
  const name = platform === 'win32' ? 'codebase-memory-mcp.exe' : 'codebase-memory-mcp';
  const binary = outsideAsar(path.join(packageDir, 'bin', name));
  if (!exists(binary)) {
    throw new Error(
      `codebase-memory-mcp's native binary is missing (${binary}). ` +
        'Its install step downloads it; run `npm rebuild codebase-memory-mcp` to fetch it again.',
    );
  }
  return { command: binary, args: [] };
}
