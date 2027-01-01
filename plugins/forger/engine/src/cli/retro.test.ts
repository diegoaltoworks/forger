import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, readFileSync, writeFileSync} from 'fs';
import {join} from 'path';

import {loadConfig} from '../config';
import {retro} from './retro';
import {project, removeProjects, verifyContext} from './verify-fake.test';

afterEach(removeProjects);

const context = (words: string[], values: Record<string, unknown> = {}, root = project()) =>
  verifyContext({root, values: {pr: undefined, ...values}, parts: {positionals: ['retro', ...words]}});

const recorded = (): string => {
  const root = project();
  const file = join(root, loadConfig(root).paths.checks);
  mkdirSync(join(file, '..'), {recursive: true});
  writeFileSync(file, '');
  return root;
};

async function said(words: string[], values: Record<string, unknown> = {}, root?: string) {
  const c = context(words, values, root);
  await retro.run(c.ctx);
  return c;
}

describe('retro demote', () => {
  test('refuses a count of merged tickets that is not a whole number', async () => {
    const c = await said(['demote'], {'min-merged': '-1', list: true});
    expect([c.err, c.codes]).toEqual([['--min-merged must be a whole number'], [1]]);
  });

  test('says when no check has written records', async () => {
    const c = await said(['demote'], {list: true});
    expect([c.err, c.codes]).toEqual([['nothing is recorded yet: no check run inside a worker has written records'], [1]]);
  });

  test('needs --list or --opinion', async () => {
    const c = await said(['demote'], {}, recorded());
    expect([c.err, c.codes]).toEqual([['Usage: retro demote --list | --opinion ID'], [1]]);
  });

  test('lists the candidates', async () => {
    const c = await said(['demote'], {list: true, json: true}, recorded());
    expect([c.out, c.codes]).toEqual([[JSON.stringify({candidates: []})], []]);
  });

  test('refuses an opinion that is not installed', async () => {
    const c = await said(['demote'], {opinion: 'nope'}, recorded());
    expect([c.err, c.codes]).toEqual([['nope is not an installed opinion with a check'], [1]]);
  });
});

describe('retro upstream', () => {
  test('prints the draft', async () => {
    const c = await said(['upstream'], {title: 'A title', lesson: 'A lesson', evidence: ['one']});
    expect(c.out[0]).toContain('A lesson');
    expect(c.codes).toEqual([]);
  });

  test('refuses a draft with parts missing', async () => {
    const c = await said(['upstream']);
    expect(c.err).toHaveLength(1);
    expect([c.out, c.codes]).toEqual([[], [1]]);
  });
});

describe('retro rule', () => {
  const rule = {name: 'small-steps', description: 'd', type: 'feedback', rule: 'Take small steps', owner: 'small steps', date: '2000-01-01', why: 'w', how: 'h'};

  test('writes the record and prints where', async () => {
    const root = project();
    const c = await said(['rule'], rule, root);
    expect(c.err).toEqual([]);
    expect(readFileSync(join(root, c.out[0] ?? ''), 'utf-8')).toContain('Take small steps');
  });

  test('refuses a record with parts missing', async () => {
    const c = await said(['rule']);
    expect(c.err).toHaveLength(1);
    expect(c.codes).toEqual([1]);
  });

  test('an unknown subcommand prints the usage', async () => {
    const c = await said([]);
    expect([c.err, c.codes]).toEqual([['Usage: retro rule|upstream|demote ...'], [1]]);
  });
});
