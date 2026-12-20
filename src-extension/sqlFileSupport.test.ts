import test from 'node:test';
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';

function createVscodeMock() {
  const commands = new Map<string, (...args: any[]) => any>();
  const contextCalls: Array<{ key: string; value: unknown }> = [];
  const shownErrors: string[] = [];
  let editorChangeCb: ((editor: any) => void) | null = null;
  let openDocCb: ((doc: any) => void) | null = null;
  let changeDocCb: ((event: any) => void) | null = null;
  let registeredCodeLensProvider: any = null;
  let registeredSelector: any = null;
  let nextOpenDialogResult: any[] | undefined = undefined;
  let nextReadFileImpl: (uri: any) => Promise<Uint8Array> = async () =>
    Buffer.from('SELECT 1;', 'utf8');
  let nextQuickPickResult: any = undefined;
  let lastQuickPickItems: any[] = [];
  let activeTextEditor: any = undefined;

  const statusBarItem = {
    text: '',
    command: '',
    tooltip: '',
    backgroundColor: undefined as any,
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

  class MockThemeColor {
    constructor(public id: string) {}
  }

  class MockEventEmitter {
    private listeners: Array<() => void> = [];
    public disposed = false;
    public event = (cb: () => void) => {
      this.listeners.push(cb);
      return { dispose: () => {} };
    };
    public fire() {
      for (const listener of this.listeners) listener();
    }
    public dispose() {
      this.disposed = true;
      this.listeners = [];
    }
  }

  const vscodeMock = {
    Range: MockRange,
    CodeLens: MockCodeLens,
    ThemeColor: MockThemeColor,
    EventEmitter: MockEventEmitter,
    StatusBarAlignment: { Left: 1, Right: 2 },
    commands: {
      registerCommand: (id: string, cb: (...args: any[]) => any) => {
        commands.set(id, cb);
        return { dispose: () => {} };
      },
      executeCommand: async (id: string, key: string, value: unknown) => {
        if (id === 'setContext') contextCalls.push({ key, value });
      },
    },
    languages: {
      registerCodeLensProvider: (selector: any, provider: any) => {
        registeredSelector = selector;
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
        lastQuickPickItems = items;
        if (typeof nextQuickPickResult === 'function') return nextQuickPickResult(items);
        return nextQuickPickResult;
      },
      showErrorMessage: (msg: string) => shownErrors.push(msg),
    },
    workspace: {
      fs: {
        readFile: (uri: any) => nextReadFileImpl(uri),
      },
      onDidOpenTextDocument: (cb: (doc: any) => void) => {
        openDocCb = cb;
        return { dispose: () => {} };
      },
      onDidChangeTextDocument: (cb: (event: any) => void) => {
        changeDocCb = cb;
        return { dispose: () => {} };
      },
    },
  };

  return {
    vscodeMock,
    commands,
    contextCalls,
    shownErrors,
    statusBarItem,
    getEditorChangeCb: () => editorChangeCb,
    getOpenDocCb: () => openDocCb,
    getChangeDocCb: () => changeDocCb,
    getCodeLensProvider: () => registeredCodeLensProvider,
    getRegisteredSelector: () => registeredSelector,
    getLastQuickPickItems: () => lastQuickPickItems,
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

test('SqlCodeLensProvider emits Run against target, Change target connection, then Explain', () => {
  const mock = createVscodeMock();
  const { SqlCodeLensProvider } = loadSqlFileSupportWithMock(mock.vscodeMock);
  const provider = new SqlCodeLensProvider();

  const sqlDoc: any = {
    languageId: 'sql',
    uri: { fsPath: '/workspace/queries/users.sql' },
    getText: () => '-- header\nSELECT * FROM users;\nSELECT * FROM orders;',
  };
  const lenses = provider.provideCodeLenses(sqlDoc) as any[];
  assert.equal(lenses.length, 6);
  assert.equal(lenses[0].range.startLine, 1);
  assert.equal(lenses[0].command.title, '$(play) Run against Local SQLite');
  assert.deepEqual(lenses[0].command.arguments, [
    'SELECT * FROM users',
    '/workspace/queries/users.sql',
    false,
  ]);
  assert.equal(lenses[1].command.title, '$(database) Change target connection');
  assert.equal(lenses[1].command.command, 'database-studio.selectSqlConnection');
  assert.equal(lenses[2].command.title, '$(git-commit) Explain');
  assert.deepEqual(lenses[2].command.arguments, [
    'SELECT * FROM users',
    '/workspace/queries/users.sql',
    true,
  ]);
  assert.equal(lenses[3].range.startLine, 2);

  // Dialect mismatch shows warning inline on Change target connection lens while keeping Explain last
  const mssqlProvider = new SqlCodeLensProvider(() => ({
    id: 'conn_mssql',
    name: 'Corp MS SQL',
    type: 'sqlserver',
  }));
  const plsqlDoc: any = {
    languageId: 'sql',
    uri: { fsPath: '/workspace/proc.sql' },
    getText: () => 'DECLARE v NUMBER; BEGIN NULL; END;',
  };
  const mismatchLenses = mssqlProvider.provideCodeLenses(plsqlDoc) as any[];
  assert.equal(mismatchLenses.length, 3);
  assert.equal(mismatchLenses[0].command.title, '$(play) Run against Corp MS SQL');
  assert.equal(
    mismatchLenses[1].command.title,
    '$(warning) Change target connection (PL/SQL detected)'
  );
  assert.equal(
    mismatchLenses[1].command.tooltip,
    'Warning: PL/SQL detected for MS SQL connection. Click to switch target connection.'
  );
  assert.equal(mismatchLenses[2].command.title, '$(git-commit) Explain');

  // Redis -> Run + Change target connection (no Explain; warns against SQLite target)
  const redisDoc: any = {
    languageId: 'plaintext',
    uri: { fsPath: '/workspace/cache.redis' },
    getText: () => 'PING\nGET session:1',
  };
  const redisLenses = provider.provideCodeLenses(redisDoc) as any[];
  assert.equal(redisLenses.length, 4);
  assert.equal(redisLenses[0].command.title, '$(play) Run against Local SQLite');
  assert.equal(
    redisLenses[1].command.title,
    '$(warning) Change target connection (Redis detected)'
  );

  // Redis with matching Redis target clears warning and keeps Explain omitted
  const redisProvider = new SqlCodeLensProvider(() => ({
    id: 'conn_redis',
    name: 'Local Redis',
    type: 'redis',
  }));
  const matchingRedisLenses = redisProvider.provideCodeLenses(redisDoc) as any[];
  assert.equal(matchingRedisLenses.length, 4);
  assert.equal(matchingRedisLenses[0].command.title, '$(play) Run against Local Redis');
  assert.equal(matchingRedisLenses[1].command.title, '$(database) Change target connection');
  redisProvider.dispose();

  // MongoDB -> Run + Change target connection (no Explain; warns against SQLite target)
  const mongoDoc: any = {
    languageId: 'javascript',
    uri: { fsPath: '/workspace/query.mongodb.js' },
    getText: () => '{ "ping": 1 }',
  };
  const mongoLenses = provider.provideCodeLenses(mongoDoc) as any[];
  assert.equal(mongoLenses.length, 2);
  assert.equal(mongoLenses[0].command.title, '$(play) Run against Local SQLite');
  assert.equal(
    mongoLenses[1].command.title,
    '$(warning) Change target connection (MongoDB detected)'
  );

  // Non-DB file -> no lenses
  const tsDoc: any = {
    languageId: 'typescript',
    uri: { fsPath: '/workspace/index.ts' },
    getText: () => 'export const x = 1;',
  };
  assert.deepEqual(provider.provideCodeLenses(tsDoc), []);

  provider.dispose();
  mssqlProvider.dispose();
});

test('resolveActiveSqlText prefers selection, then cursor statement (including Redis), then full text', () => {
  const mock = createVscodeMock();
  const { resolveActiveSqlText } = loadSqlFileSupportWithMock(mock.vscodeMock);

  const selectedEditor: any = {
    selection: { isEmpty: false, active: { line: 0 } },
    document: {
      languageId: 'sql',
      uri: { fsPath: '/a.sql' },
      getText: (sel?: any) => (sel ? '  SELECT 42;  ' : 'SELECT 1; SELECT 2;'),
    },
  };
  assert.equal(resolveActiveSqlText(selectedEditor), 'SELECT 42;');

  const cursorEditor: any = {
    selection: { isEmpty: true, active: { line: 2 } },
    document: {
      languageId: 'sql',
      uri: { fsPath: '/a.sql' },
      getText: () => 'SELECT 1;\n\nSELECT 2 FROM orders;',
    },
  };
  assert.equal(resolveActiveSqlText(cursorEditor), 'SELECT 2 FROM orders');

  const redisEditor: any = {
    selection: { isEmpty: true, active: { line: 1 } },
    document: {
      languageId: 'plaintext',
      uri: { fsPath: '/cache.redis' },
      getText: () => 'PING\nGET k1',
    },
  };
  assert.equal(resolveActiveSqlText(redisEditor), 'GET k1');

  const commentOnlyEditor: any = {
    selection: { isEmpty: true, active: { line: 0 } },
    document: {
      languageId: 'sql',
      uri: { fsPath: '/a.sql' },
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

  mock.setOpenDialogResult(undefined);
  await handleOpenSqlFileMessage(webview);
  assert.equal(posted.length, 0);
  assert.equal(mock.shownErrors.length, 0);

  mock.setOpenDialogResult([{ fsPath: '/tmp/report.sql', toString: () => 'file:///tmp/report.sql' }]);
  mock.setReadFileImpl(async () => Buffer.from('SELECT id FROM customers;', 'utf8'));
  await handleOpenSqlFileMessage(webview);
  assert.deepEqual(posted[0], {
    command: 'openSqlFileResult',
    filename: 'report.sql',
    content: 'SELECT id FROM customers;',
  });

  mock.setReadFileImpl(async () => {
    throw new Error('EACCES: denied');
  });
  await handleOpenSqlFileMessage(webview);
  assert.equal(mock.shownErrors.length, 1);
  assert.match(mock.shownErrors[0], /EACCES: denied/);
});

test('SqlConnectionStatusBar shows non-blocking warning color on conflict, prioritizes matches, and refreshes on doc changes', async () => {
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
    { id: 'conn_mssql', name: 'Corp MS SQL', type: 'sqlserver', database: 'erp' },
    { id: 'conn_oracle', name: 'Prod Oracle', type: 'oracle', database: 'ORCL' },
    { id: 'conn_pg', name: 'Analytics PG', type: 'postgres', database: 'bi' },
  ];
  const runs: Array<{ sql: string; connId: string; title: string; explain: boolean }> = [];
  const context: any = { globalState, subscriptions: [] };

  const plsqlDoc: any = {
    languageId: 'sql',
    uri: { fsPath: '/repo/proc.sql' },
    getText: () => 'DECLARE v_x NUMBER; BEGIN NULL; END;\n/',
  };
  const plsqlEditor: any = {
    document: plsqlDoc,
    selection: { isEmpty: true, active: { line: 0 } },
  };
  const tsEditor: any = {
    document: { languageId: 'typescript', uri: { fsPath: '/repo/index.ts' }, getText: () => '' },
    selection: { isEmpty: true, active: { line: 0 } },
  };

  mock.setActiveEditor(plsqlEditor);
  const support = registerSqlFileSupport(context, {
    getConnections: () => connections,
    runQueryInPanel: (sql, connId, title, explain) => runs.push({ sql, connId, title, explain }),
  });

  // Selector covers both language IDs and glob patterns
  assert.ok(Array.isArray(mock.getRegisteredSelector()));
  assert.ok(mock.getRegisteredSelector().some((s: any) => s.language === 'plsql'));
  assert.ok(mock.getRegisteredSelector().some((s: any) => s.pattern === '**/*.mongodb.js'));

  // Conflict warning shown with warningBackground
  assert.equal(mock.statusBarItem.visible, true);
  assert.equal(
    mock.statusBarItem.text,
    '$(warning) Warning: PL/SQL detected for MS SQL connection'
  );
  assert.equal(mock.statusBarItem.backgroundColor?.id, 'statusBarItem.warningBackground');
  assert.deepEqual(mock.contextCalls.at(-1), { key: 'databaseStudio.isDbFile', value: true });

  // Running is NOT blocked even during a dialect conflict
  mock.commands.get('database-studio.runSqlFromFile')!(
    'DECLARE v_x NUMBER; BEGIN NULL; END;',
    '/repo/proc.sql',
    false
  );
  assert.equal(runs.length, 1);
  assert.equal(runs[0].connId, 'conn_mssql');

  // Empty SQL is ignored
  mock.commands.get('database-studio.runSqlFromFile')!('   ', '/repo/proc.sql', false);
  assert.equal(runs.length, 1);

  // QuickPick sorts matching Oracle connection first, marks it recommended, and fires CodeLens refresh
  let codeLensRefreshes = 0;
  mock.getCodeLensProvider().onDidChangeCodeLenses(() => {
    codeLensRefreshes += 1;
  });
  mock.setQuickPickResult((items: any[]) => items[0]);
  await mock.commands.get('database-studio.selectSqlConnection')!();
  assert.equal(mock.getLastQuickPickItems()[0].connId, 'conn_oracle');
  assert.equal(mock.getLastQuickPickItems()[0].detail, 'Recommended for PL/SQL');
  assert.equal(storage.get(SQL_FILE_CONNECTION_KEY), 'conn_oracle');
  assert.equal(codeLensRefreshes, 1);

  // Warning cleared once matching connection is active and CodeLens reflects new target
  assert.equal(mock.statusBarItem.backgroundColor, undefined);
  assert.equal(mock.statusBarItem.text, '$(database) DB Studio: Prod Oracle (PL/SQL)');
  const updatedLenses = mock.getCodeLensProvider().provideCodeLenses(plsqlDoc) as any[];
  assert.equal(updatedLenses[0].command.title, '$(play) Run against Prod Oracle');
  assert.equal(updatedLenses[1].command.title, '$(database) Change target connection');
  assert.equal(updatedLenses[2].command.title, '$(git-commit) Explain');

  // Cancel QuickPick keeps current selection
  mock.setQuickPickResult(undefined);
  await mock.commands.get('database-studio.selectSqlConnection')!();
  assert.equal(storage.get(SQL_FILE_CONNECTION_KEY), 'conn_oracle');

  // Non-DB editor hides item, clears warning background, updates context
  mock.getEditorChangeCb()!(tsEditor);
  assert.equal(mock.statusBarItem.visible, false);
  assert.equal(mock.statusBarItem.backgroundColor, undefined);
  assert.deepEqual(mock.contextCalls.at(-1), { key: 'databaseStudio.isDbFile', value: false });

  // Document open & change events refresh status bar only for active doc
  mock.setActiveEditor(plsqlEditor);
  mock.getOpenDocCb()!(tsEditor.document);
  assert.equal(mock.statusBarItem.visible, false);
  mock.getOpenDocCb()!(plsqlDoc);
  assert.equal(mock.statusBarItem.visible, true);

  plsqlDoc.getText = () => 'SELECT * FROM dual;';
  mock.getChangeDocCb()!({ document: tsEditor.document });
  mock.getChangeDocCb()!({ document: plsqlDoc });
  support.refreshStatusBar();
  assert.equal(mock.statusBarItem.visible, true);
  assert.equal(codeLensRefreshes, 2);

  // Run active file command dispatches statement at cursor
  mock.commands.get('database-studio.runActiveSqlFile')!();
  assert.equal(runs[1].connId, 'conn_oracle');
  assert.equal(runs[1].title, 'proc.sql Results');

  // Dispose status bar item and CodeLens provider
  context.subscriptions[0].dispose();
  context.subscriptions[1].dispose();
  assert.equal(mock.statusBarItem.disposed, true);
});

test('registerSqlFileSupport handles empty connections, missing optional VS Code APIs, and edge cases', async () => {
  const mock = createVscodeMock();
  // Simulate minimal host without ThemeColor, executeCommand error, no file path, empty connections
  mock.vscodeMock.ThemeColor = undefined as any;
  mock.vscodeMock.commands.executeCommand = () => {
    throw new Error('setContext unavailable');
  };
  mock.vscodeMock.workspace.fs = undefined as any;
  const { registerSqlFileSupport, handleOpenSqlFileMessage } = loadSqlFileSupportWithMock(
    mock.vscodeMock
  );

  const runs: Array<{ sql: string; connId: string; title: string; explain: boolean }> = [];
  const context: any = { globalState: undefined, subscriptions: [] };
  mock.setActiveEditor(undefined);

  registerSqlFileSupport(context, {
    getConnections: () => [],
    runQueryInPanel: (sql, connId, title, explain) => runs.push({ sql, connId, title, explain }),
  });
  assert.equal(mock.statusBarItem.visible, false);

  // runActiveSqlFile with no active editor is a no-op
  mock.commands.get('database-studio.runActiveSqlFile')!();
  assert.equal(runs.length, 0);

  // runSqlFromFile without filePath defaults title to SQL Results and connId to Local SQLite
  mock.commands.get('database-studio.runSqlFromFile')!('SELECT 1', undefined, false);
  assert.deepEqual(runs[0], {
    sql: 'SELECT 1',
    connId: 'conn_sqlite_local',
    title: 'SQL Results',
    explain: false,
  });

  // Active PL/SQL editor with empty connections and no ThemeColor still shows warning text safely
  const plsqlEditor: any = {
    document: {
      languageId: 'sql',
      uri: { fsPath: '' },
      getText: () => 'DECLARE v NUMBER; BEGIN NULL; END;',
    },
    selection: { isEmpty: true, active: { line: 0 } },
  };
  mock.setActiveEditor(plsqlEditor);
  mock.getEditorChangeCb()!(plsqlEditor);
  assert.equal(
    mock.statusBarItem.text,
    '$(warning) Warning: PL/SQL detected for SQLite connection'
  );
  assert.equal(mock.statusBarItem.backgroundColor, undefined);

  // QuickPick with empty connections offers Local SQLite (Embedded)
  mock.setQuickPickResult((items: any[]) => items[0]);
  await mock.commands.get('database-studio.selectSqlConnection')!();
  assert.equal(mock.getLastQuickPickItems()[0].connId, 'conn_sqlite_local');

  // Empty active file with runActiveSqlFile is ignored
  mock.setActiveEditor({
    document: { languageId: 'sql', uri: { fsPath: '/empty.sql' }, getText: () => '   ' },
    selection: { isEmpty: true, active: { line: 0 } },
  });
  mock.commands.get('database-studio.runActiveSqlFile')!();
  assert.equal(runs.length, 1);

  // Open SQL file fallback to fs.promises.readFile surfaces ENOENT cleanly
  mock.setOpenDialogResult([{ fsPath: '/nonexistent-dbstudio-test.sql', toString: () => '' }]);
  await handleOpenSqlFileMessage({ postMessage: async () => true } as any);
  assert.equal(mock.shownErrors.length, 1);
});
