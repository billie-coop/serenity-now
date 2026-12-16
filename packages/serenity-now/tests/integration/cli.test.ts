import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runCli } from "../../src/interface/cli/run.js";
import {
	createTempRepo,
	monorepo,
	type RepoFiles,
	sharedPackage,
	type TempRepo,
} from "../../src/test_support/temp_repo.js";

const require = createRequire(import.meta.url);

const repos: TempRepo[] = [];
afterEach(() => {
	for (const repo of repos.splice(0)) repo.cleanup();
});

function repoWith(files: RepoFiles, config: object = {}): TempRepo {
	const repo = createTempRepo(monorepo(files, config));
	repos.push(repo);
	return repo;
}

/** Runs the CLI inside `repo`, capturing everything it prints. */
async function run(repo: TempRepo | undefined, args: string[]) {
	const originalCwd = process.cwd();
	const originals = {
		log: console.log,
		warn: console.warn,
		error: console.error,
	};
	const lines: string[] = [];
	const capture = (...parts: unknown[]) => {
		lines.push(parts.map(String).join(" "));
	};
	console.log = capture;
	console.warn = capture;
	console.error = capture;
	const noColor = process.env.NO_COLOR;
	process.env.NO_COLOR = "1";
	try {
		if (repo) process.chdir(repo.root);
		const code = await Effect.runPromise(runCli(args));
		return { code, output: lines.join("\n") };
	} finally {
		process.chdir(originalCwd);
		Object.assign(console, originals);
		if (noColor === undefined) delete process.env.NO_COLOR;
		else process.env.NO_COLOR = noColor;
	}
}

/** Snapshot of the given files' contents, to assert nothing was written. */
function contents(repo: TempRepo, paths: string[]): string[] {
	return paths.map((p) => repo.read(p));
}

const UI = sharedPackage(
	"packages/ui",
	"@x/ui",
	"export const Button = 1;\nexport const Unused = 2;\n",
);

function app(
	dir: string,
	name: string,
	source: string,
	packageJson: object = {},
	file = "src/index.ts",
): RepoFiles {
	return {
		[`apps/${dir}/package.json`]: { name, ...packageJson },
		[`apps/${dir}/tsconfig.json`]: {},
		[`apps/${dir}/${file}`]: source,
	};
}

describe("sync keeps dependencies the old scanner missed", () => {
	test("Next app/ dir, dynamic import, Vite solution tsconfig and JSONC tsconfig", async () => {
		const declared = { dependencies: { "@x/ui": "workspace:*" } };
		const repo = repoWith({
			...UI,
			...app(
				"next",
				"next-app",
				'import { Button } from "@x/ui";\nexport default Button;\n',
				declared,
				"app/page.ts",
			),
			...app(
				"lazy",
				"lazy-app",
				'export const load = () => import("@x/ui");\n',
				declared,
			),
			"apps/vite/package.json": { name: "vite-app", ...declared },
			"apps/vite/tsconfig.json": {
				files: [],
				references: [
					{ path: "./tsconfig.app.json" },
					{ path: "./tsconfig.node.json" },
				],
			},
			"apps/vite/tsconfig.app.json": { include: ["src"] },
			"apps/vite/tsconfig.node.json": { include: ["vite.config.ts"] },
			"apps/vite/vite.config.ts": "export default {};\n",
			"apps/vite/src/main.ts":
				'import { Button } from "@x/ui";\nconsole.log(Button);\n',
			"apps/commented/package.json": { name: "commented-app" },
			"apps/commented/tsconfig.json":
				'{\n  // keep this comment\n  "compilerOptions": {\n    "strict": true,\n  },\n}\n',
			"apps/commented/src/index.ts":
				'import { Button } from "@x/ui";\nconsole.log(Button);\n',
		});

		const { code } = await run(repo, []);
		expect(code).toBe(0);

		for (const dir of ["next", "lazy", "vite", "commented"]) {
			expect(
				repo.readJson<{ dependencies?: Record<string, string> }>(
					`apps/${dir}/package.json`,
				).dependencies,
			).toEqual({ "@x/ui": "workspace:*" });
		}

		const viteRefs = repo.readJson<{ references: Array<{ path: string }> }>(
			"apps/vite/tsconfig.json",
		).references;
		expect(viteRefs.map((r) => r.path)).toEqual([
			"./tsconfig.app.json",
			"./tsconfig.node.json",
			"../../packages/ui",
		]);

		const commented = repo.read("apps/commented/tsconfig.json");
		expect(commented).toContain("// keep this comment");
		expect(commented).toContain('"@x/ui": [');
		expect(commented).toContain('"path": "../../packages/ui"');
	});
});

