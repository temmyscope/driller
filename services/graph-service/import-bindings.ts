/**
 * W-186: what one parsed JavaScript or TypeScript file brings in from other
 * modules, and which of it a function's lines use. Syntax only: which modules
 * are packages is `import-origin.ts`'s job, reading files is
 * `package-uses.ts`'s.
 *
 * Shadowing is settled by TypeScript's own checker over the one file alone
 * (no libraries, no other files), so a parameter or local variable that
 * reuses an imported name is never taken for the import.
 */
import type ts from 'typescript';

type TypeScript = typeof ts;

/** A name a file binds to something from another module. */
export interface ImportBinding {
  name: string;
  /** The export's name, `default`, or `*` for the whole module. */
  imported: string;
  specifier: string;
  /** The identifier that declares the name. */
  declaration: ts.Identifier;
}

/** A `require('x')` or `import('x')` whose result is used where it stands, bound to no name. */
export interface InlineImport {
  name: string;
  imported: string;
  specifier: string;
  call: ts.CallExpression;
}

export interface FileImports {
  bindings: ImportBinding[];
  inline: InlineImport[];
}

/** The literal module of a `require('x')` or `import('x')` call, if it is one. */
function loadedModule(ts: TypeScript, node: ts.Node): { call: ts.CallExpression; specifier: string; keyword: string } | undefined {
  if (!ts.isCallExpression(node)) {
    return undefined;
  }
  const [argument] = node.arguments;
  if (argument === undefined || !ts.isStringLiteralLike(argument)) {
    return undefined;
  }
  if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return { call: node, specifier: argument.text, keyword: 'import' };
  }
  return ts.isIdentifier(node.expression) && node.expression.text === 'require'
    ? { call: node, specifier: argument.text, keyword: 'require' }
    : undefined;
}

/** Every name a binding pattern declares, with the export it takes: `{ a, b: c, ...rest }` is a, b and `*`. */
function patternBindings(ts: TypeScript, pattern: ts.BindingPattern, specifier: string, member?: string): ImportBinding[] {
  return pattern.elements.flatMap((element) => {
    if (!ts.isBindingElement(element)) {
      return [];
    }
    const property = element.propertyName ?? element.name;
    const own =
      ts.isObjectBindingPattern(pattern) && element.dotDotDotToken === undefined && (ts.isIdentifier(property) || ts.isStringLiteralLike(property))
        ? property.text
        : '*';
    const imported = member ?? own;
    return ts.isIdentifier(element.name)
      ? [{ name: element.name.text, imported, specifier, declaration: element.name }]
      : patternBindings(ts, element.name, specifier, imported);
  });
}

/** Follows a loaded module to where its value goes: a declared name or pattern, or nothing (used in place). */
function followLoad(ts: TypeScript, load: { call: ts.CallExpression; specifier: string; keyword: string }): ImportBinding[] | InlineImport {
  let node: ts.Node = load.call;
  let member: string | undefined;
  for (;;) {
    const parent: ts.Node = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
      member ??= parent.name.text;
    } else if (
      !ts.isAwaitExpression(parent) &&
      !ts.isParenthesizedExpression(parent) &&
      !ts.isAsExpression(parent) &&
      !ts.isSatisfiesExpression(parent) &&
      !ts.isNonNullExpression(parent)
    ) {
      break;
    }
    node = parent;
  }
  const { specifier, call } = load;
  if (ts.isVariableDeclaration(node.parent) && node.parent.initializer === node) {
    const { name } = node.parent;
    return ts.isIdentifier(name)
      ? [{ name: name.text, imported: member ?? '*', specifier, declaration: name }]
      : patternBindings(ts, name, specifier, member);
  }
  return { name: member ?? `${load.keyword}('${specifier}')`, imported: member ?? '*', specifier, call };
}

