import { Effect, Layer } from "effect";
import { FileError } from "../core/errors.js";
import { FileSystem } from "../core/services.js";

/** An in-memory FileSystem. `files` maps absolute paths to contents. */
export function createMemoryFs(files: Record<string, string> = {}) {
	const store = { ...files };
	return {
		files: store,
		layer: Layer.succeed(FileSystem, {
			fileExists: (path) => Effect.sync(() => path in store),
			readText: (path) => {
				const text = store[path];
				return text === undefined
					? Effect.fail(new FileError({ path, message: `ENOENT: ${path}` }))
					: Effect.succeed(text);
			},
			writeText: (path, contents) =>
				Effect.sync(() => {
					store[path] = contents;
				}),
			removeFile: (path) =>
				path in store
					? Effect.sync(() => {
							delete store[path];
						})
					: Effect.fail(new FileError({ path, message: `ENOENT: ${path}` })),
		}),
	};
}

export type MemoryFs = ReturnType<typeof createMemoryFs>;
