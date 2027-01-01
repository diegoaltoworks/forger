import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {PLACEHOLDER_CHECK} from '../checks';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {execCapture} from '../adapters';
import {capturing} from '../ports';
import {check} from './check';
import {githubTracker, openTicketsCommand} from '../tracker';
import type {CommandContext} from './command';

const dirs: string[] = [];
/** Prints and exits as the real context does, so a test reads the console and the process code. */
const terminal = {out: (t: string) => console.log(t), err: (t: string) => console.error(t), setExitCode: (c: number) => void (process.exitCode = c), deps: {}};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  process.exitCode = 0;
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-check-cli-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  return root;
}

/** A tracker that answers `gh issue view` with the given body, or throws when given an error. */
function ctx(root: string, positionals: string[], body: string | Error, json = false, commands: string[] = [], others: Array<{number: number; body: string}> = []): CommandContext {
  const run = (cmd: string): string => {
    commands.push(cmd);
    if (body instanceof Error) throw body;
    if (cmd.startsWith('gh api graphql')) {
      return JSON.stringify({data: {repository: {issues: {nodes: others.map(o => ({...o, blockedBy: {nodes: []}}))}}}});
    }
    return body;
  };
  return {...terminal, values: {json}, positionals: ['check', ...positionals], projectRoot: root, pluginRoot: root, run: () => run, capture: () => capturing(run), tracker: () => githubTracker(run, capturing(run)), commandHelp: () => ({})} as unknown as CommandContext;
}

