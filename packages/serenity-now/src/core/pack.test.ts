import { describe, expect, test } from "vite-plus/test";
import { stripSourceCondition } from "./pack.js";

const SOURCE = "@billie-coop/source";

describe("stripSourceCondition", () => {
	test("removes the condition beside each export", () => {
		expect(
			stripSourceCondition(
				{
					exports: {
						".": { [SOURCE]: "./src/index.ts", default: "./dist/index.js" },
						"./github": {
							[SOURCE]: "./src/github/index.ts",
							default: "./dist/github.js",
						},
						"./package.json": "./package.json",
						"./internal/*": null,
					},
				},
				SOURCE,
			),
		).toEqual([
			{ path: ["exports", ".", SOURCE], value: undefined },
			{ path: ["exports", "./github", SOURCE], value: undefined },
		]);
	});

	test('removes it from "exports" written as the "." conditions', () => {
		expect(
			stripSourceCondition(
				{ exports: { [SOURCE]: "./src/index.ts", default: "./dist/index.js" } },
				SOURCE,
			),
		).toEqual([{ path: ["exports", SOURCE], value: undefined }]);
	});

	test("nothing to remove without the condition or exports", () => {
		expect(
			stripSourceCondition({ exports: "./dist/index.js" }, SOURCE),
		).toEqual([]);
		expect(stripSourceCondition({ main: "./dist/index.js" }, SOURCE)).toEqual(
			[],
		);
	});
});
