import { Effect, Schema } from "effect";

/**
 * A misconfiguration the user has to fix. Collects every problem found so they
 * can all be reported at once instead of one per run.
 */
export class ConfigurationError extends Schema.TaggedError<ConfigurationError>()(
	"ConfigurationError",
	{
		summary: Schema.String,
		problems: Schema.Array(Schema.String),
	},
) {
	override get message(): string {
		return this.problems.length > 0
			? `${this.summary}\n${this.problems.map((p) => `  - ${p}`).join("\n")}`
			: this.summary;
	}
}

/** A ConfigurationError with no list of problems. */
export const configurationError = (summary: string): ConfigurationError =>
	new ConfigurationError({ summary, problems: [] });

/**
 * Reading or writing a file failed. `message` is the system's own message;
 * `cause` is the system's error.
 */
export class FileError extends Schema.TaggedError<FileError>()("FileError", {
	path: Schema.String,
	message: Schema.String,
	cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** Fails with a ConfigurationError if any problems were collected. */
export const failIfProblems = (
	summary: string,
	problems: readonly string[],
): Effect.Effect<void, ConfigurationError> =>
	problems.length > 0
		? Effect.fail(new ConfigurationError({ summary, problems }))
		: Effect.void;

/** A command serenity-now ran (the configured `formatCommand`) failed. */
export class CommandError extends Schema.TaggedError<CommandError>()(
	"CommandError",
	{
		command: Schema.String,
		/** What it printed, stdout and stderr together. */
		output: Schema.String,
		exitCode: Schema.optionalKey(Schema.Number),
	},
) {
	override get message(): string {
		const status =
			this.exitCode === undefined
				? "could not be run"
				: `exited with code ${this.exitCode}`;
		const output = this.output.trim();
		return `${this.command} ${status}${output ? `:\n${output}` : ""}`;
	}
}

/**
 * Not a failure: there was no config, so serenity-now wrote the starter
 * template and stops there.
 */
export class ConfigCreated extends Schema.TaggedError<ConfigCreated>()(
	"ConfigCreated",
	{ path: Schema.String },
) {}
