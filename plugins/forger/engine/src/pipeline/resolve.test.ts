import {describe, expect, test} from 'bun:test';
import {join} from 'path';

import {loadDefinition} from './load';
import {failedCondition, resolvePipeline} from './resolve';
import {NO_TICKET, type Definition, type Flavour} from './types';

const NONE: Flavour = {name: 'default', version: 1, description: 'd', slots: {}};

const DEF: Definition = {
  version: 1,
  stages: [
    {
      id: 'build',
      command: 'auto-ticket',
      inputs: ['ticket'],
      slots: [
        {slot: 'design', contract: 'wireframe', when: {labels_any: ['ui']}},
        {slot: 'test_first', contract: 'tests_written'},
        {slot: 'diagnose', contract: 'diagnosis', on: 'gate_red'},
        {slot: 'risk', contract: 'risk_report', when: {paths_any: ['**/migrate/**'], labels_none: ['docs']}},
      ],
      gate: 'gates',
    },
  ],
};

const ticket = (labels: string[], paths: string[] = []) => ({...NO_TICKET, id: 'issue-1', labels, paths});
const slotOf = (plan: ReturnType<typeof resolvePipeline>, name: string) => plan.stages[0]?.slots.find(s => s.slot === name);

describe('resolvePipeline', () => {
  test('a when that matches the ticket labels keeps the slot', () => {
    const plan = resolvePipeline(DEF, undefined, NONE, {}, [], ticket(['ui']));
    expect(slotOf(plan, 'design')?.reason).toBe('builtin: flavour default; when labels_any [ui] holds');
    expect(plan.stages[0]?.skipped.map(s => s.slot)).toEqual(['risk']);
  });

  test('a when that does not match skips the slot with the reason', () => {
    const plan = resolvePipeline(DEF, undefined, NONE, {}, [], ticket(['bug']));
    expect(slotOf(plan, 'design')).toBeUndefined();
    expect(plan.stages[0]?.skipped).toContainEqual({slot: 'design', reason: 'when labels_any [ui] does not hold'});
  });

  test('labels_none and paths_any are read from the ticket', () => {
    const hit = resolvePipeline(DEF, undefined, NONE, {}, [], ticket([], ['src/migrate/x.ts']));
    expect(slotOf(hit, 'risk')).toBeDefined();
    const blocked = resolvePipeline(DEF, undefined, NONE, {}, [], ticket(['docs'], ['src/migrate/x.ts']));
    expect(blocked.stages[0]?.skipped).toContainEqual({slot: 'risk', reason: 'when labels_none [docs] does not hold'});
    const noPath = resolvePipeline(DEF, undefined, NONE, {}, [], ticket([], ['src/other.ts']));
    expect(noPath.stages[0]?.skipped).toContainEqual({slot: 'risk', reason: 'when paths_any [**/migrate/**] does not hold'});
  });

  test('an on slot is listed with its event', () => {
    const d = slotOf(resolvePipeline(DEF, undefined, NONE, {}, [], NO_TICKET), 'diagnose');
    expect(d).toMatchObject({on: 'gate_red', invoke: 'builtin', reason: 'builtin: flavour default', contract: 'diagnosis'});
    expect(d?.target).toBe('Reproduce the red gate, form one hypothesis, test it');
  });

  test('a mapped installed skill is chosen, with the skills map as the reason', () => {
    const t = slotOf(resolvePipeline(DEF, undefined, NONE, {test_first: 'tdd:run'}, ['tdd:run'], NO_TICKET), 'test_first');
    expect(t).toMatchObject({invoke: 'skill', target: 'tdd:run', reason: 'skills map'});
  });

  test('a mapped missing skill falls back to the built-in and says why', () => {
    const t = slotOf(resolvePipeline(DEF, undefined, NONE, {test_first: 'tdd:run'}, [], NO_TICKET), 'test_first');
    expect(t).toMatchObject({invoke: 'builtin', target: 'Write the failing test, make it pass, then refactor', reason: 'builtin: skills map names tdd:run, not installed'});
  });

  test('a mapped file that exists is a file slot', () => {
    const t = slotOf(resolvePipeline(DEF, undefined, NONE, {test_first: {file: 'a/SKILL.md'}}, [], NO_TICKET, {roots: ['/r'], exists: () => true}), 'test_first');
    expect(t).toMatchObject({invoke: 'file', target: join('/r', 'a/SKILL.md'), reason: 'skills map'});
  });

  test('an overlay slot with a name forger has no line for resolves through the mapping', () => {
    const overlay = {add: [{stage: 'build', slot: {slot: 'review_security', contract: 'review_findings'}}]};
    const plan = resolvePipeline(DEF, overlay, NONE, {review_security: 'sec:audit'}, ['sec:audit'], NO_TICKET);
    expect(slotOf(plan, 'review_security')).toMatchObject({invoke: 'skill', target: 'sec:audit'});
    const bare = resolvePipeline(DEF, overlay, NONE, {}, [], NO_TICKET);
    expect(slotOf(bare, 'review_security')).toMatchObject({invoke: 'builtin', target: null});
  });

  test('an added slot with no installed skill is a problem', () => {
    const overlay = {add: [{stage: 'build', slot: {slot: 'house_review', contract: 'review_findings'}}]};
    const none = resolvePipeline(DEF, overlay, NONE, {}, [], NO_TICKET);
    expect(none.problems).toEqual(['overlay slot "house_review" has no installed skill and no built-in step: builtin: flavour default']);
    const missing = resolvePipeline(DEF, overlay, NONE, {house_review: 'sec:audit'}, [], NO_TICKET);
    expect(missing.problems).toEqual(['overlay slot "house_review" has no installed skill and no built-in step: builtin: skills map names sec:audit, not installed']);
    expect(resolvePipeline(DEF, overlay, NONE, {house_review: 'sec:audit'}, ['sec:audit'], NO_TICKET).problems).toEqual([]);
  });

  test('overlay problems and disabled stages travel with the plan', () => {
    const plan = resolvePipeline(DEF, {disable: ['build', 'nope']}, NONE, {}, [], NO_TICKET);
    expect(plan.stages).toEqual([]);
    expect(plan.disabled).toEqual(['build']);
    expect(plan.problems).toEqual(['overlay.disable: unknown stage "nope"']);
  });

  test('the shipped default resolves every stage, with and without labels', () => {
    const def = loadDefinition(join(import.meta.dir, '..', '..', '..'));
    const ids = def.stages.map(s => s.id);
    for (const t of [NO_TICKET, ticket(['ui'])]) expect(resolvePipeline(def, undefined, NONE, {}, [], t).stages.map(s => s.id)).toEqual(ids);
    const ui = resolvePipeline(def, undefined, NONE, {}, [], ticket(['ui']));
    expect(ui.stages[0]?.slots.map(s => s.slot)).toContain('design');
    expect(resolvePipeline(def, undefined, NONE, {}, [], NO_TICKET).stages[0]?.slots.map(s => s.slot)).not.toContain('design');
  });
});

