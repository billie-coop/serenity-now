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
	// Formatting as Biome did it: Biome's defaults, and only the files it formatted
	fmt: {
		useTabs: true,
		printWidth: 80,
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
