import * as path from 'path';

export type SupportedDbDialect =
  | 'sql'
  | 'plsql'
  | 'postgres'
  | 'mysql'
  | 'tsql'
  | 'sqlite'
  | 'duckdb'
  | 'clickhouse'
  | 'snowflake'
  | 'bigquery'
  | 'redshift'
  | 'redis'
  | 'mongodb';

export type StatementParserMode = 'sql' | 'redis' | 'mongodb';

export interface DetectedFileDialect {
  dialect: SupportedDbDialect;
  label: string;
  compatibleTypes: string[];
  supportsExplain: boolean;
  parserMode: StatementParserMode;
  source: 'extension' | 'language' | 'content';
}

interface DialectMeta {
  label: string;
  compatibleTypes: string[];
  supportsExplain: boolean;
  parserMode: StatementParserMode;
}

const ALL_SQL_TYPES = [
  'sqlite',
  'postgres',
  'mysql',
  'mariadb',
  'oracle',
  'sqlserver',
  'duckdb',
  'clickhouse',
  'snowflake',
  'bigquery',
  'redshift',
];

export const SUPPORTED_DB_LANGUAGE_IDS = [
  'sql',
  'plsql',
  'oraclesql',
  'oracle',
  'pgsql',
  'postgres',
  'postgresql',
  'mysql',
  'tsql',
  'mssql',
  'sqlite',
  'duckdb',
  'clickhouse',
  'snowflake',
  'bigquery',
  'redshift',
  'redis',
  'mongodb',
];

export const SUPPORTED_DB_EXTENSIONS = [
  'sql',
  'dsql',
  'plsql',
  'pls',
  'pks',
  'pkb',
  'pck',
  'pgsql',
  'psql',
  'mysql',
  'tsql',
  'bqsql',
  'chsql',
  'redis',
  'mongodb',
  'mql',
];

export const SUPPORTED_DB_FILE_GLOBS = [
  '**/*.{sql,dsql,plsql,pls,pks,pkb,pck,pgsql,psql,mysql,tsql,bqsql,chsql,redis,mongodb,mql}',
  '**/*.mongodb.js',
];

