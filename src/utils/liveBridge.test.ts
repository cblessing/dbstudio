import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isNetworkDatabaseType,
  shouldBroadcastEmbeddedMutation,
  isVsCodeWebview,
  testLiveConnection,
  saveLiveConnection,
  deleteLiveConnection,
  executeLiveQuery,
  introspectLiveSchema,
  getLiveConnectionPassword,
  getLiveConnectionSshSecret,
  LiveConnectionPayload,
} from './liveBridge';

const sampleConfig: LiveConnectionPayload = {
  id: 'conn_pg_1',
  type: 'postgres',
  host: '127.0.0.1',
  port: 5432,
  database: 'dbstudio',
  username: 'postgres',
  ssl: false,
  rejectUnauthorized: true,
};

test('isNetworkDatabaseType distinguishes embedded vs network engines', () => {
  assert.equal(isNetworkDatabaseType('sqlite'), false);
  assert.equal(isNetworkDatabaseType('duckdb'), false);
  assert.equal(isNetworkDatabaseType('postgres'), true);
  assert.equal(isNetworkDatabaseType('redis'), true);
});

test('shouldBroadcastEmbeddedMutation only broadcasts successful embedded write queries', () => {
  assert.equal(shouldBroadcastEmbeddedMutation('sqlite', "UPDATE customers SET first_name = 'A' WHERE id = 1;"), true);
  assert.equal(shouldBroadcastEmbeddedMutation('duckdb', 'CREATE TABLE t (id INT);'), true);
  assert.equal(shouldBroadcastEmbeddedMutation('sqlite', 'SELECT * FROM customers;'), false);
  assert.equal(shouldBroadcastEmbeddedMutation('sqlite', "UPDATE customers SET first_name = 'A';", 'constraint failed'), false);
  assert.equal(shouldBroadcastEmbeddedMutation('postgres', "UPDATE customers SET first_name = 'A' WHERE id = 1;"), false);
  assert.equal(shouldBroadcastEmbeddedMutation('mysql', 'DROP TABLE t;'), false);
});

test('isVsCodeWebview reflects presence of VS Code API', () => {
  const g = globalThis as any;
  const origApi = g.__vscodeApi;
  const origAcquire = g.acquireVsCodeApi;
  try {
    delete g.__vscodeApi;
    delete g.acquireVsCodeApi;
    assert.equal(isVsCodeWebview(), false);

    g.__vscodeApi = { postMessage: () => {} };
    assert.equal(isVsCodeWebview(), true);
  } finally {
    g.__vscodeApi = origApi;
    g.acquireVsCodeApi = origAcquire;
  }
});

test('liveBridge RPC helpers reject cleanly when VS Code bridge is unavailable', async () => {
  const g = globalThis as any;
  const origApi = g.__vscodeApi;
  const origAcquire = g.acquireVsCodeApi;
  try {
    delete g.__vscodeApi;
    delete g.acquireVsCodeApi;
    await assert.rejects(() => deleteLiveConnection('conn_pg_1'), /unavailable/i);
    await assert.rejects(() => getLiveConnectionSshSecret('conn_pg_1'), /unavailable/i);
  } finally {
    g.__vscodeApi = origApi;
    g.acquireVsCodeApi = origAcquire;
  }
});

test('liveBridge dispatches all RPC commands, ignores untrusted origins, and resolves/rejects responses', async () => {
  const g = globalThis as any;
  const origApi = g.__vscodeApi;
  const origWindow = g.window;

  const listeners: Array<(event: any) => void> = [];
  const posted: any[] = [];

  g.window = {
    location: { origin: 'vscode-webview://test-host' },
    addEventListener: (_evt: string, fn: (event: any) => void) => {
      listeners.push(fn);
    },
  };

  const dispatchResponse = (origin: string, data: any) => {
    for (const fn of listeners) fn({ origin, data });
  };

  g.__vscodeApi = {
    postMessage: (msg: any) => {
      posted.push(msg);
      // First send an untrusted origin message (must be ignored)
      dispatchResponse('https://evil.example.com', {
        command: 'rpcResponse',
        requestId: msg.requestId,
        ok: false,
        error: 'spoofed',
      });
      // Ignore non-rpcResponse message
      dispatchResponse('vscode-webview://test-host', { command: 'other' });

      if (msg.command === 'getLiveConnectionPassword' && msg.connectionId === 'fail_id') {
        dispatchResponse('vscode-webview://test-host', {
          command: 'rpcResponse',
          requestId: msg.requestId,
          ok: false,
          error: 'Secret not found',
        });
        return;
      }

      dispatchResponse('vscode-webview://test-host', {
        command: 'rpcResponse',
        requestId: msg.requestId,
        ok: true,
        data: { echo: msg.command },
      });
    },
  };

  try {
    const tRes: any = await testLiveConnection(sampleConfig, 'pw', 'ssh-pw');
    assert.equal(tRes.echo, 'testLiveConnection');

    const sRes: any = await saveLiveConnection(sampleConfig, 'pw');
    assert.equal(sRes.echo, 'saveLiveConnection');

    const dRes: any = await deleteLiveConnection('conn_pg_1');
    assert.equal(dRes.echo, 'deleteLiveConnection');

    const qRes: any = await executeLiveQuery('conn_pg_1', 'SELECT 1', { offset: 0, batchSize: 100 });
    assert.equal(qRes.echo, 'executeLiveQuery');

    const iRes: any = await introspectLiveSchema('conn_pg_1');
    assert.equal(iRes.echo, 'introspectLiveSchema');

    const pRes: any = await getLiveConnectionPassword('conn_pg_1');
    assert.equal(pRes.echo, 'getLiveConnectionPassword');

    const sshRes: any = await getLiveConnectionSshSecret('conn_pg_1');
    assert.equal(sshRes.echo, 'getLiveConnectionSshSecret');

    await assert.rejects(() => getLiveConnectionPassword('fail_id'), /Secret not found/);
    assert.equal(posted.length, 8);
  } finally {
    g.__vscodeApi = origApi;
    g.window = origWindow;
  }
});