describe("--check and --dry-run", () => {
	const files = (): RepoFiles => ({
		...UI,
		...app(
			"web",
			"web",
			'import { Button } from "@x/ui";\nconsole.log(Button);\n',
		),
	});
	const watched = ["apps/web/package.json", "apps/web/tsconfig.json"];

	test("--check fails when a dependency is missing, without writing, printing only the drift", async () => {
		const repo = repoWith(files());
		const before = contents(repo, watched);

		const { code, output } = await run(repo, ["--check"]);

		expect(code).toBe(1);
		expect(output).toBe(
			[
				"web: apps/web/package.json",
				'  + dependencies["@x/ui"] = "workspace:*"',
				"web: apps/web/tsconfig.json",
				'  + paths["@x/ui"] = ["../../packages/ui/src/index.ts"]',
				'  + paths["@x/ui/*"] = ["../../packages/ui/src/*"]',
				'  + reference "../../packages/ui"',
				"✗ 2 file(s) out of sync. Run serenity-now to fix them.",
			].join("\n"),
		);
		expect(contents(repo, watched)).toEqual(before);
	});

	test("--check's hint names the configured syncCommand", async () => {
		const repo = repoWith(files(), { syncCommand: "bun run sync" });
		const { output } = await run(repo, ["--check"]);
		expect(output).toContain(
			"✗ 2 file(s) out of sync. Run bun run sync to fix them.",
		);
	});

	test("--dry-run reports changes but writes nothing", async () => {
		const repo = repoWith(files());
		const before = contents(repo, watched);

		const { code, output } = await run(repo, ["--dry-run"]);

		expect(code).toBe(0);
		expect(output).toMatch(/Files to modify: [1-9]\d*$/m);
		expect(contents(repo, watched)).toEqual(before);
	});

	test("sync is idempotent: --check passes after a sync", async () => {
		const repo = repoWith({
			...files(),
			"packages/ui/tsconfig.json": {
				compilerOptions: { composite: true },
				include: ["src"],
			},
		});

		expect((await run(repo, [])).code).toBe(0);
		const afterSync = contents(repo, watched);
		const { code, output } = await run(repo, ["--check"]);

		expect(code).toBe(0);
		expect(output).toBe("✓ All files are in sync (2 projects).");
		expect(contents(repo, watched)).toEqual(afterSync);
	});
});

describe("nested tsconfig files", () => {
	test("imports under a standalone convex/tsconfig.json keep their dependency; the nested config is never written", async () => {
		const convexConfig =
			'{\n\t// Convex owns this file\n\t"compilerOptions": { "noEmit": true }\n}\n';
		const repo = repoWith({
			...UI,
			"apps/db/package.json": {
				name: "db",
				dependencies: { "@x/ui": "workspace:*" },
			},
			"apps/db/tsconfig.json": { include: ["src"] },
			"apps/db/src/index.ts": "export {};\n",
			"apps/db/convex/tsconfig.json": convexConfig,
			"apps/db/convex/lib.ts":
				'import { Button } from "@x/ui";\nexport default Button;\n',
		});

		expect((await run(repo, [])).code).toBe(0);

		expect(repo.readJson("apps/db/package.json").dependencies).toEqual({
			"@x/ui": "workspace:*",
		});
		expect(repo.read("apps/db/convex/tsconfig.json")).toBe(convexConfig);
		expect((await run(repo, ["--check"])).code).toBe(0);
	});
});

