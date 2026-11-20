/**
 * W-169: the native pieces a packaged app needs are the TARGET's, not the
 * build machine's.
 *
 * Two dependencies carry native code, and npm installs each only for the
 * machine it runs on: codebase-memory-mcp's postinstall downloads one backend
 * binary (this platform, this architecture), and node-llama-cpp's native
 * builds are optional dependencies npm installs only where their `os`/`cpu`
 * match. `forge.config.ts`'s vendoring copies what is installed, so a package
 * built for another target (Linux on a Mac, Windows on Linux, x64 on Apple
 * silicon) would ship natives its target cannot run, and fail to index
 * exactly as W-164 did.
 *
 * `installTargetNatives` puts the target's pieces in their place:
 *  - the backend binary from codebase-memory-mcp's own GitHub release (the
 *    archive its installer would choose on the target), checked against the
 *    release's `checksums.txt`;
 *  - node-llama-cpp's native packages for the target (the ones npm would
 *    install there), from the registry URLs in the lockfile, checked against
 *    the lockfile's integrity.
 * Everything is fetched and checked into a staging folder before the packaged
 * app is touched, so a failed check leaves it as it was. A build for the
 * build machine itself fetches nothing.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** A package target, in Electron's terms (`process.platform` / `process.arch`). */
export interface PackageTarget {
  platform: string;
  arch: string;
}

/** The parts of `package-lock.json` this reads. */
export interface PackageLock {
  packages: Record<string, { resolved?: string; integrity?: string; os?: string[]; cpu?: string[] }>;
}

export interface LlamaNativePackage {
  name: string;
  resolved: string;
  integrity: string;
}

const CBM_REPO = 'DeusData/codebase-memory-mcp';
const CBM_PLATFORMS: Readonly<Record<string, string>> = { darwin: 'darwin', linux: 'linux', win32: 'windows' };
// install.js names x64 `amd64` in its release archives.
const CBM_ARCHES: Readonly<Record<string, string>> = { x64: 'amd64', arm64: 'arm64' };
const LLAMA_SCOPE = 'node_modules/@node-llama-cpp/';

export function isBuildMachine(target: PackageTarget, host: PackageTarget = { platform: process.platform, arch: process.arch }): boolean {
  return target.platform === host.platform && target.arch === host.arch;
}

/** The release archive codebase-memory-mcp's installer would download on `target`, and the binary inside it. */
export function cbmArchiveFor(target: PackageTarget): { archive: string; binary: string } {
  const platform = CBM_PLATFORMS[target.platform];
  const arch = CBM_ARCHES[target.arch];
  if (platform === undefined || arch === undefined) {
    throw new Error(`codebase-memory-mcp ships no backend for ${target.platform}/${target.arch}.`);
  }
  // Same rules as its install.js: Linux uses the static "-portable" build
  // (the standard one needs glibc 2.38+), Windows a zip holding an .exe.
  const variant = platform === 'linux' ? '-portable' : '';
  const ext = platform === 'windows' ? 'zip' : 'tar.gz';
  return {
    archive: `codebase-memory-mcp-${platform}-${arch}${variant}.${ext}`,
    binary: platform === 'windows' ? 'codebase-memory-mcp.exe' : 'codebase-memory-mcp',
  };
}

/** node-llama-cpp's native packages npm would install on `target`: those whose `os` and `cpu` both include it. */
export function llamaNativePackagesFor(lock: PackageLock, target: PackageTarget): LlamaNativePackage[] {
  const found: LlamaNativePackage[] = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key.startsWith(LLAMA_SCOPE) || key.slice(LLAMA_SCOPE.length).includes('/')) continue;
    if (!entry.os?.includes(target.platform) || !entry.cpu?.includes(target.arch)) continue;
    if (entry.resolved === undefined || entry.integrity === undefined) {
      throw new Error(`The lockfile has no download for ${key.slice('node_modules/'.length)}.`);
    }
    found.push({ name: key.slice('node_modules/'.length), resolved: entry.resolved, integrity: entry.integrity });
  }
  return found;
}

/** The SHA-256 a release's `checksums.txt` (`<hex>  <name>` lines) gives for `archive`. */
export function expectedSha256(checksums: string, archive: string): string {
  for (const line of checksums.split(/\r?\n/)) {
    const [digest, name] = line.trim().split(/\s+/);
    if ((name === archive || name === `*${archive}`) && digest !== undefined && /^[0-9a-f]{64}$/i.test(digest)) {
      return digest.toLowerCase();
    }
  }
  throw new Error(`No checksum for ${archive} in the release's checksums.txt.`);
}

