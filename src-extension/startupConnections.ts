import { LiveConnectionService } from './drivers/connectionService';
import { LiveSchemaTable, isLiveDriverType } from './drivers/types';

export interface StartupProbeResult {
  id: string;
  connected: boolean;
  pingMs?: number;
  version?: string;
  tables?: LiveSchemaTable[] | null;
}

export function toLiveConnectionConfig(conn: Record<string, any>) {
  return {
    id: conn.id,
    type: conn.type,
    host: conn.host,
    port: conn.port,
    database: conn.database,
    username: conn.username,
    ssl: conn.ssl === true,
    rejectUnauthorized: conn.rejectUnauthorized !== false,
    ssh: conn.ssh,
  };
}

function defaultSchemaNameForType(type: string): string {
  if (type === 'postgres') return 'public';
  if (type === 'sqlserver') return 'dbo';
  return 'main';
}

export function prepareConnectionsForStartup(connections: any[]): any[] {
  return connections.map((conn) => {
    if (!conn || typeof conn !== 'object' || !isLiveDriverType(conn.type)) {
      return conn;
    }
    if (conn.status === 'disconnected') {
      return { ...conn, status: 'disconnected', pingMs: undefined, lastVerifiedAt: undefined };
    }
    return { ...conn, status: 'connecting', pingMs: undefined, lastVerifiedAt: undefined };
  });
}

function preserveExistingSchemaEntry(
  name: string,
  tables: LiveSchemaTable[],
  existingByName: Map<string, any>
): Record<string, any> {
  const prev = existingByName.get(name);
  const entry: Record<string, any> = {
    name,
    tables,
    views: prev?.views ?? [],
    procedures: prev?.procedures ?? [],
  };
  if (prev?.functions !== undefined) entry.functions = prev.functions;
  if (prev?.packages !== undefined) entry.packages = prev.packages;
  return entry;
}

function buildSchemaMap(
  tables: LiveSchemaTable[],
  fallbackSchemaName: string
): Map<string, LiveSchemaTable[]> {
  const bySchema = new Map<string, LiveSchemaTable[]>();
  for (const tbl of tables) {
    const schemaName = tbl.schema?.trim() || fallbackSchemaName;
    const list = bySchema.get(schemaName) ?? [];
    list.push(tbl);
    bySchema.set(schemaName, list);
  }
  return bySchema;
}

export function groupLiveTablesIntoSchemas(
  tables: LiveSchemaTable[],
  fallbackSchemaName: string,
  existingSchemas?: any[]
): any[] {
  const existingByName = new Map(
    (existingSchemas ?? []).map((s: any) => [String(s?.name ?? ''), s])
  );
  if (tables.length === 0) {
    return [preserveExistingSchemaEntry(fallbackSchemaName, [], existingByName)];
  }

  const bySchema = buildSchemaMap(tables, fallbackSchemaName);
  const sortedNames = Array.from(bySchema.keys()).sort((a, b) => {
    if (a === fallbackSchemaName) return -1;
    if (b === fallbackSchemaName) return 1;
    return a.localeCompare(b);
  });

  return sortedNames.map((name) =>
    preserveExistingSchemaEntry(name, bySchema.get(name) ?? [], existingByName)
  );
}

function buildConnectedFromProbe(conn: Record<string, any>, result: StartupProbeResult): any {
  const fallbackSchema = conn.schemas?.[0]?.name ?? defaultSchemaNameForType(conn.type);
  const schemas =
    result.tables !== null && result.tables !== undefined
      ? groupLiveTablesIntoSchemas(result.tables, fallbackSchema, conn.schemas)
      : conn.schemas;
  return {
    ...conn,
    status: 'connected',
    pingMs: result.pingMs,
    version: result.version ?? conn.version,
    lastVerifiedAt: Date.now(),
    schemas,
  };
}

export function applyStartupProbeResult(
  connections: any[],
  result: StartupProbeResult
): { connections: any[]; changed: boolean } {
  let changed = false;
  const next = connections.map((conn) => {
    if (!conn || conn.id !== result.id || conn.status !== 'connecting') {
      return conn;
    }
    changed = true;
    if (!result.connected) {
      return { ...conn, status: 'disconnected', pingMs: undefined, lastVerifiedAt: undefined };
    }
    return buildConnectedFromProbe(conn, result);
  });
  return { connections: changed ? next : connections, changed };
}

async function probeSingleLiveConnection(
  service: LiveConnectionService,
  conn: Record<string, any>,
  onResult: (result: StartupProbeResult) => void
): Promise<void> {
  try {
    const res = await service.testConnection(toLiveConnectionConfig(conn));
    if (!res.success) {
      onResult({ id: conn.id, connected: false });
      return;
    }
    const tables = await service.introspectSchema(conn.id).catch(() => null);
    onResult({
      id: conn.id,
      connected: true,
      pingMs: Math.max(1, Math.round(res.latencyMs)),
      version: res.version,
      tables,
    });
  } catch {
    onResult({ id: conn.id, connected: false });
  }
}

export async function restoreAndVerifyLiveConnections(
  service: LiveConnectionService,
  connections: any[] | undefined,
  onResult: (result: StartupProbeResult) => void
): Promise<void> {
  const liveConns = (connections ?? []).filter(
    (c) => c && typeof c === 'object' && isLiveDriverType(c.type)
  );
  if (liveConns.length === 0) return;

  await Promise.all(
    liveConns.map((c) => service.saveConnection(toLiveConnectionConfig(c)).catch(() => {}))
  );

  const toVerify = liveConns.filter((c) => c.status === 'connecting');
  await Promise.all(toVerify.map((c) => probeSingleLiveConnection(service, c, onResult)));
}
