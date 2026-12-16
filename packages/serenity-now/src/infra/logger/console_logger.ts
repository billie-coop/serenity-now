import { Effect, Layer, Ref } from "effect";
import { Logger } from "../../core/services.js";
import { colorsEnabled, createColors } from "../utils/colors.js";

export interface ConsoleLoggerOptions {
	verbose?: boolean;
	/** Leave out progress (phases and info), as --check does. */
	quiet?: boolean;
	/** Whether to color stdout and stderr; by default, only a terminal is colored. */
	colors?: { stdout: boolean; stderr: boolean };
}

/** Logs to the console: progress to stdout, warnings and errors to stderr. */
export const consoleLoggerLayer = (options: ConsoleLoggerOptions = {}) =>
	Layer.effect(
		Logger,
		Effect.gen(function* () {
			const warnings = yield* Ref.make<readonly string[]>([]);
			const out = createColors(
				options.colors?.stdout ?? colorsEnabled(process.stdout),
			);
			const err = createColors(
				options.colors?.stderr ?? colorsEnabled(process.stderr),
			);
			const print = (line: string) => Effect.sync(() => console.log(line));
			const progress = (line: string) =>
				options.quiet ? Effect.void : print(line);
			return {
				phase: (message) =>
					progress(`\n${out.cyan(out.bold(`═══ ${message} ═══`))}`),
				info: progress,
				warn: (message) =>
					Effect.andThen(
						Effect.sync(() => console.warn(err.yellow(`⚠ ${message}`))),
						Ref.update(warnings, (all) => [...all, message]),
					),
				error: (message) =>
					Effect.sync(() => console.error(err.red(`✗ ${message}`))),
				debug: (message) => (options.verbose ? print(message) : Effect.void),
				success: (message) => print(out.green(`✓ ${message}`)),
				warnings: Ref.get(warnings),
			};
		}),
	);
