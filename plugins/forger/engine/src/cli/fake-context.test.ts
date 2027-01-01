/** A command context with fakes: it keeps what a command prints and the code it sets. No tests of its own. */

import type {CommandContext} from './command';

export function fakeContext(parts: Record<string, unknown> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const codes: number[] = [];
  const ctx = {
    values: {},
    positionals: [],
    appLogin: () => null,
    out: (text: string) => void out.push(text),
    err: (text: string) => void err.push(text),
    setExitCode: (code: number) => void codes.push(code),
  };
  Object.defineProperties(ctx, Object.getOwnPropertyDescriptors(parts));
  return {ctx: ctx as unknown as CommandContext, out, err, codes};
}
