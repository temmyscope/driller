/**
 * W-185: vendored code kept off the Code Map. A function project code calls
 * directly stays as a "Third party" boundary Node; nothing below it does.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { boundVendorCode, isVendorPath } from './vendor-code';

describe('isVendorPath', () => {
  it('recognises the vendor folders the founder agreed (W-185), at any depth and in any case', () => {
    for (const file of [
      'third_party/zlib/inflate.ts',
      'libs/third-party/x.c',
      'src/ThirdParty/x.ts',
      '3rdparty/thing.ts',
      'extern/glfw/glfw.c',
      'native/external/lib.cpp',
      'deps/jason/lib/jason.ex',
      'go/vendor/github.com/x/y/y.go',
      'vendored/mimalloc/alloc.c',
      'ios/Pods/Alamofire/Session.swift',
      'web/bower_components/jquery/jquery.js',
      'pkg/node_modules/left-pad/index.js',
    ]) {
      assert.equal(isVendorPath(file), true, file);
    }
  });

  it('recognises checked-in minified bundles by name, wherever they sit', () => {
    assert.equal(isVendorPath('public/js/bundle.min.js'), true);
    assert.equal(isVendorPath('static/chart.min.mjs'), true);
    assert.equal(isVendorPath('static/chart.MIN.cjs'), true);
    assert.equal(isVendorPath('/abs/elsewhere/lib.min.js'), true);
  });

  it("leaves a project's own code alone, including names that only look like vendor folders", () => {
    for (const file of [
      'src/app.ts',
      'src/vendors/invoice.ts',
      'src/externalApi.ts',
      'src/deps.ts',
      'services/vendor-portal.ts',
      'public/js/app.bundle.js',
      'src/minify.js',
      'docs/min.js',
    ]) {
      assert.equal(isVendorPath(file), false, file);
    }
  });

  it('only counts folders inside the project: a project stored under ~/external/ is not vendor code', () => {
    assert.equal(isVendorPath('/home/u/external/myproj/src/a.ts'), false);
    assert.equal(isVendorPath('../third_party/x.ts'), false);
  });
});

type TestNode = { id: string; name: string; file: string; kind: 'Function' | 'Interface' | 'Type' | 'Module' };

function fn(id: string, file: string, kind: TestNode['kind'] = 'Function'): TestNode {
  return { id, name: id.split('.').pop()!, file, kind };
}

describe('boundVendorCode', () => {
  const nodes = [
    fn('app.loadConfig', 'src/app.ts'),
    fn('app.localHelper', 'src/local.ts'),
    fn('zlib.inflate', 'third_party/zlib/inflate.ts'),
    fn('zlib.inflateBlock', 'third_party/zlib/inflate.ts'),
    fn('zlib.crc', 'third_party/zlib/crc.ts'),
    fn('zlib.module', 'third_party/zlib/inflate.ts', 'Module'),
    fn('zlib.Options', 'third_party/zlib/options.ts', 'Interface'),
    fn('bundle.minified', 'public/js/bundle.min.js'),
  ];
  const edges = [
    { source: 'app.loadConfig', target: 'app.localHelper', kind: 'CALLS' as const },
    { source: 'app.loadConfig', target: 'zlib.inflate', kind: 'CALLS' as const },
    { source: 'app.loadConfig', target: 'zlib.Options', kind: 'USAGE' as const },
    { source: 'app.localHelper', target: 'zlib.inflate', kind: 'CALLS' as const },
    { source: 'zlib.inflate', target: 'zlib.inflateBlock', kind: 'CALLS' as const },
    { source: 'zlib.inflateBlock', target: 'zlib.crc', kind: 'CALLS' as const },
    { source: 'zlib.module', target: 'zlib.inflate', kind: 'CALLS' as const },
    { source: 'zlib.crc', target: 'app.localHelper', kind: 'CALLS' as const },
    { source: 'bundle.minified', target: 'zlib.crc', kind: 'CALLS' as const },
  ];

  it('keeps a vendor function project code calls, marked third party, and drops everything below it', () => {
    const result = boundVendorCode(nodes, edges);
    assert.deepEqual(
      result.nodes.map((n) => [n.id, n.thirdParty ?? false]),
      [
        ['app.loadConfig', false],
        ['app.localHelper', false],
        ['zlib.inflate', true],
      ],
    );
    assert.deepEqual(
      result.edges.map((e) => `${e.source} -${e.kind}-> ${e.target}`),
      ['app.loadConfig -CALLS-> app.localHelper', 'app.loadConfig -CALLS-> zlib.inflate', 'app.localHelper -CALLS-> zlib.inflate'],
    );
  });

  it('gives no boundary Node an outgoing edge, so nothing can be drilled or traced below it', () => {
    const result = boundVendorCode(nodes, edges);
    const boundary = new Set(result.nodes.filter((n) => n.thirdParty === true).map((n) => n.id));
    assert.deepEqual(
      result.edges.filter((e) => boundary.has(e.source)),
      [],
    );
  });

  it('names each caller\'s third-party callees once, sorted by name, with the file they live in', () => {
    const more = [...nodes, fn('acme.adler', 'extern/acme/adler.ts')];
    const result = boundVendorCode(more, [
      ...edges,
      { source: 'app.loadConfig', target: 'acme.adler', kind: 'CALLS' },
      { source: 'app.loadConfig', target: 'zlib.inflate', kind: 'CALLS' },
    ]);
    const byId = new Map(result.nodes.map((n) => [n.id, n]));
    assert.deepEqual(byId.get('app.loadConfig')?.thirdPartyCalls, [
      { id: 'acme.adler', name: 'adler', file: 'extern/acme/adler.ts' },
      { id: 'zlib.inflate', name: 'inflate', file: 'third_party/zlib/inflate.ts' },
    ]);
    assert.deepEqual(byId.get('app.localHelper')?.thirdPartyCalls, [
      { id: 'zlib.inflate', name: 'inflate', file: 'third_party/zlib/inflate.ts' },
    ]);
    assert.equal(byId.get('zlib.inflate')?.thirdPartyCalls, undefined);
  });

  it("names a vendored method as driller shows it everywhere else, Type.method (W-184), and sorts by that name", () => {
    const run = { ...fn('zlib.Inflater.run', 'third_party/zlib/inflater.ts'), memberOf: { id: 'zlib.Inflater', name: 'Inflater' } };
    const result = boundVendorCode(
      [...nodes, run, fn('acme.adler', 'extern/acme/adler.ts')],
      [
        ...edges,
        { source: 'app.loadConfig', target: 'zlib.Inflater.run', kind: 'CALLS' },
        { source: 'app.loadConfig', target: 'acme.adler', kind: 'CALLS' },
      ],
    );
    const byId = new Map(result.nodes.map((n) => [n.id, n]));
    assert.deepEqual(
      byId.get('app.loadConfig')?.thirdPartyCalls?.map((call) => call.name),
      ['Inflater.run', 'adler', 'inflate'],
    );
    assert.equal(byId.get('zlib.Inflater.run')?.name, 'run', "the boundary Node keeps its own name; only the caller's list composes it");
  });

  it('a vendor type or Module project code uses never becomes a boundary Node: only a called function does', () => {
    const result = boundVendorCode(nodes, edges);
    assert.equal(result.nodes.some((n) => n.id === 'zlib.Options' || n.id === 'zlib.module'), false);
  });

  it('returns the inputs themselves when the project has no vendor code', () => {
    const own = nodes.slice(0, 2);
    const ownEdges = edges.slice(0, 1);
    const result = boundVendorCode(own, ownEdges);
    assert.equal(result.nodes, own);
    assert.equal(result.edges, ownEdges);
  });

  it('a vendor Node sharing its id with a project Node never takes the project one with it', () => {
    const result = boundVendorCode(
      [fn('dup', 'src/dup.ts'), fn('dup', 'third_party/dup.ts'), fn('caller', 'src/c.ts')],
      [{ source: 'caller', target: 'dup', kind: 'CALLS' }],
    );
    assert.deepEqual(
      result.nodes.map((n) => [n.id, n.file, n.thirdParty ?? false]),
      [
        ['dup', 'src/dup.ts', false],
        ['caller', 'src/c.ts', false],
      ],
    );
    assert.deepEqual(result.edges, [{ source: 'caller', target: 'dup', kind: 'CALLS' }]);
  });
});
