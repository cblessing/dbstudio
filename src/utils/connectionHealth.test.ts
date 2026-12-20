import test from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseConnection } from '../types/database';
import {
  DEFAULT_STALE_THRESHOLD_MS,
  applyQueryHealthOutcome,
  formatElapsedSinceVerified,
  isConnectionStale,
  isConnectionTransportError,
  updateConnectionListHealth,
} from './connectionHealth';

const BASE_NOW = 1_700_000_000_000;

function makeLiveConn(overrides?: Partial<DatabaseConnection>): DatabaseConnection {
  return {
    id: 'conn_pg',
    name: 'Local PG',
    type: 'postgres',
    host: '127.0.0.1',
    port: 5432,
    database: 'dbstudio',
    username: 'postgres',
    ssl: false,
    colorBadge: '#336791',
    status: 'connected',
    pingMs: 12,
    lastVerifiedAt: BASE_NOW,
    schemas: [{ name: 'public', tables: [], views: [], procedures: [] }],
    ...overrides,
  };
}

test('isConnectionStale only flags connected network connections past threshold', () => {
  assert.equal(DEFAULT_STALE_THRESHOLD_MS, 15 * 60 * 1000);
  assert.equal(isConnectionStale({ type: 'sqlite', status: 'connected', lastVerifiedAt: 0 }, BASE_NOW), false);
  assert.equal(isConnectionStale({ type: 'duckdb', status: 'connected', lastVerifiedAt: 0 }, BASE_NOW), false);
  assert.equal(isConnectionStale({ type: 'postgres', status: 'disconnected', lastVerifiedAt: 0 }, BASE_NOW), false);
  assert.equal(isConnectionStale({ type: 'postgres', status: 'connecting', lastVerifiedAt: 0 }, BASE_NOW), false);
  assert.equal(isConnectionStale({ type: 'postgres', status: 'connected' }, BASE_NOW), false);

  const fresh = makeLiveConn({ lastVerifiedAt: BASE_NOW - DEFAULT_STALE_THRESHOLD_MS + 1 });
  const stale = makeLiveConn({ lastVerifiedAt: BASE_NOW - DEFAULT_STALE_THRESHOLD_MS });
  assert.equal(isConnectionStale(fresh, BASE_NOW), false);
  assert.equal(isConnectionStale(stale, BASE_NOW), true);
  assert.equal(isConnectionStale(makeLiveConn({ lastVerifiedAt: BASE_NOW - 5000 }), BASE_NOW, 4000), true);
});

test('formatElapsedSinceVerified formats seconds, minutes, hours, and days', () => {
  assert.equal(formatElapsedSinceVerified(BASE_NOW + 1000, BASE_NOW), 'just now');
  assert.equal(formatElapsedSinceVerified(BASE_NOW - 30_000, BASE_NOW), 'just now');
  assert.equal(formatElapsedSinceVerified(BASE_NOW - 18 * 60_000, BASE_NOW), '18m ago');
  assert.equal(formatElapsedSinceVerified(BASE_NOW - 3 * 3_600_000, BASE_NOW), '3h ago');
  assert.equal(formatElapsedSinceVerified(BASE_NOW - 2 * 86_400_000, BASE_NOW), '2d ago');
});

test('isConnectionTransportError distinguishes transport/auth errors from SQL errors', () => {
  assert.equal(isConnectionTransportError(undefined), false);
  assert.equal(isConnectionTransportError(null), false);
  assert.equal(isConnectionTransportError(''), false);

  for (const err of [
    'connect ECONNREFUSED 127.0.0.1:5432',
    'read ECONNRESET',
    'connect ETIMEDOUT 10.0.0.1:1433',
    'socket hang up',
    'Connection terminated unexpectedly',
    'SSH tunnel authentication failed',
    'password authentication failed for user "postgres"',
    'Login failed for user \'sa\'',
    'ORA-03113: end-of-file on communication channel',
    'Live connection "conn_pg" is not registered.',
  ]) {
    assert.equal(isConnectionTransportError(err), true, `Expected transport error for: ${err}`);
  }

  for (const sqlErr of [
    'no such table: nonexistent',
    'syntax error at or near "FROM"',
    'duplicate key value violates unique constraint',
    'column "foo" does not exist',
  ]) {
    assert.equal(isConnectionTransportError(sqlErr), false, `Expected SQL error for: ${sqlErr}`);
  }
});

test('applyQueryHealthOutcome and updateConnectionListHealth handle success, transport failure, and SQL errors', () => {
  const embedded = makeLiveConn({ id: 'c_sql', type: 'sqlite', status: 'connected', pingMs: 1 });
  assert.equal(applyQueryHealthOutcome(embedded, { error: 'ECONNREFUSED' }, BASE_NOW), embedded);

  const live = makeLiveConn({ status: 'connected', pingMs: 20, lastVerifiedAt: BASE_NOW - 10_000 });
  const okTimed = applyQueryHealthOutcome(live, { executionTimeMs: 4.2 }, BASE_NOW);
  assert.equal(okTimed.status, 'connected');
  assert.equal(okTimed.pingMs, 4);
  assert.equal(okTimed.lastVerifiedAt, BASE_NOW);

  const okUntimed = applyQueryHealthOutcome(live, {}, BASE_NOW);
  assert.equal(okUntimed.pingMs, 20);
  assert.equal(okUntimed.lastVerifiedAt, BASE_NOW);

  const dropped = applyQueryHealthOutcome(live, { error: 'connect ECONNREFUSED' }, BASE_NOW);
  assert.equal(dropped.status, 'disconnected');
  assert.equal(dropped.pingMs, undefined);
  assert.equal(dropped.lastVerifiedAt, undefined);

  const sqlError = applyQueryHealthOutcome(live, { error: 'syntax error near SELECT' }, BASE_NOW);
  assert.equal(sqlError.status, 'connected');
  assert.equal(sqlError.lastVerifiedAt, BASE_NOW);

  const list = [embedded, live];
  const noMatch = updateConnectionListHealth(list, 'missing', { executionTimeMs: 3 }, BASE_NOW);
  assert.equal(noMatch.changed, false);
  assert.equal(noMatch.connections, list);

  const unchangedEmbedded = updateConnectionListHealth(list, 'c_sql', { error: 'ECONNREFUSED' }, BASE_NOW);
  assert.equal(unchangedEmbedded.changed, false);

  const updated = updateConnectionListHealth(list, 'conn_pg', { error: 'ECONNREFUSED' }, BASE_NOW);
  assert.equal(updated.changed, true);
  assert.equal(updated.connections[1].status, 'disconnected');
});
