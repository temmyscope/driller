/**
 * Qodo / PR-Agent ingestion, end to end against a real git repository and a
 * stand-in for `python3 -m pr_agent.cli --pr_url <branch> review`.
 *
 * The stand-in follows PR-Agent's own `LocalGitProvider` (read from its source,
 * `pr_agent/git_providers/local_git_provider.py`): it finds the repository from
 * its working directory, reads only git objects, and writes its review to the
 * `local.review_path` setting when one is given — `LOCAL__REVIEW_PATH`, by the
 * same `SECTION__KEY` convention as the `CONFIG__GIT_PROVIDER=local` the adapter
 * already relies on — and to `<repo root>/review.md` otherwise. It records
 * where it wrote, so a test can see where the review actually landed.
 *
 * What is pinned is AD-17: driller's ingestion never writes into the user's
 * repository, and never deletes anything there either.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { runQodoIngestion } from './qodo-adapter';

const GIT_AVAILABLE = spawnSync('git', ['--version']).status === 0;
const RUNNING_AS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

/** A review in the shape the parser reads: one finding in each of two Nodes, PR-level risk medium. */
const REVIEW_MD = [
  '## PR Reviewer Guide',
  '',
  '**Estimated risk:** medium',
  '',
  '### Key issues to review',
  '',
  '- `src/billing.ts:4` — the retry loop never gives up on a declined card.',
  '- `src/receipts.ts:12` — the total is formatted before tax is applied.',
  '',
].join('\n');

const node = (id: string, file: string, startLine: number, endLine: number): CodeMapNode => ({
  id,
  name: id,
  file,
  startLine,
  endLine,
  kind: 'Function',
  summaryStatus: 'pending',
  riskSignals: [],
});
const NODES: CodeMapNode[] = [
  node('src/billing.ts::chargeCard', 'src/billing.ts', 1, 9),
  node('src/receipts.ts::formatTotal', 'src/receipts.ts', 10, 20),
];

