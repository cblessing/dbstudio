import React, { useState, useMemo } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { ColumnDefinition, DatabaseType } from '../../types/database';
import { downloadFile } from '../../utils/exportData';
import { ContextMenu, ContextMenuItem } from '../dialogs/ContextMenu';
import {
  ExportFormat,
  formatCellDisplay,
  filterAndSortDisplayRows,
  serializeExportData,
} from './dataGridUtils';
import {
  buildGridHeaderContextMenuItems,
  buildGridRowContextMenuItems,
} from './dataGridMenus';
import {
  DataGridToolbar,
  DataGridPaginationFooter,
  CellInspectorModal,
} from './DataGridControls';
import { DataGridTable } from './DataGridTable';
import {
  EMPTY_STAGED_CHANGES,
  GridDisplayRow,
  StagedGridChanges,
  buildDisplayRows,
  buildStagedCommitStatements,
  buildStagedDuplicateRow,
  buildStagedEmptyRow,
  countPendingChanges,
  isAutoIncrementColumn,
  stageCellEdit,
  stageRowDelete,
} from './stagedGridEditing';

export interface DataGridProps {
  columns: string[];
  rows: Record<string, any>[];
  tableName?: string;
  schemaColumns?: ColumnDefinition[];
  dialect?: DatabaseType;
  executionTimeMs?: number;
  fetchTimeMs?: number;
  hasMore?: boolean;
  onLoadMore?: () => Promise<void> | void;
  onRefresh?: () => void;
  onCommitChanges?: (statements: string[]) => Promise<void>;
}

function pickInitialFocusColumn(columns: string[], schemaColumns?: ColumnDefinition[]): string {
  if (!schemaColumns) return columns[0] ?? '';
  const nonAuto = columns.find((col) => {
    const def = schemaColumns.find((c) => c.name.toLowerCase() === col.toLowerCase());
    return !def || !isAutoIncrementColumn(def);
  });
  return nonAuto ?? columns[0] ?? '';
}

function nextSortState(
  currentCol: string | null,
  currentDir: 'ASC' | 'DESC' | null,
  clickedCol: string
): { col: string | null; dir: 'ASC' | 'DESC' | null } {
  if (currentCol !== clickedCol) return { col: clickedCol, dir: 'ASC' };
  if (currentDir === 'ASC') return { col: clickedCol, dir: 'DESC' };
  return { col: null, dir: null };
}

function SaveErrorBanner({ error, onDismiss }: { error: string; onDismiss: () => void }) {
  return (
    <div
      role="alert"
      className="bg-rose-950/80 border-b border-rose-800 text-rose-200 px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
        <span className="truncate font-mono">{error}</span>
      </div>
      <button
        onClick={onDismiss}
        className="text-rose-300 hover:text-white shrink-0"
        aria-label="Dismiss save error"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function DataGridStatusBanners({
  copyNotification,
  saveError,
  onDismissError,
}: {
  copyNotification: string | null;
  saveError: string | null;
  onDismissError: () => void;
}) {
  return (
    <>
      {copyNotification && (
        <div className="bg-emerald-600 text-white px-3 py-1 text-center font-medium transition-all">
          {copyNotification}
        </div>
      )}
      {saveError && <SaveErrorBanner error={saveError} onDismiss={onDismissError} />}
    </>
  );
}

function DataGridOverlays({
  inspectCell,
  contextMenu,
  onCloseInspector,
  onCopyInspector,
  onCloseContextMenu,
}: {
  inspectCell: { col: string; value: any } | null;
  contextMenu: { x: number; y: number; items: ContextMenuItem[] } | null;
  onCloseInspector: () => void;
  onCopyInspector: (val: string) => void;
  onCloseContextMenu: () => void;
}) {
  return (
    <>
      {inspectCell && (
        <CellInspectorModal
          inspectCell={inspectCell}
          onClose={onCloseInspector}
          onCopy={onCopyInspector}
        />
      )}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={onCloseContextMenu}
        />
      )}
    </>
  );
}

