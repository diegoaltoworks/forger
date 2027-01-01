/**
 * What a session cost, read from the transcripts the harness left, and the agent
 * that counts each run against the daily limit.
 */

import {existsSync, readdirSync, readFileSync} from 'fs';
import {homedir} from 'os';
import {join} from 'path';

import {meterAgent} from '../../loop';
import type {AgentRunner} from '../../ports';
import {DEFAULT_PRICES, mergePrices, parseTranscriptUsage, costUsd, type PriceTable} from '../../supervisor';
import type {CommandContext} from '../command';

/** A session's own file and, beside it, the files of the subagents it started. */
function withSubagents(dir: string, name: string): string {
  const sub = join(dir, name.replace(/\.jsonl$/, ''), 'subagents');
  const files = [join(dir, name), ...(existsSync(sub) ? readdirSync(sub).filter(f => f.endsWith('.jsonl')).map(f => join(sub, f)) : [])];
  return files.map(f => readFileSync(f, 'utf-8')).join('\n');
}

/** The transcript a session left, searched under every project folder of the harness's config dir; null when there is none. */
export function readTranscript(sessionId: string, configDir: string = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')): string | null {
  const projects = join(configDir, 'projects');
  if (!existsSync(projects)) return null;
  for (const dir of readdirSync(projects)) {
    if (existsSync(join(projects, dir, `${sessionId}.jsonl`))) return withSubagents(join(projects, dir), `${sessionId}.jsonl`);
  }
  // The work log of older runs holds only the first characters of the id.
  if (sessionId.length >= 8) {
    for (const dir of readdirSync(projects)) {
      const found = readdirSync(join(projects, dir)).filter(f => f.startsWith(sessionId) && f.endsWith('.jsonl'));
      const [only] = found;
      if (found.length === 1 && only !== undefined) return withSubagents(join(projects, dir), only);
    }
  }
  return null;
}

export function readPrices(projectRoot: string): PriceTable {
  const file = join(projectRoot, '.forger/prices.json');
  if (!existsSync(file)) return DEFAULT_PRICES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf-8'));
  } catch {
    throw new Error('.forger/prices.json is not valid JSON');
  }
  const merged = mergePrices(DEFAULT_PRICES, parsed);
  if (merged === null) throw new Error('.forger/prices.json must map a model name to {input, output, cache_read, cache_write} dollars per million tokens');
  return merged;
}

/** A transcript with no usage in it says nothing about the cost, so it is unknown rather than free. */
function transcriptCost(projectRoot: string, sessionId: string): number | null {
  const transcript = readTranscript(sessionId);
  const records = transcript === null ? [] : parseTranscriptUsage(transcript);
  return records.length === 0 ? null : costUsd(records, readPrices(projectRoot));
}

/** `agent` unchanged unless the project sets `limits.dailyBudget`. */
export function countedAgent(ctx: CommandContext, agent: AgentRunner): AgentRunner {
  if (ctx.config.limits.dailyBudget === undefined) return agent;
  return meterAgent(agent, {
    store: ctx.stateStore,
    sessionCost: sessionId => transcriptCost(ctx.projectRoot, sessionId),
    warn: message => ctx.err(message),
    now: ctx.deps.now,
  });
}
