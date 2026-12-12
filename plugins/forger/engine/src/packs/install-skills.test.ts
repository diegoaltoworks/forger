import {describe, expect, test} from 'bun:test';
import {existsSync, readdirSync, readFileSync} from 'fs';
import {join, resolve} from 'path';

const PLUGIN_ROOT = resolve(import.meta.dir, '../../..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '../..');

function frontmatter(text: string): string {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  return m ? m[1] : '';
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

  test('the root skills folder holds exactly the forger skill, with a name and a description', () => {
    const dir = join(REPO_ROOT, 'skills');
    expect(readdirSync(dir)).toEqual(['forger']);
    const fm = frontmatter(readFileSync(join(dir, 'forger', 'SKILL.md'), 'utf-8'));
    expect(fm).toMatch(/^name: forger$/m);
    expect(fm).toMatch(/^description: \S.+$/m);
    expect(fm).not.toContain('internal');
  });

  test("the forger skill names the tag of the plugin's version", () => {
    const version = JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin/plugin.json'), 'utf-8')).version;
    const text = readFileSync(join(REPO_ROOT, 'skills/forger/SKILL.md'), 'utf-8');
    const tags = new Set(text.match(/\bv\d+\.\d+\.\d+\b/g));
    expect([...tags]).toEqual([`v${version}`]);
  });

  test('the forger skill says what to do when the tagged engine has no link command', () => {
    const text = readFileSync(join(REPO_ROOT, 'skills/forger/SKILL.md'), 'utf-8');
    expect(text).toMatch(/does not know `link`/);
    expect(text).toMatch(/later release/);
    expect(text).toMatch(/work\.ts setup --harness/);
  });
});
