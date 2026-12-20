import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveConnectionService } from './drivers/connectionService';
import { LiveDatabaseDriver } from './drivers/types';
import {
  applyStartupProbeResult,
  groupLiveTablesIntoSchemas,
  prepareConnectionsForStartup,
  restoreAndVerifyLiveConnections,
  toLiveConnectionConfig,
} from './startupConnections';

function createMemorySecrets() {
  const map = new Map<string, string>();
  return {
    get: async (k: string) => map.get(k),
    store: async (k: string, v: string) => {
      map.set(k, v);
    },
    delete: async (k: string) => {
      map.delete(k);
    },
  };
}

function makeStubDriver(overrides?: Partial<LiveDatabaseDriver>): LiveDatabaseDriver {
  return {
    testConnection: async () => ({
      success: true,
      latencyMs: 12.4,
      version: 'SQL Server 2022',
      message: 'ok',
    }),
    executeQuery: async (_cfg, _pw, query) => ({
      columns: [],
      rows: [],
      executionTimeMs: 1,
      fetchTimeMs: 1,
      rowCount: 0,
      query,
    }),
    introspectSchema: async () => [
      {
        name: 'Orders',
        schema: 'dbo',
        rowCount: 5,
        columns: [{ name: 'id', type: 'INT', nullable: false, primaryKey: true }],
      },
    ],
    ...overrides,
  };
}

test('toLiveConnectionConfig normalizes booleans and excludes secrets', () => {
  const cfg = toLiveConnectionConfig({
    id: 'c1',
    type: 'sqlserver',
    host: '127.0.0.1',
    port: 1433,
    database: 'master',
    username: 'sa',
    password: 'secret',
    ssl: true,
    rejectUnauthorized: false,
  });
  assert.deepEqual(cfg, {
    id: 'c1',
    type: 'sqlserver',
    host: '127.0.0.1',
    port: 1433,
    database: 'master',
    username: 'sa',
    ssl: true,
    rejectUnauthorized: false,
    ssh: undefined,
  });
  assert.equal('password' in cfg, false);

  const defaults = toLiveConnectionConfig({ id: 'c2', type: 'postgres', host: 'localhost', port: 5432, database: 'db', username: 'pg' });
  assert.equal(defaults.ssl, false);
  assert.equal(defaults.rejectUnauthorized, true);
});

test('prepareConnectionsForStartup resets stale live connections to connecting and preserves disconnected/embedded', () => {
  const input = [
    null,
    'invalid',
    { id: 'sqlite1', type: 'sqlite', status: 'connected', pingMs: 1 },
    { id: 'mssql1', type: 'sqlserver', status: 'connected', pingMs: 8 },
    { id: 'pg1', type: 'postgres', status: 'connecting', pingMs: 4 },
    { id: 'mysql1', type: 'mysql' },
    { id: 'redis1', type: 'redis', status: 'disconnected', pingMs: 2 },
  ];

  const out = prepareConnectionsForStartup(input);
  assert.equal(out[0], null);
  assert.equal(out[1], 'invalid');
  assert.deepEqual(out[2], { id: 'sqlite1', type: 'sqlite', status: 'connected', pingMs: 1 });
  assert.deepEqual(out[3], { id: 'mssql1', type: 'sqlserver', status: 'connecting', pingMs: undefined, lastVerifiedAt: undefined });
  assert.deepEqual(out[4], { id: 'pg1', type: 'postgres', status: 'connecting', pingMs: undefined, lastVerifiedAt: undefined });
  assert.deepEqual(out[5], { id: 'mysql1', type: 'mysql', status: 'connecting', pingMs: undefined, lastVerifiedAt: undefined });
  assert.deepEqual(out[6], { id: 'redis1', type: 'redis', status: 'disconnected', pingMs: undefined, lastVerifiedAt: undefined });
});

