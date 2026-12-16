import { describe, expect, test } from "vite-plus/test";
import type { EmitResult } from "../../../core/types.js";
import { formatFileChanges } from "./sync_summary.js";

const result: EmitResult = {
	fileChanges: [
		{
			projectId: "app",
			filePath: "/repo/apps/app/package.json",
			changes: [
				{ action: "add", description: 'dependencies["@x/ui"] = "workspace:*"' },
				{
					action: "remove",
					description: 'dependencies["@x/old"] (not imported)',
				},
				{ action: "update", description: "private = true (template)" },
			],
		},
	],
	skippedProjects: [
		{ projectId: "legacy", reason: "its sources were not scanned" },
	],
};

describe("formatFileChanges", () => {
	test("lists changes per file with relative paths", () => {
		expect(formatFileChanges(result, "/repo")).toEqual([
			"app: apps/app/package.json",
			'  + dependencies["@x/ui"] = "workspace:*"',
			'  - dependencies["@x/old"] (not imported)',
			"  ~ private = true (template)",
		]);
	});

	test("nothing when nothing changed", () => {
		expect(
			formatFileChanges({ fileChanges: [], skippedProjects: [] }, "/repo"),
		).toEqual([]);
	});
});
