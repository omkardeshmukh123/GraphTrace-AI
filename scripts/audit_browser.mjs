import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [base, executable, directory] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/);
const profile = join(directory, 'chrome-profile');
const chrome = spawn(executable, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
let launchError;
chrome.on('error', error => { launchError = error; });

async function waitFor(description, check, seconds = 15) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (launchError) throw launchError;
    if (chrome.exitCode !== null) throw new Error('Chrome exited: ' + chrome.exitCode);
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

let socket;
try {
  const port = await waitFor('Chrome DevTools port', async () => {
    const value = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    return /^\d+/.exec(value)?.[0];
  });
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const events = [];
  const finished = new Set();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (!request) {
      if (message.method === 'Fetch.requestPaused') events.push(message.params);
      if (message.method === 'Network.loadingFinished') finished.add(message.params.requestId);
      return;
    }
    pending.delete(message.id);
    clearTimeout(request.timeout);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error('DevTools request timed out: ' + method));
      }, 15000);
      pending.set(id, { resolve, reject, timeout });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error(expression + ': ' + response.result.description);
    return response.result.value;
  }
  const visible = (description, expression, seconds) => waitFor(description, () => evaluate(expression), seconds);
  const navigate = async path => {
    const result = await send('Page.navigate', { url: new URL(path, base).href });
    assert.equal(result.errorText, undefined);
  };
  const click = label => evaluate(
    "Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes(" +
    JSON.stringify(label) + ") && !b.disabled)?.click()",
  );
  const search = async query => {
    await evaluate("document.querySelector('#document-search').focus(); document.execCommand('selectAll')");
    await send('Input.insertText', { text: query });
  };
  const scope = label => evaluate(`
    (() => {
      const select = document.querySelector('#document-entity');
      select.value = Array.from(select.options).find(option => option.text.startsWith(${JSON.stringify(label)})).value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);

  // Keep the sample and browser traffic on the temporary loopback services.
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*'] });
  await navigate('projects');
  await visible('upload button', "Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Upload Project'))");
  await evaluate("sessionStorage.setItem('graphtrace.analysisJob', 'missing-audit-job')");
  await navigate('projects');
  await visible('upload button after reload', "Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Upload Project'))");
  await click('Upload Project');
  await visible('stale job recovery and enabled upload', `
    document.querySelector('[role=dialog]')?.innerText.includes('no longer available') &&
    [...document.querySelectorAll('[role=dialog] button')].some(button =>
      button.textContent.includes('Analyze Repository') && !button.disabled)
  `, 5);
  await click('Cancel');

  async function submitSample(filename = 'sample.zip', includeSidecars = true) {
    await click('Upload Project');
    await visible('upload dialog', "document.querySelector('#upload-requirements') !== null");
    const { root } = await send('DOM.getDocument');
    const inputs = [['[role=dialog] input[accept=".zip"]', filename]];
    if (includeSidecars) inputs.push(
      ['#upload-requirements', 'requirements.md'],
      ['#upload-mappings', 'mappings.json'],
    );
    for (const [selector, name] of inputs) {
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      assert.ok(nodeId, selector);
      await send('DOM.setFileInputFiles', { nodeId, files: [join(directory, name)] });
    }
    await click('Analyze Repository');
  }
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/analysis-jobs/*' }] });
  await submitSample('cancel.zip', false);
  const firstPoll = await waitFor('first job status request', () => events.shift());
  const cancelledJobUrl = firstPoll.request.url;
  await send('Fetch.fulfillRequest', {
    requestId: firstPoll.requestId,
    responseCode: 503,
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    body: Buffer.from('{"error":{"message":"Temporary audit status failure"}}').toString('base64'),
  });
  await visible('status retry available', "document.querySelector('[role=dialog]')?.innerText.includes('Retry status')");
  await send('Fetch.disable');
  await click('Retry status');
  await visible('analysis status recovered', "document.querySelector('[role=dialog] [role=status]')?.textContent.includes('parsing')");
  await evaluate("document.querySelector('button[aria-label=\"Close upload dialog\"]').click()");
  await visible('dialog closed during analysis', "document.querySelector('[role=dialog]') === null");
  await navigate('/');
  await visible('upload control after page reload', "Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Upload Project'))");
  await click('Upload Project');
  await visible('resumed job after page reload', "document.querySelector('[role=dialog] [role=status]')?.textContent.includes('parsing')");
  await click('Cancel analysis');
  await visible('cancel releases the upload form', "sessionStorage.getItem('graphtrace.analysisJob') === null && document.querySelector('[role=dialog] [role=status]') === null");
  assert.equal((await (await fetch(cancelledJobUrl)).json()).state, 'cancelled');
  await click('Cancel');
  await submitSample('cancel.zip', false);
  const retriedId = await visible('resubmitted cancelled ZIP', "sessionStorage.getItem('graphtrace.analysisJob')");
  assert.notEqual(retriedId, cancelledJobUrl.split('/').at(-1));
  await click('Cancel analysis');
  await visible('retry job cancelled', "sessionStorage.getItem('graphtrace.analysisJob') === null");
  await click('Cancel');
  console.log('PASS upload stale job recovery, status retry, close, reload, cancellation and resubmission');

  await send('Fetch.enable', { patterns: [{ urlPattern: '*/analysis-jobs/*' }] });
  await submitSample();
  const samplePoll = await waitFor('sample job status request', () => events.shift());
  await evaluate("document.querySelector('button[aria-label=\"Close upload dialog\"]').click()");
  await send('Fetch.continueRequest', { requestId: samplePoll.requestId });
  await send('Fetch.disable');
  await visible('background publication clears job without navigation',
    "location.pathname === '/' && sessionStorage.getItem('graphtrace.analysisJob') === null", 65);
  const [project] = await (await fetch(new URL('api/projects', base))).json();
  await visible('background project on dashboard', `document.body.innerText.includes(${JSON.stringify(project.name)})`);
  const projectPath = '/projects/' + project.id;
  console.log('PASS browser ZIP upload publishes in background and refreshes project list');
  await submitSample();
  await visible('duplicate upload message', "document.querySelector('[role=dialog]')?.innerText.includes('have already been imported')");
  const projects = await (await fetch(new URL('api/projects', base))).json();
  assert.equal(projects.length, 1);
  await click('Cancel');
  console.log('PASS browser rejects a repeat upload and keeps one project');

  await navigate(projectPath + '/documentation');
  await visible('Docs list and filter', "document.querySelectorAll('.docs-results button').length > 1 && document.querySelector('#document-entity')?.options.length > 1");
  await evaluate("document.querySelector('.docs-results button').focus()");
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  }
  assert.equal(await evaluate(`
    document.activeElement === document.querySelectorAll('.docs-results button')[1] &&
    document.activeElement.getAttribute('aria-pressed') === 'true' &&
    document.querySelector('.docs-preview h2').textContent === document.activeElement.querySelector('strong').textContent
  `), true);
  await scope('REQ-001');
  await search('implementation login');
  await visible('scoped login result and confirmed graph path',
    "document.querySelector('.docs-preview h2')?.textContent === 'Login implementation' && document.querySelector('[aria-label=\"Stored graph path\"]')?.textContent.includes('login')");
  const results = await evaluate("document.querySelector('.docs-results').textContent");
  assert.doesNotMatch(results, /repository lookup|inventory|order service/i);
  assert.match(await evaluate("document.querySelector('.docs-preview header code').textContent"), /\.md.*\d+/);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  const mobile = await evaluate(`
    (() => {
      const list = document.querySelector('.docs-catalog').getBoundingClientRect();
      const detail = document.querySelector('.docs-detail').getBoundingClientRect();
      return { stacked: detail.top >= list.bottom, pageWidth: document.documentElement.scrollWidth,
        viewport: innerWidth, topbarWidth: document.querySelector('.topbar').scrollWidth };
    })()`);
  assert.ok(mobile.stacked && mobile.pageWidth <= mobile.viewport, JSON.stringify(mobile));
  await send('Emulation.clearDeviceMetricsOverride');
  await evaluate("document.querySelector('.docs-preview header a').click()");
  await visible('graph deep link', "location.pathname.endsWith('/graph') && new URLSearchParams(location.search).has('nodeId')");
  console.log('PASS Docs keyboard selection, scoped evidence and source, 390px layout, graph deep link');

  await navigate(projectPath + '/documentation');
  await visible('Docs controls', "document.querySelector('.docs-results button') !== null");
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/documentation?*' }] });
  await search('auditnosuchsection');
  const paused = await waitFor('Docs request', () => events.shift());
  await visible('Docs loading indication', "document.querySelector('.docs-results').getAttribute('aria-busy') === 'true'");
  await send('Fetch.failRequest', { requestId: paused.requestId, errorReason: 'Failed' });
  await visible('Docs error and retry', "document.querySelector('.docs-notice[role=alert]')?.textContent.includes('Retry search')");
  await send('Fetch.disable');
  await click('Retry search');
  await visible('Docs empty query result', "document.querySelector('.docs-results')?.textContent.includes('No sections match')");
  await click('Semantic');
  await search('implementation login');
  await click('Search by meaning');
  await visible('semantic provider fallback with results',
    "document.querySelector('.docs-notice')?.textContent.includes('Showing keyword results') && document.querySelector('.docs-results')?.textContent.includes('Login implementation')");
  console.log('PASS Docs loading, failed request, retry, no matches, and semantic provider fallback');

  await navigate(projectPath + '/tests');
  await visible('rendered tests', "document.querySelector('.test-list')?.textContent.includes('test_auth_service_successful_login')");
  await navigate(projectPath + '/traceability');
  await visible('rendered requirement', "document.body.innerText.includes('REQ-001') && document.querySelector('h1').textContent.includes('Traceability')");
  console.log('PASS Tests and Traceability render the uploaded sample');

  const graphResponse = await fetch(new URL('api' + projectPath + '/graph', base));
  assert.ok(graphResponse.ok);
  const graph = await graphResponse.json();
  const edge = graph.relationships.find(item => item.source !== item.target);
  assert.ok(edge);
  await navigate(projectPath + '/dependencies');
  await visible('path selectors', "document.querySelectorAll('.page-container select')[2]?.options.length > 2");
  const selectPathNode = (index, id) => evaluate(`
    (() => {
      const picker = document.querySelectorAll('.page-container select')[${index}];
      picker.value = ${JSON.stringify(id)};
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    })()
  `);
  await selectPathNode(1, edge.source);
  await selectPathNode(2, edge.target);
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/paths?*', requestStage: 'Response' }] });
  await click('Calculate Traversal Path');
  const pathResponse = await waitFor('held dependency path response', () => events.shift());
  assert.equal(pathResponse.responseStatusCode, 200);
  await visible('pending path state', "document.body.innerText.includes('Finding Path')");
  await selectPathNode(2, graph.nodes.find(node => node.id !== edge.source && node.id !== edge.target).id);
  await send('Fetch.continueResponse', { requestId: pathResponse.requestId });
  await waitFor('old path response delivered', () => finished.has(pathResponse.networkId));
  const stalePath = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(
    () => resolve(/Path Found|No direct path|Finding Path/.test(document.body.innerText))
  )))`);
  assert.equal(stalePath, false);
  await send('Fetch.disable');
  await selectPathNode(2, edge.target);
  await click('Calculate Traversal Path');
  await visible('connected path', "document.body.innerText.includes('Path Found (1 steps)')");
  console.log('PASS dependency path result and delayed-response invalidation after changing target');

  await navigate(projectPath + '/ask');
  await visible('Ask AI composer', "document.querySelector('#evidence-question') !== null");
  await click('Trace a requirement');
  await evaluate("document.querySelector('button[aria-label=\"Send question\"]').click()");
  await visible('Ask AI evidence', "document.querySelector('.ask-evidence-group a') !== null");
  const question = await evaluate("document.querySelector('.ask-question').textContent");
  await evaluate("document.querySelector('.ask-evidence-group a').click()");
  await visible('Ask AI evidence graph', "location.pathname.endsWith('/graph')");
  await evaluate('history.back()');
  await visible('restored Ask AI transcript', "location.pathname.endsWith('/ask') && document.querySelector('.ask-evidence-group a') !== null", 6);
  assert.equal(await evaluate("document.querySelector('.ask-question').textContent"), question);
  await navigate('/projects/audit-other-project/ask');
  await visible('separate project transcript', "document.querySelector('.ask-welcome') !== null");
  await navigate(projectPath + '/ask');
  await visible('Ask AI transcript after reload', "document.querySelector('.ask-evidence-group a') !== null");
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  await click('Save response');
  const saved = await waitFor('saved Ask AI response', () =>
    readFile(join(directory, 'graphtrace-response.md'), 'utf8').catch(() => ''));
  assert.match(saved, /Which tests and docs support REQ-001\?/);
  assert.match(saved, /test_auth_service_successful_login/);
  assert.match(saved, /Answer status/);
  await click('New conversation');
  // Exercise generated Markdown using real graph evidence with a scripted answer.
  const askUrl = new URL('api' + projectPath + '/ask', base);
  const evidenceReply = await fetch(askUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Which tests and docs support REQ-001?' }),
  });
  assert.ok(evidenceReply.ok);
  const { evidence } = await evidenceReply.json();
  const citedTest = evidence.tests.find(test => test.name === 'test_auth_service_successful_login');
  const generatedText = 'The authentication suite includes a successful login test.';
  await send('Fetch.enable', { patterns: [{ urlPattern: askUrl.href }] });
  await click('Trace a requirement');
  await evaluate("document.querySelector('button[aria-label=\"Send question\"]').click()");
  const askRequest = await waitFor('Ask AI generated response fixture', () => events.shift());
  await send('Fetch.fulfillRequest', {
    requestId: askRequest.requestId,
    responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify({ evidence, answer: {
      status: 'generated', model: 'browser-test-fixture',
      claims: [{ text: generatedText, citations: [citedTest.id] }],
    } })).toString('base64'),
  });
  await send('Fetch.disable');
  await visible('generated answer fixture', "document.querySelector('.ask-answer')?.textContent.includes('successful login test')");
  const generatedDirectory = join(directory, 'generated-download');
  await mkdir(generatedDirectory);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: generatedDirectory });
  await click('Save response');
  const generatedMarkdown = await waitFor('saved generated Markdown', () =>
    readFile(join(generatedDirectory, 'graphtrace-response.md'), 'utf8').catch(() => ''));
  assert.ok(generatedMarkdown.includes(generatedText + ' [1]'));
  assert.ok(generatedMarkdown.includes('### [1] ' + citedTest.name));
  await click('New conversation');
  await navigate(projectPath + '/ask');
  await visible('cleared Ask AI transcript', "document.querySelector('.ask-welcome') !== null");
  console.log('PASS Ask AI evidence navigation, session transcript, project isolation and saved response');
} finally {
  socket?.close();
  if (chrome.exitCode === null && chrome.pid) {
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    chrome.kill();
    await exited;
  }
}
