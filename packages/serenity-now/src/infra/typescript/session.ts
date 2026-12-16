import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { Effect, type Scope } from "effect";
import {
	API,
	DiagnosticCategory,
	type Project,
} from "typescript/unstable/sync";
import {
	type ConfigurationError,
	configurationError,
	failIfProblems,
} from "../../core/errors.js";
import { isJsonObject } from "../../core/json.js";
import { Logger } from "../../core/services.js";
import type { ProjectInfo, ProjectInventory } from "../../core/types.js";
import { createMatcher } from "../glob/patterns.js";
import { parseJsonc } from "../json/jsonc.js";

/** One tsconfig file of a workspace project, as loaded by the TypeScript API. */
export interface ConfigUnit {
	configPath: string;
	project: Project;
	/** Absolute outDir, if the config sets one. */
	outDir?: string;
	/** Absolute rootDir (TypeScript's default is the tsconfig's directory). */
	rootDir: string;
}

/** The TypeScript view of one workspace project. */
export interface ProjectSources {
	/** tsconfig.json first, then nested tsconfig.json files and configs they reference. */
	units: ConfigUnit[];
	/** Every source file the project's configs include, mapped to the config that includes it. */
	files: Map<string, ConfigUnit>;
}

/** Every workspace project's sources, by project id. */
export type TypeScriptSources = Map<string, ProjectSources>;

/**
 * Loads every tsconfig of every workspace project through the TypeScript API:
 * the root tsconfig.json, any tsconfig.json in a subdirectory (e.g. a
 * standalone convex/tsconfig.json), the tsconfig files the solution tsconfig
 * references inside the project (e.g. a sibling tsconfig.e2e.json), and the
 * tsconfig files those reference inside the project (e.g. Vite's
 * tsconfig.app.json). Warns about a tsconfig.*.json in a project that none of
 * them reach, through references or `extends`.
 *
 * Nested configs are only read, never written: their files count as the
 * project's sources. A project owns the files its configs include that live
 * under its root and not under a nested workspace project. Fails with a
 * ConfigurationError if any tsconfig has errors.
 *
 * The session's tsgo process stays open until the scope closes: the projects'
 * programs and checkers are only usable until then.
 */
export const openTypeScriptSession = Effect.fnUntraced(function* (
	inventory: ProjectInventory,
	excludePatterns: string[],
	solutionTsconfig?: string,
): Effect.fn.Return<
	TypeScriptSources,
	ConfigurationError,
	Scope.Scope | Logger
> {
	const logger = yield* Logger;
	const projects = Object.values(inventory.projects);
	const owner = ownerLookup(projects);
	const isExcluded = createMatcher(excludePatterns);
	// A reference that doesn't exist is for sync to remove, or for tsc to report.
	const fromSolution =
		solutionTsconfig && existsSync(solutionTsconfig)
			? (yield* referencedConfigs(solutionTsconfig))
					.map((ref) => ref.config)
					.filter((config) => existsSync(config))
			: [];
	const configsByProject = new Map<string, string[]>();
	for (const project of projects) {
		const configs = yield* projectConfigs(
			project,
			owner,
			isExcluded,
			fromSolution,
		);
		if (configs.length > 0) configsByProject.set(project.id, configs);
		for (const path of yield* unreachedConfigs(
			project,
			configs,
			owner,
			isExcluded,
		)) {
			yield* logger.warn(
				`${project.relativeRoot}/${path} isn't scanned: neither ${project.id}'s tsconfig files nor the root tsconfig reference it. Reference it to scan its files, or list it in excludePatterns`,
			);
		}
	}

	const api = yield* Effect.acquireRelease(
		Effect.sync(() => new API({})),
		(api) => Effect.sync(() => api.close()),
	);
	const snapshot = api.updateSnapshot({
		openProjects: [...configsByProject.values()].flat(),
	});
	const sources = new Map<string, ProjectSources>();
	const problems: string[] = [];

	for (const [projectId, configPaths] of configsByProject) {
		const project = inventory.projects[projectId] as ProjectInfo;
		const units: ConfigUnit[] = [];
		const files = new Map<string, ConfigUnit>();

		for (const configPath of configPaths) {
			const tsProject = snapshot.getProject(configPath);
			if (!tsProject) {
				problems.push(`${configPath}: TypeScript could not load this config`);
				continue;
			}
			// Program diagnostics include compiler options TypeScript 7 removed (baseUrl, ...).
			for (const d of [
				...tsProject.program.getConfigFileParsingDiagnostics(),
				...tsProject.program.getProgramDiagnostics(),
			]) {
				if (d.category === DiagnosticCategory.Error) {
					problems.push(`${d.fileName ?? configPath}: TS${d.code}: ${d.text}`);
				}
			}
			const options = tsProject.compilerOptions;
			const unit: ConfigUnit = {
				configPath,
				project: tsProject,
				outDir: typeof options.outDir === "string" ? options.outDir : undefined,
				rootDir:
					typeof options.rootDir === "string"
						? options.rootDir
						: dirname(configPath),
			};
			units.push(unit);

			for (const file of tsProject.rootFiles) {
				if (
					files.has(file) ||
					/[\\/]node_modules[\\/]/.test(file) ||
					owner(file) !== projectId ||
					isExcluded(relative(project.root, file).replaceAll("\\", "/"))
				) {
					continue;
				}
				files.set(file, unit);
			}
		}
		sources.set(projectId, { units, files });
	}

	yield* failIfProblems("TypeScript configuration errors", problems);
	return sources;
});

