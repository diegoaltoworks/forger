import {describe, expect, test} from 'bun:test';

import {checkExamples, extractExamples, firstDifference, shellExecutor, type ExampleExecutor} from './examples';

const page = (body: string, after = '') => `# T\n\n\`\`\`sh run\n${body}\n\`\`\`\n${after}`;
const exec = (r: {exitCode: number; output: string}): ExampleExecutor => () => r;

describe('checkExamples', () => {
  test("a marked block whose command exits non-zero is a finding at the block's line", () => {
    const f = checkExamples('a.md', page('false'), exec({exitCode: 3, output: ''}));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({file: 'a.md', line: 4, opinion: 'docs.examples-run'});
    expect(f[0]?.detail).toContain('exited 3');
  });

  test('output that differs from the block shown after it is a finding', () => {
    const text = page('echo hi', '\n```output\none\ntwo\n```\n');
    const f = checkExamples('a.md', text, exec({exitCode: 0, output: 'one\nTWO'}));
    expect(f).toHaveLength(1);
    expect(f[0]?.detail).toContain('line 2: expected "two", got "TWO"');
  });

  test('trailing spaces and a final newline are ignored', () => {
    const text = page('echo hi', '```output\none  \n```\n');
    expect(checkExamples('a.md', text, exec({exitCode: 0, output: 'one\n'}))).toEqual([]);
  });

  test('an unmarked block is not run', () => {
    let ran = 0;
    const text = '```sh\nrm -rf x\n```\n\n```\nls\n```\n';
    expect(checkExamples('a.md', text, () => (ran++, {exitCode: 1, output: ''}))).toEqual([]);
    expect(ran).toBe(0);
  });

  test('a marked block that passes the time limit is a finding', () => {
    const f = checkExamples('a.md', page('sleep 99'), exec({exitCode: 124, output: ''}));
    expect(f).toHaveLength(1);
    expect(f[0]?.detail).toContain('did not finish');
  });

  test('a marked block with no output block is checked by its exit alone', () => {
    expect(checkExamples('a.md', page('true'), exec({exitCode: 0, output: 'anything'}))).toEqual([]);
  });
});

describe('extractExamples', () => {
  test('pairs a block with the output block that follows it', () => {
    const [ex] = extractExamples(page('echo hi', '```output\nhi\n```\n'));
    expect(ex).toEqual({line: 4, command: 'echo hi', expected: 'hi'});
  });
});

describe('firstDifference', () => {
  test('is null for equal text and names a missing line', () => {
    expect(firstDifference('a', 'a ')).toBeNull();
    expect(firstDifference('a\nb', 'a')).toContain('got "(nothing)"');
  });
});

describe('shellExecutor', () => {
  test('reads the exit code the shell wrapper appends', () => {
    const run = () => 'hello\n@@exit:2';
    expect(shellExecutor(run, '/tmp')('x')).toEqual({exitCode: 2, output: 'hello'});
  });
  test('treats output without the marker as a failure', () => {
    expect(shellExecutor(() => 'boom', '/tmp')('x').exitCode).toBe(1);
  });
});

describe('shellExecutor with trimmed output', () => {
  test('finds the marker when the runner trimmed the leading newline', () => {
    expect(shellExecutor(() => '@@exit:0', '/tmp')('x')).toEqual({exitCode: 0, output: ''});
  });
});
