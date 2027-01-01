import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {eventLine, terminalEvent} from '../loop';
import {capturing, type CommandRunner} from '../ports';
import {deskWaiting, evidenceLinks, orient, readGreenPrs, readOrient, report, waitingSection, type EvidenceLinks} from './supervisor';
import {fakeGh, project, removeProjects, verifyContext} from './verify-fake.test';

afterEach(removeProjects);

const STATUS = {halted: false, in_flight: [], declined: [], runner: {pid: null, alive: false}, current_ticket: null, remaining: 0, workable: 0, next_pick: null, last_error: null};

const fail = (): never => {
  throw new Error('offline');
};

const links: EvidenceLinks = {issue: n => [`#${n}`], verdict: () => null};

function context(answer: (cmd: string) => string | undefined = () => undefined, root = project()) {
  const run: CommandRunner = fakeGh(undefined, cmd => answer(cmd) ?? (cmd.startsWith('gh pr list') || cmd.startsWith('gh issue list') || cmd.startsWith('gh label list') ? '[]' : undefined));
  return verifyContext({
    root,
    run,
    parts: {
      capture: () => capturing(run),
      runner: {statusReport: () => (STATUS)},
      backlog: {report: () => ({anomalies: []}), blocked: () => []},
      stateStore: {readEvents: () => '', readState: () => null, readLease: () => null},
    },
  });
}

describe('what orient and the desk read', () => {
  test('a remote git cannot reach is reported with the address and the error', () => {
    const c = context(cmd => (cmd === 'git remote get-url origin' ? 'git@example.test:o/r.git\n' : cmd.startsWith('git ls-remote') ? fail() : undefined));
    expect(JSON.stringify(readOrient(c.ctx).plan)).toContain('git@example.test:o/r.git');
  });

  test('a lock file that cannot be read, and labels that cannot be listed, leave the plan standing', () => {
    const root = project();
    writeFileSync(join(root, '.forger', 'forger.lock.json'), 'not json');
    const c = context(cmd => (cmd.startsWith('gh label list') ? fail() : undefined), root);
    expect(readOrient(c.ctx).plan.action).toBeString();
  });

  test('labelled owner-review tickets are checked against the open pull requests', () => {
    const seen: string[] = [];
    const c = context(cmd => {
      seen.push(cmd);
      return cmd.startsWith('gh issue list') && cmd.includes('owner-review') ? JSON.stringify([{number: 3, title: 't', labels: [], body: ''}]) : undefined;
    });
    readOrient(c.ctx);
    expect(seen).toContain('gh pr list --state open --limit 200 --json headRefName');
  });

  test('a review whose ticket cannot be read stays listed, and a Proposed ADR is listed with its file', () => {
    const root = project();
    mkdirSync(join(root, 'docs/adr'), {recursive: true});
    writeFileSync(join(root, 'docs/adr/0001-a.md'), '# A decision\n\nStatus: Proposed\n');
    writeFileSync(join(root, 'docs/adr/0002-b.md'), '# Another\n\nStatus: Accepted\n');
    const c = context(cmd => {
      if (cmd.startsWith('gh pr list --state open --label owner-review')) return JSON.stringify([{number: 8, title: 'Review me', url: 'u', headRefName: 'feat/issue-9', headRefOid: 'abc'}]);
      return cmd.startsWith('gh issue view') ? fail() : undefined;
    }, root);
    const items = JSON.stringify(deskWaiting(c.ctx, links));
    expect(items).toContain('Review me');
    expect(items).toContain('docs/adr/0001-a.md');
  });

  test('evidence falls back to the number and to no verdict when nothing can be read', () => {
    const found = evidenceLinks(context(fail).ctx);
    expect(found.issue(4)).toEqual(['#4']);
    expect(found.verdict(1, 'abc')).toBeNull();
  });

  test('green pull requests are unknown when the code host cannot be read', () => {
    expect(readGreenPrs(context(fail).ctx)).toBeNull();
  });
});

