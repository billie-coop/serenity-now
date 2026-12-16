import { Context, type Effect } from "effect";
import type { CommandError, FileError } from "./errors.js";

/** Progress and problems, as the CLI prints them. */
export class Logger extends Context.Service<
	Logger,
	{
		readonly phase: (message: string) => Effect.Effect<void>;
		readonly info: (message: string) => Effect.Effect<void>;
		readonly warn: (message: string) => Effect.Effect<void>;
		readonly error: (message: string) => Effect.Effect<void>;
		readonly debug: (message: string) => Effect.Effect<void>;
		readonly success: (message: string) => Effect.Effect<void>;
		/** Every warning logged so far. */
		readonly warnings: Effect.Effect<readonly string[]>;
	}
>()("@billie-coop/serenity-now/Logger") {}

/** The files serenity-now reads and writes: configs, package.json, tsconfig.json and pack's backup. */
export class FileSystem extends Context.Service<
	FileSystem,
	{
		readonly fileExists: (path: string) => Effect.Effect<boolean, FileError>;
		readonly readText: (path: string) => Effect.Effect<string, FileError>;
		/** Writes the file, creating its directory if needed. */
		readonly writeText: (
			path: string,
			contents: string,
		) => Effect.Effect<void, FileError>;
		readonly removeFile: (path: string) => Effect.Effect<void, FileError>;
	}
>()("@billie-coop/serenity-now/FileSystem") {}

/** Lists the package.json files (relative to rootDir, with forward slashes) the workspace globs match. */
export class PackageJsonFinder extends Context.Service<
	PackageJsonFinder,
	{
		readonly find: (
			rootDir: string,
			include: readonly string[],
			exclude: readonly string[],
		) => Effect.Effect<readonly string[], FileError>;
	}
>()("@billie-coop/serenity-now/PackageJsonFinder") {}

/** Runs a shell command, such as the configured `formatCommand`. */
export class CommandRunner extends Context.Service<
	CommandRunner,
	{
		/** Runs `command` in `cwd` with `args` appended, each passed as one argument. */
		readonly run: (
			command: string,
			args: readonly string[],
			cwd: string,
		) => Effect.Effect<void, CommandError>;
	}
>()("@billie-coop/serenity-now/CommandRunner") {}
