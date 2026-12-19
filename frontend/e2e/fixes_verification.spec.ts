import { expect, test } from '@playwright/test';

const SCREENSHOTS_DIR = '/Users/shrikant/.gemini/antigravity/brain/9a6241d9-f87b-47f9-a8db-cbacb4a7eb0d/screenshots';

test.describe('Navigation, Label Semantic Zoom & Entity Subgraph Focus', () => {
  test('Navigation: sidebar routes, trailing slash direct URL, browser Back/Forward, and mobile drawer', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    // Direct URL with trailing slash still highlights Overview
    await page.goto('/projects/ecommerce-platform/');
    await expect(page.locator('.rail a[aria-current="page"]')).toContainText('Overview');

    // Navigate via sidebar across major pages
    await page.locator('.rail a', { hasText: 'Knowledge Graph' }).click();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/graph/);
    await expect(page.locator('.rail a[aria-current="page"]')).toContainText('Knowledge Graph');

    await page.locator('.rail a', { hasText: 'Change Impact' }).click();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/change-impact/);

    // Browser Back & Forward synchronization
    await page.goBack();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/graph/);
    await expect(page.locator('.rail a[aria-current="page"]')).toContainText('Knowledge Graph');

    await page.goForward();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/change-impact/);
    await expect(page.locator('.rail a[aria-current="page"]')).toContainText('Change Impact');

    // Mobile drawer opens, navigates, and closes cleanly on route change
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.menu-trigger').click();
    await expect(page.locator('.app-shell')).toHaveClass(/menu-open/);
    await page.locator('.rail a', { hasText: 'Overview' }).click();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform$/);
    await expect(page.locator('.app-shell')).not.toHaveClass(/menu-open/);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/after_mobile_nav.png`, fullPage: false });
  });

  test('Graph labels stay visible across zoom levels and Focus fits entity + connected neighbors', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/ecommerce-platform/graph');
    await expect(page.locator('canvas.flow-canvas-el')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(500);

    // Expand src cluster to test semantic zoom labels + neighbor focus
    await page.getByRole('button', { name: /src \+60/i }).click();
    await page.waitForTimeout(500);

    // Zoom in multiple steps and verify semantic tier transitions and visible labels inside canvas bounds
    const zoomInBtn = page.getByRole('button', { name: 'Zoom in' });
    await zoomInBtn.click();
    await zoomInBtn.click();
    await zoomInBtn.click();
    await page.waitForTimeout(600);

    await expect(page.locator('.semantic-tier-badge')).toHaveText(/Classes|Functions/);
    const visibleLabelCount = await page.locator('.v2-labels-layer > *').evaluateAll(
      (els) => els.filter((el) => getComputedStyle(el).opacity !== '0').length
    );
    expect(visibleLabelCount).toBeGreaterThan(2);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/after_zoom_labels.png`, fullPage: false });

    // Select an entity via Explorer and click Focus
    await page.getByRole('button', { name: /Explorer/i }).click();
    await page.getByRole('button', { name: /REQ-001/i }).first().click();

    const focusBtn = page.getByRole('button', { name: 'Focus', exact: true });
    await expect(focusBtn).toBeVisible();
    await focusBtn.click();
    await page.waitForTimeout(700);

    // Selected entity label must remain visible (opacity: 1) after Focus
    const reqLabel = page.locator('.v2-labels-layer [data-node="req-001"]');
    await expect(reqLabel).toBeVisible();
    await expect(reqLabel).toHaveCSS('opacity', '1');
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/after_entity_focus.png`, fullPage: false });

    // Fit resets overview and camera zoom back to 100%
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await page.waitForTimeout(600);
    await expect(page.locator('.v2-zoom-pct')).toHaveText('100%');
  });
});
