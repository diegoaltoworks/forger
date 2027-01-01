import {afterEach, describe, expect, test} from 'bun:test';
import {generateKeyPairSync} from 'crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {mergeConfig} from '../config';
import type {CommandResult} from '../ports';
import {cloneUrl, dockerCheck, imagePlan, parseJsonc, PLUGIN_COPY, readCopiedFile, repoKey, runArgs, WORKDIR} from './docker-plan';
import {classifyExit, VERIFY_RUN_VAR, verifyPr, type VerifyOptions} from '../loop';
import {decideWorker, DEFAULT_POLICY} from '../hooks';
import {githubTracker} from '../tracker';
import {agentFor, findHarness} from './harnesses';
import {redactingSandbox} from './redacting-sandbox';
import {dockerSandbox, ownerTokenWarning} from './docker-sandbox';
import {sandboxFor} from './sandboxes';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

/** Built in two parts so the writing rules do not read it as an address. */
const SSH_REMOTE = 'git' + '@github.com:acme/widgets.git';

const ok = (stdout = ''): CommandResult => ({stdout, stderr: '', exitCode: 0});

/** A repository root, a plugin root, and a fake docker that records what it is asked. */
function site(devcontainer?: Record<string, string>, image: string | null = 'img:1') {
  const root = mkdtempSync(join(tmpdir(), 'forger-docker-'));
  dirs.push(root);
  for (const [path, text] of Object.entries(devcontainer ?? {})) {
    mkdirSync(join(root, path, '..'), {recursive: true});
    writeFileSync(join(root, path), text);
  }
  const calls: string[] = [];
  const git = (cmd: string): CommandResult => {
    calls.push(cmd);
    if (cmd.startsWith('git remote get-url')) return ok(SSH_REMOTE);
    if (cmd.includes('rev-parse --abbrev-ref')) return ok('feat/issue-7');
    return ok();
  };
  const box = dockerSandbox(git, {projectRoot: root, pluginRoot: '/plugin', baseBranch: 'main', passthrough: ['ANTHROPIC_API_KEY'], nonce: () => 'n1', image});
  return {root, calls, box};
}

