import {describe, expect, test} from 'bun:test';

import {readWorkflow, type Workflow} from './reader';
import {repeatFindings} from './repeats';
import {CI_OPINIONS} from './rules';
import {project} from './test-project';

const read = (files: Record<string, string>): Workflow[] => Object.entries(files).map(([file, text]) => readWorkflow(file, text) as Workflow);
const found = (files: Record<string, string>) => repeatFindings(read(files), ['main']);
const rules = (files: Record<string, string>) => found(files).map(f => f.opinion);

const BOTH = 'on:\n  push:\n    branches: [main]\n  pull_request:\n';
const job = (id: string, run: string, extra = '') => `  ${id}:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: ${run}\n`;
const flow = (on: string, ...jobs: string[]) => `${on}jobs:\n${jobs.join('')}`;

describe('ci.tested-once', () => {
  test('a job that runs on the pull request and again on the merge push is a finding', () => {
    const [finding, ...rest] = found({'ci.yml': flow(BOTH, job('gates', 'npm test'))});
    expect(rest).toEqual([]);
    expect([finding?.opinion, finding?.file, finding?.line]).toEqual(['ci.tested-once', 'ci.yml', 6]);
    expect(finding?.detail).toContain('job "gates" of ci.yml runs on pull_request, and runs again on the push to main');

    const split = found({'pr.yml': flow('on: [pull_request]\n', job('gates', 'npm test')), 'main.yml': flow('on:\n  push:\n    branches: ["ma*"]\n', job('gates', 'npm test'))});
    expect(split[0]?.detail).toContain('job "gates" of pr.yml runs on pull_request, and job "gates" of main.yml again');
  });

  test('a merge push that reuses the pull request result is no finding', () => {
    const lookup = `  gates:\n    steps:\n      - id: seen\n        run: gh api "repos/$GH_REPO/commits/$SHA/check-runs"\n      - if: steps.seen.outputs.passed != 'true'\n        run: npm test\n`;
    expect(rules({'ci.yml': flow(BOTH, lookup)})).toEqual([]);

    const skip = `  pre:\n    if: github.event_name == 'push'\n    steps:\n      - id: s\n        uses: fkirc/skip-duplicate-actions@v5\n`;
    const gates = job('gates', 'npm test', "    needs: pre\n    if: \"!cancelled() && needs.pre.outputs.should_skip != 'true'\"\n");
    expect(found({'ci.yml': flow(BOTH, skip, gates)})).toEqual([]);

    // A lookup whose answer nothing reads saves nothing.
    expect(rules({'ci.yml': flow(BOTH, lookup.replace("      - if: steps.seen.outputs.passed != 'true'\n        run", '      - run'))})).toEqual(['ci.tested-once']);
  });

  test('a job that does not run on both is no finding', () => {
    for (const extra of ["    if: github.event_name == 'pull_request'\n", "    if: ${{ github.event_name != 'push' }}\n", "    if: github.ref == 'refs/heads/main'\n"]) {
      expect(found({'ci.yml': flow(BOTH, job('gates', 'npm test', extra))})).toEqual([]);
    }
    for (const on of [
      'on:\n  push:\n    branches: [release]\n  pull_request:\n',
      'on:\n  push:\n    branches-ignore: [main]\n  pull_request:\n',
      'on:\n  push:\n    tags: ["v*"]\n  pull_request:\n',
      'on:\n  push:\n  pull_request:\n    types: [closed]\n',
      'on: [pull_request]\n',
    ]) {
      expect(found({'ci.yml': flow(on, job('gates', 'npm test'))})).toEqual([]);
    }
  });
});

describe('ci.suite-once', () => {
  const PR = 'on: [pull_request]\n';

  test('two jobs on one event that call the same suite are a finding', () => {
    const [finding, ...rest] = found({'ci.yml': flow(PR, job('unit', 'npm test'), job('again', 'pnpm run test'))});
    expect(rest).toEqual([]);
    expect([finding?.opinion, finding?.line]).toEqual(['ci.suite-once', 7]);
    expect(finding?.detail).toContain('job "unit" of ci.yml and job "again" of ci.yml both call "test" on pull_request');

    const across = {'a.yml': flow(PR, job('a', 'cd web && bun run lint')), 'b.yml': flow(PR, job('b', 'bun run lint', '    defaults:\n      run:\n        working-directory: web\n'))};
    expect(found(across)[0]?.detail).toContain('"lint" in web');

    const flagged = found({'ci.yml': flow(PR, job('a', 'bun run --cwd web test'), job('b', 'bun --cwd web run test'))});
    expect(flagged[0]?.detail).toContain('both call "--cwd web test"');
  });

  test('a matrix that runs one suite on several versions is no finding', () => {
    const matrix = job('unit', 'npm test', '    strategy:\n      matrix:\n        node: [20, 22]\n');
    expect(found({'ci.yml': flow(PR, matrix)})).toEqual([]);
  });

  test('suites that differ, or never run on one event, are no finding', () => {
    for (const [a, b] of [
      ['npm test', 'npm run lint'],
      ['cd a && npm test', 'cd b && npm test'],
      ['npm test -- --shard=1', 'npm test -- --shard=2'],
      ['pnpm --filter a test', 'pnpm --filter b test'],
      ['npm run build', 'npm run build'],
      ['npm ci', 'npm ci'],
    ] as const) {
      expect(found({'ci.yml': flow(PR, job('a', a), job('b', b))})).toEqual([]);
    }
    expect(found({'a.yml': flow(PR, job('a', 'npm test')), 'b.yml': flow('on: [schedule]\n', job('b', 'npm test'))})).toEqual([]);
    const exclusive = flow('on: [push, pull_request]\n', job('a', 'npm test', "    if: github.event_name == 'push'\n"), job('b', 'npm test', "    if: github.event_name == 'pull_request'\n"));
    expect(rules({'ci.yml': exclusive})).not.toContain('ci.suite-once');
  });
});

describe('through check ci', () => {
  const WORKFLOW = '.github/workflows/ci.yml';
  const text = flow(BOTH, job('a', 'npm test'), job('b', 'npm test'));

  test('a finding warns', () => {
    const out = project({[WORKFLOW]: text}).check();
    expect(out.findings).toEqual([]);
    expect(out.warnings.map(f => f.opinion)).toEqual(['ci.tested-once', 'ci.tested-once', 'ci.suite-once']);
  });

  test('a provider that ignores event filters is unmeasured, not passed', () => {
    const out = project({[WORKFLOW]: text, '.forger/ci.json': '{"provider": "gitea"}'}).check();
    expect(out.warnings).toEqual([]);
    expect(out.unmeasured).toEqual([...CI_OPINIONS]);
  });
});

describe('jobs with needs and jobs split over two files', () => {
  test('a job behind a needed job still runs on both events', () => {
    expect(rules({'ci.yml': flow(BOTH, '  pre:\n    runs-on: ubuntu-latest\n', job('gates', 'npm test', '    needs: pre\n'))})).toContain('ci.tested-once');
  });

  test('two files whose scripts differ but call the same suite are one job', () => {
    const split = {'pr.yml': flow('on: [pull_request]\n', job('gates', 'npm test')), 'main.yml': flow('on:\n  push:\n    branches: [main]\n', job('gates', 'echo hi && npm test'))};
    expect(rules(split)).toEqual(['ci.tested-once']);
  });
});
