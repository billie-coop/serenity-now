import { describe, expect, it } from "vite-plus/test";
import { colorsEnabled, createColors } from "./colors.js";

describe("colors", () => {
	it("wraps text in ANSI codes when enabled", () => {
		const colors = createColors(true);
		expect(colors.bold("a")).toBe("\x1b[1ma\x1b[0m");
		expect(colors.red("a")).toBe("\x1b[31ma\x1b[0m");
		expect(colors.green("a")).toBe("\x1b[32ma\x1b[0m");
		expect(colors.yellow("a")).toBe("\x1b[33ma\x1b[0m");
		expect(colors.cyan("a")).toBe("\x1b[36ma\x1b[0m");
	});

	it("leaves text alone when disabled", () => {
		const colors = createColors(false);
		for (const color of [
			colors.bold,
			colors.red,
			colors.green,
			colors.yellow,
			colors.cyan,
		]) {
			expect(color("a")).toBe("a");
		}
	});

	it("are enabled only for a terminal", () => {
		expect(colorsEnabled({ isTTY: true }, {})).toBe(true);
		expect(colorsEnabled({ isTTY: false }, {})).toBe(false);
		expect(colorsEnabled({}, {})).toBe(false);
	});

	it("honour NO_COLOR unless it's empty", () => {
		expect(colorsEnabled({ isTTY: true }, { NO_COLOR: "1" })).toBe(false);
		expect(colorsEnabled({ isTTY: true }, { NO_COLOR: "" })).toBe(true);
	});
});
