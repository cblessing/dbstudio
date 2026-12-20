import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { LiveConnectionService, SecretStoreLike } from './drivers/connectionService';
import { tryHandleLiveRpcMessage } from './drivers/rpcHandler';
import { handleSaveFileMessage } from './fileExport';
import { handleOpenSqlFileMessage, registerSqlFileSupport } from './sqlFileSupport';
import {
  StartupProbeResult,
  applyStartupProbeResult,
  prepareConnectionsForStartup,
  restoreAndVerifyLiveConnections,
} from './startupConnections';

export { LiveConnectionService };

const CONNECTIONS_STORAGE_KEY = 'dbstudio.connections';
const DDL_HISTORY_STORAGE_KEY = 'dbstudio.ddlHistory';
const NAVIGATOR_STATE_STORAGE_KEY = 'dbstudio.navigatorState';
const MAX_DDL_HISTORY = 500;

interface EditorTabConfig {
  editorType: 'query' | 'erd' | 'table';
  connectionId?: string;
  tableName?: string;
  title?: string;
  initialQuery?: string;
  reuseKey?: string;
  autoExecute?: boolean;
  explain?: boolean;
  viewColumn?: vscode.ViewColumn;
}

interface DdlHistoryRecord {
  sql: string;
  connectionId?: string;
}

class ExtensionStateStore {
  public connections: any[] | undefined = undefined;
  public ddlHistory: Array<string | DdlHistoryRecord> = [];
  public navigatorState: Record<string, unknown> | undefined = undefined;
  public queryCounter = 0;
  private globalState: vscode.Memento | undefined = undefined;
  private webviews = new Set<vscode.Webview>();
  private reusablePanels = new Map<string, vscode.WebviewPanel>();

  public attachStorage(globalState?: vscode.Memento) {
    this.globalState = globalState;
    const saved = globalState?.get<any[]>(CONNECTIONS_STORAGE_KEY);
    this.connections = Array.isArray(saved)
      ? prepareConnectionsForStartup(stripConnectionSecrets(saved))
      : undefined;
    const savedHistory = globalState?.get<Array<string | DdlHistoryRecord>>(DDL_HISTORY_STORAGE_KEY);
    this.ddlHistory = Array.isArray(savedHistory)
      ? savedHistory.slice(-MAX_DDL_HISTORY)
      : [];
    const savedNav = globalState?.get<Record<string, unknown>>(NAVIGATOR_STATE_STORAGE_KEY);
    this.navigatorState = savedNav && typeof savedNav === 'object' ? savedNav : undefined;
  }

  public saveNavigatorState(state: Record<string, unknown>) {
    this.navigatorState = state;
    void this.globalState?.update(NAVIGATOR_STATE_STORAGE_KEY, state);
  }

  public applyStartupVerificationResult(result: StartupProbeResult) {
    if (!this.connections) return;
    const { connections: next, changed } = applyStartupProbeResult(this.connections, result);
    if (!changed) return;
    this.connections = stripConnectionSecrets(next);
    void this.globalState?.update(CONNECTIONS_STORAGE_KEY, this.connections);
    refreshSqlStatusBar?.();
    for (const wv of this.webviews) {
      wv.postMessage({ command: 'syncState', connections: this.connections });
    }
  }

  public registerWebview(webview: vscode.Webview, disposables?: vscode.Disposable[]) {
    this.webviews.add(webview);
    if (disposables) {
      disposables.push({
        dispose: () => {
          this.webviews.delete(webview);
        },
      });
    }
  }

  public unregisterWebview(webview: vscode.Webview) {
    this.webviews.delete(webview);
  }

  public broadcastState(
    sender: vscode.Webview,
    connections?: any[],
    ddlQuery?: string,
    connectionId?: string
  ) {
    if (connections) {
      this.connections = stripConnectionSecrets(connections);
      void this.globalState?.update(CONNECTIONS_STORAGE_KEY, this.connections);
      refreshSqlStatusBar?.();
    }
    if (ddlQuery) {
      this.ddlHistory.push(connectionId ? { sql: ddlQuery, connectionId } : ddlQuery);
      if (this.ddlHistory.length > MAX_DDL_HISTORY) {
        this.ddlHistory = this.ddlHistory.slice(-MAX_DDL_HISTORY);
      }
      void this.globalState?.update(DDL_HISTORY_STORAGE_KEY, this.ddlHistory);
    }

    for (const wv of this.webviews) {
      if (wv !== sender) {
        wv.postMessage({
          command: 'syncState',
          connections: this.connections,
          ddlQuery,
          connectionId,
        });
      }
    }
  }

