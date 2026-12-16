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
});
