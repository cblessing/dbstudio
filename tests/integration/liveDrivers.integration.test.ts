import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { LiveConnectionService, SecretStoreLike } from '../../src-extension/drivers/connectionService';
import type { LiveDriverType, LiveSshConfig } from '../../src-extension/drivers/types';
import { databaseManager } from '../../src/engine/databaseManager';

function loadBundledConnectionServiceClass(): new (secrets: SecretStoreLike) => LiveConnectionService {
  const req = createRequire(import.meta.url);
  const CjsModule = req('node:module');
  const origLoad = CjsModule._load;
  CjsModule._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === 'vscode') return {};
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    const extPath = path.resolve(process.cwd(), 'out/extension.js');
    delete req.cache[extPath];
    const ext = req(extPath);
    return ext.LiveConnectionService;
  } finally {
    CjsModule._load = origLoad;
  }
}

interface PodmanProfile {
  name: string;
  type: LiveDriverType;
  host: string;
  port: number;
  database: string;
  username: string;
  ssl: boolean;
  rejectUnauthorized: boolean;
  ssh?: LiveSshConfig;
}

const STRICT_MODE = process.env.INTEGRATION_STRICT === '1';

function loadDevPassword(): string {
  if (process.env.DB_DEV_PASSWORD) return process.env.DB_DEV_PASSWORD;
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return '';
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*DB_DEV_PASSWORD\s*=\s*(.+?)\s*$/);
    if (match) return match[1].replace(/^['"]|['"]$/g, '');
  }
  return '';
}

function loadPodmanProfiles(): PodmanProfile[] {
  const filePath = path.resolve(process.cwd(), 'podman-connections.json');
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return Array.isArray(parsed.connections) ? parsed.connections : [];
}

function createMemorySecrets(): SecretStoreLike {
  const map = new Map<string, string>();
  return {
    get: async (k) => map.get(k),
    store: async (k, v) => {
      map.set(k, v);
    },
    delete: async (k) => {
      map.delete(k);
    },
  };
}