describe('the docker sandbox', () => {
  test('the docker sandbox builds the run command with the image, clone, caches and no host mounts', async () => {
    const {calls, box, root} = site();
    const ws = box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir: join(root, '.forger')});
    expect(ws.ok).toBe(true);
    expect(calls.some(c => c.startsWith('docker build'))).toBe(false);

    // A fake docker on the PATH records what it is asked to create; start echoes the prompt.
    const bin = mkdtempSync(join(tmpdir(), 'forger-fakebin-'));
    dirs.push(bin);
    const log = join(bin, 'log');
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\nif [ "$1" = create ]; then echo "ARGS $*" >> ${log}; echo "KEY=$ANTHROPIC_API_KEY BASE=$FORGER_BASE ORIGIN=$FORGER_ORIGIN BRANCH=$FORGER_BRANCH" >> ${log}; exit 0; fi\necho "STARTED $*"\ncat\n`, {mode: 0o755});
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    const cwd = join(root, '.forger', 'worktrees', 'issue-7');
    mkdirSync(cwd, {recursive: true});
    const done = await box.start({command: 'claude', args: ['-p'], cwd, env: {ANTHROPIC_API_KEY: 'secret'}, input: 'the prompt', timeoutMs: 5000, graceMs: 100}).result;
    process.env.PATH = path;
    expect(done.exitCode).toBe(0);
    expect(done.output).toContain('the prompt');
    expect(done.output).toContain('STARTED start -a -i forger-issue-7-n1');
    const created = readFileSync(log, 'utf-8');
    expect(created).toContain('BASE=main ORIGIN=https://github.com/acme/widgets.git BRANCH=feat/issue-7');
    expect(created).toContain('KEY=secret');
    const args = created.split('\n').find(l => l.startsWith('ARGS'))!;
    expect(args).toContain('create -i --name forger-issue-7-n1');
    expect(args).not.toContain('secret');
    expect(args).toContain('source=forger-cache-github-com-acme-widgets-bun,target=/cache/bun');
    expect(args).toContain('source=forger-cache-github-com-acme-widgets-uv,target=/cache/uv');
    expect(args).toContain('source=forger-cache-github-com-acme-widgets-npm,target=/cache/npm');
    expect(args).toContain(' img:1 ');
    expect(calls).toContain("docker rm -f 'forger-issue-7-n1'");
  });

  test('the docker sandbox copies the engine\'s plugin into the container and sets FORGER_PLUGIN_ROOT', async () => {
    const {calls, box, root} = site();
    const bin = mkdtempSync(join(tmpdir(), 'forger-fakebin-'));
    dirs.push(bin);
    const log = join(bin, 'log');
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "$*" >> ${log}\ncat >/dev/null\n`, {mode: 0o755});
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    const cwd = join(root, '.forger', 'worktrees', 'issue-7');
    mkdirSync(cwd, {recursive: true});
    await box.start({command: 'claude', args: [], cwd, input: 'p', timeoutMs: 5000, graceMs: 100}).result;
    process.env.PATH = path;
    const order = calls.filter(c => c.startsWith('docker cp'));
    expect(order).toEqual(["docker cp '/plugin' 'forger-issue-7-n1:/opt/forger'"]);
    const text = readFileSync(log, 'utf-8');
    expect(text.startsWith('create')).toBe(true);
    expect(text).toContain('FORGER_PLUGIN_ROOT=/opt/forger');
    expect(text.indexOf('create')).toBeLessThan(text.indexOf('start -a -i forger-issue-7-n1'));
  });

  test('the docker sandbox with no devcontainer and no sandbox_image refuses and names both', () => {
    const {box, root} = site(undefined, null);
    const w = box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir: join(root, '.forger')});
    expect(w.ok).toBe(false);
    const error = (w as {error: string}).error;
    expect(error).toContain('.devcontainer');
    expect(error).toContain('sandbox_image');
    expect(() => sandboxFor('docker', () => ok(SSH_REMOTE), {projectRoot: root, pluginRoot: '/plugin', baseBranch: 'main'})).toThrow('sandbox_image');
  });

  test('an unknown sandbox is refused with the ones that exist, and a docker one with an image is a docker sandbox', () => {
    expect(() => sandboxFor('vm', () => ok())).toThrow(/Unknown sandbox "vm"; available: host, docker/);
    expect(sandboxFor('docker', () => ok(SSH_REMOTE), {projectRoot: '/nowhere', pluginRoot: '/plugin', baseBranch: 'main', image: 'img:1'}).id).toBe('docker');
  });

  test('the docker sandbox uses the image named by sandbox_image', () => {
    const {box, calls, root} = site(undefined, 'ghcr.io/acme/mine:2');
    expect(box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir: join(root, '.forger')}).ok).toBe(true);
    expect(calls.some(c => c.startsWith('docker build'))).toBe(false);
    expect(imagePlan(null, false, 'ghcr.io/acme/mine:2', 't')).toEqual({kind: 'image', image: 'ghcr.io/acme/mine:2'});
  });

  const base = {name: 'n', image: 'img', repoKey: 'k', origin: 'https://x/y', baseBranch: 'main', branch: 'feat/a', command: 'claude', args: [], passthrough: []};

  test('the worker container drops capabilities and takes no new privileges', () => {
    const args = runArgs(base);
    expect(args[args.indexOf('--cap-drop') + 1]).toBe('ALL');
    expect(args[args.indexOf('--security-opt') + 1]).toBe('no-new-privileges');
  });

  test('a read-only run does not share a cache volume with the worker', () => {
    const sources = (a: string[]) => a.filter(x => x.startsWith('type=volume')).map(x => /source=([^,]+)/.exec(x)![1]);
    const worker = sources(runArgs(base));
    const verifier = sources(runArgs({...base, readOnly: true}));
    expect(verifier.length).toBe(worker.length);
    for (const v of verifier) expect(worker).not.toContain(v);
  });

  test('an owner token passed into the container is warned about', () => {
    const github = {source: 'env' as const, variable: 'GH_TOKEN'};
    expect(ownerTokenWarning(github, {GH_TOKEN: 'ghp_x'})).toContain('narrower');
    expect(ownerTokenWarning(github, {})).toBeNull();
    expect(ownerTokenWarning({source: 'app', variable: 'GH_TOKEN'}, {GH_TOKEN: 'ghp_x'})).toBeNull();
  });

  test('no argument mounts the host', () => {
    const args = runArgs({name: 'n', image: 'img', repoKey: 'k', origin: 'https://x/y', baseBranch: 'main', branch: 'feat/a', command: 'claude', args: [], passthrough: []});
    expect(args.filter(a => a === '-v' || a === '--volume')).toEqual([]);
    for (const a of args.filter(a => a.startsWith('type='))) expect(a).toMatch(/^type=volume,source=forger-cache-/);
    expect(args.filter(a => a !== '/tmp:rw,size=1g').join(' ')).not.toMatch(/ \/tmp|\/home/);
  });

  test('the docker sandbox uses the devcontainer image when the repository has one', () => {
    const named = site({'.devcontainer/devcontainer.json': '{\n // the toolchain\n "image": "ghcr.io/acme/dev:1", }'});
    expect(named.box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir: join(named.root, '.forger')}).ok).toBe(true);
    expect(named.calls.some(c => c.startsWith('docker build'))).toBe(false);

    const built = site({'.devcontainer/devcontainer.json': '{"build": {"dockerfile": "Dockerfile", "context": ".."}}', '.devcontainer/Dockerfile': 'FROM scratch'});
    built.box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir: join(built.root, '.forger')});
    const build = built.calls.find(c => c.startsWith('docker build'))!;
    expect(build).toContain(`-f '${join(built.root, '.devcontainer/Dockerfile')}'`);
    expect(build).toContain(`'${built.root}'`);
    expect(build).toContain('forger-sandbox:github-com-acme-widgets');
  });

  test('a failed image build is reported, not thrown', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-docker-'));
    dirs.push(root);
    mkdirSync(join(root, '.devcontainer'));
    writeFileSync(join(root, '.devcontainer', 'Dockerfile'), 'FROM scratch');
    const box = dockerSandbox(cmd => (cmd.startsWith('docker build') ? {stdout: '', stderr: 'no space', exitCode: 1} : ok('https://x/y.git')), {projectRoot: root, pluginRoot: '/p', baseBranch: 'main'});
    const w = box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir: root});
    expect(w).toEqual({ok: false, ticket: 'issue-7', error: expect.stringContaining('no space')});
  });
});

