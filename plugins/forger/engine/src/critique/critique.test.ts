import {describe, expect, test} from 'bun:test';

import {briefFrom, buildCritiqueInput, frameImages, isVisualChange, planComparison, settle, splitFindings, ticketFor, worseFindings, type Answer, type Finding} from './critique';

const f = (severity: Finding['severity'], title: string = severity): Finding => ({severity, dimension: 'feel', title, body: 'body', evidence: 'docs/screenshots/a.png'});

describe('isVisualChange', () => {
  test('a ui path counts', () => expect(isVisualChange(['src/ui/App.tsx'], ['src/ui/**'])).toBe(true));
  test('an updated capture counts without any ui path', () => expect(isVisualChange(['docs/screenshots/home.png'], [])).toBe(true));
  test('engine code does not', () => expect(isVisualChange(['src/engine.ts', 'README.md'], ['src/ui/**'])).toBe(false));
});

describe('splitFindings', () => {
  const all = [f('high'), f('medium'), f('low')];
  test('files what is at or above the threshold and reports the rest', () => {
    const r = splitFindings(all, 'medium');
    expect(r.file.map(x => x.severity)).toEqual(['high', 'medium']);
    expect(r.report.map(x => x.severity)).toEqual(['low']);
  });
  test('a high threshold files only the worst', () => expect(splitFindings(all, 'high').file).toHaveLength(1));
  test('a low threshold files everything', () => expect(splitFindings(all, 'low').report).toHaveLength(0));
});

describe('briefFrom', () => {
  const doc = '# Plan\n\n## Brief, verbatim\n\nAn 8-bit demo.\nMake it playful.\n\n## Interpretation of references\n\nRead for charm.\n\n## Goal\n\nx\n';
  test('reads the brief and the references, verbatim', () => {
    expect(briefFrom(doc)).toEqual({brief: 'An 8-bit demo.\nMake it playful.', references: 'Read for charm.'});
  });
  test('a doc with no brief section holds none', () => expect(briefFrom('# Plan\n\n## Goal\n\nx')).toBeNull());
  test("the template's placeholder is not a brief", () => {
    expect(briefFrom('## Brief, verbatim\n\n<The owner\'s words, unedited.>\n\n## Goal\n')).toBeNull();
  });
  test('references are optional', () => expect(briefFrom('## Brief, verbatim\n\nwords\n')).toEqual({brief: 'words', references: null}));
});

describe('ticketFor', () => {
  test('keeps the title and cites the PR, dimension and evidence', () => {
    const t = ticketFor(f('high', ' Hero needs a face ' as string), 12);
    expect(t.title).toBe('Hero needs a face');
    expect(t.body).toContain('body');
    expect(t.body).toContain('PR #12');
    expect(t.body).toContain('docs/screenshots/a.png');
  });
});

const answers = (closer: Answer['closer'], name = 'feel'): Answer[] => [{name, closer, reason: 'the hero moves'}];
const HOME = 'docs/screenshots/home.png';

describe('settle', () => {
  test('an answer that changes with the order counts as neither', () => {
    expect(settle(answers('a'), answers('a'))[0]).toMatchObject({closer: 'neither', reason: 'the answer changed with the order'});
    expect(settle(answers('b'), answers('neither'))[0]?.closer).toBe('neither');
    expect(settle(answers('a'), [])[0]?.closer).toBe('neither');
  });
  test('an answer that follows the version stands', () => {
    expect(settle(answers('a'), answers('b'))[0]).toEqual({name: 'feel', closer: 'before', reason: 'the hero moves'});
    expect(settle(answers('b'), answers('a'))[0]?.closer).toBe('after');
    expect(settle(answers('neither'), answers('neither'))[0]?.closer).toBe('neither');
  });
});

describe('worseFindings', () => {
  const versions = {before: [{from: 'base' as const, path: HOME}], after: [HOME]};
  test('a dimension that got worse becomes a finding', () => {
    const [finding, ...rest] = worseFindings(settle(answers('a'), answers('b')), versions, 7);
    expect(rest).toHaveLength(0);
    expect(finding).toMatchObject({severity: 'medium', dimension: 'feel', title: 'Restore the feel that PR #7 lost', evidence: HOME});
    expect(finding?.body).toContain('the version before is closer');
    expect(finding?.body).toContain('the hero moves');
  });
  test('a better or undecided dimension is none', () => {
    expect(worseFindings([{name: 'feel', closer: 'after', reason: 'r'}, {name: 'fidelity', closer: 'neither', reason: 'r'}], versions, 7)).toEqual([]);
  });
});

describe('planComparison', () => {
  const frames = ['docs/design/issue-4/1280.png'];
  test('a new screen is compared with the approved frame', () => {
    expect(planComparison({captures: [HOME], changed: [HOME], onBase: [], frames})).toEqual({before: [{from: 'frame', path: frames[0] as string}], after: [HOME]});
  });
  test('a changed capture is compared with its base version, and an unchanged one is left out', () => {
    const other = 'docs/screenshots/other.png';
    expect(planComparison({captures: [HOME, other], changed: [HOME], onBase: [HOME, other], frames})).toEqual({before: [{from: 'base', path: HOME}], after: [HOME]});
  });
  test('nothing changed, or a new screen with no frame, leaves nothing to compare', () => {
    expect(planComparison({captures: [HOME], changed: [], onBase: [HOME], frames})).toBeNull();
    expect(planComparison({captures: [HOME], changed: [HOME], onBase: [], frames: []})).toBeNull();
  });
});

describe('frameImages', () => {
  const tracked = ['docs/design/issue-4/1280.png', 'docs/design/issue-4/index.html', 'docs/design/hero/375.png', 'docs/design/issue-9/1280.png'];
  test("takes the images of the change's tickets and of the frames its texts link", () => {
    expect(frameImages(tracked, ['Approved: docs/design/hero/index.html'], [4])).toEqual(['docs/design/issue-4/1280.png', 'docs/design/hero/375.png']);
  });
  test('links nothing, finds nothing', () => expect(frameImages(tracked, ['no link'], [])).toEqual([]));
});

describe('buildCritiqueInput', () => {
  test('holds the brief, the captures and the suffix, and shows earlier problems', () => {
    const input = buildCritiqueInput({brief: {brief: 'B', references: 'R'}, frames: [], look: {captures: [HOME]}, suffix: 'SUFFIX', problems: ['bad answer']});
    for (const part of ['## Brief, verbatim\nB', '## Interpretation of references\nR', `- ${HOME}`, '- bad answer', 'SUFFIX']) expect(input).toContain(part);
    expect(input).not.toContain('Approved frame');
  });
  test('names the two versions and the frame, and leaves out what there is none of', () => {
    const input = buildCritiqueInput({brief: {brief: 'B', references: null}, frames: ['f.png'], look: {a: ['x.png'], b: ['y.png']}, suffix: 'S'});
    for (const part of ['## Approved frame\n- f.png', '## Version A\n- x.png', '## Version B\n- y.png']) expect(input).toContain(part);
    expect(input).not.toContain('Interpretation');
    expect(input).not.toContain('previous answer');
  });
});
