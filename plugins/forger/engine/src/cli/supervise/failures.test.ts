import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {loadConfig} from '../../config';
import {project, removeProjects, verifyContext} from '../verify-fake.test';
import {detachSupervisor} from './detach';
import {readSupervisorEngine} from './lease';
import {tell} from './tell';

afterEach(removeProjects);

describe('supervisor failures', () => {
  test('an engine record that is not JSON reads as none', () => {
    const root = project();
    const tmp = join(root, loadConfig(root).paths.tmp);
    mkdirSync(tmp, {recursive: true});
    writeFileSync(join(tmp, 'supervisor-engine.json'), 'not json');
    expect(readSupervisorEngine(verifyContext({root}).ctx)).toBeNull();
  });

  test('an owner that cannot be told is logged, never thrown', () => {
    const c = verifyContext({
      parts: {
        stateStore: {
          readEvents: () => {
            throw new Error('unreadable');
          },
        },
      },
    });
    mkdirSync(join(c.root, loadConfig(c.root).paths.log, '..'), {recursive: true});
    tell(c.ctx, 'a', [{kind: 'halt', ticket: null, text: 'stopped'}], false);
    expect(c.err.join('\n')).toContain('supervise [a] the owner could not be told: unreadable');
  });

  test('--detach refuses when the lease cannot be read back from the process it started', async () => {
    const root = project();
    const lease = join(root, loadConfig(root).paths.tmp, 'supervisor-lease.json');
    const c = verifyContext({root, values: {repos: root, once: false, unit: false}, deps: {platform: 'darwin', spawnSession: () => (mkdirSync(lease, {recursive: true}), 0)}});
    Object.assign(c.ctx, {at: () => c.ctx});
    await detachSupervisor(c.ctx);
    expect(c.err.join('\n')).toContain('supervise --detach: the process started (pid 0) does not hold');
    expect(c.codes).toEqual([1]);
  });

  test('--detach counts a loop it cannot read back as not held', async () => {
    const root = project();
    const c = verifyContext({root, values: {repos: root}, deps: {platform: 'darwin', spawnSession: () => 0}});
    let reads = 0;
    // Readable before the start and for the log's path, unreadable while waiting for the claim.
    Object.assign(c.ctx, {
      at: () => {
        if (++reads === 2) throw new Error('gone');
        return c.ctx;
      },
    });
    await detachSupervisor(c.ctx);
    expect(c.err.join('\n')).toContain('does not hold');
  });
});
