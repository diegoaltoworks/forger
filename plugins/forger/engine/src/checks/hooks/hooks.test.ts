import {describe, expect, test} from 'bun:test';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {claudeHarness} from '../../adapters';
import {EARLIER_HOOK_LINE, HOOK_LINE, hookCommandLine, renderHookPolicy} from '../../hooks';
import {applyWaivers} from '../waivers';
import {hookFindings, WORKER_HOOKS_OPINION} from './hooks';
import {runHooksCheck} from './hooks-check';

const installed = {path: '.claude/settings.json', installed: true};

describe('hookFindings', () => {
  test('the default policy with the hook installed passes', () => {
    expect(hookFindings(renderHookPolicy(), installed)).toEqual([]);
  });

  test('a missing or broken policy is a finding', () => {
    expect(hookFindings(null, installed).map(f => f.rule)).toEqual(['policy-missing']);
    expect(hookFindings('{', installed).map(f => f.rule)).toEqual(['policy-invalid']);
  });

  test('each dropped default rule is a finding a waiver can cover', () => {
    const findings = hookFindings('{"rules": ["merge", "push-base"]}', installed);
    expect(findings.map(f => f.detail)).toEqual(['drops the default rule status-write', 'drops the default rule state-edit', 'drops the default rule leave-worktree']);
    const waiver = {opinion: WORKER_HOOKS_OPINION, path: '.forger/hooks.json', reason: 'this project sets its own statuses', approved_by: 'the owner'};
    expect(applyWaivers(findings, [waiver]).violations).toEqual([]);
  });

  test('settings that do not run the hook are a finding; a harness without hooks is not', () => {
    expect(hookFindings(renderHookPolicy(), {...installed, installed: false}).map(f => f.rule)).toEqual(['hook-missing']);
    expect(hookFindings(renderHookPolicy(), null)).toEqual([]);
  });
});

describe('runHooksCheck', () => {
  test('reads the policy and the claude settings from the project', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-hooks-'));
    try {
      expect(runHooksCheck(root, claudeHarness).map(f => f.rule)).toEqual(['policy-missing', 'hook-missing']);
      mkdirSync(join(root, '.forger'));
      mkdirSync(join(root, '.claude'));
      writeFileSync(join(root, '.forger', 'hooks.json'), renderHookPolicy());
      writeFileSync(join(root, '.claude', 'settings.json'), claudeHarness.hooks!.install(null, 'bun /p/bin/work.ts hook'));
      expect(runHooksCheck(root, claudeHarness)).toEqual([]);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });
});

describe('a hook line that fails open', () => {
  const open = {path: '.claude/settings.json', installed: true, failsClosed: false};

  test('check hooks reports a hook line that fails open, and a waiver covers it', () => {
    const findings = hookFindings(renderHookPolicy(), open);
    expect(findings.map(f => f.rule)).toEqual(['hook-fails-open']);
    expect(findings[0]?.detail).toContain('setup --upgrade');
    const waiver = {opinion: WORKER_HOOKS_OPINION, path: '.claude/settings.json', reason: 'this project guards another way', approved_by: 'the owner'};
    expect(applyWaivers(findings, [waiver]).violations).toEqual([]);
    expect(hookFindings(renderHookPolicy(), {...open, failsClosed: true})).toEqual([]);
  });

  test('runHooksCheck reads a project\'s own open line from its settings', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-hooks-'));
    try {
      mkdirSync(join(root, '.forger'));
      mkdirSync(join(root, '.claude'));
      writeFileSync(join(root, '.forger', 'hooks.json'), renderHookPolicy());
      writeFileSync(join(root, '.claude', 'settings.json'), JSON.stringify({hooks: {PreToolUse: [{hooks: [{type: 'command', command: 'bun x/work.ts hook'}]}]}}));
      expect(runHooksCheck(root, claudeHarness).map(f => f.rule)).toEqual(['hook-fails-open']);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });
});

