import {describe, expect, test} from 'bun:test';

import {decideLease, holderPid, leaseFor, viewLease, type Lease, type LocalProbe} from './lease';

const lease: Lease = {
  holder: 'a',
  host: 'host-a',
  acquired_at: '2026-01-01T00:00:00.000Z',
  renewed_at: '2026-01-01T00:10:00.000Z',
  ttl_seconds: 900,
};
const at = (iso: string) => new Date(iso);

describe('decideLease', () => {
  test.each([
    ['no lease', null, 'b', '2026-01-01T00:11:00.000Z', {action: 'acquire'}],
    ['own lease, live', lease, 'a', '2026-01-01T00:11:00.000Z', {action: 'renew'}],
    ['own lease, expired', lease, 'a', '2026-01-01T09:00:00.000Z', {action: 'renew'}],
    [
      'live foreign lease',
      lease,
      'b',
      '2026-01-01T00:24:59.000Z',
      {action: 'refuse', holder: 'a', expiresAt: '2026-01-01T00:25:00.000Z'},
    ],
    [
      'expired at the boundary',
      lease,
      'b',
      '2026-01-01T00:25:00.000Z',
      {action: 'takeover', previousHolder: 'a', previousHost: 'host-a'},
    ],
    [
      'expired foreign lease',
      lease,
      'b',
      '2026-01-01T03:00:00.000Z',
      {action: 'takeover', previousHolder: 'a', previousHost: 'host-a'},
    ],
    ['garbage: a string', 'nope', 'b', '2026-01-01T00:11:00.000Z', {action: 'acquire'}],
    ['garbage: missing fields', {holder: 'a'}, 'b', '2026-01-01T00:11:00.000Z', {action: 'acquire'}],
    [
      'garbage: bad time',
      {...lease, renewed_at: 'yesterday'},
      'b',
      '2026-01-01T00:11:00.000Z',
      {action: 'acquire'},
    ],
    [
      'garbage: zero ttl',
      {...lease, ttl_seconds: 0},
      'b',
      '2026-01-01T00:11:00.000Z',
      {action: 'acquire'},
    ],
  ])('%s', (_name, input, self, now, expected) => {
    expect(decideLease(input, self, at(now))).toEqual(expected as never);
  });

  test('does not read the clock: same inputs, same answer', () => {
    const now = at('2026-01-01T00:11:00.000Z');
    expect(decideLease(lease, 'b', now)).toEqual(decideLease(lease, 'b', now));
  });
});

describe('a lease held by a dead local engine', () => {
  const mine: Lease = {...lease, holder: 'host-a:4242:ab12cd34', host: 'host-a'};
  const now = at('2026-01-01T00:11:00.000Z');
  const local = (alive: boolean): {host: string; isAlive: () => boolean} => ({host: 'host-a', isAlive: () => alive});

  test('is taken over before it expires', () => {
    expect(decideLease(mine, 'b', now, local(false))).toEqual({action: 'takeover', previousHolder: mine.holder, previousHost: 'host-a'});
  });
  test('is refused while its pid lives', () => {
    expect(decideLease(mine, 'b', now, local(true)).action).toBe('refuse');
  });
  test('from another host is refused though the pid is gone here', () => {
    expect(decideLease(mine, 'b', now, {host: 'host-b', isAlive: () => false}).action).toBe('refuse');
  });
  test('a holder without a pid is left to expire', () => {
    expect(decideLease({...mine, holder: 'odd'}, 'b', now, local(false)).action).toBe('refuse');
  });
  test('holderPid reads host:pid:nonce', () => {
    expect(holderPid('host-a:4242:ab12cd34')).toBe(4242);
    expect(holderPid('odd')).toBe(null);
  });
});

describe('viewLease', () => {
  const probe = (host: string, alive: boolean): LocalProbe => ({host, isAlive: () => alive});
  const mine: Lease = {...lease, holder: 'host-a:4242:ab12cd34', host: 'host-a'};
  const now = at('2026-01-01T00:11:00.000Z');
  test.each([
    ['none', null, probe('host-a', true), 'none'],
    ['own live', mine, probe('host-a', true), 'own'],
    ['stale local', mine, probe('host-a', false), 'stale_local'],
    ['live elsewhere', mine, probe('host-b', false), 'live_elsewhere'],
    ['expired', {...mine, renewed_at: '2025-01-01T00:00:00.000Z'}, probe('host-b', false), 'expired'],
  ])('%s', (_n, input, probe, state) => {
    expect(viewLease(input, now, probe).state).toBe(state as never);
  });
  test('reports holder and expiry', () => {
    expect(viewLease(mine, now, probe('host-b', true))).toEqual({
      state: 'live_elsewhere',
      holder: mine.holder,
      host: 'host-a',
      expires_at: '2026-01-01T00:25:00.000Z',
    });
  });
});

describe('a lease in the old form', () => {
  const old: Lease = {...lease, holder: 'desk:4242:ab12cd34', host: 'desk'};
  const now = at('2026-01-01T00:11:00.000Z');
  const here = (alive: boolean): LocalProbe => ({host: 'm-0123456789abcdef', oldHost: 'desk', isAlive: () => alive});

  test('a lease in the old form is still honoured', () => {
    expect(decideLease(old, 'b', now, here(true)).action).toBe('refuse');
    expect(decideLease(old, 'b', now, {...here(false), oldHost: 'laptop'}).action).toBe('refuse');
    expect(decideLease(old, 'b', now, here(false)).action).toBe('takeover');
    expect(decideLease(old, 'b', at('2026-01-01T00:25:00.000Z'), here(true)).action).toBe('takeover');
  });

  test('is seen as this machine\'s own, under its id', () => {
    expect(viewLease(old, now, here(true))).toMatchObject({state: 'own', host: 'm-0123456789abcdef'});
    expect(viewLease(old, now, here(false)).state).toBe('stale_local');
    expect(viewLease(old, now, {...here(true), oldHost: 'laptop'})).toMatchObject({state: 'live_elsewhere', host: 'desk'});
  });
});

test('the configured name is stored on a claim and kept in the view', () => {
  const now = at('2026-01-01T00:11:00.000Z');
  const made = leaseFor({action: 'acquire'}, null, {self: 'a', host: 'm', oldHost: 'desk', name: 'build box', ttlSeconds: 900, now});
  expect(made).toMatchObject({host: 'm', name: 'build box'});
  expect(JSON.stringify(made)).not.toContain('desk');
  expect(viewLease(made, now, {host: 'other', isAlive: () => true})).toMatchObject({state: 'live_elsewhere', name: 'build box'});
});
