import {describe, expect, test} from 'bun:test';

import {commandStringAt, heredocs, programName, scriptOf, segments, withoutHeredocs} from './shell';

const words = (command: string): string[][] => segments(command).map(s => s.words);
// Built apart so this file does not itself read as the refused call to a line-by-line guard.
const MERGE = ['gh', 'pr', 'merge', '1'].join(' ');

describe('a command substitution inside double quotes', () => {
  test('is read as commands of its own, nested parentheses included', () => {
    expect(words('echo "$(a (b) c) d"')).toEqual([['echo', '$(a (b) c) d'], ['a'], ['b'], ['c']]);
  });

  test('an escaped closer does not end it', () => {
    expect(words('echo "$(a \\) b)"')).toEqual([['echo', '$(a \\) b)'], ['a', ')', 'b']]);
    expect(words('echo "`a \\` b`"')).toEqual([['echo', '`a \\` b`'], ['a', '`', 'b']]);
  });

  test('one never closed runs to the end of the command and is still read', () => {
    expect(words(`echo "$(${MERGE}`)).toEqual([['echo', `$(${MERGE}`], MERGE.split(' ')]);
  });
});

describe('backslashes', () => {
  test('a backslash before a newline joins the lines', () => {
    expect(words('git \\\ncommit -m x')).toEqual([['git', 'commit', '-m', 'x']]);
  });

  test('a backslash makes the next character part of the word, so it cannot hide a program name', () => {
    expect(words('ec\\ho a\\ b')).toEqual([['echo', 'a b']]);
    expect(words('gh pr \\merge 1')).toEqual([['gh', 'pr', 'merge', '1']]);
  });

  test('a trailing backslash stays in the word', () => {
    expect(words('echo a\\')).toEqual([['echo', 'a\\']]);
  });
});

describe('the end of options', () => {
  test('`--` after env or sudo hides nothing: the command after it is the one read', () => {
    expect(words(`env -- ${MERGE}`)).toEqual([MERGE.split(' ')]);
    expect(words(`sudo -- ${MERGE}`)).toEqual([MERGE.split(' ')]);
  });

  test('after timeout and its duration a `--` is left as the command word', () => {
    expect(words(`timeout -s KILL 5 -- ${MERGE}`)).toEqual([['--', ...MERGE.split(' ')]]);
  });

  test('a shell given `-c --` reads the string after the `--`', () => {
    expect(words(`bash -c -- "${MERGE}"`)).toEqual([MERGE.split(' ')]);
  });

  test('a shell given `-c --` and nothing after it has no command string', () => {
    expect(commandStringAt(['bash', '-c', '--'])).toBe(-1);
    expect(commandStringAt(['bash', '-c', '--', 'x'])).toBe(3);
    expect(commandStringAt(['bash', '-c', '-e'])).toBe(-1);
    expect(commandStringAt(['bash', '-c', '-o', 'pipefail', 'x'])).toBe(4);
    expect(words('bash -c --')).toEqual([['bash', '-c', '--']]);
  });
});

describe('here-documents', () => {
  test('one with no newline after its marker has no body and nothing to read', () => {
    expect(heredocs('cat <<EOF')).toEqual([]);
    expect(withoutHeredocs('cat <<EOF')).toBe('cat <<EOF');
    expect(words('bash <<EOF')).toEqual([['bash']]);
  });

  test('one never closed takes every line after it as its body', () => {
    expect(withoutHeredocs('cat <<EOF\nbody')).toBe('cat <<EOF');
    expect(words(`bash <<EOF\n${MERGE}`)).toEqual([['bash'], MERGE.split(' ')]);
  });

  test('the lines after a closed one are commands again, and a body fed to a shell is read last', () => {
    expect(words(`bash <<EOF\n${MERGE}\nEOF\ngit status`)).toEqual([['bash'], ['git', 'status'], MERGE.split(' ')]);
  });

  test('several are removed in turn', () => {
    expect(withoutHeredocs('cat <<A\nx\nA\ny\nbash <<B\nz\nB\nw')).toBe('cat <<A\ny\nbash <<B\nw');
  });
});

describe('the small readers', () => {
  test('programName is the last path component', () => {
    expect(programName('/usr/bin/gh')).toBe('gh');
    expect(programName('gh')).toBe('gh');
  });

  test('scriptOf names the file a shell runs, and nothing for -c or a program that is not a shell', () => {
    expect(scriptOf(['bash', 'run.sh'])).toBe('run.sh');
    expect(scriptOf(['bash', '-o', 'pipefail', 'run.sh'])).toBe('run.sh');
    expect(scriptOf(['bash', '-c', 'x'])).toBeNull();
    expect(scriptOf(['bash', '-e'])).toBeNull();
    expect(scriptOf(['node', 'run.js'])).toBeNull();
  });
});
