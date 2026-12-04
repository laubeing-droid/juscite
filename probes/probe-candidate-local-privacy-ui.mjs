#!/usr/bin/env node
/** Actual candidate EXE/preload/R/P with the explicitly selected local engine.
 * Only the declared synthetic corpus is opened; no signing or external browser.
 */
// @cat: 守卫
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { withCandidatePage, waitForCandidateClients } from './candidate-product-rig.mjs';

const [appArg, engineArg, corpusArg, ...flags] = process.argv.slice(2);
assert.ok([appArg, engineArg, corpusArg].every(value => value && isAbsolute(value)), 'usage: probe <absolute-final-app-dir> <absolute-e524-engine-root> <absolute-synthetic-corpus-manifest> [--native-picker]');
assert.ok(flags.length === 0 || flags.length === 1 && flags[0] === '--native-picker', 'only --native-picker is supported');
const appDir = resolve(appArg), engineRoot = resolve(engineArg), nativePicker = flags.includes('--native-picker');
const corpus = JSON.parse(readFileSync(corpusArg, 'utf8')), corpusDir = dirname(corpusArg);
assert.ok(corpus.schema === 'production-multiformat-corpus-v1' && corpus.syntheticOnly === true, 'declared synthetic corpus required');
const input = format => {
  const row = corpus.documents.find(value => value.format === format); assert.ok(row, 'synthetic corpus format: ' + format);
  const file = resolve(corpusDir, row.path), local = relative(corpusDir, file);
  assert.ok(local && local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local), 'source stays in the declared corpus');
  assert.equal(readFileSync(file).length, row.byteLength, 'existing corpus byte length'); return { ...row, file };
};
const textInput = input('txt'), visualInput = input(corpus.documents.some(row => row.format === 'png') ? 'png' : 'pdf');
const planned = ['initial-local-entry','m21-enabled','native-configuration-read','local-engine-selector','native-save-confirmed','complete-client-readoption','same-private-native-configuration','approved-native-connection','actual-NER-ORT-doctor','m21-kept-on','normal-text-review','actual-text-review-state','text-unsigned-denied','text-cancel','normal-visual-review','actual-visual-state','visual-source-UI-boundary','visual-cancel','no-page-exceptions','normal-owned-quit'];
const results = new Map(); let artifact, current, failure;
const check = (ok, detail) => { results.set(current, { id: current, status: ok ? 'PASS' : 'FAIL', ...(detail ? { detail } : {}) }); console.log((ok ? 'PASS ' : 'FAIL ') + current); assert.ok(ok, current); };
const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
try {
  await withCandidatePage(appDir, async ({ page, root }) => {
    artifact = root; const errors = []; page.on('pageerror', error => errors.push(error.message));
    const request = async (path, body) => page.evaluate(async ({ path, body }) => {
      const reply = await window.dsGui.runtimeRequest(path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body));
      const value = JSON.parse(reply.body); if (!reply.ok || value.ok === false) throw Error(value.error?.message || value.error || value.code || 'native request failed'); return value;
    }, { path, body });
    const privacy = (action, body) => request('/v1/dsh/plugin-api/api/juscite-workspace/privacy/' + action, body);
    const source = async name => { const value = await privacy('sources?pageSize=500'); const found = value.sources.find(row => row.displayName === name); assert.ok(found, 'actual registered source'); return found; };
    const reviewState = async review => {
      const url = new URL('api/state', review.reviewUrl); assert.equal(url.protocol, 'http:'); assert.equal(url.hostname, '127.0.0.1');
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) }); assert.ok(response.ok); return response.json();
    };
    current = 'initial-local-entry'; const firstRun = page.getByRole('dialog').filter({ has: page.locator('#initial-setup-title') });
    await firstRun.getByRole('button', { name: '先使用本机脱敏', exact: true }).click(); await page.getByRole('heading', { name: '本机隐私保护', exact: true }).waitFor();
    check(!await firstRun.isVisible() && (await request('/v1/runtime/models')).configured === false);
    current = 'm21-enabled'; await page.getByRole('button', { name: '一键开启隐私保护', exact: true }).click(); await page.getByRole('button', { name: '关闭隐私保护', exact: true }).waitFor({ timeout: 40000 }); check((await request('/v1/juscite.airplane.gate/state')).enabled === true);
    current = 'native-configuration-read'; const before = await page.evaluate(() => window.dsGui.getAnonymizerConfiguration()), settingsBefore = await page.evaluate(() => window.dsGui.getSettings());
    const access = await request('/v1/dsh/plugin-api/api/juscite-workspace/access/status'); check(!before.readonly && access.enabled === false, 'fresh isolated profile has no access protection; the real save still calls its native permission owner');
    await page.getByRole('button', { name: '引擎与资料管理', exact: true }).click(); const engineField = page.getByLabel('本机引擎包目录', { exact: true }); await engineField.waitFor();
    current = 'local-engine-selector';
    if (nativePicker) {
      console.log('WAIT_NATIVE_PICKER=' + JSON.stringify({ engineRoot, timeoutMs: 120000 }));
      await page.getByRole('button', { name: '选择本机引擎包目录', exact: true }).click();
      // This operator window is only for root's Sky directory dialog, not a backend budget.
      await page.waitForFunction(value => document.querySelector('[aria-label="本机引擎包目录"]').value === value, engineRoot, { timeout: 120000 });
    } else await engineField.fill(engineRoot);
    check(samePath(await engineField.inputValue(), engineRoot), nativePicker ? 'actual native directory dialog' : 'actual normal path input; native directory dialog NOT_RUN');
    current = 'native-save-confirmed'; let confirmation = ''; page.once('dialog', async dialog => { confirmation = dialog.message(); await dialog.accept(); });
    await page.getByRole('button', { name: '保存并重启本机服务', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '已保存并等待到本机服务就绪' }).waitFor({ timeout: 60000 }); check(confirmation === '保存并重新连接本机脱敏服务？进行中的复核将结束，原件和已登记记录会保留。');
    current = 'complete-client-readoption'; const adopted = await waitForCandidateClients(page); writeFileSync(join(root, 'local-engine-client-adoption.json'), JSON.stringify(adopted, null, 2)); check(adopted.debug.failed.length === 0);
    const after = await page.evaluate(() => window.dsGui.getAnonymizerConfiguration()), settingsAfter = await page.evaluate(() => window.dsGui.getSettings());
    current = 'same-private-native-configuration'; check(after.configured && samePath(after.documentReview.engineRoot, engineRoot) && samePath(after.documentReview.nodeExecutable, join(appDir, 'resources/node-runtime/node.exe')) && samePath(after.documentReview.vaultDir, before.documentReview.vaultDir) && samePath(after.documentReview.rulesFile, before.documentReview.rulesFile) && samePath(settingsAfter.workspaceRoot, settingsBefore.workspaceRoot));
    current = 'approved-native-connection'; const manifest = JSON.parse(readFileSync(join(root, 'runtime/dsh-plugins/plugins.json'), 'utf8')), approved = join(appDir, 'resources/anonymizer-runtime/dsh-bundle');
    const bundle = manifest.plugins.find(row => samePath(row.source, approved)); check(Boolean(bundle) && samePath(bundle.config.anonymizerRoot, after.documentReview.anonymizerRoot) && samePath(bundle.config.vaultDir, before.documentReview.vaultDir) && samePath(realpathSync(join(after.documentReview.anonymizerRoot, 'packages/engine/dist')), realpathSync(join(engineRoot, 'app/dist'))));
    writeFileSync(join(root, 'local-engine-native-connection.json'), JSON.stringify({ before: before.documentReview, after: after.documentReview, approvedSource: bundle.source, workspaceUnchanged: settingsAfter.workspaceRoot === settingsBefore.workspaceRoot }, null, 2));
    current = 'actual-NER-ORT-doctor'; await page.getByRole('button', { name: '检查引擎就绪', exact: true }).click(); await page.getByRole('status').filter({ hasText: '本机模型与运行依赖已核验' }).waitFor({ timeout: 40000 }); check(true, 'normal UI called the actual public doctor; not recognition-quality or signature proof');
    current = 'm21-kept-on'; check((await request('/v1/juscite.airplane.gate/state')).enabled === true && (await request('/v1/runtime/models')).configured === false);
    current = 'normal-text-review'; await page.getByRole('button', { name: '粘贴文字', exact: true }).click(); const text = readFileSync(textInput.file, 'utf8').replace(/^\uFEFF/, ''); assert.ok(text.length > 0 && text.length <= 200000);
    await page.getByLabel('待脱敏文字', { exact: true }).fill(text); await page.getByRole('button', { name: '创建本机复核任务', exact: true }).click(); await page.getByRole('heading', { name: '等待人工复核与签署', exact: true }).waitFor({ timeout: 60000 });
    const textSource = await source('粘贴材料.txt'), textReview = (await privacy('job-review', { id: textSource.id })).review; check(textReview.status === 'review_required' && textReview.deliveryAvailable === false);
    current = 'actual-text-review-state'; check((await reviewState(textReview)).schemaVersion === 'review-state-v0' && await page.getByRole('button', { name: '打开正文本机复核', exact: true }).isVisible());
    current = 'text-unsigned-denied'; await page.getByRole('button', { name: '检查签署并领取文件', exact: true }).click(); await page.getByText('尚无签署后的交付文件，请在本机复核页完成必需项并签署。', { exact: true }).waitFor(); check(await page.getByLabel('已签署脱敏稿', { exact: true }).count() === 0 && !(await privacy('job-collect', { id: textSource.id })).delivery.downloadUrl);
    current = 'text-cancel'; await page.getByRole('button', { name: '取消当前正文任务', exact: true }).click(); await page.getByRole('heading', { name: '已取消', exact: true }).waitFor(); check((await privacy('job-review', { id: textSource.id })).review.status === 'cancelled');
    current = 'normal-visual-review'; await page.getByRole('button', { name: 'Word / 表格 / PDF / 图片', exact: true }).click(); mkdirSync(join(root, 'inputs')); const visualFile = join(root, 'inputs', 'synthetic-local-privacy.' + visualInput.format); copyFileSync(visualInput.file, visualFile);
    const cdp = await page.context().newCDPSession(page); try { const document = await cdp.send('DOM.getDocument'), { nodeId } = await cdp.send('DOM.querySelector', { nodeId: document.root.nodeId, selector: 'input[aria-label="选择原格式脱敏文件"]' }); assert.ok(nodeId); await cdp.send('DOM.setFileInputFiles', { nodeId, files: [visualFile] }); } finally { await cdp.detach(); }
    await page.getByRole('button', { name: '开始本机文件复核', exact: true }).click(); await page.getByRole('heading', { name: '等待人工复核与签署', exact: true }).waitFor({ timeout: 60000 });
    const visualSource = await source(basename(visualFile)), visualReview = (await privacy('job-review', { id: visualSource.id })).review; check(visualReview.status === 'review_required' && visualReview.outputMode === 'irreversible-visual-burn' && !visualReview.deliveryAvailable);
    current = 'actual-visual-state'; const visualState = await reviewState(visualReview); check(visualState.schemaVersion === 'visual-review-state-v1' && visualState.perceptionReady === true && visualState.pages?.length > 0);
    current = 'visual-source-UI-boundary'; await page.getByRole('button', { name: '引擎与资料管理', exact: true }).click(); await page.getByRole('button', { name: '来源与待发', exact: true }).click(); await page.getByRole('button', { name: '查看 ' + basename(visualFile), exact: true }).click();
    await page.getByText('PDF 和图片请在本机视觉复核页逐框处理；输出不可逆，不在此记住文字误报。', { exact: true }).waitFor(); check(await page.getByRole('button', { name: '打开选中记录的本机复核', exact: true }).isVisible() && await page.getByRole('button', { name: '载入本机复核候选', exact: true }).count() === 0);
    await page.screenshot({ path: join(root, 'local-visual-source.png') });
    current = 'visual-cancel'; await page.getByRole('button', { name: '取消 ' + basename(visualFile), exact: true }).click(); await page.getByRole('button', { name: '打开选中记录的本机复核', exact: true }).waitFor({ state: 'hidden' }); const cancelled = (await privacy('job-review', { id: visualSource.id })).review; check(cancelled.status === 'cancelled' && !cancelled.deliveryAvailable && !cancelled.reviewUrl);
    current = 'no-page-exceptions'; check(errors.length === 0, JSON.stringify(errors));
  });
  current = 'normal-owned-quit'; const lifecycle = JSON.parse(readFileSync(join(artifact, 'lifecycle.json'), 'utf8')); check(lifecycle.exitCode === 0 && !lifecycle.events.some(row => row.type === 'owned-emergency-kill'));
} catch (error) { failure = error; if (current && !results.has(current)) results.set(current, { id: current, status: 'FAIL', detail: error.message }); console.error(error.stack); process.exitCode = 1; }
finally {
  const checks = planned.map(id => results.get(id) || { id, status: 'NOT_RUN' });
  if (artifact) writeFileSync(join(artifact, 'local-privacy-ui-results.json'), JSON.stringify({ installed: false, syntheticOnly: true, nativePicker, corpusManifest: corpusArg, engineRoot, checks, failure: failure?.message }, null, 2));
  console.log(`CANDIDATE-LOCAL-PRIVACY-UI ${checks.filter(row => row.status === 'PASS').length}/${planned.length} PASS; ${checks.filter(row => row.status === 'FAIL').length} FAIL; ${checks.filter(row => row.status === 'NOT_RUN').length} NOT_RUN; real human signature and automatic recognition quality NOT_RUN`);
}
