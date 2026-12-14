import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner, Tracker} from '../../ports';
import type {Finding} from '../waivers';
import {runSafetyCheckOutput} from './safety-check';

const runSafetyCheck = (root: string, run: CommandRunner) => runSafetyCheckOutput(root, run, undefined, {}).findings;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const CONFIG = JSON.stringify({migration_paths: ['db/migrations/**'], data_test_paths: ['tests/**']});

function repo(files: Record<string, string>, config: string | null = CONFIG): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-safety-'));
  dirs.push(root);
  const all = config === null ? files : {'.forger/safety.json': config, ...files};
  for (const [name, body] of Object.entries(all)) {
    mkdirSync(join(root, name, '..'), {recursive: true});
    writeFileSync(join(root, name), body);
  }
  return root;
}

/** Canned git: merge-base, name-status, the -U0 diff and untracked files. */
function git(opts: {status?: string; diff?: string; untracked?: string; mergeBase?: string}): CommandRunner {
  return cmd => {
    if (cmd.startsWith('git merge-base')) return opts.mergeBase ?? 'abc123';
    if (cmd.startsWith('git diff --name-status')) return opts.status ?? '';
    if (cmd.startsWith('git diff -U0')) return opts.diff ?? '';
    if (cmd.startsWith('git ls-files')) return opts.untracked ?? '';
    return '';
  };
}

const token = 'ghp_' + 'z'.repeat(36);
const addedLine = (file: string, text: string) => `+++ b/${file}\n@@ -0,0 +3 @@\n+${text}`;

describe('runSafetyCheck', () => {
  test('a secret added to a tracked file fails on its line', () => {
    const root = repo({'a.ts': ''});
    const out = runSafetyCheck(root, git({status: 'M\ta.ts', diff: addedLine('a.ts', `t = "${token}"`)}));
    expect(out.map(f => [f.file, f.line, f.rule])).toEqual([['a.ts', 3, 'github-token']]);
  });

  test('a secret in an untracked file fails too', () => {
    const root = repo({'new.ts': `ok\nt = "${token}"\n`});
    const out = runSafetyCheck(root, git({untracked: 'new.ts'}));
    expect(out.map(f => [f.file, f.line, f.rule])).toEqual([['new.ts', 2, 'github-token']]);
  });

  test('an untracked env file fails; its example passes', () => {
    const root = repo({'.env': 'A=1\n', '.env.example': 'A=\n'});
    const out = runSafetyCheck(root, git({untracked: '.env\n.env.example'}));
    expect(out.map(f => [f.file, f.rule])).toEqual([['.env', 'env-file']]);
  });

  test('a migration without a test fails; with a test passes', () => {
    const root = repo({'db/migrations/1.ts': 'x', 'tests/m.test.ts': 'y'});
    expect(runSafetyCheck(root, git({status: 'A\tdb/migrations/1.ts'})).map(f => f.rule)).toEqual(['migration-without-test']);
    expect(runSafetyCheck(root, git({status: 'A\tdb/migrations/1.ts\nA\ttests/m.test.ts'}))).toEqual([]);
  });

  test('a deleted migration needs no test', () => {
    const root = repo({});
    expect(runSafetyCheck(root, git({status: 'D\tdb/migrations/1.ts'}))).toEqual([]);
  });

  test('a clean branch passes', () => {
    const root = repo({'a.ts': 'x'});
    expect(runSafetyCheck(root, git({status: 'M\ta.ts', diff: addedLine('a.ts', 'const a = 1;')}))).toEqual([]);
  });

  test('a missing config is an error, not a pass', () => {
    expect(() => runSafetyCheck(repo({}, null), git({}))).toThrow('.forger/safety.json not found');
  });

  test('an unresolvable base is an error, not a pass', () => {
    expect(() => runSafetyCheck(repo({}), git({mergeBase: ''}))).toThrow('merge-base');
  });
});

