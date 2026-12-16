import { Effect, Layer } from "effect";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { ConfigurationError } from "../../core/errors.js";
import type {
	ProjectScan,
	SourceAnalysis,
	SyncConfig,
	WorkspaceImport,
} from "../../core/types.js";
import { makeConfig } from "../../test_support/builders.js";
import {
	type CapturingLogger,
	createCapturingLogger,
} from "../../test_support/logger.js";
import {
	createTempRepo,
	monorepo,
	type RepoFiles,
	sharedPackage,
	type TempRepo,
} from "../../test_support/temp_repo.js";
import {
	nodeFileSystemLayer,
	nodePackageJsonFinderLayer,
} from "../fs/node_fs.js";
import { analyzeSources } from "./source_analyzer.js";
import { discoverWorkspace } from "./workspace_discovery.js";

/** Discovers the workspace on disk, then analyzes it. */
function discoverAndAnalyze(
	rootDir: string,
	config: SyncConfig,
	includeExports: boolean,
	logger: CapturingLogger,
): Promise<SourceAnalysis> {
	return Effect.runPromise(
		discoverWorkspace(config, { rootDir }).pipe(
			Effect.flatMap((inventory) =>
				analyzeSources(inventory, config, { includeExports }),
			),
			Effect.provide(
				Layer.mergeAll(
					nodeFileSystemLayer,
					nodePackageJsonFinderLayer,
					logger.layer,
				),
			),
		),
	);
}

const repos: TempRepo[] = [];
afterEach(() => {
	for (const repo of repos.splice(0)) repo.cleanup();
});

async function analyze(
	files: RepoFiles,
	options: {
		config?: Partial<SyncConfig>;
		includeExports?: boolean;
		logger?: CapturingLogger;
	} = {},
): Promise<SourceAnalysis> {
	const repo = createTempRepo(monorepo(files));
	repos.push(repo);
	const config = makeConfig(options.config);
	const logger = options.logger ?? createCapturingLogger();
	return discoverAndAnalyze(
		repo.root,
		config,
		options.includeExports ?? false,
		logger,
	);
}

function scanned(scan: ProjectScan | undefined) {
	if (scan?.status !== "scanned") {
		throw new Error(`expected a scanned project, got ${JSON.stringify(scan)}`);
	}
	return scan;
}

function importsOf(analysis: SourceAnalysis, id: string): WorkspaceImport[] {
	return scanned(analysis.projects[id]).imports;
}

const LIB = sharedPackage(
	"packages/lib",
	"@x/lib",
	"export const a = 1;\nexport type T = string;\nexport default 1;\n",
);

function app(source: string, file = "src/index.ts", extra: RepoFiles = {}) {
	return {
		"apps/web/package.json": { name: "web" },
		"apps/web/tsconfig.json": {
			compilerOptions: { allowJs: true, noEmit: true },
		},
		[`apps/web/${file}`]: source,
		...extra,
	};
}

