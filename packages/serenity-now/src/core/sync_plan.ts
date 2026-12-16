import path, { basename, dirname, join, relative, resolve } from "node:path";
import { deepMerge, isJsonObject, type JsonEdit, jsonEqual } from "./json.js";
import { packageNameFromSpecifier } from "./package_name.js";
import type {
	ChangeEntry,
	JsonObject,
	JsonValue,
	ProjectInventory,
	ResolvedDependency,
	ResolvedProject,
	SyncConfig,
} from "./types.js";

/** The edits needed to bring one file in sync, plus a readable description of them. */
export interface FilePlan {
	edits: JsonEdit[];
	changes: ChangeEntry[];
}

/**
 * Plans package.json changes: template fields, and workspace dependencies that
 * match the project's imports.
 *
 * Only `dependencies` entries are removed. Workspace packages declared in
 * `devDependencies` or `peerDependencies` count as declared and are never
 * removed (they may be used by tooling the import scan can't see). A published
 * package's dependencies that only its test files import go in
 * `devDependencies`, so npm users don't install them. Packages imported only
 * through ignored specifiers are left alone.
 */
export function planPackageJson(
	resolved: ResolvedProject,
	current: JsonObject,
	inventory: ProjectInventory,
	config: SyncConfig,
): FilePlan {
	const plan = planTemplate(
		resolved.project.workspaceConfig.packageJsonTemplate,
		current,
		resolved.project.relativeRoot,
	);
	const doc = plan.merged;
	const version = config.workspaceDependencyVersion;
	const published = resolved.project.workspaceConfig.published;
	const desired = new Set(Object.keys(resolved.dependencies));
	const ignored = new Set(resolved.ignored);
	const dependencies = stringRecord(doc.dependencies);
	const devDependencies = stringRecord(doc.devDependencies);
	const peerDependencies = stringRecord(doc.peerDependencies);
	const devOnly = (name: string) =>
		published && resolved.dependencies[name]?.devOnly === true;

	for (const name of Object.keys(dependencies)) {
		if (!inventory.projects[name] || ignored.has(name)) continue;
		if (!desired.has(name)) {
			plan.edits.push({ path: ["dependencies", name], value: undefined });
			plan.changes.push({
				action: "remove",
				description: `dependencies["${name}"] (not imported)`,
			});
		} else if (devOnly(name) && !(name in peerDependencies)) {
			plan.edits.push({ path: ["dependencies", name], value: undefined });
			plan.changes.push({
				action: "remove",
				description: `dependencies["${name}"] (only test files import it)`,
			});
		}
	}

	for (const name of [...desired].sort()) {
		if (name in peerDependencies) continue;
		const field =
			name in devDependencies || devOnly(name)
				? "devDependencies"
				: "dependencies";
		const existing = (
			field === "devDependencies" ? devDependencies : dependencies
		)[name];
		if (existing === version) continue;
		plan.edits.push({
			path: [field, name],
			value: version,
			sortedInsert: true,
		});
		plan.changes.push({
			action: existing === undefined ? "add" : "update",
			description: `${field}["${name}"] = "${version}"`,
		});
	}

	return { edits: plan.edits, changes: plan.changes };
}

/**
 * Plans tsconfig.json changes: template fields, `paths` for workspace
 * dependencies, `customConditions` for those that name their source with the
 * source condition (which get no `paths`), and `references` to their
 * tsconfig projects.
 *
 * Paths and references that don't point at workspace packages are preserved,
 * and so are those of packages imported only through ignored specifiers.
 */
