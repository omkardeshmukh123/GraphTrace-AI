import { expect, test } from '@playwright/test';

const SCREENSHOTS_DIR = '/Users/shrikant/.gemini/antigravity/brain/9a6241d9-f87b-47f9-a8db-cbacb4a7eb0d/screenshots';

test.describe('Phase 15: Product Design, Single-Nav Architecture & Visual Regression', () => {
  test('Homepage has single header, single brand, interactive real-data graph & smooth transition', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Single header & single brand in header on LandingLayout
    await expect(page.locator('header')).toHaveCount(1);
    await expect(page.locator('header .gt-brand-mark')).toHaveCount(1);
    await expect(page.locator('aside.rail')).toHaveCount(0);

    // Interactive sample repository graph hero
    await expect(page.locator('svg.alpine-hero-svg circle').first()).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/01_landing.png`, fullPage: false });

    // Hover over a node to verify contextual tooltip
    await page.locator('g.alpine-hero-node').nth(1).hover();
    await expect(page.locator('.alpine-hero-tooltip')).toBeVisible();

    // Clicking primary CTA transitions cleanly into WorkspaceLayout
    await page.getByRole('button', { name: /Explore sample project/i }).first().click();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/graph/);
    await expect(page.locator('header.topbar')).toHaveCount(1);
    await expect(page.locator('aside.rail')).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('Knowledge Graph bottom 3-column dock has zero overlap and single header', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/ecommerce-platform/graph');
    await expect(page.locator('header.topbar')).toHaveCount(1);
    await expect(page.locator('.v2-legend')).toBeVisible();
    await expect(page.locator('.nexus-search-dock')).toBeVisible();
    await expect(page.locator('.v2-zoom-pill')).toBeVisible();

    const boxes = await page.evaluate(() => {
      const leg = document.querySelector('.v2-legend')?.getBoundingClientRect();
      const search = document.querySelector('.nexus-search-dock')?.getBoundingClientRect();
      const zoom = document.querySelector('.v2-zoom-pill')?.getBoundingClientRect();
      return { leg, search, zoom };
    });

    expect(boxes.leg && boxes.search && boxes.zoom).toBeTruthy();
    if (boxes.leg && boxes.search && boxes.zoom) {
      expect(boxes.leg.right).toBeLessThanOrEqual(boxes.search.left + 2);
      expect(boxes.search.right).toBeLessThanOrEqual(boxes.zoom.left + 2);
    }
  });

  test('All 12 major pages render with consistent theme, single header, and capture screenshots', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });

    const routes: Array<[string, string]> = [
      ['/projects', '29_projects.png'],
      ['/projects/ecommerce-platform', '02_dashboard.png'],
      ['/projects/ecommerce-platform/graph', '21_layout_radial.png'],
      ['/projects/ecommerce-platform/editor', '15_code_editor.png'],
      ['/projects/ecommerce-platform/architecture', '09_architecture.png'],
      ['/projects/ecommerce-platform/dependencies', '26_dependencies.png'],
      ['/projects/ecommerce-platform/change-impact', '17_change_impact.png'],
      ['/projects/ecommerce-platform/traceability', '10_traceability.png'],
      ['/projects/ecommerce-platform/tests', '27_tests.png'],
      ['/projects/ecommerce-platform/documentation', '28_documentation.png'],
      ['/projects/ecommerce-platform/ask', '11_ai_assistant.png'],
    ];

    for (const [route, file] of routes) {
      await page.goto(route);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'chatgpt');
      await expect(page.locator('header.topbar')).toHaveCount(1);
      if (route.endsWith('/editor')) {
        await expect(page.locator('.ide-shell')).toBeVisible({ timeout: 15000 });
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Overflow on ${route}`).toBeLessThanOrEqual(2);
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${SCREENSHOTS_DIR}/${file}`, fullPage: false });
    }
    expect(errors).toEqual([]);
  });

  test('Responsive viewport sweep (375, 390, 768, 1024, 1366, 1440, 1920) has zero overflow', async ({ page }) => {
    const viewports = [
      { width: 375, height: 812 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1366, height: 768 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto('/');
      await expect(page.locator('header')).toHaveCount(1);
      const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(homeOverflow, `Home overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(2);

      await page.goto('/projects/ecommerce-platform/graph');
      await expect(page.locator('header.topbar')).toHaveCount(1);
      const graphOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(graphOverflow, `Graph overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(2);
    }
  });
});