describe("source analyzer: import forms", () => {
	test("records every import form with its bindings and type-only flag", async () => {
		const analysis = await analyze({
			...LIB,
			...app(
				[
					'import def, { a, b as c } from "@x/lib";',
					'import type { T } from "@x/lib";',
					'import { type T as U, type V } from "@x/lib";',
					'import * as ns from "@x/lib";',
					'import "@x/lib";',
					'export { a as reA } from "@x/lib";',
					'export * from "@x/lib";',
					'export type { T as ReT } from "@x/lib";',
					'import eq = require("@x/lib");',
					'export const lazy = () => import("@x/lib");',
					'type Q = typeof import("@x/lib").Foo.Bar;',
					"export type { Q, U, V };",
					"export { def, c, ns, eq };",
				].join("\n"),
			),
		});

		const summary = importsOf(analysis, "web").map((i) => [
			i.isTypeOnly,
			i.bindings,
		]);
		expect(summary).toEqual([
			[false, { kind: "named", names: ["default", "a", "b"] }],
			[true, { kind: "named", names: ["T"] }],
			[true, { kind: "named", names: ["T", "V"] }],
			[false, { kind: "namespace" }],
			[false, { kind: "side-effect" }],
			[false, { kind: "named", names: ["a"] }],
			[false, { kind: "namespace" }],
			[true, { kind: "named", names: ["T"] }],
			[false, { kind: "namespace" }],
			[false, { kind: "namespace" }],
			[true, { kind: "named", names: ["Foo"] }],
		]);
		for (const imp of importsOf(analysis, "web")) {
			expect(imp.dependencyId).toBe("@x/lib");
			expect(imp.sourceFile).toBe("src/index.ts");
		}
	});

	test("finds require() in JavaScript and TypeScript files", async () => {
		const analysis = await analyze({
			...LIB,
			...sharedPackage("packages/other", "@x/other", "export const o = 1;"),
			...app(
				'const lib = require("@x/lib");\nmodule.exports = lib;\n',
				"src/main.js",
				{
					"apps/web/src/index.cts":
						'const other = require("@x/other");\nexport = other;\n',
				},
			),
		});
		const imports = importsOf(analysis, "web");
		expect(
			imports
				.map((i) => [i.dependencyId, i.sourceFile, i.bindings.kind])
				.sort(),
		).toEqual([
			["@x/lib", "src/main.js", "namespace"],
			["@x/other", "src/index.cts", "namespace"],
		]);
	});

	test("deep imports map to the package; external and relative imports are dropped", async () => {
		const analysis = await analyze({
			...LIB,
			...app(
				'import { x } from "@x/lib/deep/path";\nimport React from "react";\nimport { y } from "./local";\nexport { x, React, y };\n',
				"src/index.ts",
				{ "apps/web/src/local.ts": "export const y = 1;" },
			),
		});
		expect(importsOf(analysis, "web")).toEqual([
			{
				dependencyId: "@x/lib",
				specifier: "@x/lib/deep/path",
				sourceFile: "src/index.ts",
				isTypeOnly: false,
				bindings: { kind: "named", names: ["x"] },
				inTestFile: false,
				configPath: expect.stringMatching(/\/apps\/web\/tsconfig\.json$/),
			},
		]);
	});

	test("ignoreImports skips matching specifiers", async () => {
		const analysis = await analyze(
			{
				...LIB,
				...app(
					'import { a } from "@x/lib/internal";\nimport { b } from "@x/lib";\nexport { a, b };\n',
				),
			},
			{ config: { ignoreImports: ["@x/lib/*"] } },
		);
		expect(importsOf(analysis, "web").map((i) => i.specifier)).toEqual([
			"@x/lib",
		]);
		expect(scanned(analysis.projects.web).ignoredDependencies).toEqual([]);
	});

	test("ignoreImports lists packages imported only through ignored specifiers", async () => {
		const analysis = await analyze(
			{ ...LIB, ...app('import { a } from "@x/lib";\nexport { a };\n') },
			{ config: { ignoreImports: ["@x/lib"] } },
		);
		const scan = scanned(analysis.projects.web);
		expect(scan.imports).toEqual([]);
		expect(scan.ignoredDependencies).toEqual(["@x/lib"]);
	});

	test("testPatterns marks imports from test files, relative to the project root", async () => {
		const analysis = await analyze(
			{
				...LIB,
				...app('import { a } from "@x/lib";\nexport { a };\n', "src/index.ts", {
					"apps/web/src/index.test.ts":
						'import { a } from "@x/lib";\nexport { a };\n',
					"apps/web/test/helpers.ts":
						'import { a } from "@x/lib";\nexport { a };\n',
				}),
			},
			{ config: { testPatterns: ["**/*.test.*", "test/**"] } },
		);
		expect(
			importsOf(analysis, "web")
				.map((i) => [i.sourceFile, i.inTestFile])
				.sort(),
		).toEqual([
			["src/index.test.ts", true],
			["src/index.ts", false],
			["test/helpers.ts", true],
		]);
	});

	test("excludePatterns skips files relative to the project root", async () => {
		const analysis = await analyze(
			{
				...LIB,
				...app('import { a } from "@x/lib";\nexport { a };\n', "src/index.ts", {
					"apps/web/src/index.test.ts":
						'import { T } from "@x/lib";\nexport type { T };\n',
				}),
			},
			{ config: { excludePatterns: ["**/*.test.ts"] } },
		);
		const scan = scanned(analysis.projects.web);
		expect(scan.fileCount).toBe(1);
		expect(scan.imports.map((i) => i.sourceFile)).toEqual(["src/index.ts"]);
	});
});

