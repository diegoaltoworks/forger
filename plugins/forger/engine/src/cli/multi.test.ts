import {afterEach, describe, expect, test} from 'bun:test';
import {appendFileSync, mkdirSync} from 'fs';
import {basename, join} from 'path';

import {loadConfig} from '../config';
import {eventLine, terminalEvent} from '../loop';

import {reportRepos, reposOf, watchRepos} from './multi';
import {project, removeProjects, verifyContext} from './verify-fake.test';

afterEach(removeProjects);

describe('report across repositories', () => {
  const reading = (values: Record<string, unknown>) => {
    const [good, bad, quiet] = [project(), project(), project()];
    const calls: Array<[string, string[]]> = [];
    const engine = (repo: string, args: string[]) => {
      calls.push([repo, args]);
      if (repo === good) return {exitCode: 0, stdout: JSON.stringify({merged: ['one'], in_progress: [], declined: [], recovered: [], handed_over: [], next: [], waiting_on_owner: []}), stderr: ''};
      return {exitCode: 1, stdout: '', stderr: repo === bad ? 'no tracker\n' : ''};
    };
    const c = verifyContext({values: {repos: `${good},${bad},${quiet}`, ...values}, deps: {engine}});
    return {...c, calls, names: [good, bad, quiet].map(p => basename(p))};
  };

  test('asks each repository for its report, and names the ones that cannot give it', () => {
    const c = reading({json: true, since: '2000-01-01', from: 'branch'});
    reportRepos(c.ctx);
    expect(c.calls[0]?.[1]).toEqual(['report', '--json', '--since', '2000-01-01', '--from', 'branch']);
    const text = c.out.join('\n');
    expect(() => JSON.parse(text)).not.toThrow();
    expect(text).toContain('no tracker');
    expect(text).toContain('report exited 1');
    expect(text).toContain('one');
  });

  test('without --json it prints text that names every repository', () => {
    const c = reading({});
    reportRepos(c.ctx);
    for (const name of c.names) expect(c.out.join('\n')).toContain(name);
  });

  test('--repos refuses an empty list and a folder that is not there', () => {
    expect(() => reposOf(verifyContext({values: {repos: ' , '}}).ctx)).toThrow('--repos needs one or more repository paths');
    expect(() => reposOf(verifyContext({values: {repos: '/no/such/folder'}}).ctx)).toThrow('--repos: no such directory: /no/such/folder');
  });
});

describe('watch across repositories', () => {
  test('prints each event that arrives, tagged with its repository', async () => {
    const root = project();
    const events = join(root, loadConfig(root).paths.events);
    mkdirSync(join(events, '..'), {recursive: true});
    const c = verifyContext({values: {repos: root, timeout: '0'}});
    const watching = watchRepos(c.ctx);
    appendFileSync(events, eventLine(terminalEvent('halted', 1, 'issue-1', 'done')));
    await watching;
    expect(JSON.parse(c.out[0] ?? '')).toMatchObject({repo: basename(root), event: 'halted'});
    expect(c.codes).toEqual([2]);
  });
});
