import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {mergeConfig} from '../config';
import {backlogSource, openBacklog} from './open-backlog';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-open-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(
    join(root, '.forger', 'backlog.json'),
    JSON.stringify({features: {from_file: {status: 'not_started'}}})
  );
  return root;
}

describe('backlogSource', () => {
  test('github reads issues; local and none read backlog.json', () => {
    expect(backlogSource(mergeConfig({tracker: {kind: 'github'}}))).toBe('github');
    expect(backlogSource(mergeConfig({tracker: {kind: 'local'}}))).toBe('file');
    expect(backlogSource(mergeConfig({tracker: {kind: 'none'}}))).toBe('file');
  });
});

const noTracker = (): never => {
  throw new Error('no tracker needed');
};

describe('openBacklog', () => {
  test('local and none select from backlog.json and never call gh', () => {
    for (const kind of ['local', 'none'] as const) {
      const backlog = openBacklog(project(), mergeConfig({tracker: {kind}}), () => {
        throw new Error('gh must not be called');
      }, noTracker);
      expect(backlog.next()).toBe('from_file');
    }
  });

  test('github selects from issues through the runner', () => {
    const response = JSON.stringify([
      {
        data: {
          repository: {
            issues: {
              nodes: [
                {
                  number: 4,
                  state: 'OPEN',
                  labels: {nodes: [{name: 'ready-for-agent'}]},
                  timelineItems: {nodes: []},
                  blockedBy: {nodes: []},
                },
              ],
            },
          },
        },
      },
    ]);
    const backlog = openBacklog(project(), mergeConfig({tracker: {kind: 'github'}}), () => response, noTracker);
    expect(backlog.next()).toBe('issue-4');
  });

  test('ticket status is read from the state branch and the tracker, not the working tree', () => {
    const root = project();
    writeFileSync(
      join(root, '.forger', 'backlog.json'),
      JSON.stringify({features: {'issue-4': {status: 'completed'}, 'issue-5': {status: 'completed'}}})
    );
    const issue = (number: number, closer: unknown): unknown => ({
      number,
      state: closer ? 'CLOSED' : 'OPEN',
      labels: {nodes: [{name: 'ready-for-agent'}]},
      timelineItems: {nodes: closer ? [{closer}] : []},
      blockedBy: {nodes: []},
    });
    const response = JSON.stringify([
      {
        data: {
          repository: {
            issues: {
              nodes: [
                issue(4, null),
                issue(5, {__typename: 'PullRequest', merged: false}),
                issue(6, {__typename: 'PullRequest', merged: true}),
              ],
            },
          },
        },
      },
    ]);
    const backlog = openBacklog(root, mergeConfig({tracker: {kind: 'github'}}), () => response, noTracker);
    expect(backlog.isCompleted('issue-4')).toBe(false);
    expect(backlog.isCompleted('issue-5')).toBe(false);
    expect(backlog.isCompleted('issue-6')).toBe(true);
    expect(backlog.next()).toBe('issue-4');
  });
});
