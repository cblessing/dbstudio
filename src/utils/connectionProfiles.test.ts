import test from 'node:test';
import assert from 'node:assert/strict';
import {
  connectConnectionProfile,
  disconnectConnectionProfile,
  exportConnectionProfiles,
  parseImportedConnectionProfiles,
  persistAndVerifyLiveConnection,
  refreshLiveConnectionSchema,
  supportsErDiagram,
  getConsoleActionLabel,
  groupTablesIntoSchemas,
} from './connectionProfiles';
import { getConnectionFieldLabels } from './connectionLabels';
import { DatabaseConnection } from '../types/database';

test('supportsErDiagram and getConsoleActionLabel distinguish SQL vs NoSQL engines', () => {
  assert.equal(supportsErDiagram('postgres'), true);
  assert.equal(supportsErDiagram('oracle'), true);
  assert.equal(supportsErDiagram('mongodb'), false);
  assert.equal(supportsErDiagram('redis'), false);

  assert.equal(getConsoleActionLabel('postgres'), 'SQL Console');
  assert.equal(getConsoleActionLabel('mongodb'), 'Command Console');
  assert.equal(getConsoleActionLabel('redis'), 'Command Console');
});

test('exportConnectionProfiles excludes passwords and parseImportedConnectionProfiles validates safely', () => {
  const conns: DatabaseConnection[] = [
    {
      id: 'c1',
      name: 'Local PG',
      type: 'postgres',
      host: '127.0.0.1',
      port: 5432,
      database: 'dbstudio',
      username: 'postgres',
      password: 'SHOULD_NOT_EXPORT',
      ssl: true,
      rejectUnauthorized: false,
      colorBadge: '#336791',
      status: 'connected',
      schemas: [],
    },
  ];

  const json = exportConnectionProfiles(conns);
  assert.ok(!json.includes('SHOULD_NOT_EXPORT'));

  const imported = parseImportedConnectionProfiles(json);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].name, 'Local PG');
  assert.equal(imported[0].type, 'postgres');
  assert.equal(imported[0].port, 5432);
  assert.equal('password' in imported[0], false);
});

test('parseImportedConnectionProfiles skips invalid entries and throws on malformed wrapper', () => {
  const mixed = JSON.stringify({
    connections: [
      { name: 'Valid Redis', type: 'redis', host: '127.0.0.1', port: 6379, ssl: true },
      { name: 'Invalid Engine', type: 'unknown_db', host: '127.0.0.1', port: 1234 },
    ],
  });
  const imported = parseImportedConnectionProfiles(mixed);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].type, 'redis');

  assert.throws(() => parseImportedConnectionProfiles('{"invalid": true}'));
});

test('groupTablesIntoSchemas groups tables by schema, prioritizes default schema, and preserves views', () => {
  const grouped = groupTablesIntoSchemas(
    [
      { name: 'invoices', schema: 'SALES', rowCount: 0, columns: [] },
      { name: 'employees', schema: 'HR', rowCount: 0, columns: [] },
      { name: 'audit_log', schema: 'SYSTEM', rowCount: 0, columns: [] },
      { name: 'departments', schema: 'HR', rowCount: 0, columns: [] },
    ],
    'SYSTEM',
    [{ name: 'HR', tables: [], views: [{ name: 'v_emp', definition: 'SELECT 1' }], procedures: [] }]
  );

  assert.deepEqual(
    grouped.map((s) => s.name),
    ['SYSTEM', 'HR', 'SALES']
  );
  assert.deepEqual(
    grouped[1].tables.map((t) => t.name),
    ['employees', 'departments']
  );
  assert.equal(grouped[1].views?.length, 1);

  const empty = groupTablesIntoSchemas([], 'public');
  assert.deepEqual(empty, [{ name: 'public', tables: [], views: [], procedures: [] }]);
});