describe("project references", () => {
	// Known bug: sync references a dependency whose tsconfig isn't composite,
	// and TypeScript then rejects the referencing tsconfig (TS6306) on the next run.
	test("a second run works after adding references (dependencies are composite)", async () => {
		const repo = repoWith({
			...UI,
			...app(
				"web",
				"web",
				'import { Button } from "@x/ui";\nconsole.log(Button);\n',
			),
		});

		expect((await run(repo, [])).code).toBe(0);
		const { code, output } = await run(repo, ["--check"]);

		expect(output).not.toContain("TS6306");
		expect(code).toBe(0);
	});

	test("a non-composite dependency is a configuration error and nothing is written", async () => {
		const repo = repoWith({
			...UI,
			"packages/ui/tsconfig.json": { include: ["src"] },
			...app(
				"web",
				"web",
				'import { Button } from "@x/ui";\nconsole.log(Button);\n',
			),
		});
		const before = contents(repo, [
			"apps/web/package.json",
			"apps/web/tsconfig.json",
		]);

		const { code, output } = await run(repo, []);

		expect(code).toBe(1);
		expect(output).toContain(
			'@x/ui: imported by web, but its tsconfig.json doesn\'t set "composite": true',
		);
		expect(
			contents(repo, ["apps/web/package.json", "apps/web/tsconfig.json"]),
		).toEqual(before);
	});
});

describe("package.json rules", () => {
	test("stale workspace dependencies are removed, devDependencies are kept", async () => {
		const repo = repoWith({
			...UI,
			...sharedPackage("packages/old", "@x/old", "export const old = 1;"),
			...sharedPackage("packages/tool", "@x/tool", "export const tool = 1;"),
			...app(
				"web",
				"web",
				'import { Button } from "@x/ui";\nconsole.log(Button);\n',
				{
					dependencies: {
						"@x/old": "workspace:*",
						"@x/ui": "workspace:*",
						lodash: "^4.0.0",
					},
					devDependencies: { "@x/tool": "workspace:*" },
				},
			),
		});

		expect((await run(repo, [])).code).toBe(0);

		const pkg = repo.readJson<{
			dependencies: Record<string, string>;
			devDependencies: Record<string, string>;
		}>("apps/web/package.json");
		expect(pkg.dependencies).toEqual({
			"@x/ui": "workspace:*",
			lodash: "^4.0.0",
		});
		expect(pkg.devDependencies).toEqual({ "@x/tool": "workspace:*" });
	});

	test('workspaceDependencyVersion "*" is used for npm workspaces', async () => {
		const repo = repoWith(
			{
				...UI,
				...app(
					"web",
					"web",
					'import { Button } from "@x/ui";\nconsole.log(Button);\n',
				),
			},
			{ workspaceDependencyVersion: "*" },
		);

		expect((await run(repo, [])).code).toBe(0);
		expect(
			repo.readJson<{ dependencies: Record<string, string> }>(
				"apps/web/package.json",
			).dependencies,
		).toEqual({ "@x/ui": "*" });
	});
});

describe("circular dependencies", () => {
	const cycle = (): RepoFiles => ({
		...sharedPackage(
			"packages/a",
			"@x/a",
			'import { b } from "@x/b";\nexport const a = b;\n',
		),
		...sharedPackage(
			"packages/b",
			"@x/b",
			'import { a } from "@x/a";\nexport const b = a;\n',
		),
	});
	const watched = [
		"packages/a/package.json",
		"packages/a/tsconfig.json",
		"packages/b/package.json",
		"packages/b/tsconfig.json",
	];

	test("sync stops with exit code 2 and writes nothing", async () => {
		const repo = repoWith(cycle());
		const before = contents(repo, watched);

		const { code, output } = await run(repo, []);

		expect(code).toBe(2);
		expect(output).toMatch(/@x\/a → @x\/b → @x\/a/);
		expect(output).toContain("--force");
		expect(contents(repo, watched)).toEqual(before);
	});

	test("--force syncs anyway", async () => {
		const repo = repoWith(cycle());

		const { code } = await run(repo, ["--force"]);

		expect(code).toBe(0);
		expect(
			repo.readJson<{ dependencies: Record<string, string> }>(
				"packages/a/package.json",
			).dependencies,
		).toEqual({ "@x/b": "workspace:*" });
	});
});