describe('the ci_review slot', () => {
  const root = join(import.meta.dir, '..', '..', '..');
  const plan = (paths: string[], packs: string[], overrides = {}, installed: string[] = []) =>
    resolvePipeline(loadDefinition(root), undefined, NONE, overrides, installed, {...NO_TICKET, paths, packs}, {pluginRoot: root});
  const review = (p: ReturnType<typeof plan>) => p.stages.find(s => s.id === 'review')!;
  const names = (p: ReturnType<typeof plan>) => review(p).slots.map(s => s.slot);

  test('ci_review runs beside review when a ticket touches a workflow and the ci pack is installed', () => {
    for (const path of ['.github/workflows/ci.yml', '.circleci/config.yml', '.github/workflows', '.circleci']) {
      const p = plan([path], ['ci']);
      expect(names(p)).toEqual(['review', 'ci_review']);
      expect(review(p).slots[1]).toMatchObject({contract: 'review_findings', invoke: 'file', target: join(root, 'skills/ci_review/SKILL.md')});
    }
  });

  test('ci_review is skipped without the ci pack or a workflow path', () => {
    for (const p of [plan(['.github/workflows/ci.yml'], []), plan(['src/a.ts'], ['ci']), plan([], ['ci'])]) {
      expect(names(p)).toEqual(['review']);
      expect(review(p).skipped.map(s => s.slot)).toEqual(['design_review', 'ci_review']);
    }
  });

  test('a skills map entry for ci_review wins over the built-in step', () => {
    const p = plan(['.circleci/config.yml'], ['ci'], {ci_review: 'ci:audit'}, ['ci:audit']);
    expect(review(p).slots[1]).toMatchObject({invoke: 'skill', target: 'ci:audit', reason: expect.stringContaining('skills map')});
    expect(review(p).slots[0]).toMatchObject({slot: 'review', invoke: 'file'});
  });
});

