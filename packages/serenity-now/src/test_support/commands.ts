import { Effect, Layer } from "effect";
import { CommandError } from "../core/errors.js";
import { CommandRunner } from "../core/services.js";

export interface CommandCall {
	command: string;
	args: readonly string[];
	cwd: string;
}

/** A CommandRunner that records each call instead of running it, failing with `fail` if given. */
export function createRecordingCommandRunner(fail?: {
	output: string;
	exitCode: number;
}) {
	const calls: CommandCall[] = [];
	return {
		calls,
		layer: Layer.succeed(CommandRunner, {
			run: (command, args, cwd) =>
				Effect.suspend(() => {
					calls.push({ command, args, cwd });
					return fail
						? Effect.fail(new CommandError({ command, ...fail }))
						: Effect.void;
				}),
		}),
	};
}

export type RecordingCommandRunner = ReturnType<
	typeof createRecordingCommandRunner
>;
