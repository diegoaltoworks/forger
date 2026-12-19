import {describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {HOOK_LINE, hookCommandLine} from './line';

/** Runs the line through a shell with exactly the environment given. */
function run(call: string, env: Record<string, string>): {status: number | null; stdout: string; stderr: string} {
  const r = Bun.spawnSync(['sh', '-c', hookCommandLine(call)], {env: {PATH: process.env.PATH ?? '', ...env}, stdin: Buffer.from('{}')});
  return {status: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString()};
}

const worker = {FORGER_ROLE: 'worker'};

describe('the hook line', () => {
  test('the hook line refuses a worker\'s call when the hook cannot run', () => {
    for (const call of ['sh -c "exit 7"', 'no-such-command-forger-482', 'sh -c "kill -9 \\$\\$"']) {
      const r = run(call, worker);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('forger hook could not run');
      expect(r.stderr).toContain('this call is refused');
      expect(r.stderr).toMatch(/status \d+/);
    }
  });

  test('the hook line passes a refusal and an allowed call through with their status', () => {
    for (const env of [worker, {} as Record<string, string>]) {
      const refused = run('sh -c "echo use the merge tool >&2; exit 2"', env);
      expect(refused).toMatchObject({status: 2, stderr: 'use the merge tool\n'});
      const allowed = run('echo fine', env);
      expect(allowed).toMatchObject({status: 0, stdout: 'fine\n', stderr: ''});
    }
  });

  test('the hook line lets a session that is not a worker through and says it is not guarded', () => {
    for (const env of [{} as Record<string, string>, {FORGER_ROLE: 'supervisor'}]) {
      const r = run('sh -c "exit 7"', env);
      expect(r.status).toBe(7);
      expect(r.stderr).toContain('forger hook could not run (status 7); this session is not guarded');
    }
  });
});

describe('the hook line outside a worker', () => {
  function engine(label: string): string {
    const folder = mkdtempSync(join(tmpdir(), 'forger-line-'));
    mkdirSync(join(folder, 'bin'), {recursive: true});
    writeFileSync(join(folder, 'bin', 'work.ts'), `console.log(${JSON.stringify(label)});`);
    return folder;
  }

  function runLine(env: Record<string, string>): {status: number | null; stdout: string; stderr: string} {
    const r = Bun.spawnSync(['sh', '-c', HOOK_LINE], {env: {PATH: process.env.PATH ?? '', ...env}, stdin: Buffer.from('{}')});
    return {status: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString()};
  }

  test('the hook line falls back to the installed engine when FORGER_PLUGIN_ROOT is unset', () => {
    const home = mkdtempSync(join(tmpdir(), 'forger-home-'));
    try {
      mkdirSync(join(home, '.forger/engine/plugins'), {recursive: true});
      const installed = engine('installed');
      symlinkSync(installed, join(home, '.forger/engine/plugins/forger'));
      expect(runLine({HOME: home})).toMatchObject({status: 0, stdout: 'installed\n', stderr: ''});
    } finally {
      rmSync(home, {recursive: true, force: true});
    }
  });

  test('the hook line runs the engine for a worker with the variable set and for a session without it', () => {
    const home = mkdtempSync(join(tmpdir(), 'forger-home-'));
    const started = engine('started');
    try {
      mkdirSync(join(home, '.forger/engine/plugins'), {recursive: true});
      symlinkSync(engine('installed'), join(home, '.forger/engine/plugins/forger'));
      expect(runLine({HOME: home, FORGER_ROLE: 'worker', FORGER_PLUGIN_ROOT: started}).stdout).toBe('started\n');
      expect(runLine({HOME: home, FORGER_PLUGIN_ROOT: started}).stdout).toBe('started\n');
      expect(runLine({HOME: home, FORGER_ROLE: 'worker'}).stdout).toBe('installed\n');
      expect(runLine({HOME: home}).stdout).toBe('installed\n');
    } finally {
      rmSync(home, {recursive: true, force: true});
    }
  });

  test('the hook that cannot run names the folder it looked in and the fix', () => {
    const home = mkdtempSync(join(tmpdir(), 'forger-home-'));
    try {
      const guest = runLine({HOME: home});
      expect(guest.status).not.toBe(0);
      expect(guest.stderr).toContain('this session is not guarded');
      expect(guest.stderr).toContain(`it looked in ${join(home, '.forger/engine/plugins/forger')}`);
      expect(guest.stderr).toContain('set FORGER_PLUGIN_ROOT to the engine\'s plugin folder, or run setup --upgrade');
      const elsewhere = runLine({HOME: home, FORGER_PLUGIN_ROOT: '/nowhere/forger'});
      expect(elsewhere.stderr).toContain('it looked in /nowhere/forger');
      const worker = runLine({HOME: home, FORGER_ROLE: 'worker'});
      expect(worker.status).toBe(2);
      expect(worker.stderr).toContain('this call is refused');
    } finally {
      rmSync(home, {recursive: true, force: true});
    }
  });
});
