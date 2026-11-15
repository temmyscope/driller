/**
 * P4-4 phase 1b: main's Code Map request queue (`code-map-requests.ts`) —
 * one request outstanding at a time, shared only per section, and the
 * `codeMap:get` argument check.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { CodeMapResult, GraphServiceCodeMapMessage } from '@driller/ipc-contracts';

import {
  createCodeMapRequester,
  INVALID_CODE_MAP_OPTIONS_RESULT,
  INVALID_SECTION_RESULT,
  isCodeMapMessage,
  MALFORMED_REPLY_RESULT,
  parseCodeMapOptionsArg,
  parseCodeMapSectionArg,
  PROJECT_CHANGED_RESULT,
  routeCodeMapReply,
  SUPERSEDED_RESULT,
  type CodeMapRequestKey,
  type CodeMapRequesterDeps,
} from './code-map-requests';

const okFor = (section: string | null): CodeMapResult => ({
  status: 'ok',
  nodes: [],
  edges: [],
  hiddenByScope: 0,
  appliedScope: ['web', 'api'],
  foldedTypes: [],
  foldedModules: [],
  section,
  sections: [],
});

function setup(overrides: Partial<CodeMapRequesterDeps> = {}) {
  const sent: CodeMapRequestKey[] = [];
  let running = true;
  const requester = createCodeMapRequester({
    isRunning: () => running,
    send: (section) => {
      sent.push(section);
    },
    timeoutMs: 60_000,
    ...overrides,
  });
  return {
    requester,
    sent,
    stop: () => {
      running = false;
    },
  };
}

/** Whether `promise` has settled, after letting pending microtasks run. */
async function isSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  return settled;
}

/**
 * Awaits a request that only its timeout will settle. The requester's timer
 * is `unref`'d (it must never hold main open), so nothing else keeps the
 * event loop alive meanwhile; Node 22's test runner then sees a drained loop
 * and cancels the rest of the file (found by P4-8b's Node 22 run).
 */
async function awaitTimeout<T>(promise: Promise<T>): Promise<T> {
  const keepAlive = setInterval(() => {}, 1_000);
  try {
    return await promise;
  } finally {
    clearInterval(keepAlive);
  }
}

