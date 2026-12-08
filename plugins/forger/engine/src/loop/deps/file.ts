/** Files the planned dependency tickets through the injected tracker, queued. */

import type {CapturingRunner, Tracker} from '../../ports';
import {filedLabels} from '../../tracker';
import {filedNumber} from '../split';
import type {DependencyReport} from './report';
import {readNotesLink} from './registry';
import {readBotBumps} from './close';
import {combinedBody, DEPS_LABEL, DEPS_LABEL_SPEC, majorBody, planTickets} from './tickets';

export interface FilingDeps {
  tracker: Tracker;
  /** npm calls. */
  capture: CapturingRunner;
  intakeLabel: string;
  maxTickets: number;
  /** The project's dependency audit, or null when none is configured. */
  audit: string | null;
  baseBranch: string;
  botLogins: string[];
}

export interface Filing {
  filed: {ticket: number; title: string}[];
  held: {title: string; by: number}[];
  waiting: string[];
  /** Why filing stopped part way; null when every planned ticket was filed. */
  error: string | null;
}

const SEARCHED = 10000;

export function fileDependencyTickets(deps: FilingDeps, report: DependencyReport): Filing {
  const result: Filing = {filed: [], held: [], waiting: [], error: null};
  if (report.bumps.length + report.majors.length === 0) return result;
  const {tracker} = deps;
  const plan = planTickets(report, tracker.tickets({state: 'open', label: DEPS_LABEL, limit: SEARCHED}), deps.maxTickets);
  result.held = plan.held;
  result.waiting = plan.waiting;
  const bots = plan.file.length > 0 ? readBotBumps(deps.capture, deps.baseBranch, deps.botLogins) : [];
  // A repository set up before the label existed would have the filing refused.
  if (plan.file.length > 0 && !tracker.repoLabels().some(l => l.toLowerCase() === DEPS_LABEL)) {
    tracker.apply({kind: 'createLabel', ...DEPS_LABEL_SPEC});
  }
  for (const ticket of plan.file) {
    const body = ticket.kind === 'combined' ? combinedBody(ticket.bumps, deps.audit, bots) : majorBody(ticket.move, readNotesLink(deps.capture, ticket.move.name), bots);
    const labels = filedLabels(tracker.queue, deps.intakeLabel, [DEPS_LABEL]);
    const r = tracker.apply({kind: 'file', title: ticket.title, body, labels}, {whole: true});
    const number = r.exitCode === 0 ? filedNumber(r.stdout) : null;
    if (number === null) {
      result.error = `could not file "${ticket.title}": ${r.stderr.trim() || r.stdout.trim() || `exit ${r.exitCode}`}`;
      break;
    }
    result.filed.push({ticket: number, title: ticket.title});
  }
  return result;
}

export function formatFiling(filing: Filing): string {
  const section = (title: string, list: string[]): string[] => (list.length === 0 ? [`${title}: none`] : [`${title}:`, ...list.map(l => `  ${l}`)]);
  return [
    ...section('Filed', filing.filed.map(f => `#${f.ticket} ${f.title}`)),
    ...section('Held by an open ticket', filing.held.map(h => `${h.title} (#${h.by})`)),
    ...section('Waiting for a later run', filing.waiting),
  ].join('\n');
}