test('getConnectionFieldLabels returns database-specific nomenclature', () => {
  const oracle = getConnectionFieldLabels('oracle');
  assert.equal(oracle.databaseLabel, 'Service Name / SID');
  assert.equal(oracle.usernameLabel, 'Username (Schema)');

  const mssql = getConnectionFieldLabels('sqlserver');
  assert.equal(mssql.hostLabel, 'Server');
  assert.equal(mssql.usernameLabel, 'Login');

  const redis = getConnectionFieldLabels('redis');
  assert.equal(redis.databaseLabel, 'Database Index');
  assert.equal(redis.passwordLabel, 'Password / AUTH');
});

test('exportConnectionProfiles preserves SSH bastion metadata without secrets', () => {
  const json = exportConnectionProfiles([
    {
      id: 'c_bastion',
      name: 'Prod PG via Bastion',
      type: 'postgres',
      host: '10.0.1.12',
      port: 5432,
      database: 'prod',
      username: 'readonly',
      ssl: true,
      rejectUnauthorized: true,
      ssh: {
        enabled: true,
        host: 'bastion.example.com',
        port: 22,
        username: 'ubuntu',
        authMethod: 'agent',
      },
      colorBadge: '#336791',
      status: 'disconnected',
      schemas: [],
    },
  ]);

  const imported = parseImportedConnectionProfiles(json);
  assert.equal(imported.length, 1);
  assert.deepEqual(imported[0].ssh, {
    enabled: true,
    host: 'bastion.example.com',
    port: 22,
    username: 'ubuntu',
    authMethod: 'agent',
    privateKeyPath: undefined,
  });
});

