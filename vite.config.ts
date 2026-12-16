import { defineConfig } from "vite-plus";

export default defineConfig({
	test: {
		include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
		coverage: {
			provider: "v8",
			reporter: ["text", "html"],
			include: ["src/**/*.ts"],
			exclude: ["src/**/*.test.ts", "src/test_support/**", "src/cli.ts"],
		},
	},
	pack: {
		entry: ["src/index.ts", "src/cli.ts"],
		dts: true,
		fixedExtension: false,
	},
	// example/ is a fixture repo the tests run on; charlotte writes .charlotte/deploys
	lint: {
		ignorePatterns: ["example/**", ".charlotte/deploys/**"],
	},
	// The co-op's code style (github.com/billie-coop/oss), on the files Biome formatted
	fmt: {
		useTabs: true,
		semi: true,
		trailingComma: "all",
		printWidth: 100,
		sortPackageJson: false,
		ignorePatterns: [
			"example/**",
			".charlotte/deploys/**",
			"**/*.md",
			"**/*.yml",
			"**/*.yaml",
			"**/*.toml",
			"**/*.html",
		],
	},
});
