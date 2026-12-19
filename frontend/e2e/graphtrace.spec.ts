import { expect, test } from '@playwright/test';

test.describe('GraphTrace Studio E2E Suite', () => {
  test('homepage and sample project loading', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /See how your software connects/i })).toBeVisible();
    await page.getByRole('button', { name: /View projects/i }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByText('CloudScale E-Commerce Platform', { exact: true })).toBeVisible();
    await expect(page.getByText('Authentication demo')).toBeVisible();
  });

  test('graph rendering, collapsed stats, cluster expand/collapse, layout & filters', async ({ page }) => {
    await page.goto('/projects/ecommerce-platform/graph');
    await expect(page.getByText(/144 entities · 9 collapsed groups/)).toBeVisible();
    await expect(page.getByLabel('Graph minimap')).toBeVisible();

    // Expand Requirements cluster
    await page.getByRole('button', { name: /Requirements \+8/i }).click();
    await expect(page.getByText(/144 entities · 8 expanded · 8 collapsed/)).toBeVisible();

    // Collapse it back
    await page.getByRole('button', { name: /Requirements 8/i }).click();
    await expect(page.getByText(/144 entities · 9 collapsed groups/)).toBeVisible();

    // Switch layouts
    const layoutSelect = page.getByLabel('Graph layout');
    await layoutSelect.selectOption('Orbit');
    await layoutSelect.selectOption('Layers');
    await layoutSelect.selectOption('Clustered');

    // Open Filters popover
    await page.getByRole('button', { name: /Filters/i }).click();
    await expect(page.getByRole('dialog', { name: 'Graph filters' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('repository explorer, 5-tab node inspection, history & traversal', async ({ page }) => {
    await page.goto('/projects/ecommerce-platform/graph');
    await page.getByRole('button', { name: /Explorer/i }).click();
    await expect(page.getByLabel('Synchronized repository explorer')).toBeVisible();

    // Select REQ-001 from repo tree
    await page.getByRole('button', { name: /REQ-001/i }).first().click();
    const drawer = page.getByRole('region', { name: 'Node details' });
    await expect(drawer).toBeVisible();

    // Switch across all 5 tabs
    await drawer.getByRole('tab', { name: 'Source code' }).click();
    await drawer.getByRole('tab', { name: /Deps/i }).click();
    await drawer.getByRole('tab', { name: 'Impact' }).click();
    await expect(drawer.getByText(/What could be affected if I change this\?/i)).toBeVisible();
    await drawer.getByRole('tab', { name: 'Evidence' }).click();

    // Select a second requirement to test graph history Back button
    await page.getByRole('button', { name: /REQ-002/i }).first().click();
    const backBtn = page.getByRole('button', { name: /^Back$/i });
    await expect(backBtn).toBeVisible();
    await backBtn.click();
    await expect(drawer.getByRole('heading', { name: /REQ-001/i })).toBeVisible();

    // Start Path trace to REQ-002
    await drawer.getByRole('button', { name: /^Path$/i }).click();
    await expect(page.getByText(/Click any target entity on the graph/i)).toBeVisible();
  });

  test('command palette & guided presentation mode', async ({ page }) => {
    await page.goto('/projects/ecommerce-platform/graph');

    // Command palette
    await page.getByRole('button', { name: 'Open command palette' }).click();
    const paletteInput = page.getByLabel('Command palette search');
    await expect(paletteInput).toBeVisible();
    await page.waitForTimeout(300);
    await paletteInput.fill('Stripe');
    await expect(page.getByRole('option', { name: /StripeClient/i }).first()).toBeVisible({ timeout: 10000 });
    await page.keyboard.press('Escape');

    // Guided presentation mode
    await page.getByRole('button', { name: /Demo/i }).click();
    const demoDock = page.getByRole('region', { name: 'Guided presentation mode' });
    await expect(demoDock).toBeVisible();
    await demoDock.getByRole('button', { name: 'Next' }).click();
    await expect(demoDock.getByText(/Step 2 \/ 7/)).toBeVisible();
    await demoDock.getByRole('button', { name: 'Exit' }).click();
    await expect(demoDock).toBeHidden();
  });

  test('mobile responsiveness has zero horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(homeOverflow).toBe(false);

    await page.goto('/projects/ecommerce-platform/graph');
    await expect(page.getByText(/144 entities/)).toBeVisible();
    const graphOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(graphOverflow).toBe(false);
  });
});
