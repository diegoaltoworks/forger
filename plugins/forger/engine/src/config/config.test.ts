import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

import {DEFAULT_CONFIG, mergeConfig, resolveModel} from './config';

describe('mergeConfig', () => {
  test('sandbox limits merge over the defaults and reject a bad value', () => {
    expect(mergeConfig({sandbox_limits: {memory: '8g'}}).sandbox_limits).toEqual({...DEFAULT_CONFIG.sandbox_limits, memory: '8g'});
    expect(() => mergeConfig({sandbox_limits: {memory: 'lots'}})).toThrow('sandbox_limits.memory');
    expect(() => mergeConfig({sandbox_limits: {cpus: 0}})).toThrow('sandbox_limits.cpus');
  });

  test('worker.author names the author of commits and refuses what git cannot record', () => {
    const fallback = mergeConfig({}).worker.author;
    expect(fallback.name).not.toBe('');
    expect(mergeConfig({worker: {author: {name: 'acme bot'}}}).worker).toEqual({env: [], author: {...fallback, name: 'acme bot'}});
    for (const author of [{name: ''}, {name: 'a\nb'}, {email: 'a b'}, {email: 'a>b'}, {email: ' '}]) expect(() => mergeConfig({worker: {author}})).toThrow('worker.author');
  });

  test('worker.env takes variable names and refuses anything else', () => {
    expect(mergeConfig({worker: {env: ['PROJECT_DB_URL']}}).worker.env).toEqual(['PROJECT_DB_URL']);
    expect(() => mergeConfig({worker: {env: ['A=B']}})).toThrow('worker.env');
    expect(() => mergeConfig({worker: {env: 'A' as unknown as string[]}})).toThrow('worker.env');
  });

  test('empty user config yields the defaults', () => {
    expect(mergeConfig({})).toEqual(DEFAULT_CONFIG);
  });

  test('overrides top-level scalars, keeps other defaults', () => {
    const c = mergeConfig({worker_command: 'do-ticket', base_branch: 'develop', repo: 'foo'});
    expect(c.worker_command).toBe('do-ticket');
    expect(c.base_branch).toBe('develop');
    expect(c.repo).toBe('foo');
    expect(c.limits).toEqual(DEFAULT_CONFIG.limits);
  });

  test('the limit for network git commands is read from the config and has a default', () => {
    expect(DEFAULT_CONFIG.limits.networkGitTimeoutSeconds).toBeGreaterThan(0);
    expect(mergeConfig({}).limits.networkGitTimeoutSeconds).toBe(DEFAULT_CONFIG.limits.networkGitTimeoutSeconds);
    expect(mergeConfig({limits: {networkGitTimeoutSeconds: 7}}).limits.networkGitTimeoutSeconds).toBe(7);
  });

  test('deep-merges limits, keeping unspecified keys', () => {
    const c = mergeConfig({limits: {timeoutMinutes: 10}});
    expect(c.limits.timeoutMinutes).toBe(10);
    expect(c.limits.maxStallIterations).toBe(DEFAULT_CONFIG.limits.maxStallIterations);
    expect(c.limits.maxConsecutiveFailures).toBe(DEFAULT_CONFIG.limits.maxConsecutiveFailures);
  });

  test('deep-merges model_by_priority, keeping the default tier', () => {
    const c = mergeConfig({model_by_priority: {P0: {model: 'opus', budget: 30}}});
    expect(c.model_by_priority.P0).toEqual({model: 'opus', budget: 30});
    expect(c.model_by_priority.default).toEqual(DEFAULT_CONFIG.model_by_priority.default);
  });

  test('supports extra priority tiers alongside the required ones', () => {
    const c = mergeConfig({model_by_priority: {P1: {model: 'haiku', budget: 5}}});
    expect(c.model_by_priority.P1).toEqual({model: 'haiku', budget: 5});
    expect(c.model_by_priority.P0).toEqual(DEFAULT_CONFIG.model_by_priority.P0);
  });

  test('merges paths partially', () => {
    const c = mergeConfig({paths: {state: '.x/state.json'}});
    expect(c.paths.state).toBe('.x/state.json');
    expect(c.paths.backlog).toBe(DEFAULT_CONFIG.paths.backlog);
  });

  test('defaults the tracker to GitHub with the ready-for-agent intake label and nothing ignored', () => {
    expect(DEFAULT_CONFIG.tracker).toEqual({kind: 'github', label: 'ready-for-agent', ignore: []});
  });

  test('tracker.loop_logins is validated as a list of account names', () => {
    const names = ['an-account', 'user_corp', 'app/some-app', 'some-app[bot]'];
    expect(mergeConfig({tracker: {loop_logins: names}}).tracker.loop_logins).toEqual(names);
    expect(mergeConfig({tracker: {loop_logins: []}}).tracker.loop_logins).toEqual([]);
    for (const bad of ['an-account', [1], [''], ['two words'], ['@name'], null]) {
      expect(() => mergeConfig({tracker: {loop_logins: bad as string[]}})).toThrow('tracker.loop_logins must be a list of account names');
    }
  });

  test('merges tracker partially, keeping the default label', () => {
    const c = mergeConfig({tracker: {kind: 'local'}});
    expect(c.tracker.kind).toBe('local');
    expect(c.tracker.label).toBe('ready-for-agent');
  });

  test('the kill grace period has a default and can be overridden alone', () => {
    expect(DEFAULT_CONFIG.limits.killGraceSeconds).toBeGreaterThan(0);
    const c = mergeConfig({limits: {killGraceSeconds: 5}});
    expect(c.limits.killGraceSeconds).toBe(5);
    expect(c.limits.timeoutMinutes).toBe(DEFAULT_CONFIG.limits.timeoutMinutes);
  });

  test('does not mutate the base config', () => {
    mergeConfig({base_branch: 'x', limits: {timeoutMinutes: 1}});
    expect(DEFAULT_CONFIG.base_branch).toBe('main');
    expect(DEFAULT_CONFIG.limits.timeoutMinutes).toBe(45);
  });

  test('skills default to none and merge over the base', () => {
    expect(mergeConfig({}).skills).toEqual({});
    const c = mergeConfig({skills: {review: 'a:b'}}, {...DEFAULT_CONFIG, skills: {diagnose: 'c:d'}});
    expect(c.skills).toEqual({diagnose: 'c:d', review: 'a:b'});
  });
});

