import { relative } from "node:path";
import type { EmitResult } from "../../../core/types.js";

const SYMBOLS = { add: "+", remove: "-", update: "~" } as const;

/** Each changed file, with the changes under it. */
export function formatFileChanges(
	result: EmitResult,
	rootDir: string,
): string[] {
	const lines: string[] = [];
	for (const file of result.fileChanges) {
		lines.push(`${file.projectId}: ${relative(rootDir, file.filePath)}`);
		for (const change of file.changes) {
			lines.push(`  ${SYMBOLS[change.action]} ${change.description}`);
		}
	}
	return lines;
}
