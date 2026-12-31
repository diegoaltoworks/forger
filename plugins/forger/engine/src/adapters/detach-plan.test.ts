import {describe, expect, test} from 'bun:test';

import {describeStart, engineName, parseEngineStart, planDetach, planSpawn} from './detach-plan';

const base = {sandbox: 'docker', dockerUp: true, origin: 'https://github.com/acme/widgets.git', baseBranch: 'main', image: 'registry.example/engine:1', passthrough: ['ANTHROPIC_API_KEY']};

describe('planDetach', () => {
  test('the docker sandbox starts a named container with a restart policy and no host mount of home', () => {
    const plan = planDetach(base);
    if (plan.kind !== 'container') throw new Error('expected a container');
    expect(plan.name).toBe(engineName(base.origin));
    expect(plan.name).toContain('acme-widgets');
    expect(plan.args[0]).toBe('create');
    expect(plan.args.slice(plan.args.indexOf('--restart'), plan.args.indexOf('--restart') + 2)).toEqual(['--restart', 'unless-stopped']);
    const mounts = plan.args.filter((_a, i) => plan.args[i - 1] === '--mount');
    expect(mounts.some(m => m.includes('/var/run/docker.sock'))).toBe(true);
    expect(mounts.some(m => /\/home|~|source=\/(?!var\/run\/docker\.sock)/.test(m))).toBe(false);
  });

  test('a credential goes by name, never its value', () => {
    const plan = planDetach(base);
    if (plan.kind !== 'container') throw new Error('expected a container');
    expect(plan.args).toContain('ANTHROPIC_API_KEY');
    expect(plan.args.join(' ')).not.toContain('ANTHROPIC_API_KEY=');
  });

  test('the host sandbox starts a session, with or without Docker', () => {
    expect(planDetach({...base, sandbox: 'host', dockerUp: false}).kind).toBe('session');
    expect(planDetach({...base, sandbox: 'host'}).kind).toBe('session');
  });

  test('the docker sandbox without a reachable Docker API refuses', () => {
    expect(planDetach({...base, dockerUp: false}).kind).toBe('refused');
  });

  test('the docker sandbox without an engine image refuses and names the field', () => {
    const plan = planDetach({...base, image: null});
    expect(plan.kind).toBe('refused');
    expect(plan.kind === 'refused' && plan.reason).toContain('sandbox_engine_image');
  });

  test('the docker sandbox without an origin refuses', () => {
    expect(planDetach({...base, origin: ''}).kind).toBe('refused');
  });
});

describe('engine start record', () => {
  test('round-trips and describes both modes', () => {
    const c = parseEngineStart('{"mode":"container","name":"n","image":"i"}');
    expect(describeStart(c)).toContain('container n');
    expect(describeStart(parseEngineStart('{"mode":"session","pid":7}'))).toContain('pid 7');
  });
  test('an absent or unreadable record is not started with --detach', () => {
    expect(describeStart(parseEngineStart(null))).toBe('not started with --detach');
    expect(parseEngineStart('nope')).toBeNull();
  });
});

describe('planSpawn', () => {
  const manager = (uid: number): string => `0::/user.slice/user-${uid}.slice/user@${uid}.service`;
  const facts = {platform: 'linux', uid: 1000, cgroup: `${manager(1000)}/app.slice/app-x.scope\n`, lingering: false, scopeProbe: true};
  const login = '0::/user.slice/user-1000.slice/session-3.scope\n';

  test('on Linux a caller inside the user manager detaches into a scope of its own', () => {
    expect(planSpawn(facts)).toEqual({kind: 'scope'});
    expect(planSpawn({...facts, cgroup: login, lingering: true})).toEqual({kind: 'scope'});
  });

  test('a login session with lingering off stays a session and names enable-linger', () => {
    for (const cgroup of [login, null, `${manager(1001)}/a.scope`]) {
      const plan = planSpawn({...facts, cgroup});
      expect(plan.kind === 'session' && plan.reason).toContain('loginctl enable-linger');
    }
  });

  test('without a user manager, or off Linux, the start is a session', () => {
    for (const change of [{scopeProbe: false}, {platform: 'darwin'}]) {
      const plan = planSpawn({...facts, lingering: true, ...change});
      expect(plan.kind).toBe('session');
      expect(plan.kind === 'session' && plan.reason).not.toContain('enable-linger');
    }
  });

  test('an engine start record written as a session still reads', () => {
    expect(parseEngineStart('{"mode":"session","pid":7}\n')).toEqual({mode: 'session', pid: 7});
    expect(describeStart(parseEngineStart('{"mode":"scope","pid":7,"unit":"forger-engine-ab.scope"}'))).toContain('forger-engine-ab.scope');
  });
});