export function planTsconfig(
	resolved: ResolvedProject,
	current: JsonObject,
	tsconfigPath: string,
	inventory: ProjectInventory,
	sourceCondition: string,
): FilePlan {
	const plan = planTemplate(
		resolved.project.workspaceConfig.tsconfigTemplate,
		current,
		resolved.project.relativeRoot,
	);
	const doc = plan.merged;
	const tsconfigDir = dirname(tsconfigPath);
	const deps = Object.values(resolved.dependencies).sort((a, b) =>
		a.dependency.id.localeCompare(b.dependency.id),
	);
	const desired = new Set(deps.map((d) => d.dependency.id));
	const ignored = new Set(resolved.ignored);

	// paths
	const compilerOptions = isJsonObject(doc.compilerOptions)
		? doc.compilerOptions
		: {};
	const paths = isJsonObject(compilerOptions.paths)
		? compilerOptions.paths
		: {};
	const desiredPaths = new Map<string, string[]>(
		deps.flatMap((dep) => pathsFor(dep, tsconfigDir)),
	);
	for (const key of Object.keys(paths)) {
		const name = packageNameFromSpecifier(key.replace(/\/\*$/, ""));
		const target = inventory.projects[name];
		if (!target || ignored.has(name) || desiredPaths.has(key)) continue;
		if (!desired.has(name)) {
			plan.edits.push({
				path: ["compilerOptions", "paths", key],
				value: undefined,
			});
			plan.changes.push({
				action: "remove",
				description: `paths["${key}"] (not imported)`,
			});
		} else if (resolved.dependencies[name]?.viaCondition) {
			plan.edits.push({
				path: ["compilerOptions", "paths", key],
				value: undefined,
			});
			plan.changes.push({
				action: "remove",
				description: `paths["${key}"] (found through the "${sourceCondition}" condition)`,
			});
		}
	}
	for (const [key, value] of desiredPaths) {
		if (jsonEqual(paths[key], value)) continue;
		plan.edits.push({
			path: ["compilerOptions", "paths", key],
			value,
			sortedInsert: true,
		});
		plan.changes.push({
			action: paths[key] === undefined ? "add" : "update",
			description: `paths["${key}"] = ${JSON.stringify(value)}`,
		});
	}

	// customConditions: set here, or inherited through "extends"
	if (deps.some((dep) => dep.viaCondition)) {
		const own = compilerOptions.customConditions;
		const conditions = Array.isArray(own)
			? own
			: (resolved.customConditions ?? []);
		if (!conditions.includes(sourceCondition)) {
			const value = [...conditions, sourceCondition];
			plan.edits.push({ path: ["compilerOptions", "customConditions"], value });
			plan.changes.push({
				action: Array.isArray(own) ? "update" : "add",
				description: `compilerOptions.customConditions = ${JSON.stringify(value)}`,
			});
		}
	}

	// references
	const currentRefs = Array.isArray(doc.references)
		? doc.references.filter(isJsonObject)
		: [];
	const workspaceRootFor = (refPath: string): string | undefined => {
		const target = resolve(tsconfigDir, refPath);
		return Object.values(inventory.projects).find(
			(p) => p.root === target || p.tsconfigPath === target,
		)?.id;
	};
	const otherRefs: JsonObject[] = [];
	const workspaceRefs = new Map<string, JsonObject>();
	for (const ref of currentRefs) {
		const refPath = typeof ref.path === "string" ? ref.path : "";
		const target = workspaceRootFor(refPath);
		if (target === undefined) {
			otherRefs.push(ref);
		} else if (desired.has(target) || ignored.has(target)) {
			workspaceRefs.set(target, ref);
		} else {
			plan.changes.push({
				action: "remove",
				description: `reference "${refPath}" (not imported)`,
			});
		}
	}
	for (const dep of deps) {
		if (workspaceRefs.has(dep.dependency.id) || !dep.dependency.tsconfigPath) {
			continue;
		}
		const refPath = posix(relative(tsconfigDir, dep.dependency.root));
		workspaceRefs.set(dep.dependency.id, { path: refPath });
		plan.changes.push({ action: "add", description: `reference "${refPath}"` });
	}
	const nextRefs: JsonValue[] = [
		...otherRefs,
		...[...workspaceRefs.values()].sort((a, b) =>
			String(a.path).localeCompare(String(b.path)),
		),
	];
	const refsChanged =
		doc.references === undefined
			? nextRefs.length > 0
			: !jsonEqual(doc.references, nextRefs);
	if (refsChanged) {
		plan.edits.push({ path: ["references"], value: nextRefs });
	}

	return { edits: plan.edits, changes: plan.changes };
}

/**
 * Plans the solution tsconfig's `references`: one for every workspace project
 * with a tsconfig.json, so `tsc --build` checks them all. Missing projects are
 * added at the end; references to anything else (non-workspace tsconfig files)
 * are kept, and references to workspace projects without a tsconfig.json are
 * removed, since `tsc --build` would fail on them.
 */