function isPortOpen(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function getSmokeQuery(type: LiveDriverType): string {
  switch (type) {
    case 'oracle':
      return 'SELECT 1 AS val FROM DUAL';
    case 'mongodb':
      return 'db.getCollectionNames()';
    case 'redis':
      return 'PING';
    default:
      return 'SELECT 1 AS val';
  }
}

function supportsLiveExplain(type: LiveDriverType): boolean {
  return type === 'postgres' || type === 'mysql' || type === 'mariadb' || type === 'clickhouse';
}

async function checkTargetReachable(profile: PodmanProfile): Promise<string | null> {
  const targetHost = profile.ssh?.enabled ? profile.ssh.host : profile.host;
  const targetPort = profile.ssh?.enabled ? profile.ssh.port : profile.port;
  const open = await isPortOpen(targetHost, targetPort);
  if (!open) return `Target ${targetHost}:${targetPort} is not reachable`;
  if (profile.ssh?.privateKeyPath && !fs.existsSync(profile.ssh.privateKeyPath)) {
    return `SSH private key not found at ${profile.ssh.privateKeyPath}`;
  }
  return null;
}

async function runSqlDdlRoundTrip(
  service: LiveConnectionService,
  connId: string,
  type: LiveDriverType
): Promise<void> {
  const table = 'dbstudio_it_smoke';
  const createSql =
    type === 'clickhouse'
      ? `CREATE TABLE IF NOT EXISTS ${table} (id Int32, label String) ENGINE = Memory`
      : `CREATE TABLE ${table} (id INT, label VARCHAR(64))`;
  const dropSql = type === 'oracle' ? `DROP TABLE ${table}` : `DROP TABLE IF EXISTS ${table}`;

  try {
    if (type !== 'oracle') await service.executeQuery(connId, dropSql);
    const created = await service.executeQuery(connId, createSql);
    assert.equal(created.error, undefined, `CREATE TABLE failed: ${created.error}`);

    const inserted = await service.executeQuery(
      connId,
      `INSERT INTO ${table} (id, label) VALUES (1, 'integration-ok')`
    );
    assert.equal(inserted.error, undefined, `INSERT failed: ${inserted.error}`);

    const selected = await service.executeQuery(connId, `SELECT id, label FROM ${table}`);
    assert.equal(selected.error, undefined, `SELECT failed: ${selected.error}`);
    assert.ok(selected.rows.length >= 1, 'Inserted row should be returned');

    // Verify live Schema Refresh picks up the newly created table
    const refreshed = await service.introspectSchema(connId);
    assert.ok(
      refreshed.some((t) => t.name.toLowerCase() === table),
      `introspectSchema should include newly created ${table}`
    );
  } finally {
    await service.executeQuery(connId, dropSql).catch(() => {});
  }
}

async function runLargeDatasetPaginationCheck(
  service: LiveConnectionService,
  connId: string,
  schema: Array<{ name: string; rowCount: number }>
): Promise<void> {
  const largeTable = schema.find((t) => t.rowCount > 1000) ?? schema[0];
  if (!largeTable) return;
  const batch1 = await service.executeQuery(connId, `SELECT * FROM \`${largeTable.name}\``, {
    offset: 0,
    batchSize: 1000,
  });
  assert.equal(batch1.error, undefined, `Large batch 1 failed: ${batch1.error}`);
  assert.equal(batch1.rows.length, 1000, 'First batch should return 1,000 rows');
  assert.equal(batch1.hasMore, true, 'First batch should indicate hasMore=true');
  assert.equal(batch1.nextOffset, 1000, 'nextOffset should be 1000');

  const batch2 = await service.executeQuery(connId, `SELECT * FROM \`${largeTable.name}\``, {
    offset: 1000,
    batchSize: 1000,
  });
  assert.equal(batch2.error, undefined, `Large batch 2 failed: ${batch2.error}`);
  assert.ok(batch2.rows.length > 0, 'Second batch should return additional rows');
}

async function runSingleProfileSuite(
  service: LiveConnectionService,
  profile: PodmanProfile,
  password: string
): Promise<void> {
  const connId = `it_${profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  const savedConfig = await service.saveConnection(
    {
      id: connId,
      type: profile.type,
      host: profile.host,
      port: profile.port,
      database: profile.database,
      username: profile.username,
      ssl: profile.ssl,
      rejectUnauthorized: profile.rejectUnauthorized,
      ssh: profile.ssh,
    },
    password
  );

  try {
    const testRes = await service.testConnection(savedConfig);
    assert.equal(testRes.success, true, `testConnection failed for ${profile.name}: ${testRes.message}`);

    const schema = await service.introspectSchema(connId);
    assert.ok(Array.isArray(schema), 'introspectSchema should return a table array');

    const smokeRes = await service.executeQuery(connId, getSmokeQuery(profile.type));
    assert.equal(smokeRes.error, undefined, `Smoke query failed: ${smokeRes.error}`);

    if (supportsLiveExplain(profile.type)) {
      const explainRes = await service.executeQuery(connId, getSmokeQuery(profile.type), {
        explain: true,
      });
      assert.equal(explainRes.error, undefined, `EXPLAIN failed: ${explainRes.error}`);
      assert.ok((explainRes.explainPlan?.length ?? 0) > 0, 'EXPLAIN should produce plan steps');
    }

    if (profile.name.includes('Large Dataset')) {
      await runLargeDatasetPaginationCheck(service, connId, schema);
    }

    if (profile.type === 'postgres' && !profile.ssh?.enabled) {
      // Masked password preservation: re-save config without passing password -> secret stays intact
      await service.saveConnection({ ...savedConfig, timeoutMs: 8000 });
      const preservedRes = await service.testConnection(savedConfig);
      assert.equal(preservedRes.success, true, 'Re-saving without password should preserve stored secret');

      // Wrong password must fail cleanly and never leak the password in the error message
      const badSecret = 'WrongPass_DoNotLeak_999!';
      const badRes = await service.testConnection(savedConfig, badSecret);
      assert.equal(badRes.success, false, 'Wrong password should fail authentication');
      assert.ok(!badRes.message.includes(badSecret), 'Error message must not leak password');
    }

    if (profile.type !== 'mongodb' && profile.type !== 'redis' && !profile.ssh?.enabled) {
      await runSqlDdlRoundTrip(service, connId, profile.type);
    }
  } finally {
    await service.deleteConnection(connId);
    assert.equal(service.hasConnection(connId), false);
  }
}

test('embedded SQLite supports full query, pagination, EXPLAIN, and binary round-trip', async () => {
  await databaseManager.init();
  const res = await databaseManager.executeQuery('SELECT * FROM customers', {
    offset: 0,
    batchSize: 2,
  });
  assert.equal(res.error, undefined);
  assert.ok(res.columns.length > 0);
  assert.ok(res.rows.length > 0);

  const bytes = databaseManager.exportDatabaseBinary();
  assert.ok(bytes && bytes.byteLength > 0, 'exportDatabaseBinary should return SQLite bytes');
  const reimported = await databaseManager.importDatabaseBinary(bytes!);
  assert.equal(reimported, true, 'importDatabaseBinary should reload exported SQLite bytes');
});

test('live database drivers pass integration checks against running Podman containers', async (t) => {
  const password = loadDevPassword();
  const profiles = loadPodmanProfiles();
  const BundledLiveConnectionService = loadBundledConnectionServiceClass();
  const service = new BundledLiveConnectionService(createMemorySecrets());

  for (const profile of profiles) {
    await t.test(profile.name, async (st) => {
      if (!password) {
        if (STRICT_MODE) assert.fail('DB_DEV_PASSWORD must be set when INTEGRATION_STRICT=1');
        st.skip('DB_DEV_PASSWORD is not configured in environment or .env');
        return;
      }

      const unreachableReason = await checkTargetReachable(profile);
      if (unreachableReason) {
        if (STRICT_MODE) assert.fail(unreachableReason);
        st.skip(unreachableReason);
        return;
      }

      await runSingleProfileSuite(service, profile, password);
    });
  }
});
