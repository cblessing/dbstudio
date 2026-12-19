import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { extractSqlStatements, findStatementAtLine } from './sqlStatements';

export const SQL_FILE_CONNECTION_KEY = 'dbstudio.sqlFileConnectionId';
const DEFAULT_SQLITE_CONNECTION_ID = 'conn_sqlite_local';

interface ConnectionSummary {
  id: string;
  name?: string;
  type?: string;
  database?: string;
}

export interface SqlFileSupportDeps {
  getConnections: () => ConnectionSummary[];
  runQueryInPanel: (sql: string, connectionId: string, title: string, explain: boolean) => void;
}

export class SqlCodeLensProvider implements vscode.CodeLensProvider {
  public provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const statements = extractSqlStatements(document.getText());
    const lenses: vscode.CodeLens[] = [];
    for (const stmt of statements) {
      const range = new vscode.Range(stmt.startLine, 0, stmt.startLine, 0);
      lenses.push(
        new vscode.CodeLens(range, {
          title: '$(play) Run in Database Studio',
          command: 'database-studio.runSqlFromFile',
          arguments: [stmt.sql, document.uri.fsPath, false],
        }),
        new vscode.CodeLens(range, {
          title: '$(git-commit) Explain',
          command: 'database-studio.runSqlFromFile',
          arguments: [stmt.sql, document.uri.fsPath, true],
        })
      );
    }
    return lenses;
  }
}

async function readSqlBytes(uri: vscode.Uri): Promise<Uint8Array> {
  if (vscode.workspace.fs && typeof vscode.workspace.fs.readFile === 'function') {
    return vscode.workspace.fs.readFile(uri);
  }
  return fs.promises.readFile(uri.fsPath);
}

export async function handleOpenSqlFileMessage(webview: vscode.Webview): Promise<void> {
  try {
    const selected = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: 'Open SQL File',
      filters: { 'SQL Files': ['sql'] },
    });
    if (!selected || selected.length === 0) return;

    const uri = selected[0];
    const bytes = await readSqlBytes(uri);
    const content = Buffer.from(bytes).toString('utf8');
    const filename = path.basename(uri.fsPath || uri.toString());
    await webview.postMessage({
      command: 'openSqlFileResult',
      filename,
      content,
    });
  } catch (err: unknown) {
    const errText = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`Failed to open SQL file: ${errText}`);
  }
}

export function resolveActiveSqlText(editor: vscode.TextEditor): string {
  if (!editor.selection.isEmpty) {
    return editor.document.getText(editor.selection).trim();
  }
  const fullText = editor.document.getText();
  const statements = extractSqlStatements(fullText);
  const current = findStatementAtLine(statements, editor.selection.active.line);
  return current ? current.sql : fullText.trim();
}

function buildQuickPickItems(connections: ConnectionSummary[]) {
  if (connections.length === 0) {
    return [
      {
        label: 'Local SQLite (Embedded)',
        description: 'sqlite',
        connId: DEFAULT_SQLITE_CONNECTION_ID,
      },
    ];
  }
  return connections.map((conn) => ({
    label: conn.name || conn.id,
    description: conn.database ? `${conn.type ?? 'db'} (${conn.database})` : conn.type ?? 'db',
    connId: conn.id,
  }));
}

function resolveConnectionDisplayName(
  connections: ConnectionSummary[],
  connId: string
): string {
  const match = connections.find((c) => c.id === connId);
  if (match) return match.name || match.id;
  return connId === DEFAULT_SQLITE_CONNECTION_ID ? 'Local SQLite' : connId;
}

export class SqlConnectionStatusBar implements vscode.Disposable {
  private selectedConnectionId: string | undefined;
  private readonly item: vscode.StatusBarItem | undefined;

