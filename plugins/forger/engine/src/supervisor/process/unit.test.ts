import {describe, expect, test} from 'bun:test';

import {unitFile} from './unit';

describe('where a host reads the service definition', () => {
  test('systemd and launchd each have their file, and a container has none', () => {
    expect(unitFile('systemd')).toBe('.config/systemd/user/forger-supervisor.service');
    expect(unitFile('launchd')).toBe('Library/LaunchAgents/forger.supervisor.plist');
    expect(unitFile('container')).toBeNull();
  });
});
