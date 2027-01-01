/** The start script of a container, run by the real shell with the real git. */

import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {DEFAULT_AUTHOR} from '../config';
import {runArgs, runEnv, WORKDIR} from './docker-plan';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

describe('the start script of a container', () => {
  const ORIGIN = 'https://github.com/acme/widgets.git';

  /**
   * Runs the real script with the real git in a home and a work folder of its own. Only `clone` is replaced, by a
   * local repository, and it records the credential git would have used for the origin and for another host.
   */
  function startScript(env: Record<string, string>, author?: {name: string; email: string}) {
    const root = mkdtempSync(join(tmpdir(), 'forger-script-'));
    dirs.push(root);
    const bin = join(root, 'bin');
    const home = join(root, 'home');
    const work = join(root, 'work');
    for (const d of [bin, home]) mkdirSync(d);
    const realGit = Bun.which('git')!;
    const ask = (host: string, file: string) => `printf 'protocol=https\\nhost=${host}\\n\\n' | GIT_TERMINAL_PROMPT=0 ${realGit} credential fill > ${root}/${file} 2>/dev/null || true`;
    writeFileSync(join(bin, 'git'), ['#!/bin/sh', `echo "$*" >> ${root}/asked`, 'if [ "$1" = clone ]; then', ask('github.com', 'origin'), ask('elsewhere.example', 'other'), `exec ${realGit} init -q -b main ${work}`, 'fi', `exec ${realGit} "$@"`].join('\n'), {mode: 0o755});
    const input = {name: 'n', image: 'img', repoKey: 'k', origin: ORIGIN, baseBranch: 'main', branch: 'feat/a', command: 'git', args: ['commit', '-q', '--allow-empty', '-m', 'work'], passthrough: [], author};
    const args = runArgs(input);
    const script = args[args.indexOf('-c') + 1]!.replaceAll(WORKDIR, work);
    const done = Bun.spawnSync(['sh', '-c', script, 'forger-worker', input.command, ...input.args], {
      env: {PATH: `${bin}:${process.env.PATH}`, HOME: home, GIT_CONFIG_NOSYSTEM: '1', ...runEnv(input, env)},
    });
    const read = (file: string) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf-8') : '');
    const log = Bun.spawnSync([realGit, '-C', work, 'log', '-1', '--format=%an <%ae> %cn <%ce>']).stdout.toString().trim();
    return {exitCode: done.exitCode, stderr: done.stderr.toString(), args, read, log};
  }

  test('the clone reads the token from a credential helper', () => {
    for (const variable of ['GH_TOKEN', 'GITHUB_TOKEN']) {
      const r = startScript({[variable]: 'ghs_private'});
      expect([r.exitCode, r.stderr]).toEqual([0, '']);
      expect(r.read('origin')).toContain('password=ghs_private');
      expect(r.read('other')).not.toContain('ghs_private');
      expect(r.read('home/.gitconfig')).toContain('helper');
      expect(r.read('home/.gitconfig')).not.toContain('ghs_private');
      expect(r.read('asked')).not.toContain('ghs_private');
      expect(r.args.join(' ')).not.toContain('ghs_private');
    }
  });

  test('a run with no token sets no credential helper', () => {
    const r = startScript({GH_TOKEN: '', GITHUB_TOKEN: ''});
    expect(r.exitCode).toBe(0);
    expect(r.read('home/.gitconfig')).not.toContain('credential');
  });

  test('a commit has the author of the run, and never a person by default', () => {
    expect(startScript({}).log).toBe(`${DEFAULT_AUTHOR.name} <${DEFAULT_AUTHOR.email}> ${DEFAULT_AUTHOR.name} <${DEFAULT_AUTHOR.email}>`);
    const bot = {name: "the team's bot", email: 'bot@example.invalid'};
    expect(startScript({}, bot).log).toBe(`${bot.name} <${bot.email}> ${bot.name} <${bot.email}>`);
  });
});
