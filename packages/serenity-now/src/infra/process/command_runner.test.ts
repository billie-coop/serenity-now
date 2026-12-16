import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { CommandError } from "../../core/errors.js";
import { CommandRunner } from "../../core/services.js";
import { nodeCommandRunnerLayer } from "./command_runner.js";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

function run(command: string, args: string[], cwd: string) {
	return Effect.runPromise(
		CommandRunner.use((runner) => runner.run(command, args, cwd)).pipe(
			Effect.provide(nodeCommandRunnerLayer),
		),
	);
}

describe.skipIf(process.platform === "win32")("node command runner", () => {
	it("runs the command in cwd with each argument intact", async () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "serenity-now-cmd-")));
		dirs.push(dir);
		await run('printf "%s\\n" > out.txt', ["a b.json", "it's $HOME.json"], dir);
		expect(readFileSync(join(dir, "out.txt"), "utf-8")).toBe(
			"a b.json\nit's $HOME.json\n",
		);
	});

	it("fails with the exit code and output", async () => {
		const error = await run("echo nope >&2; exit 3", [], tmpdir()).catch(
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(CommandError);
		expect((error as CommandError).exitCode).toBe(3);
		expect((error as CommandError).message).toBe(
			"echo nope >&2; exit 3 exited with code 3:\nnope",
		);
	});
});
