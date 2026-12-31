import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {githubTracker} from '../tracker';
import {checkTicketText, refuseUncheckable, uiStatesOf} from './ticket-check';

const target = {intakeLabel: 'ready-for-agent', backlogFile: '/none'};

/** A tracker that answers the label reads the relabel check makes. */
function fakeTracker() {
  const commands: string[] = [];
  const run = (cmd: string): string => {
    commands.push(cmd);
    return cmd.includes('--json labels') ? 'needs-info\n' : '';
  };
  return {run, commands};
}

describe('uiStatesOf', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  });
  function withUi(content: string | null): string {
    const root = mkdtempSync(join(tmpdir(), 'forger-ui-states-'));
    dirs.push(root);
    mkdirSync(join(root, '.forger'));
    if (content !== null) writeFileSync(join(root, '.forger/ui.json'), content);
    return root;
  }

  test('reads string and named-object states, skipping the rest', () => {
    expect(uiStatesOf(withUi(JSON.stringify({states: ['home', {name: 'empty-cart'}, {route: '/x'}, 3]})))).toEqual(['home', 'empty-cart']);
  });

  test('no file, no states array or malformed JSON give no states', () => {
    expect(uiStatesOf(withUi(null))).toEqual([]);
    expect(uiStatesOf(withUi(JSON.stringify({states: 'home'})))).toEqual([]);
    expect(uiStatesOf(withUi('{not json'))).toEqual([]);
  });
});

describe('refuseUncheckable', () => {
  test('relabels a failing ticket needs-info and names the criteria; leaves a passing one', () => {
    const t = fakeTracker();
    const out = refuseUncheckable(
      githubTracker(t.run),
      target,
      [
        {id: 'issue-1', body: '## Acceptance\n- [ ] Relief sharpens'},
        {id: 'issue-2', body: '## Acceptance\n- [ ] Gates green'},
        {id: 'issue-3', body: null},
      ],
      {}
    );
    expect(out.refused.map(r => r.ticket)).toEqual(['issue-1']);
    expect(t.commands.some(c => c.includes('gh issue edit 1') && c.includes("--add-label 'needs-info'"))).toBe(true);
    expect(t.commands.some(c => c.includes('gh issue comment 1') && c.includes('Relief sharpens'))).toBe(true);
    expect(t.commands.some(c => c.includes('issue edit 2') || c.includes('comment 2'))).toBe(false);
  });

  test('a tracker failure leaves the ticket queued and is reported', () => {
    const out = refuseUncheckable(githubTracker(() => { throw new Error('gh down'); }), target, [{id: 'issue-1', body: '## Acceptance\n- [ ] nice'}], {});
    expect(out.refused).toEqual([]);
    expect(out.errors[0]).toContain('issue-1');
  });
});

describe('refuseUncheckable on a ticket that cannot be built as written', () => {
  test('refuses a large ticket with checkable criteria, and says why without faulting them', () => {
    const t = fakeTracker();
    const out = refuseUncheckable(githubTracker(t.run), target, [{id: 'issue-4', body: '## Acceptance\n- [ ] Gates green', effort: 'large'}], {});
    expect(out.refused.map(r => r.ticket)).toEqual(['issue-4']);
    const comment = t.commands.find(c => c.includes('gh issue comment 4'));
    expect(comment).toContain('Not split:');
    expect(comment).not.toContain('cannot be checked');
  });
});

describe('refuseUncheckable on a guard that reaches further than its ticket', () => {
  test('refuses it before a pick and names the file in the comment', () => {
    const t = fakeTracker();
    const body = '## Acceptance\n- [ ] Gates green\n\n## Guards\n\nReach: git grep -l fetch\n';
    const out = refuseUncheckable(githubTracker(t.run), target, [{id: 'issue-5', body}], {search: () => ({stdout: 'src/b.ts', stderr: '', exitCode: 0})});
    expect(out.refused.map(r => r.ticket)).toEqual(['issue-5']);
    expect(t.commands.find(c => c.includes('gh issue comment 5'))).toContain('src/b.ts');
  });
});

describe('checkTicketText', () => {
  const criteria = '## Acceptance\n\n- [ ] `a.test.ts` covers a blank line\n\n## Guards\n\nnone\n\n## Placement\n\nnone\n';
  const forty = `${Array.from({length: 40}, () => 'word').join(' ')}.`;

  test('a ticket that starts with a placeholder warns and still passes', () => {
    const r = checkTicketText(`<what must change>\n\n${criteria}`);
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual(['the first line is a placeholder; start with the answer: "<what must change>"']);
  });

  test('a ticket with a 40-word sentence warns and still passes', () => {
    const r = checkTicketText(`${forty}\n\n${criteria}`);
    expect(r.ok).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('40 words (limit 25)');
  });
});
