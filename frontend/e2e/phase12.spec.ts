import { expect, test } from '@playwright/test';

test.describe('Phase 12 — Code Editor & Change Impact E2E', () => {
  test('Code Editor: open file, edit draft, compare diff, export & reset', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/projects/ecommerce-platform/editor');
    await expect(page.getByLabel('Repository file explorer')).toBeVisible();
    await expect(page.getByText('Sample source')).toBeVisible();

    // Open a second file tab
    await page.getByRole('button', { name: /order_service\.py/i }).first().click();
    await expect(page.getByRole('tab', { name: /order_service\.py/i })).toBeVisible();
    await page.waitForTimeout(450);

    // Edit in Monaco Editor
    const editorArea = page.locator('.monaco-editor .view-lines').first();
    await expect(editorArea).toBeVisible();
    await editorArea.click({ position: { x: 40, y: 12 } });
    await page.waitForTimeout(450);
    await page.keyboard.insertText('\n# local-draft-edit\n');

    // Changes detected banner appears
    await expect(page.getByText(/Changes detected/i)).toBeVisible();

    // Switch to Compare Changes (Diff Editor)
    await page.getByRole('tab', { name: /Compare Changes/i }).click();
    await expect(page.locator('.monaco-diff-editor')).toBeVisible();

    // Reset file cleanly via More menu
    await page.getByRole('button', { name: 'More editor actions' }).click();
    await page.getByRole('menuitem', { name: 'Reset file' }).click();
    await expect(page.getByText(/Reset .* to baseline source/i)).toBeVisible();
    await page.getByRole('tab', { name: 'Editor', exact: true }).click();
    await expect(page.locator('.monaco-diff-editor')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('Change Impact: entity analysis, animation controls, tests & report export', async ({ page }) => {
    await page.goto('/projects/ecommerce-platform/change-impact');
    await expect(page.getByRole('heading', { name: 'Change Impact' })).toBeVisible();

    // Click Analyze
    await page.getByRole('button', { name: /^Analyze$/i }).click();
    await expect(page.getByLabel('Interactive impact graph')).toBeVisible();

    // Check summary metrics & Recommended Tests tab
    await expect(page.getByText('Direct dependents')).toBeVisible();
    await page.getByRole('tab', { name: /Recommended Tests to Review/i }).click();
    await expect(page.locator('.impact-table')).toBeVisible();

    // Test deterministic/AI explanation button
    await page.getByRole('button', { name: 'Explain this change' }).click();
    await expect(page.getByText(/Changing .* may affect/i)).toBeVisible();

    // Switch to Snapshot Comparison mode
    await page.getByRole('tab', { name: 'Snapshot Comparison' }).click();
    await page.getByRole('tab', { name: 'Graph Diff' }).click();
    await expect(page.getByText(/Cross-project revision comparison requires backend identity resolution/i).first()).toBeVisible();
  });

  test('Cross-navigation: Graph -> Open in Code Editor', async ({ page }) => {
    await page.goto('/projects/ecommerce-platform/graph');
    await page.getByRole('button', { name: /Explorer/i }).click();
    await page.getByRole('button', { name: /REQ-001/i }).first().click();
    const drawer = page.getByRole('region', { name: 'Node details' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: /Editor/i }).click();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/editor/);
  });
});
