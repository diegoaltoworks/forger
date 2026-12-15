import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {AgentRunner, CommandRunner} from '../../ports';
import {githubTracker} from '../../tracker';
import {evidenceHolds} from '../evidence-check';
import {loggedEnv, parseCommandLog} from '../run-logged';
import {copyRecord, verifyPr, type VerifyOptions} from '../verify';
import {parseVerifyRun, takeNote, VERIFY_RUN_VAR, type Note} from './judgements';
import {judgementsFile, keepJudgement, readKept} from './store';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const met = (criterion: string, command = 'bun test'): Note => ({criterion, result: 'met', evidence: [`command:${command}`]});
const reply = (...ids: string[]) => JSON.stringify({verdict: ids.map(criterion => ({criterion, verdict: 'met', evidence: [{kind: 'command', ref: 'bun test'}]}))});

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-progress-test-')));
  dirs.push(root);
  const verdicts = join(root, 'verdicts');
  let head = 'aaaa';
  let body = '## Acceptance\n- [ ] first\n- [ ] second\n';
  const run: CommandRunner = cmd => {
    if (cmd.startsWith('gh pr view')) return JSON.stringify({number: 5, state: 'OPEN', headRefOid: head, headRefName: 'feat/issue-9', statusCheckRollup: []});
    if (cmd.startsWith('gh issue view')) return body;
    return '';
  };
  const prompts: string[] = [];
  const answers: string[] = [];
  /** A verifier that runs `bun test`, reports `notes` as it goes and then replies; an empty reply is a time limit. */
  const verifier = (notes: Note[], output: string): AgentRunner => ({
    async run(o) {
      prompts.push(o.prompt);
      const session = parseVerifyRun(o.env?.[VERIFY_RUN_VAR])!;
      writeFileSync(session.log, JSON.stringify({command: 'bun test', exit: 0, output: ''}) + '\n');
      const record = copyRecord(session.root, parseCommandLog(readFileSync(session.log, 'utf-8')));
      for (const note of notes) {
        const noted = takeNote(session, note, e => evidenceHolds(record, e));
        if ('kept' in noted) keepJudgement(session.notes, noted.kept);
        else answers.push(noted.refused);
      }
      return {exitCode: 0, signal: null, output, timedOut: output === ''};
    },
  });
  const opts: VerifyOptions = {
    pr: 5,
    queue: 'tracker',
    tracker: githubTracker(run),
    publishStatus: false,
    ticketNaming: 'closing-reference',
    backlogFile: '',
    verdictsDir: verdicts,
    tmpDir: join(root, 'tmp'),
    tier: {model: 'deep', budget: 1},
    setup: '',
    model: 'opus',
    verifierCommand: 'forger:verify',
    verifyNote: 'work verify-note',
    timeoutMinutes: 1,
    killGraceSeconds: 1,
    sessionId: 's',
  };
  return {
    run,
    opts,
    prompts,
    answers,
    verifier,
    notes: (at: string) => judgementsFile(verdicts, 5, at),
    push: (next: string) => void (head = next),
    edit: (next: string) => void (body = next),
  };
}

const criteria = [{id: 'c1', text: 'first'}, {id: 'c2', text: 'second'}];
const asked = (prompt: string) => prompt.split('## Acceptance criteria\n')[1]?.split('\n\n')[0];

