import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import {
  DetectedFileDialect,
  SUPPORTED_DB_EXTENSIONS,
  SUPPORTED_DB_FILE_GLOBS,
  SUPPORTED_DB_LANGUAGE_IDS,
  buildDialectConflictWarning,
  detectDocumentDialect,
} from './dbFileDialect';
import {
  ExtractedSqlStatement,
  extractDocumentStatements,
  findStatementAtLine,
} from './sqlStatements';

export const SQL_FILE_CONNECTION_KEY = 'dbstudio.sqlFileConnectionId';
const DEFAULT_SQLITE_CONNECTION_ID = 'conn_sqlite_local';
const DEFAULT_SQLITE_CONNECTION: ConnectionSummary = {
  id: DEFAULT_SQLITE_CONNECTION_ID,
  name: 'Local SQLite',
  type: 'sqlite',
};

export interface TargetConnectionInfo {
  id: string;
  name: string;
  type?: string;
}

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

function detectEditorDialect(editor?: vscode.TextEditor): DetectedFileDialect | null {
  if (!editor?.document) return null;
  return detectDocumentDialect({
    languageId: editor.document.languageId,
    filePath: editor.document.uri?.fsPath,
    text: editor.document.getText(),
  });
}

function setDbFileContext(isDbFile: boolean): void {
  if (typeof vscode.commands?.executeCommand !== 'function') return;
  try {
    void Promise.resolve(
      vscode.commands.executeCommand('setContext', 'databaseStudio.isDbFile', isDbFile)
    ).catch(() => {});
  } catch {
    // Ignore optional context failures in minimal test hosts.
  }
}

function createWarningBackgroundColor(): vscode.ThemeColor | undefined {
  if (typeof vscode.ThemeColor === 'function') {
    return new vscode.ThemeColor('statusBarItem.warningBackground');
  }
  return undefined;
}

function buildStatementLenses(
  stmt: ExtractedSqlStatement,
  filePath: string,
  detected: DetectedFileDialect,
  target: TargetConnectionInfo,
  warning: string | null
): vscode.CodeLens[] {
  const range = new vscode.Range(stmt.startLine, 0, stmt.startLine, 0);
  const lenses: vscode.CodeLens[] = [
    new vscode.CodeLens(range, {
      title: `$(play) Run against ${target.name}`,
      command: 'database-studio.runSqlFromFile',
      arguments: [stmt.sql, filePath, false],
    }),
    new vscode.CodeLens(range, {
      title: warning
        ? `$(warning) Change target connection (${detected.label} detected)`
        : '$(database) Change target connection',
      tooltip: warning
        ? `${warning}. Click to switch target connection.`
        : 'Select Database Studio target connection',
      command: 'database-studio.selectSqlConnection',
    }),
  ];
  if (detected.supportsExplain) {
    lenses.push(
      new vscode.CodeLens(range, {
        title: '$(git-commit) Explain',
        command: 'database-studio.runSqlFromFile',
        arguments: [stmt.sql, filePath, true],
      })
    );
  }
  return lenses;
}

