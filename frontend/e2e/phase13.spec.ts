import { expect, test } from '@playwright/test';

const SCREENSHOTS_DIR = '/Users/shrikant/.gemini/antigravity/brain/9a6241d9-f87b-47f9-a8db-cbacb4a7eb0d/screenshots';

test.describe('Phase 13: Semantic AST, Before/After Graph & Responsive Validation', () => {
  test('Code Editor semantic AST diff -> Change Impact Before/After Split -> Reset to Original', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/ecommerce-platform/editor');

    await expect(page.locator('.ide-shell')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 15000 });

    // Edit file in Monaco to add a new Python function at top-level
    const viewLines = page.locator('.monaco-editor .view-lines').first();
    await viewLines.click();
    await page.waitForTimeout(250);
    await page.keyboard.press('Meta+ArrowUp').catch(() => {});
    await page.keyboard.insertText('def validate_fraud_score(amount):\n    return amount < 10000\n\n');

    // Verify Semantic AST Diff detects the added Python function
    await expect(page.getByText('Semantic AST Diff (Python Structural AST)')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('validate_fraud_score').first()).toBeVisible({ timeout: 10000 });

    await page.screenshot({ path: `${SCREENSHOTS_DIR}/15_code_editor.png`, fullPage: false });

    // Compare Changes diff screenshot
    await page.getByRole('tab', { name: /Compare Changes/ }).click();
    await expect(page.locator('.monaco-diff-editor')).toBeVisible({ timeout: 10000 });
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/16_code_diff.png`, fullPage: false });

    // Navigate to Change Impact
    await page.getByRole('button', { name: 'Analyze Impact' }).first().click();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/change-impact/);
    await expect(page.getByRole('heading', { name: 'Change Impact' })).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/17_change_impact.png`, fullPage: false });

    // Switch to Before / After Split comparison mode
    await page.getByLabel('Graph comparison mode').selectOption('split');
    await expect(page.getByText('Before (Original Graph)')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('After (Modified Draft Diff Overlay)')).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/18_before_after_graph.png`, fullPage: false });

    // Reset to Original restores original graph and clears drafts
    await page.getByRole('button', { name: 'Reset to Original' }).click();
    await expect(page.getByRole('button', { name: 'Reset to Original' })).toHaveCount(0);
  });

  test('Project isolation: non-sample project never loads sample-source files', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/projects/demo/editor');
    await expect(page.locator('.ide-shell')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Demo Source Fixture')).toHaveCount(0);
  });

  test('Responsive layout check at 375, 390, 768, 1024, 1440, 1920 has no horizontal overflow', async ({ page }) => {
    const viewports = [
      { width: 375, height: 812 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto('/projects/ecommerce-platform/editor');
      await expect(page.locator('.ide-shell')).toBeVisible({ timeout: 15000 });
      const editorOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(editorOverflow, `Editor overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(2);
      if (vp.width === 390) {
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/19_mobile_editor.png`, fullPage: false });
      }

      await page.goto('/projects/ecommerce-platform/change-impact');
      await expect(page.getByRole('heading', { name: 'Change Impact' })).toBeVisible({ timeout: 15000 });
      const impactOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(impactOverflow, `Impact overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(2);
      if (vp.width === 390) {
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/20_mobile_impact.png`, fullPage: false });
      }
    }
  });
});