describe('kept judgements', () => {
  test('a judgement the verifier reports is kept for the head being verified', async () => {
    const f = fixture();
    const record = await verifyPr(f.run, f.verifier([met('1')], ''), f.opts);
    expect(record.noVerdict).toBe(true);
    expect(record.decision).toBe('unclear');
    expect(f.prompts[0]).toContain('work verify-note --criterion');
    expect(readKept(f.notes('aaaa'), criteria).map(k => [k.criterion, k.verdict])).toEqual([['c1', 'met']]);
  });

  test('a second attempt on the same head is asked only for the criteria not yet judged', async () => {
    const f = fixture();
    await verifyPr(f.run, f.verifier([met('c1')], ''), f.opts);
    await verifyPr(f.run, f.verifier([], reply('c2')), f.opts);
    expect(asked(f.prompts[1]!)).toBe('- c2: second');
    expect(f.prompts[1]).toContain('- c1: first -> met; command bun test');
  });

  test('the verdict of a second attempt holds the kept judgements and the new ones', async () => {
    const f = fixture();
    await verifyPr(f.run, f.verifier([met('c1')], ''), f.opts);
    const record = await verifyPr(f.run, f.verifier([], reply('c2')), f.opts);
    expect(record.entries.map(e => [e.criterion, e.verdict])).toEqual([['c1', 'met'], ['c2', 'met']]);
    expect(record.decision).toBe('pass');
    expect(existsSync(f.notes('aaaa'))).toBe(false);
  });

  test('a new head starts with no kept judgement', async () => {
    const f = fixture();
    await verifyPr(f.run, f.verifier([met('c1')], ''), f.opts);
    f.push('bbbb');
    await verifyPr(f.run, f.verifier([], reply('c1', 'c2')), f.opts);
    expect(asked(f.prompts[1]!)).toBe('- c1: first\n- c2: second');
    expect(f.prompts[1]).not.toContain('Already judged on this head');
  });

  test('a kept judgement whose cited command was not run does not count', async () => {
    const f = fixture();
    await verifyPr(f.run, f.verifier([met('c1', 'bun run nothing')], ''), f.opts);
    expect(f.answers[0]).toContain('does not count');
    await verifyPr(f.run, f.verifier([], reply('c1', 'c2')), f.opts);
    expect(asked(f.prompts[1]!)).toBe('- c1: first\n- c2: second');
  });

  test('with every criterion kept, the second attempt gives the verdict without asking a model', async () => {
    const f = fixture();
    await verifyPr(f.run, f.verifier([met('c1'), {criterion: 'c2', result: 'not_met', evidence: ['command:bun test']}], ''), f.opts);
    const record = await verifyPr(f.run, f.verifier([], ''), f.opts);
    expect(f.prompts).toHaveLength(1);
    expect(record.decision).toBe('block');
    expect(record.noVerdict).toBeUndefined();
  });

  test('a reply that repeats a kept criterion is still read', async () => {
    const f = fixture();
    await verifyPr(f.run, f.verifier([met('c1')], ''), f.opts);
    const record = await verifyPr(f.run, f.verifier([], reply('c1', 'c2')), f.opts);
    expect(record.problems).toEqual([]);
    expect(record.decision).toBe('pass');
  });

  test('an edited criterion and an environment fault are judged again', async () => {
    const f = fixture();
    await verifyPr(f.run, f.verifier([met('c1'), {criterion: 'c2', result: 'cannot_tell', evidence: [], missing: 'infra'}], ''), f.opts);
    f.edit('## Acceptance\n- [ ] first, reworded\n- [ ] second\n');
    await verifyPr(f.run, f.verifier([], reply('c1', 'c2')), f.opts);
    expect(asked(f.prompts[1]!)).toBe('- c1: first, reworded\n- c2: second');
  });

  test('a judgement that breaks the rules of a verdict is refused', () => {
    const session = {notes: 'n', log: 'l', root: 'r', criteria};
    const refusal = (note: Note) => {
      const noted = takeNote(session, note, () => true);
      return 'refused' in noted ? noted.refused : '';
    };
    expect(refusal(met('c9'))).toContain('not a criterion');
    expect(refusal({criterion: 'c1', result: 'met', evidence: []})).toContain('without evidence');
    expect(refusal({criterion: 'c1', result: 'met', evidence: ['trust me']})).toContain('not kind:ref');
    expect(refusal({criterion: 'c1', result: 'cannot_tell', evidence: []})).toContain('missing');
    expect(refusal({criterion: 'c1', result: 'fine', evidence: []})).toContain('unknown verdict');
  });

  test('a logged command does not carry the verify run', () => {
    expect(loggedEnv({[VERIFY_RUN_VAR]: '{}', PATH: '/bin'})).toEqual({PATH: '/bin'});
  });
});
