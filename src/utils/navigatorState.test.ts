import test from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseConnection } from '../types/database';
import {
  NAVIGATOR_STATE_STORAGE_KEY,
  createEmptyNavigatorState,
  loadInitialNavigatorState,
  parseNavigatorState,
  saveNavigatorState,
  toggleConnectionState,
  toggleSchemaState,
  toggleObjectGroupState,
} from './navigatorState';

const SAMPLE_CONN: DatabaseConnection = {
  id: 'c1',
  name: 'Local SQLite',
  type: 'sqlite',
  host: 'localhost',
  port: 0,
  database: 'main',
  username: '',
  ssl: false,
  colorBadge: '#007acc',
  status: 'connected',
  schemas: [
    {
      name: 'main',
      tables: [{ name: 'customers', columns: [], rowCount: 0 }],
      views: [{ name: 'v_active', definition: 'SELECT 1' }],
      procedures: [],
    },
  ],
};

const SAMPLE_CONN_NO_VIEWS: DatabaseConnection = {
  ...SAMPLE_CONN,
  id: 'c2',
  schemas: [{ name: 'main', tables: [{ name: 'items', columns: [], rowCount: 0 }] }],
};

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


test('toggleConnectionState preserves children on normal click and recurses on Alt+Click', () => {
  const schema = SAMPLE_CONN.schemas[0];
  const base = {
    connections: { c1: false },
    schemas: { c1_main: true },
    objectGroups: { c1_main_tables: true },
    tables: { c1_main_tbl_customers: true },
    views: {},
  };

  // Normal expand preserves previously saved child flags
  const expanded = toggleConnectionState(base, SAMPLE_CONN, false);
  assert.equal(expanded.connections.c1, true);
  assert.equal(expanded.schemas.c1_main, true);
  assert.equal(expanded.tables.c1_main_tbl_customers, true);

  // Normal collapse preserves child flags
  const collapsed = toggleConnectionState(expanded, SAMPLE_CONN, false);
  assert.equal(collapsed.connections.c1, false);
  assert.equal(collapsed.schemas.c1_main, true);
  assert.equal(collapsed.objectGroups.c1_main_tables, true);
  assert.equal(collapsed.tables.c1_main_tbl_customers, true);

  // Recursive expand sets connection, schema, groups, tables, and views to true
  const recExpanded = toggleConnectionState(createEmptyNavigatorState(), SAMPLE_CONN, true);
  assert.equal(recExpanded.connections.c1, true);
  assert.equal(recExpanded.schemas.c1_main, true);
  assert.equal(recExpanded.objectGroups.c1_main_tables, true);
  assert.equal(recExpanded.objectGroups.c1_main_views, true);
  assert.equal(recExpanded.tables.c1_main_tbl_customers, true);
  assert.equal(recExpanded.views.c1_main_vw_v_active, true);

  // Recursive collapse sets everything under the connection to false
  const recCollapsed = toggleConnectionState(recExpanded, SAMPLE_CONN, true);
  assert.equal(recCollapsed.connections.c1, false);
  assert.equal(recCollapsed.schemas.c1_main, false);
  assert.equal(recCollapsed.objectGroups.c1_main_tables, false);
  assert.equal(recCollapsed.objectGroups.c1_main_views, false);
  assert.equal(recCollapsed.tables.c1_main_tbl_customers, false);
  assert.equal(recCollapsed.views.c1_main_vw_v_active, false);

  // Handles schemas without views cleanly
  const noViews = toggleConnectionState(createEmptyNavigatorState(), SAMPLE_CONN_NO_VIEWS, true);
  assert.equal(noViews.tables.c2_main_tbl_items, true);
  assert.deepEqual(noViews.views, {});

  // Default recursive flag is false
  assert.equal(toggleConnectionState(createEmptyNavigatorState(), SAMPLE_CONN).connections.c1, true);
  assert.deepEqual(toggleConnectionState(createEmptyNavigatorState(), SAMPLE_CONN).schemas, {});
  assert.equal(schema.name, 'main');
});

test('toggleSchemaState toggles single schema or entire schema subtree', () => {
  const schema = SAMPLE_CONN.schemas[0];

  const single = toggleSchemaState(createEmptyNavigatorState(), SAMPLE_CONN, schema);
  assert.equal(single.schemas.c1_main, true);
  assert.deepEqual(single.objectGroups, {});

  const recOpen = toggleSchemaState(createEmptyNavigatorState(), SAMPLE_CONN, schema, true);
  assert.equal(recOpen.schemas.c1_main, true);
  assert.equal(recOpen.objectGroups.c1_main_tables, true);
  assert.equal(recOpen.objectGroups.c1_main_views, true);
  assert.equal(recOpen.tables.c1_main_tbl_customers, true);
  assert.equal(recOpen.views.c1_main_vw_v_active, true);

  const recClose = toggleSchemaState(recOpen, SAMPLE_CONN, schema, true);
  assert.equal(recClose.schemas.c1_main, false);
  assert.equal(recClose.objectGroups.c1_main_tables, false);
  assert.equal(recClose.tables.c1_main_tbl_customers, false);
  assert.equal(recClose.views.c1_main_vw_v_active, false);
});

test('toggleObjectGroupState toggles group alone or recurses into tables/views', () => {
  const schema = SAMPLE_CONN.schemas[0];
  const noViewsSchema = SAMPLE_CONN_NO_VIEWS.schemas[0];

  const single = toggleObjectGroupState(createEmptyNavigatorState(), 'c1_main', 'tables', schema);
  assert.equal(single.objectGroups.c1_main_tables, true);
  assert.deepEqual(single.tables, {});

  const tablesOpen = toggleObjectGroupState(
    createEmptyNavigatorState(),
    'c1_main',
    'tables',
    schema,
    true
  );
  assert.equal(tablesOpen.objectGroups.c1_main_tables, true);
  assert.equal(tablesOpen.tables.c1_main_tbl_customers, true);

  const viewsOpen = toggleObjectGroupState(tablesOpen, 'c1_main', 'views', schema, true);
  assert.equal(viewsOpen.objectGroups.c1_main_views, true);
  assert.equal(viewsOpen.views.c1_main_vw_v_active, true);

  const noViewsOpen = toggleObjectGroupState(
    createEmptyNavigatorState(),
    'c2_main',
    'views',
    noViewsSchema,
    true
  );
  assert.equal(noViewsOpen.objectGroups.c2_main_views, true);
  assert.deepEqual(noViewsOpen.views, {});

  const routinesOpen = toggleObjectGroupState(
    createEmptyNavigatorState(),
    'c1_main',
    'procedures',
    schema,
    true
  );
  assert.equal(routinesOpen.objectGroups.c1_main_procedures, true);
  assert.deepEqual(routinesOpen.tables, {});
  assert.deepEqual(routinesOpen.views, {});
});
