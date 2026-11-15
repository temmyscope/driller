/**
 * W-014 / W-015 through the real `index.ts` (`scoped-code-map-harness.ts`)
 * and real git: a diff that edits only inside `w1` marks `w1` changed and not
 * `w2`, its neighbour in `web/a.ts`; an edit to `api/server.ts`'s top-level
 * code (past both of its Nodes) marks neither `s1` nor `s2` and is reported
 * as a top-level change; an edit inside the type `T` names it as a changed
 * contract and marks no function.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { fetchMap, makeFixtureProject, removeHarnessTempDirs, startIndexTs } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
const GIT_AVAILABLE = spawnSync('git', ['--version']).status === 0;
let indexModule: typeof import('./index') | undefined;

const lines = (count: number): string[] => Array.from({ length: count }, (_, i) => `// line ${i + 1}`);
const write = (file: string, content: string[]): void => {
  mkdirSync(path.join(PROJECT, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(PROJECT, file), `${content.join('\n')}\n`);
};
const edit = (file: string, lineNumbers: number[]): void => {
  const content = lines(20);
  for (const n of lineNumbers) {
    content[n - 1] = `// edited line ${n}`;
  }
  write(file, content);
};

before(async () => {
  if (GIT_AVAILABLE) {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: PROJECT, stdio: 'pipe' });
    for (const file of ['web/a.ts', 'api/server.ts', 'web/types.ts']) {
      write(file, lines(20));
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'feature');
    edit('web/a.ts', [2, 11]); // inside w1 (1–5), not w2 (6–9); and top-level code at 11 (its folded Module is 1–12)
    edit('api/server.ts', [15]); // past s1 (1–4) and s2 (5–10)
    edit('web/types.ts', [5]); // inside the type T (3–9)
    git('commit', '-q', '-am', 'line-level');
  }
  indexModule = await startIndexTs(PROJECT);
  await fetchMap();
});
after(removeHarnessTempDirs);

describe('W-014 / W-015: diff scope by the lines that changed', { skip: !GIT_AVAILABLE && 'git is not installed' }, () => {
  it('only the Nodes whose lines changed; a top-level edit and a type edit change no function', { timeout: 30_000 }, async () => {
    assert.ok(indexModule);
    const result = await indexModule.computeDiffScopeResult(PROJECT, 'main');
    assert.equal(result.status, 'resolved', JSON.stringify(result));
    const resolved = result as Extract<typeof result, { status: 'resolved' }>;
    assert.deepEqual([...resolved.nodeIds].sort(), ['w1'], 'w2, s1 and s2 were not touched');
    assert.ok(resolved.topLevelFiles?.some((file) => file.file === 'web/a.ts'), 'the top-level edit in a file with Nodes is named');
    assert.ok(resolved.changedContracts?.some((contract) => contract.name === 'T'), 'the type edit is a changed contract');
  });
});
