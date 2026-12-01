import { ColumnDefinition, DatabaseType, TableDefinition } from '../../types/database';
import { formatSqlValue } from '../../utils/exportData';
import { quoteDialectIdentifier } from '../../utils/navigatorObjects';
import {
  buildDeleteRowSql,
  buildInsertRowSql,
  buildRowWhereClause,
} from '../../utils/tableManagement';

export interface StagedAddedRow {
  rowKey: string;
  values: Record<string, any>;
}

export interface StagedGridChanges {
  edits: Record<string, Record<string, any>>;
  addedRows: StagedAddedRow[];
  deletedRowKeys: string[];
}

export interface GridDisplayRow {
  rowKey: string;
  kind: 'existing' | 'added';
  originalIndex?: number;
  originalRow?: Record<string, any>;
  values: Record<string, any>;
  editedCols: Set<string>;
  isDeleted: boolean;
}

export const EMPTY_STAGED_CHANGES: StagedGridChanges = {
  edits: {},
  addedRows: [],
  deletedRowKeys: [],
};

const AUTO_INCREMENT_TYPE_PATTERN = /\b(AUTO_?INCREMENT|IDENTITY|SERIAL|BIGSERIAL|SMALLSERIAL)\b/i;
const INTEGER_PK_TYPE_PATTERN = /^(INT|INTEGER|BIGINT|SMALLINT|NUMBER)\b/i;

export function isAutoIncrementColumn(col: ColumnDefinition): boolean {
  if (AUTO_INCREMENT_TYPE_PATTERN.test(col.type)) return true;
  return Boolean(col.primaryKey) && INTEGER_PK_TYPE_PATTERN.test(col.type.trim());
}

const KEYWORD_DEFAULT_RESOLVERS: Record<string, () => any> = {
  NULL: () => null,
  TRUE: () => true,
  FALSE: () => false,
  CURRENT_DATE: () => new Date().toISOString().slice(0, 10),
  CURRENT_TIMESTAMP: () => new Date().toISOString().replace('T', ' ').slice(0, 19),
  'NOW()': () => new Date().toISOString().replace('T', ' ').slice(0, 19),
};

function parseLiteralDefault(raw: string): any {
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const isQuoted = raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'");
  return isQuoted ? raw.slice(1, -1).replace(/''/g, "'") : raw;
}

export function resolveColumnDefaultValue(col: ColumnDefinition): any {
  const raw = col.defaultValue?.trim();
  if (!raw) return col.nullable ? null : '';
  const keywordResolver = KEYWORD_DEFAULT_RESOLVERS[raw.toUpperCase()];
  return keywordResolver ? keywordResolver() : parseLiteralDefault(raw);
}

export function computeNextAutoIncrementValue(
  colName: string,
  allRows: Record<string, any>[]
): number {
  let maxVal = 0;
  for (const row of allRows) {
    const num = Number(row[colName]);
    if (Number.isFinite(num) && num > maxVal) {
      maxVal = num;
    }
  }
  return Math.floor(maxVal) + 1;
}

function findSchemaColumn(
  colName: string,
  schemaColumns?: ColumnDefinition[]
): ColumnDefinition | undefined {
  if (!schemaColumns) return undefined;
  const lower = colName.toLowerCase();
  return schemaColumns.find((c) => c.name.toLowerCase() === lower);
}

export function buildStagedEmptyRow(
  columns: string[],
  schemaColumns: ColumnDefinition[] | undefined,
  allRows: Record<string, any>[]
): Record<string, any> {
  const row: Record<string, any> = {};
  for (const colName of columns) {
    const schemaCol = findSchemaColumn(colName, schemaColumns);
    if (schemaCol && isAutoIncrementColumn(schemaCol)) {
      row[colName] = computeNextAutoIncrementValue(colName, allRows);
    } else if (schemaCol) {
      row[colName] = resolveColumnDefaultValue(schemaCol);
    } else {
      row[colName] = '';
    }
  }
  return row;
}

export function buildStagedDuplicateRow(
  sourceRow: Record<string, any>,
  columns: string[],
  schemaColumns: ColumnDefinition[] | undefined,
  allRows: Record<string, any>[]
): Record<string, any> {
  const clone: Record<string, any> = {};
  for (const colName of columns) {
    const schemaCol = findSchemaColumn(colName, schemaColumns);
    const shouldIncrement = schemaCol
      ? isAutoIncrementColumn(schemaCol)
      : colName.toLowerCase() === 'id' && typeof sourceRow[colName] === 'number';
    clone[colName] = shouldIncrement
      ? computeNextAutoIncrementValue(colName, allRows)
      : sourceRow[colName];
  }
  return clone;
}

