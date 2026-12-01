import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  // Ensure VS Code launches as Electron even when invoked from an IDE terminal
  delete process.env.ELECTRON_RUN_AS_NODE;

  const extensionDevelopmentPath = path.resolve(__dirname, '../..');
  const extensionTestsPath = path.resolve(__dirname, 'extensionHost.suite.cjs');
  const isolatedRoot = path.resolve(extensionDevelopmentPath, '.vscode-test/isolated-profile');
  const userDataDir = path.join(isolatedRoot, 'user-data');
  const extensionsDir = path.join(isolatedRoot, 'extensions');

  fs.rmSync(isolatedRoot, { recursive: true, force: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(extensionsDir, { recursive: true });

  try {
    const commonArgs = [
      `--user-data-dir=${userDataDir}`,
      `--extensions-dir=${extensionsDir}`,
      '--disable-extensions',
      '--disable-gpu',
    ];

    // Pass 1: Initial activation, commands, webview panels, and workspace.fs
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: commonArgs,
    });

    // Pass 2: Simulate VS Code restart reusing the exact same isolated user-data-dir
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: commonArgs,
    });
  } finally {
    fs.rmSync(isolatedRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Isolated VS Code Extension Host E2E tests failed:', err);
  process.exit(1);
});
