import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [react(), tailwindcss()],
	// Set DOCS_BASE for subpath deploys (GitHub Pages uses /serenity-now/)
	base: process.env.DOCS_BASE || "/",
	// The docs are serenity-now's README and docs export, loaded from source
	resolve: { conditions: ["@billie-coop/source", ...defaultClientConditions] },
	server: { port: 5418, fs: { allow: ["../.."] } },
	preview: { port: 5418 },
});
