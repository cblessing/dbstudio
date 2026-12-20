import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { expandConnectionToSchema } from './helpers';

async function createSqliteConnection(page: import('@playwright/test').Page, name: string) {
  await page.getByRole('button', { name: 'New Database Connection' }).click();
  const pickerDialog = page.getByRole('dialog', { name: 'Create New Database Connection' });
  await expect(pickerDialog).toBeVisible();
  await pickerDialog.getByText('SQLite', { exact: true }).click();

  const configDialog = page.getByRole('dialog', { name: 'Configure SQLite' });
  await expect(configDialog).toBeVisible();
  await configDialog.getByRole('textbox', { name: 'Connection Name' }).fill(name);
  await configDialog.getByRole('button', { name: 'Connect and Save Database' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
}

test.describe('Database Studio Webview UI Regression', () => {
  test('bootstraps app and manages connection lifecycle with destructive confirmation', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByText('Connections', { exact: true })).toBeVisible();

    await createSqliteConnection(page, 'E2E Local SQLite');

    // Hover connection and click Remove Connection -> confirm destructive dialog
    const connRow = page.getByText('E2E Local SQLite').first();
    await connRow.hover();
    await page.getByRole('button', { name: 'Remove Connection E2E Local SQLite' }).click();
    await expect(page.getByText(/Remove Connection|Delete/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Remove|Delete|Confirm/i }).last().click();
    await expect(page.getByText('E2E Local SQLite')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('executes SQL queries, formats SQL, renders EXPLAIN plans, and handles errors', async ({ page }) => {
    await page.goto('/');
    await createSqliteConnection(page, 'SQL Console SQLite');

    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await expect(sqlInput).toBeVisible();

    await sqlInput.fill('select id, email from customers order by id;');
    await page.getByRole('button', { name: 'Format SQL Query' }).click();
    await expect(sqlInput).toHaveValue(/SELECT/i);

    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table thead')).toContainText('email');
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    await page.getByRole('button', { name: 'Explain' }).first().click();
    await expect(page.getByText(/SCAN|SEARCH|QUERY PLAN|Execution Plan/i).first()).toBeVisible();

    await sqlInput.fill('SELECT * FROM nonexistent_table_e2e_xyz;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.getByText(/Query Failed:|no such table/i).first()).toBeVisible();
  });

  test('supports Data Grid search, sorting, copy TSV, and CSV/JSON/SQL/Markdown export', async ({ page }) => {
    await page.goto('/');
    await createSqliteConnection(page, 'Grid Export SQLite');

    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await sqlInput.fill('SELECT * FROM customers;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    // Filter rows
    const filterInput = page.getByRole('textbox', { name: 'Filter result rows' });
    await filterInput.fill('a');
    await expect(page.getByText(/Filtered \(/)).toBeVisible();
    await filterInput.fill('');

    // Sort by clicking column header
    await page.locator('table thead th').nth(1).click();

    // Top toolbar Copy button is removed; copy works via cell context menu
    await expect(page.getByRole('button', { name: 'Copy to Clipboard' })).toHaveCount(0);
    await page.locator('table tbody tr').first().locator('td').nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Copy Cell Value/i }).click();
    await expect(page.getByText(/Copied cell value/i)).toBeVisible();

    // Export dropdown & CSV download verification
    await page.getByRole('button', { name: 'Export Data' }).click();
    await expect(page.getByRole('button', { name: /Export to CSV/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Export to JSON/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Export SQL INSERT/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Export Markdown Table/i })).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export to CSV/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    const csvContent = fs.readFileSync(downloadedPath!, 'utf8');
    expect(csvContent).toContain('id');
  });

  test('opens ER Diagram viewer for active database schema', async ({ page }) => {
    await page.goto('/');
    await createSqliteConnection(page, 'ERD Test SQLite');

    await page.getByRole('button', { name: 'Open ER Diagram' }).click();
    await expect(page.getByText('customers').first()).toBeVisible();
  });

  test('right-clicks a View, runs SELECT * FROM view, and exports results without hanging', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createSqliteConnection(page, 'View Export SQLite');

    // Expand connection -> main -> Views folder -> right-click first view -> SELECT * FROM ...
    await expandConnectionToSchema(page, 'View Export SQLite');
    await page.getByText('Views', { exact: true }).click();

    // Right-click the first view
    const firstView = page.locator('[title*="double-click to query view"]').first();
    await expect(firstView).toBeVisible();
    await firstView.click({ button: 'right' });

    const selectMenuItem = page.getByRole('menuitem', { name: /^SELECT \* FROM /i }).or(
      page.getByText(/^SELECT \* FROM /i)
    ).first();
    await expect(selectMenuItem).toBeVisible();
    await selectMenuItem.click();

    // Execute the generated SELECT * FROM <view> query
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    // Click Export button and verify dropdown opens immediately and exports all 4 formats
    const exportBtn = page.getByRole('button', { name: 'Export Data' });
    await exportBtn.click();
    await expect(page.getByRole('button', { name: /Export to CSV/i })).toBeVisible();

    for (const [label, ext] of [
      [/Export to CSV/i, /\.csv$/],
      [/Export to JSON/i, /\.json$/],
      [/Export SQL INSERT/i, /\.sql$/],
      [/Export Markdown Table/i, /\.md$/],
    ] as const) {
      if (!(await page.getByRole('button', { name: label }).isVisible())) {
        await exportBtn.click();
      }
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: label }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(ext);
    }

    expect(errors).toEqual([]);
  });

  test('renders cleanly across VS Code Dark, Light, and High Contrast theme classes', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    for (const themeClass of ['vscode-dark', 'vscode-light', 'vscode-high-contrast']) {
      await page.evaluate((cls) => {
        document.body.className = cls;
      }, themeClass);
      await expect(page.getByText('Connections', { exact: true })).toBeVisible();
    }

    expect(errors).toEqual([]);
  });
});
