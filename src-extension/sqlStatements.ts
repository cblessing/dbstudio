import type { StatementParserMode } from './dbFileDialect';

export interface ExtractedSqlStatement {
  sql: string;
  startLine: number;
  startChar: number;
  endLine: number;
  endChar: number;
}

interface CursorState {
  text: string;
  index: number;
  line: number;
  char: number;
}

interface StatementBuilder {
  startOffset: number;
  startLine: number;
  startChar: number;
  lastEndOffset: number;
  lastEndLine: number;
  lastEndChar: number;
}

interface BlockState {
  blockDepth: number;
  hasCompoundBlock: boolean;
  inDeclare: boolean;
  prevKeyword: string;
}

const NON_COMPOUND_BEGIN_NEXT = new Set([
  '',
  ';',
  'TRANSACTION',
  'TRAN',
  'WORK',
  'IMMEDIATE',
  'DEFERRED',
  'EXCLUSIVE',
]);

const ORACLE_QUOTE_CLOSERS: Record<string, string> = {
  '[': ']',
  '{': '}',
  '(': ')',
  '<': '>',
};

function advanceCursor(cursor: CursorState, count: number): void {
  for (let i = 0; i < count; i++) {
    const ch = cursor.text[cursor.index];
    cursor.index += 1;
    if (ch === '\n') {
      cursor.line += 1;
      cursor.char = 0;
    } else {
      cursor.char += 1;
    }
  }
}

function consumeLineComment(cursor: CursorState): void {
  advanceCursor(cursor, 2);
  while (cursor.index < cursor.text.length && cursor.text[cursor.index] !== '\n') {
    advanceCursor(cursor, 1);
  }
}

function consumeBlockComment(cursor: CursorState): void {
  advanceCursor(cursor, 2);
  while (cursor.index < cursor.text.length) {
    if (cursor.text[cursor.index] === '*' && cursor.text[cursor.index + 1] === '/') {
      advanceCursor(cursor, 2);
      return;
    }
    advanceCursor(cursor, 1);
  }
}

function consumeToEndOfLine(cursor: CursorState): void {
  while (cursor.index < cursor.text.length && cursor.text[cursor.index] !== '\n') {
    advanceCursor(cursor, 1);
  }
  if (cursor.text[cursor.index] === '\n') {
    advanceCursor(cursor, 1);
  }
}

function consumeQuoted(cursor: CursorState, quote: string): void {
  advanceCursor(cursor, 1);
  while (cursor.index < cursor.text.length) {
    if (cursor.text[cursor.index] === quote) {
      if (cursor.text[cursor.index + 1] === quote) {
        advanceCursor(cursor, 2);
        continue;
      }
      advanceCursor(cursor, 1);
      return;
    }
    advanceCursor(cursor, 1);
  }
}

function consumeEscapedQuoted(cursor: CursorState, quote: string): void {
  advanceCursor(cursor, 1);
  while (cursor.index < cursor.text.length) {
    const ch = cursor.text[cursor.index];
    if (ch === '\\' && cursor.index + 1 < cursor.text.length) {
      advanceCursor(cursor, 2);
      continue;
    }
    advanceCursor(cursor, 1);
    if (ch === quote) return;
  }
}

function matchOracleQuote(text: string, index: number): string | null {
  const ch = text[index];
  if (ch !== 'q' && ch !== 'Q') return null;
  if (index > 0 && isIdentChar(text[index - 1])) return null;
  if (text[index + 1] !== "'" || index + 2 >= text.length) return null;
  const opener = text[index + 2];
  return ORACLE_QUOTE_CLOSERS[opener] ?? opener;
}

function consumeOracleQuoted(cursor: CursorState, closer: string): void {
  advanceCursor(cursor, 3);
  while (cursor.index < cursor.text.length) {
    if (cursor.text[cursor.index] === closer && cursor.text[cursor.index + 1] === "'") {
      advanceCursor(cursor, 2);
      return;
    }
    advanceCursor(cursor, 1);
  }
}

function matchDollarTag(text: string, index: number): string | null {
  if (text[index] !== '$') return null;
  const match = /^\$[A-Za-z_0-9]*\$/.exec(text.slice(index));
  return match ? match[0] : null;
}

function consumeDollarQuoted(cursor: CursorState, tag: string): void {
  advanceCursor(cursor, tag.length);
  while (cursor.index < cursor.text.length) {
    if (cursor.text.startsWith(tag, cursor.index)) {
      advanceCursor(cursor, tag.length);
      return;
    }
    advanceCursor(cursor, 1);
  }
}

function isWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

function readWordAt(text: string, start: number): { word: string; end: number } {
  let end = start;
  while (end < text.length && isIdentChar(text[end])) {
    end += 1;
  }
  return { word: text.slice(start, end), end };
}

