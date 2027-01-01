import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

import {splitFences} from '../checks';
import {DEFAULT_CONFIG} from '../config';
import {MIDRUN_EVENTS, RECORDED_EVENTS, TERMINAL_EVENTS} from '../loop';
import {HARNESSES} from '../adapters';
import {COMMANDS} from './registry';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(REPO, path), 'utf8');

/** The tools a reader installs before forger; the install path cannot avoid them. */
const PREREQUISITES = ['bun', 'npx', 'gh', 'git', ...HARNESSES.map(h => h.id)];

const SLASH_COMMANDS = readdirSync(join(REPO, 'plugins/forger/commands'))
  .filter(f => f.endsWith('.md'))
  .map(f => `/forger:${f.replace(/\.md$/, '')}`);
const CLI = COMMANDS.map(c => c.name);
const STEPS = SLASH_COMMANDS.map(c => c.replace('/forger:', ''));
/** The skills `npx skills add` leaves in a harness, typed as `/forger-x` or `$forger-x`. */
const SKILLS = readdirSync(join(REPO, 'skills')).filter(d => d.startsWith('forger-')).map(d => d.replace('forger-', ''));

/** How a reader starts a packaged command in each harness: `/forger:x` under Claude Code, `forger-x` as a command or skill elsewhere. */
const START_PREFIX: Record<string, string> = {claude: '/forger:', opencode: '/forger-', codex: '$forger-', copilot: '/forger-'};
const HARNESS_NAMES: Record<string, string> = {claude: 'Claude Code', opencode: 'OpenCode', codex: 'Codex', copilot: 'Copilot'};
/** The harnesses whose install is folded away; the default one stands in the open. */
const FOLDED = HARNESSES.filter(h => h.id !== 'claude').sort((a, b) => a.id.localeCompare(b.id));
const STEPS_SHOWN = ['setup', 'plan', 'work'];
const startCommand = (harness: string, step: string): string => (harness === 'claude' && step === 'setup' ? '/forger-setup' : `${START_PREFIX[harness]}${step}`);

const section = (text: string, heading: string) => text.split(/^## /m).find(s => s.replace(EMOJI, '').startsWith(`${heading}\n`)) ?? '';
const detailsBlocks = (text: string) => [...text.matchAll(/<details>\n<summary><b>(.+?)<\/b><\/summary>\n([\s\S]*?)<\/details>/g)].map(m => ({name: m[1], body: m[2]}));
const inlineCode = (line: string) => [...line.matchAll(/`([^`]+)`/g)].map(m => m[1]);

const EMOJI = /^\p{Extended_Pictographic}\uFE0F?\s+/u;

/** The command each harness types in each column of the harness tables in a text, keyed by column header; a row may name several harnesses. */
function harnessCommands(text: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  const lines = text.split('\n').map(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (!/^\|\s*Harness\s*\|/.test(lines[i] ?? '')) continue;
    const headers = (lines[i] ?? '').split('|').slice(2, -1).map(c => c.trim());
    for (let j = i + 2; j < lines.length && lines[j]?.startsWith('|'); j++) {
      const [names = '', ...cells] = (lines[j] ?? '').split('|').slice(1, -1).map(c => c.trim());
      for (const name of names.split(',').map(n => n.trim())) {
        out[name] ??= {};
        for (const [k, h] of headers.entries()) out[name][h] = cells[k]?.replace(/`/g, '') ?? '';
      }
    }
  }
  return out;
}

/** Heading texts with the leading section emoji removed. */
function headings(text: string): string[] {
  return splitFences(text)
    .prose.map(l => /^#{1,6}\s+(.+?)\s*$/.exec(l)?.[1])
    .filter((h): h is string => h !== undefined)
    .map(h => h.replace(EMOJI, ''));
}

/** Section headings (below the title) that start with an emoji, outside code blocks. */
function sectionHeadings(text: string): string[] {
  return splitFences(text)
    .prose.map(l => /^#{2,6}\s+(.+?)\s*$/.exec(l)?.[1])
    .filter((h): h is string => h !== undefined);
}

/** Link texts of every markdown link, outside code blocks. */
function linkTexts(text: string): string[] {
  return splitFences(text).prose.flatMap(l => [...l.matchAll(/(?<!!)\[([^\]]+)\]\([^)]+\)/g)].flatMap(m => m[1] ?? []));
}

function fencedCommands(text: string): string[] {
  const out: string[] = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    else if (inFence && line.trim() !== '' && !line.trim().startsWith('#')) out.push(line.trim());
  }
  return out;
}

