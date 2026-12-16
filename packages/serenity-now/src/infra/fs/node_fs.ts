import { glob, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Effect, Layer } from "effect";
import { FileError } from "../../core/errors.js";
import { FileSystem, PackageJsonFinder } from "../../core/services.js";

const fileError = (path: string) => (error: unknown) =>
	new FileError({
		path,
		message: error instanceof Error ? error.message : String(error),
		cause: error,
	});

export const nodeFileSystemLayer = Layer.succeed(FileSystem, {
	fileExists: (path) =>
		Effect.tryPromise({
			try: async () => {
				try {
					await stat(path);
					return true;
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
					throw error;
				}
			},
			catch: fileError(path),
		}),
	readText: (path) =>
		Effect.tryPromise({
			try: () => readFile(path, "utf-8"),
			catch: fileError(path),
		}),
	writeText: (path, contents) =>
		Effect.tryPromise({
			try: async () => {
				await mkdir(dirname(path), { recursive: true });
				await writeFile(path, contents, "utf-8");
			},
			catch: fileError(path),
		}),
	removeFile: (path) =>
		Effect.tryPromise({
			try: () => rm(path),
			catch: fileError(path),
		}),
});

export const nodePackageJsonFinderLayer = Layer.succeed(PackageJsonFinder, {
	find: (rootDir, include, exclude) =>
		Effect.tryPromise({
			try: async () => {
				const files = new Set<string>();
				for await (const file of glob(include, {
					cwd: rootDir,
					exclude: [...exclude, "**/node_modules"],
				})) {
					files.add(file.replaceAll("\\", "/"));
				}
				return [...files];
			},
			catch: fileError(rootDir),
		}),
});