test('groupLiveTablesIntoSchemas handles empty lists, sorting, fallback names, and preserved objects', () => {
  const empty = groupLiveTablesIntoSchemas([], 'dbo', [
    { name: 'dbo', tables: [], views: [{ name: 'v_old' }], procedures: [{ name: 'sp_old' }], functions: [{ name: 'fn_old' }], packages: [{ name: 'pkg_old' }] },
  ]);
  assert.deepEqual(empty, [
    {
      name: 'dbo',
      tables: [],
      views: [{ name: 'v_old' }],
      procedures: [{ name: 'sp_old' }],
      functions: [{ name: 'fn_old' }],
      packages: [{ name: 'pkg_old' }],
    },
  ]);

  const grouped = groupLiveTablesIntoSchemas(
    [
      { name: 'z_tbl', schema: 'sales', rowCount: 0, columns: [] },
      { name: 'a_tbl', schema: 'alpha', rowCount: 0, columns: [] },
      { name: 'b_tbl', schema: 'alpha', rowCount: 0, columns: [] },
      { name: 'main_tbl', rowCount: 0, columns: [] },
      { name: 'second_main', schema: '   ', rowCount: 0, columns: [] },
    ],
    'dbo',
    [
      { name: 'sales', tables: [], views: [{ name: 'v_sales' }], procedures: [] },
      { tables: [] },
    ]
  );

  assert.deepEqual(
    grouped.map((s) => s.name),
    ['dbo', 'alpha', 'sales']
  );
  assert.deepEqual(
    grouped[0].tables.map((t: any) => t.name),
    ['main_tbl', 'second_main']
  );
  assert.deepEqual(
    grouped[1].tables.map((t: any) => t.name),
    ['a_tbl', 'b_tbl']
  );
  assert.deepEqual(grouped[2].views, [{ name: 'v_sales' }]);

  const emptyNoExisting = groupLiveTablesIntoSchemas([], 'public');
  assert.deepEqual(emptyNoExisting, [{ name: 'public', tables: [], views: [], procedures: [] }]);
});

test('applyStartupProbeResult transitions connecting connections and ignores stale probes', () => {
  const initial = [
    null,
    { id: 'c_mssql', type: 'sqlserver', status: 'connecting', version: 'old', schemas: [] },
    { id: 'c_pg', type: 'postgres', status: 'connecting', version: 'PG' },
    { id: 'c_other', type: 'mysql', status: 'connecting', version: 'MySQL' },
    { id: 'c_manual', type: 'postgres', status: 'disconnected', schemas: [] },
  ];

  // Connected with introspected tables (default fallback schema 'dbo' for sqlserver)
  const okWithTables = applyStartupProbeResult(initial, {
    id: 'c_mssql',
    connected: true,
    pingMs: 15,
    version: 'SQL Server 2022',
    tables: [{ name: 'Customers', schema: 'dbo', rowCount: 2, columns: [] }],
  });
  assert.equal(okWithTables.changed, true);
  assert.equal(okWithTables.connections[1].status, 'connected');
  assert.equal(okWithTables.connections[1].pingMs, 15);
  assert.equal(okWithTables.connections[1].version, 'SQL Server 2022');
  assert.equal(typeof okWithTables.connections[1].lastVerifiedAt, 'number');
  assert.equal(okWithTables.connections[1].schemas[0].name, 'dbo');
  assert.equal(okWithTables.connections[1].schemas[0].tables[0].name, 'Customers');

  // Connected with tables === null preserves existing schemas and version fallback
  const okNoTables = applyStartupProbeResult(okWithTables.connections, {
    id: 'c_pg',
    connected: true,
    pingMs: 9,
    tables: null,
  });
  assert.equal(okNoTables.changed, true);
  assert.equal(okNoTables.connections[2].status, 'connected');
  assert.equal(okNoTables.connections[2].version, 'PG');

  // Connected with tables for postgres/other exercises default schema fallback branches
  const okPgTables = applyStartupProbeResult(initial, {
    id: 'c_pg',
    connected: true,
    pingMs: 5,
    tables: [],
  });
  assert.equal(okPgTables.connections[2].schemas[0].name, 'public');

  const okMysqlTables = applyStartupProbeResult(initial, {
    id: 'c_other',
    connected: true,
    pingMs: 5,
    tables: [],
  });
  assert.equal(okMysqlTables.connections[3].schemas[0].name, 'main');

  // Failed probe marks disconnected
  const failed = applyStartupProbeResult(initial, { id: 'c_mssql', connected: false });
  assert.equal(failed.changed, true);
  assert.equal(failed.connections[1].status, 'disconnected');
  assert.equal(failed.connections[1].pingMs, undefined);
  assert.equal(failed.connections[1].lastVerifiedAt, undefined);

  // Stale probe after manual disconnect is ignored
  const stale = applyStartupProbeResult(initial, { id: 'c_manual', connected: true, pingMs: 2 });
  assert.equal(stale.changed, false);
  assert.equal(stale.connections, initial);
});

