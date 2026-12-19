import test from 'node:test';
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';

function createVscodeMock() {
  const commands = new Map<string, (...args: any[]) => any>();
  const shownErrors: string[] = [];
  let editorChangeCb: ((editor: any) => void) | null = null;
  let registeredCodeLensProvider: any = null;
  let nextOpenDialogResult: any[] | undefined = undefined;
  let nextReadFileImpl: (uri: any) => Promise<Uint8Array> = async () =>
    Buffer.from('SELECT 1;', 'utf8');
  let nextQuickPickResult: any = undefined;
  let activeTextEditor: any = undefined;

  const statusBarItem = {
    text: '',
    command: '',
    tooltip: '',
    visible: false,
    disposed: false,
    show() {
      this.visible = true;
    },
    hide() {
      this.visible = false;
    },
    dispose() {
      this.disposed = true;
    },
  };

  class MockRange {
    constructor(
      public startLine: number,
      public startChar: number,
      public endLine: number,
      public endChar: number
    ) {}
  }

  class MockCodeLens {
    constructor(public range: MockRange, public command?: any) {}
  }

  const vscodeMock = {
    Range: MockRange,
    CodeLens: MockCodeLens,
    StatusBarAlignment: { Left: 1, Right: 2 },
    commands: {
      registerCommand: (id: string, cb: (...args: any[]) => any) => {
        commands.set(id, cb);
        return { dispose: () => {} };
      },
    },
    languages: {
      registerCodeLensProvider: (_selector: any, provider: any) => {
        registeredCodeLensProvider = provider;
        return { dispose: () => {} };
      },
    },
    window: {
      get activeTextEditor() {
        return activeTextEditor;
      },
      set activeTextEditor(val: any) {
        activeTextEditor = val;
      },
      createStatusBarItem: () => statusBarItem,
      onDidChangeActiveTextEditor: (cb: (editor: any) => void) => {
        editorChangeCb = cb;
        return { dispose: () => {} };
      },
      showOpenDialog: async () => nextOpenDialogResult,
      showQuickPick: async (items: any[]) => {
        if (typeof nextQuickPickResult === 'function') return nextQuickPickResult(items);
        return nextQuickPickResult;
      },
      showErrorMessage: (msg: string) => shownErrors.push(msg),
    },
    workspace: {
      fs: {
        readFile: (uri: any) => nextReadFileImpl(uri),
      },
    },
  };

  return {
    vscodeMock,
    commands,
    shownErrors,
    statusBarItem,
    getEditorChangeCb: () => editorChangeCb,
    getCodeLensProvider: () => registeredCodeLensProvider,
    setOpenDialogResult: (val: any[] | undefined) => {
      nextOpenDialogResult = val;
    },
    setReadFileImpl: (fn: (uri: any) => Promise<Uint8Array>) => {
      nextReadFileImpl = fn;
    },
    setQuickPickResult: (val: any) => {
      nextQuickPickResult = val;
    },
    setActiveEditor: (editor: any) => {
      activeTextEditor = editor;
    },
  };
}

function loadSqlFileSupportWithMock(vscodeMock: any) {
  const cjsModule = Module as any;
  const origLoad = cjsModule._load;
  cjsModule._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'vscode') return vscodeMock;
    return origLoad.call(this, request, parent, isMain);
  };
  const req = createRequire(import.meta.url);
  const resolved = req.resolve('./sqlFileSupport.ts');
  delete req.cache[resolved];
  try {
    return req(resolved) as typeof import('./sqlFileSupport');
  } finally {
    cjsModule._load = origLoad;
  }
}

test('SqlCodeLensProvider emits Run and Explain lenses anchored to each statement', () => {
  const mock = createVscodeMock();
  const { SqlCodeLensProvider } = loadSqlFileSupportWithMock(mock.vscodeMock);
  const provider = new SqlCodeLensProvider();

  const doc: any = {
    uri: { fsPath: '/workspace/queries/users.sql' },
    getText: () => '-- header\nSELECT * FROM users;\nSELECT * FROM orders;',
  };
  const lenses = provider.provideCodeLenses(doc) as any[];
  assert.equal(lenses.length, 4);
  assert.equal(lenses[0].range.startLine, 1);
  assert.equal(lenses[0].command.title, '$(play) Run in Database Studio');
  assert.deepEqual(lenses[0].command.arguments, [
    'SELECT * FROM users',
    '/workspace/queries/users.sql',
    false,
  ]);
  assert.equal(lenses[1].command.title, '$(git-commit) Explain');
  assert.deepEqual(lenses[1].command.arguments, [
    'SELECT * FROM users',
    '/workspace/queries/users.sql',
    true,
  ]);
  assert.equal(lenses[2].range.startLine, 2);
});

test('resolveActiveSqlText prefers selection, then cursor statement, then full text', () => {
  const mock = createVscodeMock();
  const { resolveActiveSqlText } = loadSqlFileSupportWithMock(mock.vscodeMock);

  const selectedEditor: any = {
    selection: { isEmpty: false, active: { line: 0 } },
    document: {
      getText: (sel?: any) => (sel ? '  SELECT 42;  ' : 'SELECT 1; SELECT 2;'),
    },
  };
  assert.equal(resolveActiveSqlText(selectedEditor), 'SELECT 42;');

  const cursorEditor: any = {
    selection: { isEmpty: true, active: { line: 2 } },
    document: {
      getText: () => 'SELECT 1;\n\nSELECT 2 FROM dual;',
    },
  };
  assert.equal(resolveActiveSqlText(cursorEditor), 'SELECT 2 FROM dual');

  const commentOnlyEditor: any = {
    selection: { isEmpty: true, active: { line: 0 } },
    document: {
      getText: () => '  -- comment only  ',
    },
  };
  assert.equal(resolveActiveSqlText(commentOnlyEditor), '-- comment only');
});