export class SqlCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly changeEmitter: vscode.EventEmitter<void> | undefined;
  public readonly onDidChangeCodeLenses: vscode.Event<void> | undefined;

  constructor(
    private readonly getTargetConnection: () => TargetConnectionInfo = () => ({
      id: DEFAULT_SQLITE_CONNECTION_ID,
      name: 'Local SQLite',
      type: 'sqlite',
    })
  ) {
    if (typeof vscode.EventEmitter === 'function') {
      this.changeEmitter = new vscode.EventEmitter<void>();
      this.onDidChangeCodeLenses = this.changeEmitter.event;
    }
  }

  public refresh(): void {
    this.changeEmitter?.fire();
  }

  public dispose(): void {
    this.changeEmitter?.dispose();
  }

  public provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const text = document.getText();
    const detected = detectDocumentDialect({
      languageId: document.languageId,
      filePath: document.uri?.fsPath,
      text,
    });
    if (!detected) return [];

    const target = this.getTargetConnection();
    const warning = buildDialectConflictWarning(detected, target.type);
    const statements = extractDocumentStatements(text, detected.parserMode);
    const lenses: vscode.CodeLens[] = [];
    for (const stmt of statements) {
      lenses.push(
        ...buildStatementLenses(stmt, document.uri.fsPath, detected, target, warning)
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
      openLabel: 'Open Database Script',
      filters: {
        'Database Scripts': SUPPORTED_DB_EXTENSIONS,
        'All Files': ['*'],
      },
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
  const detected = detectEditorDialect(editor);
  const statements = extractDocumentStatements(fullText, detected?.parserMode ?? 'sql');
  const current = findStatementAtLine(statements, editor.selection.active.line);
  return current ? current.sql : fullText.trim();
}

interface ConnectionQuickPickItem extends vscode.QuickPickItem {
  connId: string;
}

function buildQuickPickItems(
  connections: ConnectionSummary[],
  detected: DetectedFileDialect | null
): ConnectionQuickPickItem[] {
  const source: ConnectionSummary[] =
    connections.length > 0
      ? connections
      : [{ ...DEFAULT_SQLITE_CONNECTION, name: 'Local SQLite (Embedded)' }];

  const showRecommended = Boolean(detected && detected.dialect !== 'sql');
  const items = source.map((conn) => {
    const connType = (conn.type ?? 'sqlite').toLowerCase();
    const isMatch = Boolean(showRecommended && detected?.compatibleTypes.includes(connType));
    return {
      label: conn.name || conn.id,
      description: conn.database ? `${conn.type ?? 'db'} (${conn.database})` : conn.type ?? 'db',
      detail: isMatch ? `Recommended for ${detected!.label}` : undefined,
      connId: conn.id,
      isMatch,
    };
  });

  if (showRecommended) {
    items.sort((a, b) => Number(b.isMatch) - Number(a.isMatch));
  }
  return items.map(({ label, description, detail, connId }) => ({
    label,
    description,
    detail,
    connId,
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
    private readonly getConnections: () => ConnectionSummary[],
    private readonly onSelectionChange?: () => void
  ) {
    this.selectedConnectionId = globalState?.get<string>(SQL_FILE_CONNECTION_KEY);
    if (typeof vscode.window?.createStatusBarItem === 'function') {
      this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
      this.item.command = 'database-studio.selectSqlConnection';
      this.item.tooltip = 'Select Database Studio connection for database files';
    }
  }

  public getSelectedConnection(): ConnectionSummary {
    const connections = this.getConnections();
    const selected = this.selectedConnectionId
      ? connections.find((c) => c.id === this.selectedConnectionId)
      : undefined;
    if (selected) return selected;
    if (connections.length > 0 && connections[0].id) return connections[0];
    return DEFAULT_SQLITE_CONNECTION;
  }

  public getSelectedConnectionId(): string {
    return this.getSelectedConnection().id;
  }

  public getSelectedConnectionInfo(): TargetConnectionInfo {
    const selected = this.getSelectedConnection();
    return {
      id: selected.id,
      name: resolveConnectionDisplayName(this.getConnections(), selected.id),
      type: selected.type,
    };
  }

  public refresh(editor?: vscode.TextEditor): void {
    const detected = detectEditorDialect(editor);
    setDbFileContext(Boolean(detected));
    if (!this.item) return;

    if (!detected) {
      this.item.backgroundColor = undefined;
      this.item.hide();
      return;
    }

    const selected = this.getSelectedConnection();
    const label = resolveConnectionDisplayName(this.getConnections(), selected.id);
    const warning = buildDialectConflictWarning(detected, selected.type);
    if (warning) {
      this.item.text = `$(warning) ${warning}`;
      this.item.tooltip = `${warning}. Active connection: ${label}. Click to switch connection (running queries is still allowed).`;
      this.item.backgroundColor = createWarningBackgroundColor();
    } else {
      this.item.backgroundColor = undefined;
      this.item.text =
        detected.dialect === 'sql'
          ? `$(database) DB Studio: ${label}`
          : `$(database) DB Studio: ${label} (${detected.label})`;
      this.item.tooltip = 'Select Database Studio connection for database files';
    }
    this.item.show();
  }

  public async pickConnection(): Promise<string | undefined> {
    const detected = detectEditorDialect(vscode.window.activeTextEditor);
    const items = buildQuickPickItems(this.getConnections(), detected);
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select Database Studio connection for database files',
    });
    if (!picked) return undefined;

    this.selectedConnectionId = picked.connId;
    await this.globalState?.update(SQL_FILE_CONNECTION_KEY, picked.connId);
    this.refresh(vscode.window.activeTextEditor);
    this.onSelectionChange?.();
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

function buildCodeLensSelector(): vscode.DocumentSelector {
  return [
    ...SUPPORTED_DB_LANGUAGE_IDS.map((language) => ({ language })),
    ...SUPPORTED_DB_FILE_GLOBS.map((pattern) => ({ pattern })),
  ];
}

export function registerSqlFileSupport(
  context: vscode.ExtensionContext,
  deps: SqlFileSupportDeps
): { refreshStatusBar: () => void } {
  const codeLensRef: { provider?: SqlCodeLensProvider } = {};
  const statusBar = new SqlConnectionStatusBar(
    context.globalState,
    deps.getConnections,
    () => codeLensRef.provider?.refresh()
  );
  const codeLensProvider = new SqlCodeLensProvider(() => statusBar.getSelectedConnectionInfo());
  codeLensRef.provider = codeLensProvider;
  statusBar.refresh(vscode.window.activeTextEditor);

  const subscriptions: vscode.Disposable[] = [
    statusBar,
    codeLensProvider,
    registerRunFromFileCommand(statusBar, deps),
    registerRunActiveFileCommand(statusBar, deps),
    vscode.commands.registerCommand('database-studio.selectSqlConnection', () =>
      statusBar.pickConnection()
    ),
  ];

  if (typeof vscode.languages?.registerCodeLensProvider === 'function') {
    subscriptions.push(
      vscode.languages.registerCodeLensProvider(buildCodeLensSelector(), codeLensProvider)
    );
  }
  if (typeof vscode.window?.onDidChangeActiveTextEditor === 'function') {
    subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => statusBar.refresh(editor))
    );
  }
  if (typeof vscode.workspace?.onDidOpenTextDocument === 'function') {
    subscriptions.push(
      vscode.workspace.onDidOpenTextDocument((doc) => {
        if (vscode.window.activeTextEditor?.document === doc) {
          statusBar.refresh(vscode.window.activeTextEditor);
        }
      })
    );
  }
  if (typeof vscode.workspace?.onDidChangeTextDocument === 'function') {
    subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (vscode.window.activeTextEditor?.document === event.document) {
          statusBar.refresh(vscode.window.activeTextEditor);
        }
      })
    );
  }

  context.subscriptions.push(...subscriptions);
  return {
    refreshStatusBar: () => {
      statusBar.refresh(vscode.window.activeTextEditor);
      codeLensProvider.refresh();
    },
  };
}
