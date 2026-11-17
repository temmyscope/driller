/**
 * Qodo Merge / PR-Agent CLI adapter (Story 2.3, Phase 3).
 *
 * driller's second PR-bot ingestion adapter — reuses Phase 2's
 * `resolveDefaultBranch` (`git-base-ref.ts`) and `runSafeSubprocess`
 * (`subprocess-runner.ts`, widened this phase with an optional `env` option)
 * unchanged, plus `@driller/graph-contracts`'s `findEnclosingNode`, exactly
 * the same grouping step Phase 2's CodeRabbit adapter uses.
 *
 * PR-Agent's CLI shape differs meaningfully from CodeRabbit's `cr`:
 *  - It's configured via an env var (`CONFIG__GIT_PROVIDER=local`), never a
 *    CLI flag, passed through `execFile`'s own `env` option (never
 *    string-interpolated into the command — Always).
 *  - It's invoked as a Python module (`python3 -m pr_agent.cli`), so this
 *    adapter tries `python3` first and falls back to `python` on `ENOENT`,
 *    mirroring `git-base-ref.ts`'s own two-candidate fallback pattern
 *    (though that module falls back between two `git` invocations, not two
 *    interpreter names).
 *  - Its `review` command does not print structured output to stdout at
 *    all — it writes a markdown file. By default that file is `review.md` in
 *    the root of the repository it found from its working directory
 *    (`LocalGitProvider`, read from PR-Agent's source), but it writes to the
 *    `local.review_path` setting instead whenever one is given. This adapter
 *    always gives one: `LOCAL__REVIEW_PATH`, by the same `SECTION__KEY`
 *    convention as `CONFIG__GIT_PROVIDER`, pointing into a driller-owned
 *    temporary directory. `LocalGitProvider` reads the repository only through
 *    git objects, so a review pass writes nothing into the user's repository
 *    and leaves nothing for driller to delete there (AD-17).
 *
 * `[2026-11-17]` It used to let PR-Agent write `review.md` into the repo root
 * and delete it afterwards — a live exception to AD-17. P0-6 had already
 * stopped it deleting a `review.md` the user wrote themselves, by refusing to
 * run while one was present, but a file written to that path during a run was
 * still unlinked by the cleanup. Redirecting the output removes the write and
 * the delete, and with them the refusal and that window.
 *
 * PR-Agent's exact `review.md` markdown structure is unconfirmed against
 * real output (Design Notes: WebFetch against `docs.pr-agent.ai` and the
 * `LocalGitProvider` source confirmed the env-var convention, the
 * branch-not-PR-URL argument, and the file-based output, but NOT the exact
 * per-item formatting or whether individual issues carry their own
 * severity). Every part of this file that depends on that unconfirmed shape
 * is isolated inside `parseQodoReviewMarkdown` and `mapQodoSeverity` — same
 * treatment, same reasoning, as `coderabbit-adapter.ts`'s own
 * `parseCodeRabbitOutput`/`mapCodeRabbitSeverity` — so a human can correct
 * just those two functions once real `pr_agent` output is observed, without
 * touching the subprocess invocation, branch resolution, file
 * read/delete lifecycle, or Node-lookup/grouping logic around them.
 */

import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findEnclosingNode } from '@driller/graph-contracts';
import type { CodeMapNode, IngestedRiskSignal } from '@driller/ipc-contracts';
import { resolveDefaultBranch } from './git-base-ref';
import { runSafeSubprocess, type SubprocessResult } from './subprocess-runner';

/** The `sourceTool` value every finding this adapter produces carries — exported so `index.ts` can filter by it during the clear-prior-findings step, same role `CODERABBIT_SOURCE_TOOL` plays for Phase 2. */
export const QODO_SOURCE_TOOL = 'Qodo';

/**
 * Result of a full Qodo/PR-Agent ingestion pass — structurally identical to
 * (and consumed the same way as) Phase 2's `CodeRabbitIngestionResult`,
 * mirroring `PrBotIngestionResult`'s own explicit-result-state shape
 * (AD-13's broader pattern).
 */
