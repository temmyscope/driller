import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { PublisherGithub } from '@electron-forge/publisher-github';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

import { installTargetNatives, type PackageLock } from './packaging/target-natives';
import { vendorExternalDependencies } from './packaging/vendor-dependencies';
import { windowsSigningFromEnv } from './packaging/windows-signing';

// Story 1.5 (Phase 1) / W-117: the runtime externals Vite leaves as real
// `require()`s, vendored into the packaged app with their dependency closure
// by `packaging/vendor-dependencies.ts` (npm workspaces hoist everything to
// the repository root, so `apps/desktop` has no node_modules of its own).
// W-164: `codebase-memory-mcp` is the graph backend itself. Left out, a
// packaged app could not index at all (verified 2026-11-14: 0 of the asar's
// 3,362 entries, MODULE_NOT_FOUND from any real install location). Only its
// own directory is needed — it has no dependencies — and that directory holds
// the native binary its postinstall downloaded, for this build machine's
// platform and architecture only.
const EXTERNAL_RUNTIME_DEPENDENCIES = ['node-llama-cpp', 'codebase-memory-mcp'];

// W-164: nothing inside an asar can be executed, so the backend's native
// binary is unpacked beside it; `backend-binary.ts` runs it from there. The
// auto-unpack-natives plugin adds its own `*.node` glob to this one.
const ASAR_UNPACK = '**/node_modules/codebase-memory-mcp/bin/**';

const config: ForgeConfig = {
  packagerConfig: {
    asar: { unpack: ASAR_UNPACK },
    // P4-1: app icon. Forge picks icon.icns (macOS) / icon.ico (Windows);
    // generated from the founder's icon/logo.png mark.
    icon: 'assets/icon/icon',
    afterCopy: [
      (buildPath, _electronVersion, platform, arch, callback) => {
        try {
          vendorExternalDependencies(buildPath, EXTERNAL_RUNTIME_DEPENDENCIES, path.dirname(fileURLToPath(import.meta.url)));
        } catch (error) {
          callback(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        // W-169: what was vendored is the build machine's natives; a package
        // for another platform or architecture gets its own, fetched and
        // checked (`packaging/target-natives.ts`).
        const lock = JSON.parse(fs.readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8')) as PackageLock;
        installTargetNatives(buildPath, { platform, arch }, { lock }).then(
          () => callback(),
          (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
        );
      },
    ],
  },
  rebuildConfig: {},
  // W-146: `electron-forge publish` (the release workflow) uploads each
  // platform's installers into the draft release the workflow made for the
  // tag; a person publishes it. Windows installs then update from it.
  publishers: [
    new PublisherGithub({
      repository: { owner: 'temmyscope', name: 'driller' },
      draft: true,
      prerelease: false,
    }),
  ],
  makers: [
    // W-146: signed only when the release workflow provides a certificate.
    new MakerSquirrel({ setupIcon: 'assets/icon/icon.ico', ...windowsSigningFromEnv(process.env) }),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({ options: { icon: 'assets/icon/icon.png' } }),
    new MakerDeb({ options: { icon: 'assets/icon/icon.png' } }),
  ],
  plugins: [
    // AD-3: packaging uses Electron Forge with auto-unpack-natives so the
    // app's native module, node-llama-cpp (Story 1.5 Phase 1), is unpacked
    // from the asar correctly. (codebase-memory-mcp's binary is unpacked by
    // `ASAR_UNPACK` above; there are no tree-sitter bindings.)
    new AutoUnpackNativesPlugin({}),
    new VitePlugin({
      build: [
        {
          entry: { main: 'main/index.ts' },
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: { preload: 'preload/index.ts' },
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
        {
          // The Graph Service subprocess (AD-1). It is not "main process"
          // code, but the plugin only distinguishes 'main' | 'preload'
          // build targets, and 'main' gets the right treatment here: a
          // plain Node/Electron-builtins-external CJS bundle, output
          // alongside main.js so `utilityProcess.fork` can find it at
          // `path.join(__dirname, 'graph-service.js')`.
          entry: { 'graph-service': '../../services/graph-service/index.ts' },
          config: 'vite.graph-service.config.ts',
          target: 'main',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
