import {describe, expect, test} from 'bun:test';

import {terminalEvent, type EventKind} from '../../loop';
import {limitRestarts, restartLimitText, startsSinceProgress} from './guard';

let n = 0;
const at = () => new Date(Date.UTC(2000, 0, 1, 0, n++));
const ev = (event: EventKind) => terminalEvent(event, 1, 'issue-1', 'why', at());
const start = () => ev('engine_started');
const START = [{step: 'start' as const}];

describe('the restart guard', () => {
  test('three starts that each end in a hand-off to the owner do not reach the restart limit', () => {
    const events = [start(), ev('owner_review'), ev('completed'), start(), ev('owner_review'), start(), ev('owner_review'), start()];
    expect(startsSinceProgress(events)).toHaveLength(1);
    expect(limitRestarts(START, events, 3)).toEqual(START);
  });

  test('an owner_merged event resets the count of starts', () => {
    const events = [start(), start(), start(), ev('owner_merged'), start()];
    expect(startsSinceProgress(events)).toHaveLength(1);
    expect(limitRestarts(START, events, 3)).toEqual(START);
  });

  test('three starts with no merge and no hand-off queue restart_limit', () => {
    const events = [start(), ev('stopped'), start(), ev('completed'), start()];
    const [step] = limitRestarts(START, events, 3);
    expect(step).toMatchObject({step: 'queue', item: {kind: 'restart_limit'}});
  });

  test('restart_limit names each start it counted and how its run ended', () => {
    const events = [start(), ev('stopped'), start(), ev('completed'), start()];
    const text = restartLimitText(events, 3);
    const counted = startsSinceProgress(events);
    expect(counted).toHaveLength(3);
    expect(text).toContain(`${counted[0]!.at} (why): stopped`);
    expect(text).toContain(`${counted[1]!.at} (why): completed`);
    expect(text).toContain(`${counted[2]!.at} (why): no end recorded`);
  });
});

describe('the restart limit and the other steps', () => {
  test('a step that starts no engine is kept as it is', () => {
    const events = [start(), start(), start()];
    const [kept, queued] = limitRestarts([{step: 'recover'}, {step: 'restart'}], events, 3);
    expect(kept).toEqual({step: 'recover'});
    expect(queued).toMatchObject({step: 'queue', item: {kind: 'restart_limit'}});
  });
});
