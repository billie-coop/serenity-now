import { Effect } from "effect";
import { type ConfigurationError, failIfProblems } from "./errors.js";
import type {
	Cycle,
	DiamondPattern,
	ProjectInventory,
	ResolvedDependency,
	ResolvedGraph,
	ResolvedProject,
	SourceAnalysis,
	SyncConfig,
} from "./types.js";

/**
 * Builds the workspace dependency graph from the analyzed imports.
 *
 * Fails with a ConfigurationError when a configured default dependency isn't a
 * workspace package, or a dependency can't be referenced: its entry point
 * can't be resolved, or its tsconfig.json isn't composite (project
 * references require it). Also fails when a nested tsconfig (which sync
 * doesn't write) includes a file importing a package resolved through the
 * source condition, but its `customConditions` doesn't include it, or when a
 * published package's runtime dependencies include a private workspace
 * package, which npm users couldn't install.
 */
export const resolveGraph = Effect.fnUntraced(function* (
	inventory: ProjectInventory,
	analysis: SourceAnalysis,
	config: SyncConfig,
): Effect.fn.Return<ResolvedGraph, ConfigurationError> {
	const problems: string[] = [];

	for (const dep of config.defaultDependencies) {
		if (!inventory.projects[dep]) {
			problems.push(
				`defaultDependencies contains "${dep}", which is not a workspace package`,
			);
		}
	}
	yield* failIfProblems("Invalid configuration", problems);

	const projects: Record<string, ResolvedProject> = {};
	const unreferenceable = new Map<string, string>();
	const missingConditions = new Set<string>();

	for (const [projectId, project] of Object.entries(inventory.projects)) {
		const scan = analysis.projects[projectId];
		if (scan?.status !== "scanned") {
			projects[projectId] = {
				project,
				scanned: false,
				dependencies: {},
				ignored: [],
			};
			continue;
		}

		const dependencies: Record<string, ResolvedDependency> = {};
		const addDependency = (
			depId: string,
			reason: ResolvedDependency["reason"],
			from?: { sourceFile: string; inTestFile: boolean },
		) => {
			if (depId === projectId) return;
			const dependency = inventory.projects[depId];
			if (!dependency) return;

			const existing = dependencies[depId];
			if (existing) {
				if (from && !existing.sourceFiles.includes(from.sourceFile)) {
					existing.sourceFiles.push(from.sourceFile);
				}
				// A default dependency, or any import outside a test file, is a runtime one.
				if (!from?.inTestFile) existing.devOnly = false;
				return;
			}

			const entry = analysis.entryPoints[depId];
			const viaCondition = analysis.conditionPackages[depId] === true;
			if (entry?.status !== "resolved" && !viaCondition) {
				unreferenceable.set(
					depId,
					entry?.reason ?? "no entry point information",
				);
				return;
			}
			if (dependency.tsconfigPath && !analysis.composite[depId]) {
				unreferenceable.set(
					depId,
					`imported by ${projectId}, but its tsconfig.json doesn't set "composite": true (project references require it)`,
				);
				return;
			}

			dependencies[depId] = {
				dependency,
				...(entry?.status === "resolved" ? { entryPoint: entry.path } : {}),
				subpaths: analysis.subpaths[depId] ?? [],
				viaCondition,
				reason,
				sourceFiles: from ? [from.sourceFile] : [],
				devOnly: from?.inTestFile ?? false,
			};
		};

		for (const imp of scan.imports) {
			addDependency(imp.dependencyId, "import", imp);
			if (
				dependencies[imp.dependencyId]?.viaCondition &&
				imp.configPath !== project.tsconfigPath &&
				!analysis.customConditions[imp.configPath]?.includes(
					config.sourceCondition,
				)
			) {
				missingConditions.add(imp.configPath);
			}
		}
		for (const depId of config.defaultDependencies) {
			addDependency(depId, "default");
		}

		const customConditions = project.tsconfigPath
			? analysis.customConditions[project.tsconfigPath]
			: undefined;
		projects[projectId] = {
			project,
			scanned: true,
			dependencies,
			ignored: scan.ignoredDependencies.filter((id) => !dependencies[id]),
			...(customConditions ? { customConditions } : {}),
		};
	}

	yield* failIfProblems(
		"Cannot reference these workspace dependencies",
		[...unreferenceable].map(([id, reason]) => `${id}: ${reason}`),
	);
	yield* failIfProblems(
		"Published packages can't depend on private workspace packages",
		privateDependencies(projects),
	);
	yield* failIfProblems(
		`These tsconfig files import packages that name their source with the "${config.sourceCondition}" condition, but their compilerOptions.customConditions doesn't include it. serenity-now only writes a project's tsconfig.json, so add it to them (or to a file they extend)`,
		[...missingConditions].sort(),
	);

	return {
		projects,
		cycles: detectCycles(projects),
		diamonds: detectDiamonds(projects, config),
	};
});

