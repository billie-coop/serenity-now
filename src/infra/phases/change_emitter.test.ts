import { describe, expect, it } from "vite-plus/test";
import {
	makeConfig,
	makeGraph,
	makeInventory,
	makeProject,
	ROOT,
} from "../../test_support/builders.js";
import { createRecordingCommandRunner } from "../../test_support/commands.js";
import { createCapturingLogger } from "../../test_support/logger.js";
import { createMemoryFs, type MemoryFs } from "../../test_support/memory_fs.js";
import { runWith } from "../../test_support/run.js";
import { emitChanges } from "./change_emitter.js";

const ui = makeProject("@acme/ui");
const web = makeProject("web", {
	relativeRoot: "apps/web",
	workspaceType: "app",
});
const inventory = makeInventory([web, ui]);

const WEB_PKG = `${ROOT}/apps/web/package.json`;
const WEB_TSCONFIG = `${ROOT}/apps/web/tsconfig.json`;
const UI_PKG = `${ROOT}/packages/ui/package.json`;
const UI_TSCONFIG = `${ROOT}/packages/ui/tsconfig.json`;

const SYNCED_WEB_TSCONFIG = `{
	"compilerOptions": {
		"paths": {
			"@acme/ui": ["../../packages/ui/src/index.ts"],
			"@acme/ui/*": ["../../packages/ui/src/*"]
		}
	},
	"references": [{ "path": "../../packages/ui" }]
}
`;

function files(overrides: Record<string, string> = {}) {
	return {
		[WEB_PKG]: '{\n  "name": "web"\n}\n',
		[WEB_TSCONFIG]: "{}\n",
		[UI_PKG]: '{\n\t"name": "@acme/ui"\n}\n',
		[UI_TSCONFIG]: "{}\n",
		...overrides,
	};
}

async function emit(
	fs: MemoryFs,
	options: { dryRun?: boolean; scanned?: boolean } = {},
) {
	const graph = makeGraph(inventory, { web: ["@acme/ui"] });
	if (options.scanned === false) {
		(graph.projects.web as { scanned: boolean }).scanned = false;
	}
	const logger = createCapturingLogger();
	const result = await runWith(
		emitChanges(graph, inventory, makeConfig(), {
			rootDir: ROOT,
			dryRun: options.dryRun,
		}),
		{ fs, logger },
	);
	return { result, logger };
}

