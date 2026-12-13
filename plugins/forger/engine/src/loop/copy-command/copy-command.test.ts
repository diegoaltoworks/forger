import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, realpathSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {AgentRunner, CommandRunner, Sandbox, SandboxStart} from '../../ports';
import {githubTracker} from '../../tracker';
import {sandboxCopyCommand} from '.';
import {verifyPr, VerifyInfraError, type VerifyOptions} from '../verify';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const SETUP = 'install-the-deps';
const GATES = 'run-the-gates';

/** A container sandbox that records what it is asked to start and exits with the given codes in turn. */
function containerSandbox(exits: number[] = []): {box: Sandbox; starts: SandboxStart[]} {
  const starts: SandboxStart[] = [];
  const box: Sandbox = {
    id: 'docker',
    prepare: r => ({ok: true, ticket: r.ticket, path: '/x'}),
    start(spec) {
      starts.push(spec);
      const exitCode = exits.shift() ?? 0;
      return {result: Promise.resolve({exitCode, signal: null, output: exitCode === 0 ? 'ok' : '(fail) gate > broke', timedOut: false}), end() {}};
    },
    cleanup: () => null,
  };
  return {box, starts};
}

/** A pull request on a repository without CI whose ticket has the one criterion "Gates green". */
function fixture(gatesPass = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-copy-command-')));
  dirs.push(root);
  const calls: string[] = [];
  const run: CommandRunner = cmd => {
    calls.push(cmd);
    if (cmd.startsWith('gh pr view')) return JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc1234', headRefName: 'feat/issue-9', body: '', baseRefName: 'main', statusCheckRollup: []});
    if (cmd.startsWith('gh issue view')) return '## Acceptance\n- [ ] Gates green\n';
    if (cmd.includes(GATES) && !gatesPass) throw new Error('(fail) gate > broke');
    return '';
  };
  const agent: AgentRunner = {
    async run() {
      throw new Error('no criterion is left for the verifier');
    },
  };
  const opts: VerifyOptions = {
    pr: 5,
    queue: 'tracker',
    tracker: githubTracker(run),
    publishStatus: false,
    ticketNaming: 'closing-reference',
    backlogFile: '',
    verdictsDir: join(root, 'v'),
    tmpDir: join(root, 't'),
    tier: {model: 'deep', budget: 1},
    setup: SETUP,
    gates: GATES,
    model: 'opus',
    verifierCommand: 'forger:verify',
    timeoutMinutes: 1,
    killGraceSeconds: 1,
    sessionId: 's',
    pollMs: 1,
    sleep: async () => {},
    now: () => new Date('2026-01-01T00:00:00Z'),
  };
  return {run, agent, opts, calls};
}

const viaSandbox = (box: Sandbox) => sandboxCopyCommand(box, {ref: 'pull/5/head', timeoutMs: 60_000, graceMs: 1000});

/** A command that runs code of the copy: one that enters it, or names the setup or the gates. */
const entersCopy = (cmd: string) => /^cd /.test(cmd) || cmd.includes(SETUP) || cmd.includes(GATES);

describe("a pull request's own commands run through the sandbox port", () => {
  test('with a container sandbox the engine runs no command from a pull request on the host', async () => {
    const f = fixture();
    const {box} = containerSandbox();
    await verifyPr(f.run, f.agent, {...f.opts, inCopy: viaSandbox(box)});
    expect(f.calls.some(c => c.startsWith('git worktree add'))).toBe(true);
    expect(f.calls.filter(entersCopy)).toEqual([]);
  });

  test('the setup and the gates of a verify go through the sandbox port', async () => {
    const f = fixture();
    const {box, starts} = containerSandbox();
    await verifyPr(f.run, f.agent, {...f.opts, inCopy: viaSandbox(box)});
    expect(starts.map(s => [s.command, ...s.args])).toEqual([
      ['sh', '-c', SETUP],
      ['sh', '-c', GATES],
    ]);
    for (const s of starts) {
      expect(s.readOnly).toBe(true);
      expect(s.ref).toBe('pull/5/head');
      expect(s.cwd).toContain(join(f.opts.tmpDir, 'verify-5-'));
    }
  });

  test('the verdict is the same through the sandbox as on the host', async () => {
    for (const pass of [true, false]) {
      const host = fixture(pass);
      const onHost = await verifyPr(host.run, host.agent, host.opts);
      const boxed = fixture(pass);
      const {box} = containerSandbox(pass ? [] : [0, 1, 1]);
      const inBox = await verifyPr(boxed.run, boxed.agent, {...boxed.opts, inCopy: viaSandbox(box)});
      expect(inBox.decision).toBe(onHost.decision);
      expect(inBox.entries.map(e => e.verdict)).toEqual(onHost.entries.map(e => e.verdict));
      expect(onHost.decision).toBe(pass ? 'pass' : 'block');
    }
  });

  test('a setup that fails in the sandbox is an infrastructure error, as on the host', async () => {
    const f = fixture();
    const {box} = containerSandbox([1]);
    await expect(verifyPr(f.run, f.agent, {...f.opts, inCopy: viaSandbox(box)})).rejects.toBeInstanceOf(VerifyInfraError);
  });

  test('a run that times out in the sandbox has failed', async () => {
    const box: Sandbox = {...containerSandbox().box, start: () => ({result: Promise.resolve({exitCode: 0, signal: 'SIGKILL', output: '', timedOut: true}), end() {}})};
    const done = await viaSandbox(box)('slow', '/copy');
    expect(done.ok).toBe(false);
    expect(done.output).toContain('timed out');
  });
});
