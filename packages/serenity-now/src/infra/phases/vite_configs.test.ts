import { describe, expect, it } from "vite-plus/test";
import {
	makeConfig,
	makeGraph,
	makeInventory,
	makeProject,
	ROOT,
} from "../../test_support/builders.js";
import { createCapturingLogger } from "../../test_support/logger.js";
import { createMemoryFs } from "../../test_support/memory_fs.js";
import { runWith } from "../../test_support/run.js";
import { warnViteConfigsWithoutCondition } from "./vite_configs.js";

const SOURCE = "@billie-coop/source";
const web = makeProject("web", {
	relativeRoot: "apps/web",
	workspaceType: "app",
});
const lib = makeProject("@x/lib", { workspaceConfig: { published: true } });
const ui = makeProject("@x/ui");
const inventory = makeInventory([web, lib, ui]);

async function warningsFor(
	files: Record<string, string>,
	viaCondition = true,
): Promise<readonly string[]> {
	const graph = makeGraph(inventory, { web: ["@x/lib", "@x/ui"] });
	const dep = graph.projects.web?.dependencies["@x/lib"];
	if (dep) dep.viaCondition = viaCondition;
	const logger = createCapturingLogger();
	await runWith(warnViteConfigsWithoutCondition(graph, makeConfig()), {
		fs: createMemoryFs(files),
		logger,
	});
	return logger.messages.warn;
}

describe("warnViteConfigsWithoutCondition", () => {
	it("warns about a Vite config without the condition in a project that imports by it", async () => {
		expect(
			await warningsFor({
				[`${ROOT}/apps/web/vite.config.ts`]: "export default {};",
				[`${ROOT}/apps/web/vitest.config.mts`]: "export default {};",
			}),
		).toEqual(
			["vite.config.ts", "vitest.config.mts"].map(
				(file) =>
					`web: apps/web/${file} doesn't mention "${SOURCE}", but web imports @x/lib, which name their source with it. Add it to resolve.conditions and ssr.resolve.conditions (see "Vite, vp and Vitest" in serenity-now's README), or Vite and Vitest look for build output a clean checkout doesn't have.`,
			),
		);
	});

	it("is quiet when the config mentions the condition, there's no config, or nothing is imported by it", async () => {
		expect(
			await warningsFor({
				[`${ROOT}/apps/web/vite.config.ts`]: `const conditions = ["${SOURCE}"];`,
			}),
		).toEqual([]);
		expect(await warningsFor({})).toEqual([]);
		expect(
			await warningsFor(
				{ [`${ROOT}/apps/web/vite.config.ts`]: "export default {};" },
				false,
			),
		).toEqual([]);
	});
});
