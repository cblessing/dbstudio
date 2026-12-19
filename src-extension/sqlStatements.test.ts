import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDocumentStatements,
  extractMongoStatements,
  extractRedisStatements,
  extractSqlStatements,
  findStatementAtLine,
} from './sqlStatements';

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

test('extractSqlStatements preserves PL/SQL compound blocks and ignores standalone slash', () => {
  const text = [
    'DECLARE',
    '  v_cnt NUMBER;',
    'BEGIN',
    '  SELECT CASE WHEN 1 = 1 THEN 1 ELSE 0 END INTO v_cnt FROM dual;',
    '  IF v_cnt > 0 THEN',
    '    LOOP',
    '      EXIT;',
    '    END LOOP;',
    '  END IF;',
    '  CASE v_cnt',
    '    WHEN 1 THEN NULL;',
    '  END CASE;',
    '  BEGIN',
    '    NULL;',
    '  END;',
    'END;',
    '  /  -- run block',
    'SELECT * FROM dual;',
  ].join('\n');

  const stmts = extractSqlStatements(text);
  assert.equal(stmts.length, 2);
  assert.ok(stmts[0].sql.startsWith('DECLARE'));
  assert.ok(stmts[0].sql.endsWith('END;'));
  assert.equal(stmts[1].sql, 'SELECT * FROM dual');
});

test('extractSqlStatements handles named END, Oracle alternative quotes, and transaction BEGIN', () => {
  const text = [
    "CREATE PROCEDURE p IS BEGIN SELECT q'[a;b]', q'{c;d}', q'(e;f)', q'<g;h>', q'!i;j!' FROM dual; END p;",
    '/',
    "SELECT seq'x' FROM dual;",
    'BEGIN TRANSACTION;',
    'BEGIN;',
    'SELECT 1',
    'GO -- batch end',
    'GOTO label_name;',
    'SELECT 2;',
    'BEGIN',
  ].join('\n');

  const stmts = extractSqlStatements(text);
  assert.equal(stmts[0].sql.endsWith('END p;'), true);
  assert.equal(stmts[1].sql, "SELECT seq'x' FROM dual");
  assert.equal(stmts[2].sql, 'BEGIN TRANSACTION');
  assert.equal(stmts[3].sql, 'BEGIN');
  assert.equal(stmts[4].sql, 'SELECT 1');
  assert.equal(stmts[5].sql, 'GOTO label_name');
  assert.equal(stmts[6].sql, 'SELECT 2');
  assert.equal(stmts[7].sql, 'BEGIN');

  const unclosedOracle = extractSqlStatements("SELECT q'[unterminated; text");
  assert.equal(unclosedOracle.length, 1);
  assert.equal(unclosedOracle[0].sql, "SELECT q'[unterminated; text");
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

  const trailingSlash = extractSqlStatements('SELECT 1\n/');
  assert.equal(trailingSlash.length, 1);
  assert.equal(trailingSlash[0].sql, 'SELECT 1');

  const unclosedBlockCommentAfterBegin = extractSqlStatements('BEGIN /* unclosed');
  assert.equal(unclosedBlockCommentAfterBegin.length, 1);

  const inlineDivision = extractSqlStatements('SELECT 4 / 2; SELECT 1 FROM t;');
  assert.equal(inlineDivision.length, 2);
  assert.equal(inlineDivision[0].sql, 'SELECT 4 / 2');

  const leadingSlashOnly = extractSqlStatements('/\nSELECT 1;');
  assert.equal(leadingSlashOnly.length, 1);
  assert.equal(leadingSlashOnly[0].sql, 'SELECT 1');

  const trailingQ = extractSqlStatements("SELECT q'x' FROM dual;");
  assert.equal(trailingQ.length, 1);
  const qAtEof = extractSqlStatements("SELECT q'");
  assert.equal(qAtEof.length, 1);
});

test('extractRedisStatements and extractMongoStatements parse non-SQL scripts', () => {
  const redis = extractRedisStatements('# comment\r\n  -- also comment\r\n\r\n  PING\r\nGET user:1');
  assert.deepEqual(
    redis.map((s) => ({ sql: s.sql, startLine: s.startLine, startChar: s.startChar })),
    [
      { sql: 'PING', startLine: 3, startChar: 2 },
      { sql: 'GET user:1', startLine: 4, startChar: 0 },
    ]
  );

  const mongo = extractMongoStatements(
    [
      '// ping command',
      '/* block comment */',
      '{ "ping": 1 }',
      '{ "find": "users", "filter": { "note": "a}\\"b" } }',
      "'str'",
    ].join('\n')
  );
  assert.equal(mongo.length, 2);
  assert.equal(mongo[0].sql, '{ "ping": 1 }');
  assert.equal(mongo[0].startLine, 2);
  assert.equal(mongo[1].sql, '{ "find": "users", "filter": { "note": "a}\\"b" } }');

  // Fallback to SQL parser when no JSON object exists
  const mongoFallback = extractMongoStatements('SELECT 1;');
  assert.equal(mongoFallback.length, 1);
  assert.equal(mongoFallback[0].sql, 'SELECT 1');

  // Unbalanced closing brace outside object is ignored
  assert.equal(extractMongoStatements('} { "ok": 1 }').length, 1);

  assert.equal(extractDocumentStatements('PING', 'redis').length, 1);
  assert.equal(extractDocumentStatements('{ "ping": 1 }', 'mongodb').length, 1);
  assert.equal(extractDocumentStatements('SELECT 1;', 'sql').length, 1);
});

test('findStatementAtLine selects direct match, nearest preceding, or first statement', () => {
  assert.equal(findStatementAtLine([], 0), undefined);

  const text = '\n\nSELECT 1;\n\nSELECT 2\nFROM orders;\n\n';
  const stmts = extractSqlStatements(text);
  assert.equal(stmts.length, 2);

  assert.equal(findStatementAtLine(stmts, 0)?.sql, 'SELECT 1');
  assert.equal(findStatementAtLine(stmts, 2)?.sql, 'SELECT 1');
  assert.equal(findStatementAtLine(stmts, 3)?.sql, 'SELECT 1');
  assert.equal(findStatementAtLine(stmts, 5)?.sql, 'SELECT 2\nFROM orders');
  assert.equal(findStatementAtLine(stmts, 7)?.sql, 'SELECT 2\nFROM orders');
});
