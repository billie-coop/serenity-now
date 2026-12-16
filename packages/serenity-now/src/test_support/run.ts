import { Effect, Layer } from "effect";
import type { CommandRunner, FileSystem, Logger } from "../core/services.js";
import {
	createRecordingCommandRunner,
	type RecordingCommandRunner,
} from "./commands.js";
import { type CapturingLogger, createCapturingLogger } from "./logger.js";
import { createMemoryFs, type MemoryFs } from "./memory_fs.js";

/**
 * Runs an effect with a memory file system, a capturing logger and a
 * recording command runner (fresh ones unless given). Rejects with the
 * effect's failure, as a thrown error would.
 */
export function runWith<A, E>(
	effect: Effect.Effect<A, E, FileSystem | Logger | CommandRunner>,
	services: {
		fs?: MemoryFs;
		logger?: CapturingLogger;
		commands?: RecordingCommandRunner;
	} = {},
): Promise<A> {
	const fs = services.fs ?? createMemoryFs();
	const logger = services.logger ?? createCapturingLogger();
	const commands = services.commands ?? createRecordingCommandRunner();
	return Effect.runPromise(
		Effect.provide(
			effect,
			Layer.mergeAll(fs.layer, logger.layer, commands.layer),
		),
	);
}
