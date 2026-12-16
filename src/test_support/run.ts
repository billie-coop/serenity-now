import { Effect, Layer } from "effect";
import type { FileSystem, Logger } from "../core/services.js";
import { type CapturingLogger, createCapturingLogger } from "./logger.js";
import { createMemoryFs, type MemoryFs } from "./memory_fs.js";

/**
 * Runs an effect with a memory file system and a capturing logger (fresh ones
 * unless given). Rejects with the effect's failure, as a thrown error would.
 */
export function runWith<A, E>(
	effect: Effect.Effect<A, E, FileSystem | Logger>,
	services: { fs?: MemoryFs; logger?: CapturingLogger } = {},
): Promise<A> {
	const fs = services.fs ?? createMemoryFs();
	const logger = services.logger ?? createCapturingLogger();
	return Effect.runPromise(
		Effect.provide(effect, Layer.mergeAll(fs.layer, logger.layer)),
	);
}
