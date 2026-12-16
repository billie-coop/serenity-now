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
		// The docs site imports ./docs; serenity-now has no JavaScript API.
		entry: { cli: "src/cli.ts", docs: "src/docs/content.ts" },
		dts: true,
		fixedExtension: false,
	},
});
