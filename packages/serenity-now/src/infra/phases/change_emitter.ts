import { join, relative } from "node:path";
import { Effect } from "effect";
import {
	type CommandError,
	type ConfigurationError,
	configurationError,
	type FileError,
} from "../../core/errors.js";
import { isJsonObject } from "../../core/json.js";
import { CommandRunner, FileSystem, Logger } from "../../core/services.js";
import {
	type FilePlan,
	planPackageJson,
	planSolutionTsconfig,
	planTsconfig,
} from "../../core/sync_plan.js";
import type {
	EmitResult,
	FileChange,
	JsonObject,
	ProjectInventory,
	RepoManagerOptions,
	ResolvedGraph,
	SyncConfig,
} from "../../core/types.js";
import { applyJsonEdits, parseJsonc } from "../json/jsonc.js";

/** How the solution tsconfig's change is labelled where a project's id would be. */
export const SOLUTION_LABEL = "solution";

/**
 * Brings each scanned project's package.json and tsconfig.json, and the
 * solution tsconfig's references, in line with the graph, or (dryRun) only
 * reports what would change. After writing, runs the configured
 * formatCommand on the changed files.
 */
export const emitChanges = Effect.fnUntraced(function* (
	graph: ResolvedGraph,
	inventory: ProjectInventory,
	config: SyncConfig,
	options: RepoManagerOptions,
): Effect.fn.Return<
	EmitResult,
	ConfigurationError | FileError | CommandError,
	FileSystem | Logger | CommandRunner
> {
	const logger = yield* Logger;
	const fs = yield* FileSystem;
	const result: EmitResult = { fileChanges: [], skippedProjects: [] };

	for (const [projectId, resolved] of Object.entries(graph.projects)) {
		if (!resolved.scanned) {
			result.skippedProjects.push({
				projectId,
				reason: "its sources were not scanned",
			});
			continue;
		}

		const packageJsonPath = join(resolved.project.root, "package.json");
		const change = yield* syncFile(
			packageJsonPath,
			(doc) => planPackageJson(resolved, doc, inventory, config),
			options.dryRun ?? false,
		);
		if (change) result.fileChanges.push({ projectId, ...change });

		const tsconfigPath = resolved.project.tsconfigPath;
		if (tsconfigPath) {
			const tsChange = yield* syncFile(
				tsconfigPath,
				(doc) =>
					planTsconfig(
						resolved,
						doc,
						tsconfigPath,
						inventory,
						config.sourceCondition,
					),
				options.dryRun ?? false,
			);
			if (tsChange) result.fileChanges.push({ projectId, ...tsChange });
		}
	}

	const solution = config.solutionTsconfig;
	if (solution) {
		const solutionPath = join(options.rootDir, solution.path);
		if (yield* fs.fileExists(solutionPath)) {
			const change = yield* syncFile(
				solutionPath,
				(doc) => planSolutionTsconfig(doc, solutionPath, inventory),
				options.dryRun ?? false,
			);
			if (change) {
				result.fileChanges.push({ projectId: SOLUTION_LABEL, ...change });
			}
		} else if (solution.required) {
			return yield* configurationError(
				`solutionTsconfig is "${solution.path}", which does not exist in ${options.rootDir}`,
			);
		}
	}

	if (!options.dryRun && config.formatCommand && result.fileChanges.length) {
		const runner = yield* CommandRunner;
		const files = result.fileChanges.map((c) =>
			relative(options.rootDir, c.filePath).replaceAll("\\", "/"),
		);
		yield* runner.run(config.formatCommand, files, options.rootDir);
		result.formatted = { command: config.formatCommand, files: files.length };
	}
	for (const { projectId, reason } of result.skippedProjects) {
		yield* logger.debug(`Skipped ${projectId} (not modified): ${reason}`);
	}
	return result;
});

/** Plans and (unless dryRun) writes one file. Returns undefined if it's already in sync. */
const syncFile = Effect.fnUntraced(function* (
	filePath: string,
	plan: (doc: JsonObject) => FilePlan,
	dryRun: boolean,
): Effect.fn.Return<
	Omit<FileChange, "projectId"> | undefined,
	ConfigurationError | FileError,
	FileSystem
> {
	const fs = yield* FileSystem;
	const text = yield* fs.readText(filePath);
	const doc = yield* parseJsonc(text, filePath);
	if (!isJsonObject(doc)) {
		return yield* configurationError(`${filePath} must contain a JSON object`);
	}

	const { edits, changes } = plan(doc);
	if (edits.length === 0) return undefined;

	if (!dryRun) {
		yield* fs.writeText(filePath, applyJsonEdits(text, edits));
	}
	return { filePath, changes };
});
