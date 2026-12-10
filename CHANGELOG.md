# Changelog

## 0.5.0 (unreleased)

- serenity-now runs on [Effect](https://effect.website) 4.1.6. The CLI's commands,
  options, output and exit codes are unchanged.
- **Breaking, for code that imports the package:** the library API is now Effect-native.
  `RepoManager`, `createDefaultDeps` and the `*Port` interfaces are gone. The phases
  (`loadConfig`, `discoverWorkspace`, `analyzeSources`, `resolveGraph`, `emitChanges`, and
  `analyzeWorkspace` / `syncFiles` to run them in order) are Effects that need the
  `FileSystem`, `Logger` and `PackageJsonFinder` services; `nodeLayer()` provides them on
  Node. `ConfigurationError` and the new `FileError` are tagged errors in the error
  channel instead of thrown exceptions.
- Requires Node 22.17 or later, where `fs.glob` is stable. It replaces `tinyglobby`.
- The published package is bundled with tsdown (`vp pack`) instead of compiled file by file
  with `tsc`. The exports, types and `serenity-now` command are unchanged; `dist/` no
  longer has one file per source file, or source maps.
- The repo moves to the Billie Co-op open-source stack: mise, Bun, Vite+ and `tsc -b`.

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
