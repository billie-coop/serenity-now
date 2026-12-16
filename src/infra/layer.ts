import { Layer } from "effect";
import type {
	FileSystem,
	Logger,
	PackageJsonFinder,
} from "../core/services.js";
import {
	nodeFileSystemLayer,
	nodePackageJsonFinderLayer,
} from "./fs/node_fs.js";
import { consoleLoggerLayer } from "./logger/console_logger.js";

/** The services serenity-now's phases need. */
export type SerenityNowServices = FileSystem | Logger | PackageJsonFinder;

/** Node's file system and the console: what the CLI runs on. */
export const nodeLayer = (
	options: { verbose?: boolean } = {},
): Layer.Layer<SerenityNowServices> =>
	Layer.mergeAll(
		nodeFileSystemLayer,
		nodePackageJsonFinderLayer,
		consoleLoggerLayer(options.verbose ?? false),
	);