describe('createCodeMapRequester', () => {
  it('sends the whole scope as null and a section as itself', () => {
    const { requester, sent } = setup();
    void requester.request();
    assert.deepEqual(sent, [null]);
    assert.equal(requester.inFlightSection(), null);
    requester.settleInFlight(okFor(null));
    void requester.request('api');
    assert.deepEqual(sent, [null, 'api']);
    assert.equal(requester.inFlightSection(), 'api');
  });

  it('shares the in-flight promise only for the same section', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    const first = requester.request('api');
    const again = requester.request('api');
    assert.equal(again, first, 'same section: one shared promise');
    assert.deepEqual(sent, ['api'], 'and one request sent');
    const whole = requester.request();
    assert.notEqual(whole, first, 'another section never shares it');
    requester.settleInFlight(okFor('api'));
    assert.deepEqual(await first, okFor('api'));
    requester.settleInFlight(okFor(null));
    assert.deepEqual(await whole, okFor(null));
  });

  it('overlap: web waits for api to settle, then is sent; each caller gets its own section', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    const api = requester.request('api');
    const web = requester.request('web');
    assert.deepEqual(sent, ['api'], 'web is not sent while api is in flight');
    assert.equal(requester.inFlightSection(), 'api');
    assert.equal(await isSettled(web), false);

    requester.settleInFlight(okFor('api'));
    assert.deepEqual(sent, ['api', 'web'], 'web is sent once api settles');
    assert.equal(requester.inFlightSection(), 'web');
    assert.deepEqual(await api, okFor('api'));
    assert.equal(await isSettled(web), false, 'api’s reply never settles web');

    requester.settleInFlight(okFor('web'));
    assert.deepEqual(await web, okFor('web'));
    assert.equal(requester.inFlightSection(), undefined);
  });

  it('a waiting request for the same section is shared too; a later other section supersedes it (P5-d)', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    void requester.request('api');
    const web = requester.request('web');
    assert.equal(requester.request('web'), web, 'the waiting web request is shared');
    // P5-d (coalesce to latest): before P5-d the whole scope queued behind
    // web and both were sent in order; now it supersedes the waiting web.
    const whole = requester.request();
    assert.deepEqual(await web, SUPERSEDED_RESULT);
    requester.settleInFlight(okFor('api'));
    assert.deepEqual(sent, ['api', null]);
    requester.settleInFlight(okFor(null));
    assert.deepEqual(await whole, okFor(null));
  });

  it('a settle with nothing in flight is a no-op', () => {
    const { requester, sent } = setup();
    requester.settleInFlight(okFor(null));
    assert.deepEqual(sent, []);
    assert.equal(requester.inFlightSection(), undefined);
  });

  it('no Graph Service: an explicit error, now or when a waiting request comes up', { timeout: 5_000 }, async () => {
    const { requester, sent, stop } = setup();
    const api = requester.request('api');
    const web = requester.request('web');
    stop();
    requester.settleInFlight({ status: 'error', message: 'Graph Service exited before the Code Map could be fetched.' });
    assert.deepEqual(await api, { status: 'error', message: 'Graph Service exited before the Code Map could be fetched.' });
    assert.deepEqual(await web, { status: 'error', message: 'Graph Service is not running.' });
    assert.deepEqual(await requester.request(), { status: 'error', message: 'Graph Service is not running.' });
    assert.deepEqual(sent, ['api']);
  });

  it('a throwing send settles that request and moves on to the next', { timeout: 5_000 }, async () => {
    let calls = 0;
    const { requester } = setup({
      send: () => {
        calls += 1;
        if (calls === 1) {
          throw new Error('port closed');
        }
      },
    });
    const first = requester.request('api');
    assert.deepEqual(await first, {
      status: 'error',
      message: 'Failed to send the Code Map request to the Graph Service: port closed',
    });
    void requester.request('web');
    assert.equal(requester.inFlightSection(), 'web');
  });

  it('times out a request with no reply, then sends the next', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup({ timeoutMs: 10 });
    const api = requester.request('api');
    const web = requester.request('web');
    assert.deepEqual(await awaitTimeout(api), {
      status: 'error',
      message: 'Timed out waiting for the Graph Service to respond with the Code Map.',
    });
    assert.deepEqual(sent, ['api', 'web']);
    requester.settleInFlight(okFor('web'));
    assert.deepEqual(await web, okFor('web'));
  });
});

