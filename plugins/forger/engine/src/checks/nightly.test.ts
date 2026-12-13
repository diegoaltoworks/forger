import {describe, expect, test} from 'bun:test';
import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

const REPO = join(import.meta.dir, '../../../../..');
const yaml = readFileSync(join(REPO, '.github/workflows/nightly.yml'), 'utf-8');
const lines = yaml.split('\n');

describe('the nightly workflow', () => {
  test('the nightly workflow runs on a schedule with least permissions and pinned actions', () => {
    expect(yaml).toMatch(/^on:\n {2}schedule:\n {4}- cron: /m);
    expect(yaml).toMatch(/^ {2}workflow_dispatch:/m);
    expect(yaml).toMatch(/^permissions:\n {2}contents: read\n/m);
    // Only the report job writes issues, and nothing else is granted.
    const grants = lines.filter(l => /^\s+(contents|actions|checks|deployments|id-token|issues|packages|pages|pull-requests|statuses):\s/.test(l)).map(l => l.trim());
    expect(grants).toEqual(['contents: read', 'contents: read', 'issues: write']);
    expect(yaml.match(/^ {4}permissions:\n {6}contents: read\n {6}issues: write\n/gm)).toHaveLength(1);
    const uses = lines.filter(l => /^\s*-?\s*uses:/.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const l of uses) expect(l).toMatch(/uses: [\w./-]+@[0-9a-f]{40}\b/);
    expect(yaml).not.toContain('pull_request_target');
  });

  test('the nightly workflow pins every scanner by version and checksum and keeps expressions out of run steps', () => {
    expect(yaml).toMatch(/GITLEAKS_VERSION: \d+\.\d+\.\d+/);
    expect(yaml).toMatch(/OSV_SCANNER_VERSION: \d+\.\d+\.\d+/);
    expect(yaml).toMatch(/GITLEAKS_SHA256: [0-9a-f]{64}/);
    expect(yaml).toMatch(/OSV_SCANNER_SHA256: [0-9a-f]{64}/);
    expect(yaml).toContain('--redact');
    const run: string[] = [];
    let inRun = false;
    for (const l of lines) {
      if (/^\s+run:/.test(l)) {
        inRun = true;
        run.push(l);
      } else if (inRun && /^ {10,}\S/.test(l)) run.push(l);
      else inRun = false;
    }
    expect(run.length).toBeGreaterThan(0);
    expect(run.join('\n')).not.toContain('${{');
  });

  test('the nightly workflow audits every project that has a lockfile', () => {
    const projects = ['plugins/forger/engine', 'tools/brand', 'plugins/forger/starters/bun-typescript'];
    for (const dir of projects) {
      expect(existsSync(join(REPO, dir, 'bun.lock'))).toBe(true);
      expect(yaml).toContain(`${dir}`);
      expect(yaml).toContain(`-L ${dir}/bun.lock`);
    }
    expect(yaml).toContain('bun audit');
    expect(yaml).toContain('fetch-depth: 0');
  });
});
