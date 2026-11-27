/**
 * `node scripts/lint-workflows.mjs [files…]`, the second half of
 * `npm run lint`: runs actionlint on `.github/workflows/` (or the files
 * given), so a workflow GitHub would reject fails here, before it is pushed.
 *
 * actionlint is a Go binary, not an npm package. Without it a local lint
 * skips this check and says so; with `DRILLER_REQUIRE_ACTIONLINT=1` (CI's
 * lint gate, which installs a pinned, checksum-checked release) a missing
 * binary fails instead.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** What to do when actionlint is not on PATH. */
export function missingActionlint(required) {
  if (required) {
    return {
      exitCode: 1,
      message: 'actionlint is not installed, and DRILLER_REQUIRE_ACTIONLINT is set: the workflows cannot be checked.',
    };
  }
  return {
    exitCode: 0,
    message:
      'actionlint is not installed, so the GitHub workflows were not checked (CI checks them). ' +
      'Install it to check them here: brew install actionlint, or see https://github.com/rhysd/actionlint.',
  };
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const result = spawnSync('actionlint', process.argv.slice(2), { cwd: appRoot, stdio: 'inherit' });
  if (result.error !== undefined && result.error.code === 'ENOENT') {
    const outcome = missingActionlint(process.env.DRILLER_REQUIRE_ACTIONLINT === '1');
    process.stderr.write(`${outcome.message}\n`);
    process.exit(outcome.exitCode);
  }
  if (result.error !== undefined) throw result.error;
  process.exit(result.status ?? 1);
}
