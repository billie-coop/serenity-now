# Serenity Now

## Commands

mise pins Node and Bun (`mise.toml`); Bun installs. CI runs `bun run verify`
on Node 22 and 24.
Run Bun through mise (mise activated, or `mise x -- bun …`): a global Bun can be
the wrong version.

```bash
bun install
bun run verify      # check, sync:check, typecheck, test, build: run before a PR
bun run check       # vp check: Oxlint and Oxfmt (check:fix to fix)
bun run sync        # serenity-now from source, on this repo (sync:check in verify)
bun run typecheck   # tsc -b
bun run test        # vp test (Vitest, on Node)
bun run build       # vp pack (tsdown) to packages/serenity-now/dist, then the docs site
bun run cli --help  # the CLI from source, on Node through tsx
```

The CLI and tests run on Node, not Bun: the TypeScript 7 API fails under Bun.

## Layout

A private root holds the workspaces, like the co-op's other repos (charlotte,
space-elevator). Run the commands above from the root.

- `packages/serenity-now`: the published `@billie-coop/serenity-now` package,
  a command-line tool with no JavaScript API (its `./README.md` and `./docs`
  exports are for the website). Its `package.json` carries only the package's
  own fields; repo scripts and tooling live in the root `package.json`. Paths below (`src/`, `docs/`) are
  relative to it. `example/` is a demo monorepo to run the built CLI on.
- `apps/website`: the docs site, which renders the package's README.
- Root: `vite.config.ts` (lint, format, the test project list), the solution
  `tsconfig.json`, `.charlotte/`, `CHANGELOG.md` and `notes/`.

## Project Philosophy

**Keep it simple. Don't be clever. Be strict but reasonable.**

This is a monorepo tool focused on:

- Ensuring incremental TypeScript compilation works correctly
- Keeping internal workspace dependencies in sync
- Enforcing reasonable, explicit standards

## Design Principles

### 1. No Guessing

- Don't infer or guess configuration
- Don't have fallback logic that tries to be "smart"
- If something is wrong, warn or error - don't silently adapt

### 2. Explicit Configuration

- Users should explicitly configure workspace types
- No "clever" pattern matching or inference
- Configuration should be clear and predictable

### 3. Strict but Reasonable Rules

- **Reasonable:** Every project must have `tsconfig.json` (required for
  incremental compilation)
- **Reasonable:** Package names should follow configured patterns
- **Not reasonable:** Guessing workspace types based on directory names
- **Not reasonable:** Falling back to alternative config file names

### 4. Fail Fast

- If a project is misconfigured, report it
- Don't try to work around missing configuration
- Clear errors are better than silent workarounds

## Specific Decisions

### TypeScript Configuration

- Only look for `tsconfig.json` (not `tsconfig.build.json` or other variants)
  as a project's config (the one sync writes). Also scanned, read-only: any
  `tsconfig.json` in a subdirectory (e.g. standalone `convex/tsconfig.json`),
  tsconfig files the root tsconfig references inside the project (e.g. a
  sibling `tsconfig.e2e.json`), and tsconfig files referenced inside the
  project (e.g. Vite's `tsconfig.app.json`). A `tsconfig.*.json` none of
  them reach is a warning. Nested configs are never written, so they don't need
  `composite`.
- Require it to exist for every workspace project unless the workspace type
  sets `requiresTsconfig: false`
- tsconfig errors (including options TypeScript 7 removed) stop the run

### TypeScript 7

- serenity-now targets TypeScript 7 only (the native compiler), both for its
  own build (`tsc`) and for analyzing user code (`typescript/unstable/sync`)
- `typescript` is pinned to an exact version because the API is unstable
- See `docs/architecture.md` for API gotchas

### Workspace Types

- Require explicit configuration in `workspaceTypes`
- Every project must match a pattern; matching none is an error. The first
  match in config order wins (explicit ordering, not inference), so specific
  keys go before catch-alls

### Entry Points

- A package's entry point is what package.json declares (`exports` ".",
  then `types`, then `main`/`module`). No `src/index.ts` convention fallback.
- Build output inside a tsconfig `outDir` maps back to `rootDir`; that's
  explicit config, not a guess. A bundler's output isn't mapped (entries get
  renamed): a published package names each export's source with the source
  condition (`@billie-coop/source` by default) as its first condition, and
  importers get it in tsconfig `customConditions` instead of `paths`. An
  export of a non-code file (README, JSON) needs no condition.
- Projects import each other by name: a relative import into another
  workspace project stops the run

### Safety

- Never modify a project whose sources weren't scanned
- Sync only removes workspace packages from `dependencies` (never
  `devDependencies`/`peerDependencies`), and only workspace `paths`/`references`
- Edit JSON with `jsonc-parser` so comments and formatting survive

### Effect

- Effect 4, pinned exactly (`effect` 4.1.6), like `typescript`. See the Effect section
  of `docs/architecture.md` for services, errors and where effects run
- Expected failures are tagged errors in the error channel, never thrown; tests swap
  layers instead of mocking modules
- Effects run only in `src/cli.ts` (and tests)

### Code Organization

- No duplicate implementations: one glob matcher (`infra/glob`), one JSONC
  parser (`infra/json`), one entry point resolver, one TypeScript session
- Keep files small and focused; pure logic lives in `src/core/`

## Testing Philosophy

- Tests should cover the explicit, configured behavior
- Don't test guessing/inference logic (because we shouldn't have it)
- Test error cases - missing configs should fail appropriately
- Anything touching the TypeScript API uses real temp repos
  (`src/test_support/temp_repo.ts`); pure logic uses in-memory data

## Releasing

Releases go through [charlotte](https://github.com/billie-coop/charlotte)
(`@billie-coop/charlotte`, a devDependency pinned exactly), set up the way
charlotte releases itself. The config, change files and deploy records live in
`.charlotte/`.

- A pull request that changes the package (the `paths` in
  `.charlotte/config.json`) adds a change file:
  `bun run charlotte add serenity-now:patch --note "…"` (`minor`, `major`, or
  `none` for a change users won't notice). The note is what users read in
  `CHANGELOG.md` and the GitHub release. CI's Change files check fails without
  one. Don't edit the version or write changelog sections by hand.
- No version-bump pull request: run the Release workflow (`release.yml`) by
  hand from `main`, once as a dry run (the default), then with dry run
  unticked. It goes through charlotte's release action (pinned to charlotte's
  tag), which runs `verify`, then `charlotte version` (package version,
  `CHANGELOG.md`, change files used up), `charlotte commit` and
  `charlotte push` (the release commit and its `v<version>` tag on main),
  `charlotte release` (the GitHub release, through `charlotte-github release`),
  and deploys the release to its two targets.
- Targets, both charlotte's building blocks: `npm` (`charlotte-npm publish`:
  builds, packs with Bun, tries the tarball with an ESM import and
  `serenity-now --help`, publishes with trusted publishing and provenance;
  pre-releases to `next`) and `docs` (`charlotte-github run-workflow`: runs
  `docs.yml` at the tag and waits). charlotte records each deploy in
  `.charlotte/deploys/serenity-now.json` on main; deploy only through
  `charlotte deploy`, or the record goes stale. vp check skips that folder
  (the root `vite.config.ts`), since charlotte writes it.
- `bun run charlotte status` shows the version, the next release and the
  pending change files.