function canEnableAddRow(isEditable: boolean, hasSelection: boolean, rowCount: number): boolean {
  if (!isEditable) return false;
  return hasSelection || rowCount === 0;
}

export const DataGrid: React.FC<DataGridProps> = ({
  columns,
  rows: initialRows,
  tableName = 'result_set',
  schemaColumns,
  dialect = 'sqlite',
  executionTimeMs = 1.2,
  fetchTimeMs = 0.5,
  hasMore = false,
  onLoadMore,
  onRefresh,
  onCommitChanges,
}) => {
  const [prevRowsRef, setPrevRowsRef] = useState(initialRows);
  const [prevTableName, setPrevTableName] = useState(tableName);
  const [staged, setStaged] = useState<StagedGridChanges>(EMPTY_STAGED_CHANGES);
  const [nextAddedId, setNextAddedId] = useState(1);
  const [searchFilter, setSearchFilter] = useState('');
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<'ASC' | 'DESC' | null>(null);
  const [pageSize, setPageSize] = useState(25);
  const [currentPage, setCurrentPage] = useState(1);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ rowKey: string; col: string } | null>(null);
  const [editingCell, setEditingCell] = useState<{ rowKey: string; col: string } | null>(null);
  const [editValue, setEditValue] = useState<string>('');
  const [inspectCell, setInspectCell] = useState<{ col: string; value: any } | null>(null);
  const [copyNotification, setCopyNotification] = useState<string | null>(null);
  const [exportDropdownOpen, setExportDropdownOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);

  if (initialRows !== prevRowsRef || tableName !== prevTableName) {
    setPrevRowsRef(initialRows);
    setPrevTableName(tableName);
    setStaged(EMPTY_STAGED_CHANGES);
    setSelectedCell(null);
    setEditingCell(null);
    setSaveError(null);
  }

  const isEditable = Boolean(onCommitChanges);
  const allDisplayRows = useMemo(() => buildDisplayRows(initialRows, staged), [initialRows, staged]);
  const filteredAndSortedRows = useMemo(
    () => filterAndSortDisplayRows(allDisplayRows, searchFilter, sortColumn, sortDirection),
    [allDisplayRows, searchFilter, sortColumn, sortDirection]
  );

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedRows.length / pageSize));
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredAndSortedRows.slice(start, start + pageSize);
  }, [filteredAndSortedRows, currentPage, pageSize]);

  const selectedRow = useMemo(
    () => (selectedCell ? allDisplayRows.find((r) => r.rowKey === selectedCell.rowKey) ?? null : null),
    [allDisplayRows, selectedCell]
  );
  const pendingCount = countPendingChanges(staged);

  const copyToClipboard = (text: string, notificationMessage?: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    if (notificationMessage) {
      setCopyNotification(notificationMessage);
      setTimeout(() => setCopyNotification(null), 2000);
    }
  };

  const handleHeaderContextMenu = (e: React.MouseEvent, col: string) => {
    e.preventDefault();
    e.stopPropagation();
    const items = buildGridHeaderContextMenuItems(
      col,
      (nextCol, nextDir) => {
        setSortColumn(nextCol);
        setSortDirection(nextDir);
      },
      copyToClipboard,
      setSearchFilter
    );
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };

  const startEditing = (row: GridDisplayRow, col: string) => {
    if (!isEditable || row.isDeleted) return;
    setSelectedCell({ rowKey: row.rowKey, col });
    setEditingCell({ rowKey: row.rowKey, col });
    setEditValue(formatCellDisplay(row.values[col]));
  };

  const commitInlineEdit = () => {
    if (!editingCell) return;
    const target = allDisplayRows.find((r) => r.rowKey === editingCell.rowKey);
    if (target) {
      setStaged((prev) => stageCellEdit(prev, target, editingCell.col, editValue));
    }
    setEditingCell(null);
  };

  const handleTabEdit = (direction: 1 | -1) => {
    if (!editingCell) return;
    const target = allDisplayRows.find((r) => r.rowKey === editingCell.rowKey);
    if (target) {
      setStaged((prev) => stageCellEdit(prev, target, editingCell.col, editValue));
    }
    const nextColIdx = columns.indexOf(editingCell.col) + direction;
    if (target && nextColIdx >= 0 && nextColIdx < columns.length) {
      const nextCol = columns[nextColIdx];
      setSelectedCell({ rowKey: target.rowKey, col: nextCol });
      setEditingCell({ rowKey: target.rowKey, col: nextCol });
      setEditValue(formatCellDisplay(target.values[nextCol]));
      return;
    }
    setEditingCell(null);
  };

  const appendStagedRow = (values: Record<string, any>, focusCol: string) => {
    const rowKey = `new-${nextAddedId}`;
    setNextAddedId((n) => n + 1);
    setStaged((prev) => ({ ...prev, addedRows: [...prev.addedRows, { rowKey, values }] }));
    setCurrentPage(Math.max(1, Math.ceil((filteredAndSortedRows.length + 1) / pageSize)));
    setSelectedCell({ rowKey, col: focusCol });
    setEditingCell(null);
  };

  const handleAddRow = () => {
    if (!isEditable) return;
    const values = buildStagedEmptyRow(columns, schemaColumns, allDisplayRows.map((r) => r.values));
    appendStagedRow(values, pickInitialFocusColumn(columns, schemaColumns));
  };

  const handleDuplicateRow = (sourceRow?: GridDisplayRow) => {
    const target = sourceRow ?? selectedRow;
    if (!isEditable || !target) return;
    const allValues = allDisplayRows.map((r) => r.values);
    const values = buildStagedDuplicateRow(target.values, columns, schemaColumns, allValues);
    appendStagedRow(values, selectedCell?.col ?? pickInitialFocusColumn(columns, schemaColumns));
  };

  const handleDeleteRow = (targetRow?: GridDisplayRow) => {
    const target = targetRow ?? selectedRow;
    if (!isEditable || !target) return;
    setStaged((prev) => stageRowDelete(prev, target));
    setEditingCell(null);
    if (target.kind === 'added') setSelectedCell(null);
  };

  const handleSaveChanges = async () => {
    if (!onCommitChanges || pendingCount === 0 || isSaving) return;
    setSaveError(null);
    const statements = buildStagedCommitStatements(
      tableName,
      schemaColumns ?? [],
      dialect,
      initialRows,
      staged
    );
    if (statements.length === 0) {
      setStaged(EMPTY_STAGED_CHANGES);
      return;
    }
    setIsSaving(true);
    try {
      await onCommitChanges(statements);
      setStaged(EMPTY_STAGED_CHANGES);
      setSelectedCell(null);
      setEditingCell(null);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleRowContextMenu = (
    e: React.MouseEvent,
    row: GridDisplayRow,
    globalRowIdx: number,
    col?: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedCell({ rowKey: row.rowKey, col: col ?? columns[0] ?? '' });

    const items = buildGridRowContextMenuItems({
      row: row.values,
      globalRowIdx,
      col,
      tableName,
      columns,
      onCopy: copyToClipboard,
      onInspectCell: (c, value) => setInspectCell({ col: c, value }),
      onEditCell: isEditable && !row.isDeleted ? (c) => startEditing(row, c) : undefined,
      onDuplicateRow: isEditable ? () => handleDuplicateRow(row) : undefined,
      onDeleteRow: isEditable ? () => handleDeleteRow(row) : undefined,
    });
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };

  const handleExport = (format: ExportFormat) => {
    setExportDropdownOpen(false);
    setCopyNotification(`Preparing ${format.toUpperCase()} export...`);
    setTimeout(() => {
      try {
        const exportRows = filteredAndSortedRows.map((r) => r.values);
        const { content, mimeType, ext } = serializeExportData(format, tableName, columns, exportRows);
        downloadFile(`${tableName}_export.${ext}`, content, mimeType);
        setCopyNotification(`Export ready (${exportRows.length} rows)`);
      } catch (err: unknown) {
        setCopyNotification(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setTimeout(() => setCopyNotification(null), 2500);
      }
    }, 0);
  };

  const handleNextPage = async () => {
    if (currentPage < totalPages) {
      setCurrentPage((p) => p + 1);
      return;
    }
    if (!hasMore || !onLoadMore || isLoadingMore) return;
    const nextPage = totalPages + 1;
    setIsLoadingMore(true);
    try {
      await onLoadMore();
      setCurrentPage(nextPage);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const hasSelection = Boolean(selectedRow && selectedCell);

  return (
    <div className="flex flex-col h-full bg-[#1e1e1e] text-[#cccccc] font-sans text-xs select-none">
      <DataGridToolbar
        searchFilter={searchFilter}
        onSearchChange={setSearchFilter}
        filteredCount={filteredAndSortedRows.length}
        totalCount={allDisplayRows.length}
        onRefresh={onRefresh}
        exportDropdownOpen={exportDropdownOpen}
        onToggleExportDropdown={() => setExportDropdownOpen(!exportDropdownOpen)}
        onExport={handleExport}
      />

      <DataGridStatusBanners
        copyNotification={copyNotification}
        saveError={saveError}
        onDismissError={() => setSaveError(null)}
      />

      <div className="flex-1 overflow-auto bg-[#1e1e1e] relative">
        <DataGridTable
          columns={columns}
          paginatedRows={paginatedRows}
          currentPage={currentPage}
          pageSize={pageSize}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          selectedCell={selectedCell}
          editingCell={editingCell}
          editValue={editValue}
          isEditable={isEditable}
          onHeaderClick={(col) => {
            const next = nextSortState(sortColumn, sortDirection, col);
            setSortColumn(next.col);
            setSortDirection(next.dir);
          }}
          onHeaderContextMenu={handleHeaderContextMenu}
          onSelectCell={(rowKey, col) => setSelectedCell({ rowKey, col })}
          onRowContextMenu={handleRowContextMenu}
          onStartEditing={startEditing}
          onEditValueChange={setEditValue}
          onSaveEdit={commitInlineEdit}
          onCancelEdit={() => setEditingCell(null)}
          onTabEdit={handleTabEdit}
          onInspectCell={(col, value) => setInspectCell({ col, value })}
        />
      </div>

      <DataGridPaginationFooter
        rowCount={filteredAndSortedRows.length}
        hasMore={hasMore}
        executionTimeMs={executionTimeMs}
        fetchTimeMs={fetchTimeMs}
        pageSize={pageSize}
        currentPage={currentPage}
        totalPages={totalPages}
        isLoadingMore={isLoadingMore}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setCurrentPage(1);
        }}
        onPrevPage={() => setCurrentPage((p) => Math.max(1, p - 1))}
        onNextPage={handleNextPage}
        editActions={{
          isEditable,
          hasSelection,
          canAddRow: canEnableAddRow(isEditable, hasSelection, allDisplayRows.length),
          pendingCount,
          isSaving,
          onSaveChanges: handleSaveChanges,
          onCancelChanges: () => {
            setStaged(EMPTY_STAGED_CHANGES);
            setEditingCell(null);
            setSaveError(null);
          },
          onEditCell: () => {
            if (selectedRow && selectedCell) startEditing(selectedRow, selectedCell.col);
          },
          onAddRow: handleAddRow,
          onDuplicateRow: () => handleDuplicateRow(),
          onDeleteRow: () => handleDeleteRow(),
        }}
      />

      <DataGridOverlays
        inspectCell={inspectCell}
        contextMenu={contextMenu}
        onCloseInspector={() => setInspectCell(null)}
        onCopyInspector={(val) => copyToClipboard(val, 'Copied full value')}
        onCloseContextMenu={() => setContextMenu(null)}
      />
    </div>
  );
};
