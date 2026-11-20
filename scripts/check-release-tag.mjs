/**
 * W-146: `node scripts/check-release-tag.mjs <tag>` — exits non-zero unless
 * `<tag>` is `v` followed by `apps/desktop/package.json`'s version. The
 * release workflow runs it before building anything.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** Why `tag` cannot release `version`, or `null` when it can. */
export function releaseTagProblem(tag, version) {
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag)) {
    return `The tag ${tag} is not a release tag: release tags are v<version>, e.g. v${version}.`;
  }
  if (tag.slice(1) !== version) {
    return `The tag ${tag} does not match apps/desktop’s version ${version}: set the version, commit, then tag v${version}.`;
  }
  return null;
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { version } = JSON.parse(readFileSync(path.join(appRoot, 'apps', 'desktop', 'package.json'), 'utf8'));
  const problem = releaseTagProblem(process.argv[2] ?? '', version);
  if (problem !== null) {
    process.stderr.write(`${problem}\n`);
    process.exit(1);
  }
  process.stdout.write(`Releasing driller ${version}.\n`);
}
