/**
 * W-169: a package built for another platform or architecture than the build
 * machine must carry that target's native pieces, not the build machine's —
 * codebase-memory-mcp's backend binary (fetched from its GitHub release and
 * checked against the release's SHA-256 list) and node-llama-cpp's native
 * packages (fetched from the npm registry and checked against the lockfile's
 * integrity). A build for the build machine itself changes nothing.
 *
 * `installTargetNatives` runs against a temp "packaged app" and a fake
 * `fetch` serving real archives made here, so nothing touches the network.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  cbmArchiveFor,
  expectedSha256,
  installTargetNatives,
  isBuildMachine,
  llamaNativePackagesFor,
  verifyIntegrity,
  type PackageLock,
} from './target-natives';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOCK = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8')) as PackageLock;

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'driller-target-natives-'));
  made.push(dir);
  return dir;
}

describe('W-169: which backend archive a target needs', () => {
  it('Linux gets the static "portable" build, Windows the zip with an .exe, macOS its own; x64 is named amd64', () => {
    assert.deepEqual(cbmArchiveFor({ platform: 'linux', arch: 'x64' }), {
      archive: 'codebase-memory-mcp-linux-amd64-portable.tar.gz',
      binary: 'codebase-memory-mcp',
    });
    assert.deepEqual(cbmArchiveFor({ platform: 'win32', arch: 'x64' }), {
      archive: 'codebase-memory-mcp-windows-amd64.zip',
      binary: 'codebase-memory-mcp.exe',
    });
    assert.deepEqual(cbmArchiveFor({ platform: 'darwin', arch: 'arm64' }), {
      archive: 'codebase-memory-mcp-darwin-arm64.tar.gz',
      binary: 'codebase-memory-mcp',
    });
  });

  it('a target the backend does not ship for is refused by name', () => {
    assert.throws(() => cbmArchiveFor({ platform: 'linux', arch: 'ia32' }), /linux\/ia32/);
  });

  it('only a build for this very machine counts as the build machine', () => {
    assert.equal(isBuildMachine({ platform: 'darwin', arch: 'arm64' }, { platform: 'darwin', arch: 'arm64' }), true);
    assert.equal(isBuildMachine({ platform: 'darwin', arch: 'x64' }, { platform: 'darwin', arch: 'arm64' }), false);
    assert.equal(isBuildMachine({ platform: 'win32', arch: 'x64' }, { platform: 'darwin', arch: 'x64' }), false);
  });
});

describe('W-169: which node-llama-cpp natives a target needs, from the lockfile', () => {
  const names = (target: Parameters<typeof llamaNativePackagesFor>[1]) => llamaNativePackagesFor(LOCK, target).map((pkg) => pkg.name).sort();

  it('Windows x64 gets the Windows packages npm would install there, and nothing for macOS or Linux', () => {
    const win = names({ platform: 'win32', arch: 'x64' });
    assert.ok(win.includes('@node-llama-cpp/win-x64'));
    assert.ok(win.includes('@node-llama-cpp/win-x64-vulkan'));
    assert.ok(win.every((name) => name.startsWith('@node-llama-cpp/win-')), win.join(', '));
  });

  it('Linux x64 gets linux-x64 and its GPU variants, never riscv64', () => {
    const linux = names({ platform: 'linux', arch: 'x64' });
    assert.ok(linux.includes('@node-llama-cpp/linux-x64'));
    assert.ok(linux.includes('@node-llama-cpp/linux-x64-cuda'));
    assert.ok(!linux.includes('@node-llama-cpp/linux-riscv64'));
    assert.ok(linux.every((name) => name.startsWith('@node-llama-cpp/linux-')), linux.join(', '));
  });

  it('each comes with the registry tarball and the integrity to check it against', () => {
    for (const pkg of llamaNativePackagesFor(LOCK, { platform: 'win32', arch: 'x64' })) {
      assert.match(pkg.resolved, /^https:\/\/registry\.npmjs\.org\/@node-llama-cpp\//, pkg.name);
      assert.match(pkg.integrity, /^sha512-/, pkg.name);
    }
  });
});

describe('W-169: checking what was downloaded', () => {
  it('reads an archive’s SHA-256 from a release checksums list', () => {
    const digest = 'a'.repeat(64);
    assert.equal(expectedSha256(`${'b'.repeat(64)}  other.tar.gz\n${digest}  wanted.zip\n`, 'wanted.zip'), digest);
    assert.throws(() => expectedSha256(`${digest}  other.tar.gz\n`, 'wanted.zip'), /No checksum for wanted\.zip/);
  });

  it('accepts bytes matching an npm integrity string and refuses tampered ones', () => {
    const bytes = Buffer.from('the real package');
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    verifyIntegrity(bytes, integrity, 'pkg');
    assert.throws(() => verifyIntegrity(Buffer.from('a tampered package'), integrity, 'pkg'), /pkg.*integrity/i);
  });
});

/** A packaged app as the build machine (macOS arm64) leaves it: its backend binary and its llama native. */
function hostPackagedApp(): string {
  const buildPath = tempDir();
  const cbm = path.join(buildPath, 'node_modules', 'codebase-memory-mcp');
  mkdirSync(path.join(cbm, 'bin'), { recursive: true });
  writeFileSync(path.join(cbm, 'package.json'), JSON.stringify({ name: 'codebase-memory-mcp', version: '9.9.9' }));
  writeFileSync(path.join(cbm, 'bin', 'codebase-memory-mcp'), 'mac binary');
  const metal = path.join(buildPath, 'node_modules', '@node-llama-cpp', 'mac-arm64-metal');
  mkdirSync(metal, { recursive: true });
  writeFileSync(path.join(metal, 'package.json'), '{"name":"@node-llama-cpp/mac-arm64-metal"}');
  return buildPath;
}