// P5-d (founder decision 2.1): queued requests coalesce to the latest.
describe('coalescing to the latest request (P5-d)', () => {
  it('the superseded result is the explicit, resolved error', () => {
    assert.deepEqual(SUPERSEDED_RESULT, { status: 'error', message: 'Superseded by a later Code Map request.' });
  });

  it('apps in flight; services, then packages: services is superseded, packages is sent after apps (2 sends)', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    const apps = requester.request('apps');
    const services = requester.request('services');
    const packages = requester.request('packages');
    assert.deepEqual(await services, SUPERSEDED_RESULT, 'settled at once, before apps replies');
    assert.equal(await isSettled(packages), false);
    assert.deepEqual(sent, ['apps']);
    requester.settleInFlight(okFor('apps'));
    assert.deepEqual(await apps, okFor('apps'), 'the in-flight request keeps its own reply');
    assert.deepEqual(sent, ['apps', 'packages']);
    requester.settleInFlight(okFor('packages'));
    assert.deepEqual(await packages, okFor('packages'));
    assert.equal(requester.inFlightSection(), undefined);
  });

  it('apps in flight; services, then apps: services is superseded, the second apps shares the in-flight promise (1 send)', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    const apps = requester.request('apps');
    const services = requester.request('services');
    const appsAgain = requester.request('apps');
    assert.equal(appsAgain, apps, 'back to the section in flight: shared');
    assert.deepEqual(await services, SUPERSEDED_RESULT);
    requester.settleInFlight(okFor('apps'));
    assert.deepEqual(await appsAgain, okFor('apps'));
    assert.deepEqual(sent, ['apps'], 'nothing else is sent');
    assert.equal(requester.inFlightSection(), undefined);
  });

  it('apps in flight; services twice: one waiting entry, shared (2 sends)', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    void requester.request('apps');
    const services = requester.request('services');
    assert.equal(requester.request('services'), services);
    assert.equal(await isSettled(services), false, 'a same-section waiter is never superseded');
    requester.settleInFlight(okFor('apps'));
    assert.deepEqual(sent, ['apps', 'services']);
    requester.settleInFlight(okFor('services'));
    assert.deepEqual(await services, okFor('services'));
  });

  it('a run of N switches while one is in flight sends at most one more; every superseded caller settles', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    const apps = requester.request('apps');
    const run = ['services', 'apps', 'packages', 'services', 'web', 'packages', 'docs'].map((section) => ({
      section,
      promise: requester.request(section),
    }));
    requester.settleInFlight(okFor('apps'));
    assert.deepEqual(sent, ['apps', 'docs'], 'the one in flight and the latest');
    requester.settleInFlight(okFor('docs'));
    assert.deepEqual(await apps, okFor('apps'));
    for (const { section, promise } of run.slice(0, -1)) {
      // The switch back to apps shared the in-flight request; the others were superseded.
      assert.deepEqual(await promise, section === 'apps' ? okFor('apps') : SUPERSEDED_RESULT, section);
    }
    assert.deepEqual(await run.at(-1)!.promise, okFor('docs'));
  });

  it('nothing in flight: a request is sent at once (unchanged)', () => {
    const { requester, sent } = setup();
    void requester.request('apps');
    assert.deepEqual(sent, ['apps']);
  });

  it('a waiting forced request (the map’s Retry) is never folded into an unforced call for its section', { timeout: 5_000 }, async () => {
    const sent: [CodeMapRequestKey, boolean][] = [];
    const requester = createCodeMapRequester({
      isRunning: () => true,
      send: (section, force) => {
        sent.push([section, force]);
      },
      timeoutMs: 60_000,
    });
    const plain = requester.request('apps');
    const retry = requester.request('apps', true);
    assert.notEqual(retry, plain, 'waits behind the unforced request in flight');
    // An unforced call for apps shares the in-flight request and supersedes
    // only other sections: the waiting forced apps stays.
    assert.equal(requester.request('apps'), plain);
    assert.equal(await isSettled(retry), false);
    requester.settleInFlight(okFor('apps'));
    assert.deepEqual(sent, [
      ['apps', false],
      ['apps', true],
    ]);
    requester.settleInFlight(okFor('apps'));
    assert.deepEqual(await retry, okFor('apps'));
  });
});

describe('parseCodeMapSectionArg', () => {
  it('accepts no argument (the whole scope) or a string section', () => {
    assert.deepEqual(parseCodeMapSectionArg(undefined), { ok: true });
    assert.deepEqual(parseCodeMapSectionArg('api'), { ok: true, section: 'api' });
    assert.deepEqual(parseCodeMapSectionArg('all'), { ok: true, section: 'all' }, '"all" is a normal section name');
  });

  for (const bad of [42, null, ['api'], { section: 'api' }, true]) {
    it(`rejects ${JSON.stringify(bad)}`, () => {
      assert.deepEqual(parseCodeMapSectionArg(bad), { ok: false });
    });
  }

  it('the malformed reply is the explicit error', () => {
    assert.deepEqual(INVALID_SECTION_RESULT, { status: 'error', message: 'Invalid section.' });
  });
});

