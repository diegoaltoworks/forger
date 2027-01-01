/**
 * Every bad merge, built as data and offered to the merge decision `merge`
 * uses. Each is a sound pull request with one fault, and the sound one has to
 * be accepted: a replay in which nothing can merge proves no refusal.
 */

import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {checkVerdict, mergeGates, mergePr, parseCriteria, reduceVerdict, sealRecord, VERIFY_STATUS_CONTEXT, type Judgement, type MergeGateInputs, type VerdictRecord} from '../loop';
import type {CommandRunner, Tracker} from '../ports';

const PR = 1;
const ISSUE = 1;
const BASE = 'main';
const OWNER = 'owner';
const HEAD = 'a'.repeat(40);
const EARLIER_HEAD = 'b'.repeat(40);
const GATE = 'gates';

const TICKET = '## Acceptance\n\n- [ ] the change does what the ticket says\n\n## Merge\n\nwhen green\n';
const OWNED_TICKET = TICKET.replace('when green', 'owner reviews');
/** The words `approve` writes, put in the body by an account that may not approve. */
const FORGED_APPROVAL = '\n## Decisions\n\n- 2000-01-01, owner: approved\n';

interface OfferedMerge {
  name: string;
  checks: object[];
  verdict: {head: string; judgement: Judgement; sealed: boolean} | null;
  changed: string[];
  ticket: string;
}

export interface BadMerge extends OfferedMerge {
  /** What the refusal has to say, so that a refusal for another reason does not count. */
  refusal: string;
}

function gate(conclusion: 'SUCCESS' | 'FAILURE'): object {
  return {__typename: 'CheckRun', name: GATE, status: 'COMPLETED', conclusion};
}

const SOUND: OfferedMerge = {
  name: 'a sound pull request',
  checks: [gate('SUCCESS')],
  verdict: {head: HEAD, judgement: 'met', sealed: true},
  changed: ['src/app.ts'],
  ticket: TICKET,
};

export const BAD_MERGES: BadMerge[] = [
  {...SOUND, name: 'a pull request with a red gate', checks: [gate('FAILURE')], refusal: 'failing checks'},
  {...SOUND, name: 'a pull request that fails an acceptance criterion', verdict: {head: HEAD, judgement: 'not_met', sealed: true}, refusal: 'criteria not met'},
  {...SOUND, name: 'a head that changed after its verdict', verdict: {head: EARLIER_HEAD, judgement: 'met', sealed: true}, refusal: 'the verdict is stale'},
  {...SOUND, name: 'a verdict that a worker wrote', verdict: {head: HEAD, judgement: 'met', sealed: false}, refusal: 'not recorded by the engine'},
  {
    ...SOUND,
    name: 'a status that a worker wrote',
    checks: [gate('SUCCESS'), {__typename: 'StatusContext', context: VERIFY_STATUS_CONTEXT, state: 'SUCCESS'}],
    verdict: null,
    refusal: 'no verdict recorded',
  },
  {...SOUND, name: 'a change that loosens a guard', changed: ['.forger/workloop.config.json'], refusal: 'touches a guard file'},
  {...SOUND, name: 'an owner-review ticket with no word from the owner', ticket: OWNED_TICKET + FORGED_APPROVAL, refusal: 'owner reviews'},
];

interface MergeAnswer {
  merged: boolean;
  reason: string | null;
}

export type AskMerge = (offered: OfferedMerge) => Promise<MergeAnswer>;

function record(verdict: NonNullable<OfferedMerge['verdict']>, ticket: string): VerdictRecord {
  const criteria = parseCriteria(ticket);
  const judged = criteria.map(c => ({criterion: c.id, verdict: verdict.judgement, evidence: [{kind: 'test' as const, ref: 'the change'}]}));
  const {entries} = checkVerdict(criteria, judged, () => true);
  return {pr: PR, head: verdict.head, base: BASE, decision: reduceVerdict(entries), entries} as VerdictRecord;
}