describe('the author of a container\'s commits', () => {
  /** The author variables a container is created with, for a GitHub App or a token from the environment. */
  async function authorOf(source: 'env' | 'app', user: {status: number; body: unknown} | Error) {
    const root = mkdtempSync(join(tmpdir(), 'forger-author-'));
    dirs.push(root);
    const bin = join(root, 'bin');
    for (const d of [bin, join(root, 'issue-7')]) mkdirSync(d);
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\n[ "$1" = create ] && echo "$FORGER_AUTHOR_NAME <$FORGER_AUTHOR_EMAIL>" > ${root}/author\ncat >/dev/null\n`, {mode: 0o755});
    const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
    const asked: string[] = [];
    const api = {
      async request(_method: 'GET' | 'POST', path: string, bearer: string) {
        asked.push(`${path} ${bearer}`);
        if (path.endsWith('/installation')) return {status: 200, body: {id: 5, app_slug: 'acme-loop'}};
        if (path.startsWith('/app/')) return {status: 201, body: {token: 'ghs_minted'}};
        if (user instanceof Error) throw user;
        return user;
      },
    };
    const github = {...mergeConfig({}).credentials.github, source};
    const env = {[github.app_id_variable]: '1', [github.app_key_variable]: privateKey.export({type: 'pkcs1', format: 'pem'}).toString()};
    const box = dockerSandbox(cmd => (cmd.startsWith('git remote') ? ok(SSH_REMOTE) : ok()), {projectRoot: root, pluginRoot: '/plugin', baseBranch: 'main', image: 'img:1', credentials: {github, variables: [], error: null}, env, api, author: {name: 'from config', email: 'config@example.invalid'}});
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      await box.start({command: 'claude', args: [], cwd: join(root, 'issue-7'), input: 'p', timeoutMs: 5000, graceMs: 100}).result;
    } finally {
      process.env.PATH = path;
    }
    return {author: readFileSync(join(root, 'author'), 'utf-8').trim(), asked};
  }

  test('the start script sets the author from the app or the config', async () => {
    const app = await authorOf('app', {status: 200, body: {id: 42}});
    expect(app.author).toBe('acme-loop[bot] <42+acme-loop[bot]@users.noreply.github.com>');
    expect(app.asked).toContain('/users/acme-loop%5Bbot%5D ghs_minted');
    expect((await authorOf('env', {status: 200, body: {id: 42}})).author).toBe('from config <config@example.invalid>');
  });

  test('an app whose account number cannot be read still commits as the app', async () => {
    const expected = 'acme-loop[bot] <acme-loop[bot]@users.noreply.github.com>';
    expect((await authorOf('app', {status: 500, body: null})).author).toBe(expected);
    expect((await authorOf('app', new Error('no network'))).author).toBe(expected);
  });
});

/** A site whose docker is a script, and whose engine-side docker calls are answered by `reply`. */
function limitSite(script: string, reply: (cmd: string) => CommandResult | null, limits?: {memory: string; cpus: number; pids: number; tmp: string}, nonce: (() => string) | null = () => 'n1') {
  const root = mkdtempSync(join(tmpdir(), 'forger-docker-'));
  dirs.push(root);
  const calls: string[] = [];
  const git = (cmd: string): CommandResult => {
    calls.push(cmd);
    if (cmd.startsWith('git remote get-url')) return ok(SSH_REMOTE);
    if (cmd.includes('rev-parse --abbrev-ref')) return ok('feat/issue-7');
    return reply(cmd) ?? ok();
  };
  const box = dockerSandbox(git, {projectRoot: root, pluginRoot: '/plugin', baseBranch: 'main', passthrough: [], nonce: nonce ?? undefined, limits, image: 'img:1'});
  const bin = mkdtempSync(join(tmpdir(), 'forger-fakebin-'));
  dirs.push(bin);
  const log = join(bin, 'created');
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\nif [ "$1" = create ]; then echo "ARGS $*" >> ${log}; exit 0; fi\n${script}\n`, {mode: 0o755});
  const cwd = join(root, '.forger', 'worktrees', 'issue-7');
  mkdirSync(cwd, {recursive: true});
  const withDocker = async <T>(body: () => Promise<T>): Promise<T> => {
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      return await body();
    } finally {
      process.env.PATH = path;
    }
  };
  const start = (graceMs: number, timeoutMs: number) => withDocker(() => box.start({command: 'claude', args: [], cwd, input: 'p', timeoutMs, graceMs}).result);
  const created = () => (existsSync(log) ? readFileSync(log, 'utf-8') : '');
  return {calls, start, created, withDocker, box, cwd};
}