function skipWsAndComments(text: string, start: number): number {
  let idx = start;
  while (idx < text.length) {
    const ch = text[idx];
    if (isWhitespaceChar(ch)) {
      idx += 1;
    } else if (ch === '-' && text[idx + 1] === '-') {
      idx += 2;
      while (idx < text.length && text[idx] !== '\n') idx += 1;
    } else if (ch === '/' && text[idx + 1] === '*') {
      const close = text.indexOf('*/', idx + 2);
      idx = close === -1 ? text.length : close + 2;
    } else {
      break;
    }
  }
  return idx;
}

function peekNextToken(text: string, start: number): string {
  const idx = skipWsAndComments(text, start);
  if (idx >= text.length) return '';
  if (isIdentStart(text[idx])) {
    return readWordAt(text, idx).word.toUpperCase();
  }
  return text[idx];
}

function isLineLeadingWhitespace(text: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === '\n') return true;
    if (ch !== ' ' && ch !== '\t' && ch !== '\r') return false;
  }
  return true;
}

function isLineTrailingEmptyOrComment(text: string, afterIndex: number): boolean {
  let i = afterIndex;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r')) {
    i += 1;
  }
  if (i >= text.length || text[i] === '\n') return true;
  return text[i] === '-' && text[i + 1] === '-';
}

function isStandaloneLineToken(cursor: CursorState, tokenLen: number): boolean {
  return (
    isLineLeadingWhitespace(cursor.text, cursor.index) &&
    isLineTrailingEmptyOrComment(cursor.text, cursor.index + tokenLen)
  );
}

function markTokenStart(current: StatementBuilder | null, cursor: CursorState): StatementBuilder {
  if (current) return current;
  return {
    startOffset: cursor.index,
    startLine: cursor.line,
    startChar: cursor.char,
    lastEndOffset: cursor.index,
    lastEndLine: cursor.line,
    lastEndChar: cursor.char,
  };
}

function markTokenEnd(current: StatementBuilder, cursor: CursorState): void {
  current.lastEndOffset = cursor.index;
  current.lastEndLine = cursor.line;
  current.lastEndChar = cursor.char;
}

function finalizeStatement(
  text: string,
  builder: StatementBuilder | null
): ExtractedSqlStatement | null {
  if (!builder) return null;
  const raw = text.slice(builder.startOffset, builder.lastEndOffset).trim();
  if (!raw) return null;
  return {
    sql: raw,
    startLine: builder.startLine,
    startChar: builder.startChar,
    endLine: builder.lastEndLine,
    endChar: builder.lastEndChar,
  };
}

function tryConsumeComment(cursor: CursorState, slashSlash = false): boolean {
  const ch = cursor.text[cursor.index];
  const next = cursor.text[cursor.index + 1];
  const isLine = (ch === '-' && next === '-') || (slashSlash && ch === '/' && next === '/');
  if (isLine) {
    consumeLineComment(cursor);
    return true;
  }
  if (ch === '/' && next === '*') {
    consumeBlockComment(cursor);
    return true;
  }
  return false;
}

function tryConsumeLiteralOrIdentifier(cursor: CursorState): boolean {
  const ch = cursor.text[cursor.index];
  const oracleCloser = matchOracleQuote(cursor.text, cursor.index);
  if (oracleCloser) {
    consumeOracleQuoted(cursor, oracleCloser);
    return true;
  }
  if (ch === "'" || ch === '"') {
    consumeQuoted(cursor, ch);
    return true;
  }
  const dollarTag = matchDollarTag(cursor.text, cursor.index);
  if (dollarTag) {
    consumeDollarQuoted(cursor, dollarTag);
    return true;
  }
  return false;
}

function isBlockCaseStart(state: BlockState, upperWord: string): boolean {
  return upperWord === 'CASE' && state.blockDepth > 0 && state.prevKeyword !== 'END';
}

function isBlockEnd(state: BlockState, upperWord: string, nextToken: string): boolean {
  return (
    upperWord === 'END' &&
    state.blockDepth > 0 &&
    nextToken !== 'IF' &&
    nextToken !== 'LOOP'
  );
}

function updateBlockState(state: BlockState, upperWord: string, nextToken: string): void {
  if (upperWord === 'DECLARE' && state.blockDepth === 0) {
    state.inDeclare = true;
  } else if (upperWord === 'BEGIN' && !NON_COMPOUND_BEGIN_NEXT.has(nextToken)) {
    state.blockDepth += 1;
    state.hasCompoundBlock = true;
    state.inDeclare = false;
  } else if (isBlockCaseStart(state, upperWord)) {
    state.blockDepth += 1;
  } else if (isBlockEnd(state, upperWord, nextToken)) {
    state.blockDepth -= 1;
  }
  state.prevKeyword = upperWord;
}

function isBatchSeparator(cursor: CursorState, blockDepth: number): boolean {
  if (blockDepth > 0) return false;
  const ch = cursor.text[cursor.index];
  if (ch === '/' && cursor.text[cursor.index + 1] !== '*') {
    return isStandaloneLineToken(cursor, 1);
  }
  if (ch === 'g' || ch === 'G') {
    const { word } = readWordAt(cursor.text, cursor.index);
    return word.toUpperCase() === 'GO' && isStandaloneLineToken(cursor, 2);
  }
  return false;
}

