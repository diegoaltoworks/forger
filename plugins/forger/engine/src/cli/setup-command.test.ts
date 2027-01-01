import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../ports';
import {capturing} from '../ports';
import {fakeContext} from './fake-context.test';
import {readProjects} from './launcher/projects';
import {setup} from './setup';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const pluginRoot = join(import.meta.dir, '..', '..', '..');

function tmp(files: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-setup-cmd-')));
  dirs.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), {recursive: true});
    writeFileSync(join(root, name), content);
  }
  return root;
}

const quiet: CommandRunner = () => '';

async function run(root: string, values: Record<string, unknown> = {}, env: Record<string, string> = {}, runner: CommandRunner = quiet) {
  const home = tmp();
  const fake = fakeContext({
    values: {'no-starter': true, ...values},
    projectRoot: root,
    pluginRoot,
    deps: {env: {HOME: home, ...env}},
    installedSkills: () => [],
    run: () => runner,
    capture: () => capturing(runner),
  });
  await setup.run(fake.ctx);
  return {...fake, home, out: fake.out.join('\n'), err: fake.err.join('\n')};
}

describe('setup', () => {
  test('records the repository for install', async () => {
    const root = tmp();
    const result = await run(root);
    expect(result.codes).toEqual([]);
    expect(readProjects(result.home)).toEqual([root]);
  });

  test('a list of repositories that cannot be written does not fail setup', async () => {
    const result = await run(tmp(), {}, {HOME: join(tmp({file: ''}), 'file')});
    expect(result.codes).toEqual([]);
  });

  test('labels that cannot be created are reported, and the files stay', async () => {
    const root = tmp();
    const result = await run(root, {json: true, tracker: 'github'}, {}, cmd => {
      if (cmd.startsWith('gh ')) throw new Error('no remote');
      return '';
    });
    expect(JSON.parse(result.out).labels.error).toContain('could not create the loop labels');
    expect(existsSync(join(root, '.forger/workloop.config.json'))).toBe(true);
  });

  test('the text answer lists each label it created and each file it wrote', async () => {
    const result = await run(tmp(), {tracker: 'github', harness: 'opencode'}, {}, cmd => (cmd.startsWith('gh label list') ? '[]' : ''));
    expect(result.out).toContain('label   ready-for-agent');
    expect(result.out).toContain('.forger/workloop.config.json');
  });

  const JIRA = {json: true, tracker: 'jira', 'jira-site': 'https://x.atlassian.net', 'jira-project': 'AB'};
  const credentials = {JIRA_EMAIL: 'a@example.invalid', JIRA_API_TOKEN: 't'};

  test('with the Jira variables set it makes the status issue, or says why it could not', async () => {
    const refused = await run(tmp(), JIRA, credentials, cmd => {
      if (cmd.includes('atlassian.net')) throw new Error('site is down');
      return '';
    });
    expect(JSON.parse(refused.out).jira).toMatchObject({checks_run: true, status_issue: false});
    expect(JSON.parse(refused.out).jira.error).toContain('could not make the status issue');
  });

  test('a config that cannot be read is an error and holds no runner', async () => {
    const result = await run(tmp({'.forger/workloop.config.json': 'not json'}));
    expect(result.codes).toEqual([1]);
    expect(result.err).not.toBe('');
  });

  test('unreadable testing settings skip the coverage advice', async () => {
    const result = await run(tmp({'.forger/testing.json': 'not json'}), {json: true, packs: 'testing'});
    expect(JSON.parse(result.out).coverage).toBeUndefined();
  });

  test('--resolved without a lock is refused', async () => {
    const result = await run(tmp(), {resolved: ['.forger/process.md']});
    expect(result.err).toContain('run setup first');
    expect(result.codes).toEqual([1]);
  });

  test('--resolved takes the merged file and deletes the upstream copy', async () => {
    const root = tmp();
    await run(root);
    const lock = JSON.parse(readFileSync(join(root, '.forger/forger.lock.json'), 'utf-8')) as {packs: Array<{files: Array<{path: string}>}>};
    const path = lock.packs.flatMap(p => p.files).find(f => f.path.endsWith('process.md'))!.path;
    writeFileSync(join(root, `${path}.upstream`), 'theirs');
    const result = await run(root, {resolved: [path]});
    expect(result.codes).toEqual([]);
    expect(result.out).toContain(`resolved       ${path}`);
    expect(existsSync(join(root, `${path}.upstream`))).toBe(false);
  });

  test('--upgrade reads the repository through the context runner for a pack it adds', async () => {
    const root = tmp();
    await run(root);
    const lockPath = join(root, '.forger/forger.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf-8')) as {packs: Array<{id: string}>};
    writeFileSync(lockPath, JSON.stringify({...lock, packs: lock.packs.filter(p => p.id !== 'structure')}));
    rmSync(join(root, '.forger/structure.json'));
    rmSync(join(root, '.forger/structure-baseline.json'), {force: true});
    const commands: string[] = [];
    const result = await run(root, {upgrade: true, json: true}, {}, cmd => (commands.push(cmd), ''));
    expect(result.codes).toEqual([]);
    expect(commands.some(c => c.includes('ls-files'))).toBe(true);
    expect(existsSync(join(root, '.forger/structure.json'))).toBe(true);
  });

  test('--upgrade with a lock that cannot be read is refused', async () => {
    const result = await run(tmp({'.forger/forger.lock.json': 'not json'}), {upgrade: true});
    expect(result.codes).toEqual([1]);
    expect(result.err).not.toBe('');
  });
});
