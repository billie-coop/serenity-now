---
serenity-now: minor
---

- A relative import that lands in another workspace project stops the run, with the fix: import the package by name, and export the file if it isn't exported yet.
- A tsconfig the root tsconfig references inside a project, like a sibling `tsconfig.e2e.json`, is scanned. A `tsconfig.*.json` nothing reaches is a warning; `excludePatterns` silences it.
- Exports: a non-code file (README, JSON) needs no source condition, the condition can be an object of conditions, built files it names needn't exist yet, and a package can export only subpaths.
- `health` and `detect-unused-exports` don't report a package with a `bin` as unused.
- serenity-now is command-line only, with no JavaScript API. The package's only exports, `./README.md` and `./docs`, are for its docs site.