  public getReusablePanel(key: string): vscode.WebviewPanel | undefined {
    return this.reusablePanels.get(key);
  }

  public setReusablePanel(key: string, panel: vscode.WebviewPanel) {
    this.reusablePanels.set(key, panel);
  }

  public deleteReusablePanel(key: string) {
    this.reusablePanels.delete(key);
  }
}

const stateStore = new ExtensionStateStore();
let liveConnectionService: LiveConnectionService | null = null;
let refreshSqlStatusBar: (() => void) | null = null;

function createFallbackSecretStore(): SecretStoreLike {
  const mem = new Map<string, string>();
  return {
    get: async (k) => mem.get(k),
    store: async (k, v) => {
      mem.set(k, v);
    },
    delete: async (k) => {
      mem.delete(k);
    },
  };
}

export function activate(context: vscode.ExtensionContext) {
  liveConnectionService = new LiveConnectionService(context.secrets ?? createFallbackSecretStore());
  stateStore.attachStorage(context.globalState);
  void restoreAndVerifyLiveConnections(liveConnectionService, stateStore.connections, (result) =>
    stateStore.applyStartupVerificationResult(result)
  );
  const openDisposable = vscode.commands.registerCommand('database-studio.open', () =>
    openEditorTab(context.extensionUri, { editorType: 'query' })
  );
  const newQueryDisposable = vscode.commands.registerCommand('database-studio.newQuery', () =>
    openEditorTab(context.extensionUri, { editorType: 'query' })
  );
  const openErdDisposable = vscode.commands.registerCommand('database-studio.openErd', () =>
    openEditorTab(context.extensionUri, { editorType: 'erd', title: 'schema.erd' })
  );
  const viewDisposable = vscode.window.registerWebviewViewProvider(
    'database-studio.sidebarView',
    new DatabaseStudioSidebarProvider(context.extensionUri),
    { webviewOptions: { retainContextWhenHidden: true } }
  );
  context.subscriptions.push(openDisposable, newQueryDisposable, openErdDisposable, viewDisposable);
  const sqlSupport = registerSqlFileSupport(context, {
    getConnections: () => stateStore.connections ?? [],
    runQueryInPanel: (sql, connId, title, explain) =>
      openEditorTab(context.extensionUri, {
        editorType: 'query',
        connectionId: connId,
        title,
        initialQuery: sql,
        reuseKey: 'sql-file-results',
        autoExecute: true,
        explain,
        viewColumn: vscode.ViewColumn.Beside,
      }),
  });
  refreshSqlStatusBar = sqlSupport.refreshStatusBar;
}

export function deactivate() {}

function resolveReuseKey(config: EditorTabConfig, connId: string): string | undefined {
  if (config.reuseKey) return config.reuseKey;
  if (config.editorType === 'table') {
    const tableName = config.tableName ? config.tableName : 'customers';
    return `table:${connId}:${tableName}`;
  }
  if (config.editorType === 'erd') {
    return `erd:${connId}`;
  }
  return undefined;
}

function resolveTabTitle(config: EditorTabConfig): string {
  if (config.title) return config.title;
  if (config.editorType === 'table') {
    const tableName = config.tableName ? config.tableName : 'table';
    return `${tableName}.table`;
  }
  if (config.editorType === 'erd') {
    return 'schema.erd';
  }
  stateStore.queryCounter += 1;
  return `Script-${stateStore.queryCounter}.sql`;
}

function attachPanelDisposeListener(
  panel: vscode.WebviewPanel,
  reuseKey: string | undefined,
  disposables: vscode.Disposable[]
): void {
  const webview = panel.webview;
  panel.onDidDispose(
    () => {
      if (reuseKey) {
        stateStore.deleteReusablePanel(reuseKey);
      }
      stateStore.unregisterWebview(webview);
      while (disposables.length) {
        const d = disposables.pop();
        if (d) d.dispose();
      }
    },
    null,
    disposables
  );
}

