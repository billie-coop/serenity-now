import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
	nodeFileSystemLayer,
	nodePackageJsonFinderLayer,
} from "./infra/fs/node_fs.js";
import { createRecordingCommandRunner } from "./test_support/commands.js";
import {
	type CapturingLogger,
	createCapturingLogger,
} from "./test_support/logger.js";
import {
	createTempRepo,
	monorepo,
	sharedPackage,
	type TempRepo,
} from "./test_support/temp_repo.js";
import { analyzeWorkspace, syncFiles } from "./workflow.js";

const repos: TempRepo[] = [];
afterEach(() => {
	for (const repo of repos.splice(0)) repo.cleanup();
});

function webImportingUi(): TempRepo {
	const repo = createTempRepo(
		monorepo({
			...sharedPackage("packages/ui", "@x/ui", "export const Button = 1;\n"),
			"apps/web/package.json": { name: "web" },
			"apps/web/tsconfig.json": {},
			"apps/web/src/index.ts": 'import { Button } from "@x/ui";\n',
		}),
	);
	repos.push(repo);
	return repo;
}

function sync(repo: TempRepo, logger: CapturingLogger, dryRun: boolean) {
	const options = { rootDir: repo.root, dryRun };
	return Effect.runPromise(
		analyzeWorkspace(options, { includeExports: false }).pipe(
			Effect.flatMap((workspace) => syncFiles(workspace, options)),
			Effect.provide(
				Layer.mergeAll(
					nodeFileSystemLayer,
					nodePackageJsonFinderLayer,
					createRecordingCommandRunner().layer,
					logger.layer,
				),
			),
		),
	);
}

describe("analyzeWorkspace and syncFiles", () => {
	it("run the phases in order and report the graph", async () => {
		const repo = webImportingUi();
		const logger = createCapturingLogger();

		const result = await sync(repo, logger, false);

		expect(logger.messages.phase).toEqual([
			"Loading Configuration",
			"Discovering Workspace",
			"Analyzing Sources",
			"Resolving Dependency Graph",
			"Updating Files",
		]);
		expect(logger.messages.info).toContain(
			"→ 2 projects, 1 workspace dependencies",
		);
		expect(result.fileChanges.map((c) => c.projectId)).toContain("web");
		expect(repo.readJson("apps/web/package.json").dependencies).toEqual({
			"@x/ui": "workspace:*",
		});
	});

	it("name the last phase for a dry run and write nothing", async () => {
		const repo = webImportingUi();
		const before = repo.read("apps/web/package.json");
		const logger = createCapturingLogger();

		await sync(repo, logger, true);

		expect(logger.messages.phase).toContain("Checking Files");
		expect(logger.messages.phase).not.toContain("Updating Files");
		expect(repo.read("apps/web/package.json")).toBe(before);
	});
});