  constructor(
    private readonly globalState: vscode.Memento | undefined,
    private readonly getConnections: () => ConnectionSummary[]
  ) {
    this.selectedConnectionId = globalState?.get<string>(SQL_FILE_CONNECTION_KEY);
    if (typeof vscode.window?.createStatusBarItem === 'function') {
      this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
      this.item.command = 'database-studio.selectSqlConnection';
      this.item.tooltip = 'Select Database Studio connection for .sql files';
    }
  }

  public getSelectedConnectionId(): string {
    const connections = this.getConnections();
    if (this.selectedConnectionId && connections.some((c) => c.id === this.selectedConnectionId)) {
      return this.selectedConnectionId;
    }
    if (connections.length > 0 && connections[0].id) {
      return connections[0].id;
    }
    return DEFAULT_SQLITE_CONNECTION_ID;
  }

  public refresh(editor?: vscode.TextEditor): void {
    if (!this.item) return;
    if (editor?.document.languageId === 'sql') {
      const connId = this.getSelectedConnectionId();
      const label = resolveConnectionDisplayName(this.getConnections(), connId);
      this.item.text = `$(database) DB Studio: ${label}`;
      this.item.show();
      return;
    }
    this.item.hide();
  }

  public async pickConnection(): Promise<string | undefined> {
    const items = buildQuickPickItems(this.getConnections());
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select Database Studio connection for .sql files',
    });
    if (!picked) return undefined;

    this.selectedConnectionId = picked.connId;
    await this.globalState?.update(SQL_FILE_CONNECTION_KEY, picked.connId);
    this.refresh(vscode.window.activeTextEditor);
    return picked.connId;
  }

  public dispose(): void {
    this.item?.dispose();
  }
}

function resolveResultPanelTitle(filePath?: string): string {
  if (!filePath) return 'SQL Results';
  const base = path.basename(filePath);
  return base ? `${base} Results` : 'SQL Results';
}

function registerRunFromFileCommand(
  statusBar: SqlConnectionStatusBar,
  deps: SqlFileSupportDeps
): vscode.Disposable {
  return vscode.commands.registerCommand(
    'database-studio.runSqlFromFile',
    (sql?: string, filePath?: string, explain?: boolean) => {
      const trimmed = typeof sql === 'string' ? sql.trim() : '';
      if (!trimmed) return;
      const connId = statusBar.getSelectedConnectionId();
      deps.runQueryInPanel(trimmed, connId, resolveResultPanelTitle(filePath), Boolean(explain));
    }
  );
}

function registerRunActiveFileCommand(
  statusBar: SqlConnectionStatusBar,
  deps: SqlFileSupportDeps
): vscode.Disposable {
  return vscode.commands.registerCommand('database-studio.runActiveSqlFile', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const sql = resolveActiveSqlText(editor);
    if (!sql) return;
    const connId = statusBar.getSelectedConnectionId();
    deps.runQueryInPanel(sql, connId, resolveResultPanelTitle(editor.document.uri.fsPath), false);
  });
}

export function registerSqlFileSupport(
  context: vscode.ExtensionContext,
  deps: SqlFileSupportDeps
): { refreshStatusBar: () => void } {
  const statusBar = new SqlConnectionStatusBar(context.globalState, deps.getConnections);
  statusBar.refresh(vscode.window.activeTextEditor);

  const subscriptions: vscode.Disposable[] = [
    statusBar,
    registerRunFromFileCommand(statusBar, deps),
    registerRunActiveFileCommand(statusBar, deps),
    vscode.commands.registerCommand('database-studio.selectSqlConnection', () =>
      statusBar.pickConnection()
    ),
  ];

  if (typeof vscode.languages?.registerCodeLensProvider === 'function') {
    subscriptions.push(
      vscode.languages.registerCodeLensProvider({ language: 'sql' }, new SqlCodeLensProvider())
    );
  }
  if (typeof vscode.window?.onDidChangeActiveTextEditor === 'function') {
    subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => statusBar.refresh(editor))
    );
  }

  context.subscriptions.push(...subscriptions);
  return {
    refreshStatusBar: () => statusBar.refresh(vscode.window.activeTextEditor),
  };
}