describe('failWaiting (review round 1: an index request is sent)', () => {
  it('settles every waiting request with the explicit error; the one in flight is untouched', { timeout: 5_000 }, async () => {
    const { requester, sent } = setup();
    const api = requester.request('api');
    // P5-d: at most one other section waits (a later one supersedes it), so
    // the waiting request here is web alone (it was web, then the whole scope).
    const web = requester.request('web');
    requester.failWaiting(PROJECT_CHANGED_RESULT);
    assert.deepEqual(await web, PROJECT_CHANGED_RESULT);
    assert.equal(requester.inFlightSection(), 'api');
    assert.equal(await isSettled(api), false);
    requester.settleInFlight(okFor('api'));
    assert.deepEqual(await api, okFor('api'));
    assert.deepEqual(sent, ['api'], 'the failed requests are never sent');
    // A new request after the index is sent normally.
    void requester.request('web');
    assert.deepEqual(sent, ['api', 'web']);
  });
});

type Message = GraphServiceCodeMapMessage;
const okReply = (section: unknown, extra: Record<string, unknown> = {}): Message =>
  ({
    type: 'graphService:codeMap',
    nodes: [],
    edges: [],
    hiddenByScope: 0,
    appliedScope: ['web', 'api'],
    foldedTypes: [],
    foldedModules: [],
    section,
    sections: [],
    ...extra,
  }) as unknown as Message;
const unknownReply = (section: unknown, knownSections: unknown = ['web', 'api']): Message =>
  ({ type: 'graphService:codeMapUnknownSection', section, knownSections }) as unknown as Message;
const errorReply = (message: string, section?: unknown): Message =>
  ({ type: 'graphService:codeMapError', message, ...(section === undefined ? {} : { section }) }) as unknown as Message;

function routed() {
  const harness = setup();
  const warnings: string[] = [];
  const route = (message: Message) => routeCodeMapReply(message, harness.requester, (text) => warnings.push(text));
  return { ...harness, warnings, route };
}

