import { DatabaseConnection } from '../types/database';
import { isNetworkDatabaseType } from './liveBridge';

export const DEFAULT_STALE_THRESHOLD_MS = 15 * 60 * 1000;

const TRANSPORT_ERROR_PATTERN =
  /\b(?:econnrefused|econnreset|etimedout|ehostunreach|enetunreach|enotfound|epipe|eai_again|socket hang up|connection terminated|connection closed|connection refused|connection reset|connection lost|connection timed out|connect timeout|server closed the connection|failed to connect|cannot connect|could not connect|unable to connect|not connected|connection error|broken pipe|network error|timed out|ssh tunnel|ssh authentication|bastion|all configured authentication methods failed|password authentication failed|access denied for user|login failed for user|ora-01017|ora-12154|ora-12514|ora-12541|ora-03113|ora-03114|noauth|wrongpass|authentication failed|is not registered)\b/i;

export function isConnectionStale(
  conn: Pick<DatabaseConnection, 'type' | 'status' | 'lastVerifiedAt'>,
  now = Date.now(),
  staleThresholdMs = DEFAULT_STALE_THRESHOLD_MS
): boolean {
  if (!isNetworkDatabaseType(conn.type)) return false;
  if (conn.status !== 'connected') return false;
  if (typeof conn.lastVerifiedAt !== 'number') return false;
  return now - conn.lastVerifiedAt >= staleThresholdMs;
}

export function formatElapsedSinceVerified(
  lastVerifiedAt: number,
  now = Date.now()
): string {
  const elapsedMs = Math.max(0, now - lastVerifiedAt);
  if (elapsedMs < 60_000) return 'just now';
  if (elapsedMs < 3_600_000) return `${Math.floor(elapsedMs / 60_000)}m ago`;
  if (elapsedMs < 86_400_000) return `${Math.floor(elapsedMs / 3_600_000)}h ago`;
  return `${Math.floor(elapsedMs / 86_400_000)}d ago`;
}

export function isConnectionTransportError(
  errorMessage: string | undefined | null
): boolean {
  if (!errorMessage) return false;
  return TRANSPORT_ERROR_PATTERN.test(errorMessage);
}

export function applyQueryHealthOutcome(
  conn: DatabaseConnection,
  outcome: { error?: string; executionTimeMs?: number },
  now = Date.now()
): DatabaseConnection {
  if (!isNetworkDatabaseType(conn.type)) return conn;
  if (!outcome.error) {
    const pingMs =
      typeof outcome.executionTimeMs === 'number'
        ? Math.max(1, Math.round(outcome.executionTimeMs))
        : conn.pingMs;
    return { ...conn, status: 'connected', pingMs, lastVerifiedAt: now };
  }
  if (isConnectionTransportError(outcome.error)) {
    return { ...conn, status: 'disconnected', pingMs: undefined, lastVerifiedAt: undefined };
  }
  return { ...conn, status: 'connected', lastVerifiedAt: now };
}

export function updateConnectionListHealth(
  connections: DatabaseConnection[],
  connId: string,
  outcome: { error?: string; executionTimeMs?: number },
  now = Date.now()
): { connections: DatabaseConnection[]; changed: boolean } {
  let changed = false;
  const next = connections.map((conn) => {
    if (conn.id !== connId) return conn;
    const updated = applyQueryHealthOutcome(conn, outcome, now);
    if (updated !== conn) changed = true;
    return updated;
  });
  return { connections: changed ? next : connections, changed };
}
