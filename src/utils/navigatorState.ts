import { DatabaseConnection, SchemaDefinition } from '../types/database';
import { postVsCodeMessage } from './exportData';
import { ObjectGroupKind, getObjectGroupsForEngine } from './navigatorObjects';

export const NAVIGATOR_STATE_STORAGE_KEY = 'dbstudio.navigatorState';

export interface NavigatorExpandedState {
  connections: Record<string, boolean>;
  schemas: Record<string, boolean>;
  objectGroups: Record<string, boolean>;
  tables: Record<string, boolean>;
  views: Record<string, boolean>;
}

export function createEmptyNavigatorState(): NavigatorExpandedState {
  return {
    connections: {},
    schemas: {},
    objectGroups: {},
    tables: {},
    views: {},
  };
}

function cloneNavigatorState(prev: NavigatorExpandedState): NavigatorExpandedState {
  return {
    connections: { ...prev.connections },
    schemas: { ...prev.schemas },
    objectGroups: { ...prev.objectGroups },
    tables: { ...prev.tables },
    views: { ...prev.views },
  };
}

function applySchemaSubtree(
  draft: NavigatorExpandedState,
  conn: DatabaseConnection,
  schema: SchemaDefinition,
  expanded: boolean
): void {
  const schemaKey = `${conn.id}_${schema.name}`;
  draft.schemas[schemaKey] = expanded;
  for (const spec of getObjectGroupsForEngine(conn.type)) {
    draft.objectGroups[`${schemaKey}_${spec.kind}`] = expanded;
  }
  for (const tbl of schema.tables) {
    draft.tables[`${schemaKey}_tbl_${tbl.name}`] = expanded;
  }
  for (const vw of schema.views ?? []) {
    draft.views[`${schemaKey}_vw_${vw.name}`] = expanded;
  }
}

export function toggleConnectionState(
  prev: NavigatorExpandedState,
  conn: DatabaseConnection,
  recursive = false
): NavigatorExpandedState {
  const draft = cloneNavigatorState(prev);
  const nextExpanded = !prev.connections[conn.id];
  draft.connections[conn.id] = nextExpanded;
  if (recursive) {
    for (const schema of conn.schemas) {
      applySchemaSubtree(draft, conn, schema, nextExpanded);
    }
  }
  return draft;
}

export function toggleSchemaState(
  prev: NavigatorExpandedState,
  conn: DatabaseConnection,
  schema: SchemaDefinition,
  recursive = false
): NavigatorExpandedState {
  const draft = cloneNavigatorState(prev);
  const schemaKey = `${conn.id}_${schema.name}`;
  const nextExpanded = !prev.schemas[schemaKey];
  if (recursive) {
    applySchemaSubtree(draft, conn, schema, nextExpanded);
  } else {
    draft.schemas[schemaKey] = nextExpanded;
  }
  return draft;
}

export function toggleObjectGroupState(
  prev: NavigatorExpandedState,
  schemaKey: string,
  kind: ObjectGroupKind,
  schema: SchemaDefinition,
  recursive = false
): NavigatorExpandedState {
  const draft = cloneNavigatorState(prev);
  const groupKey = `${schemaKey}_${kind}`;
  const nextExpanded = !prev.objectGroups[groupKey];
  draft.objectGroups[groupKey] = nextExpanded;
  if (!recursive) return draft;

  if (kind === 'tables') {
    for (const tbl of schema.tables) {
      draft.tables[`${schemaKey}_tbl_${tbl.name}`] = nextExpanded;
    }
  } else if (kind === 'views') {
    for (const vw of schema.views ?? []) {
      draft.views[`${schemaKey}_vw_${vw.name}`] = nextExpanded;
    }
  }
  return draft;
}

function sanitizeBoolRecord(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

export function parseNavigatorState(raw: unknown): NavigatorExpandedState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  return {
    connections: sanitizeBoolRecord(obj.connections),
    schemas: sanitizeBoolRecord(obj.schemas),
    objectGroups: sanitizeBoolRecord(obj.objectGroups),
    tables: sanitizeBoolRecord(obj.tables),
    views: sanitizeBoolRecord(obj.views),
  };
}

function readLocalStorageState(): NavigatorExpandedState | null {
  try {
    const raw = globalThis.localStorage?.getItem(NAVIGATOR_STATE_STORAGE_KEY);
    if (!raw) return null;
    return parseNavigatorState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function loadInitialNavigatorState(): NavigatorExpandedState {
  const injected = (globalThis as Record<string, unknown>).__VSCODE_NAVIGATOR_STATE__;
  const fromHost = parseNavigatorState(injected);
  if (fromHost) return fromHost;

  const fromStorage = readLocalStorageState();
  if (fromStorage) return fromStorage;

  return createEmptyNavigatorState();
}

export function saveNavigatorState(state: NavigatorExpandedState): void {
  postVsCodeMessage({ command: 'saveNavigatorState', navigatorState: state });
  try {
    globalThis.localStorage?.setItem(NAVIGATOR_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or restricted-context failures.
  }
}
