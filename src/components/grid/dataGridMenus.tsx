import React from 'react';
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Copy,
  Plus,
  Trash2,
  Eye,
  Check,
  Filter,
  Code2,
  FileCode,
  Pencil,
} from 'lucide-react';
import { exportToSqlInsert } from '../../utils/exportData';
import { ContextMenuItem } from '../dialogs/ContextMenu';
import { formatCellDisplay } from './dataGridUtils';

function InlineCellEditor({
  editValue,
  onEditValueChange,
  onSaveEdit,
  onCancelEdit,
  onTabEdit,
}: {
  editValue: string;
  onEditValueChange: (val: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onTabEdit?: (direction: 1 | -1) => void;
}) {
  const skipNextBlurRef = React.useRef(false);

  return (
    <div className="flex items-center gap-1">
      <input
        type="text"
        autoFocus
        value={editValue}
        onChange={(e) => onEditValueChange(e.target.value)}
        onBlur={() => {
          if (skipNextBlurRef.current) {
            skipNextBlurRef.current = false;
            return;
          }
          onSaveEdit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            skipNextBlurRef.current = true;
            onSaveEdit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            skipNextBlurRef.current = true;
            onCancelEdit();
          } else if (e.key === 'Tab' && onTabEdit) {
            e.preventDefault();
            skipNextBlurRef.current = true;
            onTabEdit(e.shiftKey ? -1 : 1);
          }
        }}
        className="w-full bg-[#111111] border border-[#007acc] text-white px-1 py-0.5 rounded outline-none text-xs"
      />
      <button
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          skipNextBlurRef.current = true;
          onSaveEdit();
        }}
        className="text-emerald-400 p-0.5"
        title="Stage edit"
      >
        <Check className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function GridCellContent({
  col,
  cellValue,
  isEditing,
  editValue,
  onEditValueChange,
  onSaveEdit,
  onCancelEdit,
  onTabEdit,
  onInspect,
}: {
  col: string;
  cellValue: any;
  isEditing: boolean;
  editValue: string;
  onEditValueChange: (val: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onTabEdit?: (direction: 1 | -1) => void;
  onInspect: (col: string, value: any) => void;
}) {
  if (isEditing) {
    return (
      <InlineCellEditor
        editValue={editValue}
        onEditValueChange={onEditValueChange}
        onSaveEdit={onSaveEdit}
        onCancelEdit={onCancelEdit}
        onTabEdit={onTabEdit}
      />
    );
  }

  const isNull = cellValue === null || cellValue === undefined;
  const textColorClass = isNull
    ? 'text-amber-500/80 italic'
    : typeof cellValue === 'number'
    ? 'text-emerald-300'
    : 'text-[#cccccc]';

  return (
    <div className="flex items-center justify-between gap-1">
      <span className={`truncate ${textColorClass}`}>
        {isNull ? '[NULL]' : formatCellDisplay(cellValue)}
      </span>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onInspect(col, cellValue);
        }}
        className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-sky-400 text-[#858585]"
        title="Inspect cell value"
      >
        <Eye className="w-3 h-3" />
      </button>
    </div>
  );
}

export function buildGridHeaderContextMenuItems(
  col: string,
  onSort: (col: string | null, dir: 'ASC' | 'DESC' | null) => void,
  onCopy: (text: string, msg: string) => void,
  onFilter: (col: string) => void
): ContextMenuItem[] {
  return [
    {
      id: 'sort_asc',
      label: `Sort "${col}" Ascending (A-Z)`,
      icon: <ArrowUp className="w-3.5 h-3.5 text-sky-400" />,
      action: () => onSort(col, 'ASC'),
    },
    {
      id: 'sort_desc',
      label: `Sort "${col}" Descending (Z-A)`,
      icon: <ArrowDown className="w-3.5 h-3.5 text-sky-400" />,
      action: () => onSort(col, 'DESC'),
    },
    {
      id: 'clear_sort',
      label: 'Clear Sorting',
      icon: <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400" />,
      action: () => onSort(null, null),
    },
    { id: 'div_1', isDivider: true, label: '' },
    {
      id: 'copy_col_name',
      label: `Copy Column Name ("${col}")`,
      icon: <Copy className="w-3.5 h-3.5 text-zinc-400" />,
      action: () => onCopy(col, `Copied column "${col}"`),
    },
    {
      id: 'filter_by_col',
      label: `Filter by Column "${col}"`,
      icon: <Filter className="w-3.5 h-3.5 text-amber-400" />,
      action: () => onFilter(col),
    },
  ];
}