/** Why a command line is not one a reader can run, or null when it is. */
function unknownCommand(line: string): string | null {
  const engine = /(?:work\.ts|^forger)\s+([a-z-]+)/.exec(line);
  if (engine) return CLI.includes(engine[1] ?? '') ? null : `engine command "${engine[1]}" is not in the usage`;
  const slash = /^\/forger:[a-z-]+/.exec(line);
  if (slash) return SLASH_COMMANDS.includes(slash[0]) ? null : `slash command "${slash[0]}" is not a plugin command`;
  const packaged = /^[/$]forger-([a-z-]+)$/.exec(line);
  if (packaged) return STEPS.includes(packaged[1] ?? '') || SKILLS.includes(packaged[1] ?? '') ? null : `packaged command "${line}" is not a plugin command or skill`;
  const tool = line.split(/\s+/)[0] ?? '';
  return PREREQUISITES.includes(tool) ? null : `"${tool}" is neither a forger command nor a prerequisite`;
}

describe('docs/reference/commands.md', () => {
  test('every command in the engine\'s usage has one row in docs/reference/commands.md, and every row is a command', () => {
    const text = read('docs/reference/commands.md');
    const section = text.slice(text.indexOf('## The engine CLI'));
    const rows = section
      .split('\n')
      .filter(l => /^\| `/.test(l))
      .map(l => /^\| `([a-z-]+)/.exec(l)?.[1] ?? '');
    expect([...rows].sort()).toEqual([...CLI].sort());
  });
});

describe('the commands page slash commands', () => {
  test('the commands page lists a command file that disables model invocation as a human entry point', () => {
    const text = read('docs/reference/commands.md');
    const human = text.slice(text.indexOf('### Human entry points'), text.indexOf('### Machine-internal'));
    const machine = text.slice(text.indexOf('### Machine-internal'), text.indexOf('## The engine CLI'));
    const dir = join(REPO, 'plugins/forger/commands');
    for (const file of readdirSync(dir).filter(f => f.endsWith('.md'))) {
      const name = file.replace(/\.md$/, '');
      const disabled = /^disable-model-invocation: true$/m.test(readFileSync(join(dir, file), 'utf8'));
      const row = `| \`/forger:${name}\` |`;
      expect({name, human: human.includes(row), machine: machine.includes(row)}).toEqual({name, human: disabled, machine: !disabled});
    }
  });
});

describe('the commands page picture', () => {
  test('is a light and dark picture directly under the opening sentence, before the command surface', () => {
    const text = read('docs/reference/commands.md');
    const head = text.slice(0, text.indexOf('## Command surface'));
    expect(head).toContain('../../assets/diagrams/forger-commands-light.svg');
    expect(head).toContain('../../assets/diagrams/forger-commands-dark.svg');
    expect(head).toContain('prefers-color-scheme: dark');
  });
});

