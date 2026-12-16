import { isAbsolute, join } from "node:path";
import { Effect, Result, Schema, type SchemaIssue } from "effect";
import {
	ConfigCreated,
	ConfigurationError,
	configurationError,
	type FileError,
} from "../../core/errors.js";
import { FileSystem, Logger } from "../../core/services.js";
import {
	type JsonObject,
	type JsonValue,
	type RepoManagerOptions,
	type SyncConfig,
	WORKSPACE_SUB_TYPES,
	type WorkspaceTypeConfig,
} from "../../core/types.js";
import { parseJsonc } from "../json/jsonc.js";
import { CONFIG_TEMPLATE, DEFAULT_CONFIG_FILENAME } from "./config_template.js";

const REMOVED_KEYS: Record<string, string> = {
	tsconfig:
		'"tsconfig" was removed; its options (incremental, preserveOutDir, typeOnlyInDevDependencies) never had any effect',
	enforceNamePrefix:
		'top-level "enforceNamePrefix" was removed; set it per entry in "workspaceTypes"',
};

/** Workspace type options that were removed, and what replaced them. */
const REMOVED_WORKSPACE_TYPE_KEYS: Record<string, string> = {
	build:
		'"build" was removed; name the source of each export in package.json with the source condition (see "sourceCondition")',
};

/** The export condition that names a package's source, by default. */
export const DEFAULT_SOURCE_CONDITION = "@billie-coop/source";

/**
 * Each schema says how to describe a wrong value: `expected` gives
 * `"<field>" must be <expected>`, and `problem` writes the whole sentence.
 */
type Problem = (field: string) => string;

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown).annotate({
	expected: "an object",
});
const StringArray = Schema.Array(Schema.String).annotate({
	expected: "an array of strings",
});

const WorkspaceTypeSchema = Schema.Struct({
	type: Schema.Literals(["app", "shared-package"]).annotate({
		problem: ((field) =>
			`${field} must be "app" or "shared-package"`) satisfies Problem,
	}),
	subType: Schema.optionalKey(
		Schema.Literals(WORKSPACE_SUB_TYPES).annotate({
			problem: ((field) =>
				`${field} must be one of: ${WORKSPACE_SUB_TYPES.join(", ")}`) satisfies Problem,
		}),
	),
	requiresTsconfig: Schema.optionalKey(
		Schema.Boolean.annotate({ expected: "a boolean" }),
	),
	// `false` explicitly opts out of a prefix.
	enforceNamePrefix: Schema.optionalKey(
		Schema.Union([Schema.String, Schema.Literal(false)]).annotate({
			expected: "a string",
		}),
	),
	packageJsonTemplate: Schema.optionalKey(JsonObjectSchema),
	tsconfigTemplate: Schema.optionalKey(JsonObjectSchema),
	published: Schema.optionalKey(
		Schema.Boolean.annotate({ expected: "a boolean" }),
	),
}).annotate({
	problem: ((field) => `${field} must be an object`) satisfies Problem,
});

/** Files whose imports count as test-only when `testPatterns` isn't set. */
export const DEFAULT_TEST_PATTERNS = [
	"**/*.test.*",
	"**/*.spec.*",
	"**/*.bench.*",
	"**/__tests__/**",
	"test/**",
	"tests/**",
];

const DEFAULT_SOLUTION_TSCONFIG = "tsconfig.json";

/** serenity-now.config.jsonc, as written. */
const ConfigSchema = Schema.Struct({
	$schema: Schema.optionalKey(Schema.Unknown),
	workspaceTypes: Schema.Record(Schema.String, WorkspaceTypeSchema)
		.annotate({ expected: "an object" })
		.check(
			Schema.makeFilter((types) => Object.keys(types).length > 0, {
				message: '"workspaceTypes" must define at least one pattern',
			}),
		),
	workspaceDependencyVersion: Schema.optionalKey(
		Schema.String.annotate({ expected: "a string" }),
	),
	defaultDependencies: Schema.optionalKey(StringArray),
	universalUtilities: Schema.optionalKey(StringArray),
	ignoreProjects: Schema.optionalKey(StringArray),
	ignoreImports: Schema.optionalKey(StringArray),
	excludePatterns: Schema.optionalKey(StringArray),
	testPatterns: Schema.optionalKey(StringArray),
	solutionTsconfig: Schema.optionalKey(
		Schema.Union([Schema.String, Schema.Literal(false)]).annotate({
			expected: "a path or false",
		}),
	),
	formatCommand: Schema.optionalKey(
		Schema.String.annotate({ expected: "a string" }),
	),
	syncCommand: Schema.optionalKey(
		Schema.String.annotate({ expected: "a string" }),
	),
	sourceCondition: Schema.optionalKey(
		Schema.String.annotate({ expected: "a non-empty string" }).check(
			Schema.makeFilter((condition) => condition.length > 0, {
				message: '"sourceCondition" must be a non-empty string',
			}),
		),
	),
}).annotate({
	problem: (() => "the configuration must be a JSON object") satisfies Problem,
});

const decodeConfig = Schema.decodeUnknownResult(ConfigSchema);

