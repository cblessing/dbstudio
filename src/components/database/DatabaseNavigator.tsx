import React, { useEffect, useRef, useState } from 'react';
import {
  DatabaseConnection,
  TableDefinition,
  ViewDefinition,
  ProcedureDefinition,
  ColumnDefinition,
} from '../../types/database';
import { ContextMenu, ContextMenuItem } from '../dialogs/ContextMenu';
import {
  buildConnectionContextMenuItems,
  buildTableContextMenuItems,
  buildViewContextMenuItems,
  buildRoutineContextMenuItems,
  buildObjectGroupContextMenuItems,
  buildColumnContextMenuItems,
  buildSchemaContextMenuItems,
  NavigatorMenuCallbacks,
} from './navigatorContextMenus';
import { ObjectGroupKind, ObjectGroupSpec } from '../../utils/navigatorObjects';
import { SchemaObjectGroups } from './NavigatorTreeNodes';
import {
  NavigatorHeader,
  ConnectionErrorBanner,
  ConnectionTreeHeader,
  SchemaTreeRow,
} from './NavigatorHeaderRows';
import { parseImportedConnectionProfiles } from '../../utils/connectionProfiles';
import { isNetworkDatabaseType } from '../../utils/liveBridge';
import { isConnectionStale } from '../../utils/connectionHealth';
import {
  NavigatorExpandedState,
  createEmptyNavigatorState,
  loadInitialNavigatorState,
  saveNavigatorState,
  toggleConnectionState,
  toggleSchemaState,
  toggleObjectGroupState,
} from '../../utils/navigatorState';
import { Database, Search } from 'lucide-react';

interface DatabaseNavigatorProps extends NavigatorMenuCallbacks {
  connections: DatabaseConnection[];
  activeConnectionId: string;
  isRefreshing?: boolean;
  onSelectConnection: (id: string) => void;
  onOpenNewConnectionModal: () => void;
  onEditConnection: (conn: DatabaseConnection) => void;
  onConnectConnection?: (id: string) => void | Promise<string | null | void>;
  onVerifyConnection?: (id: string) => void | Promise<void>;
  onDisconnectConnection?: (id: string) => void;
  onRefreshConnection?: (id: string) => void;
  onRefreshAllConnections?: () => void;
  onImportConnections?: (imported: DatabaseConnection[]) => void;
  onExportConnections?: () => void;
  onDeleteConnection: (id: string) => void;
  onExportDatabase?: () => void;
}