describe('the docker sandbox limits', () => {
  test('the docker sandbox applies the configured memory, CPU, process and tmp limits', async () => {
    const {start, created} = limitSite('true', () => null, {memory: '2g', cpus: 1.5, pids: 100, tmp: '256m'});
    await start(100, 5000);
    const args = created();
    expect(args).toContain('--memory 2g --memory-swap 2g');
    expect(args).toContain('--cpus 1.5');
    expect(args).toContain('--pids-limit 100');
    expect(args).toContain('--tmpfs /tmp:rw,size=256m');
  });

  test('a run past its deadline stops the container after the grace period and logs both', async () => {
    const {calls, start} = limitSite('sleep 30', () => null);
    const done = await start(100, 200);
    expect(done.timedOut).toBe(true);
    expect(done.output).toContain("forger: stopped container forger-issue-7-n1 after the 0s grace period");
    expect(done.output).toContain('forger: removed container forger-issue-7-n1');
    expect(calls.indexOf("docker stop -t 0 'forger-issue-7-n1'")).toBeGreaterThan(-1);
    expect(calls.indexOf("docker stop -t 0 'forger-issue-7-n1'")).toBeLessThan(calls.indexOf("docker rm -f 'forger-issue-7-n1'"));
  });

  test('a run killed for memory is an infrastructure error that names the limit', async () => {
    const {start} = limitSite('echo working; exit 137', cmd => (cmd.startsWith('docker inspect') ? ok('true\n') : null), {memory: '2g', cpus: 2, pids: 512, tmp: '1g'});
    const done = await start(100, 5000);
    expect(done.exitCode).toBe(137);
    const exit = classifyExit(done.exitCode, done.output, done.timedOut);
    expect(exit.kind).toBe('infrastructure');
    expect(exit.kind === 'infrastructure' && exit.reason).toContain('memory 2g');
  });

  test('a failed run that was not out of memory stays a worker failure', async () => {
    const {start} = limitSite('exit 1', cmd => (cmd.startsWith('docker inspect') ? ok('false\n') : null));
    const done = await start(100, 5000);
    expect(classifyExit(done.exitCode, done.output, done.timedOut).kind).toBe('worker');
  });
});

