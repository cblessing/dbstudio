import test from 'node:test';
import assert from 'node:assert/strict';
import { tryHandleLiveRpcMessage } from './rpcHandler';

function createMockWebview() {
  const sent: any[] = [];
  return {
    sent,
    webview: {
      postMessage: (msg: any) => {
        sent.push(msg);
        return Promise.resolve(true);
      },
    } as any,
  };
}

test('tryHandleLiveRpcMessage ignores non-RPC messages and handles null service', async () => {
  const { webview, sent } = createMockWebview();

  assert.equal(await tryHandleLiveRpcMessage(null, webview, { command: 'alert' }), false);
  assert.equal(
    await tryHandleLiveRpcMessage(null, webview, { command: 'testLiveConnection' }),
    false
  );

  const handled = await tryHandleLiveRpcMessage(null, webview, {
    command: 'testLiveConnection',
    requestId: 'req_1',
  });
  assert.equal(handled, true);
  assert.equal(sent[0].ok, false);
  assert.match(sent[0].error, /not initialized/i);
});

test('tryHandleLiveRpcMessage dispatches all RPC commands and sanitizes errors', async () => {
  const { webview, sent } = createMockWebview();
  const mockService: any = {
    testConnection: async () => ({ success: true, latencyMs: 5, message: 'OK' }),
    saveConnection: async (cfg: any) => cfg,
    deleteConnection: async () => {},
    executeQuery: async (_id: string, q: string) => {
      if (q === 'FAIL') throw new Error('Failed postgres://user:secret@host/db');
      return { columns: ['v'], rows: [{ v: 1 }], executionTimeMs: 1, fetchTimeMs: 1, rowCount: 1, query: q };
    },
    introspectSchema: async () => [{ name: 'users', rowCount: 1, columns: [] }],
    getPassword: async () => 'pw123',
    getSshSecret: async () => 'ssh123',
  };

  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'testLiveConnection',
    requestId: 'r1',
    config: { id: 'c1' },
    password: 'p',
    sshSecret: 's',
  });
  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'saveLiveConnection',
    requestId: 'r2',
    config: { id: 'c1' },
  });
  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'deleteLiveConnection',
    requestId: 'r3',
    connectionId: 'c1',
  });
  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'executeLiveQuery',
    requestId: 'r4',
    connectionId: 'c1',
    query: 'SELECT 1',
    options: { offset: 0 },
  });
  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'introspectLiveSchema',
    requestId: 'r5',
    connectionId: 'c1',
  });
  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'getLiveConnectionPassword',
    requestId: 'r6',
    connectionId: 'c1',
  });
  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'getLiveConnectionSshSecret',
    requestId: 'r6b',
    connectionId: 'c1',
  });
  await tryHandleLiveRpcMessage(mockService, webview, {
    command: 'executeLiveQuery',
    requestId: 'r7',
    connectionId: 'c1',
    query: 'FAIL',
  });

  assert.equal(sent.length, 8);
  assert.equal(sent[0].ok, true);
  assert.equal(sent[2].data.deleted, true);
  assert.equal(sent[5].data, 'pw123');
  assert.equal(sent[6].data, 'ssh123');
  assert.equal(sent[7].ok, false);
  assert.ok(!sent[7].error.includes('secret'), 'error should be sanitized');
});