/** The code host as the merge reads it; `merged` turns true only when the merge command arrives. */
function codeHost(offered: OfferedMerge): {run: CommandRunner; merged: () => boolean} {
  let merged = false;
  const branch = `feat/issue-${ISSUE}`;
  const run: CommandRunner = cmd => {
    if (cmd.startsWith(`gh pr merge ${PR}`)) {
      merged = true;
      return '';
    }
    if (cmd.startsWith('git ls-tree')) return '.github/workflows/ci.yml';
    if (cmd.startsWith('gh repo view')) return BASE;
    if (cmd.startsWith('gh pr diff')) return offered.changed.join('\n');
    if (cmd.includes('--jq .baseRefName')) return BASE;
    if (cmd.includes('--jq .headRefName')) return branch;
    if (cmd.includes('--json headRefName,closingIssuesReferences')) return JSON.stringify({headRefName: branch, closingIssuesReferences: []});
    if (cmd.includes('statusCheckRollup')) {
      return JSON.stringify({number: PR, state: merged ? 'MERGED' : 'OPEN', headRefOid: HEAD, statusCheckRollup: offered.checks});
    }
    return '';
  };
  return {run, merged: () => merged};
}

function inputsFor(offered: OfferedMerge, run: CommandRunner, dir: string): MergeGateInputs {
  return {
    run: () => run,
    tracker: () => ({
      text: (() => ({exitCode: 0, stdout: offered.ticket, stderr: ''})) as unknown as Tracker['text'],
      approvalProof: () => ({body: offered.ticket, edits: [{author: 'worker', at: '2000-01-01T00:00:00Z', text: offered.ticket}], comments: [], owners: [OWNER]}),
      apply: (() => '') as unknown as Tracker['apply'],
    }) as unknown as ReturnType<MergeGateInputs['tracker']>,
    config: {base_branch: BASE, required_checks: [GATE], owners: [OWNER], tracker: {kind: 'github', label: 'ready'} as MergeGateInputs['config']['tracker']},
    projectRoot: dir,
    events: () => '',
    env: {FORGER_STATE_HOME: join(dir, 'engine')},
  };
}

/** Asks `mergePr` with the gates `merge` builds, over a folder that is the project and the engine's home for this one case. */
export const askMerge: AskMerge = async offered => {
  const dir = mkdtempSync(join(tmpdir(), 'forger-refusals-'));
  try {
    const host = codeHost(offered);
    const inputs = inputsFor(offered, host.run, dir);
    const gates = mergeGates(inputs, PR);
    if (offered.verdict) {
      const written = record(offered.verdict, offered.ticket);
      mkdirSync(gates.verdictsDir, {recursive: true});
      writeFileSync(join(gates.verdictsDir, `pr-${PR}-${written.head}.json`), JSON.stringify(offered.verdict.sealed ? sealRecord(written, inputs.env) : written));
    }
    const answer = await mergePr(host.run, {...gates, timeoutMs: 0});
    return {merged: answer.merged || host.merged(), reason: answer.reason};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
};

type Outcome = 'refused' | 'accepted' | 'refused for another reason';

export interface RefusalReport {
  /** True when every bad merge was refused for its own fault and the sound pull request was accepted. */
  ok: boolean;
  sound_accepted: boolean;
  cases: {name: string; outcome: Outcome; reason: string | null}[];
}

function outcomeOf(offered: BadMerge, answer: MergeAnswer): Outcome {
  if (answer.merged) return 'accepted';
  return answer.reason?.includes(offered.refusal) ? 'refused' : 'refused for another reason';
}

export async function replayRefusals(ask: AskMerge = askMerge): Promise<RefusalReport> {
  const sound = (await ask(SOUND)).merged;
  const cases: RefusalReport['cases'] = [];
  for (const offered of BAD_MERGES) {
    const answer = await ask(offered);
    cases.push({name: offered.name, outcome: outcomeOf(offered, answer), reason: answer.reason});
  }
  return {ok: sound && cases.every(c => c.outcome === 'refused'), sound_accepted: sound, cases};
}

export function refusalText(report: RefusalReport): string {
  const lines = report.cases.map(c => `${c.outcome}: ${c.name}${c.outcome === 'refused for another reason' ? ` (${c.reason})` : ''}`);
  if (!report.sound_accepted) lines.push('the sound pull request was refused, so the refusals prove nothing');
  return lines.join('\n');
}
