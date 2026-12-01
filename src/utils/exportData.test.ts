import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exportToCsv,
  exportToJson,
  exportToSqlInsert,
  exportToMarkdown,
  formatSqlValue,
  mergePaginatedResults,
  postVsCodeMessage,
  downloadFile,
} from './exportData';

const sampleCols = ['id', 'name', 'price', 'description'];
const sampleRows = [
  { id: 1, name: 'Gadget', price: 29.99, description: 'Cool, fast gadget' },
  { id: 2, name: 'Widget', price: 9.99, description: 'Standard "classic" widget' },
];

test('exportToCsv escapes quotes and commas correctly', () => {
  const csv = exportToCsv(sampleCols, sampleRows);
  const lines = csv.split('\n');

  assert.equal(lines[0], 'id,name,price,description');
  assert.ok(lines[1].includes('"Cool, fast gadget"'));
  assert.ok(lines[2].includes('""classic""'));
});

test('exportToJson serializes array properly', () => {
  const json = exportToJson(sampleRows);
  const parsed = JSON.parse(json);

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'Gadget');
});

test('exportToSqlInsert generates valid INSERT queries', () => {
  const sql = exportToSqlInsert('products', sampleCols, sampleRows);
  const statements = sql.split('\n');

  assert.equal(statements.length, 2);
  assert.ok(statements[0].startsWith('INSERT INTO `products` (`id`, `name`, `price`, `description`) VALUES (1, \'Gadget\', 29.99, \'Cool, fast gadget\');'));
});

test('exportToMarkdown creates markdown tables with header and pipes', () => {
  const md = exportToMarkdown(sampleCols, sampleRows);

  assert.ok(md.includes('| id | name | price | description |'));
  assert.ok(md.includes('| --- | --- | --- | --- |'));
  assert.ok(md.includes('| 1 | Gadget | 29.99 | Cool, fast gadget |'));
});

test('exportToCsv neutralizes spreadsheet formula injection while preserving numbers', () => {
  const csv = exportToCsv(
    ['formula', 'plus', 'negativeNum', 'atSign'],
    [{ formula: '=SUM(A1:A2)', plus: '+cmd', negativeNum: -42.5, atSign: '@alert' }]
  );
  const lines = csv.split('\n');
  assert.equal(lines[1], "'=SUM(A1:A2),'+cmd,-42.5,'@alert");
});

test('exportToSqlInsert escapes backticks in table and column identifiers', () => {
  const sql = exportToSqlInsert('weird`table', ['col`1'], [{ 'col`1': "O'Reilly" }]);
  assert.equal(sql, "INSERT INTO `weird``table` (`col``1`) VALUES ('O''Reilly');");
});

test('export helpers safely serialize BigInt values and circular objects without throwing', () => {
  const circular: Record<string, any> = { name: 'loop' };
  circular.self = circular;

  const rows = [{ id: 9007199254740993n, meta: circular }];
  const json = exportToJson(rows);
  const parsed = JSON.parse(json);
  assert.equal(parsed[0].id, '9007199254740993');
  assert.equal(parsed[0].meta.self, '[Circular]');

  const csv = exportToCsv(['id', 'meta'], rows);
  assert.ok(csv.includes('9007199254740993'));
  assert.ok(csv.includes('[Circular]'));

  const sql = exportToSqlInsert('events', ['id', 'meta'], rows);
  assert.ok(sql.includes('VALUES (9007199254740993,'));

  const md = exportToMarkdown(['id', 'meta'], rows);
  assert.ok(md.includes('9007199254740993'));
});

test('mergePaginatedResults handles initial batch and merges subsequent batches', () => {
  const batch1 = {
    columns: ['id'],
    rows: [{ id: 1 }],
    executionTimeMs: 5,
    fetchTimeMs: 1.25,
    rowCount: 1,
    query: 'SELECT id FROM t',
    hasMore: true,
    nextOffset: 1,
  };
  const batch2 = {
    columns: ['id'],
    rows: [{ id: 2 }],
    executionTimeMs: 3,
    fetchTimeMs: 0.75,
    rowCount: 1,
    query: 'SELECT id FROM t',
    hasMore: false,
    nextOffset: undefined,
  };
  assert.deepEqual(mergePaginatedResults(null, batch1), batch1);
  const merged = mergePaginatedResults(batch1, batch2);
  assert.equal(merged.rowCount, 2);
  assert.equal(merged.fetchTimeMs, 2);
  assert.equal(merged.hasMore, false);
});

test('formatSqlValue, empty exports, postVsCodeMessage, and downloadFile cover all branches', () => {
  assert.equal(formatSqlValue(null), 'NULL');
  assert.equal(formatSqlValue(true), 'TRUE');
  assert.equal(formatSqlValue(false), 'FALSE');
  assert.equal(formatSqlValue({ a: 1 }), '\'{"a":1}\'');
  assert.equal(exportToCsv([], []), '');
  assert.equal(exportToSqlInsert('', [], []), '');
  assert.equal(exportToMarkdown([], []), '');

  const g = globalThis as any;
  const origApi = g.__vscodeApi;
  const origAcquire = g.acquireVsCodeApi;
  const messages: any[] = [];

  try {
    delete g.__vscodeApi;
    delete g.acquireVsCodeApi;
    assert.equal(postVsCodeMessage({ command: 'ping' }), false);

    g.acquireVsCodeApi = () => ({
      postMessage: (m: any) => messages.push(m),
    });
    assert.equal(postVsCodeMessage({ command: 'ping' }), true);

    downloadFile('out.csv', 'a,b\n1,2', 'text/csv');
    downloadFile('db.sqlite', new Uint8Array([83, 81, 76]), 'application/x-sqlite3');
    assert.equal(messages.length, 3);
    assert.equal(messages[1].isBase64, false);
    assert.equal(messages[2].isBase64, true);
    assert.equal(messages[2].content, 'U1FM');
  } finally {
    g.__vscodeApi = origApi;
    g.acquireVsCodeApi = origAcquire;
  }
});
