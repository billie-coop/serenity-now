import { isJsonObject, type JsonEdit } from "./json.js";
import type { JsonObject } from "./types.js";

/**
 * The edits that take the source condition out of a package.json's
 * `exports`, so the published package doesn't point at source files it
 * doesn't ship. Only the condition beside each export is removed, where
 * serenity-now requires it.
 */
export function stripSourceCondition(
	packageJson: JsonObject,
	condition: string,
): JsonEdit[] {
	const exports = packageJson.exports;
	if (!isJsonObject(exports)) return [];
	const keys = Object.keys(exports);
	if (!keys.some((key) => key.startsWith("."))) {
		return condition in exports
			? [{ path: ["exports", condition], value: undefined }]
			: [];
	}
	return keys.flatMap((key): JsonEdit[] => {
		const value = exports[key];
		return isJsonObject(value) && condition in value
			? [{ path: ["exports", key, condition], value: undefined }]
			: [];
	});
}
