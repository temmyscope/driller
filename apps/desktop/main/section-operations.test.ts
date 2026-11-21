/**
 * P4-4 phase 2a: main's `section` argument for Path Trace, diff scope and
 * Blast Radius expansion (`section-operations.ts`): validated before
 * anything is sent, and carried on the Graph Service request only when
 * given — without one, each request is exactly the message main sent
 * before this phase.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { BLAST_RADIUS_SEED_MAX } from '@driller/ipc-contracts';

import {
  buildComputeDiffScopeRequest,
  buildDiffScopeCarryRequest,
  buildExpandBlastRadiusRequest,
  buildPathTraceRequest,
  INVALID_OPERATION_SECTION_RESULT,
  parseDiffScopeCarryArgs,
  parseOperationSectionArg,
  parseBlastRadiusSeedArg,
  parseTraceTargetArg,
  toValidatedDiffScopeCarryResult,
} from './section-operations';

describe('parseOperationSectionArg', () => {
  it('absent is the whole scope; a non-empty string is a section', () => {
    assert.deepEqual(parseOperationSectionArg(undefined), { ok: true });
    assert.deepEqual(parseOperationSectionArg('api'), { ok: true, section: 'api' });
    // Whether it is an allowlist entry is the Graph Service's call.
    assert.deepEqual(parseOperationSectionArg('docs'), { ok: true, section: 'docs' });
    assert.deepEqual(parseOperationSectionArg('all'), { ok: true, section: 'all' });
  });

  it('anything else is malformed and never sent', () => {
    for (const value of [42, null, '', ['api'], { section: 'api' }, true, 0]) {
      assert.deepEqual(parseOperationSectionArg(value), { ok: false }, JSON.stringify(value));
    }
  });

  it('the malformed reply is the explicit error', () => {
    assert.deepEqual(INVALID_OPERATION_SECTION_RESULT, { status: 'error', message: 'Invalid section.' });
  });
});

describe('the Graph Service requests', () => {
  it('without a section: exactly the pre-P4-4e messages, with no section key', () => {
    const trace = buildPathTraceRequest('/projects/shop', 'handleOrder', 7);
    assert.deepEqual(trace, { type: 'graphService:pathTrace', projectPath: '/projects/shop', query: 'handleOrder', requestId: 7 });
    assert.ok(!('section' in trace));
    assert.deepEqual(Object.keys(trace), ['type', 'projectPath', 'query', 'requestId']);

    const diff = buildComputeDiffScopeRequest('/p', 3, 'main');
    assert.deepEqual(Object.entries(diff), [
      ['type', 'graphService:computeDiffScope'],
      ['projectPath', '/p'],
      ['requestId', 3],
      ['baseRef', 'main'],
    ]);
    const noRef = buildComputeDiffScopeRequest('/p', 4, undefined);
    assert.deepEqual(Object.keys(noRef), ['type', 'projectPath', 'requestId']);

    const expand = buildExpandBlastRadiusRequest('/p', ['a', 'b'], 5);
    assert.deepEqual(Object.entries(expand), [
      ['type', 'graphService:expandBlastRadius'],
      ['projectPath', '/p'],
      ['nodeIds', ['a', 'b']],
      ['requestId', 5],
    ]);
  });

  it('with a section: each request carries it', () => {
    assert.equal(buildPathTraceRequest('/projects/shop', 'q', 1, 'api').section, 'api');
    assert.deepEqual(buildComputeDiffScopeRequest('/p', 2, undefined, 'api'), {
      type: 'graphService:computeDiffScope',
      projectPath: '/p',
      requestId: 2,
      section: 'api',
    });
    assert.deepEqual(buildExpandBlastRadiusRequest('/p', ['a'], 3, 'apps/web'), {
      type: 'graphService:expandBlastRadius',
      projectPath: '/p',
      nodeIds: ['a'],
      requestId: 3,
      section: 'apps/web',
    });
  });
});

describe('P4-4h: the diff-scope carry check (founder decision 2026-10-04)', () => {
  it('valid arguments: sections null (all) or non-empty strings; the base ref trimmed', () => {
    assert.deepEqual(parseDiffScopeCarryArgs('/p', 'web', null, ' origin/main '), {
      ok: true,
      projectPath: '/p',
      fromSection: 'web',
      toSection: null,
      baseRef: 'origin/main',
    });
  });

  it('anything malformed is answered without sending', () => {
    assert.deepEqual(parseDiffScopeCarryArgs('', 'web', 'api', 'main'), {
      ok: false,
      result: { status: 'error', message: 'Invalid project path.' },
    });
    for (const section of ['', 42, undefined, ['api']]) {
      assert.deepEqual(parseDiffScopeCarryArgs('/p', section, 'api', 'main'), { ok: false, result: INVALID_OPERATION_SECTION_RESULT });
      assert.deepEqual(parseDiffScopeCarryArgs('/p', 'web', section, 'main'), { ok: false, result: INVALID_OPERATION_SECTION_RESULT });
    }
    for (const baseRef of ['', '  ', null, 7]) {
      assert.deepEqual(parseDiffScopeCarryArgs('/p', 'web', 'api', baseRef), {
        ok: false,
        result: { status: 'error', message: 'Invalid base ref.' },
      });
    }
  });

  it('the Graph Service request', () => {
    const args = parseDiffScopeCarryArgs('/p', null, 'api', 'main');
    assert.ok(args.ok);
    assert.deepEqual(buildDiffScopeCarryRequest(args, 9), {
      type: 'graphService:diffScopeCarry',
      projectPath: '/p',
      requestId: 9,
      fromSection: null,
      toSection: 'api',
      baseRef: 'main',
    });
  });

  it('the reply is validated: known statuses pass, anything else is an error', () => {
    for (const status of ['same-repository', 'ref-exists', 'not-carried'] as const) {
      assert.deepEqual(toValidatedDiffScopeCarryResult({ status, extra: 1 }), { status });
    }
    assert.deepEqual(toValidatedDiffScopeCarryResult({ status: 'error', message: 'x' }), { status: 'error', message: 'x' });
    for (const bad of [null, 'same-repository', { status: 'maybe' }, { status: 'error' }]) {
      assert.deepEqual(toValidatedDiffScopeCarryResult(bad), { status: 'error', message: 'Malformed diff-scope carry reply.' });
    }
  });
});

describe('W-147: a Path Trace to a second Node', () => {
  it('a target is optional; given, it is trimmed and must name something', () => {
    assert.deepEqual(parseTraceTargetArg(undefined), { ok: true });
    assert.deepEqual(parseTraceTargetArg('  repository '), { ok: true, target: 'repository' });
    assert.deepEqual(parseTraceTargetArg('   '), { ok: false });
    assert.deepEqual(parseTraceTargetArg(42), { ok: false });
  });

  it('the Graph Service request carries the target only when there is one', () => {
    assert.deepEqual(buildPathTraceRequest('/projects/shop', 'handleOrder', 7, undefined, 'saveOrder'), {
      type: 'graphService:pathTrace',
      projectPath: '/projects/shop',
      query: 'handleOrder',
      requestId: 7,
      target: 'saveOrder',
    });
    assert.ok(!('target' in buildPathTraceRequest('/projects/shop', 'handleOrder', 7)));
    assert.deepEqual(buildPathTraceRequest('/p', 'a', 1, 'api', 'b'), {
      type: 'graphService:pathTrace',
      projectPath: '/p',
      query: 'a',
      requestId: 1,
      section: 'api',
      target: 'b',
    });
  });
});

describe('W-097 / W-098: the Nodes a Blast Radius expansion starts from', () => {
  it('a list of Node ids is passed on, each once', () => {
    assert.deepEqual(parseBlastRadiusSeedArg(['shop.save', 'shop.load', 'shop.save']), { ok: true, nodeIds: ['shop.save', 'shop.load'] });
  });

  it('a pull request touching an enormous number of Nodes is refused with the count and the limit, not sent', () => {
    const ids = Array.from({ length: BLAST_RADIUS_SEED_MAX + 1 }, (_, i) => `gen.n${i}`);
    const parsed = parseBlastRadiusSeedArg(ids);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.ok ? '' : parsed.message, `Too many Nodes to expand at once: ${(BLAST_RADIUS_SEED_MAX + 1).toLocaleString('en-US')} (the limit is ${BLAST_RADIUS_SEED_MAX.toLocaleString('en-US')}).`);
  });

  it('exactly the limit is allowed', () => {
    assert.equal(parseBlastRadiusSeedArg(Array.from({ length: BLAST_RADIUS_SEED_MAX }, (_, i) => `n${i}`)).ok, true);
  });

  it('anything but a list of strings is refused as invalid', () => {
    for (const value of [undefined, 'shop.save', [1, 2], [null]]) {
      assert.deepEqual(parseBlastRadiusSeedArg(value), { ok: false, message: 'Invalid Node IDs.' }, JSON.stringify(value));
    }
  });
});
