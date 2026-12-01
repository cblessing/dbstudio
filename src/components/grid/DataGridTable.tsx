import React from 'react';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import { GridCellContent } from './dataGridMenus';
import { GridDisplayRow } from './stagedGridEditing';

function getRowVisualClass(row: GridDisplayRow, isRowSelected: boolean, rowIdx: number): string {
  if (row.isDeleted) return 'bg-rose-950/40 text-rose-300/80 line-through opacity-75';
  if (isRowSelected) return 'bg-[#04395e] text-white';
  if (row.kind === 'added') return 'bg-emerald-950/35 hover:bg-emerald-950/50';
  return rowIdx % 2 === 0
    ? 'bg-[#1e1e1e] hover:bg-[#2a2d2e]'
    : 'bg-[#222222] hover:bg-[#2a2d2e]';
}

function getCellVisualClass(
  isSelectedCell: boolean,
  isEditedCell: boolean,
  isRowAdded: boolean
): string {
  const base = 'px-3 py-1 border-r border-[#2d2d2d] max-w-xs truncate cursor-cell relative group';
  if (isSelectedCell) return `${base} ring-1 ring-inset ring-[#007acc] bg-[#094771]/70`;
  if (isEditedCell && !isRowAdded) return `${base} bg-amber-900/35`;
  return base;
}

function getRowNumberLabel(row: GridDisplayRow, globalRowIdx: number): string {
  if (row.isDeleted) return '−';
  if (row.kind === 'added') return '+';
  return String(globalRowIdx + 1);
}

export function DataGridTable({
  columns,
  paginatedRows,
  currentPage,
  pageSize,
  sortColumn,
  sortDirection,
  selectedCell,
  editingCell,
  editValue,
  isEditable,
  onHeaderClick,
  onHeaderContextMenu,
  onSelectCell,
  onRowContextMenu,
  onStartEditing,
  onEditValueChange,
  onSaveEdit,
  onCancelEdit,
  onTabEdit,
  onInspectCell,
}: {
  columns: string[];
  paginatedRows: GridDisplayRow[];
  currentPage: number;
  pageSize: number;
  sortColumn: string | null;
  sortDirection: 'ASC' | 'DESC' | null;
  selectedCell: { rowKey: string; col: string } | null;
  editingCell: { rowKey: string; col: string } | null;
  editValue: string;
  isEditable: boolean;
  onHeaderClick: (col: string) => void;
  onHeaderContextMenu: (e: React.MouseEvent, col: string) => void;
  onSelectCell: (rowKey: string, col: string) => void;
  onRowContextMenu: (
    e: React.MouseEvent,
    row: GridDisplayRow,
    globalRowIdx: number,
    col?: string
  ) => void;
  onStartEditing: (row: GridDisplayRow, col: string) => void;
  onEditValueChange: (val: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onTabEdit?: (direction: 1 | -1) => void;
  onInspectCell: (col: string, val: any) => void;
}) {
  if (columns.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-[#858585] p-6">
        <p>No columns returned or empty query.</p>
      </div>
    );
  }

  const renderSortIcon = (col: string) => {
    if (sortColumn !== col) {
      return <ArrowUpDown className="w-3 h-3 opacity-30 hover:opacity-100" />;
    }
    return sortDirection === 'ASC' ? (
      <ArrowUp className="w-3 h-3 text-[#007acc]" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#007acc]" />
    );
  };

  return (
    <table className="w-full border-collapse font-mono text-xs text-left">
      <thead className="sticky top-0 bg-[#2d2d2d] z-10 border-b border-[#3c3c3c] select-none">
        <tr>
          <th className="w-12 px-2 py-1.5 text-center text-[#858585] border-r border-[#3c3c3c] font-sans font-normal text-[11px]">
            #
          </th>
          {columns.map((col) => (
            <th
              key={col}
              onClick={() => onHeaderClick(col)}
              onContextMenu={(e) => onHeaderContextMenu(e, col)}
              className="px-3 py-1.5 border-r border-[#3c3c3c] text-[#cccccc] hover:bg-[#383838] cursor-pointer transition-colors whitespace-nowrap"
              title="Click to sort, Right-click for column actions"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{col}</span>
                <span className="text-[#858585]">{renderSortIcon(col)}</span>
              </div>
            </th>
          ))}
        </tr>
      </thead>

      <tbody>
        {paginatedRows.length === 0 ? (
          <tr>
            <td
              colSpan={columns.length + 1}
              className="p-8 text-center text-[#858585] font-sans"
            >
              No matching records found.
            </td>
          </tr>
        ) : (
          paginatedRows.map((row, rowIdx) => {
            const globalRowIdx = (currentPage - 1) * pageSize + rowIdx;
            const isRowSelected = selectedCell?.rowKey === row.rowKey;

            return (
              <tr
                key={row.rowKey}
                onContextMenu={(e) => onRowContextMenu(e, row, globalRowIdx)}
                className={`border-b border-[#2d2d2d] transition-colors ${getRowVisualClass(
                  row,
                  isRowSelected,
                  rowIdx
                )}`}
              >
                <td
                  onClick={() => onSelectCell(row.rowKey, columns[0])}
                  className="px-2 py-1 text-center text-[#6e6e6e] border-r border-[#2d2d2d] select-none font-sans text-[11px] cursor-pointer"
                >
                  {getRowNumberLabel(row, globalRowIdx)}
                </td>

                {columns.map((col) => {
                  const isEditingThis =
                    editingCell?.rowKey === row.rowKey && editingCell.col === col;
                  const isSelectedCell =
                    selectedCell?.rowKey === row.rowKey && selectedCell.col === col;
                  const cellTitle = isEditable
                    ? 'Click to select, Double-click to edit, Right-click for actions'
                    : 'Click to select, Right-click for row/cell actions';

                  return (
                    <td
                      key={col}
                      onClick={() => onSelectCell(row.rowKey, col)}
                      onDoubleClick={() => onStartEditing(row, col)}
                      onContextMenu={(e) => onRowContextMenu(e, row, globalRowIdx, col)}
                      className={getCellVisualClass(
                        isSelectedCell,
                        row.editedCols.has(col),
                        row.kind === 'added'
                      )}
                      title={cellTitle}
                    >
                      <GridCellContent
                        col={col}
                        cellValue={row.values[col]}
                        isEditing={isEditingThis}
                        editValue={editValue}
                        onEditValueChange={onEditValueChange}
                        onSaveEdit={onSaveEdit}
                        onCancelEdit={onCancelEdit}
                        onTabEdit={onTabEdit}
                        onInspect={onInspectCell}
                      />
                    </td>
                  );
                })}
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );
}
