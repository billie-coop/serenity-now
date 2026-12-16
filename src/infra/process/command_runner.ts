import { spawnSync } from "node:child_process";
import { Effect, Layer } from "effect";
import { CommandError } from "../../core/errors.js";
import { CommandRunner } from "../../core/services.js";

/**
 * Runs commands through the shell. On POSIX the arguments reach the command
 * as `"$@"`, so no path needs quoting; on Windows they're double-quoted.
 */
export const nodeCommandRunnerLayer = Layer.succeed(CommandRunner, {
	run: (command, args, cwd) =>
		Effect.suspend(() => {
			const result =
				process.platform === "win32"
					? spawnSync([command, ...args.map((arg) => `"${arg}"`)].join(" "), {
							cwd,
							shell: true,
							encoding: "utf-8",
						})
					: spawnSync("sh", ["-c", `${command} "$@"`, "sh", ...args], {
							cwd,
							encoding: "utf-8",
						});
			const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
			if (result.error) {
				return Effect.fail(
					new CommandError({ command, output: result.error.message }),
				);
			}
			if (result.status !== 0) {
				return Effect.fail(
					new CommandError({
						command,
						output,
						exitCode: result.status ?? 1,
					}),
				);
			}
			return Effect.void;
		}),
});
