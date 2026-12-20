import { expect, Page } from '@playwright/test';

export async function createEmbeddedConnection(
  page: Page,
  engine: 'SQLite' | 'DuckDB',
  name: string
): Promise<void> {
  await page.getByRole('button', { name: 'New Database Connection' }).click();
  const pickerDialog = page.getByRole('dialog', { name: 'Create New Database Connection' });
  await expect(pickerDialog).toBeVisible();
  await pickerDialog.getByText(engine, { exact: true }).click();

  const configDialog = page.getByRole('dialog', { name: `Configure ${engine}` });
  await expect(configDialog).toBeVisible();
  await configDialog.getByRole('textbox', { name: 'Connection Name' }).fill(name);
  await configDialog.getByRole('button', { name: 'Connect and Save Database' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
}

export async function expandConnectionToSchema(
  page: Page,
  connName: string,
  schemaName = 'main'
): Promise<void> {
  await page.getByText(connName).first().click();
  const schemaRow = page.getByText(schemaName, { exact: true }).first();
  await expect(schemaRow).toBeVisible();
  await schemaRow.click();
}

export async function expandConnectionToTables(
  page: Page,
  connName: string,
  schemaName = 'main'
): Promise<void> {
  await expandConnectionToSchema(page, connName, schemaName);
  const tablesRow = page.getByText('Tables', { exact: true }).first();
  await expect(tablesRow).toBeVisible();
  await tablesRow.click();
}