describe('the folder a hook line runs', () => {
  const settingsFor = (command: string): string => JSON.stringify({hooks: {PreToolUse: [{matcher: 'Bash', hooks: [{type: 'command', command}]}]}});

  function project(command: string): string {
    const root = mkdtempSync(join(tmpdir(), 'forger-hooks-'));
    mkdirSync(join(root, '.forger'));
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, '.forger', 'hooks.json'), renderHookPolicy());
    writeFileSync(join(root, '.claude', 'settings.json'), settingsFor(command));
    return root;
  }

  function engineAt(home: string): void {
    mkdirSync(join(home, '.forger/engine/plugins/forger/bin'), {recursive: true});
    writeFileSync(join(home, '.forger/engine/plugins/forger/bin/work.ts'), '');
  }

  test('check hooks fails on a hook line with no fallback for FORGER_PLUGIN_ROOT', () => {
    const home = mkdtempSync(join(tmpdir(), 'forger-home-'));
    const started = mkdtempSync(join(tmpdir(), 'forger-engine-'));
    mkdirSync(join(started, 'bin'));
    writeFileSync(join(started, 'bin/work.ts'), '');
    try {
      for (const bare of [EARLIER_HOOK_LINE, hookCommandLine(EARLIER_HOOK_LINE), 'bun "${FORGER_PLUGIN_ROOT}/bin/work.ts" hook']) {
        const root = project(bare);
        try {
          expect(runHooksCheck(root, claudeHarness, {}, home).map(f => f.rule)).toContain('hook-no-fallback');
          expect(runHooksCheck(root, claudeHarness, {FORGER_PLUGIN_ROOT: started}, home).map(f => f.rule)).toContain('hook-no-fallback');
        } finally {
          rmSync(root, {recursive: true, force: true});
        }
      }
      const root = project(HOOK_LINE);
      try {
        engineAt(home);
        expect(runHooksCheck(root, claudeHarness, {}, home)).toEqual([]);
      } finally {
        rmSync(root, {recursive: true, force: true});
      }
    } finally {
      rmSync(home, {recursive: true, force: true});
      rmSync(started, {recursive: true, force: true});
    }
  });

  test('check hooks fails when the engine the line resolves to does not exist', () => {
    const home = mkdtempSync(join(tmpdir(), 'forger-home-'));
    const root = project(HOOK_LINE);
    try {
      const missing = runHooksCheck(root, claudeHarness, {}, home);
      expect(missing.map(f => f.rule)).toEqual(['hook-engine-missing']);
      expect(missing.map(f => f.detail).join()).toContain(join(home, '.forger/engine/plugins/forger'));
      expect(runHooksCheck(root, claudeHarness, {FORGER_PLUGIN_ROOT: '/nowhere/forger'}, home).map(f => f.detail)[0]).toContain('/nowhere/forger');
      engineAt(home);
      expect(runHooksCheck(root, claudeHarness, {}, home)).toEqual([]);
    } finally {
      rmSync(root, {recursive: true, force: true});
      rmSync(home, {recursive: true, force: true});
    }
  });

  test('a line with its own fallback inside the project resolves against the project', () => {
    const home = mkdtempSync(join(tmpdir(), 'forger-home-'));
    const root = project('bun "${FORGER_PLUGIN_ROOT:-$CLAUDE_PROJECT_DIR/plugins/forger}/bin/work.ts" hook; forger_status=$?; echo "forger hook could not run"');
    try {
      expect(runHooksCheck(root, claudeHarness, {}, home).map(f => f.rule)).toEqual(['hook-engine-missing']);
      mkdirSync(join(root, 'plugins/forger/bin'), {recursive: true});
      writeFileSync(join(root, 'plugins/forger/bin/work.ts'), '');
      expect(runHooksCheck(root, claudeHarness, {}, home)).toEqual([]);
    } finally {
      rmSync(root, {recursive: true, force: true});
      rmSync(home, {recursive: true, force: true});
    }
  });
});