/** Every value `file` takes from another module (type-only imports are none), by import, `import x = require()`, `require()` or `import()`. */
export function readFileImports(ts: TypeScript, file: ts.SourceFile): FileImports {
  const found: FileImports = { bindings: [], inline: [] };
  const add = (declaration: ts.Identifier, imported: string, specifier: string) =>
    found.bindings.push({ name: declaration.text, imported, specifier, declaration });
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause;
      const specifier = node.moduleSpecifier.text;
      if (clause?.isTypeOnly === true) {
        return;
      }
      if (clause?.name !== undefined) {
        add(clause.name, 'default', specifier);
      }
      const named = clause?.namedBindings;
      if (named !== undefined && ts.isNamespaceImport(named)) {
        add(named.name, '*', specifier);
      } else if (named !== undefined) {
        for (const element of named.elements.filter((candidate) => !candidate.isTypeOnly)) {
          add(element.name, (element.propertyName ?? element.name).text, specifier);
        }
      }
      return;
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const { expression } = node.moduleReference;
      if (!node.isTypeOnly && ts.isStringLiteralLike(expression)) {
        add(node.name, '*', expression.text);
      }
      return;
    }
    const load = loadedModule(ts, node);
    if (load !== undefined) {
      const followed = followLoad(ts, load);
      if (Array.isArray(followed)) {
        found.bindings.push(...followed);
      } else {
        found.inline.push(followed);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** One parsed file, with the checker that resolves its names. */
export interface ParsedFile {
  file: ts.SourceFile;
  checker: ts.TypeChecker;
  /** Whether the file parses. JavaScript written with TypeScript or Flow annotations does. */
  valid: boolean;
}

/** TypeScript's "only allowed in TypeScript files" errors: the file still parsed. */
const isTypeScriptOnlyError = (code: number): boolean => code >= 8000 && code < 9000;

/** Parses `source` on its own: `fileName`'s extension picks the language, and nothing else is read. */
export function parseFile(ts: TypeScript, fileName: string, source: string): ParsedFile {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const program = ts.createProgram(
    [fileName],
    {
      allowJs: true,
      jsx: ts.JsxEmit.Preserve,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noLib: true,
      noResolve: true,
      target: ts.ScriptTarget.Latest,
      types: [],
    },
    {
      fileExists: (name) => name === fileName,
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: () => '/',
      getDefaultLibFileName: () => 'lib.d.ts',
      getNewLine: () => '\n',
      getSourceFile: (name) => (name === fileName ? file : undefined),
      readFile: () => undefined,
      useCaseSensitiveFileNames: () => true,
      // Never called: nothing is emitted.
      writeFile: () => undefined,
    },
  );
  const valid = program.getSyntacticDiagnostics(file).every(({ code }) => isTypeScriptOnlyError(code));
  return { file, checker: program.getTypeChecker(), valid };
}

/** Whether `at` sits in a type: an annotation, `as T`, `<T>`, `typeof x` as a type, `implements T`. */
function isInType(ts: TypeScript, at: ts.Node): boolean {
  for (let node = at; node !== undefined && !ts.isSourceFile(node); node = node.parent) {
    if (ts.isExpressionWithTypeArguments(node)) {
      // `extends Base` runs Base; `implements T` does not. Its type arguments were caught below it.
      if (ts.isHeritageClause(node.parent) && (node.parent.token === ts.SyntaxKind.ImplementsKeyword || !ts.isClassLike(node.parent.parent))) {
        return true;
      }
    } else if (ts.isTypeNode(node) || ts.isTypeParameterDeclaration(node)) {
      return true;
    }
  }
  return false;
}

/** Whether `identifier` reads a variable, rather than naming a declaration, property, key, attribute or label. */
function readsVariable(ts: TypeScript, identifier: ts.Identifier): boolean {
  const parent = identifier.parent;
  if (ts.isShorthandPropertyAssignment(parent)) {
    return parent.name === identifier || parent.objectAssignmentInitializer === identifier;
  }
  const { name, propertyName, label } = parent as { name?: ts.Node; propertyName?: ts.Node; label?: ts.Node };
  return name !== identifier && propertyName !== identifier && label !== identifier;
}

/**
 * Which of `imports` run in `within` from line `fromLine` on (a decorator
 * above a method is not the method's own line).
 */
export function usedImports(
  ts: TypeScript,
  { file, checker }: ParsedFile,
  imports: FileImports,
  within: ts.Node,
  fromLine: number,
): (ImportBinding | InlineImport)[] {
  const from = file.getPositionOfLineAndCharacter(fromLine - 1, 0);
  const byDeclaration = new Map<ts.Node, ImportBinding>(imports.bindings.map((binding) => [binding.declaration.parent, binding]));
  const names = new Set(imports.bindings.map((binding) => binding.name));
  const inline = new Map<ts.Node, InlineImport>(imports.inline.map((entry) => [entry.call, entry]));
  const used = new Set<ImportBinding | InlineImport>();
  const visit = (node: ts.Node): void => {
    const here = inline.get(node);
    if (here !== undefined && node.getStart(file) >= from) {
      used.add(here);
    }
    if (ts.isIdentifier(node) && names.has(node.text) && node.getStart(file) >= from && readsVariable(ts, node) && !isInType(ts, node)) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
      for (const declaration of symbol?.declarations ?? []) {
        const binding = byDeclaration.get(declaration);
        if (binding !== undefined) {
          used.add(binding);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(within);
  return [...used];
}

/** A function in a file, as the backend might record it. */
interface FunctionPlace {
  name: string;
  /** Its own node, or the `const f = …`, `key: …` or `a.f = …` that names it. */
  node: ts.Node;
  /** The lines the backend may give as its first. */
  startLines: number[];
  endLine: number;
}

/** The text of a declared name, without a private name's `#`. */
function nameText(ts: TypeScript, name: ts.Node): string | undefined {
  return ts.isPrivateIdentifier(name) ? name.text.replace(/^#/, '') : ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined;
}

/** What names a function expression: the variable, property or assignment it is the value of, wrapped in calls or not. */
function holderOf(ts: TypeScript, fn: ts.Node): { name: ts.Node; node: ts.Node } | undefined {
  let value = fn;
  while (
    ts.isParenthesizedExpression(value.parent) ||
    ts.isCallExpression(value.parent) ||
    ts.isAsExpression(value.parent) ||
    ts.isSatisfiesExpression(value.parent)
  ) {
    value = value.parent;
  }
  const parent = value.parent;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
    return { name: parent.name, node: parent };
  }
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === value) {
    return { name: ts.isPropertyAccessExpression(parent.left) ? parent.left.name : parent.left, node: parent };
  }
  return undefined;
}

/** Every named function in `file`. */
export function functionPlaces(ts: TypeScript, file: ts.SourceFile): FunctionPlace[] {
  const lineAt = (position: number) => file.getLineAndCharacterOfPosition(position).line + 1;
  const places: FunctionPlace[] = [];
  const add = (name: string | undefined, node: ts.Node) => {
    if (name === undefined) {
      return;
    }
    const starts = [node.getStart(file)];
    // The backend starts a decorated method below its decorators.
    const undecorated = (ts.canHaveModifiers(node) ? ts.getModifiers(node)?.[0] : undefined) ?? (node as ts.NamedDeclaration).name;
    if (undecorated !== undefined) {
      starts.push(undecorated.getStart(file));
    }
    // `export const f = …` starts at `export`.
    const list = ts.isVariableDeclaration(node) ? node.parent : undefined;
    if (list !== undefined && ts.isVariableDeclarationList(list)) {
      starts.push((ts.isVariableStatement(list.parent) ? list.parent : list).getStart(file));
    }
    places.push({ name, node, startLines: starts.map(lineAt), endLine: lineAt(node.end) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) && (node as ts.FunctionLikeDeclaration).body !== undefined) {
      const holder = ts.isFunctionExpression(node) || ts.isArrowFunction(node) ? holderOf(ts, node) : undefined;
      if (holder !== undefined) {
        add(nameText(ts, holder.name), holder.node);
      }
      add(ts.isConstructorDeclaration(node) ? 'constructor' : node.name && nameText(ts, node.name), node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return places;
}

/** The function named `name` that starts on `startLine`, preferring one that also ends on `endLine`. */
export function locateFunction(places: readonly FunctionPlace[], name: string, startLine: number, endLine: number): ts.Node | undefined {
  const wanted = name.replace(/^#|^(['"])(.*)\1$/g, '$2');
  const here = places.filter((place) => place.name === wanted && place.startLines.includes(startLine));
  return (here.find((place) => place.endLine === endLine) ?? here[0])?.node;
}