describe("reporting commands", () => {
	const files = (): RepoFiles => ({
		...UI,
		// leaf imports ui, but nothing imports leaf
		...sharedPackage(
			"packages/leaf",
			"@x/leaf",
			'import { Button } from "@x/ui";\nexport const leaf = Button;\n',
		),
	});

	test("health reports cycles, diamonds and unused shared packages", async () => {
		const repo = repoWith(files());

		const { code, output } = await run(repo, ["health"]);

		expect(code).toBe(0);
		expect(output).toContain("No circular dependencies");
		expect(output).toContain(
			"Shared packages no project depends on (1): @x/leaf",
		);
	});

	test("detect-unused-exports flags packages nobody imports (incoming imports)", async () => {
		const repo = repoWith(files());

		const { code, output } = await run(repo, ["detect-unused-exports"]);

		expect(code).toBe(0);
		const leaf = output.slice(output.indexOf("📦 @x/leaf"));
		expect(leaf).toMatch(
			/^📦 @x\/leaf\n\s+🚨 Not imported by any other workspace project/,
		);
		const ui = output.slice(output.indexOf("📦 @x/ui"));
		expect(ui).toMatch(
			/^📦 @x\/ui\n\s+Imported by 1 project\(s\); 1\/2 exports used/,
		);
		expect(ui).toContain("- Unused");
	});

	test("generate-report writes serenity-now-summary.md", async () => {
		const repo = repoWith(files());

		const { code } = await run(repo, ["generate-report"]);

		expect(code).toBe(0);
		const report = repo.read("serenity-now-summary.md");
		expect(report).toContain("# Serenity Now - Monorepo Analysis Report");
		expect(report).toContain("### @x/leaf");
		expect(report).toContain("Not imported by any other workspace project");
	});
});

describe("configuration and usage errors", () => {
	test("every config file problem is listed at once", async () => {
		const repo = repoWith(UI, {
			tsconfig: { incremental: true },
			workspaceTypes: { "packages/*": { type: "library" } },
		});

		const { code, output } = await run(repo, []);

		expect(code).toBe(1);
		expect(output).toContain('"tsconfig" was removed');
		expect(output).toContain(
			'workspaceTypes["packages/*"].type must be "app" or "shared-package"',
		);
	});

	test("every workspace problem is listed at once", async () => {
		const repo = repoWith(
			{
				...UI,
				...app("web", "web", "export {};\n"),
				...app("admin", "admin", "export {};\n"),
			},
			{ workspaceTypes: { "packages/*": { type: "shared-package" } } },
		);

		const { code, output } = await run(repo, []);

		expect(code).toBe(1);
		expect(output).toContain(
			`web (apps/web) doesn't match any "workspaceTypes" pattern`,
		);
		expect(output).toContain(
			`admin (apps/admin) doesn't match any "workspaceTypes" pattern`,
		);
	});

	test("unknown commands and flags exit with 1", async () => {
		const unknownCommand = await run(undefined, ["bogus"]);
		expect(unknownCommand.code).toBe(1);
		expect(unknownCommand.output).toContain('Unknown command "bogus"');

		const unknownFlag = await run(undefined, ["--fail-on-stale"]);
		expect(unknownFlag.code).toBe(1);
		expect(unknownFlag.output).toContain("--fail-on-stale");
	});

	test("--help prints usage and exits 0", async () => {
		const { code, output } = await run(undefined, ["--help"]);
		expect(code).toBe(0);
		expect(output).toContain("Usage:");
		expect(output).toContain("detect-unused-exports");
		expect(output).toContain("npx @billie-coop/serenity-now");
	});

	test("a missing config file is created from the template", async () => {
		const repo = createTempRepo({
			"package.json": { name: "root", workspaces: ["packages/*"] },
		});
		repos.push(repo);

		const { code, output } = await run(repo, []);

		expect(code).toBe(0);
		expect(output).toContain(
			`✓ Created ${repo.path("serenity-now.config.jsonc")}. Describe your workspace in it, then run serenity-now again.`,
		);
		expect(output).not.toContain("✗");
		expect(existsSync(repo.path("serenity-now.config.jsonc"))).toBe(true);
	});

	test("--check without a config fails and writes nothing", async () => {
		const repo = createTempRepo({
			"package.json": { name: "root", workspaces: ["packages/*"] },
		});
		repos.push(repo);

		const { code, output } = await run(repo, ["--check"]);

		expect(code).toBe(1);
		expect(output).toContain("No serenity-now.config.jsonc in");
		expect(existsSync(repo.path("serenity-now.config.jsonc"))).toBe(false);
	});
});

/**
 * A repo shaped like seaq: a library bundled by vp pack into dist/ and
 * published, test data its tests import, and a website that uses both.
 */
