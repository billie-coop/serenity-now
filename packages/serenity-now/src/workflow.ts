import { Effect } from "effect";
import type {
	CommandError,
	ConfigCreated,
	ConfigurationError,
	FileError,
} from "./core/errors.js";
import { resolveGraph } from "./core/graph.js";
import { Logger } from "./core/services.js";
import type {
	EmitResult,
	ProjectInventory,
	RepoManagerOptions,
	ResolvedGraph,
	SourceAnalysis,
	SyncConfig,
} from "./core/types.js";
import type { SerenityNowServices } from "./infra/layer.js";
import { emitChanges } from "./infra/phases/change_emitter.js";
import { loadConfig } from "./infra/phases/config_loader.js";
import {
	analyzeSources,
	type SourceAnalyzerOptions,
} from "./infra/phases/source_analyzer.js";
import { discoverWorkspace } from "./infra/phases/workspace_discovery.js";

/** Everything the phases before a command learn about the workspace. */
export interface Workspace {
	config: SyncConfig;
	inventory: ProjectInventory;
	analysis: SourceAnalysis;
	graph: ResolvedGraph;
}

/**
 * Runs the phases every command shares, in order: load config, discover the
 * workspace, analyze sources and resolve the dependency graph. Each reports
 * one line of progress.
 */
export const analyzeWorkspace = Effect.fn("analyzeWorkspace")(function* (
	options: RepoManagerOptions,
	analyzerOptions: SourceAnalyzerOptions,
): Effect.fn.Return<
	Workspace,
	ConfigurationError | ConfigCreated | FileError,
	SerenityNowServices
> {
	const logger = yield* Logger;

	const config = yield* loadConfig(options);

	const inventory = yield* discoverWorkspace(config, options);

	const analysis = yield* analyzeSources(inventory, config, {
		...analyzerOptions,
		rootDir: options.rootDir,
	});

	const graph = yield* resolveGraph(inventory, analysis, config);
	const edges = Object.values(graph.projects).reduce(
		(sum, p) => sum + Object.keys(p.dependencies).length,
		0,
	);
	const files = Object.values(analysis.projects).reduce(
		(sum, scan) => sum + (scan.status === "scanned" ? scan.fileCount : 0),
		0,
	);
	yield* logger.info(
		`→ ${Object.keys(graph.projects).length} projects, ${files} files, ${edges} workspace dependencies`,
	);
	return { config, inventory, analysis, graph };
});

/** Writes (or, for a dry run, only checks) the files the graph calls for. */
export const syncFiles = Effect.fn("syncFiles")(function* (
	workspace: Workspace,
	options: RepoManagerOptions,
): Effect.fn.Return<
	EmitResult,
	ConfigurationError | FileError | CommandError,
	SerenityNowServices
> {
	return yield* emitChanges(
		workspace.graph,
		workspace.inventory,
		workspace.config,
		options,
	);
});
