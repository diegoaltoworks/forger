#!/usr/bin/env bun
/**
 * Stable entry point for the work-loop engine. The plugin's commands invoke
 * this path (`${CLAUDE_PLUGIN_ROOT}/bin/work.ts`); the implementation lives in
 * the modular, tested project under ../engine/src.
 */
import {main, unexpectedError} from '../engine/src/cli';

main().catch(err => {
  console.error(unexpectedError(err, process.env.FORGER_DEBUG === '1'));
  process.exitCode = 1;
});
