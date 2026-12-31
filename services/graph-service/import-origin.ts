/**
 * W-186: whether an import leaves the project's own code. A package does, a
 * Node built-in does, and so does a file in a vendor folder the backend
 * never indexes. A relative import, a tsconfig path alias, a file found
 * through `baseUrl` and another package of the same repository do not.
 *
 * What driller can't tell it leaves out: a bare name that is neither
 * declared in a `package.json` nor installed is most likely a bundler's own
 * alias, which only that bundler's config would explain.
 *
 * Read-only (AD-17): it looks at `tsconfig.json`, `jsconfig.json`,
 * `package.json` and `node_modules`, and writes nothing.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

import type ts from 'typescript';

import { isUnindexedVendorPath } from './vendor-code';

type TypeScript = typeof ts;

/** Where an import leads when it leaves the project's code: what to show for it. `undefined` when it does not, or driller can't tell. */
export type ImportOrigin = (specifier: string, file: string) => string | undefined;

/** A specifier that names its registry or URL outright (`node:fs`, `npm:zod`, `https://…`). */
const EXPLICIT_OUTSIDE = /^(?:node|npm|jsr|bun|https?):/;
/** A name npm would accept, with an optional subpath; `@/x` and `~/x` are not. */
const PACKAGE_SPECIFIER = /^((?:@[\w.-]+\/)?[a-z0-9_][\w.-]*)(?:\/.*)?$/i;

interface PackageManifest {
  name?: unknown;
  dependencies?: unknown;
  devDependencies?: unknown;
  peerDependencies?: unknown;
  optionalDependencies?: unknown;
}

const memoize = <T>(compute: (key: string) => T): ((key: string) => T) => {
  const known = new Map<string, T>();
  return (key) => {
    if (!known.has(key)) {
      known.set(key, compute(key));
    }
    return known.get(key)!;
  };
};

/** `folder` and every folder above it, up to the project root (`''`). */
function foldersUp(folder: string): string[] {
  return folder === '' || folder === '.' ? [''] : [folder, ...foldersUp(path.posix.dirname(folder))];
}

/** How a project's imports resolve: the files its tsconfig path aliases, `baseUrl` and `node_modules` lead to. Shared by `createImportOrigin` and `name-matched-edges.ts`. */
export interface SpecifierResolver {
  /** `file`, which exists, relative to the project past any link, or `undefined` outside it. */
  inProject: (file: string) => string | undefined;
  /** The compiler options that hold a folder's path aliases: its nearest config's, and those of the configs it references. */
  aliasOptions: (folder: string) => ts.CompilerOptions[];
  /** The file an import from `folder` resolves to under `options`; its real path, past any link. */
  resolve: (specifier: string, folder: string, options: ts.CompilerOptions) => string | undefined;
}

export function createSpecifierResolver(ts: TypeScript, projectRoot: string): SpecifierResolver {
  const realRoot = realpathSync(projectRoot);

  const inProject = (file: string): string | undefined => {
    const relative = path.relative(realRoot, realpathSync(file)).split(path.sep).join('/');
    return relative === '..' || relative.startsWith('../') || path.isAbsolute(relative) ? undefined : relative;
  };

  const aliasOptions = memoize((folder: string): ts.CompilerOptions[] => {
    const read = (configFile: string): { options: ts.CompilerOptions; references: string[] } => {
      const { config } = ts.readConfigFile(configFile, ts.sys.readFile) as { config?: unknown };
      const parsed = ts.parseJsonConfigFileContent(config ?? {}, { ...ts.sys, readDirectory: () => [] }, path.dirname(configFile), undefined, configFile);
      return { options: parsed.options, references: (parsed.projectReferences ?? []).map((reference) => ts.resolveProjectReferencePath(reference)) };
    };
    for (const above of foldersUp(folder)) {
      for (const name of ['tsconfig.json', 'jsconfig.json']) {
        const configFile = path.join(projectRoot, above, name);
        if (ts.sys.fileExists(configFile)) {
          const { options, references } = read(configFile);
          return [options, ...references.filter((reference) => ts.sys.fileExists(reference)).map((reference) => read(reference).options)];
        }
      }
    }
    return [{}];
  });

  const resolve = (specifier: string, folder: string, options: ts.CompilerOptions): string | undefined =>
    ts.resolveModuleName(
      specifier,
      path.join(projectRoot, folder, 'importer.ts'),
      {
        baseUrl: options.baseUrl,
        paths: options.paths,
        pathsBasePath: options.pathsBasePath,
        allowJs: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        resolveJsonModule: true,
      },
      ts.sys,
    ).resolvedModule?.resolvedFileName;

  return { inProject, aliasOptions, resolve };
}

