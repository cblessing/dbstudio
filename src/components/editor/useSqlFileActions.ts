import React, { useEffect, useRef } from 'react';
import { QueryResult } from '../../types/database';
import { downloadFile, postVsCodeMessage } from '../../utils/exportData';
import { isVsCodeWebview } from '../../utils/liveBridge';

export function resolveAutoRunTab(
  error: string | undefined,
  explain: boolean
): 'grid' | 'explain' | 'messages' {
  if (error) return 'messages';
  return explain ? 'explain' : 'grid';
}

export function shouldAutoRunInitialQuery(
  trimmedInitial: string,
  autoExecuteNonce?: number
): boolean {
  if (!trimmedInitial) return false;
  return Boolean(autoExecuteNonce) || /^SELECT\b/i.test(trimmedInitial);
}

export async function runInitialAutoQuery(
  execute: (
    query: string,
    options?: { offset?: number; batchSize?: number; explain?: boolean }
  ) => Promise<QueryResult>,
  trimmedInitial: string,
  originalQuery: string,
  autoExplain: boolean
): Promise<QueryResult> {
  try {
    return await execute(trimmedInitial, autoExplain ? { explain: true } : undefined);
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : String(err);
    return { columns: [], rows: [], executionTimeMs: 0, fetchTimeMs: 0, rowCount: 0, query: originalQuery, error };
  }
}

function isTrustedMessageOrigin(origin: string): boolean {
  if (!origin) return false;
  return origin === window.location.origin || origin.startsWith('vscode-webview://');
}

function normalizeSqlFilename(tabTitle?: string): string {
  const base = tabTitle?.trim();
  if (!base) return 'query.sql';
  return /\.sql$/i.test(base) ? base : `${base}.sql`;
}

export function useSqlFileActions({
  query,
  tabTitle,
  onLoadSql,
}: {
  query: string;
  tabTitle?: string;
  onLoadSql: (sql: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onLoadSqlRef = useRef(onLoadSql);

  useEffect(() => {
    onLoadSqlRef.current = onLoadSql;
  }, [onLoadSql]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedMessageOrigin(event.origin)) return;
      const msg = event.data;
      if (msg && msg.command === 'openSqlFileResult' && typeof msg.content === 'string') {
        onLoadSqlRef.current(msg.content);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleOpenSqlFile = () => {
    if (isVsCodeWebview()) {
      postVsCodeMessage({ command: 'openSqlFile' });
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    onLoadSqlRef.current(text);
  };

  const handleSaveSqlFile = () => {
    if (!query.trim()) return;
    downloadFile(normalizeSqlFilename(tabTitle), query, 'application/sql');
  };

  return {
    fileInputRef,
    handleOpenSqlFile,
    handleFileInputChange,
    handleSaveSqlFile,
  };
}
