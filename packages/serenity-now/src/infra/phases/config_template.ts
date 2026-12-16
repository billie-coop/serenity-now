export const DEFAULT_CONFIG_FILENAME = "serenity-now.config.jsonc";

/** Written to the repo root the first time serenity-now runs without a config. */
export const CONFIG_TEMPLATE = `{
	// Serenity Now configuration
	// https://billie-coop.github.io/serenity-now/#reference/configuration

	// Every workspace project must match a pattern; the first match wins.
	"workspaceTypes": {
		"apps/*": {
			"type": "app", // "app" or "shared-package"
			// A label for your own reference (mobile, db, marketing, plugin, ui,
			// website, library or other); it doesn't change what sync does.
			// "subType": "website",
			// "enforceNamePrefix": "@mycompany/",
			// "packageJsonTemplate": { "private": true },
			// "tsconfigTemplate": { "extends": "../../tsconfig.options.json" },
			// "requiresTsconfig": false, // for projects without TypeScript
		},
		"packages/*": {
			"type": "shared-package",
			// Published to npm: its exports are its public API, each names its
			// source with the "@billie-coop/source" condition (see sourceCondition),
			// and its prepack and postpack scripts run serenity-now prepack/postpack.
			// "published": true,
		},
	},

	// Version written for workspace dependencies (default "workspace:*").
	// npm workspaces don't support the workspace: protocol, so use "*" there.
	// "workspaceDependencyVersion": "workspace:*",

	// Added to every project's dependencies.
	// "defaultDependencies": [],

	// Expected to be imported everywhere; not reported as diamond dependencies.
	// "universalUtilities": [],

	// Package names to leave out of the workspace entirely.
	// "ignoreProjects": [],

	// Import specifiers to ignore (glob patterns).
	// "ignoreImports": [],

	// Source files to skip, relative to each project root (glob patterns).
	// "excludePatterns": [],

	// Test files, whose imports are dev-only in published packages (glob patterns).
	// "testPatterns": ["**/*.test.*", "**/*.spec.*", "**/*.bench.*", "**/__tests__/**", "test/**", "tests/**"],

	// The root tsconfig whose references list every project; false to leave it alone.
	// "solutionTsconfig": "tsconfig.json",

	// Run on the files sync changed, with their paths appended.
	// "formatCommand": "vp fmt",

	// The command --check tells you to run to fix drift.
	// "syncCommand": "bun run sync",

	// The export condition naming each export's source in a published package's
	// package.json; tsconfig customConditions must include it.
	// "sourceCondition": "@billie-coop/source",
}
`;