describe('routeCodeMapReply (review round 1)', () => {
  it('isCodeMapMessage accepts all three reply types and nothing else', () => {
    for (const type of ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError']) {
      assert.equal(isCodeMapMessage({ type }), true, type);
    }
    for (const other of [{ type: 'graphService:status' }, { state: 'indexed' }, null, 'graphService:codeMap']) {
      assert.equal(isCodeMapMessage(other), false, JSON.stringify(other));
    }
  });

  it('ok: settles the in-flight request with the validated map', { timeout: 5_000 }, async () => {
    const { requester, route, warnings } = routed();
    const api = requester.request('api');
    route(okReply('api', { sections: [{ path: 'api', nodeCount: 2 }, { path: 'web' }] }));
    assert.deepEqual(await api, { ...okFor('api'), sections: [{ path: 'api', nodeCount: 2 }] });
    assert.deepEqual(warnings, ['Code Map reply had 1 malformed section count; dropped.']);
  });

  it('ok with cross-section counts (P4-4 phase 3a): kept when well-formed, malformed ones dropped and logged once', { timeout: 5_000 }, async () => {
    const { requester, route, warnings } = routed();
    const api = requester.request('api');
    const edges = [{ section: 'web', outgoing: 9, incoming: 3 }];
    route(okReply('api', { crossSectionEdges: [...edges, { section: 'docs', outgoing: 0, incoming: 0 }, null] }));
    assert.deepEqual(await api, { ...okFor('api'), crossSectionEdges: edges });
    assert.deepEqual(warnings, ['Code Map reply had 2 malformed cross-section counts; dropped.']);
  });

  it('error: settles with its message (echoed, or with no echo at all)', { timeout: 5_000 }, async () => {
    const { requester, route } = routed();
    const api = requester.request('api');
    route(errorReply('No project has finished indexing yet.', 'api'));
    assert.deepEqual(await api, { status: 'error', message: 'No project has finished indexing yet.' });
    const whole = requester.request();
    route(errorReply('Invalid section.'));
    assert.deepEqual(await whole, { status: 'error', message: 'Invalid section.' });
  });

  it('unknown-section: settles the explicit state', { timeout: 5_000 }, async () => {
    const { requester, route } = routed();
    const docs = requester.request('docs');
    route(unknownReply('docs'));
    assert.deepEqual(await docs, { status: 'unknown-section', section: 'docs', knownSections: ['web', 'api'] });
  });

  it('malformed unknown-section or echo: an explicit malformed-reply error', { timeout: 5_000 }, async () => {
    const { requester, route } = routed();
    const docs = requester.request('docs');
    route(unknownReply('docs', 'web'));
    assert.deepEqual(await docs, { status: 'unknown-section', section: 'docs', knownSections: [] });
    const bad = requester.request('x');
    route(unknownReply(42));
    assert.deepEqual(await bad, MALFORMED_REPLY_RESULT);
    const ok = requester.request();
    route(okReply(undefined));
    assert.deepEqual(await ok, MALFORMED_REPLY_RESULT, 'an ok reply with no echo cannot be matched');
  });

  it('no request in flight: logged and ignored', () => {
    const { requester, route, warnings } = routed();
    route(okReply(null));
    route(errorReply('late'));
    assert.equal(requester.inFlightSection(), undefined);
    assert.equal(warnings.length, 2);
  });

  it('echoed-section mismatch: the stale reply is dropped and the request keeps waiting', { timeout: 5_000 }, async () => {
    const { requester, route, warnings } = routed();
    const web = requester.request('web');
    for (const stale of [okReply('api'), okReply(null), unknownReply('docs'), errorReply('boom', 'api')]) {
      route(stale);
    }
    assert.equal(await isSettled(web), false);
    assert.equal(requester.inFlightSection(), 'web');
    assert.equal(warnings.length, 4);
    assert.match(warnings[0]!, /stale Code Map reply for section "api"; still waiting for section "web"/);
    route(okReply('web'));
    assert.deepEqual(await web, okFor('web'));
  });

  it('timeout cascade: api times out, web is sent, api’s late reply never settles web', { timeout: 5_000 }, async () => {
    const harness = setup({ timeoutMs: 200 });
    const warnings: string[] = [];
    const route = (message: Message) => routeCodeMapReply(message, harness.requester, (text) => warnings.push(text));
    const api = harness.requester.request('api');
    const web = harness.requester.request('web');
    assert.equal((await awaitTimeout(api)).status, 'error', 'api timed out');
    assert.deepEqual(harness.sent, ['api', 'web']);
    route(okReply('api'));
    route(errorReply('late api failure', 'api'));
    assert.equal(await isSettled(web), false, 'web still waits for its own reply');
    route(okReply('web'));
    assert.deepEqual(await web, okFor('web'));
  });
});


