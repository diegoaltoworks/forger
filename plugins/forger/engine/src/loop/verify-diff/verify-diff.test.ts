import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {DEFAULT_GENERATED, mergeConfig} from '../../config';
import type {AgentRunner, CommandRunner} from '../../ports';
import {githubTracker} from '../../tracker';
import {handedOver, handoverComment} from '../handover';
import {verifyPr, type VerifyOptions} from '../verify';
import {diffFile, summariseDiff} from './decide';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const written = 'diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;\n';
const lock = 'diff --git a/web/bun.lock b/web/bun.lock\nindex 1..2 100644\n--- a/web/bun.lock\n+++ b/web/bun.lock\n@@ -1 +1 @@\n-OLD-LOCK\n+NEW-LOCK\n';
const blob = 'diff --git a/design/export.fig b/design/export.fig\nnew file mode 100644\nindex 0..2\nBinary files /dev/null and b/design/export.fig differ\n';

interface Setup {
  /** The base branch's config file; absent means the base tracks none. */
  baseConfig?: string;
  generated?: string[];
}

async function verify(diff: string, setup: Setup = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-verify-diff-'));
  dirs.push(root);
  const run: CommandRunner = cmd => {
    if (cmd.startsWith('gh pr view')) return JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'deadbeef', headRefName: 'feat/issue-9', baseRefName: 'main', statusCheckRollup: []});
    if (cmd.startsWith('gh issue view')) return '## Acceptance\n- [ ] first\n';
    if (cmd.startsWith('gh pr diff')) return diff;
    if (cmd.startsWith('git merge-base')) return 'f0f0\n';
    if (cmd.startsWith('git cat-file -s')) return cmd.includes('f0f0:') ? '100\n' : '130\n';
    if (cmd.startsWith('git ls-tree --name-only')) return setup.baseConfig === undefined ? '' : 'cfg.json';
    if (cmd === 'git show origin/main:cfg.json') return setup.baseConfig!;
    return '';
  };
  const prompts: string[] = [];
  const agent: AgentRunner = {
    async run(o) {
      prompts.push(o.prompt);
      return {exitCode: 0, signal: null, output: '{"verdict":[{"criterion":"c1","verdict":"cannot_tell","missing":"no_test","evidence":[]}]}', timedOut: false};
    },
  };
  const opts: VerifyOptions = {
    pr: 5,
    queue: 'tracker',
    tracker: githubTracker(run),
    publishStatus: false,
    ticketNaming: 'closing-reference',
    backlogFile: '',
    verdictsDir: join(root, 'verdicts'),
    tmpDir: join(root, 'tmp'),
    tier: {model: 'deep', budget: 1},
    setup: '',
    generated: setup.generated ?? DEFAULT_GENERATED,
    configPath: 'cfg.json',
    model: 'opus',
    verifierCommand: 'forger:verify',
    timeoutMinutes: 1,
    killGraceSeconds: 1,
    sessionId: 's',
  };
  const record = await verifyPr(run, agent, opts);
  return {record, shown: prompts[0]?.split('## Diff against the base\n')[1]};
}

test("a changed file that matches verify.generated is summarised in one line and its content is not in the verifier's diff", async () => {
  const {shown} = await verify(lock);
  expect(shown).toBe('web/bun.lock: changed, content not shown (generated), size before 100 bytes, after 130 bytes\n');
});

test('a binary file is summarised whatever its name', async () => {
  const {shown} = await verify(blob, {generated: []});
  expect(shown).toBe('design/export.fig: changed, content not shown (binary), size before none, after 130 bytes\n');
});

test('a written file next to generated ones is in the diff in full', async () => {
  const {shown, record} = await verify(lock + written + blob);
  expect(shown).toContain(written);
  expect(shown).not.toContain('NEW-LOCK');
  expect(record.summarised).toEqual(['web/bun.lock', 'design/export.fig']);
});

test('the verdict lists the files that were summarised', async () => {
  const {record} = await verify(written + lock);
  expect(record.summarised).toEqual(['web/bun.lock']);
  const [handed] = handedOver([record], 1);
  expect(handoverComment(handed!, {c1: 'first'})).toContain('Summarised, not read:\n- web/bun.lock');
});

test('verify.generated is validated and has a default', () => {
  expect(mergeConfig({}).verify.generated).toEqual(DEFAULT_GENERATED);
  expect(DEFAULT_GENERATED).toContain('**/bun.lock');
  expect(DEFAULT_GENERATED).toContain('**/*.png');
  expect(mergeConfig({verify: {generated: ['dist/**']}} as never).verify.generated).toEqual(['dist/**']);
  for (const generated of ['dist/**', [1], ['']]) {
    expect(() => mergeConfig({verify: {generated}} as never)).toThrow('verify.generated');
  }
});

describe('the globs come from the base branch', () => {
  test('a pull request cannot add its own', async () => {
    const {shown} = await verify(written, {baseConfig: '{}', generated: ['**']});
    expect(shown).toBe(written);
  });

  test('a base config that cannot be read summarises nothing but binaries', async () => {
    const {record} = await verify(lock + blob, {baseConfig: 'not json'});
    expect(record.summarised).toEqual(['design/export.fig']);
  });
});

describe('the path of a diff section', () => {
  const sizes = () => ({before: 'x', after: 'y'});

  test('a rename is judged by its new path', () => {
    const section = 'diff --git a/a.lock b/src/a.ts\nsimilarity index 100%\nrename from a.lock\nrename to src/a.ts\n';
    expect(diffFile(section)).toMatchObject({from: 'a.lock', path: 'src/a.ts'});
    expect(summariseDiff(section, ['**/*.lock'], sizes).summarised).toEqual([]);
  });

  test('a deletion keeps its old path', () => {
    const section = 'diff --git a/yarn.lock b/yarn.lock\ndeleted file mode 100644\n--- a/yarn.lock\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n';
    expect(diffFile(section)).toMatchObject({path: 'yarn.lock', deleted: true});
  });

  test('a quoted path is read', () => {
    expect(diffFile('diff --git "a/caf\\303\\251.png" "b/caf\\303\\251.png"\nBinary files differ\n')?.path).toBe('caf\u00e9.png');
  });

  test('a written line that quotes git is not taken for a binary file', () => {
    const section = `${written}+Binary files a/x and b/x differ\n`;
    expect(summariseDiff(section, [], sizes)).toEqual({diff: section, summarised: []});
  });
});
