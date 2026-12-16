import { existsSync } from "node:fs";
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

/**
 * Build output directories and the source directories they come from: the
 * workspace type's `build` setting first, then each tsconfig's outDir and
 * rootDir.
 */
interface OutputMapping {
	outDir: string;
	rootDir: string;
	/** Says where the mapping comes from, in messages. */
	source: string;
}

function outputMappings(
	project: ProjectInfo,
	units: ConfigUnit[],
): OutputMapping[] {
	const mappings: OutputMapping[] = [];
	const build = project.workspaceConfig.build;
	if (build) {
		mappings.push({
			outDir: resolve(project.root, build.outDir),
			rootDir: resolve(project.root, build.rootDir),
			source: `"build" in its workspace type`,
		});
	}
	for (const unit of units) {
		if (unit.outDir) {
			mappings.push({
				outDir: unit.outDir,
				rootDir: unit.rootDir,
				source: unit.configPath,
			});
		}
	}
	return mappings;
}

/** For a missing file that looks like build output rather than TypeScript source. */
function buildHint(path: string): string {
	return /\.[cm]?tsx?$/.test(path) && !isDeclarationFile(path)
		? ""
		: "; if it's build output, set \"build\" on the package's workspace type";
}

/**
 * Finds the TypeScript source file behind a package's declared entry point.
 *
 * The entry point is what package.json declares: the "." export ("exports"
 * takes precedence, as in Node), otherwise "types"/"typings", otherwise
 * "module"/"main". If that path is build output (inside the workspace type's
 * `build.outDir` or a tsconfig's outDir), it's mapped back to the source in the
 * matching rootDir. A hand-written declaration file (outside any outDir) is
 * used as-is. Nothing else is assumed: a package that declares no entry point
 * is unresolved.
 */
export function resolveSourceEntryPoint(
	project: ProjectInfo,
	units: ConfigUnit[],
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

	const mapped = mapBuildOutput(target, outputMappings(project, units));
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
			reason: `${declared.field} points to ${declared.path}, which is not a source file and is not inside any outDir${buildHint(target)}`,
		};
	}
	if (!existsSync(target)) {
		return {
			status: "unresolved",
			reason: `${declared.field} points to ${declared.path}, which does not exist${buildHint(target)}`,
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
export function resolveSubpathExports(
	project: ProjectInfo,
	units: ConfigUnit[],
): { subpaths: SubpathExport[]; problems: string[] } {
	const exports = project.packageJson.exports;
	const subpaths: SubpathExport[] = [];
	const problems: string[] = [];
	if (!isJsonObject(exports)) return { subpaths, problems };
	const mappings = outputMappings(project, units);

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
				`exports["${key}"] points to ${declared}, which does not exist${buildHint(target)}`,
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
