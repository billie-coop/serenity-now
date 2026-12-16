/** ANSI colors for terminal output, or plain text when colors are off. */

export interface Colors {
	bold(text: string): string;
	red(text: string): string;
	green(text: string): string;
	yellow(text: string): string;
	cyan(text: string): string;
}

const code =
	(open: string) =>
	(text: string): string =>
		`\x1b[${open}m${text}\x1b[0m`;

const ANSI: Colors = {
	bold: code("1"),
	red: code("31"),
	green: code("32"),
	yellow: code("33"),
	cyan: code("36"),
};

const plain = (text: string) => text;
const PLAIN: Colors = {
	bold: plain,
	red: plain,
	green: plain,
	yellow: plain,
	cyan: plain,
};

export function createColors(enabled: boolean): Colors {
	return enabled ? ANSI : PLAIN;
}

/**
 * Colors only for a terminal, and never when NO_COLOR is set to anything but
 * an empty string (https://no-color.org).
 */
export function colorsEnabled(
	stream: { isTTY?: boolean },
	env: Record<string, string | undefined> = process.env,
): boolean {
	return stream.isTTY === true && !env.NO_COLOR;
}
