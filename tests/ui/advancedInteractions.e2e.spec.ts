import { test, expect } from '@playwright/test';
import { createEmbeddedConnection } from './helpers';

test.describe('Advanced UI Interactions Regression (Remaining ~20%)', () => {
  test('submits Add Row, deletes rows via menu and toolbar, tests header menus, Foreign Keys tab, and multi-page pagination', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'CRUD Grid SQLite');

    // 1. Multi-page Prev/Next pagination in SQL Console using recursive CTE (15 rows, page size 10)
    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await sqlInput.fill(
      'WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 15) SELECT x AS seq FROM cnt;'
    );
    await page.getByRole('button', { name: 'Execute SQL Query' }).click();
    await expect(page.locator('table tbody tr').first()).toBeVisible();

    const pageSizeSelect = page.locator('select').last();
    await pageSizeSelect.selectOption('10');
    await expect(page.locator('table tbody tr')).toHaveCount(10);

    await page.getByRole('button', { name: /Next Page/i }).click();
    await expect(page.locator('table tbody tr')).toHaveCount(5);

    await page.getByRole('button', { name: /Previous Page|Prev/i }).click();
    await expect(page.locator('table tbody tr')).toHaveCount(10);

    // Column header right-click menu
    await page.locator('table thead th').nth(1).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /Sort .* Descending/i })).toBeVisible();
    await page.getByRole('menuitem', { name: /Sort .* Descending/i }).click();
    await expect(page.locator('table tbody tr').first().locator('td').nth(1)).toContainText('15');

    // 2. Open reviews table -> Add Row -> Copy Row JSON/SQL -> Delete Row via menu & toolbar
    await page.getByText('CRUD Grid SQLite').first().click();
    await page.getByText('reviews', { exact: true }).first().click();
    const rows = page.locator('table tbody tr');
    await expect(rows.first()).toBeVisible();
    const initialCount = await rows.count();

    await page.getByRole('button', { name: 'Add Row' }).click();
    await expect(page.getByText(/Add New Row/i)).toBeVisible();
    const modalInputs = page.locator('div.fixed input[type="text"]');
    await modalInputs.nth(0).fill('999');
    await modalInputs.nth(1).fill('1');
    await modalInputs.nth(2).fill('1');
    await modalInputs.nth(3).fill('5');
    await modalInputs.nth(4).fill('Added via Playwright');
    await modalInputs.nth(5).fill('2026-05-01 12:00:00');
    await page.getByRole('button', { name: /Insert Row|Save Row|Add Row/i }).last().click();
    await expect(rows).toHaveCount(initialCount + 1);

    // Right-click row -> Copy Row as JSON, then Delete Row
    await rows.last().locator('td').nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Copy Row as JSON/i }).click();
    await expect(page.getByText(/Copied row as JSON/i)).toBeVisible();

    await rows.last().locator('td').nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Delete Row/i }).click();
    await expect(rows).toHaveCount(initialCount);

    // Select last row and delete via toolbar Delete button
    await rows.last().click();
    await page.getByRole('button', { name: 'Delete Row' }).click();
    await expect(rows).toHaveCount(initialCount - 1);

    // 3. Foreign Keys tab on orders table
    await page.getByText('orders', { exact: true }).first().click();
    await page.getByRole('button', { name: /Foreign Keys/i }).click();
    await expect(page.getByText(/customers|customer_id/i).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('exercises password toggle, Copy URI, badge color picker, Edit Columns modal, Truncate Table, and Collapse All', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');

    // 1. PostgreSQL dialog: Show/Hide Password, Copy URI, Badge Color Picker
    await page.getByRole('button', { name: 'New Database Connection' }).click();
    await page.getByRole('dialog', { name: 'Create New Database Connection' }).getByText('PostgreSQL', { exact: true }).click();

    const pgDialog = page.getByRole('dialog', { name: 'Configure PostgreSQL' });
    const pwInput = pgDialog.getByRole('textbox', { name: 'Password' });
    await pwInput.fill('Secret123!');
    await expect(pwInput).toHaveAttribute('type', 'password');
    await pgDialog.getByRole('button', { name: 'Show password' }).click();
    await expect(pwInput).toHaveAttribute('type', 'text');

    await pgDialog.getByRole('button', { name: 'Copy full connection URI' }).click();
    await pgDialog.getByRole('button', { name: 'Choose connection badge color' }).click();
    await pgDialog.getByRole('button', { name: 'Cancel' }).click();

    // 2. Edit Columns modal, Truncate Table (+ confirm), and Collapse All
    await createEmbeddedConnection(page, 'SQLite', 'Modal Nav SQLite');
    await page.getByText('Modal Nav SQLite').first().click();

    await page.getByRole('button', { name: 'Edit columns in reviews' }).click({ force: true });
    await expect(page.getByRole('heading', { name: /Edit Table Structure: reviews/i })).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    await page.getByText('reviews', { exact: true }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Truncate Table/i }).click();
    await expect(page.getByText(/Truncate Table/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Truncate|Confirm/i }).last().click();

    await page.getByRole('button', { name: 'Collapse All' }).click();
    await expect(page.getByText('reviews', { exact: true })).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('exercises F5 execution shortcut, New/Close SQL tabs, Query Output Log panel, Command Palette, and ER Diagram', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await createEmbeddedConnection(page, 'SQLite', 'Chrome Shortcuts SQLite');

    // 1. Execute query via F5 keyboard shortcut
    const sqlInput = page.getByRole('textbox', { name: 'SQL Editor' });
    await sqlInput.fill('SELECT 42 AS answer;');
    await sqlInput.focus();
    await page.keyboard.press('F5');
    await expect(page.locator('table thead')).toContainText('answer');

    // 2. Open Query Output Log panel via Toggle Terminal Panel
    await page.getByRole('button', { name: 'Toggle Terminal Panel' }).click();
    await expect(page.getByText(/Executed: "SELECT 42/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Toggle Terminal Panel' }).click();

    // 3. New SQL Tab (+) and close it
    await page.getByRole('button', { name: 'New SQL Tab' }).click();
    await expect(page.getByText('Script-2.sql')).toBeVisible();
    await page.getByRole('button', { name: 'Close Script-2.sql' }).click();
    await expect(page.getByText('Script-2.sql')).toHaveCount(0);

    // 4. Command Palette via Ctrl+P
    await page.keyboard.press('Control+p');
    await expect(page.getByPlaceholder(/Type a command|Search commands/i)).toBeVisible();
    await page.keyboard.press('Escape');

    // 5. Horizontal splitter drag & Stop button idle state
    const stopBtn = page.getByRole('button', { name: 'Stop Running Query' });
    await expect(stopBtn).toBeDisabled();

    const splitter = page.getByRole('separator', { name: 'Resize SQL editor and results pane' });
    const beforeBox = await splitter.boundingBox();
    expect(beforeBox).toBeTruthy();
    await page.mouse.move(beforeBox!.x + beforeBox!.width / 2, beforeBox!.y + beforeBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(beforeBox!.x + beforeBox!.width / 2, beforeBox!.y + 60);
    await page.mouse.up();
    const afterBox = await splitter.boundingBox();
    expect(afterBox!.y).toBeGreaterThan(beforeBox!.y);

    // 6. ER Diagram viewer + table node interaction
    await page.getByRole('button', { name: 'Open ER Diagram' }).click();
    await expect(page.getByText('customers').first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