describe("source analyzer: which files belong to a project", () => {
	test("scans files outside src/ (e.g. a Next.js app/ directory)", async () => {
		const analysis = await analyze({
			...LIB,
			...app('import { a } from "@x/lib";\nexport default a;\n', "app/page.ts"),
		});
		expect(importsOf(analysis, "web").map((i) => i.sourceFile)).toEqual([
			"app/page.ts",
		]);
	});

	test("follows local references of a solution-style tsconfig", async () => {
		const analysis = await analyze({
			...LIB,
			"apps/web/package.json": { name: "web" },
			"apps/web/tsconfig.json": {
				files: [],
				references: [
					{ path: "./tsconfig.app.json" },
					{ path: "./tsconfig.node.json" },
				],
			},
			"apps/web/tsconfig.app.json": { include: ["src"] },
			"apps/web/tsconfig.node.json": { include: ["vite.config.ts"] },
			"apps/web/src/main.ts": 'import { a } from "@x/lib";\nexport { a };\n',
			"apps/web/vite.config.ts":
				'import type { T } from "@x/lib";\nexport type { T };\n',
		});
		const scan = scanned(analysis.projects.web);
		expect(scan.fileCount).toBe(2);
		expect(scan.imports.map((i) => i.sourceFile).sort()).toEqual([
			"src/main.ts",
			"vite.config.ts",
		]);
	});

	test("scans standalone tsconfig.json files in subdirectories", async () => {
		// e.g. Convex: convex/tsconfig.json is its own project, not referenced from the root.
		const analysis = await analyze({
			...LIB,
			"apps/web/package.json": { name: "web" },
			"apps/web/tsconfig.json": { include: ["src"] },
			"apps/web/src/index.ts": "export {};\n",
			"apps/web/convex/tsconfig.json": { compilerOptions: { noEmit: true } },
			"apps/web/convex/lib.ts":
				'import { a } from "@x/lib";\nexport default a;\n',
		});
		expect(importsOf(analysis, "web").map((i) => i.sourceFile)).toEqual([
			"convex/lib.ts",
		]);
	});

	test("a project with only nested tsconfig files is scanned", async () => {
		const analysis = await analyze(
			{
				...LIB,
				"apps/db/package.json": { name: "db" },
				"apps/db/convex/tsconfig.json": {},
				"apps/db/convex/schema.ts":
					'import { a } from "@x/lib";\nexport default a;\n',
			},
			{
				config: {
					workspaceTypes: {
						"apps/*": {
							type: "app",
							requiresTsconfig: false,
							published: false,
						},
						"packages/*": {
							type: "shared-package",
							requiresTsconfig: true,
							published: false,
						},
					},
				},
			},
		);
		expect(importsOf(analysis, "db").map((i) => i.sourceFile)).toEqual([
			"convex/schema.ts",
		]);
	});

	test("excludePatterns also skip nested tsconfig files", async () => {
		const analysis = await analyze(
			{
				...LIB,
				...app("export {};\n"),
				"apps/web/fixtures/broken/tsconfig.json": "{ not json",
				"apps/web/fixtures/broken/index.ts": 'import "@x/lib";\n',
			},
			{ config: { excludePatterns: ["fixtures/**"] } },
		);
		expect(importsOf(analysis, "web")).toEqual([]);
	});

	test("files of a nested workspace project belong to the nested project", async () => {
		const repo = createTempRepo({
			"package.json": {
				name: "root",
				private: true,
				workspaces: ["packages/*", "packages/outer/plugins/*"],
			},
			...LIB,
			"packages/outer/package.json": {
				name: "@x/outer",
				exports: "./src/index.ts",
			},
			"packages/outer/tsconfig.json": {},
			"packages/outer/src/index.ts": "export const outer = 1;",
			"packages/outer/plugins/inner/package.json": { name: "@x/inner" },
			"packages/outer/plugins/inner/tsconfig.json": {},
			"packages/outer/plugins/inner/index.ts":
				'import { a } from "@x/lib";\nexport { a };\n',
		});
		repos.push(repo);
		const config = makeConfig({
			workspaceTypes: {
				"packages/*": {
					type: "shared-package",
					requiresTsconfig: true,
					published: false,
				},
				"packages/outer/plugins/*": {
					type: "app",
					requiresTsconfig: true,
					published: false,
				},
			},
		});
		const logger = createCapturingLogger();
		const analysis = await discoverAndAnalyze(repo.root, config, false, logger);
		const outer = scanned(analysis.projects["@x/outer"]);
		expect(outer.fileCount).toBe(1);
		expect(outer.imports).toEqual([]);
		expect(importsOf(analysis, "@x/inner").map((i) => i.sourceFile)).toEqual([
			"index.ts",
		]);
	});

	test("a project without tsconfig.json is skipped", async () => {
		const analysis = await analyze(
			{
				...LIB,
				"apps/web/package.json": { name: "web" },
				"apps/web/index.js": 'require("@x/lib");',
			},
			{
				config: {
					workspaceTypes: {
						"apps/*": {
							type: "app",
							requiresTsconfig: false,
							published: false,
						},
						"packages/*": {
							type: "shared-package",
							requiresTsconfig: true,
							published: false,
						},
					},
				},
			},
		);
		expect(analysis.projects.web).toEqual({
			status: "skipped",
			reason: "it has no tsconfig.json files",
		});
	});

	test("skipping a project configured without a tsconfig is not a warning", async () => {
		const logger = createCapturingLogger();
		await analyze(
			{ ...LIB, "apps/site/package.json": { name: "site" } },
			{
				logger,
				config: {
					workspaceTypes: {
						"apps/*": {
							type: "app",
							requiresTsconfig: false,
							published: false,
						},
						"packages/*": {
							type: "shared-package",
							requiresTsconfig: true,
							published: false,
						},
					},
				},
			},
		);
		expect(logger.messages.warn).toEqual([]);
		expect(logger.messages.debug).toContain(
			"site was not scanned and will not be modified: it has no tsconfig.json files",
		);
	});

	test("a tsconfig that includes none of the project's files is a warning", async () => {
		const logger = createCapturingLogger();
		await analyze(
			{
				...LIB,
				"apps/web/package.json": { name: "web" },
				"apps/web/tsconfig.json": {
					files: [],
					references: [{ path: "../../packages/lib" }],
				},
			},
			{ logger },
		);
		expect(logger.messages.warn).toEqual([
			"web was not scanned and will not be modified: its tsconfig files include no source files of its own",
		]);
	});

	test("a tsconfig that includes no files of its own is skipped", async () => {
		// Only a reference to another workspace project: nothing local to scan.
		const analysis = await analyze({
			...LIB,
			"apps/web/package.json": { name: "web" },
			"apps/web/tsconfig.json": {
				files: [],
				references: [{ path: "../../packages/lib" }],
			},
		});
		expect(analysis.projects.web?.status).toBe("skipped");
	});

	test("an invalid tsconfig is a configuration error", async () => {
		await expect(
			analyze({
				...LIB,
				"apps/web/package.json": { name: "web" },
				"apps/web/tsconfig.json": '{ "compilerOptions": { "strict": tru } }',
				"apps/web/src/index.ts": "export {};",
			}),
		).rejects.toBeInstanceOf(ConfigurationError);
	});

	test("a local reference to a missing tsconfig is a configuration error", async () => {
		await expect(
			analyze({
				...LIB,
				"apps/web/package.json": { name: "web" },
				"apps/web/tsconfig.json": {
					files: [],
					references: [{ path: "./tsconfig.app.json" }],
				},
			}),
		).rejects.toThrow(/tsconfig\.app\.json, which does not exist/);
	});
});