/**
 * A published package's runtime workspace dependencies that are private: they
 * go in its `dependencies`, which npm users couldn't install. One the package
 * lists in `devDependencies` (bundled) or `peerDependencies` stays out of
 * `dependencies`, so it isn't reported here.
 */
function privateDependencies(
	projects: Record<string, ResolvedProject>,
): string[] {
	const problems: string[] = [];
	for (const { project, dependencies } of Object.values(projects)) {
		if (!project.workspaceConfig.published) continue;
		const listed = {
			...project.packageJson.devDependencies,
			...project.packageJson.peerDependencies,
		};
		for (const dep of Object.values(dependencies)) {
			if (
				dep.devOnly ||
				!dep.dependency.isPrivate ||
				dep.dependency.id in listed
			) {
				continue;
			}
			problems.push(
				`${project.id} depends on ${dep.dependency.id}, which is private, so installing ${project.id} from npm will fail. Bundle ${dep.dependency.id} into ${project.id} and move it to devDependencies, or publish it.`,
			);
		}
	}
	return problems.sort();
}

function detectCycles(projects: Record<string, ResolvedProject>): Cycle[] {
	const visited = new Set<string>();
	const stack: string[] = [];
	const onStack = new Set<string>();
	const cycles: Cycle[] = [];

	const visit = (projectId: string): void => {
		if (onStack.has(projectId)) {
			const start = stack.indexOf(projectId);
			cycles.push({ path: [...stack.slice(start), projectId] });
			return;
		}
		if (visited.has(projectId)) return;

		visited.add(projectId);
		stack.push(projectId);
		onStack.add(projectId);
		for (const depId of Object.keys(projects[projectId]?.dependencies ?? {})) {
			visit(depId);
		}
		stack.pop();
		onStack.delete(projectId);
	};

	for (const projectId of Object.keys(projects).sort()) {
		visit(projectId);
	}
	return cycles;
}

/**
 * Every project reachable from `projectId` (excluding itself unless in a
 * cycle) through runtime dependencies: what a project's tests import doesn't
 * reach the projects that use it.
 */
function reachableFrom(
	projectId: string,
	projects: Record<string, ResolvedProject>,
): Set<string> {
	const runtimeDeps = (id: string) =>
		Object.values(projects[id]?.dependencies ?? {})
			.filter((d) => !d.devOnly)
			.map((d) => d.dependency.id);
	const reached = new Set<string>();
	const pending = runtimeDeps(projectId);
	while (pending.length > 0) {
		const next = pending.pop() as string;
		if (reached.has(next)) continue;
		reached.add(next);
		pending.push(...runtimeDeps(next));
	}
	return reached;
}

/**
 * A diamond is a direct dependency that is also reachable through another
 * direct dependency.
 */
function detectDiamonds(
	projects: Record<string, ResolvedProject>,
	config: SyncConfig,
): DiamondPattern[] {
	const universal = new Set([
		...config.universalUtilities,
		...config.defaultDependencies,
	]);
	const reachCache = new Map<string, Set<string>>();
	const reach = (id: string) => {
		let reached = reachCache.get(id);
		if (!reached) {
			reached = reachableFrom(id, projects);
			reachCache.set(id, reached);
		}
		return reached;
	};

	const diamonds: DiamondPattern[] = [];
	for (const [projectId, project] of Object.entries(projects)) {
		const direct = Object.keys(project.dependencies).sort();
		for (const dep of direct) {
			const through = direct.filter(
				(other) => other !== dep && reach(other).has(dep),
			);
			if (through.length > 0) {
				diamonds.push({
					projectId,
					directDependency: dep,
					transitiveThrough: through,
					pattern: universal.has(dep)
						? "universal-utility"
						: "incomplete-abstraction",
				});
			}
		}
	}
	return diamonds;
}