describe('the dependency audit', () => {
  const withAudit = JSON.stringify({migration_paths: [], data_test_paths: [], audit_command: 'npm audit --audit-level=high'});
  const auditRun = (reply: string, seen: string[] = []): CommandRunner => cmd => {
    if (cmd.includes('npm audit')) {
      seen.push(cmd);
      return reply;
    }
    return git({})(cmd);
  };

  test('an audit command that exits non-zero is a finding with the end of its output', () => {
    const root = repo({}, withAudit);
    const lines = Array.from({length: 40}, (_, i) => `line ${i}`).join('\n');
    const out = runSafetyCheck(root, auditRun(`${lines}\n\nforger-audit-exit:1\n`));
    expect(out).toHaveLength(1);
    expect(out[0]?.opinion).toBe('safety.dependency-audit');
    expect(out[0]?.detail).toContain('line 39');
    expect(out[0]?.detail).not.toContain('line 0\n');
  });

  test('an audit command that exits zero is no finding', () => {
    const root = repo({}, withAudit);
    expect(runSafetyCheck(root, auditRun('found 0 vulnerabilities\n\nforger-audit-exit:0\n'))).toEqual([]);
  });

  test('an audit command that cannot start is a finding', () => {
    const root = repo({}, withAudit);
    expect(runSafetyCheck(root, auditRun('sh: npm: not found\n\nforger-audit-exit:127\n')).map(f => f.rule)).toEqual(['audit-cannot-start']);
    expect(runSafetyCheck(root, auditRun('')).map(f => f.rule)).toEqual(['audit-cannot-start']);
  });

  test('no audit command configured is a gap, not a pass', () => {
    const root = repo({});
    const out = runSafetyCheckOutput(root, git({}));
    expect(out.findings).toEqual([]);
    expect(out.gaps).toEqual([{file: '.forger/safety.json', opinion: 'safety.dependency-audit', modality: 'MAY', detail: 'no audit command configured'}]);
  });

  test('a configured audit command leaves no gap', () => {
    const root = repo({}, withAudit);
    expect(runSafetyCheckOutput(root, auditRun('\nforger-audit-exit:0\n')).gaps).toEqual([]);
  });
});

/** Canned git and forge for a branch that changes one lockfile. */
function lockfileRun(opts: {branch?: string; body?: string; status?: string} = {}): CommandRunner {
  const base = git({status: opts.status ?? 'M\tapp/bun.lock'});
  return cmd => {
    if (cmd.startsWith('git rev-parse')) return opts.branch ?? 'feat/issue-7';
    if (cmd.startsWith('gh pr view')) return opts.body ?? '';
    return base(cmd);
  };
}

const labelled = (...labels: string[]) => ({labels: () => labels}) as unknown as Tracker;

describe('a lockfile change', () => {
  const check = (run: CommandRunner, tracker: Tracker = labelled('enhancement'), config = CONFIG, env = {}) => runSafetyCheckOutput(repo({}, config), run, tracker, env);
  const named = (out: {warnings: Finding[]}) => out.warnings.map(f => [f.file, f.opinion]);

  test('a change to a lockfile under a ticket with no dependencies label and no Lockfile line is a finding', () => {
    expect(named(check(lockfileRun({body: 'Adds a thing'})))).toEqual([['app/bun.lock', 'safety.lockfile-change']]);
  });

  test('a change to a lockfile under a dependencies ticket is not a finding', () => {
    expect(named(check(lockfileRun(), labelled('dependencies')))).toEqual([]);
  });

  test('a pull request body with a Lockfile line that says why is not a finding', () => {
    expect(named(check(lockfileRun({body: 'Adds a thing\n\nLockfile: the new parser'})))).toEqual([]);
  });

  test('a Lockfile line with nothing after it gives no reason', () => {
    expect(named(check(lockfileRun({body: 'Lockfile:  \nmore'})))).toHaveLength(1);
  });

  test('the lockfile opinion warns by default and fails when the safety config says so', () => {
    const byDefault = check(lockfileRun());
    expect([byDefault.findings.length, byDefault.warnings.length]).toEqual([0, 1]);
    const strict = check(lockfileRun(), labelled(), JSON.stringify({...JSON.parse(CONFIG), lockfile_change: 'fail'}));
    expect([strict.findings.map(f => f.file), strict.warnings]).toEqual([['app/bun.lock'], []]);
  });

  test('a deleted lockfile is a change too', () => {
    expect(named(check(lockfileRun({status: 'D\tyarn.lock'})))).toEqual([['yarn.lock', 'safety.lockfile-change']]);
  });

  test('a detached CI checkout takes the branch and the body from the pull request event', () => {
    const event = join(repo({'event.json': JSON.stringify({pull_request: {body: 'Lockfile: the new parser'}})}), 'event.json');
    expect(named(check(lockfileRun({branch: 'HEAD'}), labelled(), CONFIG, {GITHUB_HEAD_REF: 'feat/issue-7', GITHUB_EVENT_PATH: event}))).toEqual([]);
    expect(named(check(lockfileRun({branch: 'HEAD'}), labelled('dependencies'), CONFIG, {GITHUB_HEAD_REF: 'feat/issue-7'}))).toEqual([]);
  });

  test('an event file that cannot be read gives no body', () => {
    const env = {GITHUB_HEAD_REF: 'feat/issue-7', GITHUB_EVENT_PATH: join(repo({}), 'missing.json')};
    expect(named(check(lockfileRun({branch: 'HEAD'}), labelled(), CONFIG, env))).toHaveLength(1);
  });

  test('a ticket that cannot be read excuses nothing', () => {
    const broken = {
      labels: () => {
        throw new Error('offline');
      },
    } as unknown as Tracker;
    expect(named(check(lockfileRun(), broken))).toHaveLength(1);
  });

  test('a value other than warn or fail is a config error', () => {
    expect(() => check(lockfileRun(), labelled(), JSON.stringify({...JSON.parse(CONFIG), lockfile_change: 'off'}))).toThrow('lockfile_change');
  });
});

