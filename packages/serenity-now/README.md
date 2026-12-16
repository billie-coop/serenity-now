# serenity-now

[![npm](https://img.shields.io/npm/v/@billie-coop/serenity-now?label=npm)](https://www.npmjs.com/package/@billie-coop/serenity-now)
[![CI](https://github.com/billie-coop/serenity-now/actions/workflows/ci.yml/badge.svg)](https://github.com/billie-coop/serenity-now/actions/workflows/ci.yml)

Keeps your TypeScript monorepo's workspace dependencies, tsconfig `paths` and project `references` in sync with the imports your code actually uses.

```bash
npx @billie-coop/serenity-now
```

<p align="center">
  <img src="https://raw.githubusercontent.com/billie-coop/serenity-now/main/serenity-now.gif" alt="Frank Costanza yelling &quot;Serenity now!&quot;" width="360">
</p>

Docs: [billie-coop.github.io/serenity-now](https://billie-coop.github.io/serenity-now/)

## Why

In a TypeScript monorepo, three things have to agree:

1. your imports, like `import { formatDate } from "@myorg/utils"`
2. the `package.json` dependency, `"@myorg/utils": "workspace:*"`
3. the `tsconfig.json` paths and references, like `{ "path": "../../packages/utils" }`

They drift apart every time someone adds, moves or deletes an import. When they do, `tsc --build` builds in the wrong order or not at all, incremental compilation quietly stops being incremental, and the dependency graph in your head stops matching the one on disk.

serenity-now reads your imports with the TypeScript compiler and rewrites the other two to match. Run it after changing imports (a `sync` script or a pre-commit hook both work), commit the `package.json` and `tsconfig.json` changes it makes, and run `--check` in CI so drift never lands.

It isn't a build tool (use Nx, Turborepo or Moon for task running and caching), a package manager, or a version aligner for third-party dependencies (that's [Syncpack](https://github.com/JamieMason/syncpack)'s job; the two work well together).

## Quick start

1. **Generate a config.** From the monorepo root:

   ```bash
   npx @billie-coop/serenity-now
   ```

   With no config yet, this writes a commented `serenity-now.config.jsonc` template and stops there. (`--dry-run` and `--check` write nothing, so without a config they fail instead.)

2. **Describe your workspace.** Every workspace project must match a pattern, and the first match wins:

   ```jsonc
   {
     "workspaceTypes": {
       "apps/*": { "type": "app" },
       "packages/*": { "type": "shared-package" },
     },
   }
   ```

   Using npm workspaces? Also set `"workspaceDependencyVersion": "*"`, because npm doesn't support the `workspace:` protocol.

3. **Preview, then sync:**

   ```bash
   npx @billie-coop/serenity-now --dry-run   # show what would change
   npx @billie-coop/serenity-now             # write it
   ```

4. **Pin it** so your team and CI run the same version:

   ```bash
   npm install --save-dev @billie-coop/serenity-now
   ```

   It installs the `serenity-now` command. The unscoped `serenity-now` package on npm is deprecated.

   ```json
   {
     "scripts": {
       "sync": "serenity-now",
       "sync:check": "serenity-now --check"
     }
   }
   ```

## What sync changes

Add an import of `@example/utils` to the mobile app, and serenity-now adds the dependency, the `paths` entries and the project reference:

```text
$ npx @billie-coop/serenity-now --dry-run
→ 5 projects, 5 files, 8 workspace dependencies
@example/mobile: apps/mobile/package.json
  + dependencies["@example/utils"] = "workspace:*"
@example/mobile: apps/mobile/tsconfig.json
  + paths["@example/utils"] = ["../../packages/utils/src/index.ts"]
  + paths["@example/utils/*"] = ["../../packages/utils/src/*"]
  + reference "../../packages/utils"

═══ Summary ═══
  Projects scanned: 5
  Files to modify: 2

✨ Dry run complete (no files modified).
```

Delete the last import of a package and they're removed again:

```text
@example/web: apps/web/package.json
  - dependencies["@example/api-client"] (not imported)
@example/web: apps/web/tsconfig.json
  - paths["@example/api-client"] (not imported)
  - paths["@example/api-client/*"] (not imported)
  - reference "../../packages/api-client" (not imported)
```

For every project whose sources it could scan, sync:

- adds each imported workspace package to `dependencies`, unless it's already in `devDependencies` or `peerDependencies`. In a [published](#published-libraries) package, a workspace package only its test files import goes in `devDependencies` instead (and moves there from `dependencies`).
- removes workspace packages from `dependencies` that nothing imports
- sets `compilerOptions.paths` for imported workspace packages to their source files (see [Entry points and subpaths](#entry-points-and-subpaths)). A [published](#published-libraries) package gets none: its `package.json` names its sources with the [source condition](#sourcecondition), and sync adds that condition to `compilerOptions.customConditions` instead.
- adds `references` to imported workspace packages and removes references to ones no longer imported
- applies the `packageJsonTemplate` and `tsconfigTemplate` of the project's workspace type

It also keeps the root `tsconfig.json`'s `references` listing every workspace project (see [`solutionTsconfig`](#solutiontsconfig)), and then runs your [`formatCommand`](#formatcommand), if you set one, on the files it changed.

Nothing is ever removed from `devDependencies` or `peerDependencies`. Third-party dependencies, your own `paths`, references to non-workspace tsconfig files and comments are left alone. A project whose sources couldn't be scanned is never modified, and neither are the entries of a package imported only through [`ignoreImports`](#ignoreimports).

## Commands

With the package installed, the command is `serenity-now`. Without installing, run `npx @billie-coop/serenity-now` instead. serenity-now is a command-line tool with no JavaScript API: the package's two exports, `./README.md` and `./docs`, are there for its docs site.

```bash
serenity-now                         # sync package.json and tsconfig.json files
serenity-now --dry-run               # preview changes without writing anything
serenity-now --check                 # print only what's out of sync; exit 1 if anything is (CI)
serenity-now health                  # circular dependencies, diamonds, unused packages
serenity-now detect-unused-exports   # exports of shared packages that nothing imports
serenity-now generate-report         # write serenity-now-summary.md
serenity-now --help                  # show all commands and options
```

| Option                  | Description                                                          |
| ----------------------- | -------------------------------------------------------------------- |
| `-d`, `--dry-run`       | Show what sync would change without writing files                    |
| `--check`               | Like `--dry-run`, but exit with code 1 if any file is out of sync    |
| `-f`, `--force`         | Sync even if there are circular dependencies                         |
| `-c`, `--config <path>` | Path to the configuration file (default `serenity-now.config.jsonc`) |
| `-v`, `--verbose`       | Show detailed output                                                 |
| `-h`, `--help`          | Show help                                                            |

Exit codes: `0` on success (including writing the starter config), `1` for errors (an unknown command or option, config, tsconfig or workspace problems, a failed `formatCommand`, or `--check` finding drift), `2` when sync stops because of circular dependencies.

Output is colored only in a terminal, and never when the `NO_COLOR` environment variable is set to a non-empty value.

### In CI

```yaml
- name: Check workspace dependencies are in sync
  run: npx @billie-coop/serenity-now --check
```

`--check` fails when any `package.json` or `tsconfig.json` would change, whether a dependency is missing or stale, or the root `tsconfig.json` is missing a project. It prints only the files that are out of sync and a one-line result:

```text
$ npx @billie-coop/serenity-now --check
@example/mobile: apps/mobile/package.json
  + dependencies["@example/utils"] = "workspace:*"
@example/mobile: apps/mobile/tsconfig.json
  + paths["@example/utils"] = ["../../packages/utils/src/index.ts"]
  + paths["@example/utils/*"] = ["../../packages/utils/src/*"]
  + reference "../../packages/utils"
✗ 2 file(s) out of sync. Run serenity-now to fix them.
```

Set [`syncCommand`](#synccommand) to have the hint name your repo's own script.

## Configuration

serenity-now reads `serenity-now.config.jsonc` from the monorepo root (JSON with comments and trailing commas). `--config <path>` loads a different file, and a missing `--config` file is an error.

Every option is validated. Unknown options, wrong types and invalid values are reported together, so a typo like `"workspaceType"` fails loudly instead of being ignored.

```jsonc
{
  // REQUIRED: how your workspace is organized
  "workspaceTypes": {
    "apps/*": {
      "type": "app",
      "subType": "website",
      "packageJsonTemplate": { "private": true },
      "tsconfigTemplate": {
        "extends": "../../tsconfig.options.json",
        "compilerOptions": { "outDir": "../../dist/{{projectDir}}" },
      },
    },
    // Exact keys first: this one package is built by vp pack and published
    "packages/core": {
      "type": "shared-package",
      "published": true,
    },
    "packages/*": {
      "type": "shared-package",
      "enforceNamePrefix": "@myorg/",
    },
  },

  // Version written for workspace dependencies (default "workspace:*")
  "workspaceDependencyVersion": "workspace:*",

  // Added to every project's dependencies
  "defaultDependencies": ["@myorg/common-types"],

  // Imported everywhere on purpose; not reported as diamonds
  "universalUtilities": ["@myorg/logger"],

  // Package names to leave out of the workspace entirely
  "ignoreProjects": ["legacy-app"],

  // Import specifiers to ignore (glob patterns)
  "ignoreImports": ["@myorg/generated-*"],

  // Source files to skip, relative to each project root (glob patterns)
  "excludePatterns": ["**/*.stories.tsx"],

  // Test files, whose imports are dev-only in published packages (glob patterns)
  "testPatterns": ["**/*.test.*", "test/**"],

  // The root tsconfig whose references list every project (default "tsconfig.json"; false to turn off)
  "solutionTsconfig": "tsconfig.json",

  // Run on the files sync changed, with their paths appended
  "formatCommand": "vp fmt",

  // Named in --check's hint (default "serenity-now")
  "syncCommand": "bun run sync",

  // The export condition naming a published package's sources (default "@billie-coop/source")
  "sourceCondition": "@billie-coop/source",
}
```

### `workspaceTypes` (required)

Keys are glob patterns matched against each workspace project's directory, relative to the repo root (e.g. `apps/web`). **Patterns are checked in the order they appear and the first match wins**, so put exact keys and specific globs (`apps/tracker-mobile`, `apps/*-mobile`) before catch-alls (`apps/*`). A project that matches no pattern is an error; list it in `ignoreProjects` to leave it out.

Each entry has:

- `type` (required): `"app"` or `"shared-package"`. Only shared packages are analyzed by `detect-unused-exports`.
- `subType`: one of `mobile`, `db`, `marketing`, `plugin`, `ui`, `website`, `library`, `other`. It's a label for your own reference and changes nothing serenity-now does.
- `enforceNamePrefix`: package names must start with this string, or it's an error. `false` enforces no prefix.
- `requiresTsconfig` (default `true`): whether the project must have a root `tsconfig.json`. Without one, the project is still scanned through any nested `tsconfig.json` files (e.g. `convex/tsconfig.json`) and its `package.json` is synced. With no tsconfig files at all it can't be scanned, so sync never modifies it.
- `packageJsonTemplate`: fields merged into the project's `package.json` on every sync.
- `tsconfigTemplate`: fields merged into the project's `tsconfig.json` on every sync.
- `published` (default `false`): the package is published to npm, so its `exports` are its public API. Each export must name its source with the [source condition](#sourcecondition); projects that import it get `customConditions` rather than `paths`. Its test-only imports go in `devDependencies`, it can't depend on a private workspace package, and `detect-unused-exports` and `health` don't report its exports or the package as unused. See [Published libraries](#published-libraries).

Set `published` for a single package with an exact key, like `"packages/core"`, before the catch-all.

Templates merge objects recursively and replace any other value, including arrays. `{{projectDir}}` in a string becomes the project's directory name.

### `workspaceDependencyVersion`

The version sync writes for workspace dependencies. The default `"workspace:*"` works with yarn and bun. npm workspaces don't support the `workspace:` protocol, so use `"*"` there. Existing workspace dependencies with a different version are updated to match.

### `defaultDependencies`

Workspace packages added to every project's dependencies (except their own), whether or not they're imported. Each must be a workspace package. Diamonds through these packages are expected and not reported.

### `universalUtilities`

Workspace packages meant to be imported everywhere, like a logger or shared types. Diamonds through these packages are reported as expected rather than as a sign of an incomplete abstraction. See [Health checks](#health-checks).

### `ignoreProjects`

Package names to leave out of the workspace: they aren't scanned, synced or required to match a workspace type.

### `ignoreImports`

Glob patterns of import specifiers to ignore, e.g. `"@myorg/generated-*"`. Imports of non-workspace packages are always ignored, so you don't need to list npm packages.

An ignored import is never added anywhere, but it still counts as a use: if a project imports a workspace package only through ignored specifiers, sync leaves that package's dependency, `paths` and reference in the project exactly as they are. To take a package out of sync entirely, use `ignoreProjects`.

### `excludePatterns`

Glob patterns of source files and tsconfig files to skip, relative to each project's root (e.g. `"**/*.stories.tsx"`, `"fixtures/**"`, `"tsconfig.build.json"`). Without this option, serenity-now scans exactly the files each project's tsconfig includes. There are no hidden default exclusions; `node_modules` is the only thing always skipped.

Excluding files can make sync remove dependencies that only those files import.

### `testPatterns`

Glob patterns of test files, relative to each project's root. In a `published` package, a workspace package imported only from these files is a dev dependency: sync puts it in `devDependencies` (moving it out of `dependencies`), so npm users don't install it. In any package, it doesn't count toward diamonds, since a package's tests don't reach the projects that use it. The default:

```jsonc
["**/*.test.*", "**/*.spec.*", "**/*.bench.*", "**/__tests__/**", "test/**", "tests/**"]
```

Setting it replaces the default.

### `solutionTsconfig`

The root tsconfig whose `references` list every workspace project, so `tsc --build` at the root checks them all (see [Recommended tsconfig setup](#recommended-tsconfig-setup)). The default is `"tsconfig.json"`, synced if it exists. Sync adds every workspace project with a `tsconfig.json` that's missing, at the end of the list, and removes references to workspace projects without one; references to anything else (say, `tools/scripts`) stay, in their order. A project missing from the list fails `--check`.

Its changes are listed under `solution`:

```text
solution: tsconfig.json
  + reference "packages/core"
```

Set another path (relative to the root) to sync that file instead, which must then exist, or `false` to leave the root tsconfig alone.

### `formatCommand`

A command to run on the files sync changed, from the repo root, with their paths appended as arguments, e.g. `"vp fmt"`, `"prettier --write"` or `"biome format --write"`. Sync edits JSON in place, but writes new entries in its own style; this puts the files back in yours. Sync prints a line saying it ran it and on how many files. It doesn't run for `--dry-run` or `--check`, or when nothing changed. If it fails, so does sync, with its output; the files sync wrote stay written.

Sync writes a reference as `{ "path": "../lib" }` on one line, the way formatters keep it.

### `syncCommand`

The command `--check`'s hint tells people to run, e.g. `"bun run sync"`. The default is `"serenity-now"`.

### `sourceCondition`

The [export condition](https://nodejs.org/api/packages.html#conditional-exports) that names a package's source file beside each of its exports, `"@billie-coop/source"` by default. Every export of a [published](#published-libraries) package must have it. Any other package can use it too, and then the same rules apply to all its exports. It's namespaced so tools that give a plain `source` condition a meaning of their own leave it alone. See [Published libraries](#published-libraries).

### Removed options

These options are rejected, with what to do instead:

- `tsconfig`: delete it; its options have no effect.
- Top-level `enforceNamePrefix`: set it per entry in `workspaceTypes`.
- `build` in a workspace type: name each export's source with the [source condition](#sourcecondition).

## How it works

Every command runs the same steps: load and validate the config, find workspace projects from the root `package.json` `workspaces` globs, scan their sources, and build the dependency graph. Config errors, tsconfig errors and workspace problems all stop the run before anything is written.

### Finding imports

serenity-now loads each project's tsconfig files with the TypeScript 7 compiler:

- the project's `tsconfig.json`
- any `tsconfig.json` in a subdirectory, like a standalone `convex/tsconfig.json`
- tsconfig files the root tsconfig ([`solutionTsconfig`](#solutiontsconfig)) references inside the project, like a sibling `tsconfig.e2e.json`
- tsconfig files those reference inside the project, like Vite's `tsconfig.app.json`

These other tsconfig files only add sources to scan. serenity-now never writes to them, so they don't need `composite`. A `tsconfig.*.json` in the project that none of them reach, by reference or `extends`, is a warning, since its files go unscanned: reference it, or list it in [`excludePatterns`](#excludepatterns) (say, a `tsconfig.build.json` only your build script uses).

It then reads every file those configs include, wherever it lives (`src/`, `app/`, `pages/`), and records imports of other workspace packages. All of these count:

```typescript
import { helper } from "@myorg/utils";
import type { User } from "@myorg/types";
export { Button } from "@myorg/ui";
import legacy = require("@myorg/legacy");
const charts = await import("@myorg/charts");
type Api = typeof import("@myorg/api");
```

`require()` calls count too.

### Relative imports into another project

An import by relative path that lands in another workspace project stops the run (sync, `--check` and every other command):

```text
✗ These imports reach into another workspace project by relative path. Import the package by name instead, and export the file from its package.json if it isn't exported yet
  - apps/website/src/docs.tsx imports "../../../packages/core/README.md?raw", a file of @myorg/core
```

serenity-now can't sync a dependency it doesn't see by name, and the import skips the package's `exports`. Import it by name instead (`@myorg/core/README.md?raw`), adding an export for the file if there isn't one: a README, JSON or other non-code file needs no [source condition](#sourcecondition). Relative imports of files outside any workspace project, like a root `docs/` folder, are fine, and so are file reads (`readFile`, `new URL(…, import.meta.url)`), which aren't imports.

### Entry points and subpaths

`paths` point at the imported package's **source** entry point, so editors and `tsc` resolve workspace packages without building them first. The entry point is whatever the package's `package.json` declares: `exports["."]`, then `types` (or `typings`), then `module`, then `main`. There's no `src/index.ts` fallback, so a package that other projects import must declare one.

If the entry point is build output inside the package's tsconfig `outDir`, it's mapped back to the matching file under the tsconfig's `rootDir`: `dist/index.d.ts` to `src/index.ts`, `dist/view.js` to `src/view.tsx`, and so on. A bundler's output isn't mapped, because a bundler can rename entries; a bundled package names its sources with the [source condition](#sourcecondition) instead (see [Published libraries](#published-libraries)).

The package also gets `"@myorg/utils/*"` for its entry point's directory, as monorepo bundlers like Metro and Next resolve deep imports through tsconfig `paths`, and a path for each exact subpath export that wildcard wouldn't find, like `"./books.json": "./data/books.json"`. A subpath whose file can't be found gets no path, with a warning.

A package whose exports name their sources with the source condition (every published package does) gets no `paths` at all: TypeScript follows its `exports` itself.

### Health checks

`serenity-now health` reports:

- Circular dependencies. These break project references and incremental compilation, so sync refuses to run while there are any. `--force` overrides that, but the fix is to break the cycle.
- Diamond dependencies, where a project imports a package directly and also through another dependency:

  ```text
          app-web
         /       \
        v         v
    ui-kit ---> shared-utils   <- app-web reaches shared-utils twice
  ```

  Diamonds are fine for genuinely shared things like logging, config or common types; list those in `universalUtilities`. Otherwise they can point at a missing abstraction, like `app-web` going around `data-access` to reach `database-utils` directly. If `universalUtilities` keeps growing, it's worth a look at the architecture.

- Shared packages that no project imports (except `published` ones, which are used outside the repo, and ones with a `bin`, which are used by running them).

A dependency only a project's test files import (see [`testPatterns`](#testpatterns)) doesn't count toward a diamond.

`detect-unused-exports` goes a level deeper and lists the exports of each shared package that nothing imports. A `published` package's exports are its public API, so they're never listed. `generate-report` writes all of it to `serenity-now-summary.md`.

## Recommended tsconfig setup

Project references work best with the compiler options in one shared file and a solution-style root `tsconfig.json` that only lists projects.

Root `tsconfig.json`, which lists every project. serenity-now keeps this list in sync (see [`solutionTsconfig`](#solutiontsconfig)), alongside the references _between_ projects:

```jsonc
{
  "files": [],
  "references": [{ "path": "apps/web" }, { "path": "packages/utils" }],
}
```

Root `tsconfig.options.json`, your compiler settings:

```jsonc
{
  "compilerOptions": {
    "target": "es2023",
    "module": "nodenext",
    "strict": true,
    "composite": true,
    "declaration": true,
    "declarationMap": true,
  },
}
```

Each project's `tsconfig.json`:

```jsonc
{
  "extends": "../../tsconfig.options.json",
  "compilerOptions": { "outDir": "./dist" },
  "include": ["src/**/*"],
  // paths and references are managed by serenity-now
}
```

Then `tsc --build` at the root type-checks the whole monorepo in dependency order and only rebuilds what changed. To keep the per-project boilerplate consistent, put it in `tsconfigTemplate`.

## Published libraries

A library published to npm points its `exports` at build output, which a fresh checkout doesn't have. So each export also names its source, with an [export condition](https://nodejs.org/api/packages.html#conditional-exports) of its own, `@billie-coop/source`, first:

```jsonc
// packages/core/package.json
{
  "name": "@myorg/core",
  "exports": {
    ".": {
      "@billie-coop/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js",
    },
    "./github": {
      "@billie-coop/source": "./src/github/index.ts",
      "types": "./dist/github.d.ts",
      "default": "./dist/github.js",
    },
  },
}
```

npm users' tools don't know the condition, so they get `dist/`. Tools in the repo that do resolve straight to source, before anything is built. Then mark the package as published:

```jsonc
{
  "workspaceTypes": {
    "packages/core": { "type": "shared-package", "published": true },
    "packages/*": { "type": "shared-package" },
    "apps/*": { "type": "app" },
  },
  "formatCommand": "vp fmt",
  "syncCommand": "bun run sync",
}
```

A project that imports it gets the dependency, the condition and a reference, and no `paths`:

```text
@myorg/web: apps/web/package.json
  + dependencies["@myorg/core"] = "workspace:*"
@myorg/web: apps/web/tsconfig.json
  + compilerOptions.customConditions = ["@billie-coop/source"]
  + reference "../../packages/core"
```

What `published` does:

- **Every code export must name its source.** The condition comes first, since TypeScript and bundlers take the first condition they know. Its value is a path or an object of conditions, like `{ "types": "./data/data.d.ts", "default": "./data/*.js" }`. A TypeScript source it names must exist (for a `*` pattern, match at least one file); a declaration, JavaScript or data file may be built, so needn't exist yet. An export of a non-code file, like `"./README.md": "./README.md"` or `"./locale/*": "./locale/*"`, needs no condition, and a package can export only subpaths, with no `"."`. A published package without `exports`, or a code export without the condition, stops the run (sync, `--check` and every other command) with a list of what to fix. The condition is [`sourceCondition`](#sourcecondition) if you'd rather use your own name.
- **`customConditions`, not `paths`.** A project that imports the package gets the condition in its tsconfig's `compilerOptions.customConditions` (unless it already has it, say through `extends`), and no `paths` for it; any it had are removed. TypeScript then follows the package's `exports` from `node_modules` to `src/`, so `tsc --build` works on a clean checkout, and a deep import npm users couldn't make doesn't type-check in the repo either. Run your package manager's install after a sync adds a dependency, so the package is linked into `node_modules`. serenity-now never writes nested tsconfig files (like Vite's `tsconfig.app.json`), so if one of them imports the package and doesn't have the condition, the run stops and names it; set `customConditions` there or in a file it extends.
- **Test-only imports go in `devDependencies`**, not `dependencies` (see [`testPatterns`](#testpatterns)).
- **No private dependencies.** A published package whose code imports a `"private": true` workspace package fails the run: installing it from npm would fail, since the private one isn't there. Bundle the private package into the published one and list it in `devDependencies` (sync leaves it there), or publish it.
- **Its exports are its public API**, so `detect-unused-exports` doesn't flag them.
- **It can't be private.** A `"private": true` package whose workspace type is published stops the run, since npm won't publish it. Give it a workspace type of its own, before the published one.

### Vite, vp and Vitest

Tell Vite the condition too, so dev servers, builds and tests in the repo load source: `resolve.conditions` for the browser, and `ssr.resolve.conditions` for server code and for Vitest tests that run in Node. Setting either replaces Vite's defaults, so keep them:

```typescript
// vite.config.ts
import {
  defaultClientConditions,
  defaultServerConditions,
  defineConfig,
} from "vite"; // or "vite-plus"

export default defineConfig({
  resolve: {
    conditions: ["@billie-coop/source", ...defaultClientConditions],
  },
  ssr: {
    resolve: {
      conditions: ["@billie-coop/source", ...defaultServerConditions],
    },
  },
});
```

Vite builds each file on its own, so the sources must compile that way: a type re-exported without `export type` fails the build with `MISSING_EXPORT` (see [Common issues](#common-issues)). Set `"isolatedModules": true` (or `verbatimModuleSyntax`) in the package's tsconfig to have TypeScript point those out.

To run a script against source with Node (22.18 or later strips types itself) or tsx, pass `--conditions=@billie-coop/source`.

Without the condition, these tools look for `dist/`; [Common issues](#common-issues) shows the errors they give.

## Common issues

The errors you'll see when something's off, and the fix for each. Most come from [published libraries](#published-libraries): their `exports` point at `dist/`, which a fresh checkout doesn't have, so every tool that resolves imports needs the [source condition](#sourcecondition). A stale `dist/` left over from a build can hide this locally, until CI or a fresh clone fails.

### Vite, Vitest or another bundler can't find a workspace package

```text
Error: Failed to resolve entry for package "@myorg/core". The package may have incorrect main/module/exports specified in its package.json.
```

```text
Error: [vite+]: Rolldown failed to resolve import "@myorg/core" from "apps/web/src/main.ts".
```

The first is Vitest, the second a Vite build (the wording varies with the Vite version). Bundlers resolve imports themselves and ignore tsconfig, so `customConditions` doesn't reach them: without the condition they follow `exports` to `dist/`. Add it to their resolve conditions: for Vite and Vitest, `resolve.conditions` and `ssr.resolve.conditions` (see [Vite, vp and Vitest](#vite-vp-and-vitest)); for esbuild, `conditions`; for webpack, `resolve.conditionNames`; for `bun build`, `--conditions`. Keep the tool's default conditions after it.

### Vite fails with `MISSING_EXPORT` after adding the condition

```text
[MISSING_EXPORT] "Options" is not exported by "packages/core/src/types.ts".
```

The package's sources re-export a type without `export type`, which a bundler compiling one file at a time can't tell from a value. Write `export type { Options }` (TypeScript reports each one with `"isolatedModules": true`), or leave the condition out of that tool's config so it keeps using `dist/`.

### A Node or tsx script can't find `dist/`

```text
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/repo/node_modules/@myorg/core/dist/index.js' imported from /repo/scripts/release.ts
```

Node follows `exports` to `dist/` too. Run it with `--conditions=@billie-coop/source` (Node, or tsx), or set `NODE_OPTIONS=--conditions=@billie-coop/source`.

### `tsc` can't find a workspace package

```text
src/index.ts(1,24): error TS2307: Cannot find module '@myorg/core' or its corresponding type declarations.
```

- Right after a sync added the dependency: run your package manager's install, so the package is linked into `node_modules`. TypeScript finds a published package through `node_modules`, not `paths`.
- Otherwise the tsconfig that `tsc` used doesn't have the condition in `compilerOptions.customConditions`. Sync sets it in each project's `tsconfig.json` and checks the other tsconfig files in the project, but not one a tool brings along from elsewhere.

### A nested tsconfig stops the run

```text
✗ These tsconfig files import packages that name their source with the "@billie-coop/source" condition, but their compilerOptions.customConditions doesn't include it. serenity-now only writes a project's tsconfig.json, so add it to them (or to a file they extend)
  - /repo/apps/website/tsconfig.app.json
```

A tsconfig serenity-now reads but never writes, like Vite's `tsconfig.app.json` or a standalone `convex/tsconfig.json`, imports a published package. Add `"customConditions": ["@billie-coop/source"]` to its `compilerOptions`, or to a file it `extends`.

### A tsconfig option TypeScript 7 removed

```text
✗ TypeScript configuration errors
  - /repo/apps/web/tsconfig.json: TS5102: Option 'baseUrl' has been removed. Please remove it from your configuration.
```

serenity-now reads tsconfig files with TypeScript 7, which removed `baseUrl`, `moduleResolution: "node"` (`node10`), `target: "es5"` and a few other options, and checks the whole `extends` chain, so an option in a shared base config counts too. Remove `baseUrl` (`paths` are relative to the tsconfig file without it), use `"moduleResolution": "bundler"` or `"nodenext"`, and a `target` of `es2015` or later.

If your build needs an option TypeScript 7 removed (an `es5` build with TypeScript 5, say), set it in a separate tsconfig only the build uses, like `tsconfig.build.json` extending `tsconfig.json`, and list it in [`excludePatterns`](#excludepatterns).

### An import reaches into another project

See [Relative imports into another project](#relative-imports-into-another-project).

### A workspace package can't be referenced

```text
✗ Cannot reference these workspace dependencies
  - @myorg/core: imported by @myorg/web, but its tsconfig.json doesn't set "composite": true (project references require it)
```

Set `"composite": true` in the package's tsconfig (or a file it extends). The same error names an imported package with no entry point (`exports`, `types` or `main`), or one whose entry point doesn't exist.

### A published package depends on a private one

```text
✗ Published packages can't depend on private workspace packages
  - @myorg/core depends on @myorg/test-data, which is private, so installing @myorg/core from npm will fail. Bundle @myorg/test-data into @myorg/core and move it to devDependencies, or publish it.
```

If only tests import it, they're probably not matched by [`testPatterns`](#testpatterns), whose imports go in `devDependencies` on their own.

## Requirements

- Node.js 22.17 or later.
- Workspaces declared in the root `package.json` (npm, yarn or bun). pnpm's `pnpm-workspace.yaml` isn't read.
- Every workspace project needs a `package.json` with a `name`, and a `tsconfig.json` unless its workspace type sets `"requiresTsconfig": false`.
- tsconfig files that TypeScript 7 accepts. serenity-now analyzes your code with TypeScript 7 (the native compiler), so options it removed, such as `baseUrl`, `moduleResolution: "node"` or `target: "es5"`, are reported as errors. Your own build can stay on whatever TypeScript version you like.
- Packages that other projects import must declare an entry point (`exports`, `types` or `main`), and their `tsconfig.json` must set `"composite": true`, which project references require. A published package must name its sources with the [source condition](#sourcecondition).
- Projects import each other by package name, never by relative path.

## Design philosophy

Keep it simple, don't be clever, be strict but reasonable.

serenity-now doesn't guess. Workspace types are configured, not inferred from directory names. Only `tsconfig.json` is a project's config, with no fallback to other file names, and entry points come from `package.json`, not convention. A misconfigured project is an error rather than something to quietly work around.

Edits are conservative: only workspace entries are ever removed, files are edited in place so comments and formatting survive, and a project whose sources weren't scanned is never touched.

## Why "serenity-now"?

Because keeping monorepo dependencies in sync by hand will have you yelling **"SERENITY NOW!"** at your monitor. This brings the serenity. Now.

_"These dependencies are real... and they're spectacular."_

## Contributing

serenity-now was extracted from the [billie-coop](https://github.com/billie-coop) production monorepo. Bug reports and feature requests are welcome in [issues](https://github.com/billie-coop/serenity-now/issues).

The repo uses [mise](https://mise.jdx.dev) to pin Node and Bun (`mise.toml`), and Bun to install. The package is in `packages/serenity-now` and the docs site in `apps/website`; run these from the repo root:

```bash
bun install
bun run verify         # everything CI runs: check, sync:check, typecheck, test, build
bun run check          # vp check: Oxlint and Oxfmt
bun run sync           # serenity-now from source, on this repo (sync:check to check)
bun run typecheck      # tsc -b
bun run test           # vitest, through vp test
bun run build          # bundle the CLI and docs export to packages/serenity-now/dist with vp pack, and build the docs site
bun run cli --help     # run the CLI from source
bun run dev            # run the docs site locally
```

A pull request that changes the package adds a change file in `.charlotte/changes`, which becomes its line in the changelog: `bun run charlotte add serenity-now:patch --note "…"` (`minor`, or `none` for a change users won't notice). Releases are cut from them by [charlotte](https://github.com/billie-coop/charlotte).

[`docs/architecture.md`](https://github.com/billie-coop/serenity-now/blob/main/packages/serenity-now/docs/architecture.md) maps the code. The docs site lives in [`apps/website/`](https://github.com/billie-coop/serenity-now/tree/main/apps/website) and renders this README, through the package's `./README.md` and `./docs` exports.

## License

MIT
