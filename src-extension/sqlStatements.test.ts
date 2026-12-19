import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSqlStatements, findStatementAtLine } from './sqlStatements';

test('extractSqlStatements returns empty list for empty, whitespace, or comment-only SQL', () => {
  assert.deepEqual(extractSqlStatements(''), []);
  assert.deepEqual(extractSqlStatements('   \n\t  \n  '), []);
  assert.deepEqual(extractSqlStatements('-- just a comment\n/* block comment */ ;'), []);
});

test('extractSqlStatements parses single statement without trailing semicolon', () => {
  const stmts = extractSqlStatements('SELECT id, name\nFROM customers');
  assert.equal(stmts.length, 1);
  assert.equal(stmts[0].sql, 'SELECT id, name\nFROM customers');
  assert.equal(stmts[0].startLine, 0);
  assert.equal(stmts[0].startChar, 0);
  assert.equal(stmts[0].endLine, 1);
  assert.equal(stmts[0].endChar, 14);
});

test('extractSqlStatements anchors startLine at first SQL token after leading comments', () => {
  const text = [
    '-- Fetch active customers',
    '/* multi-line',
    '   header comment */',
    '',
    'SELECT * FROM customers;',
    '',
    '-- Second query',
    'SELECT COUNT(*) FROM orders;',
  ].join('\n');

  const stmts = extractSqlStatements(text);
  assert.equal(stmts.length, 2);
  assert.equal(stmts[0].sql, 'SELECT * FROM customers');
  assert.equal(stmts[0].startLine, 4);
  assert.equal(stmts[0].endLine, 4);
  assert.equal(stmts[1].sql, 'SELECT COUNT(*) FROM orders');
  assert.equal(stmts[1].startLine, 7);
  assert.equal(stmts[1].endLine, 7);
});

test('extractSqlStatements ignores semicolons inside quotes, comments, and dollar-quoted blocks', () => {
  const text = [
    "SELECT 'a;b''c;d' AS lit, \"col;name\"\"x\" FROM t -- comment; ignored",
    'WHERE /* inline; block */ id = 1;',
    'CREATE FUNCTION f() RETURNS void AS $$',
    'BEGIN',
    '  PERFORM 1;',
    '  PERFORM 2;',
    'END;',
    '$$ LANGUAGE plpgsql;',
    'DO $body$ BEGIN PERFORM 3; END; $body$;',
  ].join('\n');

  const stmts = extractSqlStatements(text);
  assert.equal(stmts.length, 3);
  assert.ok(stmts[0].sql.startsWith("SELECT 'a;b''c;d'"));
  assert.ok(stmts[0].sql.endsWith('id = 1'));
  assert.ok(stmts[1].sql.includes('PERFORM 1;\n  PERFORM 2;'));
  assert.ok(stmts[1].sql.endsWith('$$ LANGUAGE plpgsql'));
  assert.equal(stmts[2].sql, 'DO $body$ BEGIN PERFORM 3; END; $body$');
});

test('extractSqlStatements handles standalone dollar sign and unclosed tokens safely', () => {
  const stmts = extractSqlStatements('SELECT $1; -- trailing\n/* unclosed comment');
  assert.equal(stmts.length, 1);
  assert.equal(stmts[0].sql, 'SELECT $1');

  const unclosedQuote = extractSqlStatements("SELECT 'unterminated");
  assert.equal(unclosedQuote.length, 1);
  assert.equal(unclosedQuote[0].sql, "SELECT 'unterminated");

  const unclosedDollar = extractSqlStatements('SELECT $$unterminated; still open');
  assert.equal(unclosedDollar.length, 1);
  assert.equal(unclosedDollar[0].sql, 'SELECT $$unterminated; still open');
});

test('findStatementAtLine selects direct match, nearest preceding, or first statement', () => {
  assert.equal(findStatementAtLine([], 0), undefined);

  const text = '\n\nSELECT 1;\n\nSELECT 2\nFROM dual;\n\n';
  const stmts = extractSqlStatements(text);
  assert.equal(stmts.length, 2);

  // Before first statement -> falls back to first
  assert.equal(findStatementAtLine(stmts, 0)?.sql, 'SELECT 1');
  // Directly inside first statement
  assert.equal(findStatementAtLine(stmts, 2)?.sql, 'SELECT 1');
  // Blank line after first statement -> nearest preceding
  assert.equal(findStatementAtLine(stmts, 3)?.sql, 'SELECT 1');
  // Directly inside multi-line second statement
  assert.equal(findStatementAtLine(stmts, 5)?.sql, 'SELECT 2\nFROM dual');
  // Trailing blank line after second statement -> nearest preceding
  assert.equal(findStatementAtLine(stmts, 7)?.sql, 'SELECT 2\nFROM dual');
});
