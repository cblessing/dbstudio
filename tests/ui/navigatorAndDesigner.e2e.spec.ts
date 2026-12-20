import { test, expect } from '@playwright/test';
import { createEmbeddedConnection, expandConnectionToSchema, expandConnectionToTables } from './helpers';

test.describe('Database Navigator, Context Menus & Visual Table Designer Regression', () => {
  test('filters navigator objects, opens Table View Data tabs, and creates/drops a table via Table Designer', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Nav Designer SQLite');

    // Expand connection -> filter database objects
    await expandConnectionToTables(page, 'Nav Designer SQLite');
    const filterBox = page.getByRole('textbox', { name: 'Filter database objects' });
    await filterBox.fill('orders');
    await expect(page.getByText('orders', { exact: true }).first()).toBeVisible();
    await filterBox.fill('');

    // Single-clicking a table expands its columns inline without opening a Table Details tab (no SELECT *)
    await page.getByText('orders', { exact: true }).first().click();
    await expect(page.getByText('customer_id', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'orders' })).toHaveCount(0);

    // Open Visual Table Designer via Create New Table button
    await page.getByRole('button', { name: 'Create New Table' }).first().click();
    const createHeading = page.getByRole('heading', { name: /Create New Table/i }).first();
    await expect(createHeading).toBeVisible();

    const tableNameInput = page.locator('input[placeholder*="e.g." i]').first();
    await tableNameInput.fill('e2e_audit_log');
    await page.getByRole('button', { name: /Add Column/i }).click();
    await page.getByRole('button', { name: /Create Table/i }).last().click();

    await expect(page.getByText('e2e_audit_log', { exact: true }).first()).toBeVisible();

    // Right-click new table -> View Data -> inspect Data / Columns / Foreign Keys / DDL tabs
    await page.getByText('e2e_audit_log', { exact: true }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /View Data/i }).click();
    await expect(page.getByRole('heading', { name: 'e2e_audit_log' })).toBeVisible();
    await page.getByRole('button', { name: /Columns \(/i }).click();
    await expect(page.getByText('created_at').first()).toBeVisible();
    await page.getByRole('button', { name: 'DDL', exact: true }).click();
    await expect(page.getByText(/CREATE TABLE/i).first()).toBeVisible();

    // Right-click new table -> Drop Table -> confirm destructive dialog
    await page.getByText('e2e_audit_log', { exact: true }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Drop Table/i }).click();
    await expect(page.getByText(/Drop Table|cannot be undone/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Drop|Confirm/i }).last().click();
    await expect(page.getByText('e2e_audit_log', { exact: true })).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('opens View DDL and Create New View templates from Views context menu', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'View Menu SQLite');

    await expandConnectionToSchema(page, 'View Menu SQLite');
    await page.getByText('Views', { exact: true }).click();

    const firstView = page.locator('[title*="double-click to query view"]').first();
    await expect(firstView).toBeVisible();

    // Single-clicking a view must NOT auto-run a SELECT query
    await firstView.click();
    await expect(page.locator('table tbody tr')).toHaveCount(0);

    await firstView.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Edit View Definition/i }).click();

    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await expect(sqlInput).toHaveValue(/CREATE VIEW|SELECT/i);

    expect(errors).toEqual([]);
  });
});
