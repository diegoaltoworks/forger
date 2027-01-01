import {describe, expect, test} from 'bun:test';

import {SpecOutputError} from '../ports';
import {fakeContext} from './fake-context.test';
import {slice} from './slice';

function context(ids: string[], answer: (id: string) => string | null, values: Record<string, unknown> = {}, config: () => unknown = () => ({base_branch: 'trunk'})) {
  const asked: string[] = [];
  const parts = {
    values,
    positionals: ['slice', ...ids],
    projectRoot: '/repo',
    get config() {
      return config();
    },
    adapters: {
      slcrProvider: ({baseBranch}: {baseBranch: string}) => {
        asked.push(baseBranch);
        return {slice: answer};
      },
    },
  };
  return {asked, ...fakeContext(parts)};
}

describe('slice', () => {
  test('prints the slice of each ID, against the base branch of the config', () => {
    const c = context(['R1', 'R2'], id => `text of ${id}`);
    slice.run(c.ctx);
    expect(c.out).toEqual(['text of R1\ntext of R2']);
    expect(c.asked).toEqual(['trunk']);
    expect(c.codes).toEqual([]);
  });

  test('a project without a config checks against main', () => {
    const c = context(['R1'], () => 'text', {}, () => {
      throw new Error('no config');
    });
    slice.run(c.ctx);
    expect(c.asked).toEqual(['main']);
  });

  test('exits 2 when no spec provider is installed', () => {
    const c = context(['R1'], () => null);
    slice.run(c.ctx);
    expect(c.out).toEqual(['R1: no spec provider is installed']);
    expect(c.codes).toEqual([2]);
  });

  test('exits 1 and prints the reason when an ID cannot be read', () => {
    const c = context(['R1'], () => {
      throw new SpecOutputError('no id field');
    }, {json: true});
    slice.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '')).toEqual([{id: 'R1', slice: null, error: 'no id field'}]);
    expect(c.codes).toEqual([1]);
    const text = context(['R1'], () => {
      throw new SpecOutputError('no id field');
    });
    slice.run(text.ctx);
    expect(text.out).toEqual(['R1: no id field']);
  });

  test('an error that is not about the output is thrown', () => {
    const c = context(['R1'], () => {
      throw new Error('broken');
    });
    expect(() => slice.run(c.ctx)).toThrow('broken');
  });

  test('refuses no ID', () => {
    const c = context([], () => null);
    slice.run(c.ctx);
    expect(c.err).toEqual(['Usage: slice <ID...> [--json]']);
    expect(c.codes).toEqual([1]);
  });
});