/** PR-Agent's `LocalGitProvider`, reduced to the behaviour that decides where files land. */
const FAKE_PR_AGENT = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (process.env.FAKE_PR_AGENT_MODE === 'missing') {
  process.stderr.write("No module named 'pr_agent'\\n");
  process.exit(1);
}
if (args[0] !== '-m' || args[1] !== 'pr_agent.cli' || !args.includes('review')) {
  process.stderr.write('unexpected invocation: ' + args.join(' ') + '\\n');
  process.exit(2);
}
if (process.env.CONFIG__GIT_PROVIDER !== 'local') {
  process.stderr.write('CONFIG__GIT_PROVIDER is not local\\n');
  process.exit(3);
}
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const configured = process.env.FAKE_PR_AGENT_MODE === 'ignores-review-path' ? undefined : process.env.LOCAL__REVIEW_PATH;
const out = configured || path.join(root, 'review.md');
fs.writeFileSync(out, process.env.FAKE_REVIEW_MD);
fs.appendFileSync(process.env.FAKE_PR_AGENT_LOG, out + '\\n');
`;

let scratch: string;
let repo: string;
let log: string;
const savedEnv: Record<string, string | undefined> = {};

function git(...args: string[]): void {
  execFileSync('git', ['-c', 'user.email=dev@example.com', '-c', 'user.name=Dev', ...args], { cwd: repo, stdio: 'ignore' });
}

/** A repository on a feature branch off `main`, the way an agent leaves one for review. */
function makeRepo(): void {
  repo = path.join(scratch, 'shop');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'src/billing.ts'), 'export function chargeCard() {}\n');
  git('add', '.');
  git('commit', '-q', '-m', 'billing');
  git('checkout', '-q', '-b', 'agent/retry-declined-cards');
  writeFileSync(path.join(repo, 'src/receipts.ts'), 'export function formatTotal() {}\n');
  git('add', '.');
  git('commit', '-q', '-m', 'receipts');
}

/** Where the stand-in wrote its review, in order. */
const writtenTo = (): string[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
const insideRepo = (file: string) => !path.relative(repo, file).startsWith('..');
const repoIsClean = () => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: repo, encoding: 'utf8' }) === '';

function setEnv(name: string, value: string | undefined): void {
  if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeEach(() => {
  // Real path, not os.tmpdir()'s: on macOS that sits under /var, a symlink to
  // /private/var, while git reports the resolved path. Comparing the two
  // spellings made a review written inside the repository look outside it.
  scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'driller-qodo-')));
  const bin = path.join(scratch, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'python3'), FAKE_PR_AGENT, { mode: 0o755 });
  log = path.join(scratch, 'pr-agent-writes.log');
  setEnv('PATH', `${bin}${path.delimiter}${process.env.PATH ?? ''}`);
  setEnv('FAKE_REVIEW_MD', REVIEW_MD);
  setEnv('FAKE_PR_AGENT_LOG', log);
  setEnv('FAKE_PR_AGENT_MODE', undefined);
  makeRepo();
});

afterEach(() => {
  chmodSync(repo, 0o755);
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    delete savedEnv[name];
  }
  rmSync(scratch, { recursive: true, force: true });
});

describe('reviewing an agent branch with Qodo / PR-Agent', { skip: !GIT_AVAILABLE && 'git is not installed' }, () => {
  it('reviews a repository driller is not allowed to write to', { skip: RUNNING_AS_ROOT && 'root ignores directory permissions' }, async () => {
    chmodSync(repo, 0o555);
    const result = await runQodoIngestion(repo, NODES);
    assert.equal(result.status, 'ok', JSON.stringify(result));
  });

  it('keeps its review outside the repository, and removes it afterwards', async () => {
    const result = await runQodoIngestion(repo, NODES);
    assert.equal(result.status, 'ok', JSON.stringify(result));
    const [written] = writtenTo();
    assert.ok(written, 'PR-Agent wrote a review');
    assert.equal(insideRepo(written), false, `the review was written inside the repository, at ${written}`);
    assert.equal(existsSync(written), false, 'the review is gone once the pass is over');
    assert.ok(repoIsClean(), 'the repository is exactly as it was');
  });

  it('runs even when the user has their own review.md, and leaves it exactly as it was', async () => {
    const theirs = path.join(repo, 'review.md');
    writeFileSync(theirs, '# My notes for Friday\n');
    const result = await runQodoIngestion(repo, NODES);
    assert.equal(result.status, 'ok', JSON.stringify(result));
    assert.equal(readFileSync(theirs, 'utf8'), '# My notes for Friday\n');
  });

  it('puts each finding on the Node it falls in, at the PR-level risk', async () => {
    const result = await runQodoIngestion(repo, NODES);
    assert.ok(result.status === 'ok', JSON.stringify(result));
    assert.deepEqual(Object.keys(result.findingsByNodeId).sort(), ['src/billing.ts::chargeCard', 'src/receipts.ts::formatTotal']);
    const [charge] = result.findingsByNodeId['src/billing.ts::chargeCard']!;
    assert.equal(charge!.sourceTool, 'Qodo');
    assert.equal(charge!.severity, 'major');
    assert.match(charge!.finding, /never gives up on a declined card/);
  });

  it('reports a PR-Agent that writes into the repository anyway, and does not delete what it wrote', async () => {
    setEnv('FAKE_PR_AGENT_MODE', 'ignores-review-path');
    const result = await runQodoIngestion(repo, NODES);
    assert.equal(result.status, 'error', JSON.stringify(result));
    const intoRepo = path.join(repo, 'review.md');
    assert.ok(result.status === 'error' && result.message.includes(intoRepo), 'the message names the file PR-Agent left');
    assert.ok(existsSync(intoRepo), 'driller deletes nothing in the repository, even a file a tool put there');
  });

  it('says PR-Agent is not installed when Python cannot find it', async () => {
    setEnv('FAKE_PR_AGENT_MODE', 'missing');
    const result = await runQodoIngestion(repo, NODES);
    assert.equal(result.status, 'tool-not-found');
    assert.ok(repoIsClean());
  });

  it('does not run PR-Agent when there is no default branch to review against', async () => {
    git('branch', '-q', '-m', 'main', 'trunk');
    const result = await runQodoIngestion(repo, NODES);
    assert.equal(result.status, 'no-base-ref-resolvable');
    assert.deepEqual(writtenTo(), [], 'PR-Agent was never invoked');
  });
});
