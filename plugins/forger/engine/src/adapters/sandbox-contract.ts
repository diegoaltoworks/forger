/**
 * The image contract of the `docker` sandbox: what an image must provide for a
 * worker to run in it. The items and their fixes are data; `check sandbox` runs
 * each probe in the image and prints one line per item.
 */

import {DEFAULT_AUTHOR} from '../config';
import type {CapturingRunner} from '../ports';
import {CACHES, GIT_SETUP, WORKDIR, cacheVolume} from './docker-plan';

export interface ContractItem {
  name: string;
  /** A shell command that exits 0 when the image provides the item. */
  probe: string;
  /** What to add to the image when the probe fails. */
  fix: string;
}

export interface ContractResult {
  name: string;
  ok: boolean;
  fix: string;
}

const HOME_FIX = 'give the image\'s user a home folder it can write (`useradd --create-home`): forger writes git\'s settings there before the clone';

/** A real write, because a folder's mode alone does not say what a mounted volume allows. */
const writes = (dir: string): string => `f=$(mktemp "${dir}/.forger-XXXXXX") && rm "$f"`;

/**
 * `harness` is the CLI the configured harness runs, which must be on the PATH; `repo` is the repository's key,
 * which names its cache volumes.
 */
export function contractItems(harness: string, repo: string): ContractItem[] {
  return [
    {name: 'git', probe: 'command -v git', fix: 'install git in the image'},
    {name: 'gh', probe: 'command -v gh', fix: 'install the GitHub CLI (gh) in the image; a worker opens its pull request with it'},
    {name: 'bun', probe: 'command -v bun', fix: 'install bun in the image'},
    {name: `harness CLI (${harness})`, probe: `command -v ${harness}`, fix: `install the ${harness} CLI in the image and put it on the PATH`},
    {name: 'non-root user', probe: 'test "$(id -u)" != 0', fix: 'add a USER instruction for an ordinary user; a harness refuses to run unattended as root'},
    {name: `work folder (${WORKDIR})`, probe: writes(WORKDIR), fix: `the image's user cannot write it: before the USER instruction add \`RUN mkdir -p ${WORKDIR} && chown <user> ${WORKDIR}\``},
    ...CACHES.map(c => ({
      name: `cache folder (${c.path})`,
      probe: writes(c.path),
      fix: `the image's user cannot write it: before the USER instruction add \`RUN mkdir -p ${c.path} && chown <user> ${c.path}\`, and if it still fails, remove the volume an earlier image left with \`docker volume rm ${cacheVolume(repo, c.name)}\``,
    })),
    {name: 'git credential', probe: `set -e\n${GIT_SETUP}\nprintf 'protocol=https\\nhost=github.com\\n\\n' | GIT_TERMINAL_PROMPT=0 git credential fill | grep -qx "password=$GH_TOKEN"`, fix: HOME_FIX},
    {name: 'commit author', probe: `set -e\n${GIT_SETUP}\nd=$(mktemp -d)\ngit init -q "$d"\ngit -C "$d" commit -q --allow-empty -m probe\ntest "$(git -C "$d" log -1 --format=%an)" = "$FORGER_AUTHOR_NAME"`, fix: HOME_FIX},
  ];
}

/** Stand-ins for what a run is given: the probes need values, never the real token. */
const PROBE_ENV = ['GH_TOKEN=forger-check', 'FORGER_ORIGIN=https://github.com/example/example.git', `FORGER_AUTHOR_NAME=${DEFAULT_AUTHOR.name}`, `FORGER_AUTHOR_EMAIL=${DEFAULT_AUTHOR.email}`];

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** Runs each probe in a throwaway container of the image, started with the `flags` of a real run. */
export function checkContract(run: CapturingRunner, image: string, items: ContractItem[], flags: string[]): ContractResult[] {
  const before = [...flags, ...PROBE_ENV.flatMap(v => ['-e', v]), image, 'sh', '-c'].map(quote).join(' ');
  return items.map(item => ({name: item.name, ok: run(`docker run --rm ${before} ${quote(item.probe)}`).exitCode === 0, fix: item.fix}));
}

export function formatContract(image: string, results: ContractResult[]): string[] {
  return [`image ${image}`, ...results.map(r => (r.ok ? `pass ${r.name}` : `missing ${r.name}: ${r.fix}`))];
}