test('restoreAndVerifyLiveConnections registers all live connections and probes only connecting ones', async () => {
  const results: any[] = [];

  // Empty/undefined inputs return cleanly
  const emptySvc = new LiveConnectionService(createMemorySecrets());
  await restoreAndVerifyLiveConnections(emptySvc, undefined, (r) => results.push(r));
  await restoreAndVerifyLiveConnections(emptySvc, [{ id: 's1', type: 'sqlite', status: 'connected' }], (r) => results.push(r));
  assert.equal(results.length, 0);

  const testedIds: string[] = [];
  const service = new LiveConnectionService(createMemorySecrets(), {
    sqlserver: makeStubDriver({
      testConnection: async (cfg) => {
        testedIds.push(cfg.id);
        return { success: true, latencyMs: 0.4, version: 'MSSQL 16', message: 'ok' };
      },
    }),
    postgres: makeStubDriver({
      testConnection: async (cfg) => {
        testedIds.push(cfg.id);
        if (cfg.id === 'pg_fail') return { success: false, latencyMs: 0, message: 'refused' };
        if (cfg.id === 'pg_throw') throw new Error('socket hang up');
        return { success: true, latencyMs: 7.2, version: 'PG 16', message: 'ok' };
      },
      introspectSchema: async () => {
        throw new Error('introspect denied');
      },
    }),
    mysql: makeStubDriver({
      testConnection: async (cfg) => {
        testedIds.push(cfg.id);
        return { success: true, latencyMs: 1, message: 'ok' };
      },
    }),
  });

  // Cover saveConnection validation failure swallow branch using an invalid port on a live connection
  const conns = [
    null,
    { id: 'sqlite_1', type: 'sqlite', status: 'connected' },
    { id: 'mssql_ok', type: 'sqlserver', host: '127.0.0.1', port: 1433, database: 'master', username: 'sa', status: 'connecting' },
    { id: 'pg_introspect_fail', type: 'postgres', host: '127.0.0.1', port: 5432, database: 'db', username: 'pg', status: 'connecting' },
    { id: 'pg_fail', type: 'postgres', host: '127.0.0.1', port: 5432, database: 'db', username: 'pg', status: 'connecting' },
    { id: 'pg_throw', type: 'postgres', host: '127.0.0.1', port: 5432, database: 'db', username: 'pg', status: 'connecting' },
    { id: 'mysql_off', type: 'mysql', host: '127.0.0.1', port: 3306, database: 'db', username: 'root', status: 'disconnected' },
    { id: 'mysql_invalid', type: 'mysql', host: '127.0.0.1', port: -1, database: 'db', username: 'root', status: 'disconnected' },
  ];

  // Override testConnection on service directly for pg_throw so we hit the catch block in probeSingleLiveConnection
  const origTest = service.testConnection.bind(service);
  service.testConnection = async (rawCfg: any) => {
    if (rawCfg.id === 'pg_throw') throw new Error('unexpected error');
    return origTest(rawCfg);
  };

  await restoreAndVerifyLiveConnections(service, conns, (r) => results.push(r));

  // Disconnected live connection is still registered so manual Connect works
  assert.equal(service.hasConnection('mysql_off'), true);
  assert.equal(testedIds.includes('mysql_off'), false);

  const byId = new Map(results.map((r) => [r.id, r]));
  assert.deepEqual(byId.get('mssql_ok'), {
    id: 'mssql_ok',
    connected: true,
    pingMs: 1,
    version: 'MSSQL 16',
    tables: [
      {
        name: 'Orders',
        schema: 'dbo',
        rowCount: 5,
        columns: [{ name: 'id', type: 'INT', nullable: false, primaryKey: true }],
      },
    ],
  });
  assert.deepEqual(byId.get('pg_introspect_fail'), {
    id: 'pg_introspect_fail',
    connected: true,
    pingMs: 7,
    version: 'PG 16',
    tables: null,
  });
  assert.deepEqual(byId.get('pg_fail'), { id: 'pg_fail', connected: false });
  assert.deepEqual(byId.get('pg_throw'), { id: 'pg_throw', connected: false });
});