function buildCellContextItems(
  col: string | undefined,
  row: Record<string, any>,
  onCopy: (text: string, msg: string) => void,
  onInspectCell: (col: string, value: any) => void,
  onEditCell?: (col: string) => void
): ContextMenuItem[] {
  if (!col) return [];
  const editItem: ContextMenuItem[] = onEditCell
    ? [
        {
          id: 'edit_cell',
          label: `Edit Cell (${col})`,
          icon: <Pencil className="w-3.5 h-3.5 text-sky-400" />,
          action: () => onEditCell(col),
        },
      ]
    : [];
  return [
    ...editItem,
    {
      id: 'copy_cell',
      label: `Copy Cell Value (${String(row[col]).slice(0, 16)}...)`,
      icon: <Copy className="w-3.5 h-3.5 text-sky-400" />,
      action: () => onCopy(formatCellDisplay(row[col]), 'Copied cell value'),
    },
    {
      id: 'inspect_cell',
      label: `Inspect Cell (${col})`,
      icon: <Eye className="w-3.5 h-3.5 text-emerald-400" />,
      action: () => onInspectCell(col, row[col]),
    },
    { id: 'div_cell', isDivider: true, label: '' },
  ];
}

export function buildGridRowContextMenuItems({
  row,
  globalRowIdx,
  col,
  tableName,
  columns,
  onCopy,
  onInspectCell,
  onEditCell,
  onDuplicateRow,
  onDeleteRow,
}: {
  row: Record<string, any>;
  globalRowIdx: number;
  col?: string;
  tableName: string;
  columns: string[];
  onCopy: (text: string, msg: string) => void;
  onInspectCell: (col: string, value: any) => void;
  onEditCell?: (col: string) => void;
  onDuplicateRow?: (row: Record<string, any>) => void;
  onDeleteRow?: (rowIndex: number) => void;
}): ContextMenuItem[] {
  const cellItems = buildCellContextItems(col, row, onCopy, onInspectCell, onEditCell);

  const deleteItems: ContextMenuItem[] = onDeleteRow
    ? [
        {
          id: 'delete_row',
          label: 'Delete Row',
          icon: <Trash2 className="w-3.5 h-3.5 text-rose-400" />,
          isDestructive: true,
          action: () => onDeleteRow(globalRowIdx),
        },
      ]
    : [];

  const mutationItems: ContextMenuItem[] = [
    ...(onDuplicateRow
      ? [
          {
            id: 'duplicate_row',
            label: 'Duplicate Row',
            icon: <Plus className="w-3.5 h-3.5 text-emerald-400" />,
            action: () => onDuplicateRow(row),
          },
        ]
      : []),
    ...deleteItems,
  ];

  return [
    ...cellItems,
    {
      id: 'copy_row_json',
      label: 'Copy Row as JSON',
      icon: <Code2 className="w-3.5 h-3.5 text-amber-400" />,
      action: () => onCopy(JSON.stringify(row, null, 2), 'Copied row as JSON'),
    },
    {
      id: 'copy_row_sql',
      label: 'Copy Row as SQL INSERT',
      icon: <FileCode className="w-3.5 h-3.5 text-purple-400" />,
      action: () =>
        onCopy(
          exportToSqlInsert(tableName, columns, [row]),
          'Copied row as SQL INSERT'
        ),
    },
    ...(mutationItems.length > 0
      ? [{ id: 'div_row', isDivider: true, label: '' }, ...mutationItems]
      : []),
  ];
}
