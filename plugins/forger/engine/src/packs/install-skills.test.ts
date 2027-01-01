import {describe, expect, test} from 'bun:test';
import {existsSync, readdirSync, readFileSync} from 'fs';
import {join, resolve} from 'path';
import {claudeHarness} from '../adapters';

const PLUGIN_ROOT = resolve(import.meta.dir, '../../..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '../..');

function frontmatter(text: string): string {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  return m?.[1] ?? '';
}

function skillFiles(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true})
    .filter(d => d.isDirectory() && existsSync(join(dir, d.name, 'SKILL.md')))
    .map(d => join(dir, d.name, 'SKILL.md'));
}

describe('what npx skills add offers', () => {
  test('every step skill is marked internal', () => {
    const files = skillFiles(join(PLUGIN_ROOT, 'skills'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(frontmatter(readFileSync(f, 'utf-8'))).toMatch(/^metadata:\n {2}internal: true$/m);
  });

  test('the root skills folder holds exactly the install skill and the setup skill', () => {
    const dir = join(REPO_ROOT, 'skills');
    expect(readdirSync(dir).sort()).toEqual(['forger-install', 'forger-setup']);
    for (const name of ['forger-install', 'forger-setup']) {
      const fm = frontmatter(readFileSync(join(dir, name, 'SKILL.md'), 'utf-8'));
      expect(fm).toMatch(new RegExp(`^name: ${name}$`, 'm'));
      expect(fm).toMatch(/^description: \S.+$/m);
      expect(fm).not.toContain('internal');
    }
  });

  test('the install skill writes nothing into a repository and the setup skill fetches nothing', () => {
    const install = readFileSync(join(REPO_ROOT, 'skills/forger-install/SKILL.md'), 'utf-8');
    const setup = readFileSync(join(REPO_ROOT, 'skills/forger-setup/SKILL.md'), 'utf-8');
    expect(install).not.toMatch(/work\.ts setup|forger setup/);
    expect(install).toMatch(/Nothing is written into a repository/);
    expect(setup).not.toMatch(/git clone|git fetch|\blink\b/);
    expect(setup).toMatch(/work\.ts setup --harness/);
  });

  test('each setup page names the branch step and the merge step', () => {
    for (const page of ['README.md', 'docs/getting-started.md', 'skills/forger-setup/SKILL.md']) {
      const text = readFileSync(join(REPO_ROOT, page), 'utf-8');
      const branch = text.indexOf('git switch -c forger-setup');
      expect({page, branch: branch > -1}).toEqual({page, branch: true});
      const after = text.slice(branch);
      expect({page, review: /review/i.test(after), merge: /merge the pull request/.test(after)}).toEqual({page, review: true, merge: true});
    }
  });

  test('the setup skill passes the gates, the tracker and the packs', () => {
    const setup = readFileSync(join(REPO_ROOT, 'skills/forger-setup/SKILL.md'), 'utf-8');
    const asked = setup.indexOf('Ask the owner');
    const run = setup.match(/work\.ts setup --harness [^\n]+/)?.[0] ?? '';
    expect(asked).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(setup.indexOf(run));
    for (const answer of ['The gates', 'The tracker', 'The packs']) expect(setup.slice(asked, setup.indexOf(run))).toContain(answer);
    for (const flag of ['--gates', '--tracker', '--packs']) expect(run).toContain(flag);
  });

  test('the setup skill stops and names the install skill when the engine is missing', () => {
    const setup = readFileSync(join(REPO_ROOT, 'skills/forger-setup/SKILL.md'), 'utf-8');
    expect(setup).toMatch(/When it does not, say that forger is not installed on this machine, name the `forger-install` skill, and stop/);
  });

  test('every public skill that names a release tag names the plugin\'s version', () => {
    const version = JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin/plugin.json'), 'utf-8')).version;
    for (const name of readdirSync(join(REPO_ROOT, 'skills'))) {
      const tags = new Set(readFileSync(join(REPO_ROOT, 'skills', name, 'SKILL.md'), 'utf-8').match(/\bv\d+\.\d+\.\d+\b/g));
      if (tags.size > 0) expect([...tags]).toEqual([`v${version}`]);
    }
  });

  test('the install skill is one call to forger install, which links the launcher and moves a change of version', () => {
    const text = readFileSync(join(REPO_ROOT, 'skills/forger-install/SKILL.md'), 'utf-8');
    expect(text).toMatch(/work\.ts install/);
    expect(text).not.toMatch(/work\.ts link/);
    expect(text).not.toMatch(/later release/);
    expect(text).not.toMatch(/update steps in `docs\/reference\/install\.md`/);
  });

  test('the install skill says what it installs in a harness with plugins before it acts', () => {
    const text = readFileSync(join(REPO_ROOT, 'skills/forger-install/SKILL.md'), 'utf-8');
    const told = text.indexOf('Tell the owner all of this');
    expect(text.slice(0, told)).toMatch(/plugin/);
    expect(told).toBeGreaterThan(-1);
    expect(told).toBeLessThan(text.indexOf('work.ts install'));
    expect(text).not.toMatch(/settings\.json|\.zshrc|\.bashrc/);
  });

  test('the three install steps leave plan and work commands in a harness that carries commands in a plugin', () => {
    const text = readFileSync(join(REPO_ROOT, 'skills/forger-install/SKILL.md'), 'utf-8');
    expect(text).toMatch(/`\/forger:plan` and `\/forger:work` exist/);
    expect(claudeHarness.commandPath('plan')).toBeNull();
    expect(claudeHarness.commandPath('work')).toBeNull();
    const plugin = JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin/plugin.json'), 'utf-8'));
    expect(plugin.name).toBe('forger');
    for (const step of ['plan', 'work']) expect(existsSync(join(PLUGIN_ROOT, 'commands', `${step}.md`))).toBe(true);
  });

  test('the install skill compares the fetched commit with the release tag before it links anything', () => {
    const text = readFileSync(join(REPO_ROOT, 'skills/forger-install/SKILL.md'), 'utf-8');
    const compare = text.indexOf('git ls-remote');
    expect(compare).toBeGreaterThan(-1);
    expect(text).toMatch(/rev-parse HEAD/);
    expect(text).toMatch(/the tag is not found, or the two commits differ, say so and stop/);
    expect(compare).toBeLessThan(text.indexOf('work.ts install'));
  });
});
