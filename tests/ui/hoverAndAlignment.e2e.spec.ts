import { test, expect } from '@playwright/test';
import { createEmbeddedConnection, expandConnectionToTables } from './helpers';

test.describe('Hover Visibility, Alignment, Context Menu Dismissal & Grid Interactions', () => {
  test('aligns status dots across embedded and network connections and hides row actions until hover', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Align SQLite');

    // Import one disconnected network profile (PG) and one network profile we reconnect (MySQL)
    const importPayload = JSON.stringify({
      version: 1,
      connections: [
        { name: 'Align PG', type: 'postgres', host: '127.0.0.1', port: 5432, database: 'dbstudio', username: 'postgres', ssl: false },
        { name: 'Align MySQL', type: 'mysql', host: '127.0.0.1', port: 3306, database: 'dbstudio', username: 'root', ssl: false },
      ],
    });
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'align-conns.json',
      mimeType: 'application/json',
      buffer: Buffer.from(importPayload, 'utf8'),
    });

    // Reconnect MySQL via right-click context menu (standalone mode succeeds without RPC)
    await page.getByText('Align MySQL').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Connect', exact: true }).click();
    await expect(page.getByLabel(/Align MySQL status: Connected/i)).toBeVisible();

    // Move mouse away so no row is hovered
    await page.mouse.move(5, 5);

    const sqliteDot = await page.getByLabel(/Align SQLite status: Connected/i).boundingBox();
    const pgDot = await page.getByLabel(/Align PG status: Disconnected/i).boundingBox();
    const mysqlDot = await page.getByLabel(/Align MySQL status: Connected/i).boundingBox();
    expect(sqliteDot).not.toBeNull();
    expect(pgDot).not.toBeNull();
    expect(mysqlDot).not.toBeNull();
    expect(Math.abs(sqliteDot!.x - pgDot!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(sqliteDot!.x - mysqlDot!.x)).toBeLessThanOrEqual(1);

    // Every hover action wrapper must be hidden (opacity 0) when unhovered
    await expect(page.getByRole('button', { name: 'Connect Align PG' }).locator('..')).toHaveCSS('opacity', '0');
    await expect(page.getByRole('button', { name: 'Disconnect Align SQLite' }).locator('..')).toHaveCSS('opacity', '0');
    await expect(page.getByRole('button', { name: 'Open SQL Console for Align SQLite' }).locator('..')).toHaveCSS('opacity', '0');
    await expect(page.getByRole('button', { name: 'Refresh Schema for Align MySQL' }).locator('..')).toHaveCSS('opacity', '0');
    await expect(page.getByRole('button', { name: 'Remove Connection Align SQLite' }).locator('..')).toHaveCSS('opacity', '0');

    // Hover SQLite row -> buttons appear; clicking Open SQL Console does NOT toggle expansion
    const sqliteLabel = page.getByText('Align SQLite').first();
    const sqliteSchemaRow = sqliteLabel.locator('..').locator('..').locator('..').getByText('main', { exact: true });
    await expect(sqliteSchemaRow).toBeHidden();
    await sqliteLabel.hover();
    await expect(page.getByRole('button', { name: 'Disconnect Align SQLite' }).locator('..')).toHaveCSS('opacity', '1');
    await expect(page.getByRole('button', { name: 'Open SQL Console for Align SQLite' }).locator('..')).toHaveCSS('opacity', '1');
    await expect(page.getByRole('button', { name: 'Remove Connection Align SQLite' }).locator('..')).toHaveCSS('opacity', '1');

    const tabsBefore = await page.getByRole('button', { name: /Close /i }).count();
    await page.getByRole('button', { name: 'Open SQL Console for Align SQLite' }).click();
    await expect(sqliteSchemaRow).toBeHidden();
    const tabsAfter = await page.getByRole('button', { name: /Close /i }).count();
    expect(tabsAfter).toBeGreaterThanOrEqual(tabsBefore);

    // Clicking Disconnect via hover icon then moving mouse away (without clicking elsewhere) hides Connect immediately
    await sqliteLabel.hover();
    await page.getByRole('button', { name: 'Disconnect Align SQLite' }).click();
    await page.mouse.move(5, 5);
    await expect(page.getByRole('button', { name: 'Connect Align SQLite' }).locator('..')).toHaveCSS('opacity', '0');

    expect(errors).toEqual([]);
  });

  test('exercises hover buttons and right-click menus on schemas, object groups, tables, columns, and views', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Hover Tree SQLite');

    // Expand connection -> main -> Tables
    await expandConnectionToTables(page, 'Hover Tree SQLite');
    await page.mouse.move(5, 5);

    // Schema row hover buttons hidden until hover, then reveal & open ER Diagram
    const schemaRow = page.getByText('main', { exact: true }).first();
    const schemaConsoleBtn = page.getByRole('button', { name: 'Open SQL Console for main' }).first();
    const schemaErdBtn = page.getByRole('button', { name: 'Open ER Diagram for main' }).first();
    await expect(schemaConsoleBtn.locator('..')).toHaveCSS('opacity', '0');
    await schemaRow.hover();
    await expect(schemaConsoleBtn.locator('..')).toHaveCSS('opacity', '1');
    await expect(schemaErdBtn.locator('..')).toHaveCSS('opacity', '1');
    await schemaErdBtn.click();
    await expect(page.getByRole('button', { name: 'Reset Layout' })).toBeVisible();

    // Right-click schema row -> verify key menu items
    await schemaRow.click({ button: 'right' });
    const schemaMenu = page.getByRole('menu');
    await expect(schemaMenu.getByRole('menuitem', { name: /Open SQL Console/i })).toBeVisible();
    await expect(schemaMenu.getByRole('menuitem', { name: /View Schema ER Diagram/i })).toBeVisible();
    await expect(schemaMenu.getByRole('menuitem', { name: /Create New Table/i })).toBeVisible();
    await page.keyboard.press('Escape');

    // Object group row (Tables) hover button hidden until hover
    await page.mouse.move(5, 5);
    const tablesGroup = page.getByText('Tables', { exact: true }).first();
    const createTableBtn = page.getByRole('button', { name: 'Create New Table' }).first();
    await expect(createTableBtn.locator('..')).toHaveCSS('opacity', '0');
    await tablesGroup.hover();
    await expect(createTableBtn.locator('..')).toHaveCSS('opacity', '1');
    await tablesGroup.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /Create New Table/i })).toBeVisible();
    await page.keyboard.press('Escape');

    // Table row hover Edit button hidden until hover, then opens Edit Columns modal
    await page.mouse.move(5, 5);
    const customersRow = page.getByText('customers', { exact: true }).first();
    const editColsBtn = page.getByRole('button', { name: 'Edit columns in customers' }).first();
    await expect(editColsBtn.locator('..')).toHaveCSS('opacity', '0');
    await customersRow.hover();
    await expect(editColsBtn.locator('..')).toHaveCSS('opacity', '1');
    await editColsBtn.click();
    await expect(page.getByRole('heading', { name: /Edit Table|Edit Columns/i }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    // Column row right-click -> Group by email opens SQL Console with GROUP BY
    await customersRow.click();
    const emailCol = page.getByText('email', { exact: true }).first();
    await expect(emailCol).toBeVisible();
    await emailCol.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Group by email/i }).click();
    await expect(page.getByRole('textbox', { name: 'SQL Editor' })).toHaveValue(/GROUP BY\s+`?email`?/i);

    // View row hover play button hidden until hover, then loads view SELECT query
    await page.getByText('Views', { exact: true }).first().click();
    await page.mouse.move(5, 5);
    const firstView = page.locator('[title*="double-click to query view"]').first();
    const queryViewBtn = firstView.getByRole('button', { name: /Query view /i });
    await expect(queryViewBtn).toHaveCSS('opacity', '0');
    await firstView.hover();
    await expect(queryViewBtn).toHaveCSS('opacity', '1');
    await queryViewBtn.click();
    await expect(page.getByRole('textbox', { name: 'SQL Editor' })).toHaveValue(/SELECT/i);

    expect(errors).toEqual([]);
  });

  test('dismisses context menus on outside click, window blur, and Escape', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Menu Dismiss SQLite');

    const connLabel = page.getByText('Menu Dismiss SQLite').first();
    const menu = page.getByRole('menu');

    // Outside click dismisses menu
    await connLabel.click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.getByRole('textbox', { name: 'SQL Editor' }).click();
    await expect(menu).toBeHidden();

    // Window blur dismisses menu
    await connLabel.click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(menu).toBeHidden();

    // Escape dismisses menu
    await connLabel.click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('exercises Data Grid Edit Cell button, Tab navigation, Cancel discard, and splitter reset', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Grid Interact SQLite');

    await expandConnectionToTables(page, 'Grid Interact SQLite');
    await page.getByText('customers', { exact: true }).first().dblclick();

    const saveBtn = page.getByRole('button', { name: 'Save Changes' });
    const cancelBtn = page.getByRole('button', { name: 'Cancel Changes' });
    const editBtn = page.getByRole('button', { name: 'Edit Cell' });
    const addBtn = page.getByRole('button', { name: 'Add Row' });
    const dupBtn = page.getByRole('button', { name: 'Duplicate Row' });
    const delBtn = page.getByRole('button', { name: 'Delete Row' });

    // All action buttons disabled before selecting a cell
    await expect(saveBtn).toBeDisabled();
    await expect(cancelBtn).toBeDisabled();
    await expect(editBtn).toBeDisabled();
    await expect(addBtn).toBeDisabled();
    await expect(dupBtn).toBeDisabled();
    await expect(delBtn).toBeDisabled();

    // Select a data cell -> row actions enable, Save/Cancel remain disabled
    const firstNameCell = page.locator('table tbody tr').first().locator('td').nth(2);
    await firstNameCell.click();
    await expect(editBtn).toBeEnabled();
    await expect(addBtn).toBeEnabled();
    await expect(dupBtn).toBeEnabled();
    await expect(delBtn).toBeEnabled();
    await expect(saveBtn).toBeDisabled();
    await expect(cancelBtn).toBeDisabled();

    // Edit Cell button -> type new value -> press Tab -> Save/Cancel enable -> Cancel discards
    await editBtn.click();
    const activeInput = page.locator('table tbody input').first();
    await activeInput.fill('EditedByPlaywright');
    await activeInput.press('Tab');
    await expect(saveBtn).toBeEnabled();
    await expect(cancelBtn).toBeEnabled();
    await cancelBtn.click();
    await expect(saveBtn).toBeDisabled();
    await expect(cancelBtn).toBeDisabled();

    // Switch back to SQL tab and double-click the editor/results splitter
    await page.getByText('Script-1.sql', { exact: true }).first().click();
    await page.getByRole('separator', { name: 'Resize SQL editor and results pane' }).dblclick();

    expect(errors).toEqual([]);
  });

  test('persists expanded/collapsed connection state across reloads without auto-expanding first connection', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__VSCODE_INITIAL_CONNECTIONS__ = [
        {
          id: 'persist_c1',
          name: 'First SQLite',
          type: 'sqlite',
          host: 'localhost',
          port: 0,
          database: 'main',
          username: '',
          ssl: false,
          colorBadge: '#007acc',
          status: 'connected',
          schemas: [{ name: 'main', tables: [], views: [], procedures: [] }],
        },
        {
          id: 'persist_c2',
          name: 'Second PG',
          type: 'postgres',
          host: '127.0.0.1',
          port: 5432,
          database: 'dbstudio',
          username: 'postgres',
          ssl: false,
          colorBadge: '#336791',
          status: 'connected',
          schemas: [{ name: 'public', tables: [], views: [], procedures: [] }],
        },
      ];
    });

    await page.goto('/');

    // Neither connection auto-expands on clean load
    await expect(page.getByText('main', { exact: true })).toHaveCount(0);
    await expect(page.getByText('public', { exact: true })).toHaveCount(0);

    // Expand only the second connection, then reload
    await page.getByText('Second PG').first().click();
    await expect(page.getByText('public', { exact: true })).toBeVisible();
    await expect(page.getByText('main', { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(page.getByText('public', { exact: true })).toBeVisible();
    await expect(page.getByText('main', { exact: true })).toHaveCount(0);

    // Collapse the second connection, then reload -> stays collapsed
    await page.getByText('Second PG').first().click();
    await expect(page.getByText('public', { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(page.getByText('main', { exact: true })).toHaveCount(0);
    await expect(page.getByText('public', { exact: true })).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('starts never-expanded sections collapsed, preserves child state on normal collapse, resets on Collapse All, and supports Alt+Click recursion', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Tree Std SQLite');

    const connLabel = page.getByText('Tree Std SQLite').first();
    const schemaRow = page.getByText('main', { exact: true }).first();
    const tablesRow = page.getByText('Tables', { exact: true }).first();
    const viewsRow = page.getByText('Views', { exact: true }).first();
    const customersRow = page.getByText('customers', { exact: true }).first();
    const emailCol = page.getByText('email', { exact: true }).first();

    // 1. Never-expanded connection starts collapsed; expanding one level at a time starts children collapsed
    await expect(schemaRow).toHaveCount(0);
    await connLabel.click();
    await expect(schemaRow).toBeVisible();
    await expect(tablesRow).toHaveCount(0);

    await schemaRow.click();
    await expect(tablesRow).toBeVisible();
    await expect(customersRow).toHaveCount(0);

    await tablesRow.click();
    await expect(customersRow).toBeVisible();

    // 2. Normal collapse & re-expand of parent connection preserves expanded child state
    await connLabel.click();
    await expect(schemaRow).toHaveCount(0);
    await connLabel.click();
    await expect(schemaRow).toBeVisible();
    await expect(tablesRow).toBeVisible();
    await expect(customersRow).toBeVisible();

    // 3. Collapse All resets all descendant states so re-expanding starts fresh & collapsed
    await page.getByRole('button', { name: 'Collapse All' }).click();
    await expect(schemaRow).toHaveCount(0);
    await connLabel.click();
    await expect(schemaRow).toBeVisible();
    await expect(tablesRow).toHaveCount(0);
    await connLabel.click();
    await expect(schemaRow).toHaveCount(0);

    // 4. Alt+Click on collapsed connection recursively expands connection -> schema -> groups -> tables/columns
    await connLabel.click({ modifiers: ['Alt'] });
    await expect(schemaRow).toBeVisible();
    await expect(tablesRow).toBeVisible();
    await expect(viewsRow).toBeVisible();
    await expect(customersRow).toBeVisible();
    await expect(emailCol).toBeVisible();

    // Alt+Click again recursively collapses everything so a normal click afterward shows main collapsed
    await connLabel.click({ modifiers: ['Alt'] });
    await expect(schemaRow).toHaveCount(0);
    await connLabel.click();
    await expect(schemaRow).toBeVisible();
    await expect(tablesRow).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
