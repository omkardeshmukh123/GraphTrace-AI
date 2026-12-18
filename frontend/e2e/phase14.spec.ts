import { expect, test } from '@playwright/test';

const SCREENSHOTS_DIR = '/Users/shrikant/.gemini/antigravity/brain/9a6241d9-f87b-47f9-a8db-cbacb4a7eb0d/screenshots';

test.describe('Phase 14: Nexus OS Graph, Bastion Dashboard & Theme System', () => {
  test('Bastion Dashboard renders KPI strip, circular gauges, heatmap & captures screenshot', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/ecommerce-platform');

    await expect(page.getByText('Coverage & Verification Ratios')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Repository Topology')).toBeVisible();
    await expect(page.getByText(/Relationship Heatmap/i)).toBeVisible();
    await page.waitForTimeout(450);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/02_dashboard.png`, fullPage: false });
    expect(errors).toEqual([]);
  });

  test('Knowledge Graph: Radial, Orbit, Hex, Force layouts + Control Panel + Floating AI Search + Theme Switch', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/ecommerce-platform/graph');

    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(600);

    // Open Nexus OS Right-Side Control Panel
    await page.getByRole('button', { name: /Controls/i }).click();
    await expect(page.getByLabel('Graph control panel')).toBeVisible();

    // Test all 4 signature layouts and capture screenshots
    for (const [mode, file] of [
      ['Radial', '21_layout_radial.png'],
      ['Orbit', '22_layout_orbit.png'],
      ['Hex', '23_layout_hex.png'],
      ['Force', '24_layout_force.png'],
    ] as const) {
      await page.getByLabel('Graph control panel').getByRole('button', { name: mode, exact: true }).click();
      await page.waitForTimeout(950);
      await page.screenshot({ path: `${SCREENSHOTS_DIR}/${file}`, fullPage: false });
    }

    // Switch Theme via Theme Selector and verify data-theme attribute updates
    await page.getByLabel('Theme selector').selectOption('cyber-blue');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'cyber-blue');
    await page.getByLabel('Theme selector').selectOption('emerald-midnight');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'emerald-midnight');

    // Use Floating Search & AI Investigation Bar
    const searchInput = page.getByLabel('Find a function or ask about your repository');
    await searchInput.fill('Payment');
    await page.getByRole('button', { name: 'Investigate' }).click();
    await expect(page.getByText(/Matched \d+ entity/)).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(450);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/25_graph_search_highlight.png`, fullPage: false });

    await page.getByRole('button', { name: 'Clear results' }).click();
    await expect(page.getByRole('button', { name: 'Clear results' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('Capture Alpine screenshots of Landing and all major workspace pages', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /See how your software connects/i })).toBeVisible();
    await page.waitForTimeout(450);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/01_landing.png`, fullPage: false });

    for (const [route, file] of [
      ['/projects/ecommerce-platform/architecture', '09_architecture.png'],
      ['/projects/ecommerce-platform/traceability', '10_traceability.png'],
      ['/projects/ecommerce-platform/ask', '11_ai_assistant.png'],
      ['/projects/ecommerce-platform/dependencies', '26_dependencies.png'],
      ['/projects/ecommerce-platform/tests', '27_tests.png'],
      ['/projects/ecommerce-platform/documentation', '28_documentation.png'],
    ] as const) {
      await page.goto(route);
      await page.waitForTimeout(550);
      await page.screenshot({ path: `${SCREENSHOTS_DIR}/${file}`, fullPage: false });
    }
    expect(errors).toEqual([]);
  });
});
