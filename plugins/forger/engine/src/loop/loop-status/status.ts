/**
 * What the loop shows in its pinned issue: the runner says when something
 * happened, and the text is made from the stored state and events. A loop with
 * no tracker shows nothing.
 */

import type {WorkloopConfig} from '../../config';
import type {StateStore} from '../../ports';
import {parseAllEvents} from '../events';
import type {TrackerHalt} from '../halt-tracker';
import type {LoopStore} from '../state';
import {lastMergeOf, statusBody, type NextCheck} from './body';
import {ticketLink} from './link';
import {StatusPublisher, type StatusPorts} from './publisher';

export interface LoopStatusDeps extends Pick<StatusPorts, 'now' | 'sleep' | 'warn' | 'later'> {
  tracker: TrackerHalt | undefined;
  config: WorkloopConfig;
  store: LoopStore;
  stateStore: StateStore;
  /** Whether a live supervisor holds the loop and so looks for work after the engine ends; absent, it is not known. */
  supervised?: (() => boolean) | undefined;
}

export class LoopStatus {
  private publisher: StatusPublisher | null;
  private nextCheck: NextCheck | null = null;

  constructor(private deps: LoopStatusDeps) {
    const {tracker} = deps;
    this.publisher = tracker ? new StatusPublisher({...deps, render: () => this.render(), write: body => tracker.writeStatus(body)}) : null;
  }

  publish(): void {
    this.publisher?.publish();
  }

  /** A run starts, so an earlier idle time says nothing any more. */
  busy(): void {
    this.nextCheck = null;
  }

  /** No run can start before `at`. */
  idleUntil(at: number): void {
    this.nextCheck = {at: new Date(at).toISOString()};
    this.publish();
  }

  /** The engine ends with no ticket ready; the supervisor's tick is what looks next. */
  idle(): void {
    if (this.publisher === null) return;
    this.nextCheck = this.supervisorCheck();
    this.publish();
  }

  finish(superseded: () => boolean): Promise<void> {
    return this.publisher?.finish(superseded) ?? Promise.resolve();
  }

  private supervisorCheck(): NextCheck | null {
    const {supervised, config, now, warn} = this.deps;
    if (supervised === undefined) return null;
    const everySeconds = config.supervise.interval_seconds;
    try {
      return supervised() ? {at: new Date(now() + everySeconds * 1000).toISOString(), everySeconds} : {at: null};
    } catch (e) {
      warn(`The supervisor's lease could not be read: ${(e as Error).message}`);
      return null;
    }
  }

  private render(): string {
    const {store, stateStore, config} = this.deps;
    const state = store.load();
    return statusBody({
      state,
      halted: store.isHalted() || state.status === 'halted',
      lastMerge: lastMergeOf(state, parseAllEvents(stateStore.readEvents())),
      nextCheck: this.nextCheck,
      link: ticket => ticketLink(config, ticket),
    });
  }
}