export type QodoIngestionResult =
  | { status: 'ok'; findingsByNodeId: Record<string, IngestedRiskSignal[]> }
  | { status: 'tool-not-found' }
  | { status: 'no-base-ref-resolvable' }
  // No longer produced (2026-11-17): PR-Agent's review is sent outside the
  // repository, so a `review.md` already at the repo root no longer stops a
  // pass. The variant goes with its consumers in the change that follows.
  | { status: 'review-md-present'; reviewMdPath: string }
  | { status: 'error'; message: string };

/**
 * Runs one Qodo/PR-Agent ingestion pass for `projectRoot` against the
 * already-fetched Code Map `nodes` (mirrors `runCodeRabbitIngestion`'s own
 * signature and caller contract exactly — `index.ts`'s ingestion handler
 * passes the same `activeCodeMapNodes`, never a fresh fetch). Never throws —
 * every failure path resolves to an explicit result state.
 *
 * Sequence:
 *  1. Resolve the base branch (`resolveDefaultBranch`) — `python` is never
 *     invoked when this fails (`'no-base-ref-resolvable'`).
 *  2. Make a driller-owned temporary directory for the review.
 *  3. Invoke `python3 -m pr_agent.cli --pr_url <branch> review` with
 *     `CONFIG__GIT_PROVIDER=local` and `LOCAL__REVIEW_PATH=<temp>/review.md`
 *     in `env` (falling back to `python` on `ENOENT`; `ENOENT` on both, or a
 *     failure whose message contains `"no module named"`, both resolve to
 *     `'tool-not-found'`).
 *  4. On a successful run, read the review from the temporary directory and
 *     parse it. The directory is removed whatever happens.
 *
 * Nothing in `projectRoot` is written or deleted at any step. If PR-Agent
 * ignores `local.review_path` and writes into the repository anyway — an
 * older or differently configured version might — the pass reports an
 * `'error'` naming the file and leaves it where PR-Agent put it: removing it
 * would be driller deleting from the user's repository, which is exactly the
 * behaviour this replaced.
 */