describe("published libraries", () => {
	const SOURCE = "@billie-coop/source";
	const PUBLISHED_CONFIG = {
		workspaceTypes: {
			"packages/core": { type: "shared-package", published: true },
			"packages/*": { type: "shared-package" },
			"apps/*": { type: "app" },
		},
	};

	/**
	 * A library built by vp pack and published, whose `github` entry is
	 * src/github/index.ts but builds to dist/github.js, as charlotte's does.
	 * node_modules links the packages, as a package manager would.
	 */
	const libraryRepo = (
		config: object = {},
		files: RepoFiles = {},
	): TempRepo => {
		const repo = repoWith(
			{
				"tsconfig.json": '{\n\t"files": [],\n\t"references": []\n}\n',
				"packages/core/package.json": {
					name: "@x/seaq",
					type: "module",
					exports: {
						".": {
							[SOURCE]: "./src/index.ts",
							types: "./dist/index.d.ts",
							default: "./dist/index.js",
						},
						"./github": {
							[SOURCE]: "./src/github/index.ts",
							types: "./dist/github.d.ts",
							default: "./dist/github.js",
						},
					},
				},
				"packages/core/tsconfig.json": {
					compilerOptions: {
						composite: true,
						module: "nodenext",
						outDir: "../../.tsc-out/packages/core",
						rootDir: ".",
					},
					include: ["src", "test"],
				},
				"packages/core/src/index.ts":
					"export interface SeaqOptions { limit?: number }\nexport function seaq(_o?: SeaqOptions) { return 1; }\n",
				"packages/core/src/github/index.ts":
					"export function release(tag: string): string { return tag; }\n",
				"packages/core/test/core.test.ts":
					'import { contacts } from "@x/test-data";\nexport const n = contacts;\n',
				"packages/test-data/package.json": {
					name: "@x/test-data",
					private: true,
					exports: {
						".": "./src/index.ts",
						"./books.json": "./data/books.json",
					},
				},
				"packages/test-data/tsconfig.json": {
					compilerOptions: {
						composite: true,
						outDir: "../../.tsc-out/packages/test-data",
					},
					include: ["src"],
				},
				"packages/test-data/src/index.ts":
					"export const contacts: string[] = [];\n",
				"packages/test-data/data/books.json": "[]\n",
				"apps/website/package.json": { name: "website", type: "module" },
				"apps/website/tsconfig.json": {
					compilerOptions: {
						composite: true,
						module: "nodenext",
						outDir: "../../.tsc-out/apps/website",
					},
					include: ["src"],
				},
				"apps/website/src/index.ts":
					'import { seaq } from "@x/seaq";\nimport { release } from "@x/seaq/github";\nimport { contacts } from "@x/test-data";\nexport const r = release(String(seaq({ limit: contacts.length })));\n',
				...files,
			},
			{ ...PUBLISHED_CONFIG, ...config },
		);
		mkdirSync(repo.path("node_modules/@x"), { recursive: true });
		symlinkSync(repo.path("packages/core"), repo.path("node_modules/@x/seaq"));
		symlinkSync(
			repo.path("packages/test-data"),
			repo.path("node_modules/@x/test-data"),
		);
		return repo;
	};

	test("sync sets customConditions instead of paths for a published package, keeps test-only imports dev-only and lists every project in the solution", async () => {
		const repo = libraryRepo();

		expect((await run(repo, [])).code).toBe(0);

		const core = repo.readJson<Record<string, unknown>>(
			"packages/core/package.json",
		);
		expect(core.dependencies).toBeUndefined();
		expect(core.devDependencies).toEqual({ "@x/test-data": "workspace:*" });

		const website = repo.readJson<{
			compilerOptions: {
				paths: Record<string, string[]>;
				customConditions: string[];
			};
		}>("apps/website/tsconfig.json");
		expect(website.compilerOptions.customConditions).toEqual([SOURCE]);
		expect(website.compilerOptions.paths).toEqual({
			"@x/test-data": ["../../packages/test-data/src/index.ts"],
			"@x/test-data/*": ["../../packages/test-data/src/*"],
			"@x/test-data/books.json": ["../../packages/test-data/data/books.json"],
		});

		expect(repo.read("tsconfig.json")).toContain(
			'\t"references": [\n\t\t{ "path": "apps/website" },\n\t\t{ "path": "packages/core" },\n\t\t{ "path": "packages/test-data" }\n\t]',
		);

		expect((await run(repo, ["--check"])).code).toBe(0);
	});

	test("after sync, tsc -b type-checks a clean checkout, finding the renamed entry through the condition", async () => {
		const repo = libraryRepo();
		await run(repo, []);
		expect(existsSync(repo.path("packages/core/dist"))).toBe(false);

		const tscBuild = () =>
			spawnSync(
				process.execPath,
				[
					join(dirname(require.resolve("typescript/package.json")), "bin/tsc"),
					"-b",
				],
				{ cwd: repo.root, encoding: "utf-8" },
			);
		const passing = tscBuild();
		expect(passing.stdout + passing.stderr).toBe("");
		expect(passing.status).toBe(0);

		// Without the condition, TypeScript looks for dist/, which isn't built.
		const tsconfig = repo.readJson<{ compilerOptions: object }>(
			"apps/website/tsconfig.json",
		);
		repo.write({
			"apps/website/tsconfig.json": {
				...tsconfig,
				compilerOptions: { ...tsconfig.compilerOptions, customConditions: [] },
			},
		});
		const failing = tscBuild();
		expect(failing.status).not.toBe(0);
		expect(failing.stdout).toContain("@x/seaq/github");
	});

	test("an export without the source condition stops the run, and nothing is written", async () => {
		const repo = libraryRepo(
			{},
			{
				"packages/core/package.json": {
					name: "@x/seaq",
					exports: {
						".": { [SOURCE]: "./src/index.ts", default: "./dist/index.js" },
						"./github": {
							types: "./dist/github.d.ts",
							default: "./dist/github.js",
						},
					},
				},
			},
		);
		const before = contents(repo, ["apps/website/tsconfig.json"]);

		for (const args of [[], ["--check"]]) {
			const { code, output } = await run(repo, args);
			expect(code).toBe(1);
			expect(output).toContain(
				`@x/seaq: exports["./github"] has no "${SOURCE}" condition naming its source`,
			);
		}
		expect(contents(repo, ["apps/website/tsconfig.json"])).toEqual(before);
	});

	test("a nested tsconfig importing it without customConditions stops the run", async () => {
		const repo = libraryRepo(
			{},
			{
				"apps/website/tsconfig.json": {
					files: [],
					references: [{ path: "./tsconfig.app.json" }],
				},
				"apps/website/tsconfig.app.json": {
					compilerOptions: { module: "nodenext", noEmit: true },
					include: ["src"],
				},
			},
		);
		const { code, output } = await run(repo, []);
		expect(code).toBe(1);
		expect(output).toContain(
			`doesn't include it. serenity-now only writes a project's tsconfig.json`,
		);
		expect(output).toContain("apps/website/tsconfig.app.json");
	});

	test("a published package can't depend on a private one, in sync or --check", async () => {
		const repo = libraryRepo(
			{},
			{
				"packages/core/src/data.ts":
					'import { contacts } from "@x/test-data";\nexport const all = contacts;\n',
			},
		);
		for (const args of [[], ["--check"]]) {
			const { code, output } = await run(repo, args);
			expect(code).toBe(1);
			expect(output).toContain(
				"@x/seaq depends on @x/test-data, which is private, so installing @x/seaq from npm will fail. Bundle @x/test-data into @x/seaq and move it to devDependencies, or publish it.",
			);
		}

		// Bundled: listed in devDependencies, it stays there.
		repo.write({
			"packages/core/package.json": {
				...repo.readJson<object>("packages/core/package.json"),
				devDependencies: { "@x/test-data": "workspace:*" },
			},
		});
		expect((await run(repo, [])).code).toBe(0);
		expect(
			repo.readJson<Record<string, unknown>>("packages/core/package.json")
				.dependencies,
		).toBeUndefined();
	});

	test("--check fails when the solution tsconfig is missing a project", async () => {
		const repo = libraryRepo();
		await run(repo, []);
		repo.write({
			"tsconfig.json":
				'{\n\t"files": [],\n\t"references": [{ "path": "apps/website" }, { "path": "packages/core" }]\n}\n',
		});

		const { code, output } = await run(repo, ["--check"]);

		expect(code).toBe(1);
		expect(output).toContain("solution: tsconfig.json");
		expect(output).toContain('  + reference "packages/test-data"');
	});

	test("health doesn't count a test-only dependency as a diamond", async () => {
		const repo = libraryRepo();
		await run(repo, []);
		const { output } = await run(repo, ["health"]);
		expect(output).toContain("✓ No diamond dependencies");
	});

	test("detect-unused-exports leaves a published package's public API alone", async () => {
		const repo = libraryRepo();
		const { code, output } = await run(repo, ["detect-unused-exports"]);
		expect(code).toBe(0);
		expect(output).toContain(
			"Published: its 2 exports are its public API, so none are reported as unused",
		);
		expect(output).not.toContain("SeaqOptions");
	});

	test.skipIf(process.platform === "win32")(
		"formatCommand runs on the files sync changed, and sync says so",
		async () => {
			const repo = libraryRepo({
				formatCommand: 'printf "%s\\n" > formatted.txt',
			});
			const { code, output } = await run(repo, []);
			expect(code).toBe(0);
			expect(repo.read("formatted.txt").trim().split("\n")).toEqual([
				"apps/website/package.json",
				"apps/website/tsconfig.json",
				"packages/core/package.json",
				"packages/core/tsconfig.json",
				"tsconfig.json",
			]);
			expect(output).toContain(
				`→ Formatted 5 file(s) with printf "%s\\n" > formatted.txt`,
			);
		},
	);
});

