import { describe, expect, test } from "vite-plus/test";
import {
	makeConfig,
	makeInventory,
	makeProject,
	makeResolvedProject,
	ROOT,
} from "../test_support/builders.js";
import {
	planPackageJson,
	planSolutionTsconfig,
	planTsconfig,
} from "./sync_plan.js";
import type { ProjectInfo, ResolvedProject } from "./types.js";

const app = makeProject("app", {
	relativeRoot: "apps/app",
	workspaceType: "app",
});
const ui = makeProject("@x/ui");
const utils = makeProject("@x/utils");
const old = makeProject("@x/old");
const inventory = makeInventory([app, ui, utils, old]);
const config = makeConfig();
const CONDITION = config.sourceCondition;
const APP_TSCONFIG = `${ROOT}/apps/app/tsconfig.json`;

function resolved(
	deps: ProjectInfo[],
	project: ProjectInfo = app,
): ResolvedProject {
	return makeResolvedProject(project, deps);
}

describe("planPackageJson", () => {
	test("adds imported workspace dependencies with the configured version", () => {
		const plan = planPackageJson(
			resolved([utils, ui]),
			{ name: "app" },
			inventory,
			config,
		);
		expect(plan.edits).toEqual([
			{
				path: ["dependencies", "@x/ui"],
				value: "workspace:*",
				sortedInsert: true,
			},
			{
				path: ["dependencies", "@x/utils"],
				value: "workspace:*",
				sortedInsert: true,
			},
		]);
		expect(plan.changes.map((c) => c.action)).toEqual(["add", "add"]);
	});

	test("removes workspace dependencies that aren't imported, keeps external ones", () => {
		const plan = planPackageJson(
			resolved([ui]),
			{
				name: "app",
				dependencies: {
					"@x/old": "workspace:*",
					"@x/ui": "workspace:*",
					react: "^19.0.0",
				},
			},
			inventory,
			config,
		);
		expect(plan.edits).toEqual([
			{ path: ["dependencies", "@x/old"], value: undefined },
		]);
		expect(plan.changes).toEqual([
			{
				action: "remove",
				description: 'dependencies["@x/old"] (not imported)',
			},
		]);
	});

	test("removes stale workspace dependencies declared without the workspace protocol", () => {
		const plan = planPackageJson(
			resolved([]),
			{ dependencies: { "@x/old": "*" } },
			inventory,
			config,
		);
		expect(plan.edits).toEqual([
			{ path: ["dependencies", "@x/old"], value: undefined },
		]);
	});

	test("updates a dependency declared with a different version", () => {
		const plan = planPackageJson(
			resolved([ui]),
			{ dependencies: { "@x/ui": "workspace:^" } },
			inventory,
			config,
		);
		expect(plan.edits).toEqual([
			{
				path: ["dependencies", "@x/ui"],
				value: "workspace:*",
				sortedInsert: true,
			},
		]);
		expect(plan.changes[0]?.action).toBe("update");
	});

	test("honors workspaceDependencyVersion", () => {
		const plan = planPackageJson(
			resolved([ui]),
			{ dependencies: { "@x/ui": "workspace:*" } },
			inventory,
			makeConfig({ workspaceDependencyVersion: "*" }),
		);
		expect(plan.edits).toEqual([
			{ path: ["dependencies", "@x/ui"], value: "*", sortedInsert: true },
		]);
	});

	test("devDependencies count as declared and are never removed", () => {
		const plan = planPackageJson(
			resolved([ui]),
			{
				devDependencies: {
					"@x/ui": "workspace:*",
					"@x/old": "workspace:*",
				},
			},
			inventory,
			config,
		);
		expect(plan.edits).toEqual([]);
		expect(plan.changes).toEqual([]);
	});

	test("devDependencies with another version are updated in place", () => {
		const plan = planPackageJson(
			resolved([ui]),
			{ devDependencies: { "@x/ui": "workspace:^" } },
			inventory,
			config,
		);
		expect(plan.edits).toEqual([
			{
				path: ["devDependencies", "@x/ui"],
				value: "workspace:*",
				sortedInsert: true,
			},
		]);
	});

	test("peerDependencies are left alone", () => {
		const plan = planPackageJson(
			resolved([ui]),
			{ peerDependencies: { "@x/ui": "^1.0.0", "@x/old": "^1.0.0" } },
			inventory,
			config,
		);
		expect(plan.edits).toEqual([]);
	});

	test("no edits when already in sync", () => {
		const plan = planPackageJson(
			resolved([ui]),
			{ name: "app", dependencies: { "@x/ui": "workspace:*", zod: "^3" } },
			inventory,
			config,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});

	test("applies the package.json template with {{projectDir}}", () => {
		const project = makeProject("app", {
			relativeRoot: "apps/app",
			workspaceType: "app",
			workspaceConfig: {
				packageJsonTemplate: {
					private: true,
					scripts: { build: "tsc -b {{projectDir}}" },
				},
			},
		});
		const plan = planPackageJson(
			resolved([], project),
			{ name: "app", private: true, scripts: { test: "vitest" } },
			inventory,
			config,
		);
		expect(plan.edits).toEqual([
			{ path: ["scripts", "build"], value: "tsc -b app" },
		]);
		expect(plan.changes[0]?.action).toBe("add");
		expect(plan.changes[0]?.description).toContain("(template)");
	});

	test("template arrays and scalars replace existing values", () => {
		const project = makeProject("app", {
			relativeRoot: "apps/app",
			workspaceConfig: {
				packageJsonTemplate: { files: ["dist"], private: true },
			},
		});
		const plan = planPackageJson(
			resolved([], project),
			{ files: ["src", "dist"], private: false },
			inventory,
			config,
		);
		expect(plan.edits).toEqual([
			{ path: ["files"], value: ["dist"] },
			{ path: ["private"], value: true },
		]);
		expect(plan.changes.map((c) => c.action)).toEqual(["update", "update"]);
	});
});

describe("planPackageJson: published packages and test-only imports", () => {
	const lib = makeProject("@x/lib", { workspaceConfig: { published: true } });
	const testData = makeProject("@x/test-data");
	const inv = makeInventory([lib, testData, ui]);

	/** `lib` importing `testData` from test files only, and `ui` from its source. */
	function libImporting(published = true): ResolvedProject {
		const project = makeProject("@x/lib", { workspaceConfig: { published } });
		const result = makeResolvedProject(project, [testData, ui]);
		const dep = result.dependencies["@x/test-data"];
		if (dep) dep.devOnly = true;
		return result;
	}

	test("a published package's test-only imports go in devDependencies", () => {
		const plan = planPackageJson(libImporting(), {}, inv, config);
		expect(plan.changes).toEqual([
			{
				action: "add",
				description: 'devDependencies["@x/test-data"] = "workspace:*"',
			},
			{ action: "add", description: 'dependencies["@x/ui"] = "workspace:*"' },
		]);
	});

	test("they move out of dependencies", () => {
		const plan = planPackageJson(
			libImporting(),
			{
				dependencies: { "@x/test-data": "workspace:*", "@x/ui": "workspace:*" },
			},
			inv,
			config,
		);
		expect(plan.edits).toEqual([
			{ path: ["dependencies", "@x/test-data"], value: undefined },
			{
				path: ["devDependencies", "@x/test-data"],
				value: "workspace:*",
				sortedInsert: true,
			},
		]);
		expect(plan.changes[0]?.description).toBe(
			'dependencies["@x/test-data"] (only test files import it)',
		);
	});

	test("a package that isn't published keeps them in dependencies", () => {
		const plan = planPackageJson(libImporting(false), {}, inv, config);
		expect(plan.edits.map((e) => e.path)).toEqual([
			["dependencies", "@x/test-data"],
			["dependencies", "@x/ui"],
		]);
	});
});

describe("planPackageJson: ignored imports", () => {
	test("leaves the dependency of a package imported only through ignored specifiers", () => {
		const plan = planPackageJson(
			makeResolvedProject(app, [], { ignored: ["@x/old"] }),
			{ dependencies: { "@x/old": "workspace:*" } },
			inventory,
			config,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});
});

describe("planTsconfig", () => {
	test("adds paths and references for workspace dependencies", () => {
		const plan = planTsconfig(
			resolved([ui]),
			{},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan.edits).toEqual([
			{
				path: ["compilerOptions", "paths", "@x/ui"],
				value: ["../../packages/ui/src/index.ts"],
				sortedInsert: true,
			},
			{
				path: ["compilerOptions", "paths", "@x/ui/*"],
				value: ["../../packages/ui/src/*"],
				sortedInsert: true,
			},
			{ path: ["references"], value: [{ path: "../../packages/ui" }] },
		]);
		expect(plan.changes.map((c) => c.action)).toEqual(["add", "add", "add"]);
	});

	test("wildcard path follows the entry point's directory", () => {
		const project = resolved([ui]);
		const dep = project.dependencies["@x/ui"];
		if (dep) dep.entryPoint = "index.ts";
		const plan = planTsconfig(project, {}, APP_TSCONFIG, inventory, CONDITION);
		expect(plan.edits.slice(0, 2).map((e) => e.value)).toEqual([
			["../../packages/ui/index.ts"],
			["../../packages/ui/*"],
		]);
	});

	test("removes workspace paths that aren't imported and keeps others", () => {
		const plan = planTsconfig(
			resolved([ui]),
			{
				compilerOptions: {
					paths: {
						"@x/ui": ["../../packages/ui/src/index.ts"],
						"@x/ui/*": ["../../packages/ui/src/*"],
						"@x/old": ["../../packages/old/src/index.ts"],
						"@x/old/*": ["../../packages/old/src/*"],
						"~/*": ["./src/*"],
					},
				},
				references: [{ path: "../../packages/ui" }],
			},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan.edits).toEqual([
			{ path: ["compilerOptions", "paths", "@x/old"], value: undefined },
			{ path: ["compilerOptions", "paths", "@x/old/*"], value: undefined },
		]);
	});

	test("keeps non-workspace references first and sorts workspace references", () => {
		const plan = planTsconfig(
			resolved([utils, ui]),
			{
				compilerOptions: {
					paths: {
						"@x/ui": ["../../packages/ui/src/index.ts"],
						"@x/ui/*": ["../../packages/ui/src/*"],
						"@x/utils": ["../../packages/utils/src/index.ts"],
						"@x/utils/*": ["../../packages/utils/src/*"],
					},
				},
				references: [
					{ path: "../../packages/utils" },
					{ path: "./tsconfig.app.json" },
					{ path: "../../packages/old" },
					{ path: "./tsconfig.node.json" },
				],
			},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan.edits).toEqual([
			{
				path: ["references"],
				value: [
					{ path: "./tsconfig.app.json" },
					{ path: "./tsconfig.node.json" },
					{ path: "../../packages/ui" },
					{ path: "../../packages/utils" },
				],
			},
		]);
		expect(plan.changes).toEqual([
			{
				action: "remove",
				description: 'reference "../../packages/old" (not imported)',
			},
			{ action: "add", description: 'reference "../../packages/ui"' },
		]);
	});

	test("recognizes a reference that points at the dependency's tsconfig.json", () => {
		const plan = planTsconfig(
			resolved([ui]),
			{
				compilerOptions: {
					paths: {
						"@x/ui": ["../../packages/ui/src/index.ts"],
						"@x/ui/*": ["../../packages/ui/src/*"],
					},
				},
				references: [{ path: "../../packages/ui/tsconfig.json" }],
			},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});

	test("dependencies without a tsconfig get paths but no reference", () => {
		const jsOnly = makeProject("@x/js", { tsconfigPath: undefined });
		const plan = planTsconfig(
			resolved([jsOnly]),
			{},
			APP_TSCONFIG,
			makeInventory([app, jsOnly]),
			CONDITION,
		);
		expect(plan.edits.map((e) => e.path)).toEqual([
			["compilerOptions", "paths", "@x/js"],
			["compilerOptions", "paths", "@x/js/*"],
		]);
	});

	test("doesn't add an empty references array when there's nothing to reference", () => {
		const plan = planTsconfig(
			resolved([]),
			{ compilerOptions: { strict: true } },
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});

	test("removes the last workspace reference, leaving an empty array", () => {
		const plan = planTsconfig(
			resolved([]),
			{ references: [{ path: "../../packages/old" }] },
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan.edits).toEqual([{ path: ["references"], value: [] }]);
	});

	test("applies the tsconfig template, merging objects", () => {
		const project = makeProject("app", {
			relativeRoot: "apps/app",
			workspaceConfig: {
				tsconfigTemplate: {
					extends: "../../tsconfig.base.json",
					compilerOptions: { outDir: "../../dist/{{projectDir}}" },
				},
			},
		});
		const plan = planTsconfig(
			resolved([], project),
			{ compilerOptions: { strict: true } },
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan.edits).toEqual([
			{ path: ["extends"], value: "../../tsconfig.base.json" },
			{ path: ["compilerOptions", "outDir"], value: "../../dist/app" },
		]);
	});

	test("no edits when in sync", () => {
		const plan = planTsconfig(
			resolved([ui]),
			{
				compilerOptions: {
					paths: {
						"@x/ui": ["../../packages/ui/src/index.ts"],
						"@x/ui/*": ["../../packages/ui/src/*"],
					},
				},
				references: [{ path: "../../packages/ui" }],
			},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});
});

describe("planTsconfig: subpaths", () => {
	const sub = (subpath: string, ...targets: string[]) => ({
		subpath,
		targets,
	});

	function importing(dep: ProjectInfo, subpaths: ReturnType<typeof sub>[]) {
		const result = makeResolvedProject(app, [dep]);
		const resolvedDep = result.dependencies[dep.id];
		if (resolvedDep) resolvedDep.subpaths = subpaths;
		return result;
	}

	test("any other package keeps its wildcard, plus the exact subpaths it wouldn't find", () => {
		const data = makeProject("@x/data");
		const plan = planTsconfig(
			importing(data, [
				sub("books.json", "data/books.json"),
				sub("testAccounts", "src/auth/testAccounts.ts"),
				// `@x/data/*` already finds these.
				sub("routes", "src/routes.ts"),
				sub("web", "src/web/index.tsx"),
				sub("styles.css", "src/styles.css"),
				sub("src/*", "src/*"),
			]),
			{
				compilerOptions: {
					paths: { "@x/data/custom": ["../../packages/data/custom.ts"] },
				},
			},
			APP_TSCONFIG,
			makeInventory([app, data]),
			CONDITION,
		);
		expect(plan.edits.map((e) => e.path[2])).toEqual([
			"@x/data",
			"@x/data/*",
			"@x/data/books.json",
			"@x/data/testAccounts",
			undefined, // references
		]);
		expect(plan.edits.slice(0, 3)).toEqual([
			{
				path: ["compilerOptions", "paths", "@x/data"],
				value: ["../../packages/data/src/index.ts"],
				sortedInsert: true,
			},
			{
				path: ["compilerOptions", "paths", "@x/data/*"],
				value: ["../../packages/data/src/*"],
				sortedInsert: true,
			},
			{
				path: ["compilerOptions", "paths", "@x/data/books.json"],
				value: ["../../packages/data/data/books.json"],
				sortedInsert: true,
			},
		]);
		// Its own paths under the package name are kept.
		expect(plan.edits.map((e) => e.path)).not.toContainEqual([
			"compilerOptions",
			"paths",
			"@x/data/custom",
		]);
	});

	test("removes every path of a package that isn't imported", () => {
		const plan = planTsconfig(
			resolved([]),
			{
				compilerOptions: {
					paths: {
						"@x/old": ["../../packages/old/src/index.ts"],
						"@x/old/books.json": ["../../packages/old/data/books.json"],
					},
				},
			},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan.edits.map((e) => e.path)).toEqual([
			["compilerOptions", "paths", "@x/old"],
			["compilerOptions", "paths", "@x/old/books.json"],
		]);
	});
});

describe("planTsconfig: the source condition", () => {
	const lib = makeProject("@x/lib", { workspaceConfig: { published: true } });
	const libInventory = makeInventory([app, lib]);

	function importingLib(customConditions?: string[]): ResolvedProject {
		const result = makeResolvedProject(
			app,
			[lib],
			customConditions ? { customConditions } : {},
		);
		const dep = result.dependencies[lib.id];
		if (dep) dep.viaCondition = true;
		return result;
	}

	test("a package found through the condition gets customConditions and a reference, and its paths are removed", () => {
		const plan = planTsconfig(
			importingLib([]),
			{
				compilerOptions: {
					paths: {
						"@x/lib": ["../../packages/lib/src/index.ts"],
						"@x/lib/github": ["../../packages/lib/src/github/index.ts"],
					},
				},
			},
			APP_TSCONFIG,
			libInventory,
			CONDITION,
		);
		expect(plan.changes).toEqual([
			{
				action: "remove",
				description: `paths["@x/lib"] (found through the "${CONDITION}" condition)`,
			},
			{
				action: "remove",
				description: `paths["@x/lib/github"] (found through the "${CONDITION}" condition)`,
			},
			{
				action: "add",
				description: `compilerOptions.customConditions = ["${CONDITION}"]`,
			},
			{ action: "add", description: 'reference "../../packages/lib"' },
		]);
		expect(plan.edits).toContainEqual({
			path: ["compilerOptions", "customConditions"],
			value: [CONDITION],
		});
	});

	test("nothing to add when customConditions is inherited through extends", () => {
		const plan = planTsconfig(
			importingLib([CONDITION]),
			{ references: [{ path: "../../packages/lib" }] },
			APP_TSCONFIG,
			libInventory,
			CONDITION,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});

	test("the condition is added to the conditions already in effect", () => {
		const own = planTsconfig(
			importingLib(["node"]),
			{
				compilerOptions: { customConditions: ["node"] },
				references: [{ path: "../../packages/lib" }],
			},
			APP_TSCONFIG,
			libInventory,
			CONDITION,
		);
		expect(own.changes).toEqual([
			{
				action: "update",
				description: `compilerOptions.customConditions = ["node","${CONDITION}"]`,
			},
		]);
		const inherited = planTsconfig(
			importingLib(["worker"]),
			{ references: [{ path: "../../packages/lib" }] },
			APP_TSCONFIG,
			libInventory,
			CONDITION,
		);
		expect(inherited.edits).toEqual([
			{
				path: ["compilerOptions", "customConditions"],
				value: ["worker", CONDITION],
			},
		]);
	});

	test("no customConditions without a dependency found through the condition", () => {
		const plan = planTsconfig(
			makeResolvedProject(app, [ui]),
			{},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan.edits.map((e) => e.path)).not.toContainEqual([
			"compilerOptions",
			"customConditions",
		]);
	});
});

describe("planTsconfig: ignored imports", () => {
	test("leaves the paths and reference of a package imported only through ignored specifiers", () => {
		const plan = planTsconfig(
			makeResolvedProject(app, [ui], { ignored: ["@x/old"] }),
			{
				compilerOptions: {
					paths: {
						"@x/old": ["../../packages/old/src/index.ts"],
						"@x/old/*": ["../../packages/old/src/*"],
						"@x/ui": ["../../packages/ui/src/index.ts"],
						"@x/ui/*": ["../../packages/ui/src/*"],
					},
				},
				references: [
					{ path: "../../packages/old" },
					{ path: "../../packages/ui" },
				],
			},
			APP_TSCONFIG,
			inventory,
			CONDITION,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});
});

describe("planSolutionTsconfig", () => {
	const ROOT_TSCONFIG = `${ROOT}/tsconfig.json`;
	const jsOnly = makeProject("@x/js", { tsconfigPath: undefined });
	const inv = makeInventory([app, ui, utils, jsOnly]);

	test("adds every workspace project with a tsconfig.json, keeping the order and other references", () => {
		const plan = planSolutionTsconfig(
			{
				files: [],
				references: [
					{ path: "./packages/utils" },
					{ path: "tools/scripts" },
					{ path: "packages/js" },
				],
			},
			ROOT_TSCONFIG,
			inv,
		);
		expect(plan.edits).toEqual([
			{
				path: ["references"],
				value: [
					{ path: "./packages/utils" },
					{ path: "tools/scripts" },
					{ path: "apps/app" },
					{ path: "packages/ui" },
				],
			},
		]);
		expect(plan.changes).toEqual([
			{
				action: "remove",
				description: 'reference "packages/js" (@x/js has no tsconfig.json)',
			},
			{ action: "add", description: 'reference "apps/app"' },
			{ action: "add", description: 'reference "packages/ui"' },
		]);
	});

	test("no edits when every project is listed", () => {
		const plan = planSolutionTsconfig(
			{
				references: [
					{ path: "packages/ui/tsconfig.json" },
					{ path: "apps/app" },
					{ path: "packages/utils" },
				],
			},
			ROOT_TSCONFIG,
			inv,
		);
		expect(plan).toEqual({ edits: [], changes: [] });
	});
});
