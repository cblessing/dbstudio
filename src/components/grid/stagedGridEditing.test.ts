import test from 'node:test';
import assert from 'node:assert/strict';
import { ColumnDefinition, TableDefinition } from '../../types/database';
import {
  EMPTY_STAGED_CHANGES,
  isAutoIncrementColumn,
  resolveColumnDefaultValue,
  computeNextAutoIncrementValue,
  buildStagedEmptyRow,
  buildStagedDuplicateRow,
  detectEditableTableFromQuery,
  buildDisplayRows,
  countPendingChanges,
  stageCellEdit,
  stageRowDelete,
  buildStagedCommitStatements,
} from './stagedGridEditing';

const SAMPLE_COLUMNS: ColumnDefinition[] = [
  { name: 'id', type: 'INTEGER AUTOINCREMENT', nullable: false, primaryKey: true },
  { name: 'name', type: 'VARCHAR(100)', nullable: false, primaryKey: false },
  { name: 'status', type: 'VARCHAR(20)', nullable: false, primaryKey: false, defaultValue: "'active'" },
  { name: 'score', type: 'INTEGER', nullable: true, primaryKey: false, defaultValue: '10' },
  { name: 'is_vip', type: 'BOOLEAN', nullable: false, primaryKey: false, defaultValue: 'FALSE' },
  { name: 'is_verified', type: 'BOOLEAN', nullable: false, primaryKey: false, defaultValue: 'TRUE' },
  { name: 'note', type: 'TEXT', nullable: true, primaryKey: false, defaultValue: 'NULL' },
  { name: 'created_date', type: 'DATE', nullable: true, primaryKey: false, defaultValue: 'CURRENT_DATE' },
  { name: 'updated_at', type: 'TIMESTAMP', nullable: true, primaryKey: false, defaultValue: 'CURRENT_TIMESTAMP' },
  { name: 'tag', type: 'TEXT', nullable: true, primaryKey: false, defaultValue: 'general' },
  { name: 'bio', type: 'TEXT', nullable: true, primaryKey: false },
];

const SAMPLE_TABLES: TableDefinition[] = [
  { name: 'customers', schema: 'public', columns: SAMPLE_COLUMNS, rowCount: 2 },
  { name: 'empty_cols', schema: 'public', columns: [], rowCount: 0 },
];

test('isAutoIncrementColumn detects autoincrement, identity, serial, and integer PKs', () => {
  assert.equal(isAutoIncrementColumn({ name: 'id', type: 'INTEGER AUTOINCREMENT', nullable: false, primaryKey: true }), true);
  assert.equal(isAutoIncrementColumn({ name: 'id', type: 'INT IDENTITY(1,1)', nullable: false, primaryKey: false }), true);
  assert.equal(isAutoIncrementColumn({ name: 'id', type: 'SERIAL', nullable: false, primaryKey: true }), true);
  assert.equal(isAutoIncrementColumn({ name: 'id', type: 'INTEGER', nullable: false, primaryKey: true }), true);
  assert.equal(isAutoIncrementColumn({ name: 'code', type: 'VARCHAR(32)', nullable: false, primaryKey: true }), false);
  assert.equal(isAutoIncrementColumn({ name: 'age', type: 'INTEGER', nullable: true, primaryKey: false }), false);
});

test('resolveColumnDefaultValue parses string, numeric, boolean, null, and date/time defaults', () => {
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[1]), '');
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[2]), 'active');
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[3]), 10);
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[4]), false);
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[5]), true);
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[6]), null);
  assert.match(String(resolveColumnDefaultValue(SAMPLE_COLUMNS[7])), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(String(resolveColumnDefaultValue(SAMPLE_COLUMNS[8])), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.match(
    String(resolveColumnDefaultValue({ name: 'ts', type: 'TIMESTAMP', nullable: true, primaryKey: false, defaultValue: 'NOW()' })),
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
  );
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[9]), 'general');
  assert.equal(resolveColumnDefaultValue(SAMPLE_COLUMNS[10]), null);
});

test('computeNextAutoIncrementValue computes max + 1 and ignores non-finite values', () => {
  assert.equal(computeNextAutoIncrementValue('id', []), 1);
  assert.equal(computeNextAutoIncrementValue('id', [{ id: 3 }, { id: 'bad' }, { id: 10 }]), 11);
});

test('buildStagedEmptyRow populates auto-increment and default values from schema', () => {
  const colNames = SAMPLE_COLUMNS.map((c) => c.name);
  const row = buildStagedEmptyRow(colNames, SAMPLE_COLUMNS, [{ id: 5 }, { id: 2 }]);
  assert.equal(row.id, 6);
  assert.equal(row.name, '');
  assert.equal(row.status, 'active');
  assert.equal(row.score, 10);
  assert.equal(row.is_vip, false);
  assert.equal(row.note, null);

  const fallbackRow = buildStagedEmptyRow(['id', 'label'], undefined, []);
  assert.deepEqual(fallbackRow, { id: '', label: '' });
});

