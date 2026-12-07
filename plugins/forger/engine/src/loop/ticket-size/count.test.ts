import {describe, expect, test} from 'bun:test';

import {DEFAULT_CONFIG} from '../../config';
import {checkTicketCriteria} from '../criteria';
import {criterionOptions} from '../ticket-check';

const ticket = (count: number): string =>
  `## Acceptance\n\n${Array.from({length: count}, (_, i) => `- [ ] Test \`case ${i}\` passes`).join('\n')}\n\n## Guards\n\nnone\n\n## Placement\n\nnone\n`;
const warned = (count: number, maxCount = 3): string[] => checkTicketCriteria(ticket(count), {maxCount}).warnings;

describe('the criteria count', () => {
  test('check ticket warns for a ticket with more criteria than criteria.max_count', () => {
    const options = criterionOptions('/nowhere', {...DEFAULT_CONFIG, criteria: {subjective_words: [], max_count: 3}});
    expect(checkTicketCriteria(ticket(4), options).warnings).toEqual([
      '4 acceptance criteria, over the limit of 3 (criteria.max_count): a ticket this long is usually more than one slice',
    ]);
  });

  test('a ticket at the limit gets no warning', () => {
    expect(warned(3)).toEqual([]);
  });

  test('the warning does not refuse the ticket', () => {
    const check = checkTicketCriteria(ticket(4), {maxCount: 3});
    expect(check.warnings).toHaveLength(1);
    expect(check.ok).toBe(true);
    expect(check.problems).toEqual([]);
  });
});
