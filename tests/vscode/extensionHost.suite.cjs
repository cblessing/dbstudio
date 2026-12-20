const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const vscode = require('vscode');

const EXTENSION_ID = 'cblessing.database-studio-vscode';

async function verifyExtensionActivation() {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(ext, `Extension ${EXTENSION_ID} should be discovered in isolated VS Code host`);
  await ext.activate();
  assert.equal(ext.isActive, true, 'Extension should activate cleanly');
}

async function verifyRegisteredCommands() {
  const allCommands = await vscode.commands.getCommands(true);
  for (const cmd of [
    'database-studio.open',
    'database-studio.newQuery',
    'database-studio.openErd',
    'database-studio.runActiveSqlFile',
    'database-studio.selectSqlConnection',
  ]) {
    assert.ok(allCommands.includes(cmd), `Command ${cmd} should be registered`);
  }
}

async function verifyWebviewCommandsExecute() {
  await vscode.commands.executeCommand('database-studio.open');
  await vscode.commands.executeCommand('database-studio.openErd');
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

async function verifyWorkspaceFsRoundTrip() {
  const targetUri = vscode.Uri.file(
    path.join(os.tmpdir(), `dbstudio-e2e-export-${Date.now()}.csv`)
  );
  const payload = Buffer.from('id,email\n1,alice@example.com\n', 'utf8');
  try {
    await vscode.workspace.fs.writeFile(targetUri, payload);
    const readBack = await vscode.workspace.fs.readFile(targetUri);
    assert.equal(Buffer.from(readBack).toString('utf8'), 'id,email\n1,alice@example.com\n');
  } finally {
    await vscode.workspace.fs.delete(targetUri).then(undefined, () => {});
  }
}

async function verifySqlFileCodeLens() {
  const fixturePath = path.resolve(
    __dirname,
    '..',
    'fixtures',
    'scripts',
    'sqlite-ecommerce.sql'
  );
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fixturePath));
  await vscode.window.showTextDocument(doc);

  let lenses = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    lenses = (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', doc.uri)) || [];
    if (lenses.length >= 9) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  assert.equal(lenses.length, 9, `Expected 9 CodeLenses (3 statements x 3), got ${lenses.length}`);
  for (let i = 0; i < 3; i++) {
    const base = i * 3;
    assert.match(lenses[base].command.title, /Run against /);
    assert.match(lenses[base + 1].command.title, /Change target connection/);
    assert.match(lenses[base + 2].command.title, /Explain$/);
  }
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

async function run() {
  const tests = [
    ['activates Database Studio extension in isolated host', verifyExtensionActivation],
    ['registers all Database Studio commands', verifyRegisteredCommands],
    ['opens SQL Console and ER Diagram webview panels without error', verifyWebviewCommandsExecute],
    ['provides ordered SQL file CodeLenses with target connection', verifySqlFileCodeLens],
    ['writes and reads export files via vscode.workspace.fs', verifyWorkspaceFsRoundTrip],
  ];

  for (const [name, fn] of tests) {
    await fn();
    console.log(`✔ [VS Code Host E2E] ${name}`);
  }
}

module.exports = { run };
