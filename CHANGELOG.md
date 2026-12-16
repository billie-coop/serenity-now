# Changelog

## 0.8.0 (2026-12-16)

- - A relative import that lands in another workspace project stops the run, with the fix: import the package by name, and export the file if it isn't exported yet.
  - A tsconfig the root tsconfig references inside a project, like a sibling `tsconfig.e2e.json`, is scanned. A `tsconfig.*.json` nothing reaches is a warning; `excludePatterns` silences it.
  - Exports: a non-code file (README, JSON) needs no source condition, the condition can be an object of conditions, built files it names needn't exist yet, and a package can export only subpaths.
  - `health` and `detect-unused-exports` don't report a package with a `bin` as unused.
  - serenity-now is command-line only, with no JavaScript API. The package's only exports, `./README.md` and `./docs`, are for its docs site.
- Docs: Requirements and Common issues say an imported package's tsconfig must set `composite`; the README shows what sync prints for published packages and the root tsconfig, and that sync can add to `devDependencies`. `--help` and the starter config mention `customConditions`.

## 0.7.2 (2026-12-16)

- A `"private": true` package whose workspace type sets `"published": true` is now an error, since npm won't publish it. A new "Common issues" section in the README lists the errors you'll see when something's off, such as Vite, Vitest or Node looking for `dist/` without the source condition, and the fix for each.

## 0.7.1 (2026-12-16)

- The published package.json carries only the package's own fields: no more of the repo's `workspaces`, `scripts`, `packageManager` or empty `author`, and `repository.directory` points at `packages/serenity-now`.

## 0.7.0 (2026-12-16)

- Published packages now name their sources in package.json with the `@billie-coop/source` export condition, first beside each export (`sourceCondition` to rename it), instead of the workspace type's `build` option, which is removed: mapping `dist/` back to `src/` broke when a bundler renamed an entry. serenity-now checks every export of a published package names an existing source, and adds the condition to `compilerOptions.customConditions` in the tsconfig of each project that imports one, in place of `paths`. A published package that depends on a private workspace package is now an error. Sync writes references on one line (`{ "path": "../lib" }`), says when it ran `formatCommand`, and prints one progress line instead of six section headers; the starter config has trailing commas, extends `tsconfig.options.json` and explains `subType`.

## 0.6.0 (2026-12-16)

- Supports monorepos of libraries that are built and published to npm, not only private monorepos whose packages point at their source.

  - `published: true` on a workspace type marks a package as published. Its test-only imports (`testPatterns`) go in `devDependencies`, other projects get tsconfig `paths` for exactly the subpaths its `exports` offer, and `detect-unused-exports` and `health` no longer report its public API as unused.
  - `build: { outDir, rootDir }` on a workspace type maps a bundler's output (vp pack's `dist/`) back to source, for entry points and subpath exports.
  - Exact subpath exports that `<name>/*` wouldn't find, like `./books.json` in `data/`, get their own `paths` entry.
  - `ignoreImports` no longer removes the dependency, paths and reference of a package imported only through ignored specifiers; they're left alone.
  - Sync keeps the root `tsconfig.json`'s `references` listing every workspace project, and `--check` fails when one is missing (`solutionTsconfig` changes the file, or `false` turns it off).
  - `formatCommand` runs a formatter on the files sync changed. `syncCommand` names your script in `--check`'s hint.
  - `--check` prints only what's out of sync and a one-line result. Output is colored only in a terminal, and `NO_COLOR` turns colors off. Writing the starter config is a success (exit 0), and `--dry-run` and `--check` no longer write it.
  - **For code that imports the package:** `emitChanges` and `syncFiles` also need the new `CommandRunner` service, which `nodeLayer()` provides. `loadConfig` fails with `ConfigCreated` after writing the starter config, instead of a `ConfigurationError`. `consoleLoggerLayer` takes options (`{ verbose, quiet, colors }`) instead of a `verbose` boolean.

## 0.5.0 (2026-12-12)

- Requires Node 22.17 or later, where `fs.glob` is stable. It replaces `tinyglobby`.
- **Breaking, for code that imports the package:** the library API is now Effect-native.
  `RepoManager`, `createDefaultDeps` and the `*Port` interfaces are gone. The phases
  (`loadConfig`, `discoverWorkspace`, `analyzeSources`, `resolveGraph`, `emitChanges`, and
  `analyzeWorkspace` / `syncFiles` to run them in order) are Effects that need the
  `FileSystem`, `Logger` and `PackageJsonFinder` services; `nodeLayer()` provides them on
  Node. `ConfigurationError` and the new `FileError` are tagged errors in the error
  channel instead of thrown exceptions.
- serenity-now runs on [Effect](https://effect.website) 4.1.6. The CLI's commands,
  options, output and exit codes are unchanged.
- The repo moves to the Billie Co-op open-source stack: mise, Bun, Vite+ and `tsc -b`.
- The published package is bundled with tsdown (`vp pack`) instead of compiled file by file
  with `tsc`. The exports, types and `serenity-now` command are unchanged; `dist/` no
  longer has one file per source file, or source maps.

## 0.4.0 (2026-11-04)

- Published as `@billie-coop/serenity-now`. The unscoped `serenity-now` is deprecated.

## 0.3.1 (2026-10-14)

- See the [v0.3.1 release](https://github.com/billie-coop/serenity-now/releases/tag/v0.3.1).

## 0.3.0 (2026-10-06)

- Rewritten on the TypeScript 7 native compiler API, with safe sync and unused-exports
  detection. Requires TypeScript 7 tsconfigs and Node 22.12 or later
  ([#2](https://github.com/billie-coop/serenity-now/pull/2)).

## Earlier

- [GitHub releases](https://github.com/billie-coop/serenity-now/releases) from 0.1.1 to 0.2.1.
