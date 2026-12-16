# Architecture

A short map of the code for contributors.

## Flow

`serenity-now` runs the same phases for every command (`analyzeWorkspace` and `syncFiles` in `src/workflow.ts`):

1. **Load config** (`infra/phases/config_loader.ts`): parse and validate `serenity-now.config.jsonc`, collecting every problem.
2. **Discover workspace** (`infra/phases/workspace_discovery.ts`): find workspace `package.json` files from the root `workspaces` globs, match each project to the first `workspaceTypes` pattern it fits, and check names, tsconfig files and that no published package is private.
3. **Analyze sources** (`infra/phases/source_analyzer.ts`): one TypeScript 7 session loads every project's tsconfig files (its `tsconfig.json`, nested `tsconfig.json` files, the solution tsconfig's references inside it, and local references; all but the first are read-only), warns about a `tsconfig.*.json` none of them reach, and reads imports (marking those in test files, recording packages imported only through ignored specifiers, and stopping on relative imports into another project), entry points, subpath exports and (when needed) exports.
4. **Resolve graph** (`core/graph.ts`): turn imports into workspace dependencies, stop on any that can't be referenced (no entry point, not `composite`), a published package's private runtime dependencies and nested tsconfig files missing the source condition, then detect cycles and diamonds.
5. Then, depending on the command:
   - **sync**: `core/sync_plan.ts` plans the edits for each file (each project's `package.json` and `tsconfig.json`, then the root solution tsconfig's references) and `infra/phases/change_emitter.ts` applies them with `jsonc-parser`, keeping comments, then runs the configured `formatCommand` on the changed files.
   - **health**, **detect-unused-exports**, **generate-report**: format the graph and `core/unused_exports.ts` results (`interface/cli/output/`).

## Layout

- `src/core/`: domain types, services (`services.ts`), tagged errors (`errors.ts`) and pure logic (graph, sync plan, unused exports). No IO.
- `src/infra/`: layers for the services (`fs/`, `logger/`, and `layer.ts`, which puts the Node ones together) and the phases.
  - `typescript/`: the TS 7 API (`typescript/unstable/sync`).
    - `session.ts` loads configs and decides which files each project owns.
    - `imports.ts` and `exports.ts` read the AST and checker.
    - `entry_point.ts` finds a package's sources: from the source condition beside each export (published packages, and any that use it), otherwise its declared entry point and subpath exports, with build output in a tsconfig's `outDir` mapped back to its `rootDir`.
  - `json/`: JSONC parsing and comment-preserving edits.
  - `glob/`: the single glob matcher (picomatch) every pattern option uses.
  - `process/`: the Node `CommandRunner`, which runs `formatCommand` through the shell.
- `src/interface/cli/`: argument parsing (`node:util` `parseArgs`, built from `src/docs/content.ts`), help, the command runner and output formatters.
- `src/test_support/`: shared test helpers (in-memory filesystem and capturing logger layers, `runWith`, temp repos). Excluded from the build.
- `apps/website/` (at the repo root): the docs site (Vite + React), a Bun workspace so its dependencies never ship with serenity-now. The Docs view renders this package's `README.md`, and the command cards come from `src/docs/content.ts`, so both stay in step with the CLI. It imports them by name, through the package's only exports, `./README.md` and `./docs` (serenity-now has no JavaScript API), and serenity-now keeps the repo itself in sync (`bun run sync`). The terminal demos in `apps/website/src/demos.ts` are captured CLI output from `example/` and need updating when output formats change. `bun run dev` at the root runs it with hot reload, including edits to the README and `content.ts`; `.github/workflows/docs.yml` deploys it to GitHub Pages at each release, through charlotte, so the site matches what's on npm.

## Effect

serenity-now is written with [Effect](https://effect.website) 4, pinned to an exact version like `typescript`.

- **Services:** `FileSystem`, `Logger`, `PackageJsonFinder` and `CommandRunner` (`core/services.ts`) are `Context.Service`s. The Node layers live in `infra/`; tests swap in the memory file system, capturing logger and recording command runner instead of mocking modules. The phases are plain functions (`Effect.fnUntraced`), not services.
- **Errors:** expected failures are `Schema.TaggedError`s in the error channel: `ConfigurationError` (a problem the user fixes, listing every problem found), `FileError` (a failed read or write) and `CommandError` (`formatCommand` failed). `ConfigCreated` isn't a failure: it stops the run after writing the starter config, and the CLI reports it as a success. `UsageError` is the CLI's. Anything else is a defect, reported as `serenity-now failed: …`.
- **Running:** `src/cli.ts` is the only place an effect is run. `runCli` reports every failure itself, so its effect never fails. Tests run effects with `Effect.runPromise` / `runSync`, which reject or throw with the tagged error itself, so `rejects.toThrow(...)` assertions work unchanged.
- **Config:** `serenity-now.config.jsonc` is decoded with Effect Schema (`errors: "all"`, `onExcessProperty: "error"`). `describeIssue` in `config_loader.ts` turns Schema's issues into the CLI's messages, guided by each schema's `expected` or `problem` annotation.
- **Not used, on purpose:** Effect's CLI module, which would change the help and error output and needs `@effect/platform-node`; `NodeRuntime`; and Effect's own logger, whose format isn't the CLI's. The glob matcher stays picomatch: `path.matchesGlob` has no `dot` option, so it would match different paths.

## TypeScript 7

TypeScript 7 is the native (Go) compiler. Its JavaScript API is `typescript/unstable/sync`, which talks to a `tsgo` process over a pipe. Two things to know:

- Each session spawns a process. `openTypeScriptSession` acquires it in a `Scope` and closes it when the scope ends (`analyzeSources` is `Effect.scoped`), on failure and interruption too. Programs and checkers are only usable inside that scope.
- `checker.getAliasedSymbol` crashes the server if called on a symbol that isn't an alias. Check `SymbolFlags.Alias` first.

The API is marked unstable, so `typescript` is pinned to an exact version.

## Safety rules

- A project whose sources weren't scanned (no tsconfig files, or none that include its own files) is never modified.
- tsconfig errors, config errors and workspace problems stop the run before anything is written.
- Sync only removes workspace packages from `dependencies`, and only removes `paths` and `references` that point at workspace packages.
