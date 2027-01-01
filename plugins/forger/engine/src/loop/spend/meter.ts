/** Writes each agent run into the day's spend, around any harness. */

import type {AgentResult, AgentRunner, StateStore} from '../../ports';
import {eventLine, parseAllEvents, terminalEvent, type EventExtra, type EventKind} from '../events';
import {WORKER_ITERATION_VAR, WORKER_TICKET_VAR} from '../worker-env';
import {sessionSpent} from './ledger';

export interface MeterOptions {
  store: Pick<StateStore, 'appendEvent' | 'readEvents'>;
  /** What the whole session has cost by its transcript; null when that is not known. */
  sessionCost: (sessionId: string) => number | null;
  warn: (message: string) => void;
  now?: (() => number) | undefined;
  uuid?: () => string;
}

export function meterAgent(agent: AgentRunner, o: MeterOptions): AgentRunner {
  const now = o.now ?? Date.now;
  const metered = Object.create(agent) as AgentRunner;
  metered.run = async opts => {
    const run = (o.uuid ?? (() => crypto.randomUUID()))();
    const ticket = opts.env?.[WORKER_TICKET_VAR] || null;
    const iteration = Number(opts.env?.[WORKER_ITERATION_VAR] ?? 0) || 0;
    const record = (kind: EventKind, extra: EventExtra): void => {
      const at = new Date(now());
      o.store.appendEvent(eventLine(terminalEvent(kind, iteration, ticket, null, at, extra)), at);
    };
    // Not caught: a run that cannot be counted must not start.
    record('spend_started', {run, session: opts.sessionId, budget_usd: opts.tier.budget});
    const result: AgentResult = await agent.run(opts);
    try {
      let cost = result.spentUsd ?? null;
      if (cost === null) {
        const total = o.sessionCost(opts.sessionId);
        // A transcript holds the whole session, so the earlier runs of it come off.
        if (total !== null) cost = Math.max(0, total - sessionSpent(parseAllEvents(o.store.readEvents()), opts.sessionId));
      }
      record('spend_settled', {run, cost_usd: cost});
    } catch (e) {
      o.warn(`The cost of the run was not recorded, so it counts at its budget: ${(e as Error).message}`);
    }
    return result;
  };
  return metered;
}
