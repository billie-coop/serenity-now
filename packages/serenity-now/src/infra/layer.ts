import { Layer } from "effect";
import type {
	CommandRunner,
	FileSystem,
	Logger,
	PackageJsonFinder,
} from "../core/services.js";
import {
	nodeFileSystemLayer,
	nodePackageJsonFinderLayer,
} from "./fs/node_fs.js";
import {
	type ConsoleLoggerOptions,
	consoleLoggerLayer,
} from "./logger/console_logger.js";
import { nodeCommandRunnerLayer } from "./process/command_runner.js";

/** The services serenity-now's phases need. */
export type SerenityNowServices =
	| FileSystem
	| Logger
	| PackageJsonFinder
	| CommandRunner;

/** Node's file system, processes and the console: what the CLI runs on. */
export const nodeLayer = (
	options: ConsoleLoggerOptions = {},
): Layer.Layer<SerenityNowServices> =>
	Layer.mergeAll(
		nodeFileSystemLayer,
		nodePackageJsonFinderLayer,
		nodeCommandRunnerLayer,
		consoleLoggerLayer(options),
	);
