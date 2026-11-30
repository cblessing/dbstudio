import { test, expect } from '@playwright/test';
import { createEmbeddedConnection } from './helpers';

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

  test('supports Data Grid Cell Inspector, Add Row modal, and page size switching', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Grid Mutation SQLite');

    // Open customers table via View Data
    await page.getByText('Grid Mutation SQLite').first().click();
    await page.getByText('customers', { exact: true }).first().click();
    await expect(page.locator('table tbody tr').first()).toBeVisible();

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

    // Open Add Row modal and close cleanly
    await page.getByRole('button', { name: 'Add Row' }).click();
    await expect(page.getByText(/Add New Row/i)).toBeVisible();
    await page.getByRole('button', { name: /Cancel/i }).click();

    expect(errors).toEqual([]);
  });
});