test('disconnectConnectionProfile and connectConnectionProfile handle embedded, standalone, and live webview connections', async () => {
  const sqliteConn: DatabaseConnection = {
    id: 'c_sqlite',
    name: 'Local SQLite',
    type: 'sqlite',
    host: 'localhost',
    port: 0,
    database: 'main',
    username: '',
    ssl: false,
    colorBadge: '#007acc',
    status: 'connected',
    pingMs: 3,
    schemas: [{ name: 'main', tables: [], views: [], procedures: [] }],
  };

  const disconnected = disconnectConnectionProfile(sqliteConn);
  assert.equal(disconnected.status, 'disconnected');
  assert.equal(disconnected.pingMs, undefined);

  const reconnectedSqlite = await connectConnectionProfile(disconnected);
  assert.equal(reconnectedSqlite.error, undefined);
  assert.equal(reconnectedSqlite.connection.status, 'connected');
  assert.equal(reconnectedSqlite.connection.pingMs, 1);

  const pgConn: DatabaseConnection = {
    ...sqliteConn,
    id: 'c_pg',
    name: 'Local PG',
    type: 'postgres',
    port: 5432,
    status: 'disconnected',
    pingMs: undefined,
    schemas: [{ name: 'public', tables: [], views: [], procedures: [] }],
  };

  // Standalone (no VS Code webview API) connects locally without RPC
  const standalonePg = await connectConnectionProfile(pgConn);
  assert.equal(standalonePg.error, undefined);
  assert.equal(standalonePg.connection.status, 'connected');
  assert.equal(standalonePg.connection.pingMs, 12);

  // Mock VS Code webview bridge to test live RPC success and failure paths
  const listeners: Array<(e: any) => void> = [];
  const origWindow = (globalThis as any).window;
  const origApi = (globalThis as any).__vscodeApi;
  let nextTestResponse: any = { success: true, latencyMs: 14.6, version: 'PostgreSQL 16.1', message: 'ok' };
  const mockOrigin = 'vscode-webview://test-host';

  (globalThis as any).window = {
    location: { origin: mockOrigin },
    addEventListener: (_type: string, cb: (e: any) => void) => listeners.push(cb),
  };
  const emitRpc = (requestId: string, ok: boolean, data: any) => {
    queueMicrotask(() => {
      for (const cb of listeners) {
        cb({ origin: mockOrigin, data: { command: 'rpcResponse', requestId, ok, data } });
      }
    });
  };
  (globalThis as any).__vscodeApi = {
    postMessage: (msg: any) => {
      if (msg.command === 'testLiveConnection') emitRpc(msg.requestId, true, nextTestResponse);
      else if (msg.command === 'saveLiveConnection') emitRpc(msg.requestId, true, msg.config);
      else if (msg.command === 'introspectLiveSchema') {
        emitRpc(msg.requestId, true, [
          { name: 'users', schema: 'public', rowCount: 0, columns: [] },
        ]);
      }
    },
  };

  try {
    const liveOk = await connectConnectionProfile(pgConn);
    assert.equal(liveOk.error, undefined);
    assert.equal(liveOk.connection.status, 'connected');
    assert.equal(liveOk.connection.pingMs, 15);
    assert.equal(liveOk.connection.version, 'PostgreSQL 16.1');
    assert.equal(liveOk.connection.schemas[0].tables[0].name, 'users');

    nextTestResponse = { success: false, latencyMs: 0, message: 'Connection refused' };
    const liveFail = await connectConnectionProfile(pgConn);
    assert.equal(liveFail.connection.status, 'disconnected');
    assert.equal(liveFail.error, 'Connection refused');

    // Rejected RPC promise is caught and returned as a disconnected error result
    const prevPost = (globalThis as any).__vscodeApi.postMessage;
    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'testLiveConnection') {
        queueMicrotask(() => {
          for (const cb of listeners) {
            cb({
              origin: mockOrigin,
              data: { command: 'rpcResponse', requestId: msg.requestId, ok: false, error: 'Auth timeout' },
            });
          }
        });
      }
    };
    const liveReject = await connectConnectionProfile(pgConn);
    assert.equal(liveReject.connection.status, 'disconnected');
    assert.equal(liveReject.error, 'Auth timeout');

    // refreshLiveConnectionSchema: success sets lastVerifiedAt, transport error disconnects, non-transport returns null
    assert.equal(await refreshLiveConnectionSchema(sqliteConn), null);

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'introspectLiveSchema') {
        emitRpc(msg.requestId, true, [{ name: 'orders', schema: 'public', rowCount: 3, columns: [] }]);
      }
    };
    const refreshed = await refreshLiveConnectionSchema(pgConn);
    assert.equal(refreshed?.status, 'connected');
    assert.equal(typeof refreshed?.lastVerifiedAt, 'number');
    assert.equal(refreshed?.schemas[0].tables[0].name, 'orders');

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'introspectLiveSchema') {
        queueMicrotask(() => {
          for (const cb of listeners) {
            cb({
              origin: mockOrigin,
              data: { command: 'rpcResponse', requestId: msg.requestId, ok: false, error: 'connect ECONNREFUSED' },
            });
          }
        });
      }
    };
    const refreshDrop = await refreshLiveConnectionSchema({ ...pgConn, status: 'connected', lastVerifiedAt: Date.now() });
    assert.equal(refreshDrop?.status, 'disconnected');
    assert.equal(refreshDrop?.lastVerifiedAt, undefined);

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'introspectLiveSchema') {
        queueMicrotask(() => {
          for (const cb of listeners) {
            cb({
              origin: mockOrigin,
              data: { command: 'rpcResponse', requestId: msg.requestId, ok: false, error: 'permission denied for view' },
            });
          }
        });
      }
    };
    const refreshSoftErr = await refreshLiveConnectionSchema({ ...pgConn, status: 'connected' });
    assert.equal(refreshSoftErr, null);

    // persistAndVerifyLiveConnection: success, test failure (SCRAM), test rejection, and introspect errors
    const payload = {
      id: pgConn.id,
      type: pgConn.type,
      host: pgConn.host,
      port: pgConn.port,
      database: pgConn.database,
      username: pgConn.username,
      ssl: false,
      rejectUnauthorized: true,
    };
    const existingSchemas = [{ name: 'public', tables: [{ name: 'cached_tbl', rowCount: 1, columns: [] }], views: [], procedures: [] }];

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'saveLiveConnection') emitRpc(msg.requestId, true, msg.config);
      else if (msg.command === 'testLiveConnection') emitRpc(msg.requestId, true, { success: true, latencyMs: 8.4, version: 'PG 16', message: 'ok' });
      else if (msg.command === 'introspectLiveSchema') emitRpc(msg.requestId, true, [{ name: 'accounts', schema: 'public', rowCount: 2, columns: [] }]);
    };
    const savedOk = await persistAndVerifyLiveConnection(pgConn.id, payload, 'pw', '', 'public', existingSchemas);
    assert.equal(savedOk.status, 'connected');
    assert.equal(savedOk.pingMs, 8);
    assert.equal(savedOk.version, 'PG 16');
    assert.equal(typeof savedOk.lastVerifiedAt, 'number');
    assert.equal(savedOk.warning, undefined);
    assert.equal(savedOk.schemas[0].tables[0].name, 'accounts');

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'saveLiveConnection') emitRpc(msg.requestId, true, msg.config);
      else if (msg.command === 'testLiveConnection') emitRpc(msg.requestId, true, { success: false, latencyMs: 0, message: 'PostgreSQL requires a password for SCRAM authentication.' });
    };
    const savedScram = await persistAndVerifyLiveConnection(pgConn.id, payload, '', '', 'public', existingSchemas);
    assert.equal(savedScram.status, 'disconnected');
    assert.equal(savedScram.pingMs, undefined);
    assert.equal(savedScram.lastVerifiedAt, undefined);
    assert.match(savedScram.warning ?? '', /SCRAM/i);
    assert.deepEqual(savedScram.schemas, existingSchemas);

    const savedNoExisting = await persistAndVerifyLiveConnection(pgConn.id, payload, '', '', 'public');
    assert.equal(savedNoExisting.status, 'disconnected');
    assert.equal(savedNoExisting.schemas[0].name, 'public');

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'saveLiveConnection') emitRpc(msg.requestId, true, msg.config);
      else if (msg.command === 'testLiveConnection') {
        queueMicrotask(() => {
          for (const cb of listeners) {
            cb({ origin: mockOrigin, data: { command: 'rpcResponse', requestId: msg.requestId, ok: false, error: 'SSH bastion unreachable' } });
          }
        });
      }
    };
    const savedReject = await persistAndVerifyLiveConnection(pgConn.id, payload, '', '', 'public', existingSchemas);
    assert.equal(savedReject.status, 'disconnected');
    assert.match(savedReject.warning ?? '', /bastion unreachable/i);

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'saveLiveConnection') emitRpc(msg.requestId, true, msg.config);
      else if (msg.command === 'testLiveConnection') emitRpc(msg.requestId, true, { success: true, latencyMs: 5, message: 'ok' });
      else if (msg.command === 'introspectLiveSchema') {
        queueMicrotask(() => {
          for (const cb of listeners) {
            cb({ origin: mockOrigin, data: { command: 'rpcResponse', requestId: msg.requestId, ok: false, error: 'connect ECONNREFUSED' } });
          }
        });
      }
    };
    const savedIntrospectDrop = await persistAndVerifyLiveConnection(pgConn.id, payload, 'pw', '', 'public', existingSchemas);
    assert.equal(savedIntrospectDrop.status, 'disconnected');
    assert.match(savedIntrospectDrop.warning ?? '', /ECONNREFUSED/i);

    (globalThis as any).__vscodeApi.postMessage = (msg: any) => {
      if (msg.command === 'saveLiveConnection') emitRpc(msg.requestId, true, msg.config);
      else if (msg.command === 'testLiveConnection') emitRpc(msg.requestId, true, { success: true, latencyMs: 6, version: 'PG 16', message: 'ok' });
      else if (msg.command === 'introspectLiveSchema') {
        queueMicrotask(() => {
          for (const cb of listeners) {
            cb({ origin: mockOrigin, data: { command: 'rpcResponse', requestId: msg.requestId, ok: false, error: 'permission denied' } });
          }
        });
      }
    };
    const savedIntrospectSoft = await persistAndVerifyLiveConnection(pgConn.id, payload, 'pw', '', 'public', existingSchemas);
    assert.equal(savedIntrospectSoft.status, 'connected');
    assert.equal(savedIntrospectSoft.warning, undefined);
    assert.deepEqual(savedIntrospectSoft.schemas, existingSchemas);

    (globalThis as any).__vscodeApi.postMessage = prevPost;
  } finally {
    (globalThis as any).window = origWindow;
    (globalThis as any).__vscodeApi = origApi;
  }
});
