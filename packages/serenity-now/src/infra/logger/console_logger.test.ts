import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { Logger } from "../../core/services.js";
import {
	type ConsoleLoggerOptions,
	consoleLoggerLayer,
} from "./console_logger.js";

/** Runs `use` with one console logger. */
function withLogger<A>(
	use: (logger: Logger["Service"]) => Effect.Effect<A>,
	verbose = false,
	options: ConsoleLoggerOptions = {},
): A {
	return Effect.runSync(
		Logger.use(use).pipe(
			Effect.provide(consoleLoggerLayer({ verbose, ...options })),
		),
	);
}

function captureConsole() {
	const originalLog = console.log;
	const originalWarn = console.warn;
	const originalError = console.error;
	const logs: string[] = [];
	const warns: string[] = [];
	const errors: string[] = [];

	console.log = ((...args: unknown[]) => {
		logs.push(args.map(String).join(" "));
	}) as typeof console.log;

	console.warn = ((...args: unknown[]) => {
		warns.push(args.map(String).join(" "));
	}) as typeof console.warn;

	console.error = ((...args: unknown[]) => {
		errors.push(args.map(String).join(" "));
	}) as typeof console.error;

	return {
		logs,
		warns,
		errors,
		restore() {
			console.log = originalLog;
			console.warn = originalWarn;
			console.error = originalError;
		},
	};
}

describe("console logger", () => {
	let capture: ReturnType<typeof captureConsole>;

	beforeEach(() => {
		capture = captureConsole();
	});

	afterEach(() => {
		capture.restore();
	});

	it("logs phase messages", () => {
		withLogger((logger) => logger.phase("Test Phase"));
		expect(
			capture.logs.some((line) => line.includes("═══ Test Phase ═══")),
		).toBe(true);
	});

	it("logs info messages", () => {
		withLogger((logger) => logger.info("Test info"));
		expect(capture.logs.some((line) => line.includes("Test info"))).toBe(true);
	});

	it("logs warnings and tracks them", () => {
		const warnings = withLogger((logger) =>
			Effect.andThen(logger.warn("Test warning"), logger.warnings),
		);
		expect(capture.warns.some((line) => line.includes("Test warning"))).toBe(
			true,
		);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toBe("Test warning");
	});

	it("keeps the warnings of each logger apart", () => {
		withLogger((logger) => logger.warn("one"));
		expect(withLogger((logger) => logger.warnings)).toEqual([]);
	});

	it("logs error messages", () => {
		withLogger((logger) => logger.error("Test error"));
		expect(capture.errors.some((line) => line.includes("Test error"))).toBe(
			true,
		);
	});

	it("logs debug messages when verbose=true", () => {
		withLogger((logger) => logger.debug("Test debug"), true);
		expect(capture.logs.some((line) => line.includes("Test debug"))).toBe(true);
	});

	it("skips debug messages when verbose=false", () => {
		withLogger((logger) => logger.debug("Test debug"), false);
		expect(capture.logs.some((line) => line.includes("Test debug"))).toBe(
			false,
		);
	});

	it("logs success messages", () => {
		withLogger((logger) => logger.success("Test success"));
		expect(capture.logs.some((line) => line.includes("Test success"))).toBe(
			true,
		);
	});

	it("quiet leaves out progress but not results, warnings or errors", () => {
		withLogger(
			(logger) =>
				Effect.all([
					logger.phase("Phase"),
					logger.info("info"),
					logger.success("done"),
					logger.warn("careful"),
					logger.error("broken"),
				]),
			false,
			{ quiet: true },
		);
		expect(capture.logs).toEqual(["✓ done"]);
		expect(capture.warns).toEqual(["⚠ careful"]);
		expect(capture.errors).toEqual(["✗ broken"]);
	});

	it("colors each stream only when told to", () => {
		const log = (logger: Logger["Service"]) =>
			Effect.all([logger.success("ok"), logger.error("no")]);
		withLogger(log, false, { colors: { stdout: true, stderr: false } });
		withLogger(log, false, { colors: { stdout: false, stderr: true } });
		expect(capture.logs).toEqual(["\x1b[32m✓ ok\x1b[0m", "✓ ok"]);
		expect(capture.errors).toEqual(["✗ no", "\x1b[31m✗ no\x1b[0m"]);
	});
});
