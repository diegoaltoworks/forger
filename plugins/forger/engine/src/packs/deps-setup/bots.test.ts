import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {botAdvice, formatBotAdvice} from './bots';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});
function repo(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-botadvice-'));
  dirs.push(root);
  for (const f of files) {
    mkdirSync(join(root, f, '..'), {recursive: true});
    writeFileSync(join(root, f), '');
  }
  return root;
}

describe('botAdvice', () => {
  test('a repository without a bot configuration gets no advice', () => {
    expect(botAdvice(repo([]), 7)).toEqual([]);
  });

  test('a renovate configuration gets the age and grouping settings', () => {
    expect(botAdvice(repo(['.github/renovate.json']), 5)).toEqual([
      {
        bot: 'renovate',
        file: '.github/renovate.json',
        cooldown: '"minimumReleaseAge": "5 days"',
        grouping: '"packageRules": [{"matchUpdateTypes": ["minor", "patch"], "groupName": "patch and minor"}]',
      },
    ]);
  });

  test('a dependabot configuration gets the cooldown and groups settings', () => {
    const [advice] = botAdvice(repo(['.github/dependabot.yml']), 3);
    expect(advice?.bot).toBe('dependabot');
    expect(advice?.cooldown).toContain('default-days: 3');
    expect(advice?.grouping).toContain('patch-and-minor');
  });

  test('the first of a bot\'s file names found is the one named, and both bots can be present', () => {
    const advice = botAdvice(repo(['renovate.json', '.renovaterc', '.github/dependabot.yaml']), 7);
    expect(advice.map(a => [a.bot, a.file])).toEqual([
      ['renovate', 'renovate.json'],
      ['dependabot', '.github/dependabot.yaml'],
    ]);
  });
});

describe('formatBotAdvice', () => {
  test('two lines per bot, naming the file and saying setup does not edit it', () => {
    const lines = formatBotAdvice(botAdvice(repo(['renovate.json']), 7));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('renovate renovate.json: setup does not edit it; for the same cooldown as deps.cooldown_days add "minimumReleaseAge": "7 days"');
    expect(lines[1]).toStartWith('renovate renovate.json: to group patch and minor updates add ');
  });
  test('no advice is no lines', () => {
    expect(formatBotAdvice([])).toEqual([]);
  });
});