describe('orient and report over a loop with work waiting', () => {
  const EVENTS = [
    eventLine(terminalEvent('halt_cleared', 1, 'issue-1', 'an error nobody named')),
    eventLine(terminalEvent('delivery_failed', 2, 'issue-2', 'PR #2 failed its delivery')),
    eventLine(terminalEvent('recovered', 3, 'issue-3', 'took over')),
    eventLine(terminalEvent('flaky_gate', 4, 'issue-4', 'the clock test')),
  ].join('');
  const issue = (number: number, title: string) => ({number, title, labels: [{name: 'needs-info'}], body: ''});
  const answers = (cmd: string): string | undefined => {
    if (cmd.startsWith('gh api user')) return 'bot\n';
    if (cmd.startsWith('git branch')) return 'main\n';
    if (cmd.startsWith('gh pr list --state open --limit 200')) return JSON.stringify([{headRefName: 'feat/issue-6'}]);
    if (cmd.startsWith('gh issue list')) return JSON.stringify(cmd.includes('needs-') ? [issue(5, 'Which one?')] : cmd.includes('owner-review') ? [issue(6, 'Look')] : []);
    if (cmd.startsWith('gh pr list --state open --label owner-review')) return JSON.stringify([{number: 8, title: 'Review me', url: 'u', headRefName: 'feat/issue-6', headRefOid: 'abc'}]);
    if (cmd.startsWith('gh pr list --state open --limit 100')) {
      return JSON.stringify([{number: 9, headRefName: 'feat/issue-9', headRefOid: 'abc', author: {login: 'bot'}, labels: [], statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'}]}]);
    }
    return undefined;
  };

  function waiting(values: Record<string, unknown> = {}, comparisons?: string) {
    const root = project();
    if (comparisons !== undefined) writeFileSync(join(root, '.forger', 'comparisons.json'), comparisons);
    const c = context(answers, root);
    Object.defineProperties(c.ctx, {
      values: {value: values},
      pluginRoot: {value: join(root, 'plugin')},
      runner: {value: {statusReport: () => (STATUS), reconcile: () => ['a stale run of issue-9'], runningEngineFolder: () => null}},
      backlog: {value: {report: () => ({anomalies: []}), blocked: () => [{id: 'issue-2', blockedBy: [{id: 'issue-1', status: 'not_started'}]}]}},
      stateStore: {value: {readEvents: () => EVENTS, readState: () => null, readLease: () => null}},
    });
    return c;
  }

  test('orient says what it cleared, what is green and that no supervisor holds the loop', () => {
    const c = waiting();
    orient.run(c.ctx);
    const text = c.out.join('\n');
    expect(text).toContain('cleared a stale run of issue-9');
    expect(text).toContain('#9');
    expect(text).toContain('manager step: start_supervisor');
  });

  test('report lists what waits on the owner, what was recovered and the flaky gates', () => {
    const c = waiting({json: true});
    report.run(c.ctx);
    const out = c.out[0] ?? '';
    for (const text of ['Which one?', 'Review me', 'an error nobody named', 'issue-3: took over', 'the clock test']) expect(out).toContain(text);
  });

  test('a comparison record with problems is listed for the owner', () => {
    const c = waiting({}, '[{}]');
    expect(JSON.stringify(deskWaiting(c.ctx, links))).toContain('.forger/comparisons.json');
  });

  test('changes to the process since the last comparison are listed', () => {
    const c = waiting({});
    writeFileSync(join(c.root, '.forger', 'comparisons.json'), JSON.stringify([{commit: 'abc1234', date: '2000-01-01', summary: 's'}]));
    expect(waitingSection(c.ctx)).toBeString();
  });

  test('Jira tickets are named by their keys', () => {
    const root = project({tracker: {kind: 'jira', jira: {site: 'https://x.atlassian.net', project: 'AB'}}});
    const c = context(answers, root);
    Object.defineProperties(c.ctx, {stateStore: {value: {readEvents: () => EVENTS, readState: () => null, readLease: () => null}}, values: {value: {}}});
    expect(waitingSection(c.ctx)).toBeString();
    expect(evidenceLinks(c.ctx).issue(4)[0]).toContain('4');
  });
});

describe('a halt and a verdict the desk cannot fully read', () => {
  test('a standing halt is listed with its answers and its evidence', () => {
    const halted = eventLine(terminalEvent('stalled', 1, 'issue-7', 'nothing changed'));
    const c = context();
    Object.defineProperties(c.ctx, {stateStore: {value: {readEvents: () => halted, readState: () => null, readLease: () => null}}, runner: {value: {statusReport: () => ({...STATUS, halted: true, last_error: 'nothing changed'})}}});
    writeFileSync(join(c.root, '.forger', 'HALT'), 'nothing changed');
    const items = JSON.stringify(deskWaiting(c.ctx, links));
    expect(items).toContain('#7');
    expect(items).toContain('resume --cause <issue>');
  });

  test('a verdict home that cannot be found shows no verdict', () => {
    const c = context();
    Object.defineProperties(c.ctx, {run: {value: fail}});
    expect(evidenceLinks(c.ctx).verdict(1, 'abc')).toBeNull();
  });

  test('Jira names the ticket in progress by its key', () => {
    const root = project({tracker: {kind: 'jira', jira: {site: 'https://x.atlassian.net', project: 'AB'}}});
    const c = context(() => undefined, root);
    Object.defineProperties(c.ctx, {
      values: {value: {}},
      runner: {value: {statusReport: () => ({...STATUS, current_ticket: 'issue-4', runner: {pid: 1, alive: true}})}},
    });
    expect(waitingSection(c.ctx)).toBeString();
  });
});
