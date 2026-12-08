import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

const WORK = join(import.meta.dir, '../../../../bin/work.ts');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-bots-'));
  dirs.push(root);
  Bun.spawnSync(['git', 'init', '-q'], {cwd: root});
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), {recursive: true});
    writeFileSync(join(root, name), body);
  }
  return root;
}

const setup = (root: string, packs = 'base,safety') => Bun.spawnSync(['bun', WORK, 'setup', '--packs', packs, '--tracker', 'local', '--no-starter'], {cwd: root}).stdout.toString();

const DEPENDABOT = 'version: 2\nupdates: []\n';
const RENOVATE = '{}\n';

describe('setup and a dependency bot', () => {
  test('setup prints the cooldown setting for a dependency bot whose configuration it finds', () => {
    const out = setup(repo({'.github/dependabot.yml': DEPENDABOT, 'renovate.json': RENOVATE}));
    expect(out).toContain('cooldown: {default-days: 7}');
    expect(out).toContain('"minimumReleaseAge": "7 days"');
    expect(out).toContain('update-types: [minor, patch]');
    expect(out).toContain('"matchUpdateTypes": ["minor", "patch"]');
  });

  test('setup writes no bot configuration', () => {
    const root = repo({'.github/dependabot.yml': DEPENDABOT});
    setup(root);
    expect(readFileSync(join(root, '.github/dependabot.yml'), 'utf-8')).toBe(DEPENDABOT);
    expect(readdirSync(join(root, '.github')).filter(f => f.includes('renovate'))).toEqual([]);
    expect(existsSync(join(root, 'renovate.json'))).toBe(false);
  });

  test('setup says nothing of a bot without the safety pack, or without a bot', () => {
    expect(setup(repo({'renovate.json': RENOVATE}), 'base')).not.toContain('minimumReleaseAge');
    expect(setup(repo({}))).not.toContain('cooldown');
  });
});