const DIALECT_META: Record<SupportedDbDialect, DialectMeta> = {
  sql: {
    label: 'SQL',
    compatibleTypes: ALL_SQL_TYPES,
    supportsExplain: true,
    parserMode: 'sql',
  },
  plsql: {
    label: 'PL/SQL',
    compatibleTypes: ['oracle'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  postgres: {
    label: 'PostgreSQL',
    compatibleTypes: ['postgres'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  mysql: {
    label: 'MySQL',
    compatibleTypes: ['mysql', 'mariadb'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  tsql: {
    label: 'T-SQL',
    compatibleTypes: ['sqlserver'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  sqlite: {
    label: 'SQLite',
    compatibleTypes: ['sqlite'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  duckdb: {
    label: 'DuckDB',
    compatibleTypes: ['duckdb'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  clickhouse: {
    label: 'ClickHouse',
    compatibleTypes: ['clickhouse'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  snowflake: {
    label: 'Snowflake',
    compatibleTypes: ['snowflake'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  bigquery: {
    label: 'BigQuery',
    compatibleTypes: ['bigquery'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  redshift: {
    label: 'Redshift',
    compatibleTypes: ['redshift'],
    supportsExplain: true,
    parserMode: 'sql',
  },
  redis: {
    label: 'Redis',
    compatibleTypes: ['redis'],
    supportsExplain: false,
    parserMode: 'redis',
  },
  mongodb: {
    label: 'MongoDB',
    compatibleTypes: ['mongodb'],
    supportsExplain: false,
    parserMode: 'mongodb',
  },
};

const CONNECTION_TYPE_LABELS: Record<string, string> = {
  sqlserver: 'MS SQL',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  oracle: 'Oracle',
  sqlite: 'SQLite',
  duckdb: 'DuckDB',
  clickhouse: 'ClickHouse',
  snowflake: 'Snowflake',
  bigquery: 'BigQuery',
  redshift: 'Redshift',
  mongodb: 'MongoDB',
  redis: 'Redis',
};

const EXTENSION_TO_DIALECT: Record<string, SupportedDbDialect> = {
  '.sql': 'sql',
  '.dsql': 'sql',
  '.plsql': 'plsql',
  '.pls': 'plsql',
  '.pks': 'plsql',
  '.pkb': 'plsql',
  '.pck': 'plsql',
  '.pgsql': 'postgres',
  '.psql': 'postgres',
  '.mysql': 'mysql',
  '.tsql': 'tsql',
  '.bqsql': 'bigquery',
  '.chsql': 'clickhouse',
  '.redis': 'redis',
  '.mongodb': 'mongodb',
  '.mql': 'mongodb',
};

const LANGUAGE_TO_DIALECT: Record<string, SupportedDbDialect> = {
  sql: 'sql',
  plsql: 'plsql',
  oraclesql: 'plsql',
  oracle: 'plsql',
  pgsql: 'postgres',
  postgres: 'postgres',
  postgresql: 'postgres',
  mysql: 'mysql',
  tsql: 'tsql',
  mssql: 'tsql',
  sqlite: 'sqlite',
  duckdb: 'duckdb',
  clickhouse: 'clickhouse',
  snowflake: 'snowflake',
  bigquery: 'bigquery',
  redshift: 'redshift',
  redis: 'redis',
  mongodb: 'mongodb',
};

const PLSQL_PATTERNS = [
  /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:EDITIONABLE\s+|NONEDITIONABLE\s+)?(?:PACKAGE|PROCEDURE|FUNCTION|TRIGGER)\b[\s\S]*?\b(?:IS|AS)\b[\s\S]*?\bBEGIN\b/i,
  /\b(?:DBMS_OUTPUT|VARCHAR2\s*\(|PLS_INTEGER|PRAGMA\s+AUTONOMOUS_TRANSACTION|FROM\s+DUAL)\b/i,
  /^\s*DECLARE\b[\s\S]*?\bBEGIN\b[\s\S]*?\bEND\s*;/im,
  /\bBEGIN\b[\s\S]*?\bEND\s*;\s*\r?\n\s*\/\s*(?:\r?\n|$)/i,
];

const POSTGRES_PATTERNS = [
  /\bLANGUAGE\s+plpgsql\b/i,
  /\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b[\s\S]*?\$\$/i,
  /\bDO\s+\$[A-Za-z_0-9]*\$/i,
];

const TSQL_PATTERNS = [
  /^\s*GO\s*(?:--.*)?$/im,
  /\bSET\s+NOCOUNT\s+(?:ON|OFF)\b|\bNVARCHAR\s*\(|\bSYS\.OBJECTS\b/i,
];

export function formatConnectionTypeLabel(type?: string): string {
  const normalized = (type || '').toLowerCase();
  if (!normalized) return 'SQLite';
  return CONNECTION_TYPE_LABELS[normalized] ?? type!;
}

export function detectDialectFromContent(text: string): SupportedDbDialect | null {
  if (!text || !text.trim()) return null;
  if (PLSQL_PATTERNS.some((re) => re.test(text))) return 'plsql';
  if (POSTGRES_PATTERNS.some((re) => re.test(text))) return 'postgres';
  if (TSQL_PATTERNS.some((re) => re.test(text))) return 'tsql';
  return null;
}

function resolveDialectFromFilePath(filePath?: string): SupportedDbDialect | null {
  if (!filePath) return null;
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.mongodb.js')) return 'mongodb';
  const ext = path.extname(lower);
  return EXTENSION_TO_DIALECT[ext] ?? null;
}

function resolveDialectFromLanguage(languageId?: string): SupportedDbDialect | null {
  if (!languageId) return null;
  return LANGUAGE_TO_DIALECT[languageId.toLowerCase()] ?? null;
}

function toDetectedDialect(
  dialect: SupportedDbDialect,
  source: 'extension' | 'language' | 'content'
): DetectedFileDialect {
  return { dialect, ...DIALECT_META[dialect], source };
}

function pickInitialDialect(
  extDialect: SupportedDbDialect | null,
  langDialect: SupportedDbDialect | null
): { dialect: SupportedDbDialect; source: 'extension' | 'language' } | null {
  if (extDialect && extDialect !== 'sql') {
    return { dialect: extDialect, source: 'extension' };
  }
  if (langDialect && langDialect !== 'sql') {
    return { dialect: langDialect, source: 'language' };
  }
  if (extDialect) return { dialect: extDialect, source: 'extension' };
  if (langDialect) return { dialect: langDialect, source: 'language' };
  return null;
}

export function detectDocumentDialect(doc: {
  languageId?: string;
  filePath?: string;
  text?: string;
}): DetectedFileDialect | null {
  const extDialect = resolveDialectFromFilePath(doc.filePath);
  const langDialect = resolveDialectFromLanguage(doc.languageId);
  const initial = pickInitialDialect(extDialect, langDialect);
  if (!initial) return null;

  if (initial.dialect === 'sql' && doc.text) {
    const contentDialect = detectDialectFromContent(doc.text);
    if (contentDialect) {
      return toDetectedDialect(contentDialect, 'content');
    }
  }
  return toDetectedDialect(initial.dialect, initial.source);
}

export function buildDialectConflictWarning(
  detected: DetectedFileDialect,
  connectionType?: string
): string | null {
  const connType = (connectionType || 'sqlite').toLowerCase();
  if (detected.compatibleTypes.includes(connType)) return null;
  return `Warning: ${detected.label} detected for ${formatConnectionTypeLabel(connType)} connection`;
}