describe("source analyzer: entry points", () => {
	async function entryOf(pkg: RepoFiles) {
		const analysis = await analyze({
			...pkg,
			"packages/lib/src/index.ts": "export const a = 1;",
			"packages/lib/src/view.tsx": "export const v = 1;",
		});
		return analysis.entryPoints["@x/lib"];
	}

	/** The package as published packages have it: with the pack scripts. */
	const pkgFiles = (packageJson: object, tsconfig: object = {}): RepoFiles => ({
		"packages/lib/package.json": {
			name: "@x/lib",
			scripts: {
				prepack: "serenity-now prepack",
				postpack: "serenity-now postpack",
			},
			...packageJson,
		},
		"packages/lib/tsconfig.json": tsconfig,
	});

	test('"exports" string pointing at source', async () => {
		expect(await entryOf(pkgFiles({ exports: "./src/index.ts" }))).toEqual({
			status: "resolved",
			path: "src/index.ts",
		});
	});

	test('"exports" conditions under "." are checked in order (types first)', async () => {
		expect(
			await entryOf(
				pkgFiles({
					exports: {
						".": { import: "./src/view.tsx", types: "./src/index.ts" },
					},
				}),
			),
		).toEqual({ status: "resolved", path: "src/index.ts" });
	});

	test('"exports" without a "." entry is unresolved (no fallback to main)', async () => {
		const entry = await entryOf(
			pkgFiles({
				exports: { "./view": "./src/view.tsx" },
				main: "./src/index.ts",
			}),
		);
		expect(entry).toEqual({
			status: "unresolved",
			reason: '"exports" does not define a "." entry point',
		});
	});

	test('"types" and then "main" are used when there is no "exports"', async () => {
		expect(
			await entryOf(pkgFiles({ types: "src/index.ts", main: "src/view.tsx" })),
		).toEqual({
			status: "resolved",
			path: "src/index.ts",
		});
		expect(await entryOf(pkgFiles({ main: "src/view.tsx" }))).toEqual({
			status: "resolved",
			path: "src/view.tsx",
		});
	});

	test("build output in outDir maps back to source in rootDir", async () => {
		const tsconfig = { compilerOptions: { outDir: "dist", rootDir: "src" } };
		expect(
			await entryOf(pkgFiles({ types: "./dist/index.d.ts" }, tsconfig)),
		).toEqual({
			status: "resolved",
			path: "src/index.ts",
		});
		expect(
			await entryOf(pkgFiles({ main: "./dist/view.js" }, tsconfig)),
		).toEqual({
			status: "resolved",
			path: "src/view.tsx",
		});
	});

	test("build output with no matching source is unresolved", async () => {
		const entry = await entryOf(
			pkgFiles(
				{ main: "./dist/missing.js" },
				{ compilerOptions: { outDir: "dist", rootDir: "src" } },
			),
		);
		expect(entry?.status).toBe("unresolved");
	});

	test("a declared source file that does not exist is unresolved", async () => {
		expect(await entryOf(pkgFiles({ exports: "./src/nope.ts" }))).toEqual({
			status: "unresolved",
			reason: '"exports" points to ./src/nope.ts, which does not exist',
		});
	});

	test("build output outside any outDir is unresolved", async () => {
		const entry = await entryOf(pkgFiles({ main: "./dist/index.js" }));
		expect(entry?.status).toBe("unresolved");
	});

	test("a hand-written declaration file outside any outDir is used as-is", async () => {
		expect(
			await entryOf({
				"packages/lib/package.json": {
					name: "@x/lib",
					exports: {
						".": { types: "./plugin.d.ts", default: "./plugin.js" },
					},
				},
				"packages/lib/tsconfig.json": { include: ["*.ts"] },
				"packages/lib/plugin.d.ts": "export declare const plugin: number;\n",
				"packages/lib/plugin.js": "export const plugin = 1;\n",
			}),
		).toEqual({ status: "resolved", path: "plugin.d.ts" });
	});

	const PUBLISHED: { config: Partial<SyncConfig> } = {
		config: {
			workspaceTypes: {
				"apps/*": { type: "app", requiresTsconfig: true, published: false },
				"packages/lib": {
					type: "shared-package",
					requiresTsconfig: true,
					published: true,
				},
				"packages/*": {
					type: "shared-package",
					requiresTsconfig: true,
					published: false,
				},
			},
		},
	};
	const SOURCE = "@billie-coop/source";

	/** A published package built by vp pack, whose entry `github` is src/github/index.ts. */
	const BUNDLED: RepoFiles = {
		...pkgFiles({
			exports: {
				".": { [SOURCE]: "./src/index.ts", default: "./dist/index.js" },
				"./github": {
					[SOURCE]: "./src/github/index.ts",
					types: "./dist/github.d.ts",
					default: "./dist/github.js",
				},
				"./utils/*": {
					[SOURCE]: "./src/utils/*.ts",
					default: "./dist/utils/*.js",
				},
				"./internal/*": null,
			},
		}),
		"packages/lib/src/index.ts": "export const a = 1;",
		"packages/lib/src/github/index.ts": "export const g = 1;",
		"packages/lib/src/utils/math.ts": "export const m = 1;",
	};

	test("a published package's sources come from the source condition", async () => {
		const analysis = await analyze(BUNDLED, PUBLISHED);
		expect(analysis.conditionPackages["@x/lib"]).toBe(true);
		expect(analysis.entryPoints["@x/lib"]).toEqual({
			status: "resolved",
			path: "src/index.ts",
		});
		expect(analysis.subpaths["@x/lib"]).toEqual([
			{ subpath: "github", targets: ["src/github/index.ts"] },
			{ subpath: "utils/*", targets: ["src/utils/*.ts"] },
		]);
	});

	test("an unpublished package that uses the source condition is resolved through it", async () => {
		const analysis = await analyze(BUNDLED);
		expect(analysis.conditionPackages["@x/lib"]).toBe(true);
		expect(analysis.entryPoints["@x/lib"]).toEqual({
			status: "resolved",
			path: "src/index.ts",
		});
	});

	test("a published package's exports must each name an existing source first", async () => {
		const error = await analyze(
			{
				...pkgFiles({
					exports: {
						".": { [SOURCE]: "./src/index.ts", default: "./dist/index.js" },
						"./plain": "./dist/plain.js",
						"./late": { types: "./dist/late.d.ts", [SOURCE]: "./src/view.tsx" },
						"./gone": { [SOURCE]: "./src/gone.ts", default: "./dist/gone.js" },
						"./none/*": { [SOURCE]: "./src/none/*.ts" },
					},
				}),
				"packages/lib/src/index.ts": "export const a = 1;",
				"packages/lib/src/view.tsx": "export const v = 1;",
			},
			PUBLISHED,
		).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ConfigurationError);
		expect((error as ConfigurationError).problems).toEqual([
			`@x/lib: exports["./plain"] has no "${SOURCE}" condition naming its source`,
			`@x/lib: exports["./late"]: "${SOURCE}" must be the first condition, or TypeScript picks "types" before it`,
			`@x/lib: exports["./gone"]["${SOURCE}"] points to ./src/gone.ts, which does not exist`,
			`@x/lib: exports["./none/*"]["${SOURCE}"] points to ./src/none/*.ts, which matches no file`,
		]);
	});

	test('a published package without "exports" fails', async () => {
		const error = await analyze(
			{
				...pkgFiles({ types: "./dist/index.d.ts" }),
				"packages/lib/src/index.ts": "export const a = 1;",
			},
			PUBLISHED,
		).catch((e: unknown) => e);
		expect((error as ConfigurationError).problems).toEqual([
			`@x/lib: package.json declares no "exports"; a published package names the source of each export with the "${SOURCE}" condition`,
		]);
	});

	test("a published package must run serenity-now prepack and postpack", async () => {
		const error = await analyze(
			{
				...pkgFiles({
					scripts: { prepack: "vp pack" },
					exports: {
						".": { [SOURCE]: "./src/index.ts", default: "./dist/index.js" },
					},
				}),
				"packages/lib/src/index.ts": "export const a = 1;",
			},
			PUBLISHED,
		).catch((e: unknown) => e);
		expect((error as ConfigurationError).problems).toEqual([
			`@x/lib: package.json's "prepack" script must run "serenity-now prepack", so the published package.json doesn't name source files the package doesn't ship`,
			`@x/lib: package.json's "postpack" script must run "serenity-now postpack", so the published package.json doesn't name source files the package doesn't ship`,
		]);
	});

	test("the condition name is configurable", async () => {
		const analysis = await analyze(
			{
				...pkgFiles({
					exports: {
						".": { "@me/src": "./src/index.ts", default: "./dist/index.js" },
					},
				}),
				"packages/lib/src/index.ts": "export const a = 1;",
			},
			{ config: { ...PUBLISHED.config, sourceCondition: "@me/src" } },
		);
		expect(analysis.entryPoints["@x/lib"]).toEqual({
			status: "resolved",
			path: "src/index.ts",
		});
	});

	test("records each tsconfig's customConditions, through extends, and each import's tsconfig", async () => {
		const repoFiles = {
			...BUNDLED,
			"tsconfig.options.json": {
				compilerOptions: { customConditions: [SOURCE] },
			},
			...app('import { g } from "@x/lib/github";\nexport { g };\n'),
			"apps/web/tsconfig.json": { extends: "../../tsconfig.options.json" },
		};
		const analysis = await analyze(repoFiles, PUBLISHED);
		const imports = importsOf(analysis, "web");
		expect(imports.map((i) => i.configPath)).toEqual([
			expect.stringMatching(/apps\/web\/tsconfig\.json$/),
		]);
		const configPath = imports[0]?.configPath as string;
		expect(analysis.customConditions[configPath]).toEqual([SOURCE]);
	});

	test("bundled output without the source condition is unresolved, with a hint", async () => {
		const analysis = await analyze({
			...pkgFiles({
				exports: {
					".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
				},
			}),
			"packages/lib/src/index.ts": "export const a = 1;",
		});
		expect(analysis.entryPoints["@x/lib"]).toEqual({
			status: "unresolved",
			reason: `"exports" points to ./dist/index.d.ts, which does not exist; if it's build output, name its source with the "${SOURCE}" export condition`,
		});
	});

	test("subpath exports map to their sources; null ones are left out", async () => {
		const analysis = await analyze({
			...pkgFiles({
				exports: {
					".": { types: "./dist/index.d.ts" },
					"./view": { types: "./dist/view.d.ts" },
					"./books.json": "./data/books.json",
					"./utils/*": { types: "./dist/utils/*.d.ts" },
					"./internal/*": null,
					"./src/*": "./src/*",
				},
			}),
			"packages/lib/src/index.ts": "export const a = 1;",
			"packages/lib/src/view.tsx": "export const v = 1;",
			"packages/lib/data/books.json": "[]",
			"packages/lib/tsconfig.json": {
				compilerOptions: { outDir: "dist", rootDir: "src" },
			},
		});
		expect(analysis.subpaths["@x/lib"]).toEqual([
			{ subpath: "view", targets: ["src/view.tsx"] },
			{ subpath: "books.json", targets: ["data/books.json"] },
			{ subpath: "utils/*", targets: ["src/utils/*.ts", "src/utils/*.tsx"] },
			{ subpath: "src/*", targets: ["src/*"] },
		]);
	});

	test("a subpath whose file can't be found is a warning, only when the package is imported", async () => {
		const files = {
			...pkgFiles({
				exports: { ".": "./src/index.ts", "./gone": "./dist/gone.js" },
			}),
			"packages/lib/src/index.ts": "export const a = 1;",
		};
		const quiet = createCapturingLogger();
		const unused = await analyze(files, { logger: quiet });
		expect(unused.subpaths["@x/lib"]).toEqual([]);
		expect(quiet.messages.warn).toEqual([]);

		const logger = createCapturingLogger();
		await analyze(
			{ ...files, ...app('import { a } from "@x/lib";\nexport { a };\n') },
			{ logger },
		);
		expect(logger.messages.warn).toEqual([
			'@x/lib: exports["./gone"] points to ./dist/gone.js, which does not exist; if it\'s build output, name its source with the "@billie-coop/source" export condition; no path is written for it',
		]);
	});

	test("a package that declares no entry point is unresolved", async () => {
		expect(await entryOf(pkgFiles({}))).toEqual({
			status: "unresolved",
			reason:
				'package.json declares no entry point ("exports", "types" or "main")',
		});
	});
});