export function planSolutionTsconfig(
	current: JsonObject,
	solutionPath: string,
	inventory: ProjectInventory,
): FilePlan {
	const plan: FilePlan = { edits: [], changes: [] };
	const solutionDir = dirname(solutionPath);
	const projects = Object.values(inventory.projects);
	const projectAt = (refPath: string) => {
		const target = resolve(solutionDir, refPath);
		return projects.find((p) => p.root === target || p.tsconfigPath === target);
	};

	const listed = new Set<string>();
	const next: JsonValue[] = [];
	const currentRefs = Array.isArray(current.references)
		? current.references
		: [];
	for (const ref of currentRefs) {
		const refPath =
			isJsonObject(ref) && typeof ref.path === "string" ? ref.path : undefined;
		const project = refPath === undefined ? undefined : projectAt(refPath);
		if (project && !project.tsconfigPath) {
			plan.changes.push({
				action: "remove",
				description: `reference "${refPath}" (${project.id} has no tsconfig.json)`,
			});
			continue;
		}
		if (project) listed.add(project.id);
		next.push(ref);
	}
	const missing = projects
		.filter((p) => p.tsconfigPath && !listed.has(p.id))
		.map((p) => posix(relative(solutionDir, p.root)))
		.sort();
	for (const refPath of missing) {
		next.push({ path: refPath });
		plan.changes.push({ action: "add", description: `reference "${refPath}"` });
	}
	if (plan.changes.length > 0) {
		plan.edits.push({ path: ["references"], value: next });
	}
	return plan;
}

/**
 * The `paths` entries for one dependency, each pointing at source files. A
 * package that names its source with the source condition gets none:
 * TypeScript resolves its exports through `customConditions`. Any other
 * package's name maps to its entry point, `<name>/*` to its entry point's
 * directory, plus an entry for each exact (non-pattern) subpath export that
 * `<name>/*` wouldn't find.
 */
function pathsFor(
	dep: ResolvedDependency,
	tsconfigDir: string,
): Array<[string, string[]]> {
	if (dep.viaCondition || dep.entryPoint === undefined) return [];
	const id = dep.dependency.id;
	const at = (file: string) =>
		posix(join(relative(tsconfigDir, dep.dependency.root), file));
	const entries: Array<[string, string[]]> = [[id, [at(dep.entryPoint)]]];
	const wildcardDir = path.posix.dirname(posix(dep.entryPoint));
	entries.push([`${id}/*`, [at(path.posix.join(wildcardDir, "*"))]]);
	for (const { subpath, targets } of dep.subpaths) {
		const [target] = targets;
		if (subpath.includes("*") || target === undefined) continue;
		if (!foundBy(path.posix.join(wildcardDir, subpath), target)) {
			entries.push([`${id}/${subpath}`, targets.map(at)]);
		}
	}
	return entries;
}

/**
 * Whether TypeScript resolving `specifierPath` (a path without an extension,
 * as `<name>/*` maps it) lands on `target`: the same file, the file with a
 * TypeScript or JavaScript extension added, or the directory's index file.
 */
function foundBy(specifierPath: string, target: string): boolean {
	const base = target.replace(/(\.d)?\.[cm]?[jt]sx?$/, "");
	return (
		target === specifierPath ||
		base === specifierPath ||
		base === `${specifierPath}/index`
	);
}

/**
 * Plans the edits that apply a workspace template to a document. Objects merge
 * recursively; any other value replaces what's there. `{{projectDir}}` in
 * strings becomes the project's directory name.
 */
function planTemplate(
	template: JsonObject | undefined,
	current: JsonObject,
	relativeRoot: string,
): FilePlan & { merged: JsonObject } {
	const plan: FilePlan = { edits: [], changes: [] };
	if (!template) return { ...plan, merged: current };

	const substituted = substitute(template, {
		projectDir: basename(relativeRoot),
	}) as JsonObject;

	const walk = (
		tmpl: JsonObject,
		cur: JsonValue | undefined,
		path: string[],
	): void => {
		for (const [key, value] of Object.entries(tmpl)) {
			const existing = isJsonObject(cur) ? cur[key] : undefined;
			if (isJsonObject(value) && isJsonObject(existing)) {
				walk(value, existing, [...path, key]);
			} else if (!jsonEqual(existing, value)) {
				plan.edits.push({ path: [...path, key], value });
				plan.changes.push({
					action: existing === undefined ? "add" : "update",
					description: `${[...path, key].join(".")} = ${JSON.stringify(value)} (template)`,
				});
			}
		}
	};
	walk(substituted, current, []);

	return { ...plan, merged: deepMerge(current, substituted) };
}

function substitute(value: JsonValue, vars: Record<string, string>): JsonValue {
	if (typeof value === "string") {
		return value.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
			name in vars ? (vars[name] as string) : match,
		);
	}
	if (Array.isArray(value)) return value.map((v) => substitute(v, vars));
	if (isJsonObject(value)) {
		return Object.fromEntries(
			Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]),
		);
	}
	return value;
}

function stringRecord(value: JsonValue | undefined): Record<string, string> {
	if (!isJsonObject(value)) return {};
	const result: Record<string, string> = {};
	for (const [key, v] of Object.entries(value)) {
		if (typeof v === "string") result[key] = v;
	}
	return result;
}

function posix(path: string): string {
	return path.replaceAll("\\", "/");
}