function openEditorTab(extensionUri: vscode.Uri, config: EditorTabConfig) {
  const activeEditor = vscode.window.activeTextEditor;
  const column = config.viewColumn ?? (activeEditor ? activeEditor.viewColumn : vscode.ViewColumn.One);
  const connId = config.connectionId ? config.connectionId : 'conn_sqlite_local';
  const reuseKey = resolveReuseKey(config, connId);

  if (reuseKey) {
    const existingPanel = stateStore.getReusablePanel(reuseKey);
    if (existingPanel) {
      existingPanel.reveal(column);
      if (config.initialQuery !== undefined) {
        existingPanel.webview.postMessage({
          command: 'updateEditorQuery',
          initialQuery: config.initialQuery,
          connectionId: connId,
          autoExecute: config.autoExecute === true,
          explain: config.explain === true,
        });
      }
      return;
    }
  }

  const tabTitle = resolveTabTitle(config);
  const panel = vscode.window.createWebviewPanel(
    `database-studio.${config.editorType}`,
    tabTitle,
    column ? column : vscode.ViewColumn.One,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        vscode.Uri.joinPath(extensionUri, 'dist'),
        vscode.Uri.joinPath(extensionUri, 'public'),
      ],
    }
  );

  const disposables: vscode.Disposable[] = [];
  stateStore.registerWebview(panel.webview, disposables);
  if (reuseKey) {
    stateStore.setReusablePanel(reuseKey, panel);
  }

  registerWebviewMessageHandler(panel.webview, extensionUri, disposables);
  panel.webview.html = getWebviewHtml(panel.webview, extensionUri, 'editor', {
    ...config,
    connectionId: connId,
    title: tabTitle,
  });

  attachPanelDisposeListener(panel, reuseKey, disposables);
}

class DatabaseStudioSidebarProvider implements vscode.WebviewViewProvider {
  constructor(private readonly _extensionUri: vscode.Uri) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this._extensionUri, 'dist'),
        vscode.Uri.joinPath(this._extensionUri, 'public'),
      ],
    };

    const webview = webviewView.webview;
    stateStore.registerWebview(webview);
    registerWebviewMessageHandler(webview, this._extensionUri);
    webview.html = getWebviewHtml(
      webview,
      this._extensionUri,
      'sidebar'
    );

    webviewView.onDidDispose(() => {
      stateStore.unregisterWebview(webview);
    });
  }
}

function stripConnectionSecrets(connections: any[]): any[] {
  return connections.map((conn) => {
    if (!conn || typeof conn !== 'object') return conn;
    const { password: _omitted, ...safeConn } = conn;
    void _omitted;
    if (safeConn.ssh && typeof safeConn.ssh === 'object') {
      const { secret: _s, password: _p, passphrase: _pp, ...safeSsh } = safeConn.ssh;
      void _s;
      void _p;
      void _pp;
      return { ...safeConn, ssh: safeSsh };
    }
    return safeConn;
  });
}

function parseEditorConfig(message: Record<string, any>): EditorTabConfig {
  const allowedTypes: EditorTabConfig['editorType'][] = ['query', 'erd', 'table'];
  const editorType = allowedTypes.includes(message.editorType) ? message.editorType : 'query';
  return {
    editorType,
    connectionId: typeof message.connectionId === 'string' ? message.connectionId : undefined,
    tableName: typeof message.tableName === 'string' ? message.tableName : undefined,
    title: typeof message.title === 'string' ? message.title : undefined,
    initialQuery: typeof message.initialQuery === 'string' ? message.initialQuery : undefined,
  };
}

function handleStateUpdateMessage(webview: vscode.Webview, message: Record<string, any>): void {
  const conns = Array.isArray(message.connections) ? message.connections : undefined;
  const ddl = typeof message.ddlQuery === 'string' ? message.ddlQuery : undefined;
  const connId = typeof message.connectionId === 'string' ? message.connectionId : undefined;
  stateStore.broadcastState(webview, conns, ddl, connId);
}

type WebviewMsgHandler = (msg: Record<string, any>, wv: vscode.Webview, extUri: vscode.Uri) => void | Promise<void>;

