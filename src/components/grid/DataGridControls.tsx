import React from 'react';
import {
  Search,
  Download,
  Plus,
  Trash2,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Save,
  RotateCcw,
  Pencil,
  CopyPlus,
} from 'lucide-react';
import {
  EXPORT_OPTIONS,
  ExportFormat,
  formatCellDisplay,
} from './dataGridUtils';

export function DataGridToolbar({
  searchFilter,
  onSearchChange,
  filteredCount,
  totalCount,
  onRefresh,
  exportDropdownOpen,
  onToggleExportDropdown,
  onExport,
}: {
  searchFilter: string;
  onSearchChange: (val: string) => void;
  filteredCount: number;
  totalCount: number;
  onRefresh?: () => void;
  exportDropdownOpen: boolean;
  onToggleExportDropdown: () => void;
  onExport: (format: ExportFormat) => void;
}) {
  return (
    <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#2d2d2d] bg-[#252526] gap-2">
      <div className="flex items-center gap-2 flex-1">
        <div className="relative max-w-xs w-full">
          <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-[#858585]" />
          <input
            type="text"
            placeholder="Search in grid results..."
            value={searchFilter}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full bg-[#1e1e1e] border border-[#3c3c3c] focus:border-[#007acc] rounded px-2 pl-7 py-1 text-xs text-[#cccccc] outline-none"
            aria-label="Filter result rows"
          />
        </div>

        {searchFilter && (
          <span className="text-[11px] text-[#858585]">
            Filtered ({filteredCount} / {totalCount})
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {onRefresh && (
          <button
            onClick={onRefresh}
            className="flex items-center gap-1 px-2 py-1 bg-[#333333] hover:bg-[#3c3c3c] text-white rounded transition-colors"
            title="Refresh Grid Data"
            aria-label="Refresh Grid Data"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        )}

        <div className="relative">
          <button
            onClick={onToggleExportDropdown}
            className="flex items-center gap-1 px-2 py-1 bg-[#333333] hover:bg-[#3c3c3c] text-[#cccccc] hover:text-white rounded transition-colors"
            title="Export Results (CSV, JSON, SQL, Markdown)"
            aria-label="Export Data"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" />
            <span>Export</span>
          </button>

          {exportDropdownOpen && (
            <div className="absolute right-0 top-full mt-1 w-44 bg-[#252526] border border-[#3c3c3c] rounded shadow-xl py-1 z-50 text-xs">
              {EXPORT_OPTIONS.map((opt) => (
                <button
                  key={opt.format}
                  onClick={() => onExport(opt.format)}
                  className="w-full text-left px-3 py-1.5 hover:bg-[#007acc] hover:text-white text-[#cccccc] flex items-center justify-between"
                >
                  <span>{opt.label}</span>
                  <span className="text-[10px] opacity-60">{opt.ext}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export interface FooterEditActionsProps {
  isEditable: boolean;
  hasSelection: boolean;
  canAddRow: boolean;
  pendingCount: number;
  isSaving: boolean;
  onSaveChanges: () => void;
  onCancelChanges: () => void;
  onEditCell: () => void;
  onAddRow: () => void;
  onDuplicateRow: () => void;
  onDeleteRow: () => void;
}

function FooterActionButton({
  label,
  ariaLabel,
  title,
  disabled,
  icon,
  toneClass = 'bg-[#333333] hover:bg-[#3c3c3c] text-[#cccccc] hover:text-white',
  onClick,
}: {
  label: string;
  ariaLabel: string;
  title: string;
  disabled: boolean;
  icon: React.ReactNode;
  toneClass?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${toneClass}`}
      title={title}
      aria-label={ariaLabel}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function FooterCommitButtons({
  pendingCount,
  isSaving,
  onSaveChanges,
  onCancelChanges,
}: Pick<FooterEditActionsProps, 'pendingCount' | 'isSaving' | 'onSaveChanges' | 'onCancelChanges'>) {
  const hasPending = pendingCount > 0 && !isSaving;
  const saveTone = hasPending
    ? 'bg-[#238636] hover:bg-[#2ea043] text-white'
    : 'bg-[#333333] text-[#cccccc]';

  return (
    <>
      <FooterActionButton
        label={isSaving ? 'Saving...' : 'Save'}
        ariaLabel="Save Changes"
        title={hasPending ? `Save ${pendingCount} pending change(s)` : 'No pending changes to save'}
        disabled={!hasPending}
        toneClass={saveTone}
        icon={<Save className="w-3.5 h-3.5" />}
        onClick={onSaveChanges}
      />
      <FooterActionButton
        label="Cancel"
        ariaLabel="Cancel Changes"
        title={hasPending ? 'Discard all pending changes' : 'No pending changes to cancel'}
        disabled={!hasPending}
        icon={<RotateCcw className="w-3.5 h-3.5" />}
        onClick={onCancelChanges}
      />
    </>
  );
}

function FooterRowActionButtons({
  isEditable,
  hasSelection,
  canAddRow,
  isSaving,
  onEditCell,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
}: Pick<
  FooterEditActionsProps,
  'isEditable' | 'hasSelection' | 'canAddRow' | 'isSaving' | 'onEditCell' | 'onAddRow' | 'onDuplicateRow' | 'onDeleteRow'
>) {
  const canActOnRow = isEditable && hasSelection && !isSaving;
  const disabledHint = isEditable ? 'Select a cell to enable row actions' : 'Read-only query result';
  const addEnabled = canAddRow && !isSaving;

  return (
    <>
      <FooterActionButton
        label="Edit Cell"
        ariaLabel="Edit Cell"
        title={canActOnRow ? 'Edit selected cell (Double-click / F2)' : disabledHint}
        disabled={!canActOnRow}
        icon={<Pencil className="w-3.5 h-3.5 text-sky-400" />}
        onClick={onEditCell}
      />
      <FooterActionButton
        label="Add Row"
        ariaLabel="Add Row"
        title={addEnabled ? 'Add new row with defaults' : disabledHint}
        disabled={!addEnabled}
        icon={<Plus className="w-3.5 h-3.5 text-emerald-400" />}
        onClick={onAddRow}
      />
      <FooterActionButton
        label="Duplicate Row"
        ariaLabel="Duplicate Row"
        title={canActOnRow ? 'Duplicate selected row' : disabledHint}
        disabled={!canActOnRow}
        icon={<CopyPlus className="w-3.5 h-3.5 text-amber-400" />}
        onClick={onDuplicateRow}
      />
      <FooterActionButton
        label="Delete Row"
        ariaLabel="Delete Row"
        title={canActOnRow ? 'Delete selected row' : disabledHint}
        disabled={!canActOnRow}
        toneClass="bg-[#333333] hover:bg-rose-800 text-[#cccccc] hover:text-white"
        icon={<Trash2 className="w-3.5 h-3.5 text-rose-400" />}
        onClick={onDeleteRow}
      />
    </>
  );
}

function FooterEditActionBar(props: FooterEditActionsProps) {
  return (
    <div className="flex items-center gap-1">
      <FooterCommitButtons
        pendingCount={props.pendingCount}
        isSaving={props.isSaving}
        onSaveChanges={props.onSaveChanges}
        onCancelChanges={props.onCancelChanges}
      />
      <span className="h-3.5 w-px bg-[#3c3c3c] mx-0.5" aria-hidden="true" />
      <FooterRowActionButtons
        isEditable={props.isEditable}
        hasSelection={props.hasSelection}
        canAddRow={props.canAddRow}
        isSaving={props.isSaving}
        onEditCell={props.onEditCell}
        onAddRow={props.onAddRow}
        onDuplicateRow={props.onDuplicateRow}
        onDeleteRow={props.onDeleteRow}
      />
      {props.pendingCount > 0 && (
        <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-900/40 text-amber-300 border border-amber-700/40 text-[10px]">
          {props.pendingCount} unsaved
        </span>
      )}
    </div>
  );
}

export function DataGridPaginationFooter({
  rowCount,
  hasMore,
  executionTimeMs,
  fetchTimeMs,
  pageSize,
  currentPage,
  totalPages,
  isLoadingMore,
  onPageSizeChange,
  onPrevPage,
  onNextPage,
  editActions,
}: {
  rowCount: number;
  hasMore: boolean;
  executionTimeMs: number;
  fetchTimeMs: number;
  pageSize: number;
  currentPage: number;
  totalPages: number;
  isLoadingMore: boolean;
  onPageSizeChange: (size: number) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  editActions: FooterEditActionsProps;
}) {
  const isAtEnd = currentPage === totalPages && !hasMore;
  const nextTitle =
    currentPage === totalPages && hasMore ? 'Load next 1,000 rows' : 'Next Page';

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t border-[#2d2d2d] bg-[#252526] select-none text-[11px] text-[#969696]">
      <FooterEditActionBar {...editActions} />

      <div className="flex items-center gap-2 ml-auto">
        <span className="text-[#858585] hidden sm:inline">
          {rowCount}
          {hasMore ? '+' : ''} rows ({executionTimeMs}ms / {fetchTimeMs}ms)
        </span>

        <span>Rows per page:</span>
        <select
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
          className="bg-[#1e1e1e] border border-[#3c3c3c] text-white rounded px-1.5 py-0.5 outline-none"
          aria-label="Rows per page"
        >
          <option value={10}>10</option>
          <option value={25}>25</option>
          <option value={50}>50</option>
          <option value={100}>100</option>
          <option value={500}>500</option>
          <option value={1000}>1000</option>
        </select>

        <span className="mx-1">
          Page {currentPage} of {totalPages}
          {hasMore ? '+' : ''}
        </span>

        <button
          onClick={onPrevPage}
          disabled={currentPage === 1 || isLoadingMore}
          className="p-1 hover:bg-[#3c3c3c] disabled:opacity-30 rounded text-white"
          aria-label="Previous Page"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button
          onClick={onNextPage}
          disabled={isAtEnd || isLoadingMore}
          className="p-1 hover:bg-[#3c3c3c] disabled:opacity-30 rounded text-white"
          title={nextTitle}
          aria-label="Next Page"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function CellInspectorModal({
  inspectCell,
  onClose,
  onCopy,
}: {
  inspectCell: { col: string; value: any };
  onClose: () => void;
  onCopy: (text: string) => void;
}) {
  const displayValue = formatCellDisplay(inspectCell.value, true);
  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#252526] border border-[#3c3c3c] rounded-lg shadow-2xl w-full max-w-lg p-4 font-sans text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-2 border-b border-[#3c3c3c]">
          <span className="font-semibold text-white">
            Cell Value Inspector: <span className="text-[#007acc]">{inspectCell.col}</span>
          </span>
          <button onClick={onClose} className="text-[#858585] hover:text-white">
            ✕
          </button>
        </div>
        <div className="py-3">
          <textarea
            readOnly
            value={displayValue}
            rows={8}
            className="w-full bg-[#1e1e1e] border border-[#3c3c3c] rounded p-2 text-white font-mono text-xs outline-none select-text"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-[#3c3c3c]">
          <button
            onClick={() => {
              onCopy(displayValue);
              onClose();
            }}
            className="px-3 py-1 bg-[#007acc] text-white rounded hover:bg-[#0062a3]"
          >
            Copy Value
          </button>
          <button
            onClick={onClose}
            className="px-3 py-1 bg-[#333333] text-white rounded hover:bg-[#3c3c3c]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