describe("change emitter", () => {
	it("writes package.json and tsconfig.json, keeping comments and indentation", async () => {
		const fs = createMemoryFs(
			files({
				[WEB_PKG]: '{\n  "name": "web", // the app\n  "private": true\n}\n',
				[WEB_TSCONFIG]:
					'{\n\t// strict mode\n\t"compilerOptions": {\n\t\t"strict": true\n\t}\n}\n',
			}),
		);
		const { result, logger } = await emit(fs);

		expect(fs.files[WEB_PKG]).toBe(
			'{\n  "name": "web", // the app\n  "private": true,\n  "dependencies": {\n    "@acme/ui": "workspace:*"\n  }\n}\n',
		);
		const tsconfig = fs.files[WEB_TSCONFIG] as string;
		expect(tsconfig).toContain("\t// strict mode\n");
		expect(tsconfig).toContain('\t\t"strict": true,\n\t\t"paths": {');
		expect(tsconfig).toContain(
			'\t\t\t"@acme/ui": [\n\t\t\t\t"../../packages/ui/src/index.ts"',
		);
		expect(tsconfig).toContain('"path": "../../packages/ui"');

		expect(result.skippedProjects).toEqual([]);
		expect(result.fileChanges).toEqual([
			{
				projectId: "web",
				filePath: WEB_PKG,
				changes: [
					{
						action: "add",
						description: 'dependencies["@acme/ui"] = "workspace:*"',
					},
				],
			},
			{
				projectId: "web",
				filePath: WEB_TSCONFIG,
				changes: [
					{
						action: "add",
						description:
							'paths["@acme/ui"] = ["../../packages/ui/src/index.ts"]',
					},
					{
						action: "add",
						description: 'paths["@acme/ui/*"] = ["../../packages/ui/src/*"]',
					},
					{ action: "add", description: 'reference "../../packages/ui"' },
				],
			},
		]);
		expect(logger.messages.info).toEqual([]);
	});

	it("leaves files untouched on a dry run but still reports the changes", async () => {
		const original = files();
		const fs = createMemoryFs(original);
		const { result, logger } = await emit(fs, { dryRun: true });

		expect(fs.files).toEqual(original);
		expect(result.fileChanges.map((c) => c.filePath)).toEqual([
			WEB_PKG,
			WEB_TSCONFIG,
		]);
		expect(logger.messages.info).toEqual([]);
	});

	it("skips projects whose sources weren't scanned", async () => {
		const original = files();
		const fs = createMemoryFs(original);
		const { result } = await emit(fs, { scanned: false });

		expect(fs.files).toEqual(original);
		expect(result.fileChanges).toEqual([]);
		expect(result.skippedProjects).toEqual([
			{ projectId: "web", reason: "its sources were not scanned" },
		]);
	});

	it("reports nothing for projects already in sync", async () => {
		const original = files({
			[WEB_PKG]:
				'{\n\t"name": "web",\n\t"dependencies": { "@acme/ui": "workspace:*" }\n}\n',
			[WEB_TSCONFIG]: SYNCED_WEB_TSCONFIG,
		});
		const fs = createMemoryFs(original);
		const { result, logger } = await emit(fs);

		expect(fs.files).toEqual(original);
		expect(result.fileChanges).toEqual([]);
		expect(logger.messages.info).toEqual([]);
	});

	it("doesn't touch tsconfig.json for projects without one", async () => {
		const noTsconfig = makeProject("docs", {
			relativeRoot: "apps/docs",
			workspaceType: "app",
			tsconfigPath: undefined,
		});
		const inv = makeInventory([noTsconfig, ui]);
		const fs = createMemoryFs({
			[`${ROOT}/apps/docs/package.json`]: '{ "name": "docs" }',
			[UI_PKG]: '{ "name": "@acme/ui" }',
			[UI_TSCONFIG]: "{}",
		});
		const result = await runWith(
			emitChanges(makeGraph(inv, { docs: ["@acme/ui"] }), inv, makeConfig(), {
				rootDir: ROOT,
			}),
			{ fs },
		);
		expect(result.fileChanges.map((c) => c.filePath)).toEqual([
			`${ROOT}/apps/docs/package.json`,
		]);
	});

	it("fails on a file that isn't a JSON object", async () => {
		const fs = createMemoryFs(files({ [WEB_PKG]: "[]" }));
		await expect(emit(fs)).rejects.toThrow(
			`${WEB_PKG} must contain a JSON object`,
		);
	});

	it("fails with the location of invalid JSON", async () => {
		const fs = createMemoryFs(files({ [WEB_TSCONFIG]: '{\n\t"a": }' }));
		await expect(emit(fs)).rejects.toThrow(`${WEB_TSCONFIG}:2:7: invalid JSON`);
	});

	describe("solution tsconfig", () => {
		const ROOT_TSCONFIG = `${ROOT}/tsconfig.json`;
		const sync = (
			fs: MemoryFs,
			solutionTsconfig = { path: "tsconfig.json", required: false },
			dryRun = false,
		) =>
			runWith(
				emitChanges(
					makeGraph(inventory, { web: ["@acme/ui"] }),
					inventory,
					makeConfig({ solutionTsconfig }),
					{ rootDir: ROOT, dryRun },
				),
				{ fs },
			);

		it("adds the projects missing from its references", async () => {
			const fs = createMemoryFs(
				files({
					[WEB_TSCONFIG]: SYNCED_WEB_TSCONFIG,
					[ROOT_TSCONFIG]:
						'{\n\t"files": [],\n\t"references": [{ "path": "apps/web" }]\n}\n',
				}),
			);
			const result = await sync(fs);
			expect(result.fileChanges.at(-1)).toEqual({
				projectId: "solution",
				filePath: ROOT_TSCONFIG,
				changes: [{ action: "add", description: 'reference "packages/ui"' }],
			});
			expect(JSON.parse(fs.files[ROOT_TSCONFIG] as string).references).toEqual([
				{ path: "apps/web" },
				{ path: "packages/ui" },
			]);
		});

		it("reports drift in a dry run without writing", async () => {
			const before = '{ "files": [] }\n';
			const fs = createMemoryFs(files({ [ROOT_TSCONFIG]: before }));
			const result = await sync(fs, undefined, true);
			expect(result.fileChanges.map((c) => c.projectId)).toContain("solution");
			expect(fs.files[ROOT_TSCONFIG]).toBe(before);
		});

		it("is skipped when the default tsconfig.json doesn't exist", async () => {
			const result = await sync(createMemoryFs(files()));
			expect(result.fileChanges.map((c) => c.projectId)).not.toContain(
				"solution",
			);
		});

		it("fails when a configured solution tsconfig doesn't exist", async () => {
			await expect(
				sync(createMemoryFs(files()), {
					path: "tsconfig.solution.json",
					required: true,
				}),
			).rejects.toThrow(
				`solutionTsconfig is "tsconfig.solution.json", which does not exist in ${ROOT}`,
			);
		});
	});

	describe("formatCommand", () => {
		const sync = (
			fs: MemoryFs,
			commands: ReturnType<typeof createRecordingCommandRunner>,
			dryRun = false,
			logger = createCapturingLogger(),
		) =>
			runWith(
				emitChanges(
					makeGraph(inventory, { web: ["@acme/ui"] }),
					inventory,
					makeConfig({ formatCommand: "vp fmt" }),
					{ rootDir: ROOT, dryRun },
				),
				{ fs, commands, logger },
			);

		it("runs on the files sync changed, relative to the root, and says so", async () => {
			const commands = createRecordingCommandRunner();
			const logger = createCapturingLogger();
			await sync(createMemoryFs(files()), commands, false, logger);
			expect(logger.messages.info).toEqual([
				"→ Formatted 2 file(s) with vp fmt",
			]);
			expect(commands.calls).toEqual([
				{
					command: "vp fmt",
					args: ["apps/web/package.json", "apps/web/tsconfig.json"],
					cwd: ROOT,
				},
			]);
		});

		it("doesn't run in a dry run or when nothing changed", async () => {
			const commands = createRecordingCommandRunner();
			await sync(createMemoryFs(files()), commands, true);
			await sync(
				createMemoryFs(
					files({
						[WEB_PKG]:
							'{ "name": "web", "dependencies": { "@acme/ui": "workspace:*" } }',
						[WEB_TSCONFIG]: SYNCED_WEB_TSCONFIG,
					}),
				),
				commands,
			);
			expect(commands.calls).toEqual([]);
		});

		it("fails with the command's output when it fails", async () => {
			const commands = createRecordingCommandRunner({
				output: "bad file\n",
				exitCode: 2,
			});
			await expect(sync(createMemoryFs(files()), commands)).rejects.toThrow(
				"vp fmt exited with code 2:\nbad file",
			);
		});
	});
});
