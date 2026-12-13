/**
 * Enough of a shell's grammar to see which programs a command line runs: the
 * words of each simple command, split on the operators that chain them, with
 * quotes resolved and redirect targets kept apart. It is a reader for a guard,
 * not an interpreter: nothing is expanded, and `bash -c`, `eval`, `$(...)`,
 * backticks, the shell's keywords and a heredoc fed to a shell are read as
 * commands of their own, so a refused call cannot hide inside one. A
 * substitution standing in the command word is marked `dynamic`: what it runs
 * is known only when it runs. Pure.
 */

export interface Segment {
  words: string[];
  /** The text a here-string (`<<<`) feeds the command. */
  input?: string;
  /** The command word was a command substitution, so what runs is not known until it runs. */
  dynamic?: boolean;
  /** The files written by `>`, `>>` and their fd-numbered forms. */
  redirects: string[];
  /** The variables the command sets, unsets or exports for itself or what it runs. */
  assigns?: string[];
  /** The command runs what follows with an emptied environment (`env -i`). */
  clearsEnv?: boolean;
  /** The command reads its standard input from a pipe. */
  piped?: boolean;
  /** The command is fed a here-document. */
  heredoc?: boolean;
}

const OPERATORS = ['&&', '||', ';;', '$(', ';', '|', '&', '\n', '(', ')', '`'];

interface Token {
  kind: 'word' | 'op' | 'redirect';
  text: string;
  /** For `$(` and a backtick: it opened inside a word, so its output is part of that word. */
  glued?: boolean;
}