async function capture(c: CommandContext): Promise<{out: string; err: string; code: number}> {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  const error = spyOn(console, 'error').mockImplementation(() => {});
  try {
    await check.run(c);
    return {out: log.mock.calls.map(a => String(a[0])).join('\n'), err: error.mock.calls.map(a => String(a[0])).join('\n'), code: Number(process.exitCode ?? 0)};
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

describe('check ticket', () => {
  const guarded = (reach: string, rest = ''): string => `## What to build\n\nChange \`src/a.ts\`.\n${rest}\n## Acceptance\n- [ ] \`bun run check\` exits 0\n\n## Guards\n\nReach: ${reach}\n\n## Placement\n\nnone\n`;

  /** A real checkout: both files hold the pattern the reach searches for. */
  function searched(body: string, commands: string[] = []): CommandContext {
    const root = project();
    mkdirSync(join(root, 'src'));
    for (const file of ['a.ts', 'b.ts']) writeFileSync(join(root, 'src', file), 'fetch()\n');
    const real = execCapture(root);
    return {...ctx(root, ['ticket', '5'], body), capture: () => (cmd: string) => (commands.push(cmd), real(cmd))};
  }

  test('check ticket refuses a guard whose reach prints a file the ticket does not name', async () => {
    const r = await capture(searched(guarded('`grep -rl fetch src`')));
    expect(r.code).toBe(1);
    expect(r.out).toContain('prints files the ticket does not name: `src/b.ts`;');
  });

  test('check ticket accepts a guard whose reach prints only files the ticket names', async () => {
    const r = await capture(searched(guarded('`grep -rl fetch src`', '\n## What exists\n\n`src/b.ts`\n')));
    expect(r.code).toBe(0);
  });

  test('check ticket warns for a scanning test with no declared reach', async () => {
    const r = await capture(ctx(project(), ['ticket', '5'], '## Acceptance\n- [ ] Test `every call to fetch has a timeout` passes\n\n## Guards\n\nnone\n\n## Placement\n\nnone\n'));
    expect(r.code).toBe(0);
    expect(r.out).toContain('Guards declares no reach');
  });

  test('a reach command that is not read-only is refused and not run', async () => {
    const commands: string[] = [];
    const r = await capture(searched(guarded('`grep -rl fetch src; rm -r src`'), commands));
    expect(r.code).toBe(1);
    expect(r.out).toContain('was not run');
    expect(commands.filter(c => c.includes('fetch'))).toEqual([]);
  });

  test('check ticket warns and passes when the Guards section is missing', async () => {
    const r = await capture(ctx(project(), ['ticket', '5'], '## Acceptance\n- [ ] `bun run check` exits 0\n'));
    expect(r.code).toBe(0);
    expect(r.out).toContain('warning: has no Guards section');
    const json = JSON.parse((await capture(ctx(project(), ['ticket', '5'], '## Acceptance\n- [ ] `bun run check` exits 0\n', true))).out) as {warnings: string[]};
    expect(json.warnings.filter(w => w.includes('Guards'))).toHaveLength(1);
  });

  test('check ticket refuses an empty Guards section', async () => {
    const r = await capture(ctx(project(), ['ticket', '5'], '## Acceptance\n- [ ] `bun run check` exits 0\n\n## Guards\n\n<!-- fill in -->\n\n## Knock-on\n'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('Guards section is empty');
  });

  test('a filled Guards section passes without a warning', async () => {
    const r = await capture(ctx(project(), ['ticket', '5'], 'The gates must pass.\n\n## Acceptance\n- [ ] `bun run check` exits 0\n\n## Guards\n\nnone\n\n## Placement\n\nnone\n'));
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('warning');
  });

  test('passes an issue whose every criterion can be checked, reading it from the tracker', async () => {
    const commands: string[] = [];
    const r = await capture(ctx(project(), ['ticket', '42'], '## Acceptance\n- [ ] `bun run check` exits 0\n', false, commands));
    expect(r.code).toBe(0);
    expect(r.out).toStartWith('#42: every acceptance criterion can be checked');
    expect(commands[0]).toBe('gh issue view 42 --json body --jq .body');
  });

  test('fails a ticket that shares a Knock-on path with another open ticket and names both', async () => {
    const body = '## Acceptance\n- [ ] `bun run check` exits 0\n\n## Guards\n\nnone\n\n## Knock-on\n\n`src/a.ts`\n';
    const r = await capture(ctx(project(), ['ticket', '5'], body, false, [], [{number: 9, body}]));
    expect(r.code).toBe(1);
    expect(r.out).toContain('#5 and #9 share `src/a.ts`');
  });

  test('fails an issue with an uncheckable criterion and names it', async () => {
    const r = await capture(ctx(project(), ['ticket', '7'], '## Acceptance\n- [ ] The screen feels nice\n'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('#7: 1 problem(s)');
    expect(r.out).toContain('"The screen feels nice"');
  });

  test('fails an issue with no acceptance criteria, and --json carries the verdict', async () => {
    const r = await capture(ctx(project(), ['ticket', '9'], 'Just a description.', true));
    expect(r.code).toBe(1);
    const out = JSON.parse(r.out) as {issue: number; ok: boolean; problems: string[]; criteria: unknown[]};
    expect(out.issue).toBe(9);
    expect(out.ok).toBe(false);
    expect(out.criteria).toEqual([]);
    expect(out.problems[0]).toContain('no acceptance criteria');
  });

  test('a named UI state from ui.json counts as checkable', async () => {
    const root = project();
    writeFileSync(join(root, '.forger/ui.json'), JSON.stringify({states: [{name: 'empty-cart'}]}));
    const r = await capture(ctx(root, ['ticket', '3'], '## Acceptance\n- [ ] The empty-cart page shows the hint\n'));
    expect(r.code).toBe(0);
  });

  test('a missing or malformed issue number reads nothing and fails', async () => {
    const commands: string[] = [];
    const r = await capture(ctx(project(), ['ticket', 'abc'], '', false, commands));
    expect(r.code).toBe(1);
    expect(r.err).toContain('give the issue number');
    expect(commands).toEqual([]);
  });

  test('readOpenTickets passes owner and repo as gh fields, not inside the query text', () => {
    const commands: string[] = [];
    githubTracker(
      () => '',
      cmd => {
        commands.push(cmd);
        return {stdout: JSON.stringify({data: {repository: {issues: {nodes: []}}}}), stderr: '', exitCode: 0};
      }
    ).openTickets('ready-for-agent');
    expect(commands).toEqual([openTicketsCommand('ready-for-agent')]);
    expect(commands[0]).toContain("-F owner='{owner}'");
    expect(commands[0]).toContain("-F repo='{repo}'");
    const query = commands[0]?.slice(commands[0]?.indexOf('-f query='));
    expect(query).not.toContain('{owner}');
    expect(query).not.toContain('{repo}');
    expect(query).toContain('repository(owner:$owner,name:$repo)');
  });

  test('a failed comparison prints the gh error once, on its warning line', async () => {
    const run = (cmd: string): string => {
      if (cmd.startsWith('gh api graphql')) throw new Error('gh: Could not resolve to a Repository');
      return '## Acceptance\n- [ ] `bun run check` exits 0\n\n## Guards\n\nnone\n';
    };
    const c = {...terminal, values: {json: false}, positionals: ['check', 'ticket', '5'], projectRoot: project(), run: () => run, capture: () => capturing(run), tracker: () => githubTracker(run, capturing(run))} as unknown as CommandContext;
    c.pluginRoot = c.projectRoot;
    const r = await capture(c);
    expect(r.code).toBe(0);
    expect(r.out).toContain('warning: could not compare with the other open tickets: gh: Could not resolve to a Repository');
    expect(r.out.split('Could not resolve').length).toBe(2);
    expect(r.err).not.toContain('Could not resolve');
  });

  test('an unreadable issue fails with the tracker error', async () => {
    const r = await capture(ctx(project(), ['ticket', '5'], new Error('gh down')));
    expect(r.code).toBe(1);
    expect(r.err).toContain('could not read issue #5: gh down');
  });
});

describe('check subcommands', () => {
  test('an unknown check prints the usage and fails', async () => {
    const r = await capture(ctx(project(), ['nope'], ''));
    expect(r.code).toBe(1);
    expect(r.err).toContain('Usage: check');
  });

  test('coverage --update without a coverage report fails and keeps the baseline', async () => {
    const root = project();
    writeFileSync(join(root, '.forger/coverage-baseline.json'), JSON.stringify({line_coverage: 90}));
    const c = ctx(root, ['coverage'], '');
    (c.values as Record<string, unknown>).update = true;
    const r = await capture(c);
    expect(r.code).toBe(1);
    expect(r.err).not.toBe('');
    expect(JSON.parse(readFileSync(join(root, '.forger/coverage-baseline.json'), 'utf-8'))).toEqual({line_coverage: 90});
  });
});

describe('a single check', () => {
  test('applies .forger/waivers.json as the full check does', async () => {
    const root = project();
    writeFileSync(join(root, 'notes.md'), `A dash ${String.fromCharCode(0x2014)} here.\n`);
    const before = await capture(ctx(root, ['docs'], 'notes.md', true));
    expect(before.code).toBe(1);
    const found = JSON.parse(before.out) as Array<{opinion: string; file: string}>;
    expect(found.length).toBeGreaterThan(0);
    process.exitCode = 0;
    const waivers = [...new Set(found.map(f => f.opinion))].map(opinion => ({opinion, path: 'notes.md', reason: 'test', approved_by: 'the owner'}));
    writeFileSync(join(root, '.forger/waivers.json'), JSON.stringify({waivers}));
    const after = await capture(ctx(root, ['docs'], 'notes.md', true));
    expect(after.code).toBe(0);
    expect(JSON.parse(after.out)).toEqual([]);
  });
});

describe('check ticket placement', () => {
  const head = '## Acceptance\n- [ ] `bun run check` exits 0\n\n## Guards\n\nnone\n\n';

  function structured(frozen: string[] = [], baseline: Array<{rule: string; path: string; count: number}> = []): string {
    const root = project();
    writeFileSync(join(root, '.forger', 'structure.json'), JSON.stringify({frozen}));
    if (baseline.length) writeFileSync(join(root, '.forger', 'structure-baseline.json'), JSON.stringify({entries: baseline}));
    return root;
  }

  /** The tracker answers the issue body, an open `structure` ticket list, and the other open tickets. */
  function placed(root: string, body: string, native: number[] = []): CommandContext {
    const run = (cmd: string): string => {
      if (cmd.startsWith('gh issue list')) return '[{"number":77,"title":"t"}]';
      if (cmd.startsWith('gh api graphql')) {
        return JSON.stringify({data: {repository: {issues: {nodes: [{number: 5, body, blockedBy: {nodes: native.map(number => ({number}))}}]}}}});
      }
      return body;
    };
    return {...terminal, values: {}, positionals: ['check', 'ticket', '5'], projectRoot: root, pluginRoot: root, run: () => run, capture: () => capturing(run), tracker: () => githubTracker(run, capturing(run))} as unknown as CommandContext;
  }

  const over = [{rule: 'structure.folder-size', path: 'src/big', count: 30}];

  test('check ticket warns and passes when Placement is missing', async () => {
    const r = await capture(placed(structured(), `${head}## Knock-on\n\n`));
    expect(r.code).toBe(0);
    expect(r.out).toContain('warning: has no Placement section');
  });

  test('check ticket refuses a Placement folder recorded over its limit', async () => {
    const r = await capture(placed(structured([], over), `${head}## Placement\n\n\`src/big/new-thing.ts\`\n`));
    expect(r.code).toBe(1);
    expect(r.out).toContain('src/big');
    expect(r.out).toContain('structure.folder-size');
    expect(r.out).toContain('labelled structure');
  });

  test('check ticket refuses a frozen Placement folder', async () => {
    const r = await capture(placed(structured(['src/old']), `${head}## Placement\n\n\`src/old/\`\n`));
    expect(r.code).toBe(1);
    expect(r.out).toContain('structure.frozen-folder');
  });

  test('check ticket accepts a flagged Placement folder when the ticket is blocked by a structure ticket', async () => {
    const body = `${head}## Placement\n\n\`src/big/new-thing.ts\`\n\n## Blocked by\n\n#77\n`;
    expect((await capture(placed(structured([], over), body))).code).toBe(0);
    expect((await capture(placed(structured([], over), `${head}## Placement\n\n\`src/big/x.ts\`\n`, [77]))).code).toBe(0);
  });

  test('check ticket accepts a flagged Placement folder when the ticket moves files out of it', async () => {
    const body = `${head}## What to build\n\nMove the parser files out of src/big into src/parse.\n\n## Placement\n\n\`src/big/\`\n`;
    const r = await capture(placed(structured([], over), body));
    expect(r.code).toBe(0);
  });
});

describe('check ticket and the open tickets the tracker gives', () => {
  test('check ticket compares with the open tickets the tracker gives', async () => {
    const asked: string[] = [];
    const body = '## Acceptance\n- [ ] `bun run check` exits 0\n\n## Guards\n\nnone\n';
    const run = (): string => body;
    const tracker = {
      text: () => body,
      openTickets: (label: string) => {
        asked.push(label);
        return [{number: 5, body, native: []}];
      },
    };
    const c = {...terminal, values: {json: false}, positionals: ['check', 'ticket', '5'], projectRoot: project(), run: () => run, capture: () => capturing(run), tracker: () => tracker} as unknown as CommandContext;
    c.pluginRoot = c.projectRoot;
    const r = await capture(c);
    expect(r.code).toBe(0);
    expect(asked).toHaveLength(1);
    expect(r.out).not.toContain('could not compare');
  });
});

describe('check delivery', () => {
  const projectWith = (checkCommand: string): string => {
    const root = project();
    mkdirSync(join(root, '.forger'), {recursive: true});
    writeFileSync(join(root, '.forger', 'deliver.json'), JSON.stringify({check: checkCommand}));
    return root;
  };

  test('check delivery prints the placeholder as not configured and exits 0', async () => {
    const r = await capture(ctx(projectWith(PLACEHOLDER_CHECK), ['delivery'], ''));
    expect(r.code).toBe(0);
    expect(r.out).toContain('.forger/deliver.json');
    expect(r.out).toContain('not configured');
  });

  test('check delivery --json keeps the findings array and says not configured beside it', async () => {
    const r = await capture(ctx(projectWith(PLACEHOLDER_CHECK), ['delivery'], '', true));
    expect(JSON.parse(r.out)).toEqual([]);
    expect(r.err).toContain('not configured');
  });

  test("check delivery says nothing of configuration for a project's own check", async () => {
    const r = await capture(ctx(projectWith('smoke'), ['delivery'], ''));
    expect(r.code).toBe(0);
    expect(r.out + r.err).not.toContain('not configured');
  });
});

describe('check ticket size', () => {
  const GREEN = '- [ ] `bun run check` exits 0\n';

  /** A checkout holding one tracked test file; the tracker answers the body and the labels. */
  function sized(body: string, labels: string[] = []): CommandContext {
    const root = project();
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/cart.test.ts'), '');
    const run = (cmd: string): string => {
      if (cmd.startsWith('git ls-files')) return 'src/cart.test.ts\n';
      if (cmd.startsWith('git check-ignore')) throw new Error('not ignored');
      if (cmd.startsWith('gh api graphql')) return JSON.stringify({data: {repository: {issues: {nodes: []}}}});
      if (cmd.includes('--json labels')) return labels.join('\n');
      return body;
    };
    return {...terminal, values: {}, positionals: ['check', 'ticket', '5'], projectRoot: root, pluginRoot: root, run: () => run, capture: () => capturing(run), tracker: () => githubTracker(run, capturing(run))} as unknown as CommandContext;
  }

  test('check ticket refuses a criterion that names a path that does not exist and that the ticket does not create', async () => {
    const r = await capture(sized('## Acceptance\n- [ ] Tests in `src/basket.test.ts` pass\n- [ ] Tests in `src/cart.test.ts` pass\n'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('#5: 1 problem(s)');
    expect(r.out).toContain('`src/basket.test.ts`');
  });

  test('check ticket accepts a missing path that What to build or Placement names', async () => {
    const built = '## What to build\n\n### Tests\n\nAdd `src/basket.test.ts`.\n\n## Placement\n\n`src/basket`\n\n## Acceptance\n- [ ] Tests in `src/basket.test.ts` pass\n- [ ] `src/basket` holds a test that passes\n';
    expect((await capture(sized(built))).code).toBe(0);
  });

  test('check ticket refuses a criterion that only holds after the merge', async () => {
    const r = await capture(sized('## Acceptance\n- [ ] After merge, `gh run list` on the base branch reports success\n'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('before the merge');
    expect(r.out).toContain('follow-up ticket');
  });

  test('check ticket refuses effort:large with no Not split entry under Decisions', async () => {
    const r = await capture(sized(`## Acceptance\n${GREEN}\n## Decisions\n\nnone\n`, ['effort:large']));
    expect(r.code).toBe(1);
    expect(r.out).toContain('effort:large');
    expect(r.out).toContain('Not split:');
  });

  test('check ticket accepts effort:large with a Not split entry', async () => {
    for (const entry of ['- Not split: one migration', '- 2000-01-01, someone: Not split: one migration']) {
      expect((await capture(sized(`## Acceptance\n${GREEN}\n## Decisions\n\n${entry}\n`, ['effort:large']))).code).toBe(0);
    }
  });
});
