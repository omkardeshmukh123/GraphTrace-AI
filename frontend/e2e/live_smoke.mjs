import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const [base, executable, directory] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/);
const browser = await chromium.launch({ headless: true, executablePath: executable });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const wait = async (check) => {
    await page.waitForFunction(check, undefined, { timeout: 25000 });
  };
  const go = path => page.goto(new URL(path, base).href);
  await go('projects');
  const openUpload = () => page.getByRole('button', { name: 'Upload Project', exact: true }).click();
  const closeUpload = () => page.getByRole('button', { name: 'Close upload dialog' }).click();
  const analyze = () => page.getByRole('button', { name: 'Analyze Repository' }).click();
  await openUpload();
  await page.route('**/api/analysis-jobs/*', route => route.fulfill({status: 503,
    contentType: 'application/json', body: '{"error":{"message":"Temporary review status failure"}}'}), {times: 1});
  await page.locator('[role=dialog] input[accept=".zip"]').setInputFiles(join(directory, 'cancel.zip'));
  await analyze();
  await page.getByRole('button', { name: 'Retry status' }).click();
  await wait(() => document.querySelector('[role=dialog] [role=status]')?.textContent.includes('parsing'));
  const cancelledId = await page.evaluate(() => sessionStorage.getItem('graphtrace.analysisJob'));
  await closeUpload();
  await go('projects');
  await openUpload();
  await wait(() => document.querySelector('[role=dialog] [role=status]')?.textContent.includes('parsing'));
  await page.getByRole('button', { name: 'Cancel analysis' }).click();
  await wait(() => sessionStorage.getItem('graphtrace.analysisJob') === null);
  const cancelled = await (await page.request.get(base + 'api/analysis-jobs/' + cancelledId)).json();
  assert.equal(cancelled.state, 'cancelled');
  await closeUpload();
  console.log('PASS live status retry, close, reload and cancellation');
  await page.getByRole('button', { name: 'Upload Project', exact: true }).click();
  await page.locator('[role=dialog] input[accept=".zip"]').setInputFiles(join(directory, 'sample.zip'));
  await page.locator('#upload-requirements').setInputFiles(join(directory, 'requirements.md'));
  await page.locator('#upload-mappings').setInputFiles(join(directory, 'mappings.json'));
  await page.getByRole('button', { name: 'Analyze Repository' }).click();
  await wait(() => /^\/projects\/[^/]+$/.test(location.pathname) && !document.querySelector('[role=dialog]'));
  const projectPath = new URL(page.url()).pathname;
  const summary = await (await page.request.get(base + 'api' + projectPath)).json();
  console.log('PASS live ZIP upload with sidecars');
  for (const [suffix, expected] of [
    ['', summary.name], ['/architecture', 'Architecture'], ['/graph', 'Knowledge graph'],
    ['/traceability', 'REQ-001'], ['/dependencies', 'Dependencies'], ['/tests', 'test_auth_service_successful_login'],
    ['/documentation', 'Documentation'], ['/ask', 'AI assistant'], ['/editor', 'Analyze Impact'],
    ['/change-impact', 'Change Impact'],
  ]) {
    await go(projectPath + suffix);
    try {
      await page.locator('main').first().getByText(expected, { exact: false }).filter({visible: true}).first().waitFor({ timeout: 15000 });
    } catch (error) {
      console.log('Route failed: ' + suffix, (await page.locator('body').innerText()).slice(0, 900));
      throw error;
    }
    assert.equal(await page.getByText('This page could not load', { exact: true }).count(), 0, suffix);
    console.log('PASS live route ' + (suffix || '/'));
  }
  await go(projectPath + '/documentation');
  await page.locator('#document-entity option').filter({ hasText: 'REQ-001' }).first().waitFor({ state: 'attached' });
  const requirement = await page.locator('#document-entity option').filter({ hasText: 'REQ-001' }).first().getAttribute('value');
  await page.locator('#document-entity').selectOption(requirement);
  await page.locator('#document-search').fill('implementation login');
  await page.locator('.docs-results').getByText('Login implementation').waitFor();
  const matches = await page.locator('.docs-results').innerText();
  assert.doesNotMatch(matches, /inventory|order service|repository lookup/i);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log('PASS live scoped documentation and mobile width');
  await page.setViewportSize({ width: 1440, height: 900 });
  const disposable = 'm4-review-delete';
  const imported = await page.request.post(base + 'api/projects/import', {data: {
    project_id: disposable, nodes: [{id: disposable, type: 'PROJECT', name: 'M4 deletion fixture'}], relationships: [],
  }});
  assert.ok(imported.ok());
  await page.evaluate(async id => {
    const {saveRetainedSource} = await import('/src/sourceStore.ts');
    const {saveProjectDrafts} = await import('/src/draftStore.ts');
    await saveRetainedSource({projectId: id, sourceLabel: 'fixture', storedAt: '',
      files: {'app.py': 'pass'}, binaryPaths: [], truncatedCount: 0});
    saveProjectDrafts(id, {'app.py': {path: 'app.py', original: 'pass', draft: 'pass # edited',
      lastAnalyzed: null, snapshotVersion: 'test', updatedAt: 0, isFixture: false}});
    sessionStorage.setItem('graphtrace.ask.v1:' + id, '[]');
  }, disposable);
  await go('projects');
  const card = page.locator('article').filter({hasText: 'M4 deletion fixture'});
  await card.getByLabel('Actions for M4 deletion fixture').click();
  page.once('dialog', dialog => dialog.accept());
  await card.getByRole('button', {name: 'Delete project'}).click();
  await card.waitFor({state: 'detached'});
  assert.equal((await page.request.get(base + 'api/projects/' + disposable)).status(), 404);
  await go('projects');
  const retained = await page.evaluate(async id => {
    const {loadRetainedSource} = await import('/src/sourceStore.ts');
    const {loadProjectDrafts} = await import('/src/draftStore.ts');
    return {source: await loadRetainedSource(id), drafts: loadProjectDrafts(id), chat: sessionStorage.getItem('graphtrace.ask.v1:' + id)};
  }, disposable);
  assert.deepEqual(retained, {source: null, drafts: {}, chat: null});
  console.log('PASS live deletion removes project-scoped retained browser source, drafts and chat');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
