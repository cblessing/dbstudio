import React from 'react';
import { DatabaseConnection } from '../../types/database';
import { getConsoleActionLabel, supportsErDiagram } from '../../utils/connectionProfiles';
import { formatElapsedSinceVerified, isConnectionStale } from '../../utils/connectionHealth';
import {
  ChevronRight,
  ChevronDown,
  ChevronsDownUp,
  Database,
  LayoutGrid,
  Code2,
  Trash2,
  Download,
  Upload,
  RefreshCw,
  Plus,
  Plug,
  Unplug,
  Loader2,
  AlertCircle,
  X,
} from 'lucide-react';

export function ConnectionErrorBanner({
  connName,
  message,
  onEditSettings,
  onDismiss,
}: {
  connName: string;
  message: string;
  onEditSettings?: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-rose-950/50 border-b border-rose-800/70 px-2.5 py-2 text-[11px] text-rose-200 flex items-start gap-2"
    >
      <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0 space-y-1">
        <div className="font-medium text-rose-100 truncate">Failed to connect to {connName}</div>
        <div className="text-rose-200/90 break-words leading-snug">{message}</div>
        {onEditSettings && (
          <button
            onClick={onEditSettings}
            className="mt-0.5 inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-900/70 hover:bg-rose-800 text-rose-100 transition-colors"
          >
            Edit Settings
          </button>
        )}
      </div>
      <button
        onClick={onDismiss}
        title="Dismiss error"
        aria-label="Dismiss connection error"
        className="p-0.5 rounded hover:bg-rose-900/70 text-rose-300 hover:text-white shrink-0"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}

export function NavigatorHeader({
  hasConnection,
  isRefreshing,
  onNewConnection,
  onRefreshAll,
  onCollapseAll,
  onImportClick,
  onExportConnections,
}: {
  hasConnection: boolean;
  isRefreshing: boolean;
  onNewConnection: () => void;
  onRefreshAll?: () => void;
  onCollapseAll: () => void;
  onImportClick: () => void;
  onExportConnections?: () => void;
}) {
  const iconBtn =
    'p-1 hover:bg-[#3c3c3c] disabled:opacity-40 disabled:cursor-not-allowed rounded text-[#cccccc] hover:text-white transition-colors';

  return (
    <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#333333] bg-[#2d2d2d]">
      <span className="font-semibold uppercase tracking-wider text-[11px] text-[#969696] flex items-center gap-1.5 truncate">
        <Database className="w-3.5 h-3.5 text-[#007acc] shrink-0" />
        <span className="truncate">Connections</span>
      </span>
      <div className="flex items-center gap-0.5 shrink-0">
        <button onClick={onNewConnection} className={iconBtn} title="New Connection" aria-label="New Database Connection">
          <Plus className="w-3.5 h-3.5 text-emerald-400" />
        </button>
        {onRefreshAll && (
          <button
            onClick={onRefreshAll}
            disabled={!hasConnection || isRefreshing}
            className={iconBtn}
            title="Refresh All Connections"
            aria-label="Refresh All Connections"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
        <button onClick={onCollapseAll} disabled={!hasConnection} className={iconBtn} title="Collapse All" aria-label="Collapse All">
          <ChevronsDownUp className="w-3.5 h-3.5 text-[#cccccc]" />
        </button>
        <button onClick={onImportClick} className={iconBtn} title="Import Connections (JSON)" aria-label="Import Connections">
          <Upload className="w-3.5 h-3.5 text-amber-400" />
        </button>
        {onExportConnections && (
          <button
            onClick={onExportConnections}
            disabled={!hasConnection}
            className={iconBtn}
            title="Export Connections (JSON)"
            aria-label="Export Connections"
          >
            <Download className="w-3.5 h-3.5 text-purple-400" />
          </button>
        )}
      </div>
    </div>
  );
}

function ConnectionPowerButton({
  conn,
  onConnect,
  onDisconnect,
}: {
  conn: DatabaseConnection;
  onConnect?: () => void;
  onDisconnect?: () => void;
}) {
  if (conn.status === 'connecting') {
    return (
      <button
        disabled
        title="Connecting..."
        aria-label={`Connecting ${conn.name}`}
        className="p-0.5 rounded text-amber-400 opacity-100 cursor-wait"
      >
        <Loader2 className="w-3 h-3 animate-spin" />
      </button>
    );
  }
  if (conn.status === 'connected') {
    if (!onDisconnect) return null;
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          e.currentTarget.blur();
          onDisconnect();
        }}
        title="Disconnect"
        aria-label={`Disconnect ${conn.name}`}
        className="p-0.5 hover:bg-[#454545] rounded text-amber-300"
      >
        <Unplug className="w-3 h-3" />
      </button>
    );
  }
  if (!onConnect) return null;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        e.currentTarget.blur();
        onConnect();
      }}
      title="Connect"
      aria-label={`Connect ${conn.name}`}
      className="p-0.5 hover:bg-[#454545] rounded text-emerald-400"
    >
      <Plug className="w-3 h-3" />
    </button>
  );
}

function getConnectionDotProps(
  conn: DatabaseConnection,
  now: number
): { className: string; title: string } {
  if (conn.status === 'connecting') {
    return { className: 'bg-amber-400 animate-pulse', title: 'Connecting...' };
  }
  if (conn.status === 'connected') {
    if (isConnectionStale(conn, now)) {
      return {
        className: 'bg-yellow-400',
        title: `Stale (last verified ${formatElapsedSinceVerified(conn.lastVerifiedAt!, now)})`,
      };
    }
    return { className: 'bg-emerald-400', title: `Connected (${conn.pingMs ?? 1}ms)` };
  }
  return { className: 'bg-zinc-500', title: 'Disconnected' };
}