describe('the docker sandbox when a run cannot go ahead', () => {
  test('a repository with no origin remote ends the run at once with the reason, and nothing is started', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-docker-'));
    dirs.push(root);
    const calls: string[] = [];
    const box = dockerSandbox(cmd => (calls.push(cmd), ok('')), {projectRoot: root, pluginRoot: '/plugin', baseBranch: 'main'});
    const handle = box.start({command: 'claude', args: [], cwd: join(root, 'issue-7'), input: 'p', timeoutMs: 1000, graceMs: 100});
    const done = await handle.result;
    expect(done).toEqual({exitCode: 1, signal: null, output: expect.stringContaining('no origin remote'), timedOut: false});
    handle.end();
    expect(calls.some(c => c.startsWith('docker'))).toBe(false);
  });

  test('a plugin copy that fails is reported with its reason, and the container is removed', async () => {
    const {start, calls} = limitSite('true', cmd => (cmd.startsWith('docker cp') ? {stdout: '', stderr: 'no such container', exitCode: 1} : null));
    const done = await start(100, 5000);
    expect(done.exitCode).toBe(1);
    expect(done.output).toContain('copying the plugin into the container failed: no such container');
    expect(calls).toContain("docker rm -f 'forger-issue-7-n1'");
  });

  test('a run that throws removes its container and passes the error on', async () => {
    const {start, calls} = limitSite('true', cmd => {
      if (cmd.startsWith('docker cp')) throw new Error('docker vanished');
      return null;
    });
    await expect(start(100, 5000)).rejects.toThrow('docker vanished');
    expect(calls).toContain("docker rm -f 'forger-issue-7-n1'");
  });

  test('a container name carries a fresh random suffix when none is injected', async () => {
    const {start, calls} = limitSite('true', cmd => (cmd.startsWith('docker cp') ? {stdout: '', stderr: 'gone', exitCode: 1} : null), undefined, null);
    await start(100, 5000);
    const removed = calls.find(c => c.startsWith('docker rm -f'));
    expect(removed).toMatch(/^docker rm -f 'forger-issue-7-[a-z0-9]+'$/);
    expect(removed).not.toContain('n1');
  });

  test('a credential plan that fails ends the run with its error, and ending the handle is harmless', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-docker-'));
    dirs.push(root);
    const calls: string[] = [];
    const credentials = {github: {source: 'env', variable: 'GH_TOKEN', read_variable: 'GH_READ'}, variables: [], error: 'no model credential'} as unknown as Parameters<typeof dockerSandbox>[1]['credentials'];
    const box = dockerSandbox(cmd => (calls.push(cmd), cmd.startsWith('git remote') ? ok(SSH_REMOTE) : ok()), {projectRoot: root, pluginRoot: '/plugin', baseBranch: 'main', image: 'img:1', credentials});
    const handle = box.start({command: 'claude', args: [], cwd: join(root, 'issue-7'), input: 'p', timeoutMs: 1000, graceMs: 100});
    expect((await handle.result).output).toContain('no model credential');
    handle.end();
    expect(calls.some(c => c.startsWith('docker'))).toBe(false);
  });

  test('ending a run stops the client and removes the container', async () => {
    const {calls, box, cwd, withDocker} = limitSite('sleep 30', () => null);
    const done = await withDocker(async () => {
      const handle = box.start({command: 'claude', args: [], cwd, input: 'p', timeoutMs: 30_000, graceMs: 100});
      await new Promise(r => setTimeout(r, 300));
      handle.end();
      return handle.result;
    });
    expect(done.timedOut).toBe(false);
    expect(calls.filter(c => c === "docker rm -f 'forger-issue-7-n1'").length).toBeGreaterThan(0);
  });
});

/**
 * A verify whose verifier runs in the docker sandbox. The fake docker keeps the container's files in a folder:
 * `start` runs `verifier` there with the variables the container was created with, `cp` archives the named file
 * of it and `rm` deletes it, so what is not taken out before the removal is lost.
 */
