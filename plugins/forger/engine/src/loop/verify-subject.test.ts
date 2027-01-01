import {describe, expect, test} from 'bun:test';

import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {checkTicketCriteria} from './criteria';
import {closingReferenceRefusal, resolveSubject} from './verify-subject';

const base = {ticketNaming: 'closing-reference' as const, inBacklog: () => false};

describe('resolveSubject', () => {
  test('resolveSubject is told how a pull request names its ticket', () => {
    expect(resolveSubject({branch: 'feat/issue-3', body: '', ticketNaming: 'closing-reference', inBacklog: () => true})).toEqual({kind: 'ticket', ticket: 'issue-3'});
    expect(resolveSubject({branch: 'feat/issue-3', body: '', ticketNaming: 'backlog-id', inBacklog: () => true})).toEqual({kind: 'ticket', ticket: 'issue-3'});
    expect(() => resolveSubject({branch: 'feat/issue-3', body: '', ticketNaming: 'backlog-id', inBacklog: () => false})).toThrow();
  });

  test('a closing reference in the body names the ticket when the branch does not', () => {
    expect(resolveSubject({...base, branch: 'docs/x', body: 'text\n\nCloses #206\n'})).toEqual({kind: 'ticket', ticket: 'issue-206'});
  });
  const prUrl = 'https://github.com/acme/widgets/pull/9';
  const closing = (body: string) => resolveSubject({...base, branch: 'docs/x', body, prUrl});

  test('a full issue URL or owner/repo#n for this repository names the ticket', () => {
    for (const body of ['Closes https://github.com/acme/widgets/issues/7', 'Closes acme/widgets#7', 'Fixes: Acme/Widgets#7', 'Closes other/repo#1\nCloses #7']) {
      expect(closing(body)).toEqual({kind: 'ticket', ticket: 'issue-7'});
    }
  });
  test('every closing keyword the code host reads names the ticket', () => {
    for (const word of ['close', 'closes', 'closed', 'fix', 'fixes', 'fixed', 'resolve', 'resolves', 'resolved']) {
      expect(closing(`${word} #7`)).toEqual({kind: 'ticket', ticket: 'issue-7'});
    }
  });
  test('a reference to another repository or host gives no ticket', () => {
    for (const body of ['Closes https://github.com/acme/other/issues/7', 'Closes other/widgets#7', 'Closes https://example.test/acme/widgets/issues/7']) {
      expect(() => closing(body)).toThrow('cannot tell');
    }
    expect(() => resolveSubject({...base, branch: 'docs/x', body: 'Closes acme/widgets#7'})).toThrow('cannot tell');
  });
  test('the closing reference wins over the branch name', () => {
    expect(resolveSubject({...base, branch: 'feat/issue-3', body: 'Fixes #4'})).toEqual({kind: 'ticket', ticket: 'issue-4'});
  });
  test('the branch names the ticket when the body has no closing line', () => {
    expect(resolveSubject({...base, branch: 'feat/issue-3', body: 'nothing'})).toEqual({kind: 'ticket', ticket: 'issue-3'});
  });
  test('a PR with an Acceptance section and no ticket is verified against the section', () => {
    const s = resolveSubject({...base, branch: 'docs/x', body: '## Summary\n- [ ] not this\n## Acceptance\n- [ ] a\n- [ ] b\n'});
    expect(s).toEqual({kind: 'body', criteria: [{id: 'c1', text: 'a'}, {id: 'c2', text: 'b'}]});
  });
  test('checkboxes without an Acceptance heading are not criteria', () => {
    expect(() => resolveSubject({...base, branch: 'docs/x', body: '- [ ] a'})).toThrow();
  });
  test('a PR with neither is refused, naming both fixes', () => {
    expect(() => resolveSubject({...base, branch: 'wip', body: ''})).toThrow(/Closes #<n>.*## Acceptance/);
  });
  test('on a local tracker the branch feat/<id> names a backlog ticket', () => {
    const s = resolveSubject({branch: 'feat/sim-engine', body: '', ticketNaming: 'backlog-id', inBacklog: id => id === 'sim-engine'});
    expect(s).toEqual({kind: 'ticket', ticket: 'sim-engine'});
  });
  test('on a local tracker a branch outside the backlog falls back to the body, then refuses', () => {
    const local = {ticketNaming: 'backlog-id' as const, inBacklog: () => false};
    expect(resolveSubject({...local, branch: 'feat/x', body: '## Acceptance\n- [ ] a'}).kind).toBe('body');
    expect(() => resolveSubject({...local, branch: 'feat/x', body: ''})).toThrow('cannot tell');
  });
});

describe('a pull request on a tracker that names tickets by a key in the title', () => {
  const keyed = {ticketNaming: 'key-in-title' as const, inBacklog: () => false, ticketOfTitle: (t: string) => Number(/^ABC-(\d+)/.exec(t)?.[1]) || null};

  test("a pull request's ticket is read from the key in its title, then from its branch, never from a closing reference", () => {
    expect(resolveSubject({...keyed, branch: 'feat/issue-3', body: '', title: 'ABC-8: x'})).toEqual({kind: 'ticket', ticket: 'issue-8'});
    expect(resolveSubject({...keyed, branch: 'feat/issue-3', body: '', title: 'feat: x'})).toEqual({kind: 'ticket', ticket: 'issue-3'});
    expect(() => resolveSubject({...keyed, branch: 'docs/x', body: 'Closes #5', title: 'feat: x'})).toThrow(/closing reference/);
    expect(() => resolveSubject({...keyed, branch: 'feat/issue-3', body: 'Closes #5', title: 'ABC-3: x'})).toThrow(/closing reference/);
  });

  test('a full URL or owner/repo#n for this repository is refused, and one for another is not', () => {
    const prUrl = 'https://github.com/acme/widgets/pull/9';
    for (const body of ['Closes https://github.com/acme/widgets/issues/5', 'this fixes acme/widgets#5']) {
      expect(() => resolveSubject({...keyed, branch: 'feat/issue-3', body, prUrl, title: 'ABC-3: x'})).toThrow(/closing reference/);
      expect(closingReferenceRefusal('key-in-title', body)).not.toBeNull();
    }
    expect(closingReferenceRefusal('key-in-title', 'Closes other/repo#5', prUrl)).toBeNull();
    expect(closingReferenceRefusal('key-in-title', 'Closes other/repo#5, closes #6', prUrl)).toContain('"closes #6"');
  });

  test('the refusal names the closing reference and only applies to this naming', () => {
    expect(closingReferenceRefusal('key-in-title', 'text\nthis fixes #12 too')).toContain('"fixes #12"');
    expect(closingReferenceRefusal('key-in-title', 'no reference, issue #12 is related')).toBeNull();
    expect(closingReferenceRefusal('closing-reference', 'Closes #5')).toBeNull();
    expect(closingReferenceRefusal('backlog-id', 'Closes #5')).toBeNull();
  });
});

describe('the documented minimal pull request body', () => {
  const doc = readFileSync(join(import.meta.dir, '../../../../../docs/reference/engine.md'), 'utf8');
  const example = /smallest body verify accepts:\s*```markdown\n([\s\S]*?)```/.exec(doc)?.[1] ?? '';

  test('the documented minimal pull request body is read by verify with its criteria', () => {
    const subject = resolveSubject({...base, branch: 'fix/typo', body: example});
    expect(subject.kind).toBe('body');
    if (subject.kind !== 'body') return;
    expect(subject.criteria.length).toBeGreaterThan(0);
    expect(checkTicketCriteria(example).problems).toEqual([]);
  });
});
