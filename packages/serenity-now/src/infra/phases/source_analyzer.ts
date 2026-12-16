import { dirname, join, relative, resolve } from "node:path";
import { Effect, type Scope } from "effect";
import { type ConfigurationError, failIfProblems } from "../../core/errors.js";
import {
	isBareSpecifier,
	packageNameFromSpecifier,
} from "../../core/package_name.js";
import { Logger } from "../../core/services.js";
import type {
	ExportRecord,
	ProjectInfo,
	ProjectInventory,
	ProjectScan,
	SourceAnalysis,
	SyncConfig,
	WorkspaceImport,
} from "../../core/types.js";
import { createMatcher } from "../glob/patterns.js";
import { resolvePackageSources } from "../typescript/entry_point.js";
import { collectExports } from "../typescript/exports.js";
import { collectModuleImports } from "../typescript/imports.js";
import {
	openTypeScriptSession,
	ownerLookup,
	type ProjectSources,
	type TypeScriptSources,
} from "../typescript/session.js";

export interface SourceAnalyzerOptions {
	/** Also collect the exports of every shared package's entry point. */
	includeExports: boolean;
	/** The repo root, where the solution tsconfig is. Without it, the solution's references aren't followed. */
	rootDir?: string;
}

/**
 * Reads every project's TypeScript sources: imports, entry points and (when
 * asked) exports. The TypeScript session is closed before this returns.
 */
export const analyzeSources = Effect.fnUntraced(function* (
	inventory: ProjectInventory,
	config: SyncConfig,
	options: SourceAnalyzerOptions,
): Effect.fn.Return<SourceAnalysis, ConfigurationError, Logger | Scope.Scope> {
	const logger = yield* Logger;
	const sources = yield* openTypeScriptSession(
		inventory,
		config.excludePatterns,
		options.rootDir && config.solutionTsconfig
			? join(options.rootDir, config.solutionTsconfig.path)
			: undefined,
	);
	const matchers: ImportMatchers = {
		isIgnoredImport: createMatcher(config.ignoreImports),
		isTestFile: createMatcher(config.testPatterns),
		owner: ownerLookup(Object.values(inventory.projects)),
	};
	const relativeImports: string[] = [];
	const analysis: SourceAnalysis = {
		projects: {},
		entryPoints: {},
		subpaths: {},
		composite: {},
		conditionPackages: {},
		customConditions: {},
	};
	const subpathProblems = new Map<string, string[]>();
	const conditionProblems: string[] = [];

	for (const project of Object.values(inventory.projects)) {
		const projectSources = sources.get(project.id);
		const units = projectSources?.units ?? [];
		analysis.projects[project.id] = scanProject(
			project,
			projectSources,
			inventory,
			matchers,
			relativeImports,
		);
		const packageSources = resolvePackageSources(
			project,
			units,
			config.sourceCondition,
		);
		analysis.entryPoints[project.id] = packageSources.entryPoint;
		analysis.subpaths[project.id] = packageSources.subpaths;
		analysis.conditionPackages[project.id] = packageSources.viaCondition;
		subpathProblems.set(project.id, packageSources.subpathProblems);
		conditionProblems.push(
			...packageSources.conditionProblems.map((p) => `${project.id}: ${p}`),
		);
		for (const unit of units) {
			analysis.customConditions[unit.configPath] = [
				...(unit.project.compilerOptions.customConditions ?? []),
			];
		}
		analysis.composite[project.id] =
			projectSources?.units.find((u) => u.configPath === project.tsconfigPath)
				?.project.compilerOptions.composite === true;
	}

	yield* failIfProblems(
		"These imports reach into another workspace project by relative path. Import the package by name instead, and export the file from its package.json if it isn't exported yet",
		relativeImports,
	);
	yield* failIfProblems(
		`Exports must name their source with the "${config.sourceCondition}" condition`,
		conditionProblems,
	);

	if (options.includeExports) {
		analysis.exports = scanExports(inventory, analysis, sources);
	}

	// Subpaths only matter for packages something imports.
	const imported = new Set(
		Object.values(analysis.projects).flatMap((scan) =>
			scan.status === "scanned"
				? scan.imports.map((imp) => imp.dependencyId)
				: [],
		),
	);
	for (const [id, problems] of subpathProblems) {
		if (!imported.has(id)) continue;
		for (const problem of problems) {
			yield* logger.warn(`${id}: ${problem}; no path is written for it`);
		}
	}

	for (const [id, scan] of Object.entries(analysis.projects)) {
		if (scan.status !== "skipped") continue;
		const message = `${id} was not scanned and will not be modified: ${scan.reason}`;
		// Expected for projects configured as non-TypeScript; anything else is a surprise.
		const expected =
			!sources.has(id) &&
			!inventory.projects[id]?.workspaceConfig.requiresTsconfig;
		yield* expected ? logger.debug(message) : logger.warn(message);
	}
	const scanned = Object.values(analysis.projects).filter(
		(s) => s.status === "scanned",
	);
	yield* logger.debug(
		`→ Scanned ${scanned.reduce((n, s) => n + s.fileCount, 0)} files in ${scanned.length} projects`,
	);
	return analysis;
}, Effect.scoped);

