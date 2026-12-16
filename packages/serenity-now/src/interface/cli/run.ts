import { dirname, join } from "node:path";
import { Cause, Effect, type Layer, Result } from "effect";
import {
	type CommandError,
	ConfigCreated,
	ConfigurationError,
	configurationError,
	FileError,
} from "../../core/errors.js";
import { FileSystem, Logger } from "../../core/services.js";
import type { RepoManagerOptions } from "../../core/types.js";
import { analyzeExportUsage } from "../../core/unused_exports.js";
import { nodeLayer, type SerenityNowServices } from "../../infra/layer.js";
import type { ConsoleLoggerOptions } from "../../infra/logger/console_logger.js";
import { loadConfig } from "../../infra/phases/config_loader.js";
import { DEFAULT_CONFIG_FILENAME } from "../../infra/phases/config_template.js";
import { postpack, prepack } from "../../infra/phases/pack.js";
import { analyzeWorkspace, syncFiles } from "../../workflow.js";
import { type CliArgs, parseCliArgs } from "./args.js";
import { formatHelp } from "./help.js";
import { formatHealthReport } from "./output/health.js";
import { formatMarkdownReport } from "./output/markdown_report.js";
import { formatFileChanges } from "./output/sync_summary.js";
import {
	formatUnusedExports,
	unanalyzedPackages,
} from "./output/unused_exports.js";

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_CYCLES = 2;

const REPORT_FILENAME = "serenity-now-summary.md";

type LayerFor = (
	options: ConsoleLoggerOptions,
) => Layer.Layer<SerenityNowServices>;

const print = (lines: string[]) =>
	Effect.sync(() => console.log(lines.join("\n")));

/**
 * Runs the command line and returns its exit code. Every failure is reported
 * here, so the effect itself never fails.
 */
export const runCli = Effect.fn("runCli")(function* (
	rawArgs: string[],
	layerFor: LayerFor = nodeLayer,
): Effect.fn.Return<number> {
	const parsed = yield* Effect.result(parseCliArgs(rawArgs));
	if (Result.isFailure(parsed)) {
		yield* Effect.sync(() =>
			console.error(
				`${parsed.failure.message}\nRun 'serenity-now --help' for usage.`,
			),
		);
		return EXIT_FAILURE;
	}
	const args = parsed.success;
	if (args.help) {
		yield* print([formatHelp()]);
		return EXIT_OK;
	}

	const options: RepoManagerOptions = {
		rootDir: process.cwd(),
		configPath: args.config,
		dryRun: args.dryRun || args.check,
		verbose: args.verbose,
	};
	return yield* runCommand(args, options).pipe(
		Effect.catchCause((cause) => reportFailure(cause, args.verbose)),
		// --check prints only what's out of sync and its result.
		Effect.provide(layerFor({ verbose: args.verbose, quiet: args.check })),
	);
});

/**
 * Prints a failure: a configuration problem as is, anything else as a failed
 * run. Writing the starter config isn't a failure.
 */
const reportFailure = Effect.fnUntraced(function* (
	cause: Cause.Cause<
		ConfigurationError | ConfigCreated | FileError | CommandError
	>,
	verbose: boolean,
) {
	const logger = yield* Logger;
	const error = Cause.squash(cause);
	if (error instanceof ConfigCreated) {
		yield* logger.success(
			`Created ${error.path}. Describe your workspace in it, then run serenity-now again.`,
		);
		return EXIT_OK;
	}
	if (error instanceof ConfigurationError) {
		yield* logger.error(error.message);
	} else {
		yield* logger.error(
			`serenity-now failed: ${error instanceof Error ? error.message : String(error)}`,
		);
		// A FileError's own stack runs through Effect; the system error's is the useful one.
		const original =
			error instanceof FileError && error.cause instanceof Error
				? error.cause
				: error;
		if (verbose && original instanceof Error && original.stack) {
			const stack = original.stack;
			yield* Effect.sync(() => console.error(stack));
		}
	}
	return EXIT_FAILURE;
});

/**
 * prepack and postpack run in the package's directory, as its scripts. The
 * source condition comes from --config, or else from the nearest
 * serenity-now.config.jsonc in it or a directory above it.
 */