describe("ignoreImports", () => {
	test("leaves an ignored import's dependency, paths and reference alone", async () => {
		const declared = {
			"apps/web/package.json": {
				name: "web",
				dependencies: { "@x/ui": "workspace:*" },
			},
			"apps/web/tsconfig.json": {
				compilerOptions: {
					paths: {
						"@x/ui": ["../../packages/ui/src/index.ts"],
						"@x/ui/*": ["../../packages/ui/src/*"],
					},
				},
				references: [{ path: "../../packages/ui" }],
			},
			"apps/web/src/index.ts":
				'import { Button } from "@x/ui";\nconsole.log(Button);\n',
		};
		const repo = repoWith({ ...UI, ...declared }, { ignoreImports: ["@x/ui"] });
		const before = contents(repo, [
			"apps/web/package.json",
			"apps/web/tsconfig.json",
		]);

		expect((await run(repo, [])).code).toBe(0);

		expect(
			contents(repo, ["apps/web/package.json", "apps/web/tsconfig.json"]),
		).toEqual(before);
	});
});

describe("coupling between workspace projects", () => {
	test("a relative import into another workspace project stops sync and --check, with the fix", async () => {
		const repo = repoWith({
			...UI,
			"docs/guide.md": "# Guide\n",
			...app(
				"web",
				"web",
				[
					'import { Button } from "../../../packages/ui/src/index";',
					'import readme from "../../../packages/ui/README.md?raw";',
					'import * as ui from "../../../packages/ui";',
					'import guide from "../../../docs/guide.md?raw";',
					'import { local } from "./local";',
					"export { Button, readme, ui, guide, local };",
				].join("\n"),
			),
			"apps/web/src/local.ts": "export const local = 1;\n",
		});
		const before = contents(repo, ["apps/web/package.json"]);

		for (const args of [[], ["--check"]]) {
			const { code, output } = await run(repo, args);
			expect(code).toBe(1);
			expect(output).toContain(
				"These imports reach into another workspace project by relative path. Import the package by name instead, and export the file from its package.json if it isn't exported yet",
			);
			expect(output).toContain(
				'apps/web/src/index.ts imports "../../../packages/ui/src/index", a file of @x/ui',
			);
			expect(output).toContain(
				'apps/web/src/index.ts imports "../../../packages/ui/README.md?raw", a file of @x/ui',
			);
			expect(output).toContain(
				'apps/web/src/index.ts imports "../../../packages/ui", a file of @x/ui',
			);
			expect(output).not.toContain("docs/guide.md");
			expect(output).not.toContain("./local");
		}
		expect(contents(repo, ["apps/web/package.json"])).toEqual(before);
	});

	test("a tsconfig the root tsconfig references inside a project is scanned, and kept in the root", async () => {
		const root =
			'{\n\t"files": [],\n\t"references": [\n\t\t{ "path": "apps/web/tsconfig.e2e.json" },\n\t\t{ "path": "apps/web" },\n\t\t{ "path": "packages/ui" }\n\t]\n}\n';
		const repo = repoWith({
			...UI,
			"tsconfig.json": root,
			...app("web", "web", "export const web = 1;\n"),
			"apps/web/tsconfig.json": { include: ["src"] },
			"apps/web/tsconfig.e2e.json": { include: ["e2e"] },
			"apps/web/e2e/app.ts":
				'import { Button } from "@x/ui";\nexport { Button };\n',
		});

		const { code, output } = await run(repo, []);

		expect(code).toBe(0);
		expect(output).not.toContain("isn't scanned");
		expect(repo.readJson("apps/web/package.json").dependencies).toEqual({
			"@x/ui": "workspace:*",
		});
		expect(repo.read("tsconfig.json")).toBe(root);
	});

	test("a tsconfig.*.json nothing reaches is a warning; one that's extended or excluded isn't", async () => {
		const files = {
			...app("web", "web", "export const web = 1;\n"),
			"apps/web/tsconfig.json": {
				extends: "./tsconfig.base.json",
				include: ["src"],
			},
			"apps/web/tsconfig.base.json": { compilerOptions: { strict: true } },
			"apps/web/tsconfig.build.json": { include: ["src"] },
		};
		const warned = await run(repoWith(files), ["--check"]);
		expect(warned.output).toContain(
			"apps/web/tsconfig.build.json isn't scanned: neither web's tsconfig files nor the root tsconfig reference it. Reference it to scan its files, or list it in excludePatterns",
		);
		expect(warned.output).not.toContain("tsconfig.base.json");

		const excluded = await run(
			repoWith(files, { excludePatterns: ["tsconfig.build.json"] }),
			["--check"],
		);
		expect(excluded.output).not.toContain("isn't scanned");
	});

	test("a published package can export only subpaths, and non-code or built files need no source to exist", async () => {
		const SOURCE = "@billie-coop/source";
		const repo = repoWith(
			{
				"packages/docs/package.json": {
					name: "@x/docs",
					exports: {
						"./README.md": "./README.md",
						"./locale/*": "./locale/*",
						"./content": {
							[SOURCE]: "./src/content.ts",
							types: "./dist/content.d.ts",
							default: "./dist/content.js",
						},
						"./data/*": {
							[SOURCE]: {
								types: "./data/data.d.ts",
								default: "./data/*.js",
							},
							default: "./data/*.js",
						},
					},
				},
				"packages/docs/tsconfig.json": {
					compilerOptions: { composite: true },
					include: ["src"],
				},
				"packages/docs/README.md": "# Docs\n",
				"packages/docs/src/content.ts": "export const content = 1;\n",
				...app(
					"web",
					"web",
					'import { content } from "@x/docs/content";\nimport readme from "@x/docs/README.md?raw";\nimport en from "@x/docs/data/en";\nexport { content, readme, en };\n',
				),
			},
			{
				workspaceTypes: {
					"packages/*": { type: "shared-package", published: true },
					"apps/*": { type: "app" },
				},
			},
		);

		const { code, output } = await run(repo, []);

		expect(output).not.toContain("✗");
		expect(code).toBe(0);
		expect(repo.readJson("apps/web/package.json").dependencies).toEqual({
			"@x/docs": "workspace:*",
		});
		expect(repo.readJson("apps/web/tsconfig.json")).toEqual({
			compilerOptions: { customConditions: [SOURCE] },
			references: [{ path: "../../packages/docs" }],
		});
	});

	test("a code export without the source condition still stops the run", async () => {
		const repo = repoWith(
			{
				...sharedPackage("packages/lib", "@x/lib", "export const a = 1;\n", {
					exports: {
						".": {
							"@billie-coop/source": "./src/index.ts",
							default: "./dist/index.js",
						},
						"./data/*": "./data/*.js",
					},
				}),
			},
			{
				workspaceTypes: {
					"packages/*": { type: "shared-package", published: true },
					"apps/*": { type: "app" },
				},
			},
		);
		const { code, output } = await run(repo, ["--check"]);
		expect(code).toBe(1);
		expect(output).toContain(
			'@x/lib: exports["./data/*"] has no "@billie-coop/source" condition naming its source',
		);
	});

	test("a package with a bin isn't reported unused", async () => {
		const repo = repoWith({
			"packages/tool/package.json": { name: "@x/tool", bin: "./src/cli.ts" },
			"packages/tool/tsconfig.json": {
				compilerOptions: { composite: true },
				include: ["src"],
			},
			"packages/tool/src/cli.ts": "console.log(1);\n",
		});

		const health = await run(repo, ["health"]);
		expect(health.output).toContain("✓ Every shared package is used");

		const unused = await run(repo, ["detect-unused-exports"]);
		expect(unused.output).not.toContain("@x/tool");
	});
});
