import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUPPORTED_DB_EXTENSIONS,
  SUPPORTED_DB_FILE_GLOBS,
  SUPPORTED_DB_LANGUAGE_IDS,
  buildDialectConflictWarning,
  detectDialectFromContent,
  detectDocumentDialect,
  formatConnectionTypeLabel,
} from './dbFileDialect';

test('supported constants expose SQL dialects, Redis, and MongoDB', () => {
  assert.ok(SUPPORTED_DB_LANGUAGE_IDS.includes('sql'));
  assert.ok(SUPPORTED_DB_LANGUAGE_IDS.includes('plsql'));
  assert.ok(SUPPORTED_DB_LANGUAGE_IDS.includes('mssql'));
  assert.ok(SUPPORTED_DB_LANGUAGE_IDS.includes('redis'));
  assert.ok(SUPPORTED_DB_LANGUAGE_IDS.includes('mongodb'));
  assert.ok(SUPPORTED_DB_EXTENSIONS.includes('sql'));
  assert.ok(SUPPORTED_DB_EXTENSIONS.includes('plsql'));
  assert.ok(SUPPORTED_DB_EXTENSIONS.includes('redis'));
  assert.ok(SUPPORTED_DB_EXTENSIONS.includes('mql'));
  assert.ok(SUPPORTED_DB_FILE_GLOBS.some((g) => g.includes('mongodb.js')));
});

test('formatConnectionTypeLabel returns human-friendly labels', () => {
  assert.equal(formatConnectionTypeLabel('sqlserver'), 'MS SQL');
  assert.equal(formatConnectionTypeLabel('postgres'), 'PostgreSQL');
  assert.equal(formatConnectionTypeLabel('mysql'), 'MySQL');
  assert.equal(formatConnectionTypeLabel('mariadb'), 'MariaDB');
  assert.equal(formatConnectionTypeLabel('oracle'), 'Oracle');
  assert.equal(formatConnectionTypeLabel('sqlite'), 'SQLite');
  assert.equal(formatConnectionTypeLabel('duckdb'), 'DuckDB');
  assert.equal(formatConnectionTypeLabel('clickhouse'), 'ClickHouse');
  assert.equal(formatConnectionTypeLabel('snowflake'), 'Snowflake');
  assert.equal(formatConnectionTypeLabel('bigquery'), 'BigQuery');
  assert.equal(formatConnectionTypeLabel('redshift'), 'Redshift');
  assert.equal(formatConnectionTypeLabel('mongodb'), 'MongoDB');
  assert.equal(formatConnectionTypeLabel('redis'), 'Redis');
  assert.equal(formatConnectionTypeLabel(undefined), 'SQLite');
  assert.equal(formatConnectionTypeLabel(''), 'SQLite');
  assert.equal(formatConnectionTypeLabel('customdb'), 'customdb');
});

test('detectDialectFromContent identifies PL/SQL, PostgreSQL, and T-SQL reliably', () => {
  assert.equal(detectDialectFromContent(''), null);
  assert.equal(detectDialectFromContent('   \n\t  '), null);
  assert.equal(detectDialectFromContent('SELECT * FROM users;'), null);

  assert.equal(
    detectDialectFromContent('CREATE OR REPLACE PROCEDURE p IS BEGIN NULL; END;'),
    'plsql'
  );
  assert.equal(detectDialectFromContent("BEGIN DBMS_OUTPUT.PUT_LINE('hi'); END;"), 'plsql');
  assert.equal(detectDialectFromContent('DECLARE\n  v NUMBER;\nBEGIN\n  NULL;\nEND;'), 'plsql');
  assert.equal(detectDialectFromContent('BEGIN\n  NULL;\nEND;\n/\n'), 'plsql');

  assert.equal(detectDialectFromContent('CREATE FUNCTION f() RETURNS void AS $$ SELECT 1; $$ LANGUAGE plpgsql;'), 'postgres');
  assert.equal(detectDialectFromContent('DO $body$ BEGIN PERFORM 1; END; $body$;'), 'postgres');

  assert.equal(detectDialectFromContent('SELECT 1\nGO\nSELECT 2'), 'tsql');
  assert.equal(detectDialectFromContent('SET NOCOUNT ON; SELECT * FROM sys.objects;'), 'tsql');
});