describe('the root README', () => {
  test('root README heading order', () => {
    const text = read('README.md');
    const prose = splitFences(text).prose;
    const h1 = prose.findIndex(l => /^#\s+\S/.test(l));
    const purpose = prose.slice(h1 + 1).find(l => l.trim() !== '');
    expect(purpose).toBeDefined();
    expect(purpose).not.toMatch(/^\s*(#|\[!|!\[|<|```)/);
    expect(headings(text).filter(h => prose.some(l => l.replace(/^(## )\p{Extended_Pictographic}\uFE0F?\s+/u, '$1') === `## ${h}`))).toEqual(['Install', 'Getting started', 'Forger Commands', 'Forger Events', 'Why', 'When not to use forger', 'Learn more', 'Licence']);
  });

  test("the README's getting started section sits directly below install", () => {
    const text = read('README.md');
    const order = headings(text);
    expect(order.indexOf('Getting started')).toBe(order.indexOf('Install') + 1);
  });

  test('the two diagrams are light and dark pictures, the commands one names the verifier and links the loop doc', () => {
    const text = read('README.md');
    const commands = section(text, 'Forger Commands');
    expect(commands).toContain('assets/diagrams/forger-commands-light.svg');
    expect(commands).toContain('assets/diagrams/forger-commands-dark.svg');
    expect(commands).toContain('prefers-color-scheme: dark');
    expect(commands).not.toContain('```mermaid');
    expect(commands).toMatch(/verifier/i);
    expect(commands).toContain('docs/02-the-loop.md');
    expect(commands).toContain('docs/reference/commands.md');
    const events = section(text, 'Forger Events');
    expect(events).toContain('assets/diagrams/forger-events-light.svg');
    expect(events).toContain('assets/diagrams/forger-events-dark.svg');
    expect(events).toContain('prefers-color-scheme: dark');
    expect(events).toContain('docs/04-managing-the-loop.md');
  });

  test('install and start commands exist', () => {
    const text = read('README.md');
    expect(fencedCommands(section(text, 'Install'))[0]).toBe('npx skills add diegoaltoworks/forger');
    const said = fencedCommands(section(text, 'Getting started')).filter(l => l.startsWith('You:')).map(l => l.replace(/^You:\s+/, ''));
    expect([...fencedCommands(section(text, 'Install')).filter(l => !l.startsWith('You:') && !l.startsWith('npx ')), ...said].map(unknownCommand).filter(Boolean)).toEqual([]);
  });

  test("the README's getting started section says to set up each project before planning", () => {
    const started = section(read('README.md'), 'Getting started');
    const said = fencedCommands(started).filter(l => l.startsWith('You:')).map(l => l.replace(/^You:\s+/, ''));
    expect(said).toEqual(['plan', 'work'].map(step => `${START_PREFIX.claude}${step}`));
    expect(started.indexOf('set each project up')).toBeGreaterThanOrEqual(0);
    expect(started.indexOf('set each project up')).toBeLessThan(started.indexOf('forger:plan'));
    expect(started).toContain('once per project');
    expect(started).not.toContain('Step three above sets the project up');
    const typed = harnessCommands(started);
    for (const h of HARNESSES) {
      const name = HARNESS_NAMES[h.id] ?? '';
      expect([name, typed[name]?.Command, typed[name]?.Plan, typed[name]?.Work]).toEqual([name, ...STEPS_SHOWN.map(step => startCommand(h.id, step))]);
    }
    expect(started).toContain('| Harness | Plan | Work |');
    expect(started).not.toMatch(/^(Plan|Work):$/m);
    expect(read('README.md')).not.toContain('These are the Claude Code names');
    expect(read('README.md')).not.toContain('types steps two and three with that character');
  });

  test("the README's link line names install and getting started and nothing else", () => {
    const line = read('README.md').split('\n').find(l => l.startsWith('[Install]'));
    expect(linkTexts(line ?? '')).toEqual(['Install', 'Getting started']);
    expect((line ?? '').split('|').length).toBe(2);
  });

  test("the README's install section is three numbered steps: the skills command, forger-install, forger-setup", () => {
    const install = section(read('README.md'), 'Install');
    const steps = [...install.matchAll(/^(\d+)\. /gm)].map(m => m[1]);
    expect(steps).toEqual(['1', '2', '3']);
    expect(fencedCommands(install)).toEqual(['npx skills add diegoaltoworks/forger', '/forger-install', '/forger-setup']);
    expect(install).toContain('forger-install-light.svg');
    expect(install).toContain('reference/install.md');
  });

  test('the README shows the common command first and each harness table in a collapsed block', () => {
    const text = read('README.md');
    const install = section(text, 'Install');
    const steps = install.split(/^(?=\d+\. )/m).slice(1);
    expect(steps.map(s => s.slice(0, 2))).toEqual(['1.', '2.', '3.']);
    const after = steps[2]?.split(/\n(?=\S)/).slice(1).join('\n');
    expect(after).not.toContain('| Harness |');
    expect(install).not.toContain('by harness:');
    expect(install).not.toContain('You:');
    const folded = (body: string) => body.replace(/^ {3}/gm, '');
    ['install', 'setup'].forEach((step, i) => {
      const own = folded(steps[i + 1]?.split(/\n(?=\S)/)[0] ?? '');
      expect(fencedCommands(own)).toEqual([`/forger-${step}`]);
      expect(own.indexOf('```')).toBeLessThan(own.indexOf('<details>'));
      expect(own).toContain(`<details>\n<summary>Command by harness</summary>\n\n| Harness | Command |\n|---|---|\n| Claude Code, Copilot, OpenCode | \`/forger-${step}\` |\n| Codex | \`$forger-${step}\` |\n\n</details>`);
      for (const h of HARNESSES) expect([h.id, harnessCommands(own)[HARNESS_NAMES[h.id] ?? '']?.Command]).toEqual([h.id, `${h.id === 'codex' ? '$' : '/'}forger-${step}`]);
    });
    const started = section(text, 'Getting started');
    expect(fencedCommands(started)[0]).toBe('/forger-setup');
    expect(started.indexOf('/forger-setup\n```\n\n<details>\n<summary>Command by harness</summary>')).toBeGreaterThan(0);
    expect(started.indexOf('<details>\n<summary>Command by harness</summary>\n\n| Harness | Plan | Work |')).toBeGreaterThan(started.indexOf('You:    /forger:work'));
    const prose = splitFences(text).prose;
    let open = 0;
    const unfolded: string[] = [];
    for (const line of prose.map(l => l.trim())) {
      if (line === '<details>') open++;
      else if (line === '</details>') open--;
      else if (/^\|\s*Harness\s*\|/.test(line) && open === 0) unfolded.push(line);
    }
    expect(unfolded).toEqual([]);
    expect(text.match(/<summary>(.+?)<\/summary>/g)?.filter(s => s !== '<summary>Command by harness</summary>') ?? []).toEqual([]);
  });

  test("the README's first install command is the skills command", () => {
    expect(fencedCommands(section(read('README.md'), 'Install'))[0]).toBe('npx skills add diegoaltoworks/forger');
    expect(read('README.md')).toContain('DISABLE_TELEMETRY=1');
  });

  test('every install command a README block held is in the install reference', () => {
    const text = read('docs/reference/install.md');
    const blocks = detailsBlocks(text);
    expect(blocks.map(b => b.name).slice(0, HARNESSES.length)).toEqual(['Claude Code', 'Codex', 'Copilot', 'OpenCode']);
    expect(fencedCommands(blocks[0]?.body ?? '')).toEqual(expect.arrayContaining(['claude plugin marketplace add diegoaltoworks/forger', 'claude plugin install forger@forger', 'claude plugin marketplace update forger', 'claude plugin update forger@forger']));
    FOLDED.forEach((h, i) => {
      const body = blocks[i + 1]?.body;
      expect(fencedCommands(body ?? '').join('\n')).toContain(`setup --harness ${h.id}`);
      expect(body).toContain('Whether a real run has used this adapter is in the [adapters reference](adapters.md#guards).');
      const rows = (body ?? '').split('\n').filter(l => /^\| (setup|plan|work) \|/.test(l));
      expect(rows.flatMap(inlineCode)).toEqual(STEPS_SHOWN.map(step => `${START_PREFIX[h.id]}${step}`));
    });
  });

  test('the README limits link the adapters reference for which harnesses are proven, and state no status', () => {
    const text = read('README.md');
    expect(section(text, 'When not to use forger')).toContain('(docs/reference/adapters.md#guards)');
    expect(text.match(/not yet proven/g)).toBeNull();
  });
});

describe('section emoji and link titles', () => {
  test('root README links have titles', () => {
    const bad = linkTexts(read('README.md')).filter(t => /\.md\b/.test(t) || /[\w.]\/[\w.]/.test(t) || /^`?[\w./-]+\/`?$/.test(t));
    expect(bad).toEqual([]);
  });

  test('root README section headings start with an emoji', () => {
    const hs = sectionHeadings(read('README.md'));
    expect(hs.length).toBeGreaterThan(0);
    expect(hs.filter(h => !EMOJI.test(h))).toEqual([]);
  });

  test('the same section kind carries the same emoji across the docs', () => {
    const emojiOf = (file: string) => new Map(sectionHeadings(read(file)).map(h => [h.replace(EMOJI, ''), EMOJI.exec(h)?.[0].trim()]));
    const root = emojiOf('README.md');
    const about = emojiOf('ABOUT.md');
    expect(about.get('Read in this order')).toBe(root.get('Learn more'));
    expect(emojiOf('docs/getting-started.md').get('Next')).toBe(root.get('Learn more'));
    for (const file of ['ABOUT.md', 'docs/getting-started.md']) {
      expect(sectionHeadings(read(file)).filter(h => !EMOJI.test(h))).toEqual([]);
    }
  });
});

describe('docs/getting-started.md', () => {
  test('getting started commands exist', () => {
    const lines = fencedCommands(read('docs/getting-started.md'));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.map(l => [l, unknownCommand(l)]).filter(([, why]) => why)).toEqual([]);
  });

  test('getting started begins after the install and does not repeat it', () => {
    const text = read('docs/getting-started.md');
    expect(text).toContain('reference/install.md');
    expect(text).not.toMatch(/claude plugin install|setup --harness|npx skills add|bin\/work\.ts/);
    expect(text.match(/Command by harness/g)?.length).toBe(2);
  });

  test('an unknown command is caught', () => {
    expect(unknownCommand('/forger-nope')).toContain('/forger-nope');
    expect(unknownCommand('$forger-work')).toBeNull();
    expect(unknownCommand('bun <forger>/bin/work.ts nope')).toContain('nope');
    expect(unknownCommand('/forger:nope')).toContain('/forger:nope');
    expect(unknownCommand('make start')).toContain('make');
    expect(unknownCommand('bun <forger>/bin/work.ts status')).toBeNull();
  });
});

/** Every section heading (below the title) the two READMEs carried before they became launch pads. */
const FORMER_HEADINGS = {
  'README.md': ['Skills from the community', 'Quality is asserted by commands', 'Bring your own skills', 'Read in this order', 'Licence'],
  'plugins/forger/README.md': [
    'Command surface',
    'Human entry points',
    'Machine-internal',
    'The pipeline',
    'Tracker: GitHub Issues',
    'Bring your own skills',
    'The pipeline as data',
    'Output contracts',
    'Comparing skills',
    'Adapters',
    'Install and update',
    'Prerequisites',
    'Onboard a repo',
    'Configuration',
    'How the engine runs',
    'Engine development',
    'Safety',
  ],
};

describe('the moved README sections', () => {
  test('no README section is dropped', () => {
    const reference = readdirSync(join(REPO, 'docs/reference')).filter(f => f.endsWith('.md'));
    const kept = new Set([...headings(read('ABOUT.md')), ...headings(read('plugins/forger/engine/src/README.md')), ...reference.flatMap(f => headings(read(`docs/reference/${f}`)))]);
    const dropped = Object.entries(FORMER_HEADINGS).flatMap(([file, list]) => {
      const now = new Set(headings(read(file)));
      return list.filter(h => !now.has(h) && !kept.has(h)).map(h => `${file}: ${h}`);
    });
    expect(dropped).toEqual([]);
  });
});

test('the release and tracker pages state their limits', () => {
  expect(read('docs/reference/release.md').replace(/\s+/g, ' ')).toContain('only at the first install');
  expect(read('docs/reference/tracker.md').replace(/\s+/g, ' ')).toContain('Jira does not prove an approval');
});

/** The cells of each table row of a text, code ticks removed; the header and rule rows are left out. */
const tableRows = (text: string): string[][] =>
  text
    .split('\n')
    .filter(l => l.startsWith('| `'))
    .map(l => l.split('|').slice(1, -1).map(c => c.trim().replace(/^`|`$/g, '')));

test('the events table lists every event the engine writes', () => {
  const written = [
    ...TERMINAL_EVENTS.map(e => [e, 'terminal']),
    ...MIDRUN_EVENTS.map(e => [e, 'mid-run']),
    ...RECORDED_EVENTS.map(e => [e, 'recorded']),
  ];
  const listed = tableRows(section(read('docs/reference/engine.md'), 'Events')).map(([name, kind]) => [name, kind]);
  expect(listed.sort()).toEqual(written.sort());
  for (const page of ['docs/reference/commands.md', 'docs/04-managing-the-loop.md', 'plugins/forger/commands/work.md']) {
    expect([page, /engine\.md#events\)/.test(read(page))]).toEqual([page, true]);
  }
  expect(COMMANDS.find(c => c.name === 'events')?.help).toContain('docs/reference/engine.md#events');
});

test('the configuration page gives each limit its default', () => {
  const rows = tableRows(section(read('docs/reference/configuration.md'), 'Limits'));
  expect(Object.fromEntries(rows.map(([key, , value]) => [key, Number(value)]))).toEqual({...DEFAULT_CONFIG.limits});
  const units: Record<string, RegExp> = {Minutes: /^minutes$/, Seconds: /^seconds$/, Other: /^(milliseconds|runs|refusals|picks|tickets)$/};
  for (const [key = '', unit = ''] of rows) {
    const kind = key.endsWith('Minutes') ? 'Minutes' : key.endsWith('Seconds') ? 'Seconds' : 'Other';
    expect([key, units[kind]?.test(unit)]).toEqual([key, true]);
  }
});

test('the glossary defines the words of the first run', () => {
  const terms = [...read('GLOSSARY.md').matchAll(/^\*\*(.+?)\*\*:$/gm)].map(m => m[1]);
  expect(terms).toEqual(expect.arrayContaining(['Gate', 'Halt', 'Verdict', 'Waiver', 'Baseline', 'Set-aside', 'Harness']));
});

test('the decision index lists every record', () => {
  const records = readdirSync(join(REPO, 'docs/adr')).filter(f => /^\d.*\.md$/.test(f));
  const linked = [...read('docs/adr/README.md').matchAll(/\]\((\d[^)]*\.md)\) \| /g)].map(m => m[1]);
  expect(linked.sort()).toEqual(records.sort());
});
