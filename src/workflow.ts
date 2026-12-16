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
 * workspace, analyze sources and resolve the dependency graph.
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

	yield* logger.phase("Loading Configuration");
	const config = yield* loadConfig(options);

	yield* logger.phase("Discovering Workspace");
	const inventory = yield* discoverWorkspace(config, options);

	yield* logger.phase("Analyzing Sources");
	const analysis = yield* analyzeSources(inventory, config, analyzerOptions);

	yield* logger.phase("Resolving Dependency Graph");
	const graph = yield* resolveGraph(inventory, analysis, config);
	const edges = Object.values(graph.projects).reduce(
		(sum, p) => sum + Object.keys(p.dependencies).length,
		0,
	);
	yield* logger.info(
		`→ ${Object.keys(graph.projects).length} projects, ${edges} workspace dependencies`,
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
	const logger = yield* Logger;
	yield* logger.phase(options.dryRun ? "Checking Files" : "Updating Files");
	return yield* emitChanges(
		workspace.graph,
		workspace.inventory,
		workspace.config,
		options,
	);
});
