import { defineConfig } from "vite-plus";

export default defineConfig({
	test: {
		projects: ["packages/serenity-now"],
	},
	// packages/serenity-now/example is a demo repo to run the CLI on;
	// charlotte writes .charlotte/deploys
	lint: {
		ignorePatterns: [
			"packages/serenity-now/example/**",
			".charlotte/deploys/**",
		],
	},
	// The co-op's code style (github.com/billie-coop/oss), on the files Biome formatted
	fmt: {
		useTabs: true,
		semi: true,
		trailingComma: "all",
		printWidth: 80,
		sortPackageJson: false,
		ignorePatterns: [
			"packages/serenity-now/example/**",
			".charlotte/deploys/**",
			"**/*.md",
			"**/*.yml",
			"**/*.yaml",
			"**/*.toml",
			"**/*.html",
		],
	},
});