/** The bodies of the heredocs, each with the text of its line up to the `<<`, so a body fed to a shell can be read as commands. */
export function heredocs(command: string): {head: string; body: string}[] {
  const out: {head: string; body: string}[] = [];
  const re = /<<(?!<)-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g;
  for (let m = re.exec(command); m; m = re.exec(command)) {
    const lineEnd = command.indexOf('\n', m.index + m[0].length);
    if (lineEnd === -1) break;
    const lineStart = command.lastIndexOf('\n', m.index) + 1;
    const lines = command.slice(lineEnd + 1).split('\n');
    const stop = lines.findIndex(l => l.replace(/^\t+/, '') === m![2]);
    out.push({head: command.slice(lineStart, lineEnd).replace(/<<(?!<)-?\s*(['"]?)[A-Za-z_][A-Za-z0-9_]*\1/g, ''), body: lines.slice(0, stop === -1 ? lines.length : stop).join('\n')});
  }
  return out;
}

/** The command with each heredoc body removed: the body is data fed to a program, not commands. */
export function withoutHeredocs(command: string): string {
  let out = command;
  let from = 0;
  for (;;) {
    const re = /<<(?!<)-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g;
    re.lastIndex = from;
    const m = re.exec(out);
    if (!m) return out;
    const lineEnd = out.indexOf('\n', m.index + m[0].length);
    from = m.index + m[0].length;
    if (lineEnd === -1) continue;
    const lines = out.slice(lineEnd + 1).split('\n');
    const stop = lines.findIndex(l => l.replace(/^\t+/, '') === m[2]);
    const consumed = stop === -1 ? lines.length : stop + 1;
    const rest = lines.slice(consumed).join('\n');
    out = out.slice(0, lineEnd) + (consumed < lines.length ? '\n' + rest : '');
  }
}

/** The end of the substitution whose body starts at `from`, closed by `close`: the index of the closing character. */
function closing(command: string, from: number, close: ')' | '`'): number {
  let depth = 0;
  for (let j = from; j < command.length; j++) {
    const c = command[j];
    if (c === '\\') j++;
    else if (close === ')' && c === '(') depth++;
    else if (c === close) {
      if (depth === 0) return j;
      depth--;
    }
  }
  return command.length;
}

function tokenize(rawCommand: string, nested: string[]): Token[] {
  const command = withoutHeredocs(rawCommand);
  const tokens: Token[] = [];
  let word = '';
  let inWord = false;
  const flush = (): void => {
    if (inWord) tokens.push({kind: 'word', text: word});
    word = '';
    inWord = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '\\' && i + 1 < command.length) {
      if (command[i + 1] !== '\n') {
        word += command[i + 1];
        inWord = true;
      }
      i++;
      continue;
    }
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      const stop = end === -1 ? command.length : end;
      word += command.slice(i + 1, stop);
      inWord = true;
      i = stop;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < command.length && command[j] !== '"') {
        if (command[j] === '\\' && j + 1 < command.length) j++;
        else if (command.startsWith('$(', j) || command[j] === '`') {
          const open = command[j] === '`' ? 1 : 2;
          const end = closing(command, j + open, open === 1 ? '`' : ')');
          nested.push(command.slice(j + open, end));
          word += command.slice(j, end + 1);
          j = end + 1;
          continue;
        }
        word += command[j];
        j++;
      }
      inWord = true;
      i = j;
      continue;
    }
    if (c === ' ' || c === '\t') {
      flush();
      continue;
    }
    if (c === '#' && !inWord) {
      const nl = command.indexOf('\n', i);
      i = nl === -1 ? command.length : nl - 1;
      continue;
    }
    if ((c === '<' || c === '>') && command[i + 1] === '(') {
      flush();
      tokens.push({kind: 'word', text: '/dev/fd/63'});
      tokens.push({kind: 'op', text: '$(', glued: true});
      i++;
      continue;
    }
    if (c === '>' || (c === '&' && command[i + 1] === '>')) {
      if (inWord && /^\d+$/.test(word)) {
        word = '';
        inWord = false;
      }
      flush();
      i += c === '&' ? 2 : 1;
      if (command[i] === '>') i++;
      if (command[i] === '|') i++;
      if (command[i] === '&') {
        while (i + 1 < command.length && /[\d-]/.test(command[i + 1])) i++;
        continue;
      }
      tokens.push({kind: 'redirect', text: '>'});
      i--;
      continue;
    }
    const op = OPERATORS.find(o => command.startsWith(o, i));
    if (op) {
      const glued = inWord;
      flush();
      tokens.push({kind: 'op', text: op, glued});
      i += op.length - 1;
      continue;
    }
    if (c === '<') {
      flush();
      if (command.startsWith('<<<', i)) {
        tokens.push({kind: 'redirect', text: '<<<'});
        i += 2;
      } else if (command[i + 1] === '<') {
        tokens.push({kind: 'redirect', text: '<<'});
        i++;
        if (command[i + 1] === '-') i++;
      }
      continue;
    }
    word += c;
    inWord = true;
  }
  flush();
  return tokens;
}

/** The simple commands of a command line, in order. */
export function segments(command: string): Segment[] {
  const out: Segment[] = [];
  let current: Segment = {words: [], redirects: []};
  let pendingRedirect: string | false = false;
  /** For each open `$(`, `(` or backtick: whether it is a substitution standing in the command word. */
  const open: {text: string; asCommand: boolean}[] = [];
  const end = (): void => {
    if (current.words.length > 0 || current.redirects.length > 0 || current.dynamic) out.push(current);
    current = {words: [], redirects: []};
  };
  const commandPosition = (t: Token): boolean => !t.glued && !pendingRedirect && current.words.every(w => ASSIGNMENT.test(w));
  const nested: string[] = [];
  for (const t of tokenize(command, nested)) {
    if (t.kind === 'op') {
      let closed: {text: string; asCommand: boolean} | undefined;
      if (t.text === '$(' || t.text === '(') open.push({text: t.text, asCommand: t.text === '$(' && commandPosition(t)});
      else if (t.text === '`' && open[open.length - 1]?.text !== '`') open.push({text: '`', asCommand: commandPosition(t)});
      else if (t.text === ')' || t.text === '`') closed = open.pop();
      pendingRedirect = false;
      end();
      if (closed?.asCommand) current = {words: [], redirects: [], dynamic: true};
      if (t.text === '|' && !out[out.length - 1]?.heredoc) current.piped = true;
    } else if (t.kind === 'redirect') {
      pendingRedirect = t.text;
    } else if (pendingRedirect === '<<') {
      current.heredoc = true;
      pendingRedirect = false;
    } else if (pendingRedirect === '<<<') {
      current.input = t.text;
      pendingRedirect = false;
    } else if (pendingRedirect) {
      current.redirects.push(t.text);
      pendingRedirect = false;
    } else {
      current.words.push(t.text);
    }
  }
  end();
  const bodies = heredocs(command)
    .filter(h => segments(h.head).some(s => s.words.length > 0 && SHELLS.has(programName(s.words[0])) && scriptOf(s.words) === null && commandStringAt(s.words) === -1))
    .flatMap(h => segments(h.body));
  return [...out.flatMap(unwrap), ...nested.flatMap(segments), ...bodies];
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Words that open, close or join the shell's compound commands; the command they guard is the word after them. */
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', '{', '}', '!', 'function']);

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);

/** Programs that run the rest of their words as a command. */
const WRAPPERS: Record<string, {valued: string[]}> = {
  env: {valued: ['-u', '--unset', '-C', '--chdir', '-S', '--split-string']},
  sudo: {valued: ['-u', '-g', '-C', '-D', '-h', '-p', '-U']},
  command: {valued: []},
  builtin: {valued: []},
  exec: {valued: ['-a']},
  nohup: {valued: []},
  time: {valued: ['-f', '-o']},
  nice: {valued: ['-n']},
  stdbuf: {valued: ['-i', '-o', '-e']},
  xargs: {valued: ['-I', '-L', '-n', '-P', '-d', '-E', '-s', '-a']},
  timeout: {valued: ['-s', '--signal', '-k', '--kill-after']},
};

/** The script file a shell is given to run, or null when it reads its commands from elsewhere. */
export function scriptOf(words: string[]): string | null {
  if (!SHELLS.has(programName(words[0]))) return null;
  for (let i = 1; i < words.length; i++) {
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(words[i])) return null;
    if (words[i] === '-o' || words[i] === '+o') i++;
    else if (!words[i].startsWith('-') && !words[i].startsWith('+')) return words[i];
  }
  return null;
}

/** The index of the command string a shell's `-c` runs: the first operand after its options; -1 when it has no `-c`. */
export function commandStringAt(words: string[]): number {
  const c = words.findIndex((w, i) => i > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(w));
  if (c === -1) return -1;
  for (let i = c + 1; i < words.length; i++) {
    if (words[i] === '--') return i + 1 < words.length ? i + 1 : -1;
    if (words[i] === '-o' || words[i] === '+o') i++;
    else if (!words[i].startsWith('-') && !words[i].startsWith('+')) return i;
  }
  return -1;
}

/** Commands that set, unset or export the variables they name. */
const DECLARERS = new Set(['unset', 'export', 'declare', 'typeset', 'readonly', 'local']);

/** A script that comes from a pipe, a process substitution or standard input: what it runs is not known. */
const STREAMED = /^(-|\/dev\/(stdin|fd\/\d+)|\/proc\/self\/fd\/\d+)$/;

export function programName(word: string): string {
  return word.slice(word.lastIndexOf('/') + 1);
}

/** Strips assignments and wrappers off a simple command, and reads a nested shell's command string as commands of its own. */
function unwrap(segment: Segment): Segment[] {
  const words = [...segment.words];
  const assigns: string[] = [];
  let clearsEnv = false;
  const name = (w: string): string => w.slice(0, w.search(/\+?=/) === -1 ? w.length : w.search(/\+?=/));
  const keep = (rest: string[]): Segment => ({
    words: rest,
    redirects: segment.redirects,
    ...(segment.dynamic ? {dynamic: true} : {}),
    ...(assigns.length ? {assigns} : {}),
    ...(clearsEnv ? {clearsEnv} : {}),
    ...(segment.piped ? {piped: true} : {}),
  });
  for (;;) {
    while (words.length > 0 && (ASSIGNMENT.test(words[0]) || KEYWORDS.has(words[0]))) {
      if (ASSIGNMENT.test(words[0])) assigns.push(name(words[0]));
      words.splice(0, words[0] === 'function' ? 2 : 1);
    }
    if (words[0] === 'for' || words[0] === 'select' || words[0] === 'case' || words[0] === 'esac') words.length = 0;
    if (words.length === 0) return segment.redirects.length > 0 || segment.dynamic || assigns.length > 0 ? [keep([])] : [];
    const program = programName(words[0]);
    if (DECLARERS.has(program)) assigns.push(...words.slice(1).filter(w => !w.startsWith('-')).map(name));
    if (SHELLS.has(program)) {
      const at = commandStringAt(words);
      if (at !== -1) return [...segments(words[at]).map(s => (assigns.length || clearsEnv ? {...s, assigns: [...(s.assigns ?? []), ...assigns], ...(clearsEnv ? {clearsEnv} : {})} : s)), ...(segment.redirects.length || assigns.length || clearsEnv ? [keep([])] : [])];
      const script = scriptOf(words);
      if (segment.input !== undefined && script === null) return [keep(words), ...segments(segment.input)];
      if ((script === null && segment.piped) || (script !== null && STREAMED.test(script))) return [{...keep(words), dynamic: true}];
      break;
    }
    if (program === 'eval') return segments(words.slice(1).join(' '));
    const wrapper = WRAPPERS[program];
    if (!wrapper) break;
    words.shift();
    if (program === 'timeout') {
      while (words.length > 0 && words[0].startsWith('-')) words.splice(0, wrapper.valued.includes(words[0]) ? 2 : 1);
      words.shift();
      continue;
    }
    while (words.length > 0 && (words[0].startsWith('-') || (program === 'env' && ASSIGNMENT.test(words[0])))) {
      const w = words[0];
      if (w === '--') {
        words.shift();
        break;
      }
      if (program === 'env') {
        if (ASSIGNMENT.test(w)) assigns.push(name(w));
        else if (w === '-' || w === '-i' || w === '--ignore-environment' || /^-[a-zA-Z]*i[a-zA-Z]*$/.test(w)) clearsEnv = true;
        else if (w === '-u' || w === '--unset') assigns.push(words[1] ?? '');
        else if (w.startsWith('--unset=')) assigns.push(w.slice('--unset='.length));
        else if (/^-u./.test(w)) assigns.push(w.slice(2));
      }
      words.splice(0, wrapper.valued.includes(w) ? 2 : 1);
    }
  }
  return [keep(words)];
}