describe('resolveModel', () => {
  const models = {fast: 'small-1', standard: 'mid-1', deep: 'big-1'};
  test.each([
    ['fast', 'small-1'],
    ['standard', 'mid-1'],
    ['deep', 'big-1'],
    ['opus', 'opus'],
    ['toString', 'toString'],
    ['', ''],
  ])('%s -> %s', (role, model) => {
    expect(resolveModel(role, models)).toBe(model);
  });

  test('the default tiers are roles that the default map resolves', () => {
    const c = mergeConfig({});
    expect(c.model_by_priority.P0.model).toBe('deep');
    expect(resolveModel(c.model_by_priority.default.model, c.models)).toBe('sonnet');
  });

  test('a project maps a role to its own model id, keeping the other roles', () => {
    const c = mergeConfig({models: {deep: 'big-2'}});
    expect(resolveModel('deep', c.models)).toBe('big-2');
    expect(resolveModel('fast', c.models)).toBe(DEFAULT_CONFIG.models.fast ?? '');
  });

  test('an old config naming models in its tiers still resolves to them', () => {
    const c = mergeConfig({model_by_priority: {P0: {model: 'opus', budget: 30}, default: {model: 'sonnet', budget: 9}}});
    expect(resolveModel(c.model_by_priority.P0.model, c.models)).toBe('opus');
    expect(resolveModel(c.model_by_priority.default.model, c.models)).toBe('sonnet');
  });
});

