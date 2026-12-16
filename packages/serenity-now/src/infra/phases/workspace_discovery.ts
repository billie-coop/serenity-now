import { dirname, join, posix } from "node:path";
import { Effect, Result } from "effect";
import {
	type ConfigurationError,
	configurationError,
	type FileError,
	failIfProblems,
} from "../../core/errors.js";
import { isJsonObject } from "../../core/json.js";
import { FileSystem, Logger, PackageJsonFinder } from "../../core/services.js";
import type {
	PackageJson,
	ProjectInfo,
	ProjectInventory,
	RepoManagerOptions,
	SyncConfig,
} from "../../core/types.js";
import { createMatcher } from "../glob/patterns.js";
import { parseJsonc } from "../json/jsonc.js";

/**
 * Splits the root package.json "workspaces" field into package.json globs to
 * include and exclude ("!" patterns).
 */
export function workspaceGlobs(workspaces: PackageJson["workspaces"]): {
	include: string[];
	exclude: string[];
} {
	const patterns = Array.isArray(workspaces)
		? workspaces
		: (workspaces?.packages ?? []);
	const include: string[] = [];
	const exclude: string[] = [];
	for (const pattern of patterns) {
		if (pattern.startsWith("!")) {
			exclude.push(posix.join(pattern.slice(1), "package.json"));
		} else {
			include.push(posix.join(pattern, "package.json"));
		}
	}
	return { include, exclude };
}

/**
 * Finds the workspace projects from the root package.json "workspaces" and
 * matches each to the first "workspaceTypes" pattern it fits.
 */
export const discoverWorkspace = Effect.fnUntraced(function* (
	config: SyncConfig,
	options: RepoManagerOptions,
): Effect.fn.Return<
	ProjectInventory,
	ConfigurationError | FileError,
	FileSystem | Logger | PackageJsonFinder
> {
	const fs = yield* FileSystem;
	const logger = yield* Logger;
	const finder = yield* PackageJsonFinder;
	const rootDir = options.rootDir;
	const rootPackageJsonPath = join(rootDir, "package.json");
	if (!(yield* fs.fileExists(rootPackageJsonPath))) {
		return yield* configurationError(`No package.json found in ${rootDir}`);
	}
	const rootPackageJson = yield* readPackageJson(rootPackageJsonPath);
	const { include, exclude } = workspaceGlobs(rootPackageJson.workspaces);
	if (include.length === 0) {
		return yield* configurationError(
			`No "workspaces" configured in ${rootPackageJsonPath}`,
		);
	}

	const patterns = Object.entries(config.workspaceTypes).map(
		([pattern, typeConfig]) => ({
			pattern,
			typeConfig,
			matches: createMatcher([pattern]),
		}),
	);
	const isIgnored = new Set(config.ignoreProjects);
	const projects: Record<string, ProjectInfo> = {};
	const problems: string[] = [];

	const files = [...(yield* finder.find(rootDir, include, exclude))].sort();
	for (const file of files) {
		const relativeRoot = dirname(file).replaceAll("\\", "/");
		const root = join(rootDir, relativeRoot);
		const read = yield* Effect.result(
			readPackageJson(join(root, "package.json")),
		);
		if (Result.isFailure(read)) {
			problems.push(read.failure.message);
			continue;
		}
		const packageJson = read.success;

		const name = packageJson.name;
		if (!name) {
			problems.push(`${relativeRoot}/package.json has no "name"`);
			continue;
		}
		if (isIgnored.has(name)) {
			yield* logger.debug(`Ignoring project ${name}`);
			continue;
		}
		const existing = projects[name];
		if (existing) {
			problems.push(
				`Package name "${name}" is used by both ${existing.relativeRoot} and ${relativeRoot}`,
			);
			continue;
		}

		// First match in config order wins, so specific patterns go before catch-alls.
		const matched = patterns.find((p) => p.matches(relativeRoot));
		const typeConfig = matched?.typeConfig;
		if (!matched || !typeConfig) {
			problems.push(
				`${name} (${relativeRoot}) doesn't match any "workspaceTypes" pattern (add one, or list it in "ignoreProjects")`,
			);
			continue;
		}

		if (
			typeConfig.enforceNamePrefix &&
			!name.startsWith(typeConfig.enforceNamePrefix)
		) {
			problems.push(
				`${name} (${relativeRoot}) must be named with the prefix "${typeConfig.enforceNamePrefix}"`,
			);
		}

		if (typeConfig.published && packageJson.private === true) {
			problems.push(
				`${name} (${relativeRoot}) is "private": true, but its workspace type "${matched.pattern}" sets "published": true, and npm won't publish a private package. Give it a workspace type of its own (an exact key before "${matched.pattern}"), or remove "private"`,
			);
		}

		const tsconfigPath = join(root, "tsconfig.json");
		const hasTsconfig = yield* fs.fileExists(tsconfigPath);
		if (!hasTsconfig && typeConfig.requiresTsconfig) {
			problems.push(
				`${name} (${relativeRoot}) has no tsconfig.json (set "requiresTsconfig": false for projects without TypeScript)`,
			);
		}

		projects[name] = {
			id: name,
			root,
			relativeRoot,
			packageJson,
			tsconfigPath: hasTsconfig ? tsconfigPath : undefined,
			workspaceType: typeConfig.type,
			workspaceSubType: typeConfig.subType,
			workspaceConfig: typeConfig,
			isPrivate: packageJson.private ?? false,
		};
	}

	yield* failIfProblems("Workspace configuration problems", problems);
	yield* logger.debug(`→ Found ${Object.keys(projects).length} projects`);
	return { projects };
});

const readPackageJson = Effect.fnUntraced(function* (
	path: string,
): Effect.fn.Return<PackageJson, ConfigurationError | FileError, FileSystem> {
	const fs = yield* FileSystem;
	const value = yield* parseJsonc(yield* fs.readText(path), path);
	if (!isJsonObject(value)) {
		return yield* configurationError(`${path} must contain a JSON object`);
	}
	return value as PackageJson;
});
