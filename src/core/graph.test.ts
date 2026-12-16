import { Effect } from "effect";
import { describe, expect, test } from "vite-plus/test";
import {
	makeAnalysis,
	makeConfig,
	makeImport,
	makeInventory,
	makeProject,
} from "../test_support/builders.js";
import { ConfigurationError } from "./errors.js";
import { resolveGraph as resolveGraphEffect } from "./graph.js";

/** Runs resolveGraph, throwing its ConfigurationError. */
const resolveGraph = (...args: Parameters<typeof resolveGraphEffect>) =>
	Effect.runSync(resolveGraphEffect(...args));

const deps = (graph: ReturnType<typeof resolveGraph>, id: string) =>
	Object.keys(graph.projects[id]?.dependencies ?? {}).sort();

describe("resolveGraph", () => {
	test("builds dependencies from imports with entry points and source files", () => {
		const inventory = makeInventory([
			makeProject("app", { relativeRoot: "apps/app", workspaceType: "app" }),
			makeProject("@x/ui"),
		]);
		const analysis = makeAnalysis(inventory, {
			app: [
				makeImport("@x/ui", { sourceFile: "src/a.ts" }),
				makeImport("@x/ui", { sourceFile: "src/b.ts" }),
				makeImport("@x/ui", { sourceFile: "src/a.ts" }),
			],
		});
		analysis.entryPoints["@x/ui"] = { status: "resolved", path: "lib/main.ts" };

		const graph = resolveGraph(inventory, analysis, makeConfig());

		const dep = graph.projects.app?.dependencies["@x/ui"];
		expect(dep?.reason).toBe("import");
		expect(dep?.entryPoint).toBe("lib/main.ts");
		expect(dep?.sourceFiles).toEqual(["src/a.ts", "src/b.ts"]);
		expect(dep?.dependency.id).toBe("@x/ui");
		expect(graph.projects.app?.scanned).toBe(true);
	});

	test("a dependency is dev-only when every import of it is in a test file", () => {
		const inventory = makeInventory([
			makeProject("lib"),
			makeProject("data"),
			makeProject("ui"),
			makeProject("utils"),
		]);
		const graph = resolveGraph(
			inventory,
			makeAnalysis(inventory, {
				lib: [
					makeImport("data", { sourceFile: "test/a.ts", inTestFile: true }),
					makeImport("ui", { sourceFile: "test/b.ts", inTestFile: true }),
					makeImport("ui", { sourceFile: "src/index.ts" }),
					makeImport("utils", { sourceFile: "test/c.ts", inTestFile: true }),
				],
			}),
			makeConfig({ defaultDependencies: ["utils"] }),
		);
		const lib = graph.projects.lib?.dependencies;
		expect(lib?.data?.devOnly).toBe(true);
		expect(lib?.ui?.devOnly).toBe(false);
		// A default dependency is a runtime one.
		expect(lib?.utils?.devOnly).toBe(false);
	});

	test("passes on packages imported only through ignored specifiers, and their subpaths", () => {
		const inventory = makeInventory([
			makeProject("app"),
			makeProject("lib"),
			makeProject("other"),
		]);
		const analysis = makeAnalysis(
			inventory,
			{ app: ["other"] },
			{ subpaths: { other: [{ subpath: "x", targets: ["src/x.ts"] }] } },
		);
		const app = analysis.projects.app;
		if (app?.status === "scanned") app.ignoredDependencies = ["lib"];
		const graph = resolveGraph(inventory, analysis, makeConfig());
		expect(graph.projects.app?.ignored).toEqual(["lib"]);
		expect(deps(graph, "app")).toEqual(["other"]);
		expect(graph.projects.app?.dependencies.other?.subpaths).toEqual([
			{ subpath: "x", targets: ["src/x.ts"] },
		]);
	});

	test("adds defaultDependencies to every project except itself", () => {
		const inventory = makeInventory([
			makeProject("a"),
			makeProject("b"),
			makeProject("utils"),
		]);
		const graph = resolveGraph(
			inventory,
			makeAnalysis(inventory, { a: ["b"] }),
			makeConfig({ defaultDependencies: ["utils"] }),
		);

		expect(deps(graph, "a")).toEqual(["b", "utils"]);
		expect(deps(graph, "b")).toEqual(["utils"]);
		expect(deps(graph, "utils")).toEqual([]);
		expect(graph.projects.b?.dependencies.utils?.reason).toBe("default");
		expect(graph.projects.b?.dependencies.utils?.sourceFiles).toEqual([]);
	});

	test("an import that is also a default dependency keeps the import reason", () => {
		const inventory = makeInventory([makeProject("a"), makeProject("utils")]);
		const graph = resolveGraph(
			inventory,
			makeAnalysis(inventory, { a: ["utils"] }),
			makeConfig({ defaultDependencies: ["utils"] }),
		);
		expect(graph.projects.a?.dependencies.utils?.reason).toBe("import");
	});

	test("skips self-imports", () => {
		const inventory = makeInventory([makeProject("a")]);
		const graph = resolveGraph(
			inventory,
			makeAnalysis(inventory, { a: ["a"] }),
			makeConfig(),
		);
		expect(deps(graph, "a")).toEqual([]);
		expect(graph.cycles).toEqual([]);
	});

	test("unscanned projects are marked and get no dependencies", () => {
		const inventory = makeInventory([makeProject("a"), makeProject("b")]);
		const analysis = makeAnalysis(
			inventory,
			{},
			{
				projects: { a: { status: "skipped", reason: "no tsconfig.json" } },
			},
		);
		const graph = resolveGraph(
			inventory,
			analysis,
			makeConfig({ defaultDependencies: ["b"] }),
		);
		expect(graph.projects.a?.scanned).toBe(false);
		expect(deps(graph, "a")).toEqual([]);
		expect(graph.projects.b?.scanned).toBe(true);
	});

	test("throws listing every used dependency whose entry point is unresolved", () => {
		const inventory = makeInventory([
			makeProject("a"),
			makeProject("b"),
			makeProject("c"),
			makeProject("unused"),
		]);
		const analysis = makeAnalysis(
			inventory,
			{ a: ["b", "c"] },
			{
				entryPoints: {
					b: { status: "unresolved", reason: "no exports" },
					c: { status: "unresolved", reason: "missing file" },
					unused: { status: "unresolved", reason: "irrelevant" },
				},
			},
		);

		let error: unknown;
		try {
			resolveGraph(inventory, analysis, makeConfig());
		} catch (e) {
			error = e;
		}
		expect(error).toBeInstanceOf(ConfigurationError);
		const problems = (error as ConfigurationError).problems;
		expect(problems).toEqual(["b: no exports", "c: missing file"]);
	});

	test("throws when a dependency with a tsconfig is not composite", () => {
		const inventory = makeInventory([makeProject("a"), makeProject("b")]);
		const analysis = makeAnalysis(
			inventory,
			{ a: ["b"] },
			{ composite: { b: false } },
		);
		let error: unknown;
		try {
			resolveGraph(inventory, analysis, makeConfig());
		} catch (e) {
			error = e;
		}
		expect(error).toBeInstanceOf(ConfigurationError);
		expect((error as Error).message).toContain(
			"Cannot reference these workspace dependencies",
		);
		expect((error as ConfigurationError).problems).toHaveLength(1);
		expect((error as ConfigurationError).problems[0]).toMatch(/^b: /);
		expect((error as ConfigurationError).problems[0]).toMatch(/composite/);
	});

	test("reports unresolved entry points and non-composite dependencies together", () => {
		const inventory = makeInventory([
			makeProject("a"),
			makeProject("b"),
			makeProject("c"),
		]);
		const analysis = makeAnalysis(
			inventory,
			{ a: ["b", "c"] },
			{
				entryPoints: { b: { status: "unresolved", reason: "no exports" } },
				composite: { c: false },
			},
		);
		let error: unknown;
		try {
			resolveGraph(inventory, analysis, makeConfig());
		} catch (e) {
			error = e;
		}
		const problems = (error as ConfigurationError).problems;
		expect(problems).toHaveLength(2);
		expect(problems.some((p) => p === "b: no exports")).toBe(true);
		expect(problems.some((p) => p.startsWith("c: "))).toBe(true);
	});

	test("non-composite projects nobody depends on are fine", () => {
		const inventory = makeInventory([makeProject("a"), makeProject("b")]);
		const analysis = makeAnalysis(inventory, {}, { composite: { b: false } });
		expect(() => resolveGraph(inventory, analysis, makeConfig())).not.toThrow();
	});

	test("a dependency without a tsconfig (requiresTsconfig false) is allowed", () => {
		const inventory = makeInventory([
			makeProject("a"),
			makeProject("js", {
				tsconfigPath: undefined,
				workspaceConfig: { requiresTsconfig: false },
			}),
		]);
		const analysis = makeAnalysis(
			inventory,
			{ a: ["js"] },
			{ composite: { js: false } },
		);
		const graph = resolveGraph(inventory, analysis, makeConfig());
		expect(deps(graph, "a")).toEqual(["js"]);
	});

	test("unresolved entry points of unused packages are fine", () => {
		const inventory = makeInventory([makeProject("a"), makeProject("b")]);
		const analysis = makeAnalysis(
			inventory,
			{},
			{ entryPoints: { b: { status: "unresolved", reason: "none" } } },
		);
		expect(() => resolveGraph(inventory, analysis, makeConfig())).not.toThrow();
	});

	test("throws when a defaultDependency is not a workspace package", () => {
		const inventory = makeInventory([makeProject("a")]);
		expect(() =>
			resolveGraph(
				inventory,
				makeAnalysis(inventory),
				makeConfig({ defaultDependencies: ["lodash"] }),
			),
		).toThrow(/defaultDependencies contains "lodash"/);
	});

	test("ignores imports of packages that aren't in the inventory", () => {
		const inventory = makeInventory([makeProject("a")]);
		const graph = resolveGraph(
			inventory,
			makeAnalysis(inventory, { a: ["ghost"] }),
			makeConfig(),
		);
		expect(deps(graph, "a")).toEqual([]);
	});

	describe("the source condition", () => {
		const CONDITION = "@billie-coop/source";
		const app = makeProject("app", {
			relativeRoot: "apps/app",
			workspaceType: "app",
		});
		const lib = makeProject("@x/lib", { workspaceConfig: { published: true } });
		const inventory = makeInventory([app, lib]);
		const NESTED = "/repo/apps/app/tsconfig.app.json";

		const analysisWith = (customConditions: Record<string, string[]>) =>
			makeAnalysis(
				inventory,
				{ app: [makeImport("@x/lib", { configPath: NESTED })] },
				{ conditionPackages: { "@x/lib": true }, customConditions },
			);

		test("marks a dependency found through the condition, and passes on the tsconfig's customConditions", () => {
			const graph = resolveGraph(
				inventory,
				makeAnalysis(
					inventory,
					{ app: ["@x/lib"] },
					{
						conditionPackages: { "@x/lib": true },
						customConditions: { [app.tsconfigPath as string]: ["node"] },
					},
				),
				makeConfig(),
			);
			expect(graph.projects.app?.dependencies["@x/lib"]?.viaCondition).toBe(
				true,
			);
			expect(graph.projects.app?.customConditions).toEqual(["node"]);
		});

		test("a nested tsconfig that imports it must include the condition", () => {
			expect(() =>
				resolveGraph(inventory, analysisWith({ [NESTED]: [] }), makeConfig()),
			).toThrow(NESTED);
			expect(() =>
				resolveGraph(
					inventory,
					analysisWith({ [NESTED]: [CONDITION] }),
					makeConfig(),
				),
			).not.toThrow();
		});
	});

	describe("published packages and private dependencies", () => {
		const lib = makeProject("@x/lib", { workspaceConfig: { published: true } });
		const data = makeProject("@x/data", { isPrivate: true });
		const message =
			"@x/lib depends on @x/data, which is private, so installing @x/lib from npm will fail. Bundle @x/data into @x/lib and move it to devDependencies, or publish it.";

		test("a runtime import of a private package fails", () => {
			const inventory = makeInventory([lib, data]);
			expect(() =>
				resolveGraph(
					inventory,
					makeAnalysis(inventory, { "@x/lib": ["@x/data"] }),
					makeConfig(),
				),
			).toThrow(message);
		});

		test("a test-only import, or one listed in devDependencies or peerDependencies, is fine", () => {
			const testOnly = makeInventory([lib, data]);
			expect(() =>
				resolveGraph(
					testOnly,
					makeAnalysis(testOnly, {
						"@x/lib": [makeImport("@x/data", { inTestFile: true })],
					}),
					makeConfig(),
				),
			).not.toThrow();
			for (const field of ["devDependencies", "peerDependencies"]) {
				const listed = makeProject("@x/lib", {
					workspaceConfig: { published: true },
					packageJson: {
						name: "@x/lib",
						[field]: { "@x/data": "workspace:*" },
					},
				});
				const inventory = makeInventory([listed, data]);
				expect(() =>
					resolveGraph(
						inventory,
						makeAnalysis(inventory, { "@x/lib": ["@x/data"] }),
						makeConfig(),
					),
				).not.toThrow();
			}
		});

		test("an unpublished package may depend on a private one", () => {
			const internal = makeProject("@x/internal");
			const inventory = makeInventory([internal, data]);
			expect(() =>
				resolveGraph(
					inventory,
					makeAnalysis(inventory, { "@x/internal": ["@x/data"] }),
					makeConfig(),
				),
			).not.toThrow();
		});
	});

	describe("cycles", () => {
		test("detects each cycle once", () => {
			const inventory = makeInventory([
				makeProject("a"),
				makeProject("b"),
				makeProject("c"),
				makeProject("d"),
			]);
			const graph = resolveGraph(
				inventory,
				makeAnalysis(inventory, { a: ["b"], b: ["c"], c: ["a"], d: ["a"] }),
				makeConfig(),
			);
			expect(graph.cycles).toEqual([{ path: ["a", "b", "c", "a"] }]);
		});

		test("detects separate cycles", () => {
			const inventory = makeInventory([
				makeProject("a"),
				makeProject("b"),
				makeProject("x"),
				makeProject("y"),
			]);
			const graph = resolveGraph(
				inventory,
				makeAnalysis(inventory, { a: ["b"], b: ["a"], x: ["y"], y: ["x"] }),
				makeConfig(),
			);
			expect(graph.cycles).toEqual([
				{ path: ["a", "b", "a"] },
				{ path: ["x", "y", "x"] },
			]);
		});

		test("no cycles in a DAG", () => {
			const inventory = makeInventory([
				makeProject("a"),
				makeProject("b"),
				makeProject("c"),
			]);
			const graph = resolveGraph(
				inventory,
				makeAnalysis(inventory, { a: ["b", "c"], b: ["c"] }),
				makeConfig(),
			);
			expect(graph.cycles).toEqual([]);
		});
	});

	describe("diamonds", () => {
		test("a direct dependency also reached through another direct dependency", () => {
			const inventory = makeInventory([
				makeProject("top"),
				makeProject("mid"),
				makeProject("base"),
			]);
			const graph = resolveGraph(
				inventory,
				makeAnalysis(inventory, { top: ["mid", "base"], mid: ["base"] }),
				makeConfig(),
			);
			expect(graph.diamonds).toEqual([
				{
					projectId: "top",
					directDependency: "base",
					transitiveThrough: ["mid"],
					pattern: "incomplete-abstraction",
				},
			]);
		});

		test("a test-only dependency of a dependency doesn't make a diamond", () => {
			const inventory = makeInventory([
				makeProject("website"),
				makeProject("core"),
				makeProject("test-data"),
			]);
			const graph = resolveGraph(
				inventory,
				makeAnalysis(inventory, {
					website: ["core", "test-data"],
					core: [makeImport("test-data", { inTestFile: true })],
				}),
				makeConfig(),
			);
			expect(graph.diamonds).toEqual([]);
		});

		test("transitiveThrough lists every direct dependency reaching it through deeper chains", () => {
			// top → a → x → base, top → b → x → base, top → base
			const inventory = makeInventory([
				makeProject("top"),
				makeProject("a"),
				makeProject("b"),
				makeProject("x"),
				makeProject("base"),
			]);
			const graph = resolveGraph(
				inventory,
				makeAnalysis(inventory, {
					top: ["a", "b", "base"],
					a: ["x"],
					b: ["x"],
					x: ["base"],
				}),
				makeConfig(),
			);
			const diamond = graph.diamonds.find(
				(d) => d.projectId === "top" && d.directDependency === "base",
			);
			expect(diamond?.transitiveThrough).toEqual(["a", "b"]);
		});

		test("universalUtilities and defaultDependencies are classified as universal", () => {
			const inventory = makeInventory([
				makeProject("top"),
				makeProject("mid"),
				makeProject("logger"),
				makeProject("utils"),
			]);
			const graph = resolveGraph(
				inventory,
				makeAnalysis(inventory, {
					top: ["mid", "logger"],
					mid: ["logger"],
				}),
				makeConfig({
					universalUtilities: ["logger"],
					defaultDependencies: ["utils"],
				}),
			);
			const patterns = Object.fromEntries(
				graph.diamonds
					.filter((d) => d.projectId === "top")
					.map((d) => [d.directDependency, d.pattern]),
			);
			expect(patterns).toEqual({
				logger: "universal-utility",
				utils: "universal-utility",
			});
		});
	});
});