const runPackCommand = Effect.fnUntraced(function* (
	args: CliArgs,
): Effect.fn.Return<
	number,
	ConfigurationError | ConfigCreated | FileError,
	SerenityNowServices
> {
	const packageDir = process.cwd();
	if (args.command === "postpack") {
		yield* postpack(packageDir);
		return EXIT_OK;
	}
	const configPath = args.config ?? (yield* findConfigAbove(packageDir));
	const config = yield* loadConfig({ rootDir: packageDir, configPath });
	yield* prepack(packageDir, config.sourceCondition);
	return EXIT_OK;
});

const findConfigAbove = Effect.fnUntraced(function* (
	dir: string,
): Effect.fn.Return<string, ConfigurationError | FileError, FileSystem> {
	const fs = yield* FileSystem;
	for (let current = dir; ; current = dirname(current)) {
		const candidate = join(current, DEFAULT_CONFIG_FILENAME);
		if (yield* fs.fileExists(candidate)) return candidate;
		if (dirname(current) === current) {
			return yield* configurationError(
				`No ${DEFAULT_CONFIG_FILENAME} in ${dir} or any directory above it (or pass --config)`,
			);
		}
	}
});

const runCommand = Effect.fnUntraced(function* (
	args: CliArgs,
	options: RepoManagerOptions,
): Effect.fn.Return<
	number,
	ConfigurationError | ConfigCreated | FileError | CommandError,
	SerenityNowServices
> {
	if (args.command === "prepack" || args.command === "postpack") {
		return yield* runPackCommand(args);
	}
	const logger = yield* Logger;
	const needsExports =
		args.command === "detect-unused-exports" ||
		args.command === "generate-report";

	const workspace = yield* analyzeWorkspace(options, {
		includeExports: needsExports,
	});
	const { inventory, analysis, graph } = workspace;

	switch (args.command) {
		case "health":
			yield* logger.phase("Health Report");
			yield* print(formatHealthReport(graph));
			return EXIT_OK;

		case "detect-unused-exports":
			yield* logger.phase("Unused Exports");
			yield* print(
				formatUnusedExports(
					analyzeExportUsage(inventory, analysis),
					unanalyzedPackages(inventory, analysis),
					{ verbose: args.verbose },
				),
			);
			return EXIT_OK;

		case "generate-report": {
			const reportPath = join(options.rootDir, REPORT_FILENAME);
			const fs = yield* FileSystem;
			yield* fs.writeText(
				reportPath,
				formatMarkdownReport({
					inventory,
					graph,
					exportUsage: analyzeExportUsage(inventory, analysis),
					unanalyzed: unanalyzedPackages(inventory, analysis),
					generatedAt: new Date(),
				}),
			);
			yield* logger.success(`Report written to ${reportPath}`);
			return EXIT_OK;
		}

		case "sync": {
			if (graph.cycles.length > 0) {
				const cycles = graph.cycles.map((c) => `  ${c.path.join(" → ")}`);
				if (!args.force) {
					yield* logger.error(
						`Found ${graph.cycles.length} circular dependency cycle(s):\n${cycles.join("\n")}\nUse --force to sync anyway.`,
					);
					return EXIT_CYCLES;
				}
				yield* logger.warn(
					`Syncing despite ${graph.cycles.length} circular dependency cycle(s) (--force):\n${cycles.join("\n")}`,
				);
			}

			const result = yield* syncFiles(workspace, options);
			const projectCount = Object.keys(inventory.projects).length;
			const count = result.fileChanges.length;
			const changes = formatFileChanges(result, options.rootDir);
			if (changes.length > 0) yield* print(changes);
			if (args.check) {
				if (count > 0) {
					yield* logger.error(
						`${count} file(s) out of sync. Run ${workspace.config.syncCommand} to fix them.`,
					);
					return EXIT_FAILURE;
				}
				yield* logger.success(
					`All files are in sync (${projectCount} projects).`,
				);
				return EXIT_OK;
			}
			if (result.formatted) {
				yield* logger.info(
					`→ Formatted ${result.formatted.files} file(s) with ${result.formatted.command}`,
				);
			}
			if (count === 0) {
				yield* logger.success(
					`All files are in sync (${projectCount} projects).`,
				);
			} else if (options.dryRun) {
				yield* print([
					`${count} file(s) would change; --dry-run wrote nothing.`,
				]);
			} else {
				yield* logger.success(`Updated ${count} file(s).`);
			}
			const warnings = (yield* logger.warnings).length;
			if (warnings > 0) {
				yield* print([`${warnings} warning(s), see above.`]);
			}
			return EXIT_OK;
		}
	}
});
