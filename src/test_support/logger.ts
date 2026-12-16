import { Effect, Layer } from 'effect';
import { Logger } from '../core/services.js';

type Level = 'phase' | 'info' | 'warn' | 'error' | 'debug' | 'success';

/** A Logger that records every message by level. */
export function createCapturingLogger() {
  const messages: Record<Level, string[]> = {
    phase: [],
    info: [],
    warn: [],
    error: [],
    debug: [],
    success: [],
  };
  const record = (level: Level) => (message: string) =>
    Effect.sync(() => {
      messages[level].push(message);
    });
  return {
    messages,
    layer: Layer.succeed(Logger, {
      phase: record('phase'),
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
      debug: record('debug'),
      success: record('success'),
      warnings: Effect.sync(() => [...messages.warn]),
    }),
  };
}

export type CapturingLogger = ReturnType<typeof createCapturingLogger>;