describe("source analyzer: exports", () => {
	test("lists entry point exports with type, kind and re-export flags", async () => {
		const analysis = await analyze(
			{
				...sharedPackage(
					"packages/lib",
					"@x/lib",
					[
						'export * from "./star";',
						'export { named as renamed } from "./named";',
						'export type { Shape } from "./named";',
						"export interface I {}",
						"export type Alias = string;",
						"export class C {}",
						"export enum E { A }",
						"export namespace N { export const q = 1; }",
						"export function f() {}",
						"export const v = 1;",
						"export default 42;",
					].join("\n"),
				),
				"packages/lib/src/star.ts":
					"export const fromStar = 1;\nexport type StarT = number;\n",
				"packages/lib/src/named.ts":
					"export const named = 1;\nexport interface Shape {}\n",
				...app('import { v } from "@x/lib";\nexport { v };\n'),
			},
			{ includeExports: true },
		);

		expect(Object.keys(analysis.exports ?? {})).toEqual(["@x/lib"]);
		const byName = Object.fromEntries(
			(analysis.exports?.["@x/lib"] ?? []).map((e) => [e.exportName, e]),
		);
		expect(Object.keys(byName).sort()).toEqual(
			[
				"Alias",
				"C",
				"E",
				"I",
				"N",
				"Shape",
				"StarT",
				"default",
				"f",
				"fromStar",
				"renamed",
				"v",
			].sort(),
		);
		const flags = (name: string) => {
			const e = byName[name];
			return [e?.isTypeOnly, e?.exportType, e?.isReExport];
		};
		expect(flags("I")).toEqual([true, "named", false]);
		expect(flags("Alias")).toEqual([true, "named", false]);
		expect(flags("Shape")).toEqual([true, "named", false]);
		expect(flags("C")).toEqual([false, "named", false]);
		expect(flags("E")).toEqual([false, "named", false]);
		expect(flags("N")).toEqual([false, "namespace", false]);
		expect(flags("f")).toEqual([false, "named", false]);
		expect(flags("v")).toEqual([false, "named", false]);
		expect(flags("default")).toEqual([false, "default", false]);
		expect(flags("renamed")).toEqual([false, "named", false]);
		expect(flags("fromStar")).toEqual([false, "named", true]);
		expect(flags("StarT")).toEqual([true, "named", true]);
	});

	test("exports are only collected when requested", async () => {
		const analysis = await analyze({ ...LIB });
		expect(analysis.exports).toBeUndefined();
	});
});
