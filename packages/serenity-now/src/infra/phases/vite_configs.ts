import { join } from "node:path";
import { Effect } from "effect";
import type { FileError } from "../../core/errors.js";
import { FileSystem, Logger } from "../../core/services.js";
import type { ResolvedGraph, SyncConfig } from "../../core/types.js";

/** The Vite, vp and Vitest config files a project can have in its root. */
export const VITE_CONFIG_FILES = ["vite", "vitest"].flatMap((name) =>
	["ts", "mts", "cts", "js", "mjs", "cjs"].map(
		(ext) => `${name}.config.${ext}`,
	),
);

/**
 * Warns about each Vite, vp or Vitest config in the root of a project that
 * imports a package by its source condition, when the config doesn't mention
 * the condition. Sync writes the tsconfig half (customConditions), but not
 * Vite's, so without it Vite and Vitest look for build output a clean checkout
 * doesn't have. A warning, not an error: the config may set the condition in
 * a way a text search can't see.
 */
export const warnViteConfigsWithoutCondition = Effect.fnUntraced(function* (
	graph: ResolvedGraph,
	config: SyncConfig,
): Effect.fn.Return<void, FileError, FileSystem | Logger> {
	const fs = yield* FileSystem;
	const logger = yield* Logger;
	const condition = config.sourceCondition;
	for (const { project, scanned, dependencies } of Object.values(
		graph.projects,
	)) {
		if (!scanned) continue;
		const viaCondition = Object.values(dependencies)
			.filter((dep) => dep.viaCondition)
			.map((dep) => dep.dependency.id)
			.sort();
		if (viaCondition.length === 0) continue;
		for (const file of VITE_CONFIG_FILES) {
			const path = join(project.root, file);
			if (!(yield* fs.fileExists(path))) continue;
			if ((yield* fs.readText(path)).includes(condition)) continue;
			yield* logger.warn(
				`${project.id}: ${project.relativeRoot}/${file} doesn't mention "${condition}", but ${project.id} imports ${viaCondition.join(", ")}, which name their source with it. Add it to resolve.conditions and ssr.resolve.conditions (see "Vite, vp and Vitest" in serenity-now's README), or Vite and Vitest look for build output a clean checkout doesn't have.`,
			);
		}
	}
});
