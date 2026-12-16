---
serenity-now: minor
---

Supports monorepos of libraries that are built and published to npm, not only private monorepos whose packages point at their source.

- `published: true` on a workspace type marks a package as published. Its test-only imports (`testPatterns`) go in `devDependencies`, other projects get tsconfig `paths` for exactly the subpaths its `exports` offer, and `detect-unused-exports` and `health` no longer report its public API as unused.
- `build: { outDir, rootDir }` on a workspace type maps a bundler's output (vp pack's `dist/`) back to source, for entry points and subpath exports.
- Exact subpath exports that `<name>/*` wouldn't find, like `./books.json` in `data/`, get their own `paths` entry.
- `ignoreImports` no longer removes the dependency, paths and reference of a package imported only through ignored specifiers; they're left alone.
- Sync keeps the root `tsconfig.json`'s `references` listing every workspace project, and `--check` fails when one is missing (`solutionTsconfig` changes the file, or `false` turns it off).
- `formatCommand` runs a formatter on the files sync changed. `syncCommand` names your script in `--check`'s hint.
- `--check` prints only what's out of sync and a one-line result. Output is colored only in a terminal, and `NO_COLOR` turns colors off. Writing the starter config is a success (exit 0), and `--dry-run` and `--check` no longer write it.
- **For code that imports the package:** `emitChanges` and `syncFiles` also need the new `CommandRunner` service, which `nodeLayer()` provides. `loadConfig` fails with `ConfigCreated` after writing the starter config, instead of a `ConfigurationError`. `consoleLoggerLayer` takes options (`{ verbose, quiet, colors }`) instead of a `verbose` boolean.