test('buildStagedDuplicateRow clones row and increments auto-increment columns', () => {
  const rows = [{ id: 1, name: 'Alice' }, { id: 4, name: 'Bob' }];
  const dup = buildStagedDuplicateRow(rows[0], ['id', 'name'], SAMPLE_COLUMNS.slice(0, 2), rows);
  assert.deepEqual(dup, { id: 5, name: 'Alice' });

  const dupNoSchema = buildStagedDuplicateRow(rows[0], ['id', 'name'], undefined, rows);
  assert.deepEqual(dupNoSchema, { id: 5, name: 'Alice' });
});

test('detectEditableTableFromQuery matches single-table SELECT and rejects views/joins/aggregates', () => {
  assert.equal(detectEditableTableFromQuery('', SAMPLE_TABLES), null);
  assert.equal(detectEditableTableFromQuery('SELECT * FROM customers', []), null);
  assert.equal(detectEditableTableFromQuery('SELECT * FROM customers;', SAMPLE_TABLES)?.name, 'customers');
  assert.equal(detectEditableTableFromQuery('SELECT id, name FROM "public"."customers" WHERE id > 1 ORDER BY id LIMIT 10;', SAMPLE_TABLES)?.name, 'customers');
  assert.equal(detectEditableTableFromQuery('SELECT * FROM other_schema.customers;', SAMPLE_TABLES), null);
  assert.equal(detectEditableTableFromQuery('SELECT * FROM active_customers;', SAMPLE_TABLES), null);
  assert.equal(detectEditableTableFromQuery('SELECT * FROM empty_cols;', SAMPLE_TABLES), null);
  assert.equal(detectEditableTableFromQuery('SELECT * FROM customers JOIN orders ON customers.id = orders.customer_id;', SAMPLE_TABLES), null);
  assert.equal(detectEditableTableFromQuery('SELECT DISTINCT name FROM customers;', SAMPLE_TABLES), null);
  assert.equal(detectEditableTableFromQuery('UPDATE customers SET name = "x";', SAMPLE_TABLES), null);
});

test('staged edits, adds, deletes, counts, and SQL commit statements work end-to-end', () => {
  const initialRows = [
    { id: 1, name: 'Alice', status: 'active' },
    { id: 2, name: 'Bob', status: 'active' },
  ];

  let staged = EMPTY_STAGED_CHANGES;
  assert.equal(countPendingChanges(staged), 0);

  let display = buildDisplayRows(initialRows, staged);
  assert.equal(display.length, 2);

  // Edit existing row cell, then revert it to original
  staged = stageCellEdit(staged, display[0], 'name', 'Alicia');
  assert.equal(countPendingChanges(staged), 1);
  display = buildDisplayRows(initialRows, staged);
  assert.equal(display[0].values.name, 'Alicia');
  assert.equal(display[0].editedCols.has('name'), true);

  staged = stageCellEdit(staged, display[0], 'name', 'Alice');
  assert.equal(countPendingChanges(staged), 0);

  // Edit existing row again + add a new row + edit added row + delete second row
  staged = stageCellEdit(staged, display[0], 'name', 'Alicia');
  staged = {
    ...staged,
    addedRows: [{ rowKey: 'new-1', values: { id: 3, name: 'Cara', status: 'active' } }],
  };
  display = buildDisplayRows(initialRows, staged);
  staged = stageCellEdit(staged, display[2], 'status', 'vip');
  staged = stageRowDelete(staged, display[1]);
  staged = stageRowDelete(staged, display[1]); // idempotent

  assert.equal(countPendingChanges(staged), 3);

  const sqls = buildStagedCommitStatements(
    'customers',
    SAMPLE_COLUMNS.slice(0, 3),
    'sqlite',
    initialRows,
    staged
  );
  assert.equal(sqls.length, 3);
  assert.match(sqls[0], /^DELETE FROM `customers` WHERE `id` = 2;$/);
  assert.match(sqls[1], /^UPDATE `customers` SET `name` = 'Alicia' WHERE `id` = 1;$/);
  assert.match(sqls[2], /^INSERT INTO `customers` \(`id`, `name`, `status`\) VALUES \(3, 'Cara', 'vip'\);$/);

  // Deleting an unsaved added row removes it directly
  display = buildDisplayRows(initialRows, staged);
  staged = stageRowDelete(staged, display[2]);
  assert.equal(staged.addedRows.length, 0);
  assert.equal(countPendingChanges(staged), 2);
});