/** Validates raw config JSON, collecting every problem rather than stopping at the first. */
export function validateConfig(raw: JsonValue): {
	config?: SyncConfig;
	problems: string[];
} {
	const decoded = decodeConfig(raw, {
		errors: "all",
		onExcessProperty: "error",
	});
	if (Result.isFailure(decoded)) {
		return { problems: describeIssue(decoded.failure.issue) };
	}

	const value = decoded.success;
	const workspaceTypes: Record<string, WorkspaceTypeConfig> = {};
	for (const [pattern, entry] of Object.entries(value.workspaceTypes)) {
		const config: WorkspaceTypeConfig = {
			type: entry.type,
			requiresTsconfig: entry.requiresTsconfig ?? true,
			published: entry.published ?? false,
		};
		if (entry.subType !== undefined) config.subType = entry.subType;
		if (typeof entry.enforceNamePrefix === "string") {
			config.enforceNamePrefix = entry.enforceNamePrefix;
		}
		if (entry.packageJsonTemplate) {
			config.packageJsonTemplate = entry.packageJsonTemplate as JsonObject;
		}
		if (entry.tsconfigTemplate) {
			config.tsconfigTemplate = entry.tsconfigTemplate as JsonObject;
		}
		workspaceTypes[pattern] = config;
	}
	return {
		config: {
			workspaceTypes,
			workspaceDependencyVersion:
				value.workspaceDependencyVersion ?? "workspace:*",
			defaultDependencies: [...(value.defaultDependencies ?? [])],
			universalUtilities: [...(value.universalUtilities ?? [])],
			ignoreProjects: [...(value.ignoreProjects ?? [])],
			ignoreImports: [...(value.ignoreImports ?? [])],
			excludePatterns: [...(value.excludePatterns ?? [])],
			testPatterns: [...(value.testPatterns ?? DEFAULT_TEST_PATTERNS)],
			...(value.solutionTsconfig === false
				? {}
				: {
						solutionTsconfig: {
							path: value.solutionTsconfig ?? DEFAULT_SOLUTION_TSCONFIG,
							required: value.solutionTsconfig !== undefined,
						},
					}),
			...(value.formatCommand === undefined
				? {}
				: { formatCommand: value.formatCommand }),
			syncCommand: value.syncCommand ?? "serenity-now",
			sourceCondition: value.sourceCondition ?? DEFAULT_SOURCE_CONDITION,
		},
		problems: [],
	};
}

/** `workspaceTypes["apps/*"].type`: how problems name a field. */
function fieldName(path: readonly PropertyKey[]): string {
	return path
		.map((key, i) =>
			i === 0
				? String(key)
				: i === 1
					? `["${String(key)}"]`
					: `.${String(key)}`,
		)
		.join("");
}

/**
 * Turns a Schema issue into one sentence per problem. A wrong value is
 * described by the nearest schema that says how (an array of strings is wrong
 * as a whole, not element by element).
 */
function describeIssue(issue: SchemaIssue.Issue): string[] {
	const problems = new Set<string>();
	const visit = (
		node: SchemaIssue.Issue,
		path: readonly PropertyKey[],
		describe: (() => string) | undefined,
	): void => {
		const field = fieldName(path);
		switch (node._tag) {
			case "Pointer":
				visit(node.issue, [...path, ...node.path], describe);
				return;
			case "MissingKey":
				problems.add(`"${field}" is required`);
				return;
			case "UnexpectedKey": {
				const key = String(path[path.length - 1]);
				const removedFromType =
					path.length === 3 && path[0] === "workspaceTypes"
						? REMOVED_WORKSPACE_TYPE_KEYS[key]
						: undefined;
				const removed =
					path.length === 1
						? REMOVED_KEYS[key]
						: removedFromType &&
							`${fieldName(path.slice(0, 2))}: ${removedFromType}`;
				problems.add(removed ?? `unknown option "${field}"`);
				return;
			}
			case "Filter": {
				const message = node.filter.annotations?.message;
				if (typeof message === "string") problems.add(message);
				else visit(node.issue, path, describe);
				return;
			}
		}
		const annotations = "ast" in node ? node.ast.annotations : undefined;
		const problem = annotations?.problem as Problem | undefined;
		const expected = annotations?.expected;
		const here = problem
			? () => problem(field)
			: typeof expected === "string"
				? () => `"${field}" must be ${expected}`
				: describe;
		if (node._tag === "Composite") {
			for (const child of node.issues) visit(child, path, here);
			return;
		}
		problems.add(here?.() ?? `"${field}" is invalid`);
	};
	visit(issue, [], undefined);
	return [...problems];
}

/**
 * Reads and validates the config file: `--config` if given, otherwise
 * serenity-now.config.jsonc in the root. If that doesn't exist yet, a sync
 * writes the starter template there and stops with ConfigCreated; a dry run
 * writes nothing and fails.
 */
export const loadConfig = Effect.fnUntraced(function* (
	options: RepoManagerOptions,
): Effect.fn.Return<
	SyncConfig,
	ConfigurationError | ConfigCreated | FileError,
	FileSystem | Logger
> {
	const fs = yield* FileSystem;
	const logger = yield* Logger;
	let configPath: string;
	if (options.configPath) {
		configPath = isAbsolute(options.configPath)
			? options.configPath
			: join(options.rootDir, options.configPath);
		if (!(yield* fs.fileExists(configPath))) {
			return yield* configurationError(`Config file not found: ${configPath}`);
		}
	} else {
		configPath = join(options.rootDir, DEFAULT_CONFIG_FILENAME);
		if (!(yield* fs.fileExists(configPath))) {
			if (options.dryRun) {
				return yield* configurationError(
					`No ${DEFAULT_CONFIG_FILENAME} in ${options.rootDir}. Run serenity-now without --dry-run or --check to create one.`,
				);
			}
			yield* fs.writeText(configPath, CONFIG_TEMPLATE);
			return yield* new ConfigCreated({ path: configPath });
		}
	}

	yield* logger.debug(`Loading config from ${configPath}`);
	const raw = yield* parseJsonc(yield* fs.readText(configPath), configPath);
	const { config, problems } = validateConfig(raw);
	if (!config) {
		return yield* new ConfigurationError({
			summary: `Invalid configuration in ${configPath}`,
			problems,
		});
	}
	return config;
});