/**
 * The origin of imports in the project at `projectRoot`. `files` are the
 * project's own files, project-relative: a `package.json` beside or above
 * one names a package of this repository.
 */
export function createImportOrigin(ts: TypeScript, projectRoot: string, files: Iterable<string>): ImportOrigin {
  /** `folder` and every folder above it, up to the project root (`''`). */
  const foldersUpFrom = memoize((folder: string): string[] =>
    folder === '' || folder === '.' ? [''] : [folder, ...foldersUpFrom(path.posix.dirname(folder))],
  );
  const folderOf = (file: string) => path.posix.dirname(file);

  const manifestIn = memoize((folder: string): PackageManifest | undefined => {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path.join(projectRoot, folder, 'package.json'), 'utf8'));
      return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
    } catch {
      return undefined;
    }
  });

  const ownPackages = new Set<unknown>();
  for (const folder of new Set([...files].flatMap((file) => foldersUpFrom(folderOf(file))))) {
    ownPackages.add(manifestIn(folder)?.name);
  }

  const { inProject, aliasOptions, resolve } = createSpecifierResolver(ts, projectRoot);

  /** Whether `specifier` matches a path alias, its file there or not. A bare `*` matches everything, so it says nothing. */
  const isAlias = (specifier: string, options: ts.CompilerOptions): boolean =>
    Object.keys(options.paths ?? {}).some((pattern) => {
      const [before = '', after] = pattern.split('*');
      return after === undefined
        ? specifier === pattern
        : before + after !== '' && specifier.length >= before.length + after.length && specifier.startsWith(before) && specifier.endsWith(after);
    });

  /** The version `name` is declared with by the nearest `package.json` that declares it, and whether there is any `package.json`. */
  const declared = (name: string, folder: string): { version: unknown; anyManifest: boolean } => {
    const manifests = foldersUpFrom(folder).flatMap((above) => manifestIn(above) ?? []);
    for (const manifest of manifests) {
      for (const list of [manifest.dependencies, manifest.devDependencies, manifest.peerDependencies, manifest.optionalDependencies]) {
        if (typeof list === 'object' && list !== null && Object.hasOwn(list, name)) {
          return { version: (list as Record<string, unknown>)[name], anyManifest: true };
        }
      }
    }
    return { version: undefined, anyManifest: manifests.length > 0 };
  };

  const originIn = (specifier: string, folder: string): string | undefined => {
    if (EXPLICIT_OUTSIDE.test(specifier)) {
      return specifier;
    }
    if (/^\.{1,2}(?:\/|$)/.test(specifier)) {
      const target = path.posix.join(folder, specifier);
      return !target.startsWith('..') && isUnindexedVendorPath(target) ? target : undefined;
    }
    const name = PACKAGE_SPECIFIER.exec(specifier)?.[1];
    const options = aliasOptions(folder);
    for (const aliases of options) {
      const resolved = resolve(specifier, folder, aliases);
      const own = resolved === undefined ? undefined : inProject(resolved);
      if (own !== undefined && !own.split('/').includes('node_modules')) {
        return isUnindexedVendorPath(own) ? own : undefined;
      }
      if (resolved !== undefined && name !== undefined) {
        return ownPackages.has(name) ? undefined : specifier;
      }
    }
    if (name === undefined || ownPackages.has(name) || options.some((aliases) => isAlias(specifier, aliases))) {
      return undefined;
    }
    if (isBuiltin(specifier)) {
      return specifier;
    }
    const { version, anyManifest } = declared(name, folder);
    if (typeof version === 'string') {
      return version.startsWith('workspace:') ? undefined : specifier;
    }
    return anyManifest ? undefined : specifier;
  };

  const byFolder = memoize((folder: string) => memoize((specifier: string) => originIn(specifier, folder)));
  return (specifier, file) => byFolder(folderOf(file))(specifier);
}
