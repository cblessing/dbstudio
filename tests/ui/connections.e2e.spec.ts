import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { createEmbeddedConnection } from './helpers';

test.describe('Connection Manager, URI, Security & Import/Export Regression', () => {
  test('parses Connection URI, toggles SSL/SSH cards, and validates DuckDB simplified card', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');

    // 1. Open PostgreSQL config and test URI paste/parse + SSH Bastion toggle
    await page.getByRole('button', { name: 'New Database Connection' }).click();
    const picker = page.getByRole('dialog', { name: 'Create New Database Connection' });
    await picker.getByText('PostgreSQL', { exact: true }).click();

    const pgDialog = page.getByRole('dialog', { name: 'Configure PostgreSQL' });
    await expect(pgDialog).toBeVisible();

    // Paste a Connection URI and press Enter to apply
    const uriInput = pgDialog.getByRole('textbox', { name: 'Connection URI' });
    await uriInput.fill('postgres://admin:secret123@db.internal.test:5439/analytics?sslmode=require');
    await uriInput.press('Enter');

    await expect(pgDialog.getByRole('textbox', { name: 'Host' })).toHaveValue('db.internal.test');
    await expect(pgDialog.getByRole('spinbutton', { name: 'Port' })).toHaveValue('5439');
    await expect(pgDialog.getByRole('textbox', { name: 'Database' })).toHaveValue('analytics');
    await expect(pgDialog.getByRole('textbox', { name: 'User' })).toHaveValue('admin');

    // Open SSH Tunnel card and toggle it on
    const sshCardBtn = pgDialog.getByRole('button', { name: /SSH Tunnel/i });
    await sshCardBtn.click();
    const sshToggle = pgDialog.getByRole('switch', { name: /SSH|Tunnel/i }).or(
      pgDialog.locator('button[role="switch"]')
    ).last();
    await sshToggle.click();
    await expect(pgDialog.getByText(/Bastion|SSH Host|Private Key/i).first()).toBeVisible();

    await pgDialog.getByRole('button', { name: 'Cancel' }).click();

    // 2. Create DuckDB connection and run a query
    await createEmbeddedConnection(page, 'DuckDB', 'E2E DuckDB');
    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await sqlInput.fill('SELECT COUNT(*) AS total FROM customers;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table thead')).toContainText('total');

    expect(errors).toEqual([]);
  });

  test('edits, duplicates, exports, and imports connection profiles safely', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Primary SQLite');

    // Right-click connection -> Edit Connection
    await page.getByText('Primary SQLite').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Edit Connection/i }).click();
    const editDialog = page.getByRole('dialog', { name: /Edit .*Connection/i });
    await expect(editDialog).toBeVisible();
    await editDialog.getByRole('textbox', { name: 'Connection Name' }).fill('Renamed SQLite');
    await editDialog.getByRole('button', { name: /Save|Connect/i }).last().click();
    await expect(page.getByText('Renamed SQLite').first()).toBeVisible();

    // Export Connections (JSON) -> verify valid JSON without passwords
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Connections' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.json$/);
    const jsonPath = await download.path();
    const exported = JSON.parse(fs.readFileSync(jsonPath!, 'utf8'));
    expect(Array.isArray(exported.connections)).toBe(true);
    expect(exported.connections.length).toBeGreaterThanOrEqual(1);
    for (const c of exported.connections) {
      expect(c.password).toBeUndefined();
    }

    // Import Connections (JSON) -> verify importing a modified profile adds it cleanly
    const importPayload = JSON.stringify({
      version: 1,
      connections: [{ ...exported.connections[0], name: 'Imported SQLite Profile' }],
    });
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'connections-import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(importPayload, 'utf8'),
    });
    await expect(page.getByText('Imported SQLite Profile').first()).toBeVisible();

    // Imported profile starts disconnected; Connect icon appears on hover (not when unhovered)
    const connectImportedBtn = page.getByRole('button', { name: 'Connect Imported SQLite Profile' });
    const importedLabel = page.getByText('Imported SQLite Profile').first();
    const importedRow = importedLabel.locator('..').locator('..');
    const importedSchemaRow = importedRow.locator('..').getByText('main', { exact: true });
    await expect(page.getByLabel(/Imported SQLite Profile status: Disconnected/i)).toBeVisible();
    await expect(connectImportedBtn).toBeAttached();
    await expect(connectImportedBtn.locator('..')).toHaveCSS('opacity', '0');

    // Connecting via hover icon does NOT auto-expand the connection node
    await expect(importedSchemaRow).toBeHidden();
    await importedLabel.hover();
    await expect(connectImportedBtn).toBeVisible();
    await connectImportedBtn.click();
    await expect(page.getByLabel(/Imported SQLite Profile status: Connected/i)).toBeVisible();
    await expect(importedSchemaRow).toBeHidden();

    // Clicking the connection name label expands cleanly; clicking the status dot does NOT collapse
    await importedLabel.click();
    await expect(importedSchemaRow).toBeVisible();
    await page.getByLabel(/Imported SQLite Profile status: Connected/i).click();
    await expect(importedSchemaRow).toBeVisible();

    // Disconnecting via right-click context menu does NOT collapse the expanded node
    await importedLabel.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Disconnect', exact: true }).click();
    await expect(page.getByLabel(/Imported SQLite Profile status: Disconnected/i)).toBeVisible();
    await expect(importedSchemaRow).toBeVisible();

    // Clicking the connection name label collapses it
    await importedLabel.click();
    await expect(importedSchemaRow).toBeHidden();

    // Reconnect via right-click context menu leaves it collapsed
    await importedLabel.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Connect', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Disconnect Imported SQLite Profile' })).toBeAttached();
    await expect(importedSchemaRow).toBeHidden();

    // Disconnect via root hover icon button
    await importedLabel.hover();
    await page.getByRole('button', { name: 'Disconnect Imported SQLite Profile' }).click();
    await expect(page.getByLabel(/Imported SQLite Profile status: Disconnected/i)).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('displays inline error banner and posts VS Code error toast when reconnect fails', async ({ page }) => {
    interface MockPostedMsg {
      command?: string;
      requestId?: string;
      config?: unknown;
      text?: string;
    }
    type MockWindow = Window & {
      __postedMessages?: MockPostedMsg[];
      __vscodeApi?: { postMessage: (msg: MockPostedMsg) => void };
    };

    await page.addInitScript(() => {
      const mockWin = window as MockWindow;
      const posted: MockPostedMsg[] = [];
      mockWin.__postedMessages = posted;
      mockWin.__vscodeApi = {
        postMessage: (msg: MockPostedMsg) => {
          posted.push(msg);
          if (msg.command === 'testLiveConnection') {
            setTimeout(() => {
              window.postMessage(
                {
                  command: 'rpcResponse',
                  requestId: msg.requestId,
                  ok: true,
                  data: {
                    success: false,
                    latencyMs: 0,
                    message: 'password authentication failed for user "postgres"',
                  },
                },
                window.location.origin
              );
            }, 0);
          } else if (msg.command === 'saveLiveConnection') {
            setTimeout(() => {
              window.postMessage(
                { command: 'rpcResponse', requestId: msg.requestId, ok: true, data: msg.config },
                window.location.origin
              );
            }, 0);
          }
        },
      };
    });

    await page.goto('/');

    const importPayload = JSON.stringify({
      version: 1,
      connections: [
        {
          name: 'Failing PG',
          type: 'postgres',
          host: '127.0.0.1',
          port: 5432,
          database: 'postgres',
          username: 'postgres',
          ssl: false,
        },
      ],
    });
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'failing-pg.json',
      mimeType: 'application/json',
      buffer: Buffer.from(importPayload, 'utf8'),
    });

    await page.getByText('Failing PG').first().hover();
    await page.getByRole('button', { name: 'Connect Failing PG' }).click();

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Failed to connect to Failing PG');
    await expect(alert).toContainText('password authentication failed');

    const errorMessages = await page.evaluate(() =>
      ((window as MockWindow).__postedMessages || []).filter((m) => m.command === 'error')
    );
    expect(errorMessages.length).toBe(1);
    expect(errorMessages[0].text).toContain('password authentication failed');

    // Edit Settings opens modal and clears banner
    await alert.getByRole('button', { name: 'Edit Settings' }).click();
    await expect(alert).toBeHidden();
    await expect(page.getByRole('dialog', { name: /Edit .*Connection/i })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Retry and verify dismiss button clears banner
    await page.getByText('Failing PG').first().hover();
    await page.getByRole('button', { name: 'Connect Failing PG' }).click();
    await expect(alert).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss connection error' }).click();
    await expect(alert).toBeHidden();
  });

  test('renders startup connecting spinner and updates status and introspected tables on syncState', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.addInitScript(() => {
      const mockWin = window as Window & {
        __VSCODE_INITIAL_CONNECTIONS__?: unknown[];
        __postedMessages?: unknown[];
        __vscodeApi?: { postMessage: (msg: unknown) => void };
      };
      mockWin.__postedMessages = [];
      mockWin.__vscodeApi = {
        postMessage: (msg: unknown) => {
          mockWin.__postedMessages?.push(msg);
        },
      };
      mockWin.__VSCODE_INITIAL_CONNECTIONS__ = [
        {
          id: 'startup_mssql',
          name: 'Local SQL Server',
          type: 'sqlserver',
          host: '127.0.0.1',
          port: 1433,
          database: 'master',
          username: 'sa',
          ssl: false,
          colorBadge: '#cc2927',
          status: 'connecting',
          schemas: [{ name: 'dbo', tables: [], views: [], procedures: [] }],
        },
        {
          id: 'startup_offline',
          name: 'Offline PG',
          type: 'postgres',
          host: '127.0.0.1',
          port: 5432,
          database: 'db',
          username: 'postgres',
          ssl: false,
          colorBadge: '#336791',
          status: 'connecting',
          schemas: [{ name: 'public', tables: [], views: [], procedures: [] }],
        },
      ];
    });

    await page.goto('/');

    // Both live connections start in connecting state (not falsely connected)
    await expect(page.getByLabel(/Local SQL Server status: Connecting/i)).toBeVisible();
    await expect(page.getByLabel(/Offline PG status: Connecting/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connecting Local SQL Server' })).toBeVisible();

    // Webview sends webviewReady handshake to the host
    const readySent = await page.evaluate(() => {
      const msgs = (window as Window & { __postedMessages?: Array<{ command?: string }> }).__postedMessages ?? [];
      return msgs.some((m) => m.command === 'webviewReady');
    });
    expect(readySent).toBe(true);

    // Host finishes probing: SQL Server succeeds with introspected tables; PG fails -> disconnected
    await page.evaluate(() => {
      window.postMessage(
        {
          command: 'syncState',
          connections: [
            {
              id: 'startup_mssql',
              name: 'Local SQL Server',
              type: 'sqlserver',
              host: '127.0.0.1',
              port: 1433,
              database: 'master',
              username: 'sa',
              ssl: false,
              colorBadge: '#cc2927',
              status: 'connected',
              pingMs: 14,
              schemas: [
                {
                  name: 'dbo',
                  tables: [
                    {
                      name: 'Invoices',
                      schema: 'dbo',
                      rowCount: 42,
                      columns: [{ name: 'id', type: 'INT', nullable: false, primaryKey: true }],
                    },
                  ],
                  views: [],
                  procedures: [],
                },
              ],
            },
            {
              id: 'startup_offline',
              name: 'Offline PG',
              type: 'postgres',
              host: '127.0.0.1',
              port: 5432,
              database: 'db',
              username: 'postgres',
              ssl: false,
              colorBadge: '#336791',
              status: 'disconnected',
              schemas: [{ name: 'public', tables: [], views: [], procedures: [] }],
            },
          ],
        },
        window.location.origin
      );
    });

    await expect(page.getByLabel(/Local SQL Server status: Connected/i)).toBeVisible();
    await expect(page.getByLabel(/Offline PG status: Disconnected/i)).toBeVisible();

    // Expanding Local SQL Server -> dbo -> Tables shows the newly introspected table
    await page.getByText('Local SQL Server').first().click();
    await page.getByText('dbo', { exact: true }).first().click();
    await page.getByText('Tables', { exact: true }).first().click();
    await expect(page.getByText('Invoices', { exact: true }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('displays solid yellow stale indicator, lazily re-verifies on expand, and reacts to query errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.addInitScript(() => {
      const mockWin = window as Window & {
        __VSCODE_INITIAL_CONNECTIONS__?: unknown[];
        __vscodeApi?: { postMessage: (msg: unknown) => void };
      };
      mockWin.__VSCODE_INITIAL_CONNECTIONS__ = [
        {
          id: 'stale_pg',
          name: 'Stale PG',
          type: 'postgres',
          host: '127.0.0.1',
          port: 5432,
          database: 'dbstudio',
          username: 'postgres',
          ssl: false,
          colorBadge: '#336791',
          status: 'connected',
          pingMs: 11,
          lastVerifiedAt: Date.now() - 20 * 60 * 1000,
          schemas: [{ name: 'public', tables: [], views: [], procedures: [] }],
        },
      ];
      mockWin.__vscodeApi = {
        postMessage: (raw: unknown) => {
          const msg = raw as { command?: string; requestId?: string; query?: string; config?: unknown };
          const reply = (data: unknown) => {
            setTimeout(() => {
              window.postMessage(
                { command: 'rpcResponse', requestId: msg.requestId, ok: true, data },
                window.location.origin
              );
            }, 0);
          };
          if (msg.command === 'testLiveConnection') {
            reply({ success: true, latencyMs: 9, version: 'PostgreSQL 16', message: 'ok' });
          } else if (msg.command === 'saveLiveConnection') {
            reply(msg.config);
          } else if (msg.command === 'introspectLiveSchema') {
            reply([]);
          } else if (msg.command === 'executeLiveQuery') {
            if (msg.query?.includes('SYNTAX_ERR')) {
              reply({
                columns: [],
                rows: [],
                executionTimeMs: 3,
                fetchTimeMs: 1,
                rowCount: 0,
                query: msg.query,
                error: 'syntax error at or near "SYNTAX_ERR"',
              });
            } else {
              reply({
                columns: [],
                rows: [],
                executionTimeMs: 5,
                fetchTimeMs: 1,
                rowCount: 0,
                query: msg.query,
                error: 'connect ECONNREFUSED 127.0.0.1:5432',
              });
            }
          }
        },
      };
    });

    await page.goto('/');

    // 1. Shows solid yellow dot (not pulsing) for 20m-idle live connection
    const staleDot = page.getByLabel(/Stale PG status: Stale \(last verified 20m ago\)/i);
    await expect(staleDot).toBeVisible();
    await expect(staleDot).toHaveClass(/bg-yellow-400/);
    await expect(staleDot).not.toHaveClass(/animate-pulse/);

    // 2. Expanding stale connection lazily re-verifies it back to Connected (green)
    await page.getByText('Stale PG').first().click();
    await expect(page.getByText('public', { exact: true }).first()).toBeVisible();
    const connectedDot = page.getByLabel(/Stale PG status: Connected/i);
    await expect(connectedDot).toBeVisible();
    await expect(connectedDot).toHaveClass(/bg-emerald-400/);

    // 3. SQL syntax error keeps connection Connected; transport error flips it to Disconnected
    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await sqlInput.fill('SELECT SYNTAX_ERR;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(connectedDot).toBeVisible();

    await sqlInput.fill('SELECT 1;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.getByLabel(/Stale PG status: Disconnected/i)).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('loads both DB and SSH secrets when editing bastion connection and refuses fake connected state on SCRAM save failure', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.addInitScript(() => {
      interface MockMsg {
        command?: string;
        requestId?: string;
        config?: unknown;
        password?: string;
        sshSecret?: string;
        text?: string;
      }
      const mockWin = window as Window & {
        __VSCODE_INITIAL_CONNECTIONS__?: unknown[];
        __postedMessages?: MockMsg[];
        __vscodeApi?: { postMessage: (msg: MockMsg) => void };
      };
      mockWin.__postedMessages = [];
      let storedDbPwd = 'SavedDbPass!';
      let storedSshPwd = 'SavedSshPass!';
      mockWin.__VSCODE_INITIAL_CONNECTIONS__ = [
        {
          id: 'bastion_pg',
          name: 'Local PostgreSQL (Bastion)',
          type: 'postgres',
          host: '127.0.0.1',
          port: 5432,
          database: 'dbstudio',
          username: 'postgres',
          ssl: false,
          ssh: { enabled: true, host: '127.0.0.1', port: 2222, username: 'bastion', authMethod: 'password' },
          colorBadge: '#336791',
          status: 'disconnected',
          schemas: [{ name: 'public', tables: [], views: [], procedures: [] }],
        },
      ];
      mockWin.__vscodeApi = {
        postMessage: (msg: MockMsg) => {
          mockWin.__postedMessages?.push(msg);
          const reply = (data: unknown) => {
            setTimeout(() => {
              window.postMessage(
                { command: 'rpcResponse', requestId: msg.requestId, ok: true, data },
                window.location.origin
              );
            }, 0);
          };
          if (msg.command === 'getLiveConnectionPassword') {
            reply(storedDbPwd);
          } else if (msg.command === 'getLiveConnectionSshSecret') {
            reply(storedSshPwd);
          } else if (msg.command === 'saveLiveConnection') {
            if (msg.password) storedDbPwd = msg.password;
            if (msg.sshSecret) storedSshPwd = msg.sshSecret;
            reply(msg.config);
          } else if (msg.command === 'testLiveConnection') {
            if (msg.password === 'BAD_PW' || !storedDbPwd) {
              reply({
                success: false,
                latencyMs: 0,
                message: 'PostgreSQL requires a password for SCRAM authentication.',
              });
            } else {
              reply({ success: true, latencyMs: 12, version: 'PostgreSQL 16', message: 'ok' });
            }
          } else if (msg.command === 'introspectLiveSchema') {
            reply([{ name: 'customers', schema: 'public', rowCount: 10, columns: [] }]);
          }
        },
      };
    });

    await page.goto('/');

    // 1. Open Edit Connection Settings -> both DB password and SSH password load & reveal
    await page.getByText('Local PostgreSQL (Bastion)').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Edit Connection Settings/i }).click();
    const dialog = page.getByRole('dialog', { name: /Edit PostgreSQL Connection/i });
    await expect(dialog).toBeVisible();

    const dbPwdInput = dialog.getByLabel('Password', { exact: true });
    const sshPwdInput = dialog.getByLabel('SSH Password', { exact: true });
    await expect(dbPwdInput).toHaveValue('SavedDbPass!');
    await expect(sshPwdInput).toHaveValue('SavedSshPass!');
    await dialog.getByRole('button', { name: 'Show password' }).click();
    await expect(dbPwdInput).toHaveAttribute('type', 'text');
    await dialog.getByRole('button', { name: 'Show SSH Password' }).click();
    await expect(sshPwdInput).toHaveAttribute('type', 'text');

    // 2. Saving when verification fails (SCRAM) saves as Disconnected + posts VS Code error toast
    await dbPwdInput.fill('BAD_PW');
    await dialog.getByRole('button', { name: 'Connect and Save Database' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel(/Local PostgreSQL \(Bastion\) status: Disconnected/i)).toBeVisible();

    const errorToasts = await page.evaluate(() =>
      ((window as Window & { __postedMessages?: Array<{ command?: string; text?: string }> }).__postedMessages || [])
        .filter((m) => m.command === 'error')
    );
    expect(errorToasts.length).toBe(1);
    expect(errorToasts[0].text).toContain('SCRAM authentication');

    // 3. Editing with valid password and saving transitions to Connected with introspected tables
    await page.getByText('Local PostgreSQL (Bastion)').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Edit Connection Settings/i }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Password', { exact: true }).fill('GoodDbPass!');
    await dialog.getByRole('button', { name: 'Connect and Save Database' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel(/Local PostgreSQL \(Bastion\) status: Connected/i)).toBeVisible();

    await page.getByText('Local PostgreSQL (Bastion)').first().click();
    await page.getByText('public', { exact: true }).first().click();
    await page.getByText('Tables', { exact: true }).first().click();
    await expect(page.getByText('customers', { exact: true }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('scrolls connection test result banner into view inside a short scrollable modal', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1024, height: 520 });
    await page.goto('/');

    await page.getByRole('button', { name: 'New Database Connection' }).click();
    await page.getByRole('dialog', { name: 'Create New Database Connection' }).getByText('PostgreSQL', { exact: true }).click();
    const pgDialog = page.getByRole('dialog', { name: 'Configure PostgreSQL' });
    await expect(pgDialog).toBeVisible();

    // Expand SSH Tunnel and toggle it on so the modal body overflows vertically
    await pgDialog.getByRole('button', { name: /SSH Tunnel/i }).click();
    await pgDialog.getByRole('switch', { name: /Use SSH Tunnel/i }).click();

    const scrollContainer = pgDialog.locator('div.overflow-y-auto').first();
    await scrollContainer.evaluate((el) => {
      el.scrollTop = 0;
    });
    const scrollInfo = await scrollContainer.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(scrollInfo.scrollHeight).toBeGreaterThan(scrollInfo.clientHeight);

    await pgDialog.getByRole('button', { name: 'Test Database Connection' }).click();
    const statusBanner = pgDialog.getByRole('status');
    await expect(statusBanner).toBeVisible();

    await expect
      .poll(async () => {
        const containerBox = await scrollContainer.boundingBox();
        const bannerBox = await statusBanner.boundingBox();
        if (!containerBox || !bannerBox) return false;
        return (
          bannerBox.y >= containerBox.y - 2 &&
          bannerBox.y + bannerBox.height <= containerBox.y + containerBox.height + 2
        );
      })
      .toBe(true);

    expect(errors).toEqual([]);
  });
});