/** Throws unless `bytes` match the npm `integrity` string (`sha512-<base64>`; any listed hash may match). */
export function verifyIntegrity(bytes: Buffer, integrity: string, what: string): void {
  const matches = integrity.split(/\s+/).some((entry) => {
    const [algorithm, digest] = [entry.slice(0, entry.indexOf('-')), entry.slice(entry.indexOf('-') + 1)];
    return (algorithm === 'sha512' || algorithm === 'sha384' || algorithm === 'sha256') && createHash(algorithm).update(bytes).digest('base64') === digest;
  });
  if (!matches) {
    throw new Error(`${what} does not match the lockfile's integrity; refusing to package it.`);
  }
}

async function download(fetchFn: typeof fetch, url: string): Promise<Buffer> {
  const response = await fetchFn(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Downloading ${url} failed: HTTP ${response.status}.`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Extracts only `member` from a .tar.gz or .zip archive into `destDir`. */
function extractMember(archivePath: string, member: string, destDir: string): void {
  if (archivePath.endsWith('.zip') && process.platform === 'linux') {
    execFileSync('unzip', ['-o', '-q', archivePath, member, '-d', destDir]);
  } else {
    // bsdtar (macOS, Windows 10+) reads zip as well as tar.gz.
    execFileSync('tar', ['-xf', archivePath, '-C', destDir, member]);
  }
}

export interface InstallTargetNativesOptions {
  lock: PackageLock;
  fetch?: typeof fetch;
  host?: PackageTarget;
}

/** Replaces `buildPath`'s build-machine natives with `target`'s (see the module comment). */
export async function installTargetNatives(buildPath: string, target: PackageTarget, options: InstallTargetNativesOptions): Promise<void> {
  if (isBuildMachine(target, options.host)) {
    return;
  }
  const fetchFn = options.fetch ?? fetch;
  const nodeModules = path.join(buildPath, 'node_modules');
  const cbmDir = path.join(nodeModules, 'codebase-memory-mcp');
  const { version } = JSON.parse(fs.readFileSync(path.join(cbmDir, 'package.json'), 'utf8')) as { version: string };
  const { archive, binary } = cbmArchiveFor(target);
  const release = `https://github.com/${CBM_REPO}/releases/download/v${version}`;
  const llama = llamaNativePackagesFor(options.lock, target);

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'driller-target-natives-'));
  try {
    // 1. Fetch and check everything.
    const archiveBytes = await download(fetchFn, `${release}/${archive}`);
    const checksums = (await download(fetchFn, `${release}/checksums.txt`)).toString('utf8');
    const actual = createHash('sha256').update(archiveBytes).digest('hex');
    if (actual !== expectedSha256(checksums, archive)) {
      throw new Error(`${archive} does not match codebase-memory-mcp v${version}'s release checksum; refusing to package it.`);
    }
    const archivePath = path.join(staging, archive);
    fs.writeFileSync(archivePath, archiveBytes);
    const stagedBin = path.join(staging, 'bin');
    fs.mkdirSync(stagedBin);
    extractMember(archivePath, binary, stagedBin);
    if (!fs.existsSync(path.join(stagedBin, binary))) {
      throw new Error(`${archive} holds no ${binary}.`);
    }

    const stagedLlama = path.join(staging, 'llama');
    for (const pkg of llama) {
      const tarball = await download(fetchFn, pkg.resolved);
      verifyIntegrity(tarball, pkg.integrity, pkg.name);
      const tarballPath = path.join(staging, `${pkg.name.replace('/', '+')}.tgz`);
      fs.writeFileSync(tarballPath, tarball);
      const unpacked = path.join(staging, 'unpacked', pkg.name);
      fs.mkdirSync(unpacked, { recursive: true });
      execFileSync('tar', ['-xzf', tarballPath, '-C', unpacked]);
      fs.mkdirSync(path.dirname(path.join(stagedLlama, pkg.name)), { recursive: true });
      fs.renameSync(path.join(unpacked, 'package'), path.join(stagedLlama, pkg.name));
    }

    // 2. Only now change the packaged app.
    const binDir = path.join(cbmDir, 'bin');
    fs.rmSync(binDir, { recursive: true, force: true });
    fs.mkdirSync(binDir, { recursive: true });
    fs.cpSync(path.join(stagedBin, binary), path.join(binDir, binary));
    if (target.platform !== 'win32') {
      fs.chmodSync(path.join(binDir, binary), 0o755);
    }
    const llamaScope = path.join(nodeModules, '@node-llama-cpp');
    fs.rmSync(llamaScope, { recursive: true, force: true });
    if (llama.length > 0) {
      fs.cpSync(path.join(stagedLlama, '@node-llama-cpp'), llamaScope, { recursive: true });
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
