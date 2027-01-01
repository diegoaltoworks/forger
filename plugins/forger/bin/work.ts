#!/usr/bin/env bun
/**
 * Stable entry point for the work-loop engine. The plugin's commands invoke
 * this path (`${CLAUDE_PLUGIN_ROOT}/bin/work.ts`); the implementation lives in
 * the modular, tested project under ../engine/src.
 */
import {resolve} from 'path';

import {findProjectRoot, handOver, main, unexpectedError} from '../engine/src/cli';

async function start(): Promise<void> {
  // A project may name another engine version than this one; that engine then runs the command.
  if (await handOver(resolve(import.meta.dir, '..'), process.argv.slice(2), () => findProjectRoot())) return;
  await main();
}

start().catch(err => {
  console.error(unexpectedError(err, process.env.FORGER_DEBUG === '1'));
  process.exitCode = 1;
});
