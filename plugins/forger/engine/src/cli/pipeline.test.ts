import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {mergeConfig} from '../config';
import {fakeContext} from './fake-context.test';
import {pipeline, storedPlanFor} from './pipeline';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const pluginRoot = join(import.meta.dir, '..', '..', '..');
const UI = {paths: ['web/**'], tokens: ['web/tokens.css'], start: 'serve', url: 'http://localhost:1', routes: ['/']};

function context(knockOn: string, changed: () => string, pack: string) {
  const root = mkdtempSync(join(tmpdir(), 'forger-pipeline-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'forger.lock.json'), JSON.stringify({packs: [{id: pack, version: '1.0.0', files: []}]}));
  writeFileSync(join(root, '.forger', 'ui.json'), JSON.stringify(UI));
  const fake = fakeContext({
    values: {json: true, issue: '1', stage: 'review'},
    projectRoot: root,
    pluginRoot,
    config: mergeConfig({}),
    installedSkills: () => [],
    collectionRoots: () => [],
    tracker: () => ({facts: () => ({labels: [], body: `## Knock-on\n\n- \`${knockOn}\`\n`})}),
    run: () => changed,
  });
  return fake;
}

async function reviewStage(knockOn: string, changed: () => string, pack = 'ui') {
  const fake = context(knockOn, changed, pack);
  await pipeline.run(fake.ctx);
  const plan = JSON.parse(fake.out.join('')) as {stages: Array<{slots: Array<{slot: string}>}>};
  return plan.stages[0]!.slots.map(s => s.slot);
}

describe('pipeline: whether a change touches a screen', () => {
  test('a changed UI file or a UI path in the knock-on is a screen', async () => {
    expect(await reviewStage('server/api.ts', () => 'web/page.tsx\n')).toContain('design_review');
    expect(await reviewStage('web/page.tsx', () => '')).toContain('design_review');
  });

  test('other files, and a diff git cannot give, are not a screen', async () => {
    expect(await reviewStage('server/api.ts', () => 'server/db.ts\n')).not.toContain('design_review');
    const broken = (): string => {
      throw new Error('no origin');
    };
    expect(await reviewStage('server/api.ts', broken)).toEqual(['review']);
  });

  test('without the ui pack a UI file changes nothing', async () => {
    expect(await reviewStage('web/page.tsx', () => 'web/page.tsx\n', 'docs')).toEqual(['review']);
  });

  test('the plan stored with a run reads the knock-on paths and never the branch', () => {
    let read = false;
    const changed = (): string => {
      read = true;
      return 'web/page.tsx\n';
    };
    const review = (knockOn: string) => storedPlanFor(context(knockOn, changed, 'ui').ctx, 'issue-1')?.stages.find(st => st.id === 'review')?.slots.map(x => x.slot);
    expect(review('web/page.tsx')).toContain('design_review');
    expect(review('server/api.ts')).not.toContain('design_review');
    expect(read).toBe(false);
  });
});
