import { existsSync, globSync, statSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { isJsonObject } from "../../core/json.js";
import type {
	EntryPointResolution,
	JsonValue,
	PackageJson,
	ProjectInfo,
	SubpathExport,
} from "../../core/types.js";
import type { ConfigUnit } from "./session.js";

/** Conditions checked, in order, when "exports" maps "." to a conditions object. */
const EXPORT_CONDITIONS = ["types", "import", "default", "require"];

/** Build output extension → source extensions it may have been compiled from. */
const OUTPUT_TO_SOURCE: Array<[string, string[]]> = [
	[".d.ts", [".ts", ".tsx"]],
	[".d.mts", [".mts"]],
	[".d.cts", [".cts"]],
	[".js", [".ts", ".tsx", ".js", ".jsx"]],
	[".jsx", [".tsx", ".jsx"]],
	[".mjs", [".mts", ".mjs"]],
	[".cjs", [".cts", ".cjs"]],
];

const SOURCE_EXTENSIONS = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
];

/** A tsconfig's outDir and the rootDir its output is built from. */
interface OutputMapping {
	outDir: string;
	rootDir: string;
	/** The tsconfig, named in messages. */
	source: string;
}

function outputMappings(units: ConfigUnit[]): OutputMapping[] {
	return units.flatMap((unit) =>
		unit.outDir
			? [
					{
						outDir: unit.outDir,
						rootDir: unit.rootDir,
						source: unit.configPath,
					},
				]
			: [],
	);
}

/** For a missing file that looks like build output rather than TypeScript source. */
function buildHint(path: string, sourceCondition: string): string {
	return /\.[cm]?tsx?$/.test(path) && !isDeclarationFile(path)
		? ""
		: `; if it's build output, name its source with the "${sourceCondition}" export condition`;
}

/** Where a package's sources are, as its package.json declares them. */
export interface PackageSources {
	entryPoint: EntryPointResolution;
	subpaths: SubpathExport[];
	/**
	 * Its exports name their source with the source condition, so TypeScript
	 * resolves it through `customConditions` and it gets no `paths`.
	 */
	viaCondition: boolean;
	/** Subpaths whose files can't be found (a warning, when the package is imported). */
	subpathProblems: string[];
	/** Exports that don't name an existing source with the condition (fatal). */
	conditionProblems: string[];
}

/**
 * Finds a package's sources. A published package, or any package whose
 * exports use the source condition, must name the source of every export
 * with it (see resolveConditionSources). Any other package's entry point
 * and subpaths are what its exports declare, with build output in a
 * tsconfig outDir mapped back to its rootDir.
 */
export function resolvePackageSources(
	project: ProjectInfo,
	units: ConfigUnit[],
	sourceCondition: string,
): PackageSources {
	if (
		project.workspaceConfig.published ||
		usesCondition(project.packageJson.exports, sourceCondition)
	) {
		return resolveConditionSources(project, sourceCondition);
	}
	const { subpaths, problems } = resolveSubpathExports(
		project,
		units,
		sourceCondition,
	);
	return {
		entryPoint: resolveSourceEntryPoint(project, units, sourceCondition),
		subpaths,
		viaCondition: false,
		subpathProblems: problems,
		conditionProblems: [],
	};
}

function usesCondition(
	value: JsonValue | undefined,
	condition: string,
): boolean {
	if (Array.isArray(value))
		return value.some((v) => usesCondition(v, condition));
	if (!isJsonObject(value)) return false;
	return Object.entries(value).some(
		([key, v]) => key === condition || usesCondition(v, condition),
	);
}

/**
 * Reads the source of every export from the source condition, which must be
 * each export's first condition (TypeScript takes the first condition it
 * knows, in order, so one after "types" would never be used). Its value is a
 * path or an object of conditions (`{ "types": …, "default": … }`). Each
 * TypeScript source it names must exist (for a `*` pattern, match at least
 * one file); other files (declarations, JavaScript, data) may be built, so
 * aren't checked. An export whose targets are all non-code files (a README,
 * JSON) needs no condition: it's the same file in the repo and on npm.
 * Exports set to `null` are skipped.
 */