const DISALLOWED_EDIT_QUERY_PATTERN = /\b(JOIN|UNION|INTERSECT|EXCEPT|GROUP\s+BY|HAVING|DISTINCT)\b/i;
const SINGLE_TABLE_SELECT_PATTERN =
  /^\s*SELECT\b[\s\S]+?\bFROM\s+(?:[`"[\]]?([A-Za-z0-9_]+)[`"[\]]?\.)?[`"[\]]?([A-Za-z0-9_]+)[`"[\]]?(?:\s+(?:AS\s+)?[A-Za-z0-9_]+)?(?:\s+(?:WHERE|ORDER\s+BY|LIMIT|OFFSET|FETCH)\b[\s\S]*)?;?\s*$/i;

export function detectEditableTableFromQuery(
  query: string | undefined,
  tables: TableDefinition[] | undefined
): TableDefinition | null {
  if (!query || !tables || tables.length === 0) return null;
  if (DISALLOWED_EDIT_QUERY_PATTERN.test(query)) return null;
  const match = SINGLE_TABLE_SELECT_PATTERN.exec(query);
  if (!match) return null;

  const schemaName = match[1]?.toLowerCase();
  const tableName = match[2].toLowerCase();
  const found = tables.find((t) => {
    if (t.name.toLowerCase() !== tableName) return false;
    if (schemaName && t.schema && t.schema.toLowerCase() !== schemaName) return false;
    return true;
  });
  return found && found.columns.length > 0 ? found : null;
}

export function buildDisplayRows(
  initialRows: Record<string, any>[],
  staged: StagedGridChanges
): GridDisplayRow[] {
  const deletedSet = new Set(staged.deletedRowKeys);
  const existing: GridDisplayRow[] = initialRows.map((orig, idx) => {
    const rowKey = `row-${idx}`;
    const rowEdits = staged.edits[rowKey];
    const editedCols = new Set(rowEdits ? Object.keys(rowEdits) : []);
    return {
      rowKey,
      kind: 'existing',
      originalIndex: idx,
      originalRow: orig,
      values: rowEdits ? { ...orig, ...rowEdits } : orig,
      editedCols,
      isDeleted: deletedSet.has(rowKey),
    };
  });

  const added: GridDisplayRow[] = staged.addedRows.map((entry) => ({
    rowKey: entry.rowKey,
    kind: 'added',
    values: entry.values,
    editedCols: new Set(Object.keys(entry.values)),
    isDeleted: false,
  }));

  return [...existing, ...added];
}

export function countPendingChanges(staged: StagedGridChanges): number {
  const deletedSet = new Set(staged.deletedRowKeys);
  const editedRows = Object.keys(staged.edits).filter(
    (key) => !deletedSet.has(key) && Object.keys(staged.edits[key]).length > 0
  ).length;
  return editedRows + staged.addedRows.length + staged.deletedRowKeys.length;
}

export function stageCellEdit(
  staged: StagedGridChanges,
  row: GridDisplayRow,
  colName: string,
  newValue: any
): StagedGridChanges {
  if (row.kind === 'added') {
    return {
      ...staged,
      addedRows: staged.addedRows.map((entry) =>
        entry.rowKey === row.rowKey
          ? { ...entry, values: { ...entry.values, [colName]: newValue } }
          : entry
      ),
    };
  }

  const origVal = row.originalRow?.[colName];
  const nextRowEdits = { ...(staged.edits[row.rowKey] ?? {}) };
  if (String(origVal ?? '') === String(newValue ?? '')) {
    delete nextRowEdits[colName];
  } else {
    nextRowEdits[colName] = newValue;
  }

  const nextEdits = { ...staged.edits };
  if (Object.keys(nextRowEdits).length === 0) {
    delete nextEdits[row.rowKey];
  } else {
    nextEdits[row.rowKey] = nextRowEdits;
  }
  return { ...staged, edits: nextEdits };
}

export function stageRowDelete(
  staged: StagedGridChanges,
  row: GridDisplayRow
): StagedGridChanges {
  if (row.kind === 'added') {
    return {
      ...staged,
      addedRows: staged.addedRows.filter((entry) => entry.rowKey !== row.rowKey),
    };
  }
  if (staged.deletedRowKeys.includes(row.rowKey)) {
    return staged;
  }
  return {
    ...staged,
    deletedRowKeys: [...staged.deletedRowKeys, row.rowKey],
  };
}

function buildMultiColumnUpdateSql(
  tableName: string,
  schemaColumns: ColumnDefinition[],
  dialect: DatabaseType,
  rowIndex: number,
  originalRow: Record<string, any>,
  rowEdits: Record<string, any>
): string {
  const tbl = quoteDialectIdentifier(tableName, dialect);
  const assignments = Object.entries(rowEdits)
    .map(([col, val]) => `${quoteDialectIdentifier(col, dialect)} = ${formatSqlValue(val)}`)
    .join(', ');
  const whereClause = buildRowWhereClause(tableName, schemaColumns, dialect, rowIndex, originalRow);
  return `UPDATE ${tbl} SET ${assignments} WHERE ${whereClause};`;
}

export function buildStagedCommitStatements(
  tableName: string,
  schemaColumns: ColumnDefinition[],
  dialect: DatabaseType,
  initialRows: Record<string, any>[],
  staged: StagedGridChanges
): string[] {
  const statements: string[] = [];
  const deletedSet = new Set(staged.deletedRowKeys);

  for (const rowKey of staged.deletedRowKeys) {
    const idx = Number(rowKey.replace(/^row-/, ''));
    const orig = initialRows[idx];
    if (orig) {
      statements.push(buildDeleteRowSql(tableName, schemaColumns, dialect, idx, orig));
    }
  }

  for (const [rowKey, rowEdits] of Object.entries(staged.edits)) {
    if (deletedSet.has(rowKey) || Object.keys(rowEdits).length === 0) continue;
    const idx = Number(rowKey.replace(/^row-/, ''));
    const orig = initialRows[idx];
    if (orig) {
      statements.push(
        buildMultiColumnUpdateSql(tableName, schemaColumns, dialect, idx, orig, rowEdits)
      );
    }
  }

  for (const added of staged.addedRows) {
    const sql = buildInsertRowSql(tableName, dialect, added.values);
    if (sql) statements.push(sql);
  }

  return statements;
}