describe('the design_review slot', () => {
  const root = join(import.meta.dir, '..', '..', '..');
  const review = (facts: {labels?: string[]; packs?: string[]; screen?: boolean}) =>
    resolvePipeline(loadDefinition(root), undefined, NONE, {}, [], {...NO_TICKET, ...facts}, {pluginRoot: root}).stages.find(s => s.id === 'review')!;

  test('a ui change resolves the design_review slot', () => {
    for (const facts of [{labels: ['ui'], packs: ['ui']}, {screen: true, packs: ['ui']}]) {
      const slot = review(facts).slots.find(s => s.slot === 'design_review');
      expect(slot).toMatchObject({contract: 'review_findings', invoke: 'file', target: join(root, 'skills/design_review/SKILL.md')});
      expect(slot?.reason).toEndWith('when packs_all [ui] and screen holds');
    }
  });

  test('a change with no screen skips design_review', () => {
    const stage = review({labels: ['bug'], packs: ['ui']});
    expect(stage.slots.map(s => s.slot)).toEqual(['review']);
    expect(stage.skipped).toContainEqual({slot: 'design_review', reason: 'when screen does not hold'});
  });

  test('a project without the ui pack skips design_review', () => {
    expect(review({labels: ['ui']}).skipped).toContainEqual({slot: 'design_review', reason: 'when packs_all [ui] does not hold'});
  });
});

describe('the decision_view slot', () => {
  const root = join(import.meta.dir, '..', '..', '..');

  test('decision_view falls back to the built-in step when its skill is not installed', () => {
    const plan = resolvePipeline(loadDefinition(root), undefined, NONE, {decision_view: 'diagrams:draw'}, [], NO_TICKET, {pluginRoot: root});
    const slot = plan.stages.find(s => s.id === 'desk')?.slots[0];
    expect(slot).toMatchObject({slot: 'decision_view', contract: 'decision_view', invoke: 'file', target: join(root, 'skills/decision_view/SKILL.md')});
    expect(slot?.reason).toContain('diagrams:draw, not installed');
  });
});

describe('failedCondition', () => {
  const ticket = {id: null, labels: ['ui'], paths: ['src/a.ts'], packs: ['web']};
  test('names the first key that fails, and none when every key holds', () => {
    expect(failedCondition(undefined, ticket)).toBeNull();
    expect(failedCondition({packs_all: ['web']}, ticket)).toBeNull();
    expect(failedCondition({packs_all: ['web', 'api']}, ticket)).toBe('when packs_all [web, api] does not hold');
    expect(failedCondition({labels_any: ['db']}, ticket)).toBe('when labels_any [db] does not hold');
    expect(failedCondition({labels_none: ['ui']}, ticket)).toBe('when labels_none [ui] does not hold');
    expect(failedCondition({paths_any: ['docs/**']}, ticket)).toBe('when paths_any [docs/**] does not hold');
    expect(failedCondition({paths_any: ['src/**']}, ticket)).toBeNull();
  });
});