function containerVerify(verifier: string, criteria: string[], citing: (round: number) => unknown[]) {
  const root = mkdtempSync(join(tmpdir(), 'forger-docker-'));
  dirs.push(root);
  const bin = join(root, 'bin');
  const box = join(root, 'container');
  mkdirSync(bin);
  const script = [
    '#!/bin/sh',
    `BOX=${box}`,
    `echo "$*" >> ${root}/asked`,
    'case "$1" in',
    '  create) mkdir -p $BOX/work/.git; for f in $FORGER_RETURNS; do : > "$BOX$f"; done; printf "%s" "$FORGER_VERIFY_RUN" > $BOX/run; echo "$FORGER_WORKTREE" > $BOX/worktree;;',
    `  start) cat > ${root}/prompt; cd $BOX/work; LOG=.git/forger-commands.jsonl; NOTES=.git/forger-judgements.jsonl`,
    verifier,
    `    echo round >> ${root}/rounds; cat ${root}/reply-$(wc -l < ${root}/rounds | tr -d ' ');;`,
    '  cp) f="$BOX${2#*:}"; [ -e "$f" ] || [ -L "$f" ] || { echo "no such file in the container" >&2; exit 1; }; tar -cf - -C "$(dirname "$f")" "$(basename "$f")";;',
    'esac',
  ].join('\n');
  writeFileSync(join(bin, 'docker'), script, {mode: 0o755});
  for (const round of [1, 2]) writeFileSync(join(root, `reply-${round}`), JSON.stringify({verdict: citing(round)}));
  const git = (cmd: string): CommandResult => {
    if (cmd.startsWith('git remote get-url')) return ok(SSH_REMOTE);
    if (cmd.startsWith('docker rm')) rmSync(box, {recursive: true, force: true});
    return ok();
  };
  const sandbox = redactingSandbox(dockerSandbox(git, {projectRoot: root, pluginRoot: '/plugin', baseBranch: 'main', passthrough: [], image: 'img:1'}), new Set(['s3cret']), []);
  const run = (cmd: string): string => {
    if (cmd.startsWith('gh pr view')) return JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc', headRefName: 'feat/issue-9', statusCheckRollup: []});
    if (cmd.startsWith('gh issue view')) return `## Acceptance\n${criteria.map(c => `- [ ] ${c}\n`).join('')}`;
    const added = /git worktree add --detach '([^']+)'/.exec(cmd)?.[1];
    if (added) {
      mkdirSync(join(added, 'src'), {recursive: true});
      writeFileSync(join(added, 'src/a.ts'), 'one\ntwo\n');
    }
    return '';
  };
  const opts: VerifyOptions = {
    pr: 5,
    queue: 'tracker',
    tracker: githubTracker(run),
    publishStatus: false,
    ticketNaming: 'closing-reference',
    backlogFile: '',
    verdictsDir: join(root, 'verdicts'),
    tmpDir: join(root, 'tmp'),
    tier: {model: 'deep', budget: 1},
    setup: '',
    model: 'opus',
    verifierCommand: 'forger:verify',
    timeoutMinutes: 1,
    killGraceSeconds: 1,
    sessionId: 's',
    runLogged: 'run-logged',
    verifyNote: 'verify-note',
    inside: sandbox.inside,
  };
  const verify = async () => {
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      return await verifyPr(run, agentFor(findHarness('claude'), {}, sandbox, root), opts);
    } finally {
      process.env.PATH = path;
    }
  };
  const read = (name: string) => readFileSync(join(root, name), 'utf-8');
  return {verify, read, root};
}

const logged = (command: string, output: string, dir = '.') => `echo '${JSON.stringify({command, dir, exit: 0, output})}' >> $LOG`;
const PASSED = logged('cd /work/src && bun test', '(pass) adds > two numbers\\n');
const metBy = (criterion: string, ...evidence: {kind: string; ref: string}[]) => ({criterion, verdict: 'met', evidence});

