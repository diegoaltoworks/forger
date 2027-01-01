import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {githubTracker} from '../tracker';
import {capturing, type CommandRunner} from '../ports';
import {mergeConfig} from '../config';
import {fakeContext} from './fake-context.test';
import {handover} from './handover';
import {harnessOfRoot} from './harness-of';
import {linkBlockersCommand} from './link-blockers';
import {opinions, packs} from './packs';
import {prBody} from './pr-body';
import {formatCredentialSetup, formatSandboxSetup} from './setup-sandbox';
import {skills} from './skills';
import {split} from './split';
import {ticket} from './ticket';
import {rebase} from './worktree';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const pluginRoot = join(import.meta.dir, '..', '..', '..');

function project(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-read-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  return root;
}

const trackerOf = (run: CommandRunner) => () => githubTracker(run, capturing(run));
const failing: CommandRunner = () => {
  throw new Error('gh is down');
};

describe('handover --list', () => {
  test('says so when no ticket was handed over', async () => {
    const root = project();
    const fake = fakeContext({values: {list: true}, projectRoot: root, config: mergeConfig({}), run: () => () => ''});
    await handover.run(fake.ctx);
    expect(fake.out).toEqual(['No tickets handed over.']);
    expect(fake.codes).toEqual([]);
  });
});

describe('the harness of a project', () => {
  test('is unknown when the config cannot be read', () => {
    expect(harnessOfRoot(project({'.forger/workloop.config.json': 'not json'}))).toBeUndefined();
  });
});

describe('link-blockers', () => {
  async function link(values: Record<string, unknown>, run: CommandRunner) {
    const fake = fakeContext({values, tracker: trackerOf(run)});
    await linkBlockersCommand.run(fake.ctx);
    return fake;
  }

  test('refuses without an issue number', async () => {
    const fake = await link({}, failing);
    expect(fake.err).toEqual(['link-blockers: --issue N is required']);
    expect(fake.codes).toEqual([1]);
  });

  test('says what it linked', async () => {
    const tracker = {links: () => null, apply: () => '', text: () => ''};
    const fake = fakeContext({values: {issue: '7'}, tracker: () => ({...tracker, links: (n: number) => (n === 7 ? {ref: '7', body: '## Blocked by\n\n- #8\n', native: []} : null)})});
    await linkBlockersCommand.run(fake.ctx);
    expect(fake.out.join('')).toStartWith('#7: linked');
  });

  test('a tracker that fails is reported', async () => {
    const fake = await link({issue: '7'}, failing);
    expect(fake.err.join('')).toContain('gh is down');
    expect(fake.codes).toEqual([1]);
  });
});

describe('packs and opinions', () => {
  test('list the available packs and the installed opinions as text', async () => {
    const lock = JSON.stringify({packs: [{id: 'base', version: '1.0.0', files: []}]});
    const root = project({'.forger/forger.lock.json': lock});
    const listed = fakeContext({projectRoot: root, pluginRoot});
    await packs.run(listed.ctx);
    expect(listed.out.join('')).toContain('base');
    const held = fakeContext({projectRoot: root, pluginRoot});
    await opinions.run(held.ctx);
    expect(held.out).toHaveLength(1);
    expect(held.err).toEqual([]);
  });

  test('a lock file that cannot be read is an error', async () => {
    const fake = fakeContext({projectRoot: project({'.forger/forger.lock.json': 'not json'}), pluginRoot});
    await packs.run(fake.ctx);
    expect(fake.out).toEqual([]);
    expect(fake.err).toHaveLength(1);
    expect(fake.codes).toEqual([1]);
  });
});

describe('pr-body refusals', () => {
  async function body(values: Record<string, unknown>) {
    const fake = fakeContext({values});
    await prBody.run(fake.ctx);
    return fake;
  }

  test('needs a file', async () => {
    const fake = await body({});
    expect(fake.err).toEqual(['pr-body: --file is required']);
    expect(fake.codes).toEqual([1]);
  });

  test('needs a number as the issue', async () => {
    const fake = await body({file: 'x', issue: 'seven'});
    expect(fake.err).toEqual(['pr-body: --issue must be a number; got "seven"']);
    expect(fake.codes).toEqual([1]);
  });
});

