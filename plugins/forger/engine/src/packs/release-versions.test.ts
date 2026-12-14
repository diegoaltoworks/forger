import {describe, expect, test} from 'bun:test';

import {changedWithoutVersion, packDigest, type PackSnapshot} from './release-versions';

const pack = (id: string, version: string, body: string): PackSnapshot => ({
  id,
  version,
  files: new Map([
    ['pack.json', JSON.stringify({id, version, files: []})],
    ['files/a.md', body],
  ]),
});

describe('changedWithoutVersion', () => {
  test('names a pack whose file changed and whose version did not', () => {
    expect(changedWithoutVersion([pack('demo', '1.0.0', 'new')], [pack('demo', '1.0.0', 'old')])).toEqual(['demo']);
  });

  test('passes a changed pack whose version changed', () => {
    expect(changedWithoutVersion([pack('demo', '1.0.1', 'new')], [pack('demo', '1.0.0', 'old')])).toEqual([]);
  });

  test('passes an unchanged pack and a pack new since the release', () => {
    expect(changedWithoutVersion([pack('demo', '1.0.0', 'same'), pack('fresh', '1.0.0', 'x')], [pack('demo', '1.0.0', 'same')])).toEqual([]);
  });

  test('the version field is not content', () => {
    expect(packDigest(pack('demo', '1.0.0', 'a').files)).toBe(packDigest(pack('demo', '2.0.0', 'a').files));
  });
});
