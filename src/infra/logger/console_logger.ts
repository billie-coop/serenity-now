import { Effect, Layer, Ref } from 'effect';
import { Logger } from '../../core/services.js';
import { bold, cyan, green, red, yellow } from '../utils/colors.js';

/** Logs to the console: progress to stdout, warnings and errors to stderr. */
export const consoleLoggerLayer = (verbose = false) =>
  Layer.effect(
    Logger,
    Effect.gen(function* () {
      const warnings = yield* Ref.make<readonly string[]>([]);
      const print = (line: string) => Effect.sync(() => console.log(line));
      return {
        phase: (message) => print(`\n${cyan(bold(`═══ ${message} ═══`))}`),
        info: print,
        warn: (message) =>
          Effect.andThen(
            Effect.sync(() => console.warn(yellow(`⚠ ${message}`))),
            Ref.update(warnings, (all) => [...all, message]),
          ),
        error: (message) => Effect.sync(() => console.error(red(`✗ ${message}`))),
        debug: (message) => (verbose ? print(message) : Effect.void),
        success: (message) => print(green(`✓ ${message}`)),
        warnings: Ref.get(warnings),
      };
    }),
  );
