import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { createEmbeddedConnection, expandConnectionToTables } from './helpers';

test.describe('SQL Console & Data Grid Interactions Regression', () => {
  test('supports Execute Selection, autocomplete popup, and connection switching', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Conn Alpha');
    await createEmbeddedConnection(page, 'DuckDB', 'Conn Beta');

    // Switch active connection in SQL Console dropdown
    const connSelect = page.getByRole('combobox', { name: 'Select Database Connection' });
    await expect(connSelect).toBeVisible();
    await connSelect.selectOption({ index: 0 });

    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });

    // Autocomplete test: type "SELECT * FROM cust" and trigger Ctrl+Space -> accept "customers"
    await sqlInput.fill('SELECT * FROM cust');
    await sqlInput.focus();
    await page.keyboard.press('Control+Space');
    const listbox = page.getByRole('listbox', { name: 'SQL Code Completions' });
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText('customers');
    await page.keyboard.press('Tab');
    await expect(sqlInput).toHaveValue(/SELECT \* FROM customers/i);

    // Execute Selection: put 2 queries, select only the second one, verify only its column returns
    const twoQueries = 'SELECT 111 AS first_col;\nSELECT 222 AS second_col;';
    await sqlInput.fill(twoQueries);
    const secondStart = twoQueries.indexOf('SELECT 222');
    await sqlInput.evaluate(
      (el: HTMLTextAreaElement, start: number) => {
        el.focus();
        el.setSelectionRange(start, el.value.length);
      },
      secondStart
    );
    // Trigger selection change event
    await sqlInput.dispatchEvent('select');

    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table thead')).toContainText('second_col');
    await expect(page.locator('table thead')).not.toContainText('first_col');

    expect(errors).toEqual([]);
  });

  test('supports Data Grid Cell Inspector, bottom Add Row staging, Cancel discard, and page size switching', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Grid Mutation SQLite');

    // Open customers table via double-click
    await expandConnectionToTables(page, 'Grid Mutation SQLite');
    await page.getByText('customers', { exact: true }).first().dblclick();
    const rows = page.locator('table tbody tr');
    await expect(rows.first()).toBeVisible();
    const initialCount = await rows.count();

    // Top toolbar should not have Copy button
    await expect(page.getByRole('button', { name: 'Copy to Clipboard' })).toHaveCount(0);

    // Bottom bar buttons start disabled by default before selecting a cell
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cancel Changes' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Edit Cell' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Add Row' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Duplicate Row' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Delete Row' })).toBeDisabled();

    // Open Cell Inspector modal via Inspect cell value button
    const inspectBtn = page.getByRole('button', { name: 'Inspect cell value' }).first();
    await inspectBtn.click({ force: true });
    await expect(page.getByText(/Cell Inspector|Cell Value/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Close/i }).last().click();

    // Change page size selector (e.g., to 10)
    const pageSizeSelect = page.locator('select').last();
    if (await pageSizeSelect.isVisible()) {
      await pageSizeSelect.selectOption('10');
    }

    // Select a cell -> enables row actions; Add Row stages a row with auto-increment & enables Save/Cancel
    await rows.first().locator('td').nth(2).click();
    await expect(page.getByRole('button', { name: 'Edit Cell' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Add Row' })).toBeEnabled();
    await page.getByRole('button', { name: 'Add Row' }).click();
    await expect(rows).toHaveCount(initialCount + 1);
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Cancel Changes' })).toBeEnabled();

    // Cancel discards staged row and disables Save/Cancel
    await page.getByRole('button', { name: 'Cancel Changes' }).click();
    await expect(rows).toHaveCount(initialCount);
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled();

    expect(errors).toEqual([]);
  });

  test('keeps non-editable SQL Console query results read-only and enables staged editing on single-table SELECT', async ({ page }) => {
    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Console Staged SQLite');

    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });

    // Non-editable query (JOIN / aggregate) keeps bottom edit controls disabled even after selecting a cell
    await sqlInput.fill('SELECT c.id, COUNT(o.id) AS total FROM customers c JOIN orders o ON c.id = o.customer_id GROUP BY c.id;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table tbody tr').first()).toBeVisible();
    const joinCell = page.locator('table tbody tr').first().locator('td').nth(1);
    await joinCell.click();
    await expect(page.getByRole('button', { name: 'Edit Cell' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Add Row' })).toBeDisabled();
    await joinCell.dblclick();
    await expect(joinCell.locator('input')).toHaveCount(0);
    await joinCell.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /Edit Cell/i })).toHaveCount(0);
    // Context menu should close automatically when window loses focus (e.g. clicking another VS Code panel)
    await expect(page.getByRole('menu', { name: 'Context Menu' })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.getByRole('menu', { name: 'Context Menu' })).toHaveCount(0);

    // Context menu should also close when focus moves to another element
    await joinCell.click({ button: 'right' });
    await expect(page.getByRole('menu', { name: 'Context Menu' })).toBeVisible();
    await sqlInput.focus();
    await expect(page.getByRole('menu', { name: 'Context Menu' })).toHaveCount(0);

    // Single-table SELECT in SQL Console enables DBeaver-style staged editing (bottom bar + right-click Edit Cell)
    await sqlInput.fill('SELECT * FROM reviews;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    const rows = page.locator('table tbody tr');
    await expect(rows.first()).toBeVisible();
    const firstCommentCell = rows.first().locator('td').nth(5);
    await firstCommentCell.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Edit Cell/i }).click();
    await expect(firstCommentCell.locator('input')).toBeVisible();
    // Pressing Escape cancels without staging
    await firstCommentCell.locator('input').fill('Should be discarded on Escape');
    await firstCommentCell.locator('input').press('Escape');
    await expect(firstCommentCell.locator('input')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled();

    // Clicking away (blur) stages the edited cell value and closes the input
    await firstCommentCell.click();
    await expect(page.getByRole('button', { name: 'Edit Cell' })).toBeEnabled();
    await page.getByRole('button', { name: 'Edit Cell' }).click();
    const cellInput = firstCommentCell.locator('input');
    await expect(cellInput).toBeVisible();
    await cellInput.fill('Edited in SQL Console');
    await rows.first().locator('td').nth(1).click();
    await expect(firstCommentCell.locator('input')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    await expect(rows.first().locator('td').nth(5)).toContainText('Edited in SQL Console');
  });

  test('stages inline cell edit and Duplicate Row then persists on Save in Table View Data', async ({ page }) => {
    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Editable Table SQLite');

    // Open reviews table in TableDetailsView via double-click
    await expandConnectionToTables(page, 'Editable Table SQLite');
    await page.getByText('reviews', { exact: true }).first().dblclick();
    const rows = page.locator('table tbody tr');
    await expect(rows.first()).toBeVisible();
    const initialRowCount = await rows.count();

    // Double-click edit on first row's comment column -> stages edit -> Save persists
    const firstCommentCell = rows.first().locator('td').nth(5);
    await firstCommentCell.dblclick();
    const cellInput = firstCommentCell.locator('input');
    await expect(cellInput).toBeVisible();
    await cellInput.fill('Updated via Playwright inline edit');
    await cellInput.press('Enter');
    await expect(rows.first().locator('td').nth(5)).toContainText('Updated via Playwright inline edit');
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();

    // Duplicate Row via bottom bar -> stages duplicate with incremented PK -> Save commits both
    await page.getByRole('button', { name: 'Duplicate Row' }).click();
    await expect(rows).toHaveCount(initialRowCount + 1);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    await expect(rows).toHaveCount(initialRowCount + 1);
    await expect(rows.first().locator('td').nth(5)).toContainText('Updated via Playwright inline edit');
  });

  test('replays injected __VSCODE_DDL_HISTORY__ before first SELECT in a fresh tab', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__VSCODE_DDL_HISTORY__ = [
        "UPDATE `customers` SET `first_name` = 'ReplayedFromHost' WHERE `id` = 1;",
      ];
    });

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Replayed SQLite');

    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await sqlInput.fill('SELECT id, first_name FROM customers WHERE id = 1;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table tbody tr').first()).toContainText('ReplayedFromHost');
  });

  test('supports saving and opening .sql files from the SQL Console toolbar', async ({ page }) => {
    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'SqlFile SQLite');

    const saveBtn = page.getByRole('button', { name: 'Save SQL File' });
    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });

    // Disabled when empty
    await sqlInput.fill('');
    await expect(saveBtn).toBeDisabled();

    // Enabled when non-empty and downloads a .sql file containing the query text
    const queryText = 'SELECT id, email FROM customers WHERE id = 1;';
    await sqlInput.fill(queryText);
    await expect(saveBtn).toBeEnabled();

    const downloadPromise = page.waitForEvent('download');
    await saveBtn.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.sql$/i);
    const savedPath = await download.path();
    expect(savedPath).toBeTruthy();
    expect(fs.readFileSync(savedPath!, 'utf8')).toBe(queryText);

    // Opening a .sql file loads its contents into the SQL Editor
    const loadedSql = 'SELECT name FROM products ORDER BY name;';
    await page.getByLabel('Open SQL file input').setInputFiles({
      name: 'products.sql',
      mimeType: 'application/sql',
      buffer: Buffer.from(loadedSql, 'utf8'),
    });
    await expect(sqlInput).toHaveValue(loadedSql);
  });
});
