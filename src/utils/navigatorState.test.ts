import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NAVIGATOR_STATE_STORAGE_KEY,
  createEmptyNavigatorState,
  loadInitialNavigatorState,
  parseNavigatorState,
  saveNavigatorState,
} from './navigatorState';

test('createEmptyNavigatorState returns empty maps for every tree level', () => {
  assert.deepEqual(createEmptyNavigatorState(), {
    connections: {},
    schemas: {},
    objectGroups: {},
    tables: {},
    views: {},
  });
});

test('parseNavigatorState sanitizes valid/partial inputs and rejects non-objects', () => {
  assert.equal(parseNavigatorState(null), null);
  assert.equal(parseNavigatorState('invalid'), null);
  assert.equal(parseNavigatorState(42), null);

  assert.deepEqual(
    parseNavigatorState({
      connections: { c1: true, c2: false, c3: 'yes' },
      schemas: { 'c1_main': false },
      objectGroups: null,
      tables: { t1: true, t2: 1 },
    }),
    {
      connections: { c1: true, c2: false },
      schemas: { 'c1_main': false },
      objectGroups: {},
      tables: { t1: true },
      views: {},
    }
  );
});

test('loadInitialNavigatorState prefers injected host state, falls back to localStorage, then empty', () => {
  const g = globalThis as Record<string, unknown>;
  const origInjected = g.__VSCODE_NAVIGATOR_STATE__;
  const origStorage = g.localStorage;
  const store = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  try {
    delete g.__VSCODE_NAVIGATOR_STATE__;
    assert.deepEqual(loadInitialNavigatorState(), createEmptyNavigatorState());

    store.set(NAVIGATOR_STATE_STORAGE_KEY, '{not valid json');
    assert.deepEqual(loadInitialNavigatorState(), createEmptyNavigatorState());

    store.set(
      NAVIGATOR_STATE_STORAGE_KEY,
      JSON.stringify({ connections: { local_1: true } })
    );
    assert.deepEqual(loadInitialNavigatorState().connections, { local_1: true });

    g.__VSCODE_NAVIGATOR_STATE__ = { connections: { host_1: true }, views: { v1: true } };
    const fromHost = loadInitialNavigatorState();
    assert.deepEqual(fromHost.connections, { host_1: true });
    assert.deepEqual(fromHost.views, { v1: true });
  } finally {
    if (origInjected === undefined) delete g.__VSCODE_NAVIGATOR_STATE__;
    else g.__VSCODE_NAVIGATOR_STATE__ = origInjected;
    if (origStorage === undefined) delete g.localStorage;
    else g.localStorage = origStorage;
  }
});

test('saveNavigatorState posts to VS Code host and persists in localStorage safely', () => {
  const g = globalThis as Record<string, unknown>;
  const origApi = g.__vscodeApi;
  const origStorage = g.localStorage;
  const posted: unknown[] = [];
  const store = new Map<string, string>();

  g.__vscodeApi = { postMessage: (msg: unknown) => posted.push(msg) };
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  const sample = {
    connections: { c1: true },
    schemas: { 'c1_main': true },
    objectGroups: {},
    tables: {},
    views: {},
  };

  try {
    saveNavigatorState(sample);
    assert.deepEqual(posted[0], { command: 'saveNavigatorState', navigatorState: sample });
    assert.deepEqual(JSON.parse(store.get(NAVIGATOR_STATE_STORAGE_KEY)!), sample);

    // Throwing localStorage does not break saveNavigatorState
    g.localStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    saveNavigatorState(sample);
    assert.equal(posted.length, 2);
  } finally {
    if (origApi === undefined) delete g.__vscodeApi;
    else g.__vscodeApi = origApi;
    if (origStorage === undefined) delete g.localStorage;
    else g.localStorage = origStorage;
  }
});
