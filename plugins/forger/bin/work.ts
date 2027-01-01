#!/usr/bin/env bun
/**
 * Stable entry point for the work-loop engine. The plugin's commands invoke
 * this path (`${CLAUDE_PLUGIN_ROOT}/bin/work.ts`); the implementation lives in
 * the modular, tested project under ../engine/src.
 */
import {entry} from '../engine/src/cli';

void entry();
