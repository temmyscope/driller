# Building driller

How to set up, run, test and package driller on macOS, Windows and Linux, and
how a release is cut. For *why* packaging works the way it does (vendoring,
fuses, target natives), see [arc42.md §7 and §8](arc42.md#7-deployment-view).

**Status by platform.** What has actually been verified, so you know which steps
are tried and which are only set up:

| | macOS (Apple silicon) | Windows x64 | Linux x64 |
| --- | --- | --- | --- |
| Run from source (`npm start`) | ✅ the daily dev platform | not yet run | not yet run |
| Unit tests (`npm test`) | ✅ | not yet run | CI runs them on Ubuntu |
| e2e journeys | ✅ dev app and packaged | not yet run | not yet run |
| Package (`npm run package`) | ✅ | not yet run | ✅ cross-built from a Mac (x86-64 backend checked) |
| Installers (`npm run make`) | ✅ ZIP (2026-11-24) | via the release workflow, which has never run (no tag yet) | via the release workflow, which has never run |
| Released | no: packaged locally only | draft GitHub release, auto-updates | draft GitHub release, no auto-update |

Packaged startup and performance were measured on macOS on 2026-11-27
(`npm run e2e -- --bench`); Windows and Linux are still owed (`W-155` in
[deferred-work.md](deferred-work.md)). If you build on Windows or Linux and a
step here is wrong, fix it in this file in the same change.

## What you need on every platform

- **Node.js 24** (the version in `.nvmrc`). `engines` also allows 22.22.2+ and
  26+, and CI runs the checks on Node 22 too, but 24 is what the app is built
  with. With nvm: `nvm use`.
- **npm** (comes with Node). The repository is an npm workspace; use `npm ci`,
  not yarn or pnpm.
- **git**, since driller reads diffs with your local git.
- **Network access during install.** `npm ci` downloads npm packages, the
  graph backend (codebase-memory-mcp's postinstall fetches its native binary
  for your machine), node-llama-cpp's prebuilt natives, and on first launch
  Electron's own binary. Nothing else in the build needs the network, except
  a package made for *another* platform (see
  [Packaging for another platform](#packaging-for-another-platform)).

No C/C++ toolchain is needed: every native piece is prebuilt. If node-llama-cpp's
postinstall ever tries to compile llama.cpp (it should not, on x64 or Apple
silicon), install with `NODE_LLAMA_CPP_SKIP_DOWNLOAD=true` set, as CI and the
release workflow do. It skips only that fallback; the prebuilt natives still
install.

All commands below run from the repository root (`app/`).

## Set up and run from source

```bash
npm ci
```

```bash
npm start
```

`npm start` runs `electron-forge start`: Vite builds main, preload, the Graph
Service and the renderer, and opens the app with hot reload for the renderer.

Check that the graph backend installed:

```bash
ls node_modules/codebase-memory-mcp/bin/
```

It should hold a `codebase-memory-mcp` binary (`codebase-memory-mcp.exe` on
Windows). If it is missing, the postinstall was skipped or failed; rerun
`npm ci` with network access.

## The checks

Run these before committing. They are the same commands CI runs.

```bash
npm run -s typecheck; echo "exit $?"
```

```bash
npm run -s lint
```

```bash
npm test
```

- **Typecheck: read its exit code.** The test runner loads TypeScript without
  type-checking, so a type error can pass every test.
- **`npm run lint` also checks the GitHub workflows** with
  [actionlint](https://github.com/rhysd/actionlint), so a workflow GitHub
  would reject fails before you push it. It is a separate binary
  (`brew install actionlint` on macOS); without it the lint skips that check
  and says so. CI's lint gate installs a pinned release and fails if it is
  missing.
- **`npm test`** runs about 3,200 tests and refuses network access. DOM tests
  stretch their waits with the machine's load and on CI (`test/timeScale.ts`),
  so a busy machine slows them rather than failing them.
- **Node 22 runs in CI too.** Don't use `node:test`'s `mock.timers` in a DOM
  test: on Node 22 it prints an experimental-feature warning, and a DOM test
  fails on any console error. Stub `Date.now` instead.
- **One file or a few:** `node ./scripts/find-tests.mjs <test files…>`.

### e2e journeys

`npm run e2e` drives the real app through its journeys. It has only ever run
on macOS. It does not run on push; CI runs it on macOS only when started by
hand.

```bash
npm run e2e -- --report
```

- **Stop every codebase-memory-mcp first.** The preflight refuses while one is
  running, because the app starts its own. Close the tools that use it, then
  run `codebase-memory-mcp daemon stop`.
- **"CBM daemon could not start within 30000 ms" with none running.** A
  stopped codebase-memory-mcp can leave its lock files behind in
  `/private/tmp/cbm-daemon-<uid>/` (seen three times in December 2026), and
  every new copy, the app's included, then refuses to start. With no
  codebase-memory-mcp running, delete that folder; it is recreated on the
  next start.
- **One journey:** `npm run e2e -- --only <journey id>`. The option can be
  repeated.
- **Against a packaged build:** copy it outside the repository first, then
  `E2E_APP=<path>/driller.app/Contents/MacOS/driller npm run e2e`. Journeys
  `p1-5-6` and `p5-a` need the dev app.

## Packaging

There are two levels:

- **`npm run package`** builds the app folder only. Use it to try a build.
- **`npm run make`** builds the app folder and the installers for the platform
  you are on.

Both write to `apps/desktop/out/`.

| You are on | `npm run make` produces | In |
| --- | --- | --- |
| macOS | a ZIP of `driller.app` | `out/make/zip/darwin/<arch>/` |
| Windows | a Squirrel installer (`Setup.exe`, plus `.nupkg` and `RELEASES` for updates) | `out/make/squirrel.windows/x64/` |
| Linux | a `.deb` and an `.rpm` | `out/make/deb/x64/`, `out/make/rpm/x64/` |

The packaged app folder itself is `out/driller-<platform>-<arch>/`.

**Don't run a packaged build from inside the repository.** A build left in
`apps/desktop/out/` can resolve modules from the repository's own
`node_modules` and hide a missing dependency (this hid `W-164`). Copy it
somewhere else before you test it.

### macOS

```bash
npm run make
```

- **The build is unsigned.** That's fine on the Mac that built it.
- **Opening it on another Mac:** a downloaded copy is quarantined, and macOS
  says the app "is damaged" or can't be checked. Remove the quarantine on that
  Mac:

  ```bash
  xattr -dr com.apple.quarantine /Applications/driller.app
  ```

- **Not released.** macOS isn't part of the release workflow; it's packaged
  locally (founder decision, 2026-11-20).

### Windows

On a Windows x64 machine, with Node 24 and git installed:

```bash
npm ci
```

```bash
npm run make
```

**Signing.** The installer is unsigned unless both of these variables are set:

- `WINDOWS_CERTIFICATE_FILE`: the path to a `.pfx`.
- `WINDOWS_CERTIFICATE_PASSWORD`: its password.

Set one without the other and the build stops with an error saying so
(`packaging/windows-signing.ts`).

An unsigned installer makes SmartScreen warn "Windows protected your PC".
Users choose **More info → Run anyway**.

**Building Windows installers on macOS or Linux isn't set up.** Squirrel needs
Wine and Mono there, and that has never been tried. Use the release workflow
instead, or a Windows machine.

### Linux

On a Linux x64 machine (Ubuntu or Debian shown):

```bash
sudo apt-get install --yes rpm
```

```bash
npm ci
```

```bash
npm run make
```

- **What `make` needs.** The `.deb` needs `dpkg` and `fakeroot`, both standard
  on Debian and Ubuntu. The `.rpm` needs `rpmbuild`, from the `rpm` package
  installed above.
- **Installing.** Users install with `sudo apt install ./driller_*.deb` or
  `sudo dnf install ./driller-*.rpm`.
- **No auto-update on Linux.** To update, users install the next package by
  hand.

### Packaging for another platform

`package` can build for a platform or architecture other than the machine
you're on:

```bash
cd apps/desktop
```

```bash
npx electron-forge package --platform linux --arch x64
```

- **What gets fetched.** `packaging/target-natives.ts` puts the target's own
  native pieces in the build, checking each one before it uses it:
  - the graph backend, from codebase-memory-mcp's GitHub release, checked
    against the release's SHA-256 checksums;
  - node-llama-cpp's natives, from the lockfile's registry URLs, checked
    against the lockfile's integrity.

  If a check fails, the build stops and the app folder is left untouched.
- **Supported targets.** `darwin`, `linux` and `win32`, on `x64` or `arm64`.
- **Verified so far.** Only Linux x64 built from Apple silicon (2026-11-20).

This covers `package` only. Making installers for another platform needs that
platform's tools (see Windows and Linux above).

## Cutting a release

Releases are Windows x64 and Linux x64, built by
`.github/workflows/release.yml` (founder decision, 2026-11-20).

1. **Set the version.** Change `"version"` in `apps/desktop/package.json` and
   commit it.
2. **Tag that commit and push the tag.** The tag is `v` plus that version:

   ```bash
   git tag v0.1.0
   ```

   ```bash
   git push origin v0.1.0
   ```

   `scripts/check-release-tag.mjs` stops the workflow if the tag and the
   version don't match.
3. **The workflow builds both platforms.** It creates a **draft** release for
   the tag. A Windows runner and a Ubuntu runner then each run
   `electron-forge publish`, uploading their installers to that draft.
4. **Check the draft, then publish it.** Do this on GitHub: download each
   installer, try it, then press **Publish**. Nothing reaches users before
   then.
5. **Windows installs update themselves.** Once the release is published they
   update through update.electronjs.org (`main/auto-update.ts`). That service
   works only while the repository is public.

**Signing in the release workflow.** Add two repository secrets:

- `WINDOWS_CERTIFICATE_PFX_BASE64`: the `.pfx`, base64-encoded.
- `WINDOWS_CERTIFICATE_PASSWORD`: its password.

The workflow writes the certificate to a file and signs with it. Without these
secrets the installer is built unsigned and the log says so.

To redo a release, delete the draft and the tag, fix the problem, and tag
again. If a draft for the tag already exists, the workflow uploads into it.

## Where things are

| What | Where |
| --- | --- |
| Forge config: makers, publisher, fuses, the vendoring hook | `apps/desktop/forge.config.ts` |
| Copying runtime dependencies into the package | `apps/desktop/packaging/vendor-dependencies.ts` |
| The target's native pieces | `apps/desktop/packaging/target-natives.ts` |
| Windows signing settings | `apps/desktop/packaging/windows-signing.ts` |
| CI checks and the manual e2e job | `.github/workflows/ci.yml` |
| Workflow check (`npm run lint`'s actionlint step) | `scripts/lint-workflows.mjs` |
| Release workflow | `.github/workflows/release.yml` |
| Release tag check | `scripts/check-release-tag.mjs` |
| Node version | `.nvmrc` |
