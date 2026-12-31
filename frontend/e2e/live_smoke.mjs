import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import JSZip from 'jszip';

const [base, executable, directory] = process.argv.slice(2);

async function verifyCitations(page, project, turn, label) {
  const numbered = turn.locator('.ask-citation');
  const ids = await numbered.evaluateAll(buttons => buttons.map(button => button.dataset.citation));
  const selected = turn.locator('.ask-drawer[open] article[data-selected=true]');
  const distinct = new Set(ids);
  assert.ok(distinct.size, label);
  let retained = 0;
  for (const id of distinct) {
    await numbered.nth(ids.indexOf(id)).press('Enter');
    await selected.waitFor({timeout:3000});
    assert.equal(await selected.getAttribute('data-source'),id);
    if (await verifySource(page, project, selected, id)) retained++;
    await page.keyboard.press('Escape');
    await selected.waitFor({state:'hidden'});
  }
  console.log('PASS ' + label + ': ' + distinct.size + ' distinct citations, ' + retained + ' source ranges');
  return retained;
}

async function verifySource(page, project, selected, id) {
    const path = '/projects/' + project;
    const snapshot = await page.request.get(base + 'api' + path + '/source/' + encodeURIComponent(id));
    assert.ok(snapshot.ok(), await snapshot.text());
    const stored = await snapshot.json();
    const editor = selected.getByRole('link',{name:'Open in editor'});
    if (stored.status === 'available') {
      assert.equal(await editor.count(),1);
      const link = new URL(await editor.getAttribute('href'),base);
      assert.equal(link.pathname,path + '/editor');
      assert.equal(link.searchParams.get('nodeId'),id);
      const first = Number(link.searchParams.get('line'));
      assert.ok(Number.isInteger(first) && first >= stored.line_start,id);
      // A handoff may occur beyond the short prefix retained on the graph node.
      const file = await (await page.request.get(base + 'api' + path + '/file',
        {params:{path:stored.path}})).json();
      assert.equal(file.status,'available',stored.path);
      const excerpt = await selected.locator('pre').textContent();
      const lines = file.text.split(/\r?\n/);
      const last = first + excerpt.split('\n').length - 1;
      assert.ok(excerpt.length && last <= lines.length && lines.slice(first-1,last).join('\n').startsWith(excerpt),
        stored.path + ':' + first + '-' + last);
      const range = stored.path + ':' + first + (last > first ? '\u2013' + last : '');
      assert.equal(await selected.locator(':scope > p').first().innerText(),range);
    } else {
      assert.equal(await editor.count(),0);
      assert.match(await selected.innerText(),/no .*excerpt|no source/i);
    }
    return stored.status === 'available';
}
async function checkPath(page, project, preview, trail) {
  const steps = preview.locator('li a[href*="/graph?"]');
  const stepsName = await steps.allInnerTexts();
  const ids = await steps.evaluateAll(links => links.map(link => new URL(link.href).searchParams.get('nodeId')));
  assert.ok(ids.length >= 3);
  for (const [index,id] of ids.entries()) {
    await steps.nth(index).click();
    await trail.waitFor({timeout:15000});
    assert.equal(new URL(page.url()).pathname,'/projects/' + project + '/graph');
    assert.equal(new URL(page.url()).searchParams.get('nodeId'),id);
    assert.equal(await trail.locator('[aria-current=step]').innerText(),stepsName[index]);
    await page.goBack();
    await preview.waitFor({timeout:15000});
  }
  console.log('PASS graph navigation for all ' + ids.length + ' steps');
}

assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/);
const browser = await chromium.launch({ headless: true, executablePath: executable });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => {
    console.error('Unhandled browser error at', new URL(page.url()).pathname, error.stack || error.message);
    errors.push(error.message);
  });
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
    ['/documentation', 'Documentation'], ['/ask', 'GraphTrace Assistant'], ['/editor', 'Analyze Impact'],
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
  const graph = await (await page.request.get(base + 'api' + projectPath + '/graph')).json();
  const login = graph.nodes.find(node => node.properties?.reference === 'src/auth_service.py::AuthService.login');
  assert.ok(login);
  const verifier = graph.nodes.find(node => node.properties?.reference === 'src/auth_service.py::AuthService.verify_password');
  assert.ok(verifier);
  assert.ok(graph.relationships.some(edge => edge.source === login.id && edge.target === verifier.id && edge.type === 'CALLS'));
  await go(projectPath + '/change-impact?mode=entity&entityId=' + verifier.id);
  const loginCaller = page.locator('.impact-table').getByRole('row').filter({hasText:'login'}).filter({hasText:'Evidence path'}).first();
  await loginCaller.waitFor();
  await loginCaller.getByText('Evidence path', {exact:true}).click();
  assert.match(await loginCaller.innerText(), /CALLS/);
  console.log('PASS live Python self-method caller impact and original CALLS evidence');
  await go(projectPath + '/graph?nodeId=' + login.id);
  await page.getByRole('button', { name: /Inspect node/ }).click();
  await page.getByRole('tab', { name: 'Source code' }).click();
  await page.getByRole('button', { name: 'Open in Code Editor' }).click();
  await wait(() => location.pathname.endsWith('/editor'));
  await page.locator('.ide-tab.active').getByText('auth_service.py').waitFor();
  await page.locator('.monaco-editor .view-lines').first().waitFor();
  await page.locator('.ide-statusbar').getByText(new RegExp('Ln ' + login.properties.line_start + ',')).waitFor();
  console.log('PASS source evidence opens auth_service.py in the editor');

  const projectId = projectPath.split('/').at(-1);
  await page.evaluate(async id => {
    const {loadRetainedSource} = await import('/src/sourceStore.ts');
    const {saveFileDraft} = await import('/src/draftStore.ts');
    const source = await loadRetainedSource(id);
    for (const path of ['src/auth_service.py', 'src/order_service.py']) {
      const original = source.files[path];
      saveFileDraft(id, {path, original, draft: path === 'src/auth_service.py' ? original.replace('Invalid credentials', 'Editor credentials') : original + '\n# review draft\n',
        lastAnalyzed: null, snapshotVersion: 'test', updatedAt: 0, isFixture: false});
    }
  }, projectId);
  await go(projectPath + '/editor');
  await page.locator('.ide-tab.active').getByText('auth_service.py').waitFor();
  await page.getByRole('button', {name:'Review Diff'}).click();
  await page.locator('.monaco-diff-editor').waitFor();
  await page.getByRole('button', {name:'Next change'}).click();
  // If the first click selects the initial hunk, the second advances to the next draft.
  if (!(await page.locator('.ide-tab.active').innerText()).includes('order_service.py')) {
    await page.getByRole('button', {name:'Next change'}).click();
  }
  await page.locator('.ide-tab.active').getByText('order_service.py').waitFor();
  await page.getByRole('button', {name:'Prev change'}).click();
  await page.locator('.ide-tab.active').getByText('auth_service.py').waitFor();
  await page.getByRole('button', {name:'Next change'}).click();
  await page.locator('.ide-tab.active').getByText('order_service.py').waitFor();
  await page.getByRole('button', {name:'Revert file'}).click();
  const remaining = await page.evaluate(async id => {
    const {loadProjectDrafts} = await import('/src/draftStore.ts');
    return Object.keys(loadProjectDrafts(id));
  }, projectId);
  assert.deepEqual(remaining, ['src/auth_service.py']);
  console.log('PASS draft reopen, cross-file diff navigation and targeted revert');

  await go(projectPath + '/change-impact?mode=editor');
  const draftChanges = page.getByRole('region', {name:'Backend draft changes'});
  await draftChanges.getByRole('row').filter({hasText:'src/auth_service.py::AuthService.login'}).waitFor();
  await page.getByText('Review priority', {exact:true}).waitFor();
  await draftChanges.getByRole('button', {name:'Create revised snapshot'}).click();
  await wait(() => location.pathname.endsWith('/change-impact') && new URLSearchParams(location.search).get('mode') === 'snapshot');
  const draftRevisionId = new URL(page.url()).pathname.split('/')[2];
  assert.notEqual(draftRevisionId, projectId);
  try {
    const revisedSource = await (await page.request.get(base + 'api/projects/' + draftRevisionId + '/file', {params:{path:'src/auth_service.py'}})).json();
    assert.equal(revisedSource.status, 'available');
    assert.match(revisedSource.text, /Editor credentials/);
    const oldSource = await (await page.request.get(base + 'api/projects/' + projectId + '/file', {params:{path:'src/auth_service.py'}})).json();
    assert.match(oldSource.text, /Invalid credentials/);
    await page.getByRole('region', {name:'Stored snapshot comparison'}).getByRole('row').filter({hasText:'src/auth_service.py::AuthService.login'}).waitFor();
    await go('/projects/' + draftRevisionId + '/editor?path=src%2Fauth_service.py&line=18');
    await page.getByText('Retained snapshot', {exact:true}).waitFor();
    await page.locator('.monaco-editor .view-lines').getByText('Editor credentials', {exact:false}).waitFor();
    console.log('PASS backend draft analysis, risk assessment, source-preserving revised snapshot and editor');
  } finally {
    assert.ok((await page.request.delete(base + 'api/projects/' + draftRevisionId)).ok());
  }

  await go(projectPath + '/ask');
  const mentionInput = page.locator('#evidence-question');
  await mentionInput.fill('Who calls @verify_pass');
  await page.getByRole('option',{name:/verify_password/}).first().waitFor({timeout:4000});
  await mentionInput.press('ArrowDown');
  await mentionInput.press('Enter');
  assert.match(await mentionInput.inputValue(), /@.*verify_password/);
  assert.equal(await page.locator('.ask-turn').count(),0);
  await page.route('**/api/projects/*/entities?*', route => route.fulfill({
    json:{entities:[], total:0, has_more:false},
  }), {times:1});
  await mentionInput.press('Enter');
  await page.getByRole('alert').filter({hasText:/no longer matches/}).waitFor({timeout:5000});
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  const callers = page.locator('.ask-turn').last().locator('.ask-evidence-group').filter({hasText:'Direct callers'});
  await callers.waitFor({state:'attached', timeout:30000});
  if (!(await callers.isVisible())) await page.locator('.ask-turn').last().getByText('Sources and graph details').click();
  await callers.waitFor();
  assert.match(await callers.innerText(), /login.*CALLS.*verify_password/);
  assert.match(await callers.innerText(), /auth_service.py:/);
  const callAnswer = page.locator('.ask-turn').last().locator('.ask-answer');
  assert.match(await callAnswer.innerText(), /Static call: .*login → .*verify_password/);
  assert.equal(await callAnswer.locator('.ask-citation').count(), 1);
  await page.getByRole('button',{name:'Show callees',exact:true}).click();
  assert.match(await mentionInput.inputValue(), /verify_password call\?/i);
  await mentionInput.fill('');
  assert.equal(await page.locator('.ask-identity span').innerText(), summary.name);
  const toolsRow = page.locator('.ask-turn').last().getByRole('group',{name:'Answer actions'});
  const actionRow = await toolsRow.getByRole('button').evaluateAll(buttons =>
    buttons.map(button => Math.round(button.getBoundingClientRect().top)));
  assert.ok(actionRow.length >= 6 && Math.max(...actionRow) - Math.min(...actionRow) < 3, JSON.stringify(actionRow));
  assert.equal(await page.locator('.ask-send').evaluate(element =>
    getComputedStyle(element).borderRadius), '50%');
  const palette = page.getByRole('button',{name:'Light reading mode'});
  await palette.click();
  assert.equal(await page.locator('.ask-workspace').evaluate(node => getComputedStyle(node).colorScheme), 'light');
  for (const [width, height] of [[1917,962],[1663,928],[1440,900],[390,844],[844,390]]) {
    await page.setViewportSize({width,height});
    if (width >= 1400) {
      const metrics = await page.evaluate(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const answer = bounds('.ask-reply-body');
        const composer = bounds('.ask-composer');
        const work = bounds('.ask-workspace');
        return {left:answer.left, width:answer.width, composerLeft:composer.left, composerWidth:composer.width,
          centerOffset:Math.abs(composer.left + composer.width/2 - work.left - work.width/2),
          height:composer.height, main:document.querySelector('.ask-transcript').clientHeight};
      });
      assert.ok(metrics.centerOffset <= 2 && Math.abs(metrics.width - metrics.composerWidth) < 3 &&
        metrics.width >= 736 && metrics.width <= 865 && metrics.height < 132 && metrics.main > height*.62, JSON.stringify(metrics));
      console.log('PASS desktop assistant geometry', width, JSON.stringify(metrics));
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
      document.documentElement.scrollHeight <= innerHeight + 1 &&
      document.querySelector('.ask-transcript').clientHeight > 0 &&
      document.querySelector('.ask-send').getBoundingClientRect().bottom <= innerHeight + 1), String(width));
  }
  await page.setViewportSize({width:1440,height:900});
  await palette.click();
  if (process.env.GRAPHTRACE_DESKTOP_PREVIEW) {
    await page.setViewportSize({width:1663,height:928});
    await page.locator('.ask-source-panel').first().evaluate(panel => {panel.open=false});
    await page.screenshot({path:join(process.env.GRAPHTRACE_DESKTOP_PREVIEW,'ask-desktop.png')});
    await page.setViewportSize({width:1440,height:900});
  }
  const citation = callAnswer.locator('.ask-citation').first();
  const focusMode = page.getByRole('button',{name:'Focus mode',exact:true});
  await focusMode.click({timeout:3000});
  assert.equal(await page.locator('.rail').isVisible(), false);
  assert.equal(await page.locator('.topbar').isVisible(), false);
  await page.reload();
  await page.locator('.ask-workspace[data-focus=true]').waitFor({timeout:5000});
  await focusMode.click();
  assert.ok(await page.locator('.rail').isVisible());
  await citation.click();
  const citedSource = page.getByRole('dialog',{name:'Project evidence'}).locator('article:focus');
  await citedSource.waitFor({timeout:3000});
  assert.match(await citedSource.innerText(), /auth_service\.py:\d+/);
  assert.match(await citedSource.locator('pre').innerText(), /def login/);
  const pane = await page.locator('.ask-drawer[open]').boundingBox();
  const thread = await page.locator('.ask-transcript').boundingBox();
  assert.ok(thread.x + thread.width <= pane.x + 1);
  await page.locator('#evidence-question').fill('draft alongside evidence',{timeout:3000});
  await page.keyboard.press('Escape');
  await page.locator('.ask-drawer[open]').waitFor({state:'detached',timeout:3000});
  assert.ok(await citation.evaluate(node => document.activeElement === node));
  await page.locator('#evidence-question').fill('unsent follow-up');
  await page.setViewportSize({width:1024,height:768});
  await citation.click();
  assert.ok(await page.locator('.ask-drawer:modal').count());
  await page.setViewportSize({width:1440,height:900});
  await citedSource.getByRole('link',{name:'Open in editor'}).click();
  await page.waitForURL(/\/editor\?.*line=\d+/);
  const editorTarget = new URL(page.url());
  assert.equal(editorTarget.pathname, projectPath + '/editor');
  await page.locator('.ide-tab.active').getByText('auth_service.py').waitFor({timeout:30000});
  await page.goBack();
  await page.locator('.ask-citation').first().waitFor();
  await citedSource.waitFor({timeout:3500});
  assert.equal(await citedSource.getAttribute('data-source'), editorTarget.searchParams.get('nodeId'));
  assert.match(await citedSource.innerText(), new RegExp('auth_service.py:' + editorTarget.searchParams.get('line') + '\\b'));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#evidence-question').inputValue(), 'unsent follow-up');
  await page.locator('#evidence-question').fill('');
  console.log('PASS reading palette, citation focus, retained source and draft return');
  const inspect = page.locator('.ask-turn').last().getByRole('button',{name:'Explore evidence'});
  await inspect.click();
  const drawer = page.getByRole('dialog',{name:'Project evidence'});
  assert.match(await drawer.innerText(), /login.*CALLS.*verify_password/s);
  const filter = drawer.getByRole('searchbox',{name:'Filter evidence'});
  await filter.fill('missing-file-93487',{timeout:3000});
  assert.equal(await drawer.locator('article:visible').count(),0);
  await drawer.getByText('No matching sources').waitFor({timeout:3000});
  await filter.fill('AUTH_SERVICE.PY');
  assert.ok(await drawer.locator('article:visible').count());
  await drawer.getByRole('button',{name:'Clear filter'}).click();
  await drawer.getByRole('button',{name:'Back to answer'}).click();
  assert.ok(await inspect.evaluate(node => document.activeElement === node));
  await inspect.click();
  await drawer.getByText('Inspect source').first().click();
  assert.match(await drawer.locator('pre').first().innerText(), /login|verify_password/);
  assert.match(await drawer.getByRole('link',{name:'Open in editor'}).first().getAttribute('href'), /editor\?nodeId=.*line=/);
  await page.keyboard.press('Escape');
  assert.ok(await inspect.evaluate(node => document.activeElement === node));
  await page.locator('#evidence-question').fill('Which functions does AuthService.login call?');
  await page.getByRole('button', {name:'Send question'}).click();
  await page.locator('.ask-turn').last().locator('.ask-answer .ask-citation').nth(1).waitFor();
  assert.match(await callAnswer.innerText(), /login → .*find_by_username/);
  await page.locator('#evidence-question').fill('Who calls verify_password?');
  await page.getByRole('button', {name:'Send question'}).click();
  await page.locator('.ask-turn').last().locator('.ask-answer').waitFor();
  console.log('PASS Ask AI exposes stored caller direction and source without generation');

  await page.locator('#evidence-question').fill('and what does it call?');
  await page.getByRole('button', {name:'Send question'}).click();
  const followUp = page.locator('.ask-turn').last();
  await followUp.locator('.ask-evidence-group').filter({hasText:'Direct callees'}).waitFor({state:'attached', timeout:15000});
  assert.match(await followUp.innerText(), /verify_password/);
  assert.equal(await followUp.getByText('Multiple matching entities').count(), 0);
  console.log('PASS symbol follow-up preserves the selected method and reverses the question direction');

  for (const prompt of ['list down all the modules in the project',
                        'tell me about all the technologies used in this project',
                        'go throught the architecture and find again']) {
    await page.locator('#evidence-question').fill(prompt);
    await page.getByRole('button', {name:'Send question'}).click();
    const latest = page.locator('.ask-turn').last();
    const title = prompt.startsWith('list') ? 'Project modules' : 'Project technologies';
    await latest.locator('.ask-evidence-group').filter({hasText:title}).waitFor({state:'attached', timeout:15000})
      .catch(async error => { console.error(prompt, (await latest.innerText()).slice(0, 400)); throw error; });
    if (prompt.startsWith('go ')) await latest.getByText(/Using context:/).waitFor();
    assert.equal(await latest.getByText('Multiple matching entities').count(), 0);
  }
  console.log('PASS project modules, technologies and scoped architecture follow-up');

  const firstPanel = page.locator('.ask-source-panel').first();
  if (!(await firstPanel.evaluate(panel => panel.open))) await firstPanel.locator(':scope > summary').click();
  await firstPanel.getByText('View excerpt').first().click();
  const reading = page.locator('.ask-transcript');
  const firstExcerpt = firstPanel.locator('.ask-excerpt').first();
  const beforeReload = await reading.evaluate(pane => {
    pane.scrollTop = 125;
    return pane.scrollTop;
  });
  assert.ok(beforeReload > 0);
  await page.reload();
  await firstExcerpt.waitFor({state:'attached',timeout:6000});
  assert.ok(await firstExcerpt.evaluate(el => el.open), 'Reload lost the expanded source');
  assert.ok(Math.abs(await reading.evaluate(el => el.scrollTop) - beforeReload) <= 2);
  console.log('PASS expanded excerpt and scroll survive transcript reload');
  const mobile = await browser.newPage({hasTouch:true,viewport:{width:390,height:844}});
  mobile.setDefaultTimeout(5000);
  try {
    await mobile.goto(new URL(projectPath + '/ask',base).href);
    const compose = mobile.locator('#evidence-question');
    const menu = mobile.locator('.ask-history');
    await compose.tap();
    await compose.fill('Who calls verify_password?');
    await mobile.getByRole('button',{name:'Send question'}).tap();
    await mobile.locator('.ask-answer .ask-citation').first().waitFor({timeout:15000});
    await mobile.getByRole('button',{name:'New conversation'}).tap();
    await menu.locator('summary').tap();
    await menu.getByRole('searchbox').fill('verify_password');
    await menu.getByRole('button',{name:'Who calls verify_password?',exact:true}).tap();
    await mobile.getByRole('button',{name:'Edit question'}).tap();
    await mobile.getByLabel('Revised question').fill('Which functions does AuthService.login call?');
    await mobile.getByRole('button',{name:'Send revision'}).tap();
    await mobile.locator('.ask-answer .ask-citation').nth(1).waitFor({timeout:15000});
    await menu.locator('summary').press('Enter');
    await menu.getByRole('searchbox').fill('verify_password');
    await menu.getByRole('button',{name:'Who calls verify_password?',exact:true}).press('Enter');
    await menu.locator('summary').tap();
    mobile.once('dialog', dialog => dialog.accept());
    await menu.getByRole('button',{name:/^Delete Revision .*Which functions/}).tap();
    await mobile.reload();
    await menu.locator('summary').press('Enter');
    assert.equal(await menu.getByRole('button',{name:/^Delete Revision .*Which functions/}).count(),0);
    assert.equal(await mobile.locator('.ask-turn').count(),1);
    console.log('PASS touch and keyboard create, find, edit, resume and delete');
  } finally {
    await mobile.close();
  }
  for (const [width, height] of [[1917, 962], [1440, 900], [390, 844], [844, 390]]) {
    await page.setViewportSize({width, height});
    const layout = await page.locator('.ask-transcript').evaluate(pane => {
      pane.scrollTop = 0;
      return {
        outer: document.documentElement.scrollHeight - window.innerHeight,
        shell: document.querySelector('.app-shell').scrollHeight - window.innerHeight,
        transcript: pane.scrollHeight - pane.clientHeight,
        composer: document.querySelector('.ask-footer').getBoundingClientRect().bottom,
      };
    });
    assert.equal(layout.outer, 0, JSON.stringify(layout));
    assert.equal(layout.shell, 0, JSON.stringify(layout));
    assert.ok(layout.composer <= height + 0.5);
    assert.ok(layout.transcript > 0);
    const jump = page.getByRole('button',{name:'Jump to latest'});
    await jump.click({timeout:3000});
    await jump.waitFor({state:'hidden',timeout:3000});
    assert.ok(await page.locator('.ask-transcript').evaluate(pane =>
      pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2));
  }
  await page.setViewportSize({width:1440,height:900});
  console.log('PASS Ask AI keeps scrolling inside the transcript on desktop and mobile');
  await mentionInput.fill('Walk me through src/auth_service.py');
  await page.getByRole('button',{name:'Send question'}).click();
  const tour = page.locator('.ask-turn').last().locator('.ask-answer');
  await tour.waitFor({timeout:30000});
  assert.match(await tour.innerText(), /verify_password.*src\/auth_service\.py:\d+/);
  assert.ok(await tour.locator('.ask-citation').count() > 0);
  console.log('PASS offline reading order for an explicit file with line citations');
  for (const [question, expected] of [
    ['How does this module process input?', /username.*password/s],
    ['Teach me how this repository works in simple terms', /e-commerce/i],
    ['Where should I start reading?', /README\.md/i],
    ['Trace authentication through the project.', /login.*verify_password.*unresolved/is],
    ['How does this function process input?', /find_by_username\(username\)/],
    ['Why did it fail with ValueError?', /ValueError.*test_auth_service_invalid_credentials/s],
    ['What should I review if I change this?', /Direct.*unverified/s],
  ]) {
    await mentionInput.fill(question);
    await page.getByRole('button',{name:'Send question'}).click();
    const result = page.locator('.ask-turn').last().locator('.ask-answer');
    await result.waitFor({timeout:10000});
    assert.match(await result.innerText(), expected);
    assert.ok(await result.locator('.ask-citation').count());
  }
  console.log('PASS contributor walkthrough, scoped developer, diagnostic and change follow-ups');
  const longThread = await page.locator('.ask-turn').count();
  assert.ok(longThread >= 10);
  await reading.evaluate(pane => { pane.scrollTop = 140; });
  const jumpLatest = page.getByRole('button',{name:'Jump to latest'});
  await jumpLatest.waitFor({timeout:4000});
  await page.getByRole('button',{name:'New conversation'}).press('Enter');
  const keyboardMenu = page.locator('.ask-history');
  await keyboardMenu.locator('summary').press('Enter');
  await keyboardMenu.getByRole('searchbox').fill('Trace authentication');
  await keyboardMenu.locator('div > div button:first-child').first().press('Enter');
  assert.equal(await page.locator('.ask-turn').count(),longThread);
  assert.ok(await firstExcerpt.evaluate(el => el.open));
  assert.ok(Math.abs(await reading.evaluate(pane => pane.scrollTop) - 140) < 3);
  await jumpLatest.press('Enter');
  await page.locator('.ask-jump').waitFor({state:'detached',timeout:4000});
  assert.ok(await mentionInput.evaluate(el => document.activeElement === el));
  console.log('PASS keyboard recovery of a long thread with ' + longThread + ' turns');
  const defaultTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  const prompt = 'Who calls verify_password?';
  const apiPattern = '**/api/projects/*/ask';
  await page.route(apiPattern, async route => {
    const original = await route.fetch();
    const result = await original.json();
    assert.equal(result.evidence.status, 'resolved');
    await route.fulfill({response: original, json: {...result, answer:{status:'provider_timeout'}}});
  }, {times:1});
  await mentionInput.focus();
  await page.keyboard.type(prompt);
  await page.keyboard.press('Enter');
  const failure = page.locator('.ask-turn').last();
  await failure.getByText(/timed out/i).waitFor({timeout:15000});
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement.closest('.ask-tools') !== null));
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  assert.ok(await page.evaluate(() => document.activeElement.closest('.ask-turn') !== null));
  await page.keyboard.press('Tab');
  assert.ok(await mentionInput.evaluate(input => input === document.activeElement));
  for (const theme of ['chatgpt','alpine','emerald-midnight','cyber-blue','violet-night','amber-core']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    for (const width of [1440,390]) {
      await page.setViewportSize({width,height:850});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1
        && document.documentElement.scrollHeight <= window.innerHeight + 1), theme);
    }
  }
  await page.evaluate(value => { document.documentElement.dataset.theme = value; }, defaultTheme);
  await page.setViewportSize({width:1440,height:900});
  await mentionInput.focus();
  await page.keyboard.type(prompt);
  await page.keyboard.press('Enter');
  await failure.locator('.ask-answer').waitFor();
  console.log('PASS six theme layouts and keyboard recovery after injected provider timeout');
  await page.route(apiPattern, async route => {
    const response = await route.fetch();
    const body = await response.json();
    const text = ['**Example**','', '- First', '- Second', '', '```py', 'print(1)', '```',
      '', '|File|Line|','|---|---|','|auth.py|7|','','[Unsafe](javascript:alert(1))',
      '<img src="https://invalid.example/no-load" onerror="alert(1)">'].join('\n');
    await route.fulfill({response, json:{...body,answer:{...body.answer,claims:[{...body.answer.claims[0],text}]}}});
  }, {times:1});
  await mentionInput.fill(prompt);
  await mentionInput.press('Enter');
  const formatted = page.locator('.ask-turn').last().locator('.ask-answer');
  await formatted.locator('pre').waitFor({timeout:15000});
  assert.equal(await formatted.locator('li').count(),2);
  assert.equal(await formatted.locator('td').count(),2);
  assert.equal(await formatted.locator('img,a').count(),0);
  assert.equal(await formatted.locator('strong').innerText(),'Example');
  await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(base).origin});
  await formatted.getByRole('button',{name:'Copy code'}).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),'print(1)');
  console.log('PASS injected Markdown fixture, clipboard and inert unsafe content');
  await page.route(apiPattern, route => route.abort('failed'), {times:1});
  await mentionInput.fill(prompt);
  await mentionInput.press('Enter');
  const broken = page.locator('.ask-turn').last();
  await broken.getByRole('alert').waitFor({timeout:6000});
  await broken.getByRole('button',{name:'Retry',exact:true}).click();
  await broken.locator('.ask-answer').waitFor();
  console.log('PASS network failure and retry against the current snapshot');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const pending = page.waitForRequest(request => request.method() === 'POST' &&
    new URL(request.url()).pathname.endsWith(projectPath + '/ask'));
  await page.route(apiPattern, async route => {
    await held;
    await route.abort('aborted').catch(() => {});
  }, {times:1});
  await mentionInput.fill(prompt);
  await mentionInput.press('Enter');
  const request = await pending;
  try {
    await page.getByRole('button',{name:'Stop waiting'}).click();
    await broken.getByText(/Stopped waiting/).waitFor({timeout:5000});
    assert.equal(await broken.locator('.ask-answer').count(), 0);
    const retry = page.waitForRequest(next => next.url() === request.url() && next.method() === 'POST');
    await broken.getByRole('button',{name:'Retry',exact:true}).click();
    assert.deepEqual((await retry).postDataJSON(), request.postDataJSON());
  } finally {
    release();
  }
  await broken.locator('.ask-answer').waitFor({timeout:15000});
  console.log('PASS stopped pending request, no provisional answer and same-question retry');

  const routeZip = new JSZip();
  routeZip.file('http/backend/main.py', 'from fastapi import FastAPI\nfrom .routes import users\napp = FastAPI()\napp.include_router(users, prefix="/api/v1")\n');
  routeZip.file('http/backend/routes.py', 'from fastapi import APIRouter\nusers = APIRouter(prefix="/users")\n@users.get("/{id}")\n@users.delete("/{id}")\ndef shared(id): return 1\n@users.get("/health")\ndef health(): return True\n');
  routeZip.file('http/README.md', '# Static HTTP fixture');
  const routeUpload = await page.request.post(base + 'api/projects/analyze', {multipart: {
    repository: {name:'http.zip', mimeType:'application/zip', buffer:await routeZip.generateAsync({type:'nodebuffer'})},
  }});
  assert.equal(routeUpload.status(), 201, await routeUpload.text());
  const routeId = (await routeUpload.json()).id;
  try {
    const root = '/projects/' + routeId;
    const imported = await (await page.request.get(base + 'api' + root + '/graph')).json();
    const handler = imported.nodes.find(node => node.properties.reference === 'backend/routes.py::shared');
    assert.ok(handler);
    for (const verb of ['GET', 'DELETE']) {
      await go(root + '/change-impact?mode=entity&entityId=' + handler.id);
      await page.getByRole('tab', {name:'Affected APIs (2)'}).click();
      const report = page.locator('.impact-table');
      const row = report.getByRole('row').filter({hasText:verb + ' /api/v1/users/{id}'});
      await row.getByText('Evidence path', {exact:true}).click();
      assert.match(await row.innerText(), /DEPENDS_ON/);
      assert.doesNotMatch(await report.innerText(), /health/);
      await row.getByRole('button', {name:'Open in Editor'}).click();
      await page.locator('.ide-tab.active').getByText('routes.py').waitFor();
      const line = verb === 'GET' ? 3 : 4;
      await page.locator('.ide-statusbar').getByText(new RegExp('Ln ' + line + ',')).waitFor();
    }
    console.log('PASS composed FastAPI impact excludes health and opens both registration lines');
  } finally {
    assert.ok((await page.request.delete(base + 'api/projects/' + routeId)).ok());
  }

  const tsZip = new JSZip();
  const tsOriginal = 'export const calculate = (value: number) => value + 1;\n';
  tsZip.file('typescript-review/calculate.ts', tsOriginal);
  tsZip.file('typescript-review/caller.ts', "import { calculate } from './calculate';\nexport function caller() { return calculate(2); }\n");
  tsZip.file('typescript-review/unrelated.ts', 'export function unrelated() { return 42; }\n');
  const tsImport = await page.request.post(base + 'api/projects/analyze', {multipart: {
    repository: {name:'typescript-review.zip', mimeType:'application/zip', buffer:await tsZip.generateAsync({type:'nodebuffer'})},
  }});
  assert.equal(tsImport.status(), 201, await tsImport.text());
  const tsId = (await tsImport.json()).id;
  let tsRevisionId;
  try {
    const graph = await (await page.request.get(base + 'api/projects/' + tsId + '/graph')).json();
    const calculate = graph.nodes.find(node => node.properties?.reference === 'calculate.ts::calculate');
    const caller = graph.nodes.find(node => node.properties?.reference === 'caller.ts::caller');
    assert.ok(calculate && caller);
    assert.ok(graph.relationships.some(edge => edge.source === caller.id && edge.target === calculate.id && edge.type === 'CALLS'));
    await go('/projects/' + tsId + '/change-impact?mode=entity&entityId=' + calculate.id);
    const callerRow = page.locator('.impact-table').getByRole('row').filter({hasText:'caller'}).filter({hasText:'Evidence path'}).first();
    await callerRow.waitFor();
    await callerRow.getByText('Evidence path', {exact:true}).click();
    assert.match(await callerRow.innerText(), /CALLS/);
    assert.equal(await page.locator('.impact-table').getByText('unrelated', {exact:true}).count(), 0);
    console.log('PASS live TypeScript caller impact and original CALLS evidence');
    await go('/projects/' + tsId + '/editor?path=calculate.ts');
    await page.locator('.monaco-editor .view-lines').getByText('calculate', {exact:false}).waitFor();
    await page.evaluate(async ({id, original}) => {
      const {saveFileDraft} = await import('/src/draftStore.ts');
      saveFileDraft(id, {path:'calculate.ts', original, draft:original.replace('+ 1', '+ 2'),
        lastAnalyzed:null, snapshotVersion:'test', updatedAt:0, isFixture:false});
    }, {id:tsId, original:tsOriginal});
    await go('/projects/' + tsId + '/change-impact?mode=editor');
    const changes = page.getByRole('region', {name:'Backend draft changes'});
    await changes.getByRole('row').filter({hasText:'calculate.ts::calculate'}).getByText('modified', {exact:false}).waitFor();
    await changes.getByRole('button', {name:'Create revised snapshot'}).click();
    await wait(() => new URLSearchParams(location.search).get('mode') === 'snapshot');
    tsRevisionId = new URL(page.url()).pathname.split('/')[2];
    assert.notEqual(tsRevisionId, tsId);
    await page.getByRole('region', {name:'Stored snapshot comparison'}).getByRole('row')
      .filter({hasText:'calculate.ts::calculate'}).waitFor();
    const source = await (await page.request.get(base + 'api/projects/' + tsRevisionId + '/file', {params:{path:'calculate.ts'}})).json();
    assert.equal(source.text, tsOriginal.replace('+ 1', '+ 2'));
    console.log('PASS live TypeScript editor, backend symbol comparison and immutable revision publication');
  } finally {
    if (tsRevisionId) assert.ok((await page.request.delete(base + 'api/projects/' + tsRevisionId)).ok());
    assert.ok((await page.request.delete(base + 'api/projects/' + tsId)).ok());
  }

  await go(projectPath + '/change-impact?mode=requirement');
  const reqRows = page.locator('.spatial-feed-row');
  await reqRows.nth(1).click();
  const selectedRequirement = await page.locator('.spatial-feed-row.active').innerText();
  await page.getByRole('tab', {name:'Entity Impact'}).click();
  await page.getByPlaceholder(/Search entities/).fill('AuthService');
  await page.locator('.spatial-feed-row').filter({hasText:'AuthService'}).first().click();
  await page.getByRole('tab', {name:'Requirement Impact'}).click();
  assert.equal(await page.locator('.spatial-feed-row.active').innerText(), selectedRequirement);
  console.log('PASS selected requirement survives an entity change');

  await go(projectPath + '/change-impact?mode=entity&entityId=' + login.id);
  await page.locator('#depth-select').selectOption('3');
  const impact = await (await page.request.get(base + 'api' + projectPath + '/impact/' + login.id + '?max_depth=3')).json();
  assert.equal(impact.seed.id, login.id);
  assert.ok(impact.items.some(item => item.category === 'test' && item.node.name === 'test_auth_service_successful_login'));
  assert.ok(!impact.items.some(item => item.category === 'test' && /inventory|order_service/.test(item.node.name)));
  for (const item of impact.items) {
    for (const step of item.path) {
      assert.ok(graph.relationships.some(edge =>
        edge.source === step.relationship.source && edge.target === step.relationship.target && edge.type === step.relationship.type));
    }
  }
  await page.getByText('Stored graph analysis · ' + impact.items.length + ' review candidates', {exact:false}).waitFor();
  await page.getByRole('tab', {name:/Recommended Tests to Review/}).click();
  await page.locator('.impact-table').getByText('test_auth_service_successful_login', {exact:true}).waitFor();
  await page.locator('.impact-table').getByText('Evidence path', {exact:true}).first().click();
  assert.ok((await page.locator('.impact-table details[open]').innerText()).includes('TESTED_BY'));
  console.log('PASS live stored impact, scoped linked tests and original graph evidence');
  await page.route('**/api/projects/*/impact/*?max_depth=1', route => route.fulfill({
    status: 503, contentType: 'application/json', body: '{"error":{"message":"Impact temporarily unavailable"}}',
  }), {times: 1});
  await page.locator('#depth-select').selectOption('1');
  await page.getByRole('alert').filter({hasText:'Impact temporarily unavailable'}).waitFor();
  assert.equal(await page.getByRole('button', {name:'Export JSON'}).isEnabled(), false);
  await page.getByRole('button', {name:'Retry impact'}).click();
  const direct = await (await page.request.get(base + 'api' + projectPath + '/impact/' + login.id + '?max_depth=1')).json();
  await page.getByText('Stored graph analysis · ' + direct.items.length + ' review candidates', {exact:false}).waitFor();
  assert.equal(await page.getByRole('button', {name:'Export JSON'}).isEnabled(), true);
  await page.getByRole('tab', {name:'Requirement Impact'}).click();
  const requirementNode = graph.nodes.find(node => node.id === requirement);
  assert.ok(requirementNode);
  await page.locator('.spatial-feed-row').filter({hasText:requirementNode.name}).click();
  await page.locator('#depth-select').selectOption('3');
  const requirementImpact = await (await page.request.get(base + 'api' + projectPath + '/impact/' + requirement + '?max_depth=3')).json();
  assert.equal(requirementImpact.seed.id, requirement);
  assert.ok(requirementImpact.items.some(item => item.path[0].relationship.type === 'IMPLEMENTED_BY'));
  await page.getByText('Stored graph analysis · ' + requirementImpact.items.length + ' review candidates', {exact:false}).waitFor();
  console.log('PASS live impact depth changes, error recovery and requirement mapping');

  const revisionZip = await JSZip.loadAsync(readFileSync(join(directory, 'sample.zip')));
  const authFile = Object.keys(revisionZip.files).find(path => path.endsWith('src/auth_service.py'));
  assert.ok(authFile);
  const originalAuth = await revisionZip.file(authFile).async('string');
  const modifiedAuth = originalAuth.replace('raise ValueError("Invalid credentials")', 'raise ValueError("Authentication denied")');
  assert.notEqual(originalAuth, modifiedAuth);
  revisionZip.file(authFile, modifiedAuth);
  const authTests = Object.keys(revisionZip.files).find(path => path.endsWith('tests/test_auth.py'));
  assert.ok(authTests);
  const originalTests = await revisionZip.file(authTests).async('string');
  const modifiedTests = originalTests.replace('service.login("admin", "wrongpassword")', 'service.verify_token("invalid")');
  assert.notEqual(originalTests, modifiedTests);
  revisionZip.file(authTests, modifiedTests);
  const revisedUpload = await page.request.post(base + 'api/projects/analyze', {multipart: {
    repository: {name:'sample-revision.zip', mimeType:'application/zip', buffer:await revisionZip.generateAsync({type:'nodebuffer'})},
    requirements: {name:'requirements.md', mimeType:'text/markdown', buffer:readFileSync(join(directory, 'requirements.md'))},
    mappings: {name:'mappings.json', mimeType:'application/json', buffer:readFileSync(join(directory, 'mappings.json'))},
  }});
  assert.ok(revisedUpload.ok(), await revisedUpload.text());
  const revised = await revisedUpload.json();
  try {
    const comparisonUrl = base + 'api/projects/' + revised.id + '/revisions/compare';
    const compare = await page.request.get(comparisonUrl, {params:{baseline_id:projectId, status:'modified'}});
    assert.ok(compare.ok(), await compare.text());
    const changed = await compare.json();
    assert.ok(changed.items.some(item => item.after?.reference === 'src/auth_service.py::AuthService.login'));
    assert.ok(!changed.items.some(item => /inventory_service|order_service/.test(item.after?.path ?? '')));
    await go('/projects/' + revised.id + '/change-impact?mode=snapshot');
    await page.getByLabel('Baseline (older snapshot)').waitFor();
    await page.route('**/api/projects/*/revisions/compare?*', route => route.fulfill({
      status:503, contentType:'application/json', body:'{"error":{"message":"Comparison temporarily unavailable"}}',
    }), {times:1});
    await page.getByLabel('Baseline (older snapshot)').selectOption(projectId);
    await page.getByRole('alert').filter({hasText:'Comparison temporarily unavailable'}).waitFor();
    await page.getByRole('button', {name:'Retry comparison'}).click();
    await page.getByLabel('Show', {exact:true}).selectOption('modified');
    const loginChange = page.getByRole('row').filter({hasText:'src/auth_service.py::AuthService.login'});
    await loginChange.waitFor();
    assert.ok((await loginChange.innerText()).includes('Modified'));
    assert.ok((await loginChange.getByRole('link').nth(0).getAttribute('href')).includes(projectId));
    assert.ok((await loginChange.getByRole('link').nth(1).getAttribute('href')).includes(revised.id));
    await loginChange.getByRole('link').nth(0).click();
    await page.waitForURL(new RegExp('/projects/' + projectId + '/graph'));
    await page.goBack();
    await page.getByLabel('Baseline (older snapshot)').waitFor();
    assert.equal(await page.getByLabel('Baseline (older snapshot)').inputValue(), projectId);
    assert.equal(await page.getByLabel('Show', {exact:true}).inputValue(), 'modified');
    await loginChange.waitFor();
    const changedLogin = changed.items.find(item => item.after?.reference === 'src/auth_service.py::AuthService.login');
    const revisionImpactUrl = base + 'api/projects/' + revised.id + '/revisions/impact';
    const revisionImpactResponse = await page.request.get(revisionImpactUrl, {
      params:{baseline_id:projectId,side:'current',entity_id:changedLogin.after.id,max_depth:3},
    });
    assert.ok(revisionImpactResponse.ok(), await revisionImpactResponse.text());
    const revisionImpact = await revisionImpactResponse.json();
    const oldTestPath = revisionImpact.baseline.items.find(item => item.node.name === 'test_auth_service_invalid_credentials');
    const newTestPath = revisionImpact.current.items.find(item => item.node.name === 'test_auth_service_invalid_credentials');
    assert.deepEqual(oldTestPath.path.map(step => step.relationship.type), ['TESTED_BY']);
    assert.deepEqual(newTestPath.path.map(step => step.relationship.type), ['CONTAINS', 'TESTED_BY']);
    assert.equal(newTestPath.path[0].relationship.target, changedLogin.after.id);
    await page.route('**/api/projects/*/revisions/impact?*', route => route.fulfill({
      status:503, contentType:'application/json', body:'{"error":{"message":"Impact review temporarily unavailable"}}',
    }), {times:1});
    await loginChange.getByRole('button', {name:'Review impact'}).click();
    await page.getByRole('alert').filter({hasText:'Impact review temporarily unavailable'}).waitFor();
    const exportRevisionImpact = page.getByRole('button', {name:'Export impact JSON',exact:true});
    assert.equal(await exportRevisionImpact.count(), 1);
    assert.equal(await exportRevisionImpact.isEnabled(), false);
    await page.getByRole('button', {name:'Retry impact review'}).click();
    await page.getByLabel('Depth', {exact:true}).selectOption('3');
    const baselineImpact = page.getByRole('region', {name:'Baseline impact'});
    const currentImpact = page.getByRole('region', {name:'Current impact'});
    await baselineImpact.getByRole('link', {name:'test_auth_service_invalid_credentials',exact:true}).waitFor();
    await currentImpact.getByRole('link', {name:'test_auth_service_successful_login',exact:true}).waitFor();
    await currentImpact.getByRole('link', {name:'test_auth_service_invalid_credentials',exact:true}).waitFor();
    await baselineImpact.getByRole('row').filter({hasText:'test_auth_service_invalid_credentials'}).locator('summary').click();
    assert.match(await baselineImpact.locator('details[open]').innerText(), /TESTED_BY/);
    await currentImpact.getByRole('row').filter({hasText:'test_auth_service_invalid_credentials'}).locator('summary').click();
    assert.match(await currentImpact.locator('details[open]').innerText(), /AuthService.*CONTAINS.*login/);
    const exported = page.waitForEvent('download');
    await exportRevisionImpact.click();
    const download = await exported;
    assert.match(download.suggestedFilename(), /revision-impact.*\.json$/);
    const report = JSON.parse(readFileSync(await download.path(), 'utf8'));
    assert.equal(report.report_type, 'graphtrace_revision_impact');
    assert.equal(report.report_version, 1);
    assert.equal(report.baseline_id, projectId);
    assert.equal(report.project_id, revised.id);
    assert.deepEqual(report.change, revisionImpact.change);
    assert.deepEqual(report.baseline, revisionImpact.baseline);
    assert.deepEqual(report.current, revisionImpact.current);
    console.log('PASS live revision impact JSON export preserves both reports and graph evidence');
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({width:1440,height:900});
    await page.getByRole('button', {name:'Close impact review'}).click();
    console.log('PASS live revision impact, independent direct and alternate class evidence paths, retry and mobile layout');
    await page.route('**/api/projects/*/revisions/links?*', route => route.fulfill({
      status:503, contentType:'application/json', body:'{"error":{"message":"Relationship review temporarily unavailable"}}',
    }), {times:1});
    await page.getByRole('tab', {name:'Relationship review',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Relationship review temporarily unavailable'}).waitFor();
    await page.getByRole('button', {name:'Retry relationship review'}).click();
    await page.getByLabel('Relationship status').selectOption('stale_candidate');
    const staleLink = page.getByRole('row').filter({hasText:'test_auth_service_invalid_credentials'})
      .filter({hasText:'TESTED_BY'}).filter({hasText:'src/auth_service.py::AuthService.login'});
    await staleLink.waitFor();
    assert.match(await staleLink.innerText(), /Stale candidate/);
    assert.match(await staleLink.innerText(), /No matched relationship/);
    await staleLink.getByText('Stored evidence', {exact:true}).click();
    assert.match(await staleLink.locator('details[open]').innerText(), /static_reference/);
    await staleLink.getByText('Review link', {exact:true}).click();
    await staleLink.getByLabel('Review note').fill('Reviewed the missing direct test reference.');
    await staleLink.getByRole('button', {name:'Save review'}).click();
    await staleLink.getByText('Acknowledge removed link', {exact:true}).first().waitFor();
    await staleLink.locator('small').filter({hasText:'Reviewed the missing direct test reference.'}).waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({width:1440,height:900});
    await staleLink.getByRole('link', {name:'test_auth_service_invalid_credentials'}).click();
    await page.waitForURL(new RegExp('/projects/' + projectId + '/graph'));
    await page.goBack();
    await page.getByLabel('Relationship status').waitFor();
    assert.equal(await page.getByLabel('Relationship status').inputValue(), 'stale_candidate');
    await staleLink.waitFor();
    await staleLink.locator('small').filter({hasText:'Reviewed the missing direct test reference.'}).waitFor();
    await page.getByRole('tab', {name:'Artifact changes',exact:true}).click();
    console.log('PASS live stale-link review, stored historical provenance, retry, back navigation and mobile layout');
    await page.getByLabel('Show', {exact:true}).selectOption('unchanged');
    assert.ok((await page.request.get(comparisonUrl, {params:{baseline_id:projectId,status:'unchanged',limit:1}})).ok());
    await page.getByRole('button', {name:'Next',exact:true}).waitFor();
    await page.getByRole('button', {name:'Next',exact:true}).click();
    await page.getByText(/^26–/).waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({width:1440,height:900});
    console.log('PASS live parsed revision comparison, original and current source links, retry, pagination and mobile layout');
  } finally {
    assert.ok((await page.request.delete(base + 'api/projects/' + revised.id)).ok());
  }

  if (existsSync(join(directory, 'git-fixture.txt'))) {
    const gitPath = readFileSync(join(directory, 'git-fixture.txt'), 'utf8');
    const gitProjects = [];
    const openGit = async () => {
      await go('projects');
      await openUpload();
      await page.getByRole('button', {name:'Git / GitHub',exact:true}).click();
      assert.equal(await page.getByLabel('Local repository path').count(), 0);
    };
    const importCommit = async (commit, baseline = '') => {
      await page.getByLabel('Commit to import').selectOption(commit);
      if (baseline) await page.getByLabel('Baseline commit for Git change evidence (optional)').selectOption(baseline);
      await page.locator('#git-requirements').setInputFiles(join(directory, 'requirements.md'));
      await page.locator('#git-mappings').setInputFiles(join(directory, 'mappings.json'));
      await page.getByRole('button', {name:'Import Git commit'}).click();
      await wait(() => /^\/projects\/[^/]+$/.test(location.pathname) && !document.querySelector('[role=dialog]'));
      const id = new URL(page.url()).pathname.split('/').at(-1);
      gitProjects.push(id);
      const project = await (await page.request.get(base + 'api/projects/' + id)).json();
      assert.equal(project.git_revision.commit, commit);
      return id;
    };
    try {
      assert.equal((await page.request.post(base + 'api/git/inspect', {data:{path:gitPath,ref:'HEAD'}})).status(), 403);
      await openGit();
      await page.getByRole('button', {name:'Browse for a Git repository folder',exact:true}).click();
      await page.getByLabel('Commit to import').waitFor();
      const inspected = await page.request.post(base + 'api/git/inspect', {data:{path:gitPath,ref:'HEAD'}});
      assert.ok(inspected.ok(), await inspected.text());
      const history = await inspected.json();
      assert.equal(history.commits.length, 2);
      const newest = history.commits[0].commit;
      const oldest = history.commits[1].commit;
      const oldId = await importCommit(oldest);
      await openGit();
      const picker = page.getByLabel('Local repository', {exact:true});
      await picker.locator('option').filter({hasText:'git-fixture'}).waitFor({state:'attached'});
      await picker.selectOption(gitPath);
      await page.getByRole('button', {name:'Inspect Git history'}).click();
      const newId = await importCommit(newest, oldest);
      for (const [id, commit, message] of [[oldId, oldest, 'Invalid credentials'], [newId, newest, 'Authentication denied']]) {
        const sourceResponse = await page.request.get(base + 'api/projects/' + id + '/git/file', {params:{path:'src/auth_service.py'}});
        assert.ok(sourceResponse.ok());
        const source = await sourceResponse.json();
        assert.equal(source.status, 'available');
        assert.equal(source.commit, commit);
        assert.ok(source.text.includes(message) && source.text.includes('class JWTService:'));
        await go('/projects/' + id + '/editor?path=src%2Fauth_service.py&line=18');
        await page.getByText('Git commit ' + commit.slice(0, 8), {exact:true}).waitFor();
        await page.locator('.monaco-editor .view-lines').getByText(message, {exact:false}).waitFor();
      }
      console.log('PASS full committed source opens in the editor for both Git revisions');
      await go('/projects/' + newId + '/change-impact?mode=snapshot');
      await page.getByLabel('Baseline (older snapshot)').selectOption(oldId);
      const gitEvidence = page.getByRole('region', {name:'Git file changes'});
      await gitEvidence.getByRole('row').filter({hasText:'PROJECT_README.md'}).waitFor();
      assert.match(await gitEvidence.getByRole('row').filter({hasText:'PROJECT_README.md'}).innerText(), /Renamed.*README\.md.*PROJECT_README\.md.*100%/s);
      await gitEvidence.getByRole('row').filter({hasText:'src/auth_service.py'}).waitFor();
      await page.setViewportSize({width:390,height:844});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.setViewportSize({width:1440,height:900});
      console.log('PASS live Git folder-selection flow (desktop choice simulated), repository discovery, committed snapshots and comparison');
    } finally {
      for (const id of gitProjects) assert.ok((await page.request.delete(base + 'api/projects/' + id)).ok());
    }
  }

  if (existsSync(join(directory, 'github-fixture.txt'))) {
    const githubUrl = readFileSync(join(directory, 'github-fixture.txt'), 'utf8');
    const githubProjects = [];
    const openGitHub = async (checkInvalid = false) => {
      await go('projects');
      await openUpload();
      await page.getByRole('button', {name:'Git / GitHub',exact:true}).click();
      await page.getByRole('button', {name:'GitHub',exact:true}).click();
      if (checkInvalid) {
        await page.getByLabel('GitHub repository URL').fill('https://example.com/owner/repo');
        await page.getByRole('button', {name:'Fetch GitHub history'}).click();
        await page.getByRole('alert').filter({hasText:'Enter an HTTPS GitHub repository URL'}).waitFor();
        assert.equal(await page.getByLabel('Commit to import').count(), 0);
      }
      await page.getByLabel('GitHub repository URL').fill(githubUrl);
      await page.getByRole('button', {name:'Fetch GitHub history'}).click();
      await page.getByLabel('Commit to import').waitFor({timeout:60000});
      if (checkInvalid) {
        await page.setViewportSize({width:390,height:844});
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.setViewportSize({width:1440,height:900});
      }
    };
    const importGitHub = async (commit, baseline = '') => {
      await page.getByLabel('Commit to import').selectOption(commit);
      if (baseline) await page.getByLabel('Baseline commit for Git change evidence (optional)').selectOption(baseline);
      await page.getByRole('button', {name:'Import Git commit'}).click();
      await wait(() => /^\/projects\/[^/]+$/.test(location.pathname) && !document.querySelector('[role=dialog]'));
      const id = new URL(page.url()).pathname.split('/').at(-1);
      githubProjects.push(id);
      const project = await (await page.request.get(base + 'api/projects/' + id)).json();
      assert.equal(project.git_revision.commit, commit);
      assert.equal(project.git_revision.repository_url, githubUrl.toLowerCase());
      return id;
    };
    try {
      await openGitHub(true);
      const options = await page.getByLabel('Commit to import').locator('option').evaluateAll(nodes => nodes.map(node => node.value));
      assert.ok(options.length >= 2);
      const [newest, older] = options;
      const oldId = await importGitHub(older);
      await openGitHub();
      const newId = await importGitHub(newest, older);
      const graph = await (await page.request.get(base + 'api/projects/' + newId + '/graph')).json();
      const file = graph.nodes.find(node => node.type === 'FILE' && node.properties?.path?.endsWith('.py'));
      assert.ok(file, 'The public acceptance repository must contain a Python source file');
      const path = file.properties.path;
      const source = await (await page.request.get(base + 'api/projects/' + newId + '/git/file', {params:{path}})).json();
      assert.equal(source.status, 'available');
      assert.ok(source.text.length);
      await go('/projects/' + newId + '/editor?path=' + encodeURIComponent(path));
      await page.getByText('Git commit ' + newest.slice(0, 8), {exact:true}).waitFor();
      await page.locator('.monaco-editor .view-lines').waitFor();
      await go('/projects/' + newId + '/change-impact?mode=snapshot');
      await page.getByLabel('Baseline (older snapshot)').selectOption(oldId);
      await page.getByRole('region', {name:'Git file changes'}).waitFor();
      const result = await (await page.request.get(base + 'api/projects/' + newId + '/revisions/compare', {params:{baseline_id:oldId}})).json();
      assert.equal(result.git_evidence.baseline_commit, older);
      assert.equal(result.git_evidence.current_commit, newest);
      console.log(`PASS live GitHub download, committed snapshots ${older} -> ${newest}, editor source ${path}, Git comparison and mobile width`);

      const graphSnapshots = await Promise.all([oldId, newId].map(async id =>
        (await page.request.get(base + 'api/projects/' + id + '/graph')).json()));
      const sourceSnapshots = await Promise.all([oldId, newId].map(async id =>
        (await page.request.get(base + 'api/projects/' + id + '/git/file', {params:{path}})).json()));
      assert.ok(sourceSnapshots.every(item => item.status === 'available'));
      const cacheBefore = await (await page.request.get(base + 'api/git/github/cache')).json();
      assert.equal(cacheBefore.repositories.length, 1);
      assert.ok(cacheBefore.total_bytes > 0 && cacheBefore.total_bytes <= cacheBefore.limit_bytes);
      const cacheEntry = cacheBefore.repositories[0];
      await go('projects');
      await page.route('**/api/git/github/cache', route => route.fulfill({status:503,
        contentType:'application/json', body:'{"error":{"message":"Temporary cache inventory failure"}}'}));
      await page.getByRole('button', {name:'Repository cache',exact:true}).click();
      const manager = page.getByRole('region', {name:'Repository cache'});
      await manager.getByRole('alert').filter({hasText:'Temporary cache inventory failure'}).waitFor();
      await page.unroute('**/api/git/github/cache');
      await manager.getByRole('button', {name:'Refresh usage'}).click();
      const clear = manager.getByRole('button', {name:'Clear history for ' + cacheEntry.name});
      await clear.waitFor();
      await page.setViewportSize({width:390,height:844});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.setViewportSize({width:1440,height:900});
      page.once('dialog', dialog => dialog.dismiss());
      await clear.click();
      assert.equal(await clear.count(), 1);
      page.once('dialog', dialog => dialog.accept());
      await clear.click();
      await manager.getByText('No downloaded repository history.').waitFor();
      const cacheAfter = await (await page.request.get(base + 'api/git/github/cache')).json();
      assert.equal(cacheAfter.total_bytes, 0);
      assert.deepEqual(cacheAfter.repositories, []);
      for (const [index, id] of [oldId, newId].entries()) {
        assert.deepEqual(await (await page.request.get(base + 'api/projects/' + id + '/graph')).json(), graphSnapshots[index]);
        assert.deepEqual(await (await page.request.get(base + 'api/projects/' + id + '/git/file', {params:{path}})).json(), sourceSnapshots[index]);
        await go('/projects/' + id + '/editor?path=' + encodeURIComponent(path));
        await page.getByText('Git commit ' + sourceSnapshots[index].commit.slice(0, 8), {exact:true}).waitFor();
        await page.locator('.monaco-editor .view-lines').waitFor();
      }
      await go('/projects/' + newId + '/change-impact?mode=snapshot');
      await page.getByLabel('Baseline (older snapshot)').selectOption(oldId);
      await page.getByRole('region', {name:'Git file changes'}).waitFor();
      assert.deepEqual(await (await page.request.get(base + 'api/projects/' + newId + '/revisions/compare', {params:{baseline_id:oldId}})).json(), result);
      console.log(`PASS cleared ${cacheBefore.total_bytes} bytes of repository history; both graphs, editor sources and comparison preserved`);
    } finally {
      for (const id of githubProjects) assert.ok((await page.request.delete(base + 'api/projects/' + id)).ok());
    }
  }

  if (existsSync(join(directory, 'self.zip'))) {
    const uploaded = await page.request.post(base + 'api/projects/analyze', {multipart: {
      repository: {name:'GraphTrace-AI.zip', mimeType:'application/zip', buffer:readFileSync(join(directory, 'self.zip'))},
    }});
    assert.ok(uploaded.ok(), await uploaded.text());
    const self = await uploaded.json();
    try {
      const question = 'tell me all the modules implemented in the project';
      const response = await page.request.get(base + 'api/projects/' + self.id + '/evidence', {params:{question}});
      const evidence = await response.json();
      assert.equal(evidence.scope, 'project');
      assert.equal(evidence.status, 'resolved');
      assert.ok(evidence.highlights.some(item => /backend|frontend/i.test(item.name)));
      await go('/projects/' + self.id + '/ask');
      await page.locator('#evidence-question').waitFor();
      assert.equal(await page.locator('.ask-turn').count(),0);
      assert.equal(await page.locator('#evidence-question').inputValue(),'');
      await page.locator('#evidence-question').fill(question);
      await page.getByRole('button', {name:'Send question'}).click();
      const inventoryTitle = page.getByRole('heading', {name:/Project modules \(/, includeHidden:true});
      await inventoryTitle.waitFor({state:'attached', timeout:30000});
      if (!(await inventoryTitle.isVisible())) await page.getByText('Sources and graph details').click();
      await inventoryTitle.waitFor();
      assert.equal(await page.getByText('Multiple matching entities', {exact:true}).count(), 0);
      console.log('PASS GraphTrace itself: AI Assistant shows the natural-language module inventory from actual graph evidence');
      for (const [prompt, label] of [
        ['give me project workflow', 'Project workflow'],
        ['how does this project works', 'Project workflow'],
        ['Draw an architecture diagram for this project', 'Project architecture'],
      ]) {
        await page.locator('#evidence-question').fill(prompt);
        await page.getByRole('button', {name:'Send question'}).click();
        const diagram = page.locator('.ask-turn').last().getByRole('figure', {name:label});
        await diagram.waitFor({timeout:15000});
        assert.ok(await diagram.locator('a[href*="/graph?nodeId="]').count() >= 2);
        assert.ok(await diagram.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      }
      console.log('PASS supported runtime questions render connected diagrams with graph links');
      await page.locator('#evidence-question').fill('Explain how this project works in simple terms.');
      await page.getByRole('button', {name:'Send question'}).click();
      const purpose = page.locator('.ask-turn').filter({hasText:'Explain how this project works in simple terms.'});
      await purpose.locator('.ask-citation').first().waitFor({timeout:15000});
      await page.locator('#evidence-question').fill('How does the FastAPI backend work, and why did we choose FastAPI ?');
      await page.getByRole('button', {name:'Send question'}).click();
      const reply = page.locator('.ask-turn').last();
      const sources = reply.locator('.ask-evidence-group').filter({hasText:'Source code evidence'});
      await sources.waitFor({state:'attached', timeout:30000});
      if (!(await sources.isVisible())) await reply.getByText('Sources and graph details').click();
      assert.match(await sources.innerText(), /GET |POST /);
      const excerpt = sources.locator('pre').first();
      assert.equal(await excerpt.isVisible(), false);
      await sources.getByText('View excerpt').first().click();
      await excerpt.waitFor();
      console.log('PASS FastAPI explanation retrieves a real route and expandable source');
      await page.locator('#evidence-question').fill('tell same about neo4j');
      await page.getByRole('button', {name:'Send question'}).click();
      const neo = page.locator('.ask-turn').last();
      await neo.getByText('tell same about neo4j', {exact:false}).waitFor();
      assert.match(await neo.innerText(), /Using context: How does neo4j work.*why did we choose neo4j/i);
      const storage = neo.locator('.ask-evidence-group').filter({hasText:'Source code evidence'});
      await storage.waitFor({state:'attached', timeout:30000});
      if (!(await storage.isVisible())) await neo.getByText('Sources and graph details').click();
      assert.match(await storage.innerText(), /Neo4jGraphStore|GraphDatabase\.driver|neo4j\.py/i);
      console.log('PASS FastAPI to Neo4j preserves the question and retrieves storage evidence');
      await page.locator('#evidence-question').fill('same for React');
      await page.getByRole('button', {name:'Send question'}).click();
      await neo.locator('.ask-evidence-group').filter({hasText:/Project technologies .*1 of 1/}).waitFor({state:'attached'});
      await page.locator('#evidence-question').fill('compare all three');
      await page.getByRole('button', {name:'Send question'}).click();
      await neo.locator('.ask-answer').waitFor({timeout:15000});
      assert.match(await neo.locator('.ask-answer').innerText(), /FastAPI:.*Neo4j:.*React:/is);
      console.log('PASS scoped comparison of three technologies');
      const composer = page.locator('#evidence-question');
      await composer.fill('Compare FastAPI vs UnknownSDK');
      await composer.press('Enter');
      await neo.getByRole('button',{name:'Draft technology lookup'}).click({timeout:10000});
      assert.equal(await composer.inputValue(), 'List the technologies in this project');
      assert.equal(await neo.locator('.ask-answer').count(), 0);
      await composer.fill('Compare FastAPI and Neo4j');
      await composer.press('Enter');
      await neo.locator('.ask-answer').waitFor();
      assert.match(await neo.locator('.ask-answer').innerText(), /FastAPI:.*Neo4j:/is);
      assert.doesNotMatch(await neo.locator('.ask-answer').innerText(), /React:/i);
      console.log('PASS missing subject, editable lookup and corrected pair');
      await composer.fill('How is the latter used?');
      await composer.press('Enter');
      await neo.getByText(/^Using context: How is Neo4j used\?$/i).waitFor({timeout:20000});
      await neo.locator('.ask-answer').waitFor();
      assert.match(await neo.locator('.ask-answer').innerText(), /Neo4j/i);
      console.log('PASS cited pair follow-up resolves the latter to Neo4j');
      await composer.fill('What about the former?');
      await composer.press('Enter');
      await neo.getByText(/^Using context: How is FastAPI used in this project\?$/i).waitFor({timeout:20000});
      await neo.locator('.ask-answer').waitFor();
      assert.match(await neo.locator('.ask-answer').innerText(), /FastAPI/i);
      console.log('PASS second follow-up returns to FastAPI');
      await page.locator('#evidence-question').fill('4. Trace a ZIP upload from the API route to graph storage. Show me the code.');
      await page.getByRole('button', {name:'Send question'}).click();
      const trace = page.locator('.ask-turn').filter({hasText:'4. Trace a ZIP upload'});
      const preview = trace.getByRole('region', {name:'Implementation path'});
      await preview.waitFor({timeout:30000});
      await page.waitForFunction(() => {
        const pane = document.querySelector('.ask-transcript');
        const last = pane.querySelector('.ask-turn:last-child');
        const offset = last.getBoundingClientRect().top - pane.getBoundingClientRect().top;
        return offset >= -1 && offset < pane.clientHeight;
      }, undefined, {timeout:4000});
      const extraCalls = trace.locator('.ask-call-details');
      assert.equal(await extraCalls.count(), 1);
      assert.equal(await extraCalls.evaluate(panel => panel.open),false);
      assert.match(await trace.getByRole('region',{name:'AI answer'}).innerText(), /cannot establish|unverified/i);
      await page.setViewportSize({width:1663, height:928});
      await preview.waitFor();
      assert.ok(await preview.evaluate(card => card.getBoundingClientRect().bottom <=
        document.querySelector('.ask-composer').getBoundingClientRect().top));
      if (process.env.GRAPHTRACE_DESKTOP_PREVIEW) await page.screenshot({path:join(process.env.GRAPHTRACE_DESKTOP_PREVIEW,'ask-trace.png')});
      await extraCalls.locator('summary').click();
      assert.ok(await extraCalls.locator('.ask-citation').count() > 0);
      const numbered = trace.locator('.ask-citation');
      const sourceIds = await numbered.evaluateAll(items => items.map(item => item.dataset.citation));
      const draftBeforeSwitch = 'Review these graph steps after returning';
      await page.locator('#evidence-question').fill(draftBeforeSwitch);
      await go(projectPath + '/ask');
      await page.locator('.ask-turn').first().waitFor();
      assert.equal(await page.locator('.ask-workflow').count(),0);
      assert.notEqual(await page.locator('#evidence-question').inputValue(),draftBeforeSwitch);
      await go('/projects/' + self.id + '/ask');
      await extraCalls.waitFor({state:'attached'});
      assert.ok(await extraCalls.evaluate(panel => panel.open));
      assert.equal(await page.locator('#evidence-question').inputValue(),draftBeforeSwitch);
      assert.deepEqual(await numbered.evaluateAll(items => items.map(item => item.dataset.citation)),sourceIds);
      await page.locator('#evidence-question').fill('');
      await page.locator('.ask-identity small[title="' + self.id + '"]').waitFor();
      const benchmarkTurn = text => page.locator('.ask-turn').filter({has:page.locator('.ask-question').filter({hasText:text})});
      await verifyCitations(page,self.id,purpose,'Q1 project purpose');
      await verifyCitations(page,self.id,benchmarkTurn('How does the FastAPI backend work'),'Q2 FastAPI');
      const database = benchmarkTurn('tell same about neo4j');
      if (await database.locator('.ask-citation').count()) {
        await verifyCitations(page,self.id,database,'Q3 Neo4j');
      } else {
        // The offline provider can leave Q3 with retrieved evidence only.
        const storageSource = database.locator('.ask-evidence-group').filter({hasText:'Source code evidence'});
        const evidenceRows = storageSource.locator('article');
        const count = await evidenceRows.count();
        assert.ok(count > 0);
        for (const article of await evidenceRows.all()) {
          const graph = new URL(await article.locator('a').first().getAttribute('href'),base);
          assert.equal(graph.pathname,'/projects/' + self.id + '/graph');
          const details = article.locator('details');
          if (await details.count() && !(await details.evaluate(el => el.open))) {
            await details.locator('summary').click();
          }
          assert.ok(await verifySource(page,self.id,article,graph.searchParams.get('nodeId')));
        }
        console.log('PASS Q3 ' + count + ' retrieved code ranges; no generated citation');
      }
      assert.ok(await verifyCitations(page,self.id,trace,'Q4 upload') >= 2);
      await extraCalls.locator('summary').click();
      await page.setViewportSize({width:1440,height:900});
      assert.match(await preview.innerText(), /POST \/projects\/analyze[\s\S]*analyze_project[\s\S]*publish_with_source/);
      assert.doesNotMatch(await preview.innerText(), /POST \/analysis-jobs/);
      const sourceLink = preview.getByRole('link', {name:'analyze_project', exact:true})
        .locator('..').locator('.ask-location');
      const location = await sourceLink.innerText();
      assert.match(location, /routes\.py:\d+$/);
      const handlerURL = new URL(await sourceLink.getAttribute('href'), base);
      assert.equal(handlerURL.searchParams.get('line'), location.split(':').at(-1));
      assert.match(handlerURL.pathname, /\/editor$/);
      assert.equal(await preview.getByRole('link', {name:'Explore graph path'}).count(), 1);
      await preview.getByRole('link', {name:'Explore graph path'}).click();
      const trail = page.getByRole('navigation', {name:'Cited graph path'});
      await trail.waitFor({timeout:15000});
      assert.match(await trail.innerText(), /verified here/);
      assert.equal(await trail.locator('[aria-current=step]').innerText(), 'analyze_project');
      await trail.getByRole('link',{name:'analyze',exact:true}).click();
      await trail.locator('[aria-current=step]').filter({hasText:/^analyze$/}).waitFor({timeout:15000});
      await page.goBack();
      await preview.waitFor({timeout:15000});
      await checkPath(page,self.id,preview,trail);
      console.log('PASS directed cited steps, graph selection and browser return');
      const workflow = trace.getByRole('heading', {name:'Upload route and static calls', includeHidden:true});
      await workflow.waitFor({state:'attached', timeout:30000});
      if (!(await workflow.isVisible())) await trace.getByText('Sources and graph details').click();
      const paths = await workflow.locator('..').innerText();
      assert.match(paths, /POST \/projects\/analyze.*DEPENDS_ON.*analyze_project.*CALLS.*analyze.*CALLS.*publish_with_source/);
      assert.match(paths, /POST \/analysis-jobs/);
      await page.locator('#evidence-question').fill('If I change the upload handler, what could break and which tests should I run?');
      await page.getByRole('button', {name:'Send question'}).click();
      const review = page.locator('.ask-turn').last();
      await review.getByText(/Using context: .*routes\.py::analyze_project/).waitFor({timeout:5000});
      const impact = review.getByRole('heading', {name:'Dependents', exact:true, includeHidden:true}).locator('..');
      await impact.waitFor({state:'attached', timeout:30000});
      if (!(await impact.isVisible())) await review.getByText('Sources and graph details').click();
      assert.match(await impact.innerText(), /POST \/projects\/analyze/);
      assert.doesNotMatch(await impact.innerText(), /POST \/analysis-jobs/);
      assert.match(await review.innerText(), /Review candidate: test_/);
      assert.match(await review.innerText(), /Coverage and execution are unverified/);
      await verifyCitations(page,self.id,review,'Q5 handler impact');
      await page.locator('#evidence-question').fill('Trace a queued ZIP upload from the API route to storage.');
      await page.getByRole('button', {name:'Send question'}).click();
      const queued = page.locator('.ask-turn').last();
      const jobTitle = queued.getByRole('heading', {name:'Upload route and static calls', includeHidden:true});
      await jobTitle.waitFor({state:'attached', timeout:30000});
      if (!(await jobTitle.isVisible())) await queued.getByText('Sources and graph details').click();
      const jobEvidence = jobTitle.locator('..');
      assert.match(await jobEvidence.innerText(), /POST \/analysis-jobs.*DEPENDS_ON.*start_analysis_job.*CALLS.*start/);
      assert.match(await jobEvidence.innerText(), /_run.*CALLS.*analyze/);
      assert.match(await jobEvidence.textContent(), /\.submit\(self\._run/);
      assert.match(await jobEvidence.textContent(), /self\.store\.save\(graph\)/);
      assert.doesNotMatch(await jobEvidence.innerText(), /start -\[CALLS\].* _run/);
      await queued.getByText(/Callback submission appears in the source/).waitFor();
      const workerPaths = queued.locator('.ask-call-details');
      if (await workerPaths.count() && !await workerPaths.evaluate(panel => panel.open))
        await workerPaths.locator('summary').click();
      await verifyCitations(page,self.id,queued,'Queued handoff');
      await checkPath(page,self.id,queued.locator('.ask-workflow'),trail);
      const savedTurns = await page.locator('.ask-turn').count();
      await sourceLink.click();
      await page.locator('.ide-tab.active').getByText('routes.py').waitFor({timeout:30000});
      await page.goBack();
      await preview.waitFor({timeout:30000});
      assert.equal(await page.locator('.ask-turn').count(), savedTurns);
      await page.getByRole('button', {name:'New conversation'}).click();
      const draft = 'Which tests should I run if I change the upload handler?';
      await page.locator('#evidence-question').fill(draft);
      await page.getByRole('button', {name:'Send question'}).click();
      const narrow = page.getByRole('button', {name:/Use .*routes\.py::start_analysis_job/});
      await narrow.waitFor({timeout:15000});
      await narrow.focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#evidence-question').inputValue(),
        'Which tests should I run if I change @backend/app/api/routes.py::start_analysis_job?');
      assert.equal(await page.locator('.ask-turn').count(), 1);
      await page.getByRole('button', {name:'Send question'}).click();
      const chosen = page.locator('.ask-turn').last();
      await chosen.getByText(/Review POST \/analysis-jobs/).waitFor({timeout:30000});
      assert.doesNotMatch(await chosen.innerText(), /Review POST \/projects\/analyze/);
      const history = page.locator('.ask-history');
      await history.locator('summary').click();
      await history.getByLabel('Conversation title').fill('Handler review');
      await history.getByRole('button', {name:'Rename'}).click();
      await history.locator('summary').click();
      await page.getByRole('button', {name:'New conversation'}).click();
      await page.reload();
      await history.locator('summary').click();
      await history.getByRole('searchbox').fill('handler review');
      await history.getByRole('button', {name:'Handler review', exact:true}).click();
      await chosen.getByRole('button',{name:'Needs correction'}).click({timeout:4000});
      await chosen.getByLabel('Correction note').fill('Check the worker handoff');
      await chosen.getByRole('button',{name:'Save note'}).click();
      await page.reload();
      await chosen.getByText('Check the worker handoff',{exact:true}).waitFor();
      await chosen.getByRole('button',{name:'Regenerate'}).click({timeout:4000});
      await page.locator('.ask-turn').last().getByText(/Review POST \/analysis-jobs/).waitFor();
      assert.equal(await chosen.getByText('Check the worker handoff',{exact:true}).count(),0);
      await page.locator('.ask-turn').first().getByRole('button',{name:'Edit question'}).click();
      await page.getByLabel('Revised question').fill('Summarize this project.');
      await page.getByRole('button',{name:'Send revision'}).click();
      await page.locator('.ask-turn').last().getByRole('button',{name:'Save response'}).waitFor();
      assert.equal(await page.locator('.ask-turn').count(), 1);
      await history.locator('summary').click();
      await history.getByRole('button',{name:'Handler review',exact:true}).click();
      assert.equal(await page.locator('.ask-turn').count(), 2);
      await chosen.getByText('Check the worker handoff',{exact:true}).waitFor();
      await chosen.getByRole('button',{name:'Clear feedback'}).click();
      assert.equal(await chosen.getByText('Check the worker handoff',{exact:true}).count(),0);
      await page.context().grantPermissions(['clipboard-read','clipboard-write'], {origin:new URL(base).origin});
      await chosen.getByRole('button',{name:'Copy response'}).click();
      await chosen.getByText('Copied',{exact:true}).waitFor();
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Review POST \/analysis-jobs/);
      await page.setViewportSize({width:390,height:844});
      await history.locator('summary').click();
      const panel = await history.locator(':scope > div').boundingBox();
      assert.ok(panel && panel.x >= 0 && panel.x + panel.width <= 391);
      await history.getByRole('searchbox').focus();
      await page.keyboard.press('Escape');
      assert.ok(await history.locator('summary').evaluate(node => document.activeElement === node));
      await history.locator('summary').click();
      page.once('dialog', dialog => dialog.accept());
      await history.getByRole('button',{name:/^Delete Revision .*Summarize/}).click();
      await page.reload();
      await history.locator('summary').click();
      assert.equal(await history.getByRole('button',{name:/^Delete Revision .*Summarize/}).count(), 0);
      assert.equal(await page.locator('.ask-turn').count(), 2);
      await page.setViewportSize({width:1440,height:900});
      assert.equal(await history.getByRole('button',{name:/^Delete Revision .*Which tests/}).count(), 1);
      console.log('PASS copy, mobile history, Escape focus and persisted deletion');
      console.log('PASS chat history reload, search, regeneration and preserved edit branch');
      console.log('PASS ambiguous handler clarification, keyboard selection and explicit review scope');
      console.log('PASS ZIP workflow and scoped upload impact with real directed paths');
    } finally {
      assert.ok((await page.request.delete(base + 'api/projects/' + self.id)).ok());
    }
  }
  await go(projectPath + '/ask');
  await page.locator('#evidence-question').fill('Who calls verify_password?');
  await page.getByRole('button', {name:'Send question'}).click();
  await page.locator('.ask-turn').last().locator('.ask-answer').waitFor();
  await go(projectPath + '/traceability?reqId=' + encodeURIComponent(requirement));
  await page.getByText('Review implementation mapping', {exact:true}).click();
  await page.getByLabel('Find code').fill('login');
  await page.getByRole('button', {name:'Search',exact:true}).last().click();
  await page.getByLabel('Code entity').selectOption(login.id);
  await page.getByLabel('Review note').fill('Static authentication review in disposable sample');
  await page.getByRole('button',{name:'Save review'}).click();
  await page.getByText('Mapping review saved.').waitFor();
  await go(projectPath + '/ask');
  await page.locator('.ask-turn').last().getByText(/Earlier mapping version/).waitFor();
  await page.locator('#evidence-question').fill('Tell me more');
  const afterReview = page.waitForRequest(request => request.method() === 'POST' &&
    new URL(request.url()).pathname.endsWith(projectPath + '/ask'));
  await page.getByRole('button', {name:'Send question'}).click();
  assert.equal((await afterReview).postDataJSON().question, 'Tell me more');
  await page.locator('.ask-turn').last().locator('.ask-question').filter({hasText:'Tell me more'}).waitFor();
  console.log('PASS reviewed mapping retains history and retires old conversation focus');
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