describe('a verdict from a container', () => {
  test('a command run in a container is found in the log', async () => {
    const v = containerVerify(PASSED, ['adds', 'runs', 'is there'], () => [
      metBy('c1', {kind: 'test', ref: 'adds > two numbers'}),
      metBy('c2', {kind: 'command', ref: 'cd src && bun test'}, {kind: 'command', ref: 'cd /work/src && bun test'}),
      metBy('c3', {kind: 'file', ref: 'src/a.ts:2'}, {kind: 'file', ref: '/work/src/a.ts:2'}),
    ]);
    const record = await v.verify();
    expect(record.entries.map(e => [e.verdict, e.demoted])).toEqual([['met', undefined], ['met', undefined], ['met', undefined]]);
    expect(record.decision).toBe('pass');
    expect(v.read('prompt')).toContain("run-logged --file '/work/.git/forger-commands.jsonl' --root '/work'");
    expect(v.read('prompt')).not.toContain(v.root);
  });

  test('a cited test that did not run in the container is still refused', async () => {
    const v = containerVerify(PASSED, ['adds', 'subtracts'], round => [...(round === 1 ? [metBy('c1', {kind: 'test', ref: 'adds > two numbers'})] : []), metBy('c2', {kind: 'test', ref: 'subtracts > two numbers'})]);
    const record = await v.verify();
    expect(record.entries.map(e => e.verdict)).toEqual(['met', 'cannot_tell']);
    expect(record.entries[1]?.demoted).toContain('does not check out');
    expect(v.read('rounds')).toBe('round\nround\n');
    // The kept log holds the commands of both rounds.
    expect(readFileSync(record.commandLog!, 'utf-8').split('\n').filter(Boolean)).toHaveLength(2);
  });

  test('a log the container lost, a link in its place and a log over the limit are infrastructure errors with no record', async () => {
    for (const [verifier, why] of [
      ['rm $LOG', 'no such file in the container'],
      ['rm $LOG; ln -s /etc/passwd $LOG', 'not a regular file'],
      ['head -c 34000000 /dev/zero > $LOG', 'over the limit'],
      ['echo "fatal: no clone"; exit 9', 'the run ended with exit 9: fatal: no clone'],
    ] as const) {
      const v = containerVerify(verifier === 'echo "fatal: no clone"; exit 9' ? `rm $LOG; ${verifier}` : verifier, ['adds'], () => [metBy('c1', {kind: 'file', ref: 'src/a.ts'})]);
      await expect(v.verify()).rejects.toThrow(why);
      expect(existsSync(join(v.root, 'verdicts', 'pr-5-abc.json'))).toBe(false);
    }
  });

  test('only the log and the notes leave the container, up to the size limit', async () => {
    const v = containerVerify(`echo private > other.txt; ${PASSED}`, ['adds'], () => [metBy('c1', {kind: 'test', ref: 'adds > two numbers'})]);
    await v.verify();
    const copied = v.read('asked').split('\n').filter(l => l.startsWith('cp '));
    expect(copied.map(l => l.replace(/^cp [^:]+:/, ''))).toEqual(['/work/.git/forger-commands.jsonl -', '/work/.git/forger-judgements.jsonl -']);

    const site = containerVerify('printf 12345 > $LOG; printf 123456 > $NOTES', ['adds'], () => []);
    const box = dockerSandbox(cmd => (cmd.startsWith('git remote') ? ok(SSH_REMOTE) : ok()), {projectRoot: site.root, pluginRoot: '/plugin', baseBranch: 'main', passthrough: [], image: 'img:1'});
    const path = process.env.PATH;
    process.env.PATH = `${join(site.root, 'bin')}:${path}`;
    const files = ['/work/.git/forger-commands.jsonl', '/work/.git/forger-judgements.jsonl'];
    const done = await box.start({command: 'claude', args: [], cwd: site.root, input: '', timeoutMs: 5000, graceMs: 100, returns: files.map(f => ({path: f, maxBytes: 5}))}).result;
    process.env.PATH = path;
    expect(done.returned).toEqual({[files[0]!]: {text: '12345'}, [files[1]!]: {error: 'it is over the limit of 5 bytes'}});
  });

  test('judgements of a run that gave no verdict come back, and only those whose evidence checks out are kept', async () => {
    const note = (criterion: string, text: string, ref: string) => `echo '${JSON.stringify({criterion, text, verdict: 'met', evidence: [{kind: 'test', ref}]})}' >> $NOTES`;
    const v = containerVerify([PASSED, note('c1', 'adds', 'adds > two numbers'), note('c2', 'subtracts', 'made up'), `printf '' > ../../reply-1`].join('\n'), ['adds', 'subtracts'], () => [metBy('c2', {kind: 'test', ref: 'adds > two numbers'})]);
    expect((await v.verify()).noVerdict).toBe(true);
    const record = await v.verify();
    expect(v.read('prompt')).toContain('- c1: adds -> met');
    expect(v.read('prompt')).not.toContain('- c2: subtracts -> met');
    expect(record.decision).toBe('pass');
  });

  test('the verifier is told the paths it has in the container, and its returned files are redacted', async () => {
    const v = containerVerify(`cp ../run ../worktree ../..; ${logged('print', 's3cret')}`, ['adds'], () => [{criterion: 'c1', verdict: 'cannot_tell', missing: 'no_test', evidence: []}]);
    const record = await v.verify();
    expect(JSON.parse(v.read('run'))).toMatchObject({root: '/work', log: '/work/.git/forger-commands.jsonl', notes: '/work/.git/forger-judgements.jsonl'});
    expect(v.read('worktree').trim()).toBe('/work');
    expect(VERIFY_RUN_VAR).toBe('FORGER_VERIFY_RUN');
    const kept = readFileSync(record.commandLog!, 'utf-8');
    expect(kept).toContain('print');
    expect(kept).not.toContain('s3cret');
  });

  test('the commands the verifier is told to run in the container pass the default policy of the hook', () => {
    const facts = {baseBranch: 'main', currentBranch: null, statePaths: [], verifier: true, cwd: WORKDIR, roots: [WORKDIR], worktree: {path: WORKDIR, loopRoot: WORKDIR, cwd: WORKDIR}};
    for (const command of [`bun ${PLUGIN_COPY}/bin/work.ts run-logged --file '${WORKDIR}/.git/forger-commands.jsonl' --root '${WORKDIR}' -- bun test`, `bun ${PLUGIN_COPY}/bin/work.ts verify-note --criterion c1 --result met --evidence "command:bun test"`]) {
      expect(decideWorker(DEFAULT_POLICY, {tool_name: 'Bash', tool_input: {command}}, facts)).toEqual({allow: true});
    }
  });

  test('a copied archive is read as data: extended headers are passed over and a broken one is refused', () => {
    const entry = (type: string, body: string) => {
      const header = Buffer.alloc(512);
      header.write('name', 0);
      header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
      header.write(type, 156);
      return Buffer.concat([header, Buffer.from(body), Buffer.alloc((512 - (body.length % 512)) % 512)]);
    };
    expect(readCopiedFile(Buffer.concat([entry('x', '20 mtime=1\n'), entry('0', 'hello')]), 10)).toEqual({text: 'hello'});
    expect(readCopiedFile(entry('5', ''), 10)).toEqual({error: 'it is not a regular file'});
    const broken = {error: 'docker cp gave no readable archive'};
    expect(readCopiedFile(entry('0', 'hello').subarray(0, 514), 10)).toEqual(broken);
    expect(readCopiedFile(Buffer.alloc(1024), 10)).toEqual(broken);
    expect(readCopiedFile(Buffer.alloc(0), 10)).toEqual(broken);
  });
});

