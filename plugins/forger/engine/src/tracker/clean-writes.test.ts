import {expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

import type {TrackerWrite} from '../ports';
import {openTracker} from './open';

const clean = (text: string): string => text.replaceAll('/srv/me', '~');

test.each<TrackerWrite>([
  {kind: 'file', title: 'in /srv/me', body: 'at /srv/me/a', labels: []},
  {kind: 'comment', ticket: 1, body: 'at /srv/me/a'},
  {kind: 'body', ticket: 1, body: 'at /srv/me/a'},
  {kind: 'close', ticket: 1, comment: 'at /srv/me/a'},
])('a written text holds no folder of the machine: %o', write => {
  const ran: string[] = [];
  const run = (command: string): string => {
    ran.push(command);
    return '';
  };
  const capture = (command: string) => ({exitCode: 0, stdout: run(command), stderr: ''});
  const tracker = openTracker({tracker: {kind: 'github', label: 'ready', ignore: []}}, run, capture, clean);
  tracker.apply(write);
  tracker.apply(write, {whole: true});
  expect(ran).toHaveLength(2);
  expect(ran.join()).toContain('~');
  expect(ran.join()).not.toContain('/srv/me');
});

test('every tracker the engine opens cleans what it writes', () => {
  const src = join(import.meta.dir, '..');
  const calls = [...new Bun.Glob('**/*.ts').scanSync(src)]
    .filter(f => !f.endsWith('.test.ts') && f !== 'tracker/open.ts')
    .flatMap(f => readFileSync(join(src, f), 'utf-8').split('\n').filter(line => line.includes('openTracker(')).map(line => `${f}: ${line.trim()}`));
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter(c => !c.includes('pathCleaner('))).toEqual([]);
});
