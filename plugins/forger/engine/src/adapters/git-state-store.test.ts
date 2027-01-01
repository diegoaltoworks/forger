import {afterAll, describe, expect, test} from 'bun:test';
import {existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'fs';
import {hostname, tmpdir} from 'os';
import {join} from 'path';

import {leaseIdentity} from '../loop';
import {execCapture} from './exec';
import {gitStateStore as realGitStateStore, type GitStateOptions} from './git-state-store';
const gitStateStore = (o: Omit<GitStateOptions, 'tmpDir'>) => realGitStateStore({tmpDir: join(o.repo, '.forger', 'tmp'), ...o});


const root = mkdtempSync(join(tmpdir(), 'forger-git-state-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));

const sh = (cwd: string, cmd: string) => {
  const r = execCapture(cwd)(cmd);
  if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr}`);
  return r.stdout;
};

let n = 0;
function scene() {
  const dir = join(root, String(n++));
  sh(root, `git init --bare -q ${dir}/remote.git`);
  const clone = (name: string) => {
    const c = join(dir, name);
    sh(root, `git clone -q ${dir}/remote.git ${c} 2>/dev/null`);
    writeFileSync(join(c, 'code.txt'), 'work');
    sh(c, 'git add . && git -c user.name=t -c user.email=t@t commit -qm code');
    return c;
  };
  return {remote: `${dir}/remote.git`, clone};
}
const at = new Date('2026-01-01T00:00:00Z');
const req = (self: string, now = at) => ({self, host: 'h', ttlSeconds: 900, now});

describe('gitStateStore', () => {
  test('state and events round-trip through the remote without moving HEAD or the tree', () => {
    const s = scene();
    const a = s.clone('a');
    const b = s.clone('b');
    const headA = sh(a, 'git rev-parse HEAD');
    const store = gitStateStore({repo: a});
    expect(store.readState()).toBeNull();
    store.writeState('{"iteration":3}');
    store.appendEvent('{"e":1}', at);
    store.appendEvent('{"e":2}', at);
    store.appendEvent('{"e":3}', new Date('2026-01-02T00:00:00Z'));

    const other = gitStateStore({repo: b});
    expect(other.readState()).toBe('{"iteration":3}');
    expect(other.readEvents()).toBe('{"e":1}\n{"e":2}\n{"e":3}\n');

    expect(sh(a, 'git rev-parse HEAD')).toBe(headA);
    expect(sh(a, 'git status --porcelain')).toBe('');
    expect(sh(a, 'git rev-parse --abbrev-ref HEAD')).not.toBe('forger-state');
    expect(sh(s.remote, 'git ls-tree -r --name-only forger-state').split('\n')).toEqual([
      'events/2026-01-01.jsonl',
      'events/2026-01-02.jsonl',
      'state.json',
    ]);
  });

  test('two writers racing for the lease: exactly one wins', () => {
    const s = scene();
    const a = gitStateStore({repo: s.clone('a')});
    const b = gitStateStore({repo: s.clone('b')});
    const first = a.claimLease(req('a'));
    const second = b.claimLease(req('b'));
    expect(first).toMatchObject({ok: true, action: 'acquire'});
    expect(second).toMatchObject({ok: false, reason: 'held', holder: 'a'});
  });

  test('a lease in its own file is held apart from the engine lease', () => {
    const s = scene();
    const engine = gitStateStore({repo: s.clone('a')});
    const supervisor = gitStateStore({repo: s.clone('b'), leaseFile: 'supervisor-lease.json'});
    expect(engine.claimLease(req('engine'))).toMatchObject({ok: true, action: 'acquire'});
    expect(supervisor.claimLease(req('supervisor'))).toMatchObject({ok: true, action: 'acquire'});
    supervisor.releaseLease('supervisor');
    expect(engine.readLease()).toMatchObject({holder: 'engine'});
  });

  test('a rejected push is retried on a fresh read, up to the bound', () => {
    const s = scene();
    const hook = join(s.remote, 'hooks', 'pre-receive');
    const marker = join(s.remote, 'refused-once');
    writeFileSync(hook, `#!/bin/sh\nif [ ! -e "${marker}" ]; then touch "${marker}"; exit 1; fi\n`, {mode: 0o755});
    const a = gitStateStore({repo: s.clone('a')});
    expect(a.claimLease(req('a'))).toMatchObject({ok: true, action: 'acquire'});

    const stubborn = scene();
    writeFileSync(join(stubborn.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', {mode: 0o755});
    const b = gitStateStore({repo: stubborn.clone('b'), attempts: 3});
    expect(b.claimLease(req('b'))).toEqual({ok: false, reason: 'lost'});
  });

  test('a takeover names the previous holder; the loser of a renewal sees it', () => {
    const s = scene();
    const a = gitStateStore({repo: s.clone('a')});
    const b = gitStateStore({repo: s.clone('b')});
    a.claimLease(req('a'));
    const later = new Date('2026-01-01T01:00:00Z');
    expect(b.claimLease(req('b', later))).toMatchObject({ok: true, action: 'takeover', previousHolder: 'a'});
    expect(a.claimLease(req('a', new Date('2026-01-01T01:01:00Z')))).toMatchObject({ok: false, reason: 'held', holder: 'b'});
  });

  test('a renewal that cannot be pushed is a lost lease', () => {
    const s = scene();
    const a = gitStateStore({repo: s.clone('a'), attempts: 2});
    a.claimLease(req('a'));
    rmSync(s.remote, {recursive: true, force: true});
    expect(a.claimLease(req('a', new Date('2026-01-01T00:01:00Z')))).toEqual({ok: false, reason: 'lost'});
  });

  test('release frees the lease for the next claimant', () => {
    const s = scene();
    const a = gitStateStore({repo: s.clone('a')});
    const b = gitStateStore({repo: s.clone('b')});
    a.claimLease(req('a'));
    a.releaseLease('a');
    expect(b.claimLease(req('b'))).toMatchObject({ok: true, action: 'acquire'});
  });

  test("the state store keeps its temporary files under the state directory, not the system's temporary directory", () => {
    const s = scene();
    const a = s.clone('a');
    const tmpDir = join(a, '.forger', 'tmp');
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = join(root, 'no-such-system-tmp');
    try {
      const store = realGitStateStore({repo: a, tmpDir});
      store.writeState('{"iteration":1}');
      expect(store.readState()).toBe('{"iteration":1}');
      expect(existsSync(tmpDir)).toBe(true);
      expect(readdirSync(tmpDir)).toEqual([]);
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
  });

  test('a state store that cannot write its temporary files refuses the push and throws nothing', () => {
    const s = scene();
    const a = s.clone('a');
    const blocker = join(a, 'blocker');
    writeFileSync(blocker, 'a file where a folder is needed');
    const store = realGitStateStore({repo: a, tmpDir: join(blocker, 'tmp'), attempts: 1, identity: () => 'someone'});
    expect(store.seed({'state.json': '{}'}, 'seed')).toBe(false);
    expect(() => store.readState()).not.toThrow();
  });

  test('a lease claim whose temporary files cannot be written is lost, not an error that ends the run', () => {
    const s = scene();
    const a = s.clone('a');
    const blocker = join(a, 'blocker');
    writeFileSync(blocker, 'a file where a folder is needed');
    const store = realGitStateStore({repo: a, tmpDir: join(blocker, 'tmp'), attempts: 2});
    expect(store.claimLease(req('a'))).toEqual({ok: false, reason: 'lost'});
  });

  test('a branch name that is not plain is refused', () => {
    expect(() => gitStateStore({repo: root, branch: "x'; rm -rf /"})).toThrow();
  });
});

describe('gitStateStore refused write', () => {
  test('the message names the identity in use and the scoped identity fix', () => {
    const s = scene();
    const a = s.clone('a');
    sh(s.remote, 'printf "#!/bin/sh\\nexit 1\\n" > hooks/pre-receive && chmod +x hooks/pre-receive');
    const store = gitStateStore({repo: a, attempts: 1, identity: () => 'someone-else'});
    expect(() => store.writeState('{}')).toThrow(/identity in use is "someone-else".*scoped identity must be set/);
    expect(() => store.appendEvent('{}', at)).toThrow(/someone-else/);
  });
  test('without an injected identity the one gh reports is named, and an unreadable one is said so', () => {
    const bin = mkdtempSync(join(tmpdir(), 'forger-gh-'));
    const path = process.env.PATH;
    const withGh = (script: string, body: () => void) => {
      writeFileSync(join(bin, 'gh'), `#!/bin/sh\n${script}\n`, {mode: 0o755});
      process.env.PATH = `${bin}:${path}`;
      try {
        body();
      } finally {
        process.env.PATH = path;
      }
    };
    try {
      const s = scene();
      const a = s.clone('a');
      sh(s.remote, 'printf "#!/bin/sh\\nexit 1\\n" > hooks/pre-receive && chmod +x hooks/pre-receive');
      const store = gitStateStore({repo: a, attempts: 1});
      withGh('echo octo', () => expect(() => store.writeState('{}')).toThrow(/identity in use is "octo"/));
      withGh('exit 1', () => expect(() => store.writeState('{}')).toThrow(/could not be read/));
    } finally {
      rmSync(bin, {recursive: true, force: true});
    }
  });
  test('a file whose text cannot be written is refused, not thrown', () => {
    const s = scene();
    const a = s.clone('a');
    const store = gitStateStore({repo: a, attempts: 1, identity: () => 'someone'});
    expect(store.seed({'state.json': 5 as unknown as string}, 'seed')).toBe(false);
  });
  test('an unreadable identity is said so', () => {
    const s = scene();
    const a = s.clone('a');
    sh(s.remote, 'printf "#!/bin/sh\\nexit 1\\n" > hooks/pre-receive && chmod +x hooks/pre-receive');
    const store = gitStateStore({repo: a, attempts: 1, identity: () => null});
    expect(() => store.writeState('{}')).toThrow(/could not be read.*scoped identity/);
  });
});

describe('what the state branch says about the machine', () => {
  const everything = (remote: string) =>
    sh(remote, 'git ls-tree -r --name-only forger-state').split('\n').map(f => sh(remote, `git show forger-state:${f}`)).join('\n');

  test('a pushed lease holds no host name', () => {
    const s = scene();
    const {oldHost, ...me} = leaseIdentity('build box');
    expect(gitStateStore({repo: s.clone('a')}).claimLease({...me, oldHost, ttlSeconds: 900, now: at})).toMatchObject({ok: true});
    const pushed = everything(s.remote);
    expect(pushed).toContain('"name": "build box"');
    expect(pushed).toContain(me.host);
    expect(pushed).not.toContain(hostname());
  });

  test('a pushed event holds no home folder or user name', () => {
    const s = scene();
    const repo = s.clone('a');
    const home = '/srv/people/someone';
    const store = gitStateStore({repo, home});
    const reason = `cd ${repo}/.forger/worktrees/x; cat ${home}/.cache/y; ls ${repo}\n${home}; ls ${home}/.tool/-srv-people-someone-work`;
    store.appendEvent(JSON.stringify({reason}), at);
    store.writeState(JSON.stringify({last_error: reason}));
    store.claimLease(req('a'));
    const pushed = everything(s.remote);
    expect(pushed).not.toContain(repo);
    expect(pushed).not.toContain('someone');
    expect(JSON.parse(store.readEvents()).reason).toBe('cd .forger/worktrees/x; cat ~/.cache/y; ls .\n~; ls ~/.tool/~-work');
  });

  test('a migration seeds the branch without them as well', () => {
    const s = scene();
    const repo = s.clone('a');
    expect(gitStateStore({repo, home: '/srv/people/someone'}).seed({'state.json': `{"e":"${repo}/a /srv/people/someone/b"}`}, 'seed')).toBe(true);
    expect(everything(s.remote)).toBe('{"e":"a ~/b"}');
  });
});