export async function runQodoIngestion(
  projectRoot: string,
  nodes: CodeMapNode[],
): Promise<QodoIngestionResult> {
  const branchResult = await resolveDefaultBranch(projectRoot);
  if ('resolvable' in branchResult) {
    return { status: 'no-base-ref-resolvable' };
  }

  let reviewDir: string;
  try {
    reviewDir = await mkdtemp(path.join(os.tmpdir(), 'driller-pr-agent-'));
  } catch (error) {
    return {
      status: 'error',
      message: `Couldn't create a temporary directory for PR-Agent's review: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  try {
    return await reviewInto(path.join(reviewDir, 'review.md'), projectRoot, branchResult.branch, nodes);
  } finally {
    // Best-effort: the directory is driller's own, under the OS temp root, so
    // a failed removal is logged and never masks the pass's real result.
    await rm(reviewDir, { recursive: true, force: true }).catch((error: unknown) => {
      console.error(
        `[graph-service] failed to remove PR-Agent's temporary review directory ${reviewDir}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }
}

/** One PR-Agent run whose review goes to `reviewMdPath`, outside the repository, parsed and grouped onto `nodes`. */
async function reviewInto(
  reviewMdPath: string,
  projectRoot: string,
  branch: string,
  nodes: CodeMapNode[],
): Promise<QodoIngestionResult> {
  // Read-only, and only so that a review.md found at the repository root
  // afterwards can be named accurately: PR-Agent's if it is new, the user's
  // own if it was already there.
  const repoReviewMd = path.join(projectRoot, 'review.md');
  const repoHadReviewMd = await entryExists(repoReviewMd);

  const invokeResult = await invokePrAgent(projectRoot, branch, reviewMdPath);
  if ('notFound' in invokeResult) {
    return { status: 'tool-not-found' };
  }
  if ('error' in invokeResult) {
    // A non-ENOENT failure whose message contains "No module named"
    // (case-insensitive) is also 'tool-not-found': `runSafeSubprocess`'s
    // `{error}` state carries Node's own `error.message`, which concatenates
    // the failing command's stderr onto it, so that is where the text is.
    return isMissingModuleError(invokeResult.error)
      ? { status: 'tool-not-found' }
      : { status: 'error', message: invokeResult.error };
  }

  let raw: string;
  try {
    raw = await readFile(reviewMdPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return {
        status: 'error',
        message: `Failed to read PR-Agent's review at ${reviewMdPath}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (repoHadReviewMd === false && (await entryExists(repoReviewMd)) === true) {
      return {
        status: 'error',
        message: `PR-Agent wrote its review into your repository, at ${repoReviewMd}, instead of where driller asked (${reviewMdPath}). This PR-Agent may not support the local.review_path setting. driller has neither read nor removed ${repoReviewMd}.`,
      };
    }
    return {
      status: 'error',
      message: `PR-Agent's "review" command exited successfully, but wrote no review to ${reviewMdPath}.`,
    };
  }

  const parsed = parseQodoReviewMarkdown(raw);
  if (parsed.status === 'error') {
    return { status: 'error', message: parsed.message };
  }

  // Always: "each finding this pass produces is assigned that [PR-level]
  // severity uniformly" — computed once, applied to every finding below,
  // never a per-finding lookup (PR-Agent's `review` output isn't confirmed
  // to carry per-finding severity at all — Design Notes).
  const uniformSeverity = mapQodoSeverity(parsed.prLevelRiskNative);

  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const findingsByNodeId: Record<string, IngestedRiskSignal[]> = {};

  for (const finding of parsed.findings) {
    // Same "dropped, never attached to a synthetic pseudo-Node" convention
    // as `runCodeRabbitIngestion` — a finding whose best-effort-extracted
    // file+line matches no known Node's range is silently excluded.
    const nodeId = findEnclosingNode(nodes, finding.file, finding.line);
    if (nodeId === undefined) {
      continue;
    }
    const node = nodesById.get(nodeId);
    if (!node) {
      // Unreachable in practice — same reasoning as
      // `runCodeRabbitIngestion`'s identical defensive skip.
      continue;
    }

    const signal: IngestedRiskSignal = {
      family: 'ingested',
      severity: uniformSeverity,
      sourceTool: QODO_SOURCE_TOOL,
      finding: finding.message,
      // Mirrors `runCodeRabbitIngestion`'s own convention: the owning
      // Node's own {file, startLine, endLine} range, not the finding's raw
      // (best-effort-parsed, unconfirmed-format) coordinates.
      location: { file: node.file, startLine: node.startLine, endLine: node.endLine },
    };

    const existing = findingsByNodeId[nodeId];
    if (existing) {
      existing.push(signal);
    } else {
      findingsByNodeId[nodeId] = [signal];
    }
  }

  return { status: 'ok', findingsByNodeId };
}

/**
 * Whether anything is at `file`, or `undefined` when that can't be
 * determined (a permissions quirk, a transient failure). `lstat`, not `stat`,
 * so a dangling symlink counts as present. Read-only: used only to say
 * accurately whose a `review.md` at the repository root is.
 */
async function entryExists(file: string): Promise<boolean | undefined> {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? false : undefined;
  }
}

/**
 * Invokes PR-Agent's `review` tool against `branch` in `projectRoot`'s
 * `local` git-provider mode, with its review sent to `reviewMdPath`:
 * `execFile('python3'|'python', ['-m', 'pr_agent.cli', '--pr_url', branch,
 * 'review'], {cwd, env: {...process.env, CONFIG__GIT_PROVIDER: 'local',
 * LOCAL__REVIEW_PATH: reviewMdPath}})` — array args, both settings passed via
 * `execFile`'s own `env` option, never string-interpolated. `cwd` stays the
 * project root because that is how `LocalGitProvider` finds the repository;
 * nothing is written there. Tries `python3` first; falls back to `python`
 * only on that first call's own `ENOENT` (mirrors `git-base-ref.ts`'s
 * two-candidate fallback shape). No other PR-Agent tool is ever invoked
 * (`review` only).
 */
async function invokePrAgent(projectRoot: string, branch: string, reviewMdPath: string): Promise<SubprocessResult> {
  const env: NodeJS.ProcessEnv = { ...process.env, CONFIG__GIT_PROVIDER: 'local', LOCAL__REVIEW_PATH: reviewMdPath };
  const args = ['-m', 'pr_agent.cli', '--pr_url', branch, 'review'];

  const primaryResult = await runSafeSubprocess('python3', args, { cwd: projectRoot, env });
  if (!('notFound' in primaryResult)) {
    return primaryResult;
  }
  return runSafeSubprocess('python', args, { cwd: projectRoot, env });
}

/**
 * The documented heuristic (Always) for distinguishing "no `pr_agent` pip
 * package installed" from any other subprocess failure: `message` contains
 * `"no module named"`, case-insensitive. Not a schema-confirmed contract —
 * Python's own `ModuleNotFoundError`/`ImportError` text ("No module named
 * 'pr_agent'") is stable across CPython versions in practice (live-verified
 * this environment, Python 3.9.6: `python3 -m pr_agent.cli ...` with
 * `pr_agent` uninstalled fails with exactly this text), but this is CPython's
 * own error-message convention, not something PR-Agent itself documents or
 * guarantees.
 */
function isMissingModuleError(message: string): boolean {
  return message.toLowerCase().includes('no module named');
}

// ---------------------------------------------------------------------------
// Schema-uncertain boundary (Design Notes) — everything below this point
// depends on PR-Agent's unconfirmed `review.md` markdown structure. Isolated
// in these two functions (both exported for direct hand-testing — see this
// story's Verification section) so a human can correct just this section
// once real `review.md` output is observed, without touching anything above
// it.
//
// Confirmed via this phase's own research (WebFetch against
// docs.pr-agent.ai and the LocalGitProvider source): the `review` tool's
// documented output includes a "key issues to review" list, a security-
// concerns note, a risk-assessment level (low/medium/high), and an effort
// estimate (1-5). NOT confirmed: the exact per-item markdown formatting
// (heading text/level, bullet vs. numbered list, whether an issue's
// file/line appears as a backtick-quoted path, an inline `file:line`, a
// separate "Line: N" phrase, or something else entirely), and NOT confirmed
// whether individual issues carry their own severity at all (Always assumes
// they don't, applying the PR-level risk uniformly).
// ---------------------------------------------------------------------------

/** One finding as `parseQodoReviewMarkdown`'s best-effort assumed shape produces it. */
export interface RawQodoFinding {
  file: string;
  line: number;
  message: string;
}

/** Result of `parseQodoReviewMarkdown` — an explicit result state, never a thrown exception or a silently-empty array standing in for "didn't parse." */
export type ParseQodoReviewMarkdownResult =
  | { status: 'ok'; findings: RawQodoFinding[]; prLevelRiskNative: string | undefined }
  | { status: 'error'; message: string };

/**
 * Parses PR-Agent's raw `review.md` markdown into `{file, line, message}`
 * findings plus the PR-level risk-assessment word (`low`/`medium`/`high`,
 * best-effort-extracted; `undefined` when no recognizable risk phrase is
 * found, which `mapQodoSeverity` maps to `'info'` under its own
 * never-unmapped contract — never a thrown error just because the risk
 * assessment couldn't be located).
 *
 * Only truly degenerate input — empty or whitespace-only content — degrades
 * to `{status: 'error'}` (Always: "a shape mismatch... degrades to 'error',
 * never throws uncaught or silently drops findings"). Non-empty markdown
 * that simply has no "Key issues to review" section is treated as `'ok'`
 * with zero findings, not an error: unlike CodeRabbit's structured JSON
 * (where a shape that doesn't match at all signals a genuinely broken/
 * unparseable report), PR-Agent's own documented behavior is to omit a
 * findings section entirely on a review with nothing to flag — treating
 * that as an error would misreport a genuinely clean pass as a parse
 * failure, the exact confusion the CodeRabbit parser's own doc comment
 * warns against in the opposite direction.
 *
 * Best-effort file/line extraction (`extractFileLine`) tries, in order: a
 * backtick-quoted `` `path/to/file.ext:123` ``; a backtick-quoted
 * `` `path/to/file.ext` `` followed somewhere in the same bullet by a
 * `line 123`/`Line: 123` phrase; or a bare `path/to/file.ext:123` with no
 * backticks. A bullet matching none of these is dropped — same reasoning as
 * `coderabbit-adapter.ts`'s "one malformed entry among otherwise-valid ones
 * shouldn't discard every other genuine finding."
 */
export function parseQodoReviewMarkdown(raw: string): ParseQodoReviewMarkdownResult {
  if (raw.trim().length === 0) {
    return { status: 'error', message: 'review.md was empty.' };
  }

  const findings: RawQodoFinding[] = [];
  for (const bullet of extractKeyIssuesBullets(raw)) {
    const location = extractFileLine(bullet);
    if (!location) {
      continue;
    }
    findings.push({ file: location.file, line: location.line, message: bullet });
  }

  return { status: 'ok', findings, prLevelRiskNative: extractPrLevelRisk(raw) };
}

/**
 * Extracts the bullet/numbered-list items under a "key issues to review"
 * heading (case-insensitive substring match — PR-Agent's real heading level/
 * markup is unconfirmed, so this matches the phrase wherever it appears on
 * its own line rather than assuming a specific `#`/`**`/HTML wrapper).
 * Collection stops at the next markdown heading (`#`...) or an HTML
 * `</details>` closing tag, whichever comes first — both are plausible
 * section-boundary markers for PR-Agent's collapsible-section style output
 * (Design Notes references PR-Agent's documented use of `<details>` blocks),
 * without assuming either is definitely present.
 *
 * Review finding (Edge Case Hunter, minor): fenced code blocks (```...```)
 * are excluded from both the heading search and the bullet scan — PR-Agent's
 * own output can plausibly echo example/template markdown inside a fence,
 * and without this guard a heading phrase or list-shaped line inside one
 * would be misread as a real section/finding.
 *
 * Review finding (Edge Case Hunter, minor): only bullets indented 0-3 spaces
 * are collected (same "not indented enough to count as nested" threshold
 * this file's own heading regex already uses) — a deeper-indented sub-bullet
 * is a continuation/detail of its parent line, not an independent finding,
 * and was previously misread as one.
 */
function extractKeyIssuesBullets(raw: string): string[] {
  const lines = raw.split(/\r?\n/);
  const insideFence = computeFenceMask(lines);

  const headingIndex = lines.findIndex((line, i) => !insideFence[i] && /key issues to review/i.test(line));
  if (headingIndex === -1) {
    return [];
  }

  const bullets: string[] = [];
  for (let i = headingIndex + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (insideFence[i]) {
      continue;
    }
    if (/^\s{0,3}#{1,6}\s/.test(line) || /<\/details>/i.test(line)) {
      break;
    }
    const bulletMatch = line.match(/^\s{0,3}(?:[-*]|\d+\.)\s+(\S.*)$/);
    if (bulletMatch) {
      bullets.push(bulletMatch[1]!.trim());
    }
  }
  return bullets;
}

/**
 * Marks each line as inside (`true`) or outside (`false`) a fenced code
 * block (``` ... ```) — a line consisting of (optionally indented) triple
 * backticks toggles the fence state; the fence-marker line itself counts as
 * "inside" (excluded from heading/bullet matching either way).
 */
function computeFenceMask(lines: string[]): boolean[] {
  const mask: boolean[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s{0,3}```/.test(line)) {
      inFence = !inFence;
      mask.push(true);
      continue;
    }
    mask.push(inFence);
  }
  return mask;
}

/**
 * Best-effort file+line extraction from one finding's raw bullet text — see
 * `parseQodoReviewMarkdown`'s doc comment for the three patterns tried, in
 * order. Returns `undefined` (finding dropped by the caller) when none
 * match.
 */
function extractFileLine(text: string): { file: string; line: number } | undefined {
  const backtickWithLine = text.match(/`([^`\s]+\.[A-Za-z0-9]+):(\d+)`/);
  if (backtickWithLine) {
    return { file: backtickWithLine[1]!, line: Number(backtickWithLine[2]) };
  }

  const backtickFile = text.match(/`([^`\s]+\.[A-Za-z0-9]+)`/);
  if (backtickFile) {
    const lineMatch = text.match(/\bline[s]?\s*[:#]?\s*(\d+)\b/i);
    if (lineMatch) {
      return { file: backtickFile[1]!, line: Number(lineMatch[1]) };
    }
  }

  // Review finding (Edge Case Hunter, minor): the file portion uses the same
  // `[^\s:]` (non-whitespace, non-colon) character class the two
  // backtick-quoted patterns above use via `[^`\s]+` — previously this used
  // `\w`, which (no Unicode flag) only matches ASCII and silently mis-parsed
  // or dropped a non-ASCII bare file path, unlike its backtick-quoted
  // siblings. Kept ASCII-only for the extension itself, since every
  // plausible source extension is ASCII.
  const bareFileLine = text.match(/\b([^\s:]+\.[A-Za-z0-9]+):(\d+)\b/);
  if (bareFileLine) {
    return { file: bareFileLine[1]!, line: Number(bareFileLine[2]) };
  }

  return undefined;
}

/**
 * Best-effort extraction of PR-Agent's PR-level risk-assessment word
 * (`low`/`medium`/`high` — the documented scale per Design Notes) from
 * anywhere in `raw`. Looks for the word "risk" followed, within the same
 * line, by one of the three known level words (allowing emoji/markup
 * between them, e.g. "🔴 High" or "**Risk level**: Medium"). Returns
 * `undefined` when no such phrase is found — `mapQodoSeverity(undefined)`
 * still resolves to `'info'` under its own never-unmapped contract, so this
 * is never a hard failure.
 */
function extractPrLevelRisk(raw: string): string | undefined {
  const match = raw.match(/risk[^\n]*?\b(low|medium|high)\b/i);
  return match?.[1]?.toLowerCase();
}

/**
 * Maps PR-Agent's native PR-level risk word onto the canonical
 * `'blocker'|'major'|'minor'|'info'` scale (Always: "mapped through the same
 * never-unmapped, default-to-'info' contract Phase 2 established").
 *
 * The table below is a best-effort guess (Design Notes: schema unconfirmed)
 * at how PR-Agent's documented low/medium/high risk scale should collapse
 * onto driller's four-level severity scale — `undefined` (no risk phrase
 * found) and any unrecognized word both fall through to `'info'`, never
 * throwing or leaving severity unmapped. Correct this table once real
 * `review.md` output is observed, same correction stance as
 * `mapCodeRabbitSeverity`'s own table.
 */
export function mapQodoSeverity(native: string | undefined): IngestedRiskSignal['severity'] {
  if (native === undefined) {
    return 'info';
  }
  const normalized = native.trim().toLowerCase();
  return RISK_SEVERITY_TABLE[normalized] ?? 'info';
}

const RISK_SEVERITY_TABLE: Record<string, IngestedRiskSignal['severity']> = {
  high: 'blocker',
  critical: 'blocker',
  medium: 'major',
  moderate: 'major',
  low: 'minor',
  minimal: 'info',
};
