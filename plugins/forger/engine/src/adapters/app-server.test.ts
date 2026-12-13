import {describe, expect, test} from 'bun:test';
import {tmpdir} from 'os';
import {join} from 'path';

import {UiInfrastructureError} from '../ports';
import {shellAppServer} from './app-server';

describe('the shell app server', () => {
  test('an app that cannot be started is reported with the reason, not waited on', async () => {
    const server = shellAppServer(join(tmpdir(), 'forger-no-such-dir'));
    await server.start('true');
    const error = await server.waitReady('http://127.0.0.1:9/', 5000).catch(e => e);
    expect(error).toBeInstanceOf(UiInfrastructureError);
    expect((error as UiInfrastructureError).category).toBe('app-not-ready');
    expect((error as Error).message).toContain('the app exited (code 1)');
    expect((error as Error).message).toContain('Error:');
    await server.stop();
  });

  test('an app that ignores the stop signal is killed when the grace period ends', async () => {
    const server = shellAppServer(tmpdir());
    await server.start("trap '' TERM; while :; do sleep 0.1; done");
    await new Promise(r => setTimeout(r, 300));
    const started = Date.now();
    await server.stop();
    expect(Date.now() - started).toBeGreaterThanOrEqual(2000);
    expect(Date.now() - started).toBeLessThan(8000);
  });

  test('an app that exits before it answers is reported with its output', async () => {
    const server = shellAppServer(tmpdir());
    await server.start('echo booting; exit 4');
    const error = await server.waitReady('http://127.0.0.1:9/', 5000).catch(e => e);
    expect((error as Error).message).toContain('code 4');
    expect((error as Error).message).toContain('booting');
    await server.stop();
  });
});