export function ConnectionTreeHeader({
  conn,
  isExpanded,
  isActive,
  isRefreshing = false,
  now,
  onToggleConnection,
  onContextMenu,
  onOpenSqlEditor,
  onConnectConnection,
  onDisconnectConnection,
  onRefreshConnection,
  onDeleteConnection,
}: {
  conn: DatabaseConnection;
  isExpanded: boolean;
  isActive: boolean;
  isRefreshing?: boolean;
  now: number;
  onToggleConnection: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onOpenSqlEditor: () => void;
  onConnectConnection?: () => void;
  onDisconnectConnection?: () => void;
  onRefreshConnection?: () => void;
  onDeleteConnection: () => void;
}) {
  const consoleLabel = getConsoleActionLabel(conn.type);
  const dot = getConnectionDotProps(conn, now);
  const isConnecting = conn.status === 'connecting';

  return (
    <div
      className={`group flex items-center justify-between px-2 py-1.5 rounded-sm hover:bg-[#2a2d2e] ${
        isActive ? 'bg-[#37373d] text-white font-medium' : 'text-[#cccccc]'
      }`}
      onContextMenu={onContextMenu}
      title="Right-click for connection actions"
    >
      <div
        className="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer"
        onClick={onToggleConnection}
      >
        <span className="text-[#858585] group-hover:text-white">
          {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </span>
        <div
          className="w-4 h-4 rounded flex items-center justify-center shrink-0 text-white font-bold text-[9px]"
          style={{ backgroundColor: conn.colorBadge }}
          title={`${conn.type.toUpperCase()} Driver`}
        >
          {conn.type.slice(0, 2).toUpperCase()}
        </div>
        <span className="truncate flex-1" title={conn.name}>
          {conn.name}
        </span>
      </div>

      <div className="flex items-center gap-1 ml-1 shrink-0">
        <div
          className={
            isConnecting
              ? 'opacity-100 flex items-center'
              : 'w-0 overflow-hidden opacity-0 group-hover:w-auto group-hover:overflow-visible group-hover:opacity-100 has-[:focus-visible]:w-auto has-[:focus-visible]:overflow-visible has-[:focus-visible]:opacity-100 flex items-center'
          }
        >
          <ConnectionPowerButton
            conn={conn}
            onConnect={onConnectConnection}
            onDisconnect={onDisconnectConnection}
          />
        </div>
        <div className="w-0 overflow-hidden opacity-0 group-hover:w-auto group-hover:overflow-visible group-hover:opacity-100 has-[:focus-visible]:w-auto has-[:focus-visible]:overflow-visible has-[:focus-visible]:opacity-100 flex items-center gap-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOpenSqlEditor();
            }}
            title={consoleLabel}
            aria-label={`Open ${consoleLabel} for ${conn.name}`}
            className="p-0.5 hover:bg-[#454545] rounded text-amber-300"
          >
            <Code2 className="w-3 h-3" />
          </button>
          {onRefreshConnection && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRefreshConnection();
              }}
              disabled={isRefreshing}
              title="Refresh Schema"
              aria-label={`Refresh Schema for ${conn.name}`}
              className="p-0.5 hover:bg-[#454545] disabled:opacity-50 rounded text-sky-400"
            >
              <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDeleteConnection();
            }}
            title="Remove Connection"
            aria-label={`Remove Connection ${conn.name}`}
            className="p-0.5 hover:bg-rose-900/60 rounded text-rose-400"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot.className}`}
          title={dot.title}
          aria-label={`${conn.name} status: ${dot.title}`}
        />
      </div>
    </div>
  );
}

export function SchemaTreeRow({
  conn,
  schemaName,
  isExpanded,
  onToggle,
  onContextMenu,
  onOpenSqlEditor,
  onOpenERDiagram,
}: {
  conn: DatabaseConnection;
  schemaName: string;
  isExpanded: boolean;
  onToggle: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onOpenSqlEditor: () => void;
  onOpenERDiagram: () => void;
}) {
  const showErd = supportsErDiagram(conn.type);
  const consoleLabel = getConsoleActionLabel(conn.type);

  return (
    <div
      className="group flex items-center justify-between px-2 py-1 cursor-pointer hover:bg-[#2a2d2e] text-[#b0b0b0] rounded-sm"
      onClick={onToggle}
      onContextMenu={onContextMenu}
      title={showErd ? 'Right-click for schema actions (Create Table, SQL, ERD)' : 'Right-click for schema actions'}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <span className="text-[#858585]">
          {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        </span>
        <Database className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="font-medium text-[#cccccc] truncate">{schemaName}</span>
      </div>
      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 ml-1">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onOpenSqlEditor();
          }}
          title={consoleLabel}
          aria-label={`Open ${consoleLabel} for ${schemaName}`}
          className="p-0.5 hover:bg-[#454545] rounded text-amber-300"
        >
          <Code2 className="w-3 h-3" />
        </button>
        {showErd && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOpenERDiagram();
            }}
            title="View Schema ER Diagram"
            aria-label={`Open ER Diagram for ${schemaName}`}
            className="p-0.5 hover:bg-[#454545] rounded text-sky-300"
          >
            <LayoutGrid className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
}