test('detectDocumentDialect maps extensions, compound suffixes, languages, and precedence', () => {
  assert.equal(detectDocumentDialect({ languageId: 'typescript', filePath: '/a/b.ts' }), null);
  assert.equal(detectDocumentDialect({}), null);

  const mongoJs = detectDocumentDialect({ filePath: '/scripts/seed.mongodb.js', languageId: 'javascript' });
  assert.equal(mongoJs?.dialect, 'mongodb');
  assert.equal(mongoJs?.supportsExplain, false);
  assert.equal(mongoJs?.parserMode, 'mongodb');
  assert.equal(mongoJs?.source, 'extension');

  assert.equal(detectDocumentDialect({ filePath: '/db/pkg.pkb' })?.dialect, 'plsql');
  assert.equal(detectDocumentDialect({ filePath: '/db/pkg.pks' })?.dialect, 'plsql');
  assert.equal(detectDocumentDialect({ filePath: '/db/pkg.pls' })?.dialect, 'plsql');
  assert.equal(detectDocumentDialect({ filePath: '/db/pkg.pck' })?.dialect, 'plsql');
  assert.equal(detectDocumentDialect({ filePath: '/db/query.plsql' })?.dialect, 'plsql');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.pgsql' })?.dialect, 'postgres');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.psql' })?.dialect, 'postgres');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.mysql' })?.dialect, 'mysql');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.tsql' })?.dialect, 'tsql');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.bqsql' })?.dialect, 'bigquery');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.chsql' })?.dialect, 'clickhouse');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.mql' })?.dialect, 'mongodb');
  assert.equal(detectDocumentDialect({ filePath: '/db/q.dsql' })?.dialect, 'sql');

  const redisDoc = detectDocumentDialect({ filePath: '/db/cache.redis', languageId: 'plaintext' });
  assert.equal(redisDoc?.dialect, 'redis');
  assert.equal(redisDoc?.supportsExplain, false);
  assert.equal(redisDoc?.parserMode, 'redis');

  // Specific extension beats generic sql language
  assert.equal(
    detectDocumentDialect({ filePath: '/db/run.plsql', languageId: 'sql' })?.dialect,
    'plsql'
  );
  // Specific language beats generic .sql extension
  const mssqlDoc = detectDocumentDialect({ filePath: '/db/run.sql', languageId: 'mssql' });
  assert.equal(mssqlDoc?.dialect, 'tsql');
  assert.equal(mssqlDoc?.source, 'language');

  // Generic .sql upgraded by content
  const upgraded = detectDocumentDialect({
    filePath: '/db/oracle_script.sql',
    languageId: 'sql',
    text: 'DECLARE v_x VARCHAR2(10); BEGIN NULL; END;',
  });
  assert.equal(upgraded?.dialect, 'plsql');
  assert.equal(upgraded?.source, 'content');

  // Generic sql language with no filepath upgraded by content
  const untitledPg = detectDocumentDialect({
    languageId: 'sql',
    text: 'DO $$ BEGIN PERFORM 1; END; $$;',
  });
  assert.equal(untitledPg?.dialect, 'postgres');
  assert.equal(untitledPg?.source, 'content');

  // Plain .sql stays generic sql
  const plainSql = detectDocumentDialect({
    filePath: '/db/plain.sql',
    languageId: 'sql',
    text: 'SELECT * FROM orders;',
  });
  assert.equal(plainSql?.dialect, 'sql');
  assert.equal(plainSql?.source, 'extension');

  // Plain languageId-only generic sql
  assert.equal(detectDocumentDialect({ languageId: 'sql' })?.source, 'language');
});

test('buildDialectConflictWarning flags mismatches without blocking compatible types', () => {
  const plsql = detectDocumentDialect({ filePath: '/db/proc.plsql' })!;
  assert.equal(buildDialectConflictWarning(plsql, 'oracle'), null);
  assert.equal(
    buildDialectConflictWarning(plsql, 'sqlserver'),
    'Warning: PL/SQL detected for MS SQL connection'
  );
  assert.equal(
    buildDialectConflictWarning(plsql, undefined),
    'Warning: PL/SQL detected for SQLite connection'
  );

  const mysql = detectDocumentDialect({ filePath: '/db/q.mysql' })!;
  assert.equal(buildDialectConflictWarning(mysql, 'mysql'), null);
  assert.equal(buildDialectConflictWarning(mysql, 'mariadb'), null);
  assert.equal(
    buildDialectConflictWarning(mysql, 'postgres'),
    'Warning: MySQL detected for PostgreSQL connection'
  );

  const sql = detectDocumentDialect({ filePath: '/db/q.sql' })!;
  assert.equal(buildDialectConflictWarning(sql, 'postgres'), null);
  assert.equal(
    buildDialectConflictWarning(sql, 'redis'),
    'Warning: SQL detected for Redis connection'
  );
  assert.equal(
    buildDialectConflictWarning(sql, 'mongodb'),
    'Warning: SQL detected for MongoDB connection'
  );
});