function resolveConditionSources(
	project: ProjectInfo,
	condition: string,
): PackageSources {
	const result: PackageSources = {
		entryPoint: {
			status: "unresolved",
			reason: '"exports" does not define a "." entry point',
		},
		subpaths: [],
		viaCondition: true,
		subpathProblems: [],
		conditionProblems: [],
	};
	const exports = project.packageJson.exports;
	if (exports === undefined) {
		result.entryPoint = {
			status: "unresolved",
			reason: `package.json declares no "exports"`,
		};
		result.conditionProblems.push(
			`package.json declares no "exports"; a published package names the source of each export with the "${condition}" condition`,
		);
		return result;
	}
	const entries: Array<[string, JsonValue]> =
		isJsonObject(exports) && Object.keys(exports).some((k) => k.startsWith("."))
			? Object.entries(exports)
			: [[".", exports]];

	for (const [key, value] of entries) {
		if (value === null) continue;
		const field = `exports["${key}"]`;
		const keys = isJsonObject(value) ? Object.keys(value) : [];
		const source = isJsonObject(value) ? value[condition] : undefined;
		if (source === undefined) {
			if (!exportTargets(value).every(isNonCode)) {
				result.conditionProblems.push(
					`${field} has no "${condition}" condition naming its source`,
				);
			}
			continue;
		}
		if (keys[0] !== condition) {
			result.conditionProblems.push(
				`${field}: "${condition}" must be the first condition, or TypeScript picks "${keys[0]}" before it`,
			);
			continue;
		}
		const sourcePath = pickExport(source);
		if (sourcePath === undefined) {
			result.conditionProblems.push(
				`${field}["${condition}"] must be a path to the source file, or an object of conditions`,
			);
			continue;
		}
		const missing = exportTargets(source).filter(
			(path) =>
				isTypeScriptSource(path) &&
				!(path.includes("*")
					? patternMatchesFile(project.root, path)
					: existsSync(resolve(project.root, path)) &&
						statSync(resolve(project.root, path)).isFile()),
		);
		if (missing.length > 0) {
			result.conditionProblems.push(
				...missing.map(
					(path) =>
						`${field}["${condition}"] points to ${path}, which ${path.includes("*") ? "matches no file" : "does not exist"}`,
				),
			);
			continue;
		}
		const target = resolve(project.root, sourcePath);
		const relativeTarget = relativePath(project, target);
		if (key === ".") {
			result.entryPoint = { status: "resolved", path: relativeTarget };
		} else {
			result.subpaths.push({
				subpath: key.slice(2),
				targets: [relativeTarget],
			});
		}
	}
	return result;
}

/** Every path an export names, through nested conditions. */
function exportTargets(value: JsonValue): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.flatMap(exportTargets);
	if (isJsonObject(value)) return Object.values(value).flatMap(exportTargets);
	return [];
}

const CODE_EXTENSION = /\.(d\.)?[cm]?[jt]sx?$/;

/** A README, JSON, CSS or other file that isn't JavaScript, TypeScript or a declaration. */
function isNonCode(path: string): boolean {
	return !CODE_EXTENSION.test(path);
}

/** A TypeScript source file (not a declaration file), which is never build output. */
function isTypeScriptSource(path: string): boolean {
	return /\.[cm]?tsx?$/.test(path) && !isDeclarationFile(path);
}