const WEBVIEW_MESSAGE_HANDLERS: Record<string, WebviewMsgHandler> = {
  alert: (msg) => { if (typeof msg.text === 'string') vscode.window.showInformationMessage(msg.text); },
  error: (msg) => { if (typeof msg.text === 'string') vscode.window.showErrorMessage(msg.text); },
  openFullView: () => { vscode.commands.executeCommand('database-studio.open'); },
  openEditor: (msg, _wv, extUri) => openEditorTab(extUri, parseEditorConfig(msg)),
  stateUpdate: (msg, wv) => handleStateUpdateMessage(wv, msg),
  webviewReady: (_msg, wv) => {
    if (stateStore.connections) {
      wv.postMessage({ command: 'syncState', connections: stateStore.connections });
    }
  },
  saveNavigatorState: (msg) => {
    if (msg.navigatorState && typeof msg.navigatorState === 'object') {
      stateStore.saveNavigatorState(msg.navigatorState as Record<string, unknown>);
    }
  },
  saveFile: (msg) => handleSaveFileMessage(msg),
  openSqlFile: (_msg, wv) => handleOpenSqlFileMessage(wv),
};

async function dispatchWebviewMessage(message: Record<string, any>, wv: vscode.Webview, extUri: vscode.Uri): Promise<void> {
  const handler = WEBVIEW_MESSAGE_HANDLERS[String(message.command ?? '')];
  if (handler) await handler(message, wv, extUri);
}

function registerWebviewMessageHandler(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  disposables?: vscode.Disposable[]
) {
  webview.onDidReceiveMessage(
    async (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const msg = message as Record<string, any>;
      if (await tryHandleLiveRpcMessage(liveConnectionService, webview, msg)) return;
      await dispatchWebviewMessage(msg, webview, extensionUri);
    },
    null,
    disposables
  );
}

function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildWebviewCsp(webview: vscode.Webview, nonce: string): string {
  const cspSource = webview.cspSource || '';
  return [
    "default-src 'none'",
    `img-src ${cspSource} data: blob:`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `font-src ${cspSource} data:`,
    `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    `connect-src ${cspSource} data: blob:`,
  ].join('; ');
}

function buildBootstrapScriptContent(
  viewMode: 'sidebar' | 'editor',
  editorConfig?: EditorTabConfig
): string {
  const lines: string[] = [
    `window.__VSCODE_VIEW_MODE__ = ${serializeForInlineScript(viewMode)};`,
  ];
  if (editorConfig) {
    lines.push(`window.__VSCODE_EDITOR_CONFIG__ = ${serializeForInlineScript(editorConfig)};`);
  }
  if (stateStore.connections) {
    lines.push(
      `window.__VSCODE_INITIAL_CONNECTIONS__ = ${serializeForInlineScript(stateStore.connections)};`
    );
  }
  if (stateStore.ddlHistory.length > 0) {
    lines.push(
      `window.__VSCODE_DDL_HISTORY__ = ${serializeForInlineScript(stateStore.ddlHistory)};`
    );
  }
  if (stateStore.navigatorState) {
    lines.push(
      `window.__VSCODE_NAVIGATOR_STATE__ = ${serializeForInlineScript(stateStore.navigatorState)};`
    );
  }
  return lines.join('\n      ');
}

function getWebviewHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  viewMode: 'sidebar' | 'editor' = 'editor',
  editorConfig?: EditorTabConfig
): string {
  const distPath = path.join(extensionUri.fsPath, 'dist');
  const indexPath = path.join(distPath, 'index.html');

  if (fs.existsSync(indexPath)) {
    let html = fs.readFileSync(indexPath, 'utf8');
    const distUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist'));
    const nonce = crypto.randomBytes(16).toString('base64');
    const csp = buildWebviewCsp(webview, nonce);

    html = html.replace(
      /(href|src)="(?!https?:\/\/|data:|vscode-|#)\/?(?:\.\/)?([^"]+)"/g,
      (_match, attr, relPath) => {
        const resourceUri = webview.asWebviewUri(
          vscode.Uri.joinPath(extensionUri, 'dist', relPath)
        );
        return `${attr}="${resourceUri}"`;
      }
    );
    html = html.replace(/<script\b/g, `<script nonce="${nonce}"`);

    const bootstrapScripts = buildBootstrapScriptContent(viewMode, editorConfig);
    const headInjection = `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <base href="${distUri}/" />\n    <script nonce="${nonce}">\n      ${bootstrapScripts}\n    </script>`;
    return html.replace('<head>', headInjection);
  }

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><style>body{font-family:sans-serif;padding:24px;color:#ccc;background:#1e1e1e}h2{color:#fff}code{background:#252526;padding:2px 6px;border-radius:4px}</style></head><body><h2>Database Studio Extension</h2><p>Please compile the frontend build before launching:</p><p><code>npm run build</code></p></body></html>`;
}