interface ImportMatchers {
	isIgnoredImport: (specifier: string) => boolean;
	/** Matches paths relative to the project root. */
	isTestFile: (relativePath: string) => boolean;
	/** The workspace project a file belongs to. */
	owner: (file: string) => string | undefined;
}

function scanProject(
	project: ProjectInfo,
	sources: ProjectSources | undefined,
	inventory: ProjectInventory,
	{ isIgnoredImport, isTestFile, owner }: ImportMatchers,
	relativeImports: string[],
): ProjectScan {
	if (!sources) {
		return { status: "skipped", reason: "it has no tsconfig.json files" };
	}
	if (sources.files.size === 0) {
		return {
			status: "skipped",
			reason: "its tsconfig files include no source files of its own",
		};
	}

	const imports: WorkspaceImport[] = [];
	const ignored = new Set<string>();
	for (const [file, unit] of sources.files) {
		const sourceFile = unit.project.program.getSourceFile(file);
		if (!sourceFile) continue;
		const relativeFile = relative(project.root, file).replaceAll("\\", "/");
		for (const imp of collectModuleImports(sourceFile)) {
			if (!isBareSpecifier(imp.specifier)) {
				const target = imp.specifier.startsWith(".")
					? owner(resolve(dirname(file), imp.specifier.replace(/\?.*$/, "")))
					: undefined;
				if (target !== undefined && target !== project.id) {
					relativeImports.push(
						`${project.relativeRoot}/${relativeFile} imports "${imp.specifier}", a file of ${target}`,
					);
				}
				continue;
			}
			const dependencyId = packageNameFromSpecifier(imp.specifier);
			if (!inventory.projects[dependencyId]) continue;
			if (isIgnoredImport(imp.specifier)) {
				ignored.add(dependencyId);
				continue;
			}
			imports.push({
				dependencyId,
				specifier: imp.specifier,
				sourceFile: relativeFile,
				isTypeOnly: imp.isTypeOnly,
				bindings: imp.bindings,
				inTestFile: isTestFile(relativeFile),
				configPath: unit.configPath,
			});
		}
	}
	for (const imp of imports) ignored.delete(imp.dependencyId);
	return {
		status: "scanned",
		fileCount: sources.files.size,
		imports,
		ignoredDependencies: [...ignored].sort(),
	};
}

function scanExports(
	inventory: ProjectInventory,
	analysis: SourceAnalysis,
	sources: TypeScriptSources,
): Record<string, ExportRecord[]> {
	const exports: Record<string, ExportRecord[]> = {};
	for (const project of Object.values(inventory.projects)) {
		const entry = analysis.entryPoints[project.id];
		if (
			project.workspaceType !== "shared-package" ||
			entry?.status !== "resolved"
		) {
			continue;
		}
		const entryFile = `${project.root}/${entry.path}`;
		const unit = sources.get(project.id)?.files.get(entryFile);
		exports[project.id] = unit ? collectExports(unit, entryFile) : [];
	}
	return exports;
}