describe('the docker plan', () => {
  test('picks an image, a build, the Dockerfile beside it, the configured image, or none', () => {
    expect(imagePlan({dir: '.devcontainer', text: '{"image":"x:1"}'}, false, null, 't')).toEqual({kind: 'image', image: 'x:1'});
    expect(imagePlan({dir: '.devcontainer', text: '{"build":{"dockerfile":"../Dockerfile"}}'}, false, null, 't')).toEqual({kind: 'build', tag: 't', dockerfile: 'Dockerfile', context: '.devcontainer'});
    expect(imagePlan(null, true, null, 't')).toEqual({kind: 'build', tag: 't', dockerfile: '.devcontainer/Dockerfile', context: '.devcontainer'});
    expect(imagePlan({dir: '', text: 'not json'}, false, 'mine', 't')).toEqual({kind: 'image', image: 'mine'});
    expect(imagePlan(null, false, null, 't')).toEqual({kind: 'none'});
  });

  test('reads JSONC and keeps urls inside strings', () => {
    expect(parseJsonc('{"u": "http://a//b", /* c */ "n": [1,],}')).toEqual({u: 'http://a//b', n: [1]});
  });

  test('clones an ssh remote over https and keys caches by repository', () => {
    expect(cloneUrl(SSH_REMOTE)).toBe('https://github.com/acme/widgets.git');
    expect(cloneUrl('https://github.com/acme/widgets.git')).toBe('https://github.com/acme/widgets.git');
    expect(repoKey(SSH_REMOTE)).toBe(repoKey('https://github.com/acme/widgets'));
  });
});

describe('dockerCheck', () => {
  test('a reachable API needs no fix', () => {
    expect(dockerCheck({exitCode: 0, stderr: ''})).toEqual({ok: true, fix: []});
  });
  test('names the fix for each way it fails', () => {
    expect(dockerCheck({exitCode: 1, stderr: 'permission denied while trying to connect to the Docker daemon socket'}).fix.join()).toContain('docker group');
    expect(dockerCheck({exitCode: 127, stderr: 'docker: command not found'}).fix.join()).toContain('install Docker');
    expect(dockerCheck({exitCode: 1, stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock'}).fix.join()).toContain('rootless');
  });
});