export const DatabaseNavigator: React.FC<DatabaseNavigatorProps> = ({
  connections,
  activeConnectionId,
  isRefreshing = false,
  onSelectConnection,
  onOpenTable,
  onOpenSqlEditor,
  onOpenERDiagram,
  onOpenNewConnectionModal,
  onEditConnection,
  onConnectConnection,
  onVerifyConnection,
  onDisconnectConnection,
  onRefreshConnection,
  onRefreshAllConnections,
  onImportConnections,
  onExportConnections,
  onDeleteConnection,
  onEditColumns,
  onCreateTableClick,
  onDropTableClick,
  onTruncateTableClick,
  onDropColumnClick,
  onDropObjectClick,
  onExportDatabase,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [navState, setNavState] = useState<NavigatorExpandedState>(() => loadInitialNavigatorState());
  const [showOracleMaintained, setShowOracleMaintained] = useState(false);
  const [refreshingConnId, setRefreshingConnId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [connectionError, setConnectionError] = useState<{
    connId: string;
    connName: string;
    message: string;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const menuCallbacks: NavigatorMenuCallbacks = {
    onOpenTable,
    onOpenSqlEditor,
    onOpenERDiagram,
    onEditColumns,
    onCreateTableClick,
    onDropTableClick,
    onTruncateTableClick,
    onDropColumnClick,
    onDropObjectClick,
    onRefreshConnection,
  };

  const updateNavState = (updater: (prev: NavigatorExpandedState) => NavigatorExpandedState) => {
    setNavState((prev) => {
      const next = updater(prev);
      saveNavigatorState(next);
      return next;
    });
  };

  const toggleConnection = (conn: DatabaseConnection, recursive: boolean) => {
    const willExpand = !navState.connections[conn.id];
    updateNavState((prev) => toggleConnectionState(prev, conn, recursive));
    onSelectConnection(conn.id);
    if (willExpand && isConnectionStale(conn, now)) {
      onVerifyConnection?.(conn.id);
    }
  };

  const toggleSchema = (
    conn: DatabaseConnection,
    schema: DatabaseConnection['schemas'][number],
    recursive: boolean
  ) => updateNavState((prev) => toggleSchemaState(prev, conn, schema, recursive));

  const toggleObjectGroup = (
    schemaKey: string,
    kind: ObjectGroupKind,
    schema: DatabaseConnection['schemas'][number],
    recursive: boolean
  ) => updateNavState((prev) => toggleObjectGroupState(prev, schemaKey, kind, schema, recursive));

  const handleCollapseAll = () => updateNavState(() => createEmptyNavigatorState());

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportConnections) return;
    try {
      const imported = parseImportedConnectionProfiles(await file.text());
      if (imported.length > 0) onImportConnections(imported);
    } catch (err) {
      console.error('Failed to import connections file:', err);
    }
  };

  const openContextMenu = (e: React.MouseEvent, items: ContextMenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };

  const getConnDialect = (connId: string) =>
    connections.find((c) => c.id === connId)?.type ?? 'sqlite';

  const handleTableContextMenu = (e: React.MouseEvent, connId: string, tbl: TableDefinition) =>
    openContextMenu(e, buildTableContextMenuItems(connId, tbl, menuCallbacks, getConnDialect(connId)));

  const handleViewContextMenu = (e: React.MouseEvent, connId: string, vw: ViewDefinition) =>
    openContextMenu(e, buildViewContextMenuItems(connId, vw, menuCallbacks, getConnDialect(connId)));

  const handleRoutineContextMenu = (
    e: React.MouseEvent,
    connId: string,
    kind: 'procedure' | 'function' | 'package',
    item: ProcedureDefinition
  ) =>
    openContextMenu(
      e,
      buildRoutineContextMenuItems(kind, connId, item, menuCallbacks, getConnDialect(connId))
    );

  const handleObjectGroupContextMenu = (
    e: React.MouseEvent,
    spec: ObjectGroupSpec,
    connId: string,
    schemaName: string
  ) => {
    const items = buildObjectGroupContextMenuItems(
      spec,
      connId,
      schemaName,
      getConnDialect(connId),
      menuCallbacks,
      {
        showOracleMaintained,
        onToggleOracleMaintained: () => setShowOracleMaintained((prev) => !prev),
      }
    );
    if (items.length > 0) openContextMenu(e, items);
  };

  const handleColumnContextMenu = (e: React.MouseEvent, connId: string, tbl: TableDefinition, col: ColumnDefinition) =>
    openContextMenu(e, buildColumnContextMenuItems(connId, tbl, col, menuCallbacks, getConnDialect(connId)));

  const handleSchemaContextMenu = (e: React.MouseEvent, connId: string, schemaName: string) =>
    openContextMenu(e, buildSchemaContextMenuItems(connId, schemaName, menuCallbacks, getConnDialect(connId)));

  const handleRefreshSingle = async (connId: string) => {
    if (!onRefreshConnection) return;
    setRefreshingConnId(connId);
    try {
      await onRefreshConnection(connId);
    } finally {
      setRefreshingConnId((prev) => (prev === connId ? null : prev));
    }
  };

  const handleConnectSingle = async (connId: string) => {
    if (!onConnectConnection) return;
    setConnectionError((prev) => (prev?.connId === connId ? null : prev));
    onSelectConnection(connId);
    const err = await onConnectConnection(connId);
    if (typeof err === 'string' && err) {
      const target = connections.find((c) => c.id === connId);
      setConnectionError({ connId, connName: target?.name ?? connId, message: err });
    }
  };

  const handleDisconnectSingle = (connId: string) => {
    if (!onDisconnectConnection) return;
    setConnectionError((prev) => (prev?.connId === connId ? null : prev));
    onDisconnectConnection(connId);
  };

  const handleEditConnection = (conn: DatabaseConnection) => {
    setConnectionError((prev) => (prev?.connId === conn.id ? null : prev));
    onEditConnection(conn);
  };

  const handleConnectionContextMenu = (e: React.MouseEvent, conn: DatabaseConnection) =>
    openContextMenu(
      e,
      buildConnectionContextMenuItems(conn, true, {
        onConnectConnection: onConnectConnection ? handleConnectSingle : undefined,
        onDisconnectConnection: onDisconnectConnection ? handleDisconnectSingle : undefined,
        onEditConnection: handleEditConnection,
        onRefreshConnection,
        onOpenSqlEditor,
        onExportSqlite: onExportDatabase,
        onDeleteConnection,
      })
    );

  const hasConnection = connections.length > 0;

  return (
    <div
      className="flex flex-col h-full bg-[#252526] text-[#cccccc] select-none text-xs border-r border-[#1e1e1e]"
      role="region"
      aria-label="Database Navigator"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        onChange={handleImportFile}
        className="hidden"
        aria-hidden="true"
      />

      <NavigatorHeader
        hasConnection={hasConnection}
        isRefreshing={isRefreshing}
        onNewConnection={onOpenNewConnectionModal}
        onRefreshAll={onRefreshAllConnections}
        onCollapseAll={handleCollapseAll}
        onImportClick={() => fileInputRef.current?.click()}
        onExportConnections={onExportConnections}
      />

      <div className="p-2 border-b border-[#2d2d2d]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-[#858585]" />
          <input
            type="text"
            placeholder="Filter tables, views, procedures..."
            value={searchTerm}
            disabled={!hasConnection}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-[#1e1e1e] border border-[#3c3c3c] focus:border-[#007acc] disabled:opacity-40 disabled:cursor-not-allowed rounded px-2 pl-7 py-1 text-xs text-[#cccccc] placeholder-[#6b6b6b] outline-none"
            aria-label="Filter database objects"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-2 top-1.5 text-[#858585] hover:text-white"
              aria-label="Clear filter"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {connectionError && (
        <ConnectionErrorBanner
          connName={connectionError.connName}
          message={connectionError.message}
          onEditSettings={(() => {
            const failing = connections.find((c) => c.id === connectionError.connId);
            return failing ? () => handleEditConnection(failing) : undefined;
          })()}
          onDismiss={() => setConnectionError(null)}
        />
      )}

      <div className="flex-1 overflow-y-auto py-1">
        {!hasConnection ? (
          <div className="px-4 py-8 text-center text-[#858585] space-y-2">
            <Database className="w-6 h-6 mx-auto opacity-50" />
            <p className="text-xs text-[#a0a0a0]">No database connections</p>
            <button
              onClick={onOpenNewConnectionModal}
              className="px-3 py-1.5 rounded bg-[#007acc] hover:bg-[#0066ad] text-white text-xs font-medium transition-colors"
            >
              + New Connection
            </button>
          </div>
        ) : (
          connections.map((conn) => {
            const isConnExpanded = Boolean(navState.connections[conn.id]);
            const isActive = conn.id === activeConnectionId;

            return (
              <div key={conn.id} className="mb-0.5">
                <ConnectionTreeHeader
                  conn={conn}
                  isExpanded={isConnExpanded}
                  isActive={isActive}
                  isRefreshing={refreshingConnId === conn.id}
                  now={now}
                  onToggleConnection={(e) => toggleConnection(conn, e.altKey)}
                  onContextMenu={(e) => handleConnectionContextMenu(e, conn)}
                  onOpenSqlEditor={() => onOpenSqlEditor(conn.id)}
                  onConnectConnection={
                    onConnectConnection ? () => handleConnectSingle(conn.id) : undefined
                  }
                  onDisconnectConnection={
                    onDisconnectConnection ? () => handleDisconnectSingle(conn.id) : undefined
                  }
                  onRefreshConnection={
                    onRefreshConnection && isNetworkDatabaseType(conn.type)
                      ? () => handleRefreshSingle(conn.id)
                      : undefined
                  }
                  onDeleteConnection={() => onDeleteConnection(conn.id)}
                />

                {isConnExpanded && (
                  <div className="pl-3.5">
                    {conn.schemas.map((schema) => {
                      const schemaKey = `${conn.id}_${schema.name}`;
                      const isSchemaExpanded =
                        Boolean(searchTerm) || Boolean(navState.schemas[schemaKey]);

                      return (
                        <div key={schema.name} className="mt-0.5">
                          <SchemaTreeRow
                            conn={conn}
                            schemaName={schema.name}
                            isExpanded={isSchemaExpanded}
                            onToggle={(e) => toggleSchema(conn, schema, e.altKey)}
                            onContextMenu={(e) => handleSchemaContextMenu(e, conn.id, schema.name)}
                            onOpenSqlEditor={() => onOpenSqlEditor(conn.id)}
                            onOpenERDiagram={() => onOpenERDiagram(conn.id)}
                          />

                          {isSchemaExpanded && (
                            <SchemaObjectGroups
                              connId={conn.id}
                              dbType={conn.type}
                              schema={schema}
                              schemaKey={schemaKey}
                              searchTerm={searchTerm}
                              showSystemTables={conn.type === 'oracle' ? showOracleMaintained : true}
                              isRefreshing={refreshingConnId === conn.id}
                              expandedObjectGroups={navState.objectGroups}
                              expandedTables={navState.tables}
                              expandedViews={navState.views}
                              onToggleObjectGroup={(kind, recursive) =>
                                toggleObjectGroup(schemaKey, kind, schema, recursive)
                              }
                              onToggleTable={(k) =>
                                updateNavState((p) => ({
                                  ...p,
                                  tables: { ...p.tables, [k]: !p.tables[k] },
                                }))
                              }
                              onToggleView={(k) =>
                                updateNavState((p) => ({
                                  ...p,
                                  views: { ...p.views, [k]: !p.views[k] },
                                }))
                              }
                              onOpenTable={onOpenTable}
                              onOpenSqlEditor={onOpenSqlEditor}
                              onEditColumns={onEditColumns}
                              onCreateTableClick={onCreateTableClick}
                              onRefreshConnection={
                                onRefreshConnection && isNetworkDatabaseType(conn.type)
                                  ? () => handleRefreshSingle(conn.id)
                                  : undefined
                              }
                              onObjectGroupContextMenu={handleObjectGroupContextMenu}
                              onTableContextMenu={handleTableContextMenu}
                              onViewContextMenu={handleViewContextMenu}
                              onRoutineContextMenu={handleRoutineContextMenu}
                              onColumnContextMenu={handleColumnContextMenu}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
};
