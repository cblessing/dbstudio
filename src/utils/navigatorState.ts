import { postVsCodeMessage } from './exportData';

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