/** A Linux release archive holding a fake backend binary, and an npm tarball for one llama package. */
function releaseFiles(): { archive: Buffer; npmTarball: Buffer } {
  const work = tempDir();
  writeFileSync(path.join(work, 'codebase-memory-mcp'), 'linux binary');
  writeFileSync(path.join(work, 'LICENSE'), 'MIT');
  execFileSync('tar', ['-czf', path.join(work, 'cbm.tar.gz'), '-C', work, 'codebase-memory-mcp', 'LICENSE']);
  mkdirSync(path.join(work, 'package'));
  writeFileSync(path.join(work, 'package', 'package.json'), '{"name":"@node-llama-cpp/linux-x64"}');
  execFileSync('tar', ['-czf', path.join(work, 'pkg.tgz'), '-C', work, 'package']);
  return { archive: readFileSync(path.join(work, 'cbm.tar.gz')), npmTarball: readFileSync(path.join(work, 'pkg.tgz')) };
}

function fakeFetch(files: Record<string, Buffer | string>): typeof fetch {
  return (async (url: string | URL) => {
    const body = files[String(url)];
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(typeof body === 'string' ? body : new Uint8Array(body), { status: 200 });
  }) as typeof fetch;
}

describe('W-169: a cross build swaps in the target’s natives', () => {
  const LINUX = { platform: 'linux', arch: 'x64' } as const;
  const RELEASE = 'https://github.com/DeusData/codebase-memory-mcp/releases/download/v9.9.9';

  it('a Linux build made on a Mac ships the Linux backend and Linux llama package, and no Mac ones', async () => {
    const buildPath = hostPackagedApp();
    const { archive, npmTarball } = releaseFiles();
    const sha = createHash('sha256').update(archive).digest('hex');
    const lock: PackageLock = {
      packages: {
        'node_modules/@node-llama-cpp/linux-x64': {
          resolved: 'https://registry.npmjs.org/@node-llama-cpp/linux-x64/-/linux-x64-1.0.0.tgz',
          integrity: `sha512-${createHash('sha512').update(npmTarball).digest('base64')}`,
          os: ['linux'],
          cpu: ['x64'],
        },
        'node_modules/@node-llama-cpp/mac-arm64-metal': { resolved: 'x', integrity: 'sha512-x', os: ['darwin'], cpu: ['arm64'] },
      },
    };
    await installTargetNatives(buildPath, LINUX, {
      lock,
      host: { platform: 'darwin', arch: 'arm64' },
      fetch: fakeFetch({
        [`${RELEASE}/codebase-memory-mcp-linux-amd64-portable.tar.gz`]: archive,
        [`${RELEASE}/checksums.txt`]: `${sha}  codebase-memory-mcp-linux-amd64-portable.tar.gz\n`,
        'https://registry.npmjs.org/@node-llama-cpp/linux-x64/-/linux-x64-1.0.0.tgz': npmTarball,
      }),
    });

    const bin = path.join(buildPath, 'node_modules', 'codebase-memory-mcp', 'bin');
    assert.deepEqual(readdirSync(bin), ['codebase-memory-mcp']);
    assert.equal(readFileSync(path.join(bin, 'codebase-memory-mcp'), 'utf8'), 'linux binary');
    assert.deepEqual(readdirSync(path.join(buildPath, 'node_modules', '@node-llama-cpp')), ['linux-x64']);
    assert.ok(existsSync(path.join(buildPath, 'node_modules', '@node-llama-cpp', 'linux-x64', 'package.json')));
  });

  it('a backend archive that does not match the release checksum is refused, and the packaged app is left as it was', async () => {
    const buildPath = hostPackagedApp();
    const { archive } = releaseFiles();
    await assert.rejects(
      installTargetNatives(buildPath, LINUX, {
        lock: { packages: {} },
        host: { platform: 'darwin', arch: 'arm64' },
        fetch: fakeFetch({
          [`${RELEASE}/codebase-memory-mcp-linux-amd64-portable.tar.gz`]: archive,
          [`${RELEASE}/checksums.txt`]: `${'0'.repeat(64)}  codebase-memory-mcp-linux-amd64-portable.tar.gz\n`,
        }),
      }),
      /checksum/i,
    );
    assert.equal(readFileSync(path.join(buildPath, 'node_modules', 'codebase-memory-mcp', 'bin', 'codebase-memory-mcp'), 'utf8'), 'mac binary');
  });

  it('a build for the build machine itself fetches nothing and changes nothing', async () => {
    const buildPath = hostPackagedApp();
    await installTargetNatives(buildPath, { platform: 'darwin', arch: 'arm64' }, {
      lock: { packages: {} },
      host: { platform: 'darwin', arch: 'arm64' },
      fetch: (() => {
        throw new Error('fetched on a native build');
      }) as unknown as typeof fetch,
    });
    assert.equal(readFileSync(path.join(buildPath, 'node_modules', 'codebase-memory-mcp', 'bin', 'codebase-memory-mcp'), 'utf8'), 'mac binary');
  });
});
