import { expect, test } from '@playwright/test';

const SCREENSHOTS_DIR = '/Users/shrikant/.gemini/antigravity/brain/9a6241d9-f87b-47f9-a8db-cbacb4a7eb0d/screenshots';

test.describe('Phase 16: Product Website, Living Clusters & Professional Code Editor', () => {
  test('Homepage vertical scroll, pipeline, live graph section, code demo, trace, FAQ & sticky nav', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: /See how your software connects/i })).toBeVisible();
    await expect(page.getByText('Software grows. Understanding gets harder.')).toBeVisible();
    await expect(page.getByText('From repository to understanding.')).toBeVisible();

    // Scroll to Section 04 Interactive Knowledge Graph & switch layout
    await page.locator('#graph-demo').scrollIntoViewIfNeeded();
    await expect(page.locator('#graph-demo canvas.flow-canvas-el')).toBeVisible({ timeout: 15000 });
    await page.locator('#graph-demo').getByRole('button', { name: 'Orbit', exact: true }).click();
    await page.waitForTimeout(450);
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/30_home_sections.png`, fullPage: false });

    // Test FAQ accordion
    const faqBtn = page.getByRole('button', { name: /Can I edit source code safely/i });
    await faqBtn.scrollIntoViewIfNeeded();
    await faqBtn.click();
    await expect(page.getByText(/project-scoped browser drafts/i)).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Code Editor structured Symbol Explorer tabs, More menu & Sample source badge', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/ecommerce-platform/editor');

    await expect(page.locator('.ide-shell')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Sample source')).toBeVisible();
    await expect(page.getByText('Saved locally')).toBeVisible();

    // Structured Symbol Explorer tabs
    await expect(page.getByRole('tab', { name: 'Symbols' })).toBeVisible();
    await page.getByRole('tab', { name: 'Relationships' }).click();
    await expect(page.getByText(/Linked Summary/i)).toBeVisible();
    await page.getByRole('tab', { name: 'Impact' }).click();
    await expect(page.getByRole('button', { name: 'Analyze impact' }).last()).toBeVisible();
    await page.getByRole('tab', { name: 'Symbols' }).click();
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/15_code_editor.png`, fullPage: false });
  });
});

test.describe('Phase 16 Walkthrough Video Recording', () => {
  test('Record 8-step product walkthrough', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: {
        dir: '/Users/shrikant/.gemini/antigravity/brain/9a6241d9-f87b-47f9-a8db-cbacb4a7eb0d/scratch/walkthrough_video',
        size: { width: 1280, height: 720 },
      },
    });
    const page = await context.newPage();
    await page.goto('/');
    await page.waitForTimeout(500);

    // 1. Homepage scrolling & interactive graph section
    await page.locator('#graph-demo').scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await page.locator('#graph-demo').getByRole('button', { name: 'Orbit', exact: true }).click();
    await page.waitForTimeout(600);

    // 2. Homepage -> Workspace transition
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: /Explore sample project/i }).first().click();
    await expect(page).toHaveURL(/\/projects\/ecommerce-platform\/graph/);
    await page.waitForTimeout(700);

    // 3. Graph cluster expansion
    await page.getByRole('button', { name: /Requirements \+8/i }).click();
    await page.waitForTimeout(700);

    // 4. Function/Entity selection via Explorer -> Code Editor
    await page.getByRole('button', { name: /Explorer/i }).click();
    await page.getByRole('button', { name: /REQ-001/i }).first().click();
    await page.waitForTimeout(500);
    await page.goto('/projects/ecommerce-platform/editor');
    await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(600);

    // 5. Change Impact analysis
    await page.goto('/projects/ecommerce-platform/change-impact');
    await expect(page.getByRole('heading', { name: 'Change Impact' })).toBeVisible();
    await page.getByRole('button', { name: /^Analyze$/i }).click();
    await page.waitForTimeout(900);
    await context.close();
  });
});
