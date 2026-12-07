import {describe, expect, test} from 'bun:test';

import {planDependencies, type Published} from './plan';
import {rangeFloor} from './version';

const NOW = new Date('2030-06-20T12:00:00Z');
const OLD = '2030-01-01T00:00:00Z';

function published(times: Record<string, string>, latest: string): Published {
  return {versions: Object.keys(times), time: times, latest};
}

function plan(current: string, registry: Published) {
  return planDependencies([{name: 'a', dir: '.', version: current}], new Map([['a', registry]]), 7, NOW);
}

describe('the dependency plan', () => {
  test('a release younger than the cooldown is not the target, and the newest release old enough is', () => {
    const result = plan('1.0.0', published({'1.0.0': OLD, '1.1.0': OLD, '1.2.0': '2030-06-13T12:00:00Z', '1.3.0': '2030-06-19T00:00:00Z'}, '1.3.0'));
    expect(result.bumps).toEqual([{name: 'a', target: '1.2.0', in: [{dir: '.', version: '1.0.0'}]}]);
  });

  test('a held release is listed with the day its cooldown ends', () => {
    const result = plan('1.0.0', published({'1.0.0': OLD, '1.1.0': '2030-06-18T09:00:00Z'}, '1.1.0'));
    expect(result.held).toEqual([{name: 'a', version: '1.1.0', until: '2030-06-25'}]);
    expect(result.bumps).toEqual([]);
  });

  test('a pre-release version is never the target', () => {
    const result = plan('1.0.0', published({'1.0.0': OLD, '1.1.0': OLD, '1.2.0-rc.1': OLD, '2.0.0': OLD}, '1.1.0'));
    expect(result.bumps.map(m => m.target)).toEqual(['1.1.0']);
    expect(result.majors).toEqual([]);
    expect(plan('1.0.0', published({'1.0.0': OLD, '1.2.0-rc.1': OLD}, '1.2.0-rc.1')).bumps).toEqual([]);
  });

  test('a patch or minor target is a bump and a major target is a major', () => {
    const registry = published({'1.0.0': OLD, '1.0.1': OLD, '2.0.0': OLD, '2.1.0': OLD}, '2.1.0');
    const uses = [
      {name: 'a', dir: '.', version: '2.0.0'},
      {name: 'a', dir: 'x', version: '1.0.0'},
      {name: 'a', dir: 'y', version: '1.0.1'},
    ];
    const result = planDependencies(uses, new Map([['a', registry]]), 7, NOW);
    expect(result.bumps).toEqual([{name: 'a', target: '2.1.0', in: [{dir: '.', version: '2.0.0'}]}]);
    expect(result.majors).toEqual([{name: 'a', target: '2.1.0', in: [{dir: 'x', version: '1.0.0'}, {dir: 'y', version: '1.0.1'}]}]);
    expect(plan('1.0.0', published({'1.0.1': OLD}, '1.0.1')).bumps).toHaveLength(1);
  });

  test('a dependency already at its target is in no list', () => {
    const result = plan('1.1.0', published({'1.0.0': OLD, '1.1.0': OLD}, '1.1.0'));
    expect(result).toEqual({bumps: [], majors: [], held: [], not_measured: []});
  });

  test('a package with no stable release is reported as not measured', () => {
    expect(plan('1.0.0', {versions: ['1.0.0'], time: {'1.0.0': OLD}, latest: null}).not_measured.map(n => n.what)).toEqual(['a']);
  });
});

test('the lowest version a declared range names', () => {
  const cases: [string, string | null][] = [
    ['1.2.3', '1.2.3'],
    ['^1.2', '1.2.0'],
    ['~> 2', '2.0.0'],
    ['>= 1.0.0 <2.0.0', '1.0.0'],
    ['<2.0.0 >=1.4.0', '1.4.0'],
    ['3.x || 2.x', '2.0.0'],
    ['1.0.0 - 2.0.0', '1.0.0'],
    ['^2.0.0-beta.1', '2.0.0-beta.1'],
    ['*', null],
    ['latest', null],
    ['<2', null],
  ];
  for (const [range, floor] of cases) expect([range, rangeFloor(range)]).toEqual([range, floor]);
});