describe('the setup lines for a sandbox and a credential', () => {
  test('name each Docker fix and the missing image', () => {
    const lines = formatSandboxSetup({sandbox: 'docker', docker: {reachable: false, image: '', fix: ['start Docker']}} as never);
    expect(lines.slice(0, 2)).toEqual(['sandbox docker', '! start Docker']);
    expect(lines).toHaveLength(3);
  });

  test('say how to make a subscription token', () => {
    expect(formatCredentialSetup({harness: 'claude', kind: 'subscription', variables: ['A', 'B'], howTo: 'run it'} as never)).toEqual(['credential claude subscription: A or B', '  to make it: run it']);
    expect(formatCredentialSetup({harness: 'claude', kind: 'api_key', variables: ['A'], howTo: ''} as never)).toEqual(['credential claude api_key: A']);
  });
});

describe('skills', () => {
  async function resolve(values: Record<string, unknown>, root: string, config: Record<string, unknown> = {}) {
    const fake = fakeContext({values, projectRoot: root, pluginRoot, config: mergeConfig(config), installedSkills: () => [], collectionRoots: () => []});
    await skills.run(fake.ctx);
    return fake;
  }

  test('prints each slot as text', async () => {
    const fake = await resolve({}, project());
    expect(fake.out.join('')).toContain('review');
    expect(fake.err).toEqual([]);
  });

  test('says so when no preset matches', async () => {
    const fake = await resolve({presets: true}, project());
    expect(fake.out.join('')).toContain('no preset matches an installed skill collection');
  });

  test('a flavour and an overlay that cannot be read leave the built-in steps', async () => {
    const fake = await resolve({}, project({'.forger/pipeline.json': 'not json'}), {flavour: 'no-such-flavour'});
    expect(fake.err.join('\n')).toContain('using the built-in steps');
    expect(fake.err.join('\n')).toContain("listing forger's own slots only");
    expect(fake.out.join('')).toContain('review');
  });
});

describe('skills with an added stage slot', () => {
  test('lists the slot the overlay added', async () => {
    const overlay = {add: [{stage: 'review', slot: {slot: 'house_style', contract: 'review_findings'}}]};
    const fake = fakeContext({values: {json: true}, projectRoot: project({'.forger/pipeline.json': JSON.stringify(overlay)}), pluginRoot, config: mergeConfig({}), installedSkills: () => [], collectionRoots: () => []});
    await skills.run(fake.ctx);
    expect(fake.out.join('')).toContain('house_style');
  });
});

describe('rebase that cannot run', () => {
  test('prints the error and exits 1', async () => {
    const fake = fakeContext({values: {ticket: 'issue-7'}, projectRoot: project(), config: mergeConfig({}), deps: {run: failing}});
    await rebase.run(fake.ctx);
    expect(fake.out.join('')).toStartWith('rebase: ');
    expect(fake.codes).toEqual([1]);
  });
});

describe('split', () => {
  test('a state that cannot be read is refused', async () => {
    const fake = fakeContext({
      positionals: ['split', '7'],
      projectRoot: project(),
      config: mergeConfig({}),
      tracker: () => ({queue: 'tracker'}),
      stateStore: {
        readEvents: () => {
          throw new Error('no events');
        },
      },
    });
    await split.run(fake.ctx);
    expect(fake.err).toEqual(['split: no events']);
    expect(fake.codes).toEqual([1]);
  });
});

describe('ticket', () => {
  test('refuses a ticket that is not a number', async () => {
    const fake = fakeContext({positionals: ['ticket', 'seven']});
    await ticket.run(fake.ctx);
    expect(fake.err).toEqual(['ticket: usage: ticket <n> [--json]']);
    expect(fake.codes).toEqual([1]);
  });
});

describe('rebase', () => {
  test('a conflict names the files and exits 1', async () => {
    const run: CommandRunner = cmd => {
      if (cmd.includes('diff --name-only')) return 'src/a.ts\n';
      if (/ rebase /.test(cmd)) throw new Error('CONFLICT');
      return cmd.includes('worktree list') ? 'worktree /w\nbranch refs/heads/feat/issue-7\n' : '';
    };
    const fake = fakeContext({values: {ticket: 'issue-7'}, projectRoot: project(), config: mergeConfig({}), deps: {run}});
    await rebase.run(fake.ctx);
    expect(fake.out.join('')).toContain('conflicts with');
    expect(fake.out.join('')).toContain('src/a.ts');
    expect(fake.codes).toEqual([1]);
  });
});
