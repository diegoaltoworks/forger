import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {checkDirection, contrast, parseColour, parseDirection} from './direction';
import {designDirection, runUiCheckOutput} from './ui-check';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const doc = (yaml: string, body = '## Overview\n\nCalm.\n') => ({path: 'DESIGN.md', content: `---\n${yaml}\n---\n${body}`});
const css = (content: string) => [{path: 'src/tokens.css', content}];
const rules = (r: {findings: Array<{rule: string}>}) => r.findings.map(f => f.rule);

const git: CommandRunner = cmd => (cmd.startsWith('git merge-base') ? 'abc' : cmd === 'git ls-files' ? 'src/tokens.css' : '');

function repo(extra: object, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-direction-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, '.forger', 'ui.json'), JSON.stringify({paths: ['src/**/*.css'], tokens: ['src/tokens.css'], start: 's', ...extra}));
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, path), content);
  return root;
}

describe('check ui with a direction file', () => {
  const files = {'DESIGN.md': doc('colors:\n  primary: "#112233"').content, 'src/tokens.css': ':root { --primary: #445566; }'};

  test('a colour that differs from the token file is a finding', () => {
    const {findings} = runUiCheckOutput(repo({direction: 'DESIGN.md'}, files), git);
    expect(findings.map(f => [f.opinion, f.rule, f.file, f.line])).toEqual([['ui.direction', 'direction-colour-differs', 'DESIGN.md', 3]]);
    expect(findings[0]?.detail).toContain('#445566 in src/tokens.css:1');
  });

  test('a declared text pair below AA contrast is a finding', () => {
    const pair = doc('colors:\n  ink: "#999999"\n  paper: "#ffffff"\ncomponents:\n  card:\n    textColor: "{colors.ink}"\n    backgroundColor: "{colors.paper}"');
    const {findings} = runUiCheckOutput(repo({direction: 'DESIGN.md'}, {'DESIGN.md': pair.content, 'src/tokens.css': ''}), git);
    expect(findings.map(f => f.rule)).toEqual(['direction-low-contrast']);
    expect(findings[0]?.detail).toContain('2.84:1, below the WCAG AA 4.5:1');
  });

  test('a project with no direction file has no finding', () => {
    const output = runUiCheckOutput(repo({}, files), git);
    expect(output.findings).toEqual([]);
    expect(output.gaps.filter(g => g.opinion === 'ui.direction')).toEqual([]);
  });

  test('a named file that does not exist is a gap, not a finding', () => {
    const output = runUiCheckOutput(repo({direction: 'DESIGN.md'}, {}), git);
    expect(output.findings).toEqual([]);
    expect(output.gaps.map(g => g.opinion)).toContain('ui.direction');
  });

  test('designDirection names the file and its sections, and is null without one', () => {
    expect(designDirection(repo({direction: 'DESIGN.md'}, files))).toEqual({path: 'DESIGN.md', headings: ['Overview']});
    expect(designDirection(repo({}, files))).toBeNull();
    expect(designDirection(repo({direction: 'DESIGN.md'}, {}))).toBeNull();
    expect(designDirection(repo({direction: 'DESIGN.md'}, {'DESIGN.md': '---\n- a\n---\n'}))).toEqual({path: 'DESIGN.md', headings: []});
  });
});

describe('checkDirection', () => {
  test('one value in two forms agrees, through aliases, themes and prefixes', () => {
    const file = doc('colors:\n  onSurface: "#ffffff"\n  dark:\n    surface: "#000000"\n  light:\n    surface: "hsl(0, 0%, 100%)"\n  accent: "{colors.onSurface}"');
    const tokens = css(':root { --white: rgb(255 255 255); --color-on-surface: var(--white); --surface: #fff; --accent: #ffffff; }\n.dark { --surface: black; }');
    expect(checkDirection(file, tokens)).toEqual({findings: [], gaps: []});
  });

  test('a colour no token defines, or that cannot be compared, is a gap', () => {
    const report = checkDirection(doc('colors:\n  primary: "#112233"\n  extra: "#000000"'), css('$primary: 210 50% 13% !default;'));
    expect(report.findings).toEqual([]);
    expect(report.gaps.map(g => g.detail)).toEqual([expect.stringContaining('cannot be compared'), expect.stringContaining('extra')]);
  });

  test('an unquoted hex colour is a gap, not a silent pass', () => {
    const report = checkDirection(doc('colors:\n  primary: #112233'), css('--primary: #445566;'));
    expect(report.findings).toEqual([]);
    expect(report.gaps.map(g => g.detail)).toEqual([expect.stringContaining('quote a hex colour')]);
  });

  test('two unlike values of one computed form differ', () => {
    expect(rules(checkDirection(doc('colors:\n  a: "oklch(0.5 0.1 20)"'), css('--a: oklch(0.6 0.1 20);')))).toEqual(['direction-colour-differs']);
  });

  test('large text needs only 3:1', () => {
    const yaml = (size: string, weight: number) =>
      `typography:\n  title:\n    fontSize: ${size}\n    fontWeight: ${weight}\ncomponents:\n  head:\n    textColor: "#888888"\n    backgroundColor: white\n    typography: "{typography.title}"`;
    expect(rules(checkDirection(doc(yaml('1.5rem', 400)), []))).toEqual([]);
    expect(rules(checkDirection(doc(yaml('14pt', 700)), []))).toEqual([]);
    expect(rules(checkDirection(doc(yaml('20px', 400)), []))).toEqual(['direction-low-contrast']);
  });

  test('a pair that cannot be computed is a gap', () => {
    const report = checkDirection(doc('components:\n  ghost:\n    textColor: black\n    backgroundColor: transparent'), []);
    expect(report.findings).toEqual([]);
    expect(report.gaps).toHaveLength(1);
  });

  test('front matter that cannot be read is a finding; prose alone declares nothing', () => {
    expect(rules(checkDirection(doc('colors: ['), []))).toEqual(['direction-unreadable']);
    expect(checkDirection({path: 'DESIGN.md', content: '## Overview\n'}, [])).toEqual({findings: [], gaps: []});
  });

  test('headings inside a code block are not sections', () => {
    expect(parseDirection('## Colors\n\n```md\n## Not this\n```\n').headings).toEqual(['Colors']);
  });

  test('contrast runs from 1 to 21 and lays translucent text over the background', () => {
    const black = parseColour('#000') as [number, number, number, number];
    const white = parseColour('#fff') as [number, number, number, number];
    expect(contrast(black, white)).toBeCloseTo(21);
    expect(contrast([0, 0, 0, 0], white)).toBeCloseTo(1);
    expect(parseColour('oklch(0.5 0.1 20)')).toBeNull();
  });
});
