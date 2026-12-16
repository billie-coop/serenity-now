#!/usr/bin/env node

import { Effect } from 'effect';
import { runCli } from './interface/cli/run.js';

const exitCode = await Effect.runPromise(runCli(process.argv.slice(2)));
if (exitCode !== 0) {
  process.exit(exitCode);
}