test('handleOpenSqlFileMessage handles success, cancel, and read errors', async () => {
  const mock = createVscodeMock();
  const { handleOpenSqlFileMessage } = loadSqlFileSupportWithMock(mock.vscodeMock);

  const posted: any[] = [];
  const webview: any = {
    postMessage: async (msg: any) => {
      posted.push(msg);
      return true;
    },
  };

  // Cancel dialog -> no message, no error
  mock.setOpenDialogResult(undefined);
  await handleOpenSqlFileMessage(webview);
  assert.equal(posted.length, 0);
  assert.equal(mock.shownErrors.length, 0);

  // Success -> posts openSqlFileResult
  mock.setOpenDialogResult([{ fsPath: '/tmp/report.sql', toString: () => 'file:///tmp/report.sql' }]);
  mock.setReadFileImpl(async () => Buffer.from('SELECT id FROM customers;', 'utf8'));
  await handleOpenSqlFileMessage(webview);
  assert.deepEqual(posted[0], {
    command: 'openSqlFileResult',
    filename: 'report.sql',
    content: 'SELECT id FROM customers;',
  });

  // Read error -> surfaces via showErrorMessage
  mock.setReadFileImpl(async () => {
    throw new Error('EACCES: denied');
  });
  await handleOpenSqlFileMessage(webview);
  assert.equal(mock.shownErrors.length, 1);
  assert.match(mock.shownErrors[0], /EACCES: denied/);
});

test('SqlConnectionStatusBar and registerSqlFileSupport persist selection and dispatch runs', async () => {
  const mock = createVscodeMock();
  const { registerSqlFileSupport, SQL_FILE_CONNECTION_KEY } = loadSqlFileSupportWithMock(
    mock.vscodeMock
  );

  const storage = new Map<string, unknown>();
  const globalState: any = {
    get: (k: string) => storage.get(k),
    update: async (k: string, v: unknown) => {
      storage.set(k, v);
    },
  };
  const connections = [
    { id: 'conn_pg', name: 'Prod PG', type: 'postgres', database: 'app' },
    { id: 'conn_mysql', name: 'Analytics MySQL', type: 'mysql', database: 'bi' },
  ];
  const runs: Array<{ sql: string; connId: string; title: string; explain: boolean }> = [];
  const context: any = { globalState, subscriptions: [] };

  const sqlEditor: any = {
    document: {
      languageId: 'sql',
      uri: { fsPath: '/repo/sales.sql' },
      getText: () => 'SELECT * FROM sales;\nSELECT 2;',
    },
    selection: { isEmpty: true, active: { line: 0 } },
  };
  const tsEditor: any = {
    document: { languageId: 'typescript', uri: { fsPath: '/repo/index.ts' }, getText: () => '' },
    selection: { isEmpty: true, active: { line: 0 } },
  };

  mock.setActiveEditor(sqlEditor);
  const support = registerSqlFileSupport(context, {
    getConnections: () => connections,
    runQueryInPanel: (sql, connId, title, explain) => runs.push({ sql, connId, title, explain }),
  });

  assert.equal(mock.statusBarItem.visible, true);
  assert.equal(mock.statusBarItem.text, '$(database) DB Studio: Prod PG');
  assert.ok(mock.getCodeLensProvider(), 'CodeLens provider should be registered');

  // Hide on non-SQL editor, show again on SQL editor
  mock.getEditorChangeCb()!(tsEditor);
  assert.equal(mock.statusBarItem.visible, false);
  mock.setActiveEditor(sqlEditor);
  support.refreshStatusBar();
  assert.equal(mock.statusBarItem.visible, true);

  // Pick second connection via QuickPick -> persists to globalState
  mock.setQuickPickResult((items: any[]) => items[1]);
  await mock.commands.get('database-studio.selectSqlConnection')!();
  assert.equal(storage.get(SQL_FILE_CONNECTION_KEY), 'conn_mysql');
  assert.equal(mock.statusBarItem.text, '$(database) DB Studio: Analytics MySQL');

  // Cancel QuickPick keeps current selection
  mock.setQuickPickResult(undefined);
  await mock.commands.get('database-studio.selectSqlConnection')!();
  assert.equal(storage.get(SQL_FILE_CONNECTION_KEY), 'conn_mysql');

  // Run command from CodeLens (with explain=true)
  mock.commands.get('database-studio.runSqlFromFile')!('SELECT 99', '/repo/sales.sql', true);
  assert.deepEqual(runs[0], {
    sql: 'SELECT 99',
    connId: 'conn_mysql',
    title: 'sales.sql Results',
    explain: true,
  });
  // Empty SQL is ignored
  mock.commands.get('database-studio.runSqlFromFile')!('   ', '/repo/sales.sql', false);
  assert.equal(runs.length, 1);

  // Run active .sql file command picks statement at cursor
  mock.commands.get('database-studio.runActiveSqlFile')!();
  assert.deepEqual(runs[1], {
    sql: 'SELECT * FROM sales',
    connId: 'conn_mysql',
    title: 'sales.sql Results',
    explain: false,
  });

  // Dispose status bar item
  context.subscriptions[0].dispose();
  assert.equal(mock.statusBarItem.disposed, true);
});
