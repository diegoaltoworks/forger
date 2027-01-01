/**
 * What `merge` holds a pull request to, read from its inputs. The command, the
 * engine's own merge and `replay --refusals` all ask here, so a hold that gets
 * weaker fails the replay.
 */

import {ticketNaming, type WorkloopConfig} from '../../config';
import type {CommandRunner, Tracker} from '../../ports';
import {approvalProved} from '../approval';
import {engineRecorded, verdictsFolder} from '../engine-home/seal';
import {parseAllEvents} from '../events';
import {guardFilesOfPr} from '../held';
import {standingSendBack, type MergeOptions} from '../merge';
import {issueOfTicket, mergeMode, type MergeMode} from '../owner-review';
import {ticketFromBranch} from '../run-facts';
import {loopRootOf} from '../verdict-store';

export interface MergeGateInputs {
  run: () => CommandRunner;
  tracker: () => Pick<Tracker, 'text' | 'approvalProof' | 'state' | 'labels' | 'apply'>;
  config: Pick<WorkloopConfig, 'base_branch' | 'required_checks' | 'owners' | 'tracker'>;
  projectRoot: string;
  /** The stored event lines; read only when the merge asks about a send-back. */
  events: () => string;
  /** Says where the engine keeps its verdicts and sealing key. */
  env?: Record<string, string | undefined> | undefined;
}

type Gates = Pick<MergeOptions, 'pr' | 'baseBranch' | 'verdictsDir' | 'recorded' | 'sentBack' | 'mode' | 'ticketNaming' | 'requiredChecks' | 'guardFiles' | 'delivered'>;

interface PrTicketView {
  headRefName: string;
  closingIssuesReferences?: Array<{number: number}>;
}

/**
 * Who merges the pull request, from the pull request itself: every issue its head branch or a closing
 * reference names, as the tracker reads it now. Any one of them that says owner reviews holds the pull
 * request unless the owner's approval of it is proved; one whose text cannot be read holds it too.
 */
function prMergeMode(inputs: Pick<MergeGateInputs, 'run' | 'tracker' | 'config'>, pr: number): MergeMode {
  let view: PrTicketView;
  try {
    view = JSON.parse(inputs.run()(`gh pr view ${pr} --json headRefName,closingIssuesReferences`)) as PrTicketView;
  } catch {
    return 'owner reviews';
  }
  const issues = new Set<number>();
  const fromBranch = issueOfTicket(ticketFromBranch(view.headRefName));
  if (fromBranch !== null) issues.add(fromBranch);
  for (const ref of view.closingIssuesReferences ?? []) issues.add(ref.number);
  for (const issue of issues) {
    let body: string;
    try {
      const read = inputs.tracker().text(issue, {whole: true});
      if (read.exitCode !== 0) return 'owner reviews';
      body = read.stdout;
    } catch {
      return 'owner reviews';
    }
    if (mergeMode(body) !== 'owner reviews') continue;
    const proof = inputs.tracker().approvalProof(issue, inputs.config.owners);
    if (proof === null || !approvalProved(proof)) return 'owner reviews';
  }
  return 'when green';
}

export function mergeGates(inputs: MergeGateInputs, pr: number): Gates {
  const {config, projectRoot, env} = inputs;
  return {
    pr,
    baseBranch: config.base_branch,
    verdictsDir: verdictsFolder(loopRootOf(inputs.run(), projectRoot), env),
    recorded: r => engineRecorded(r, env) && r.base === config.base_branch,
    sentBack: () => standingSendBack(inputs.run(), parseAllEvents(inputs.events()), pr),
    mode: prMergeMode(inputs, pr),
    ticketNaming: ticketNaming(config),
    requiredChecks: config.required_checks,
    guardFiles: () => guardFilesOfPr(inputs.run(), projectRoot, pr),
    delivered: {tracker: inputs.tracker, intakeLabel: config.tracker.label},
  };
}
