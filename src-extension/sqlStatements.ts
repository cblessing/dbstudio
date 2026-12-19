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

function matchDollarTag(text: string, index: number): string | null {
  if (text[index] !== '$') return null;
  const slice = text.slice(index);
  const match = /^\$[A-Za-z_0-9]*\$/.exec(slice);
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

function isWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function tryConsumeComment(cursor: CursorState): boolean {
  const ch = cursor.text[cursor.index];
  const next = cursor.text[cursor.index + 1];
  if (ch === '-' && next === '-') {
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

export function extractSqlStatements(text: string): ExtractedSqlStatement[] {
  const cursor: CursorState = { text, index: 0, line: 0, char: 0 };
  const statements: ExtractedSqlStatement[] = [];
  let current: StatementBuilder | null = null;

  while (cursor.index < text.length) {
    const ch = text[cursor.index];
    if (isWhitespaceChar(ch)) {
      advanceCursor(cursor, 1);
      continue;
    }
    if (tryConsumeComment(cursor)) {
      continue;
    }
    if (ch === ';') {
      const stmt = finalizeStatement(text, current);
      if (stmt) statements.push(stmt);
      current = null;
      advanceCursor(cursor, 1);
      continue;
    }
    current = markTokenStart(current, cursor);
    if (!tryConsumeLiteralOrIdentifier(cursor)) {
      advanceCursor(cursor, 1);
    }
    markTokenEnd(current, cursor);
  }

  const trailing = finalizeStatement(text, current);
  if (trailing) statements.push(trailing);
  return statements;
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
