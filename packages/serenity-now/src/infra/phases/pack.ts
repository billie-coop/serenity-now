import { join } from "node:path";
import { Effect } from "effect";
import {
	type ConfigurationError,
	configurationError,
	type FileError,
} from "../../core/errors.js";
import { isJsonObject } from "../../core/json.js";
import { stripSourceCondition } from "../../core/pack.js";
import { FileSystem, Logger } from "../../core/services.js";
import { applyJsonEdits, parseJsonc } from "../json/jsonc.js";

/**
 * Where prepack keeps the package.json it changed, for postpack. Inside
 * node_modules, which npm and Bun never pack.
 */
export const PACK_BACKUP = "node_modules/.cache/serenity-now/package.json";

/**
 * Run as a published package's `prepack` script: takes the source condition
 * out of its package.json, so the packed package.json doesn't point at source
 * files the package doesn't ship. The original is kept for postpack.
 */
export const prepack = Effect.fnUntraced(function* (
	packageDir: string,
	condition: string,
): Effect.fn.Return<void, ConfigurationError | FileError, FileSystem | Logger> {
	const fs = yield* FileSystem;
	const logger = yield* Logger;
	const packageJsonPath = join(packageDir, "package.json");
	const backupPath = join(packageDir, PACK_BACKUP);
	if (yield* fs.fileExists(backupPath)) {
		return yield* configurationError(
			`${backupPath} exists, so an earlier pack didn't finish. Run serenity-now postpack in ${packageDir} to put package.json back, then pack again.`,
		);
	}
	const text = yield* fs.readText(packageJsonPath);
	const packageJson = yield* parseJsonc(text, packageJsonPath);
	if (!isJsonObject(packageJson)) {
		return yield* configurationError(
			`${packageJsonPath} must contain a JSON object`,
		);
	}
	const edits = stripSourceCondition(packageJson, condition);
	yield* fs.writeText(backupPath, text);
	yield* fs.writeText(packageJsonPath, applyJsonEdits(text, edits));
	yield* logger.info(
		`→ Removed the "${condition}" condition from ${edits.length} export(s) for packing; postpack puts it back`,
	);
});

/** Run as the `postpack` script: puts back the package.json prepack changed. */
export const postpack = Effect.fnUntraced(function* (
	packageDir: string,
): Effect.fn.Return<void, ConfigurationError | FileError, FileSystem> {
	const fs = yield* FileSystem;
	const backupPath = join(packageDir, PACK_BACKUP);
	if (!(yield* fs.fileExists(backupPath))) {
		return yield* configurationError(
			`${backupPath} doesn't exist: serenity-now prepack didn't run in ${packageDir}, so there's nothing to put back`,
		);
	}
	yield* fs.writeText(
		join(packageDir, "package.json"),
		yield* fs.readText(backupPath),
	);
	yield* fs.removeFile(backupPath);
});