function resetStatement(
  text: string,
  current: StatementBuilder | null,
  statements: ExtractedSqlStatement[],
  state: BlockState
): null {
  const stmt = finalizeStatement(text, current);
  if (stmt) statements.push(stmt);
  state.hasCompoundBlock = false;
  state.inDeclare = false;
  state.prevKeyword = '';
  return null;
}

function consumeSqlBodyToken(cursor: CursorState, state: BlockState): void {
  if (tryConsumeLiteralOrIdentifier(cursor)) return;
  const ch = cursor.text[cursor.index];
  if (isIdentStart(ch)) {
    const { word, end } = readWordAt(cursor.text, cursor.index);
    updateBlockState(state, word.toUpperCase(), peekNextToken(cursor.text, end));
    advanceCursor(cursor, end - cursor.index);
    return;
  }
  advanceCursor(cursor, 1);
}

export function extractSqlStatements(text: string): ExtractedSqlStatement[] {
  const cursor: CursorState = { text, index: 0, line: 0, char: 0 };
  const statements: ExtractedSqlStatement[] = [];
  const state: BlockState = {
    blockDepth: 0,
    hasCompoundBlock: false,
    inDeclare: false,
    prevKeyword: '',
  };
  let current: StatementBuilder | null = null;

  while (cursor.index < text.length) {
    const ch = text[cursor.index];
    if (isWhitespaceChar(ch)) {
      advanceCursor(cursor, 1);
      continue;
    }
    if (tryConsumeComment(cursor)) continue;
    if (isBatchSeparator(cursor, state.blockDepth)) {
      current = resetStatement(text, current, statements, state);
      consumeToEndOfLine(cursor);
      continue;
    }
    if (ch === ';' && state.blockDepth === 0 && !state.inDeclare) {
      advanceCursor(cursor, 1);
      if (state.hasCompoundBlock && current) markTokenEnd(current, cursor);
      current = resetStatement(text, current, statements, state);
      continue;
    }
    current = markTokenStart(current, cursor);
    consumeSqlBodyToken(cursor, state);
    markTokenEnd(current, cursor);
  }

  resetStatement(text, current, statements, state);
  return statements;
}

export function extractRedisStatements(text: string): ExtractedSqlStatement[] {
  const lines = text.split('\n');
  const statements: ExtractedSqlStatement[] = [];
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx].replace(/\r$/, '');
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('--')) continue;
    const startChar = rawLine.indexOf(trimmed);
    statements.push({
      sql: trimmed,
      startLine: lineIdx,
      startChar,
      endLine: lineIdx,
      endChar: startChar + trimmed.length,
    });
  }
  return statements;
}

function finalizeMongoBlock(
  text: string,
  cursor: CursorState,
  current: StatementBuilder | null,
  statements: ExtractedSqlStatement[]
): null {
  if (!current) return null;
  markTokenEnd(current, cursor);
  const stmt = finalizeStatement(text, current);
  if (stmt) statements.push(stmt);
  return null;
}

function tryConsumeMongoTrivia(cursor: CursorState): boolean {
  if (tryConsumeComment(cursor, true)) return true;
  const ch = cursor.text[cursor.index];
  if (ch === "'" || ch === '"') {
    consumeEscapedQuoted(cursor, ch);
    return true;
  }
  return false;
}

export function extractMongoStatements(text: string): ExtractedSqlStatement[] {
  const cursor: CursorState = { text, index: 0, line: 0, char: 0 };
  const statements: ExtractedSqlStatement[] = [];
  let current: StatementBuilder | null = null;
  let braceDepth = 0;

  while (cursor.index < text.length) {
    if (tryConsumeMongoTrivia(cursor)) continue;
    const ch = cursor.text[cursor.index];
    if (ch === '{') {
      current = braceDepth === 0 ? markTokenStart(null, cursor) : current;
      braceDepth += 1;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
      advanceCursor(cursor, 1);
      if (braceDepth === 0) current = finalizeMongoBlock(text, cursor, current, statements);
      continue;
    }
    advanceCursor(cursor, 1);
  }

  return statements.length > 0 ? statements : extractSqlStatements(text);
}

export function extractDocumentStatements(
  text: string,
  parserMode: StatementParserMode
): ExtractedSqlStatement[] {
  if (parserMode === 'redis') return extractRedisStatements(text);
  if (parserMode === 'mongodb') return extractMongoStatements(text);
  return extractSqlStatements(text);
}

export function findStatementAtLine(
  statements: ExtractedSqlStatement[],
  line: number
): ExtractedSqlStatement | undefined {
  if (statements.length === 0) return undefined;
  const direct = statements.find((s) => line >= s.startLine && line <= s.endLine);
  if (direct) return direct;

  let preceding: ExtractedSqlStatement | undefined;
  for (const stmt of statements) {
    if (stmt.endLine < line) {
      preceding = stmt;
    }
  }
  return preceding ?? statements[0];
}
