/**
 * P4-2 phase 1: the Code Map Node query's `isTest` column is actually parsed
 * off a real-shaped `query_graph` text block, and the query's columns match
 * what the parser reads.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cbmEnvironment, CODE_MAP_NODES_QUERY, parseCodeMapNodeRow, parseQueryGraphRows, parseTestFlag } from './mcp-client';
import { readFileSync } from 'node:fs';

const NODE_COLUMNS = ['id', 'name', 'file', 'startLine', 'endLine', 'kind', 'complexity', 'cognitive', 'isTest'];

describe('CODE_MAP_NODES_QUERY', () => {
  it('returns exactly the columns parseCodeMapNodeRow reads, isTest included', () => {
    const aliases = [...CODE_MAP_NODES_QUERY.matchAll(/ AS (\w+)/g)].map((match) => match[1]);
    assert.deepEqual(aliases, NODE_COLUMNS);
    assert.match(CODE_MAP_NODES_QUERY, /n\.is_test AS isTest/);
  });
});

describe('parseTestFlag', () => {
  const cases: [unknown, boolean][] = [
    [true, true],
    ['true', true],
    ['True', true],
    ['TRUE', true],
    ['1', true],
    [1, true],
    [false, false],
    ['false', false],
    ['-', false],
    ['', false],
    [undefined, false],
    ['0', false],
    ['yes', false],
  ];
  for (const [value, expected] of cases) {
    it(`${JSON.stringify(value)} → ${expected}`, () => {
      assert.equal(parseTestFlag(value), expected);
    });
  }
});

describe('parseCodeMapNodeRow over a real-shaped query_graph response', () => {
  // The backend's plain-text table (see `parseCodeMapRows`'s doc comment):
  // numeric and boolean columns come back quoted, an absent property as `-`.
  const text = [
    `rows: 6  (cols: ${NODE_COLUMNS.join(' ')})`,
    '  proj.src.a.run run src/a.ts "1" "9" Function "4" "7" "false"',
    '  proj.src.a_test.it it src/a.test.ts "1" "3" Function "0" "0" "true"',
    '  proj.src.a_test.Shape Shape src/a.test.ts "4" "6" Interface "0" "0" "false"',
    '  proj.src.fixtures.make make src/fixtures.ts "1" "2" Function "1" "1" "True"',
    '  proj.src.b.helper helper src/b.ts "1" "2" Function "1" "1" -',
    '  proj.src.c.flagged flagged src/c.ts "1" "2" Function "1" "1" "1"',
    'total: 6',
  ].join('\n');

  it('sets isTest only when the backend flag is true', () => {
    const rows = parseQueryGraphRows(text, 'test');
    assert.equal(rows.length, 6);
    const nodes = rows.map(parseCodeMapNodeRow);
    assert.deepEqual(
      nodes.map((n) => [n?.id.split('.').pop(), n?.isTest]),
      [
        ['run', undefined],
        ['it', true],
        ['Shape', undefined],
        ['make', true],
        ['helper', undefined],
        ['flagged', true],
      ],
    );
    // Absent, not `false`: the key itself is omitted.
    assert.equal('isTest' in nodes[0]!, false);
    assert.equal(nodes[0]!.complexity, 4);
  });
});

describe('cbmEnvironment (CBM_* settings reach the backend child)', () => {
  it('passes every CBM_* string variable and nothing else', () => {
    const env = cbmEnvironment({ CBM_CACHE_DIR: '/tmp/cbm', CBM_INDEX_LOG: '1', HOME: '/h', PATH: '/p', CBMX: 'no', cbm_lower: 'no', CBM_UNDEF: undefined });
    assert.deepEqual(env, { CBM_CACHE_DIR: '/tmp/cbm', CBM_INDEX_LOG: '1' });
  });

  it('is empty when no CBM_* variable is set', () => {
    assert.deepEqual(cbmEnvironment({ HOME: '/h' }), {});
  });

  it('is passed to every StdioClientTransport the client creates', () => {
    const src = readFileSync(new URL('./mcp-client.ts', import.meta.url), 'utf8');
    const transports = src.match(/new StdioClientTransport\(\{[^}]*\}\)/g) ?? [];
    assert.ok(transports.length >= 2);
    for (const t of transports) assert.match(t, /env: cbmEnvironment\(\)/);
  });
});

/**
 * W-119: the `query_graph` text table parser's edges — what the backend
 * sends when a value carries spaces or quotes, a row is malformed, or the
 * header and the body disagree.
 */
describe('W-119: parseQueryGraphRows at its edges', () => {
  const quiet = <T>(run: () => T): T => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      return run();
    } finally {
      console.warn = warn;
    }
  };

  it('a quoted value keeps its spaces and escaped quotes', () => {
    const rows = parseQueryGraphRows('rows: 1  (cols: id doc)\n  a.b "says \\"hi\\" twice"\n', 'test');
    assert.deepEqual(rows, [{ id: 'a.b', doc: 'says "hi" twice' }]);
  });

  it('a row with the wrong number of values is dropped, and the rows around it are kept', () => {
    const rows = quiet(() => parseQueryGraphRows('rows: 3  (cols: id kind)\n  a Function\n  b Function extra\n  c Method\n', 'test'));
    assert.deepEqual(rows, [
      { id: 'a', kind: 'Function' },
      { id: 'c', kind: 'Method' },
    ]);
  });

  it('a header promising more rows than follow yields the rows that are there', () => {
    const rows = quiet(() => parseQueryGraphRows('rows: 5  (cols: id)\n  a\n  b', 'test'));
    assert.deepEqual(rows, [{ id: 'a' }, { id: 'b' }]);
  });

  it('the summary lines after the rows are never read as rows', () => {
    const rows = parseQueryGraphRows('rows: 1  (cols: id kind)\n  a Function\ntotal: 1\nhint: add LIMIT\n', 'test');
    assert.deepEqual(rows, [{ id: 'a', kind: 'Function' }]);
  });

  it('Windows line endings parse the same', () => {
    assert.deepEqual(parseQueryGraphRows('rows: 1  (cols: id)\r\n  a\r\n', 'test'), [{ id: 'a' }]);
  });

  it('a response without the table header is an error naming the query', () => {
    assert.throws(() => parseQueryGraphRows('Error: no such label', 'Code Map nodes'), /query_graph \(Code Map nodes\).*rows: N/);
  });

  it('zero rows is an empty list, not an error', () => {
    assert.deepEqual(parseQueryGraphRows('rows: 0  (cols: id kind)\ntotal: 0\n', 'test'), []);
  });
});