/** Whether a `*` export target (where `*` may span directories) matches a file. */
function patternMatchesFile(root: string, pattern: string): boolean {
	const glob = pattern.replace(/^\.\//, "").replace("*", "**/*");
	return globSync(glob, { cwd: root, exclude: ["**/node_modules"] }).length > 0;
}

/**
 * Finds the TypeScript source file behind a package's declared entry point.
 *
 * The entry point is what package.json declares: the "." export ("exports"
 * takes precedence, as in Node), otherwise "types"/"typings", otherwise
 * "module"/"main". If that path is build output inside a tsconfig's outDir,
 * it's mapped back to the source in the tsconfig's rootDir. A hand-written declaration file (outside any outDir) is
 * used as-is. Nothing else is assumed: a package that declares no entry point
 * is unresolved.
 */
function resolveSourceEntryPoint(
	project: ProjectInfo,
	units: ConfigUnit[],
	sourceCondition: string,
): EntryPointResolution {
	const declared = declaredEntryPoint(project.packageJson);
	if (!declared) {
		return {
			status: "unresolved",
			reason:
				'package.json declares no entry point ("exports", "types" or "main")',
		};
	}
	if ("error" in declared) {
		return { status: "unresolved", reason: declared.error };
	}

	const target = resolve(project.root, declared.path);
	const found = (path: string): EntryPointResolution => ({
		status: "resolved",
		path: relativePath(project, path),
	});

	const mapped = mapBuildOutput(target, outputMappings(units));
	if (mapped) {
		if ("source" in mapped) return found(mapped.source);
		return {
			status: "unresolved",
			reason: `${declared.field} points to ${declared.path} (build output, per ${mapped.mapping.source}), but no matching source file exists under ${mapped.mapping.rootDir}`,
		};
	}

	if (
		!isDeclarationFile(target) &&
		!SOURCE_EXTENSIONS.includes(extname(target))
	) {
		return {
			status: "unresolved",
			reason: `${declared.field} points to ${declared.path}, which is not a source file and is not inside any outDir${buildHint(target, sourceCondition)}`,
		};
	}
	if (!existsSync(target)) {
		return {
			status: "unresolved",
			reason: `${declared.field} points to ${declared.path}, which does not exist${buildHint(target, sourceCondition)}`,
		};
	}
	return found(target);
}

/**
 * The subpaths a package's `exports` offers besides ".", each mapped to the
 * files behind it the way the entry point is: build output to its source,
 * anything else as-is. A `*` pattern maps to patterns. Subpaths excluded with
 * `null` are left out, and so are ones whose files can't be found (listed in
 * `problems`).
 */
function resolveSubpathExports(
	project: ProjectInfo,
	units: ConfigUnit[],
	sourceCondition: string,
): { subpaths: SubpathExport[]; problems: string[] } {
	const exports = project.packageJson.exports;
	const subpaths: SubpathExport[] = [];
	const problems: string[] = [];
	if (!isJsonObject(exports)) return { subpaths, problems };
	const mappings = outputMappings(units);

	for (const [key, value] of Object.entries(exports)) {
		if (!key.startsWith("./") || value === null) continue;
		const declared = pickExport(value);
		if (!declared) continue;
		const subpath = key.slice(2);
		const target = resolve(project.root, declared);

		if (key.includes("*")) {
			const mapped = mapBuildOutputPattern(target, mappings);
			subpaths.push({
				subpath,
				targets: (mapped ?? [target]).map((t) => relativePath(project, t)),
			});
			continue;
		}

		const mapped = mapBuildOutput(target, mappings);
		if (mapped && !("source" in mapped)) {
			problems.push(
				`exports["${key}"] points to ${declared} (build output, per ${mapped.mapping.source}), but no matching source file exists under ${mapped.mapping.rootDir}`,
			);
			continue;
		}
		const file = mapped ? mapped.source : target;
		if (!existsSync(file)) {
			problems.push(
				`exports["${key}"] points to ${declared}, which does not exist${buildHint(target, sourceCondition)}`,
			);
			continue;
		}
		subpaths.push({ subpath, targets: [relativePath(project, file)] });
	}
	return { subpaths, problems };
}

/**
 * If `target` is inside a mapping's outDir, the source it was built from (or,
 * when none exists, the mapping it should have come from). Undefined when it
 * isn't build output.
 */
function mapBuildOutput(
	target: string,
	mappings: OutputMapping[],
): { source: string } | { mapping: OutputMapping } | undefined {
	for (const mapping of mappings) {
		if (!target.startsWith(mapping.outDir + sep)) continue;
		const withoutDir = join(mapping.rootDir, relative(mapping.outDir, target));
		const [outputExt, sourceExts] =
			OUTPUT_TO_SOURCE.find(([ext]) => withoutDir.endsWith(ext)) ?? [];
		if (!outputExt || !sourceExts) continue;
		const base = withoutDir.slice(0, -outputExt.length);
		const source = sourceExts.map((ext) => base + ext).find(existsSync);
		return source ? { source } : { mapping };
	}
	return undefined;
}

/** Like mapBuildOutput, for a `*` pattern: every source pattern it may come from. */
function mapBuildOutputPattern(
	target: string,
	mappings: OutputMapping[],
): string[] | undefined {
	for (const mapping of mappings) {
		if (!target.startsWith(mapping.outDir + sep)) continue;
		const withoutDir = join(mapping.rootDir, relative(mapping.outDir, target));
		const [outputExt, sourceExts] =
			OUTPUT_TO_SOURCE.find(([ext]) => withoutDir.endsWith(ext)) ?? [];
		if (!outputExt || !sourceExts) return [withoutDir];
		const base = withoutDir.slice(0, -outputExt.length);
		return sourceExts.map((ext) => base + ext);
	}
	return undefined;
}

function relativePath(project: ProjectInfo, path: string): string {
	return relative(project.root, path).replaceAll("\\", "/");
}

type DeclaredEntryPoint = { field: string; path: string } | { error: string };

function declaredEntryPoint(pkg: PackageJson): DeclaredEntryPoint | undefined {
	if (pkg.exports !== undefined) {
		const path = pickExport(pkg.exports);
		return path
			? { field: '"exports"', path }
			: { error: '"exports" does not define a "." entry point' };
	}
	const types = pkg.types ?? pkg.typings;
	if (types) return { field: '"types"', path: types };
	const main = pkg.module ?? pkg.main;
	if (main) return { field: pkg.module ? '"module"' : '"main"', path: main };
	return undefined;
}

function pickExport(value: JsonValue): string | undefined {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) {
		for (const item of value) {
			const picked = pickExport(item);
			if (picked) return picked;
		}
		return undefined;
	}
	if (!isJsonObject(value)) return undefined;

	const keys = Object.keys(value);
	if (keys.some((k) => k.startsWith("."))) {
		const root = value["."];
		return root === undefined ? undefined : pickExport(root);
	}
	for (const condition of EXPORT_CONDITIONS) {
		const nested = value[condition];
		if (nested !== undefined) {
			const picked = pickExport(nested);
			if (picked) return picked;
		}
	}
	return undefined;
}

function isDeclarationFile(path: string): boolean {
	return /\.d\.[cm]?ts$/.test(path);
}