/** Canned git and forge for a branch that changes the given paths. */
function threatRun(paths: string[], body: string): CommandRunner {
  const base = git({status: paths.map(p => `M\t${p}`).join('\n')});
  return cmd => {
    if (cmd.startsWith('git rev-parse')) return 'feat/issue-7';
    if (cmd.startsWith('gh pr view')) return body;
    return base(cmd);
  };
}

describe('a threat note', () => {
  const sensitiveConfig = JSON.stringify({...JSON.parse(CONFIG), sensitive_paths: ['src/auth/**']});
  const check = (paths: string[], body: string, config = sensitiveConfig) => runSafetyCheckOutput(repo({}, config), threatRun(paths, body), undefined, {}).findings.filter(f => f.opinion === 'safety.threat-note');

  test('a diff on a sensitive path with no threat note is a finding that names the path', () => {
    const out = check(['src/auth/login.ts', 'README.md'], 'Adds a login');
    expect(out.map(f => [f.file, f.rule])).toEqual([['src/auth/login.ts', 'threat-note-missing']]);
    expect(out[0]?.detail).toContain('src/auth/login.ts');
  });

  test('a threat note with only its heading is no note', () => {
    expect(check(['src/auth/login.ts'], 'x\n\n## Threat note\n\n## Screenshots\nnone').map(f => f.rule)).toEqual(['threat-note-empty']);
    expect(check(['src/auth/login.ts'], '## Threat note\n<!-- needed on a sensitive path -->\n<What can go wrong>').map(f => f.rule)).toEqual(['threat-note-empty']);
  });

  test('a thing that can go wrong with nothing done about it is a finding', () => {
    const body = '## Threat note\n\n- a stolen session: the token is rotated on login\n- a guessed password\n- a replayed link:\n';
    const out = check(['src/auth/login.ts'], body);
    expect(out.map(f => f.rule)).toEqual(['threat-without-mitigation', 'threat-without-mitigation']);
    expect(out[0]?.detail).toContain('a guessed password');
  });

  test('a note whose things that can go wrong all say what is done passes', () => {
    expect(check(['src/auth/login.ts'], '## Threat note\n\n- a stolen session: the token is rotated on login\n')).toEqual([]);
  });

  test('no sensitive_paths configured is no finding', () => {
    expect(check(['src/auth/login.ts'], 'Adds a login', CONFIG)).toEqual([]);
  });

  test('a diff that touches no sensitive path needs no note', () => {
    expect(check(['src/ui/button.ts'], 'Adds a button')).toEqual([]);
  });

  test('sensitive_paths must be a list of globs', () => {
    expect(() => check(['a.ts'], '', JSON.stringify({...JSON.parse(CONFIG), sensitive_paths: 'src'}))).toThrow('sensitive_paths');
  });
});