/**
 * The project's tsconfig.json, then every tsconfig.json in its
 * subdirectories and the solution tsconfig's references inside it, then
 * (transitively) the tsconfig files those reference inside the project.
 * References to other workspace projects are dependencies, not part of this
 * project.
 */
const projectConfigs = Effect.fnUntraced(function* (
	project: ProjectInfo,
	owner: (file: string) => string | undefined,
	isExcluded: (relativePath: string) => boolean,
	fromSolution: string[],
): Effect.fn.Return<string[], ConfigurationError> {
	const isOwnConfig = (path: string) =>
		owner(path) === project.id &&
		!isExcluded(relative(project.root, path).replaceAll("\\", "/"));
	const nested = globSync("**/tsconfig.json", {
		cwd: project.root,
		exclude: ["**/node_modules"],
	})
		.map((path) => path.replaceAll("\\", "/"))
		.filter((path) => !isExcluded(path))
		.sort()
		.map((path) => join(project.root, path))
		.filter((path) => owner(path) === project.id);

	const ordered: string[] = [];
	const pending = [
		...(project.tsconfigPath ? [project.tsconfigPath] : []),
		...nested,
		...fromSolution.filter(isOwnConfig),
	];
	while (pending.length > 0) {
		const configPath = pending.shift() as string;
		if (ordered.includes(configPath)) continue;
		ordered.push(configPath);
		for (const ref of yield* referencedConfigs(configPath)) {
			if (owner(ref.config) !== project.id) continue;
			if (!existsSync(ref.config)) {
				return yield* configurationError(
					`${configPath} references ${ref.path}, which does not exist`,
				);
			}
			pending.push(ref.config);
		}
	}
	return ordered;
});

/** The tsconfig files a tsconfig's `references` point at, as written and resolved. */
const referencedConfigs = Effect.fnUntraced(function* (
	configPath: string,
): Effect.fn.Return<
	Array<{ path: string; config: string }>,
	ConfigurationError
> {
	const config = yield* parseJsonc(
		readFileSync(configPath, "utf-8"),
		configPath,
	);
	const references =
		isJsonObject(config) && Array.isArray(config.references)
			? config.references
			: [];
	const configs: Array<{ path: string; config: string }> = [];
	for (const ref of references) {
		if (!isJsonObject(ref) || typeof ref.path !== "string") continue;
		const target = resolve(dirname(configPath), ref.path);
		configs.push({
			path: ref.path,
			config:
				existsSync(target) && statSync(target).isDirectory()
					? join(target, "tsconfig.json")
					: target,
		});
	}
	return configs;
});

/**
 * The project's tsconfig.*.json files (relative to its root) that none of
 * its scanned configs reach, through `extends` or as one of them. Excluded
 * ones aren't listed.
 */
const unreachedConfigs = Effect.fnUntraced(function* (
	project: ProjectInfo,
	configs: string[],
	owner: (file: string) => string | undefined,
	isExcluded: (relativePath: string) => boolean,
): Effect.fn.Return<string[], ConfigurationError> {
	const reached = new Set<string>();
	const pending = [...configs];
	while (pending.length > 0) {
		const configPath = pending.pop() as string;
		if (reached.has(configPath) || !existsSync(configPath)) continue;
		reached.add(configPath);
		const config = yield* parseJsonc(
			readFileSync(configPath, "utf-8"),
			configPath,
		);
		const extended = isJsonObject(config) ? config.extends : undefined;
		const bases = Array.isArray(extended) ? extended : [extended];
		for (const base of bases) {
			if (typeof base !== "string" || !base.startsWith(".")) continue;
			const path = resolve(dirname(configPath), base);
			pending.push(path.endsWith(".json") ? path : `${path}.json`);
		}
	}
	return globSync("**/tsconfig.*.json", {
		cwd: project.root,
		exclude: ["**/node_modules"],
	})
		.map((path) => path.replaceAll("\\", "/"))
		.filter(
			(path) =>
				!isExcluded(path) &&
				!reached.has(join(project.root, path)) &&
				owner(join(project.root, path)) === project.id,
		)
		.sort();
});

/** Maps a file to the workspace project whose root most closely contains it. */
export function ownerLookup(
	projects: ProjectInfo[],
): (file: string) => string | undefined {
	const byDepth = [...projects].sort((a, b) => b.root.length - a.root.length);
	return (file) =>
		byDepth.find((p) => file === p.root || file.startsWith(p.root + sep))?.id;
}