// P5-b founder decision 2: the map's Retry forces a fresh read.
describe('forced Code Map requests (P5-b founder decision 2)', () => {
  function forcedSetup() {
    const sent: [CodeMapRequestKey, boolean][] = [];
    const requester = createCodeMapRequester({
      isRunning: () => true,
      send: (section, force) => {
        sent.push([section, force]);
      },
      timeoutMs: 60_000,
    });
    return { requester, sent };
  }

  it('sends force only for a forced request', () => {
    const { requester, sent } = forcedSetup();
    void requester.request('api');
    requester.settleInFlight(okFor('api'));
    void requester.request('api', true);
    requester.settleInFlight(okFor('api'));
    void requester.request(undefined, true);
    assert.deepEqual(sent, [
      ['api', false],
      ['api', true],
      [null, true],
    ]);
  });

  it('a forced call never shares an unforced request already sent; it is sent with force once that settles', async () => {
    const { requester, sent } = forcedSetup();
    const plain = requester.request('api');
    const forced = requester.request('api', true);
    assert.notEqual(forced, plain);
    assert.deepEqual(sent, [['api', false]]);
    requester.settleInFlight(okFor('api'));
    assert.deepEqual(sent, [
      ['api', false],
      ['api', true],
    ]);
    assert.equal(await isSettled(forced), false, 'the forced call waits for its own reply');
    requester.settleInFlight(okFor('api'));
    assert.deepEqual(await forced, okFor('api'));
  });

  it('an unforced call shares a forced request in flight; a waiting request is shared and upgraded to force', () => {
    const { requester, sent } = forcedSetup();
    const forced = requester.request('api', true);
    assert.equal(requester.request('api'), forced, 'an unforced call may share a forced one');
    const waitingPlain = requester.request('web');
    assert.equal(requester.request('web', true), waitingPlain, 'the waiting web request is shared');
    requester.settleInFlight(okFor('api'));
    assert.deepEqual(sent, [
      ['api', true],
      ['web', true],
    ]);
  });

  it('parseCodeMapOptionsArg: absent or {force: boolean} only', () => {
    assert.deepEqual(parseCodeMapOptionsArg(undefined), { ok: true, force: false });
    assert.deepEqual(parseCodeMapOptionsArg({}), { ok: true, force: false });
    assert.deepEqual(parseCodeMapOptionsArg({ force: true }), { ok: true, force: true });
    assert.deepEqual(parseCodeMapOptionsArg({ force: false }), { ok: true, force: false });
    for (const bad of [null, true, 'force', 1, [], { force: 'yes' }, { force: 1 }, { force: true, extra: 1 }]) {
      assert.deepEqual(parseCodeMapOptionsArg(bad), { ok: false }, JSON.stringify(bad));
    }
    assert.deepEqual(INVALID_CODE_MAP_OPTIONS_RESULT, { status: 'error', message: 'Invalid Code Map request options.' });
  });

  it('main validates the options before sending, and puts force on the message only when set (source)', () => {
    const main = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8');
    const handler = main.slice(main.indexOf('ipcMain.handle(IpcChannels.codeMapGet'), main.indexOf('ipcMain.handle(IpcChannels.sourceReadRange'));
    assert.match(handler, /\(_event, section: unknown, options: unknown\)/);
    assert.match(handler, /const parsedOptions = parseCodeMapOptionsArg\(options\);/);
    assert.match(handler, /parsedOptions\.ok \? requestCodeMap\(parsed\.section, parsedOptions\.force\) : Promise\.resolve\(INVALID_CODE_MAP_OPTIONS_RESULT\)/);
    assert.match(main, /\.\.\.\(force \? \{ force: true as const \} : \{\}\),/);
    assert.match(main, /return codeMapRequests\.request\(section, force\);/);
  });

  it('preload passes {force: true} only when forced; every other call is unchanged (source)', () => {
    const preload = readFileSync(fileURLToPath(new URL('../preload/index.ts', import.meta.url)), 'utf8');
    assert.match(preload, /options\?\.force === true\s*\? invoke\(IpcChannels\.codeMapGet, section, \{ force: true \}\)/);
    assert.match(preload, /: section === undefined\s*\? invoke\(IpcChannels\.codeMapGet\)\s*: invoke\(IpcChannels\.codeMapGet, section\)/);
  });

  // W-129: every request crosses the preload's one \`invoke\`, which takes
  // Electron's "Error invoking remote method …" wrapper off its failures.
  it('every preload request goes through the wrapper that strips IPC error prefixes', () => {
    const preload = readFileSync(fileURLToPath(new URL('../preload/index.ts', import.meta.url)), 'utf8');
    const direct = preload.match(/ipcRenderer\.invoke\(/g) ?? [];
    assert.equal(direct.length, 1, 'only the wrapper itself calls ipcRenderer.invoke');
    assert.match(preload, /const invoke = withoutIpcErrorPrefix\(\(channel: string, \.\.\.args: unknown\[\]\) => ipcRenderer\.invoke\(channel, \.\.\.args\)\);/);
  });
});
