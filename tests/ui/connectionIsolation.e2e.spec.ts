import { test, expect } from '@playwright/test';
import { createEmbeddedConnection, expandConnectionToTables } from './helpers';

test.describe('Cross-Connection Isolation Regression', () => {
  test('clears stale SQL Console results when switching active connection dropdown', async ({ page }) => {
    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Iso Conn One');
    await createEmbeddedConnection(page, 'DuckDB', 'Iso Conn Two');

    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await sqlInput.fill('SELECT * FROM customers;');
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    // Switch connection dropdown to the other connection -> stale results must be cleared
    const connSelect = page.getByRole('combobox', { name: 'Select Database Connection' });
    const currentVal = await connSelect.inputValue();
    const options = await connSelect.locator('option').evaluateAll((els) =>
      els.map((el) => (el as HTMLOptionElement).value)
    );
    const otherVal = options.find((v) => v !== currentVal)!;
    await connSelect.selectOption(otherVal);

    await expect(page.locator('table tbody tr')).toHaveCount(0);
    await expect(page.getByText('Execute a query to view results.')).toBeVisible();
  });

  test('scopes Edit Columns schema updates strictly to the edited connection', async ({ page }) => {
    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Schema Iso A');
    await createEmbeddedConnection(page, 'SQLite', 'Schema Iso B');

    // Expand Schema Iso A and open Edit Columns on reviews
    await expandConnectionToTables(page, 'Schema Iso A');
    await page.getByRole('button', { name: 'Edit columns in reviews' }).first().click({ force: true });
    await expect(page.getByRole('heading', { name: /Edit Table Structure: reviews/i })).toBeVisible();

    // Add a new column unique to Schema Iso A
    await page.getByPlaceholder('e.g. phone, status, age').fill('iso_a_only_col');
    await page.getByRole('button', { name: /Add Column/i }).click();
    await expect(page.getByText(/iso_a_only_col/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    // Open reviews on Schema Iso B -> Columns tab must NOT contain iso_a_only_col
    await expandConnectionToTables(page, 'Schema Iso B');
    await page.getByText('reviews', { exact: true }).first().dblclick();
    await page.getByRole('button', { name: /^Columns \(/ }).click();
    await expect(page.getByText('iso_a_only_col')).toHaveCount(0);
  });

  test('isolates Truncate Table and data mutations between two embedded SQLite connections', async ({ page }) => {
    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Data Iso One');
    await createEmbeddedConnection(page, 'SQLite', 'Data Iso Two');

    // Collapse all, then expand ONLY Data Iso One and Truncate its reviews table (while Data Iso Two is active)
    await page.getByRole('button', { name: 'Collapse All' }).click();
    await expandConnectionToTables(page, 'Data Iso One');
    await page.getByText('reviews', { exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Truncate Table/i }).click();
    await page.getByRole('button', { name: /Truncate|Confirm/i }).last().click();

    // Collapse all, then expand ONLY Data Iso Two and open its reviews table -> rows must still be intact
    await page.getByRole('button', { name: 'Collapse All' }).click();
    await expandConnectionToTables(page, 'Data Iso Two');
    await page.getByText('reviews', { exact: true }).dblclick();
    await expect(page.locator('table tbody tr').first()).toBeVisible();
  });
});
