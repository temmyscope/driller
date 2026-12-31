# Draft issue for DeusData/codebase-memory-mcp

Post at https://github.com/DeusData/codebase-memory-mcp/issues/new. Everything below the line is the issue.

---

**Title:** Cross-file `USAGE` edges are matched by bare name: a property, parameter or string links to an unrelated function

### What happens

A `USAGE` edge is recorded from an identifier to a function of the same name in another file, even when the source file never imports that file. A property access (`error.code`), an interface member, a parameter or a local variable "uses" any function that shares its name. These edges carry no `strategy` or `confidence`, so a consumer can't tell them from real uses.

`CALLS` edges already say how they resolved (`import_map`, `lsp_ts_import`, `unique_name`, …), so the name-only ones can be filtered there. `USAGE` edges can't be filtered.

### Reproduction

codebase-memory-mcp 0.10.8 (npm) and 0.13.0 (the latest release, from GitHub), macOS arm64, default `index_repository`. Both give the same output.

Four files in a fresh git repository:

```ts
// src/format.ts
export function code(text: string): string {
  return '`' + text + '`';
}
```

```ts
// src/fs.ts — never imports format.ts
export function readText(error: { code?: string }): string {
  return error.code === 'ENOENT' ? '' : 'failed';
}
```

```ts
// src/contracts.ts — never imports format.ts
export interface Api {
  code: (text: string) => string;
}
export const CHANNEL = 'code';
```

```ts
// src/page.ts — the one real use
import { code } from './format';

export function title(text: string): string {
  return code(text);
}
```

```bash
codebase-memory-mcp cli index_repository '{"repo_path":"/tmp/repro"}'
```

```cypher
MATCH (a)-[r:CALLS|USAGE]->(b) WHERE b.name = 'code'
RETURN labels(a) AS sourceLabel, a.name AS source, a.file_path AS sourceFile,
       type(r) AS kind, r.strategy AS strategy, r.confidence AS confidence, b.file_path AS targetFile
```

```
rows: 3  (cols: sourceLabel source sourceFile kind strategy confidence targetFile)
  "[\"Module\"]" src/contracts.ts src/contracts.ts USAGE - - src/format.ts
  "[\"Function\"]" readText src/fs.ts USAGE - - src/format.ts
  "[\"Function\"]" title src/page.ts CALLS lsp_ts_import "0.95" src/format.ts
total: 3
```

**Expected:** only the `CALLS` edge from `title`. Neither `src/fs.ts` nor `src/contracts.ts` imports `src/format.ts`, so neither can use its `code`.

### How often, on a real project

On a TypeScript monorepo of about 500 files, looking at cross-file edges between non-test files whose source file doesn't import the target's file (directly or through one re-exporting index):

| Edge | No import behind it |
|---|---|
| `USAGE` from a function | 164 of 299 |
| `USAGE` from a file's top-level code (Module) | 118 of 132 |
| `CALLS` resolved by name (`unique_name`, `suffix_match`) | 34 of 82 |
| `CALLS` resolved through an import (`import_map`, `lsp_ts_import`, `lsp_ts_jsx_import`) | 0 of 574 |

All 24 of a random sample of the unimported `USAGE` edges were false: a property, parameter, local, comment word or JSX attribute sharing a function's name (`error.code`, `lines.size`, `onClick={…}`, `const update = …`). The import-resolved `CALLS` edges were all sound, so the issue looks specific to how `USAGE` targets are resolved.

### Why it matters

Tools that walk the graph for impact, such as blast radius, callers and entry points, count these edges. In the project above, one small helper named `code` went from 7 Nodes within two hops to 85, because `.code` property reads across the codebase all linked to it.

### Suggestions

Either would help:

1. Resolve cross-file `USAGE` targets the way `CALLS` targets are resolved (through the file's imports, or LSP), and skip a match that resolves to nothing, or to a property or member access.
2. Or, at least, give `USAGE` edges the same `strategy` and `confidence` properties `CALLS` edges have, so consumers can drop name-only matches themselves.

We currently work around it on our side by checking each name-matched edge against the source file's imports.

Possibly related: #2869 (an unresolved bare import binds by name), #3434 (TSX member-name binding), #3705 (C++/Rust field access links to a same-named field).
