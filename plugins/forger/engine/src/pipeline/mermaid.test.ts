import {describe, expect, test} from 'bun:test';

import {renderMermaid} from './mermaid';
import type {PipelinePlan, PlannedStage} from './resolve';

function stage(id: string, over: Partial<PlannedStage> = {}): PlannedStage {
  return {id, command: 'cmd', inputs: [], gate: '', slots: [], skipped: [], ...over};
}
function plan(stages: PlannedStage[], disabled: string[] = []): PipelinePlan {
  return {ticket: null, flavour: 'default', stages, disabled, problems: []};
}

describe('renderMermaid', () => {
  test('the pipeline renders as a flowchart with one box for each stage in order', () => {
    const out = renderMermaid(plan([stage('intake', {command: 'plan'}), stage('build', {command: 'auto-ticket'})]));
    const lines = out.split('\n');
    expect(lines[0]).toBe('flowchart TD');
    expect(out.indexOf('intake (plan)')).toBeLessThan(out.indexOf('build (auto-ticket)'));
    expect(out).toContain('s0 --> s1');
    expect(renderMermaid(plan([stage('intake')]))).toBe(renderMermaid(plan([stage('intake')])));
  });

  test('a slot shows what fills it and the event it waits for', () => {
    const slots = [
      {slot: 'diagnose', contract: 'diagnosis', invoke: 'skill' as const, target: 'tdd:diagnose', on: 'gate_red', reason: ''},
      {slot: 'risk', contract: 'risk_report', invoke: 'file' as const, target: 'pstack/skills/blast/SKILL.md', reason: ''},
      {slot: 'review', contract: 'review_findings', invoke: 'builtin' as const, target: null, reason: ''},
    ];
    const out = renderMermaid(plan([stage('build', {slots})]));
    expect(out).toContain('diagnose on gate_red: tdd:diagnose');
    expect(out).toContain('risk: SKILL.md');
    expect(out).toContain('review: builtin');
  });

  test('a gate is drawn after its stage in its own shape', () => {
    const out = renderMermaid(plan([stage('build', {gate: 'gates', slots: [{slot: 'a', contract: 'c', invoke: 'builtin', target: null, reason: ''}]})]));
    expect(out).toContain('s0_g{{"gate: gates"}}');
    expect(out).toContain('s0_k0("a: builtin")');
    expect(out.indexOf('s0_k0(')).toBeLessThan(out.indexOf('s0_g{{'));
    expect(out).toContain('s0_k0 --> s0_g');
  });

  test('a skipped slot and a disabled stage are not drawn', () => {
    const out = renderMermaid(plan([stage('build', {skipped: [{slot: 'design', reason: 'when'}]})], ['risk']));
    expect(out).not.toContain('design');
    expect(out).not.toContain('risk');
  });

  test('a label with a quote, a bracket or a pipe is escaped', () => {
    const out = renderMermaid(plan([stage('a"b', {command: 'x[y]|z'})]));
    expect(out).not.toMatch(/a"b/);
    expect(out).toContain('a#quot;b (x#91;y#93;#124;z)');
    expect(out).not.toContain('|');
    expect(out).not.toContain('[y]');
  });
});