describe('parallelism', () => {
  test('defaults to one worker', () => {
    expect(mergeConfig({}).parallelism).toBe(1);
  });
  test('takes a positive integer', () => {
    expect(mergeConfig({parallelism: 2}).parallelism).toBe(2);
  });
  test('rejects zero, negatives, fractions and non-numbers', () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, '2', null]) {
      expect(() => mergeConfig({parallelism: bad as unknown as number})).toThrow(/parallelism must be a positive integer/);
    }
  });
});

describe('state', () => {
  test('takes a short host name and refuses anything else', () => {
    expect(mergeConfig({state: {host_name: 'build box'}}).state).toEqual({home: 'local', branch: 'forger-state', host_name: 'build box'});
    for (const bad of ['', ' box', 'a:1:b', 'a\nb', 'x'.repeat(65), 7]) {
      expect(() => mergeConfig({state: {host_name: bad as string}})).toThrow(/state.host_name must be/);
    }
  });
  test('defaults to the local home and the forger-state branch', () => {
    expect(mergeConfig({}).state).toEqual({home: 'local', branch: 'forger-state'});
  });
  test('takes the branch home and a branch name, keeping the other default', () => {
    expect(mergeConfig({state: {home: 'branch'}}).state).toEqual({home: 'branch', branch: 'forger-state'});
    expect(mergeConfig({state: {branch: 'loop/state'}}).state.branch).toBe('loop/state');
  });
  test('rejects an unknown home', () => {
    expect(() => mergeConfig({state: {home: 'cloud' as 'local'}})).toThrow(/state.home must be/);
  });
  test('rejects an unusable branch name', () => {
    for (const bad of ['', '-x', 'a b', 'a;b', 5]) {
      expect(() => mergeConfig({state: {branch: bad as string}})).toThrow(/state.branch must be/);
    }
  });
});

test('measures.repeated_min_seconds is a number of 0 or more', () => {
  expect(mergeConfig({measures: {repeated_min_seconds: 0}}).measures.repeated_min_seconds).toBe(0);
  expect(() => mergeConfig({measures: {repeated_min_seconds: -1}})).toThrow('measures.repeated_min_seconds');
});

test('deps.cooldown_days and deps.max_tickets are validated and default to 7 and 5', () => {
  const bot_logins = ['dependabot[bot]', 'renovate[bot]'];
  expect(mergeConfig({}).deps).toEqual({cooldown_days: 7, max_tickets: 5, bot_logins});
  expect(() => mergeConfig({deps: {advisory_command: ' '}})).toThrow('deps.advisory_command');
  expect(() => mergeConfig({deps: {bot_logins: ['two words']}})).toThrow('deps.bot_logins');
  expect(mergeConfig({deps: {cooldown_days: 0}}).deps).toEqual({cooldown_days: 0, max_tickets: 5, bot_logins});
  expect(() => mergeConfig({deps: {cooldown_days: -1}})).toThrow('deps.cooldown_days');
  expect(() => mergeConfig({deps: {cooldown_days: 1.5}})).toThrow('deps.cooldown_days');
  expect(() => mergeConfig({deps: {max_tickets: 0}})).toThrow('deps.max_tickets');
  const template = JSON.parse(readFileSync(join(import.meta.dir, '../../../templates/workloop.config.json'), 'utf-8'));
  expect(template.deps).toEqual({cooldown_days: 7, max_tickets: 5, bot_logins});
});

test('criteria.max_count is validated and has a default', () => {
  expect(mergeConfig({}).criteria.max_count).toBe(12);
  expect(mergeConfig({criteria: {subjective_words: ['neat']}}).criteria.max_count).toBe(12);
  expect(mergeConfig({criteria: {max_count: 20}}).criteria).toEqual({subjective_words: [], max_count: 20});
  for (const bad of [0, -1, 1.5, '12', null]) {
    expect(() => mergeConfig({criteria: {max_count: bad as number}})).toThrow('criteria.max_count');
  }
});

describe('required_checks', () => {
  test('takes a list of check names and refuses a blank one', () => {
    expect(mergeConfig({required_checks: ['gates']}).required_checks).toEqual(['gates']);
    expect(() => mergeConfig({required_checks: [' ']})).toThrow('required_checks must be a list of check names');
  });
});
