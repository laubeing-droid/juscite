/** Two consumers only: actual candidate native/UI and candidate business/UI.
 * No replacement main, injected bridge, installation, real credentials or profile.
 */
// @cat: 底座
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const repo = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(join(repo, '..', '.tools', 'package.json'))('playwright-core');
const pause = ms => new Promise(done => setTimeout(done, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; } };

/** CDP allowAndName writes to this Session's owned directory, not PW artifacts. */
export async function saveCandidateDownload(root, download, target) {
  const destination = resolve(target), local = relative(resolve(root), destination);
  assert.ok(local && local !== '..' && !local.startsWith('..' + sep) && !isAbsolute(local), 'download target stays inside the owned candidate root');
  // Public path() awaits completion and propagates failed/cancelled downloads.
  // Its basename is the browser GUID; the PW parent path is stale after CDP setup.
  const source = join(root, 'downloads', basename(await download.path()));
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
  return destination;
}

// Both initial native boot and the real model-settings reconnect adopt this pool.
export async function waitForCandidateClients(page, observe = () => {}) {
  const started = performance.now(); let bundles, observed20s = false;
  while (performance.now() - started < 90000) {
    const reply = await page.evaluate(async () => {
      const response = await window.dsGui.runtimeRequest('/v1/dsh/client-bundles', 'GET');
      return { ok: response.ok, value: JSON.parse(response.body) };
    });
    if (!observed20s && performance.now() - started >= 20000) {
      observed20s = true;
      observe('plugins-performance-20s', { elapsedMs: performance.now() - started, phase: reply.value.phase, final: reply.ok && reply.value.phase === 'final' });
    }
    if (reply.ok && reply.value.phase === 'final') { bundles = reply.value; break; }
    await pause(100);
  }
  assert.ok(bundles, 'real complete plugin directory reaches final within existing whole-pool90s budget');
  const backendElapsedMs = performance.now() - started;
  observe('plugins-final', { elapsedMs: backendElapsedMs, within20s: backendElapsedMs <= 20000, bundles: bundles.bundles.length });
  const expected = bundles.bundles.map(row => {
    assert.equal(row.error, null, `real client entry ${row.plugin} has no backend read failure`);
    const id = row.code?.match(/window\.__ModuleLoader__\.load\s*\(\s*\{\s*id\s*:\s*(['"])([^'"]+)\1/)?.[2];
    assert.ok(id, `real client entry ${row.plugin} declares its actual ModuleLoader id`);
    return { plugin: row.plugin, id };
  });
  await page.waitForFunction(() => window.__JUSCITE_SLOTS_DEBUG__?.status === 'done', undefined, { timeout: Math.max(1, 90000 - (performance.now() - started)) });
  const adoption = await page.evaluate(() => ({ debug: window.__JUSCITE_SLOTS_DEBUG__, registered: window.__ModuleLoader__?.registered() ?? [] }));
  const rendererElapsedMs = performance.now() - started;
  const observation = { backendElapsedMs, rendererElapsedMs, backendWithin20s: backendElapsedMs <= 20000, rendererWithin20s: rendererElapsedMs <= 20000, expected, ...adoption };
  observe('renderer-clients-done', observation);
  assert.deepEqual(adoption.debug.failed, [], 'actual renderer reports no boot/client apply failures');
  assert.equal(adoption.debug.bundles, bundles.bundles.length, 'renderer adopted the actual complete client directory');
  assert.deepEqual([...adoption.debug.applied].sort(), expected.map(row => row.id).sort(), 'every actual client row completed its renderer apply');
  assert.ok(expected.every(row => adoption.registered.includes(row.id)), 'every adopted client remains in the actual ModuleLoader');
  return observation;
}

export async function withCandidatePage(appDirectory, task, reuseRoot) {
  const appDir = resolve(appDirectory), executable = join(appDir, 'Juscite.exe');
  const face = join(appDir, 'resources/app.asar.unpacked/juscite');
  assert.ok(existsSync(executable) && existsSync(join(face, 'dist/cli/serve-entry.js')), 'actual candidate executable and runtime required');
  const out = resolve(process.env.JUSCITE_CANDIDATE_OUTPUT_ROOT || join(repo, 'probes/out')); mkdirSync(out, { recursive: true });
  const root = reuseRoot ? resolve(reuseRoot) : mkdtempSync(join(out, 'candidate-product-'));
  assert.ok(dirname(root) === out && basename(root).startsWith('candidate-product-'), 'candidate profiles stay in the owned synthetic output directory');
  for (const part of ['home', 'home/Desktop', 'home/Documents', 'home/AppData/Roaming', 'home/AppData/Local', 'tmp', 'dsh', 'shell', 'runtime', 'exports', 'downloads']) mkdirSync(join(root, part), { recursive: true });
  // A native restart publishes a new endpoint asynchronously in this same profile.
  rmSync(join(root, 'shell/DevToolsActivePort'), { force: true });
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home/AppData/Roaming'), LOCALAPPDATA: join(root, 'home/AppData/Local'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_ROOT: root, JUSCITE_SKIP_LOCAL_ENV: '1' });
  console.log('ARTIFACTS=' + root);
  const started = performance.now(), events = [], owned = new Set();
  const mark = (type, detail = {}) => events.push({ type, ms: performance.now() - started, ...detail });
  let stdout = '', stderr = '', browser, page, cdp, childClosed = false, failure;
  const child = spawn(executable, ['--user-data-dir=' + join(root, 'shell'), '--remote-debugging-port=0'], { cwd: root, env, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
  mark('spawn', { pid: child.pid });
  console.log('CANDIDATE_PID=' + child.pid);
  const closed = new Promise(done => child.once('close', (code, signal) => { childClosed = true; mark('close', { code, signal }); done(); }));
  child.once('error', error => { failure ||= error; mark('spawn-error', { message: error.message }); });
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const readLog = () => existsSync(join(root, 'shell/shell.log')) ? readFileSync(join(root, 'shell/shell.log'), 'utf8') : '';
  const collectRuntimePids = () => { for (const match of readLog().matchAll(/spawn: pid=(\d+)/g)) owned.add(Number(match[1])); };
  const request = async (path, method = 'GET', body) => page.evaluate(async ({ path, method, body }) => {
    const reply = await window.dsGui.runtimeRequest(path, method, body === undefined ? undefined : JSON.stringify(body));
    return { ok: reply.ok, status: reply.status, value: JSON.parse(reply.body) };
  }, { path, method, body });
  try {
    // Electron45.5 writes this into DIR_SESSION_DATA, which defaults to the exact
    // --user-data-dir already pinned before product JS. CDP transport observation
    // is separate from the product's original10s RuntimeSupervisor budget.
    const deadline = started + 60000; let endpoint;
    while (performance.now() < deadline && !childClosed && !failure) {
      const active = join(root, 'shell/DevToolsActivePort');
      let activePort;
      try { activePort = readFileSync(active, 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error; }
      if (activePort) {
        const [port, path] = activePort.trim().split(/\r?\n/);
        if (/^\d+$/.test(port) && path?.startsWith('/devtools/browser/')) { endpoint = 'ws://127.0.0.1:' + port + path; break; }
      }
      await pause(50);
    }
    assert.ok(endpoint, 'owned candidate CDP transport observed within bounded60s; not a cold-start performance assertion');
    browser = await chromium.connectOverCDP(endpoint, { timeout: Math.max(1, deadline - performance.now()) });
    cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: join(root, 'downloads'), eventsEnabled: true });
    while (performance.now() < deadline) {
      page = browser.contexts().flatMap(context => context.pages()).find(value => value.url().startsWith('file:'));
      if (page) break;
      await pause(50);
    }
    assert.ok(page, 'actual packaged renderer page on owned CDP transport');
    page.setDefaultTimeout(12000);
    await page.waitForFunction(() => typeof window.dsGui?.runtimeRequest === 'function', undefined, { timeout: Math.max(1, deadline - performance.now()) });
    mark('cdp-page-attached');
    const runtimeObservation = performance.now(); let info;
    while (performance.now() - runtimeObservation < 10000) {
      try { const reply = await request('/v1/runtime/info'); if (reply.ok) { info = reply.value; break; } }
      catch (error) { if (childClosed) throw error; }
      await pause(50);
    }
    assert.ok(info, 'normal candidate runtime API is available');
    assert.equal(resolve(info.dataDir).toLowerCase(), join(root, 'runtime').toLowerCase(), 'actual runtime has owned data root');
    let nativeStart, nativeReady;
    for (let attempt = 0; attempt < 20; attempt++) {
      const lines = readLog().split('\n').slice(0,-1).map(line => JSON.parse(line));
      nativeStart = lines.find(row => row.category === 'runtime' && row.message.startsWith('spawn: about to spawn'));
      nativeReady = lines.find(row => row.category === 'runtime' && row.message.startsWith('runtime ready (generation'));
      if (nativeStart && nativeReady) break;
      await pause(50);
    }
    assert.ok(nativeStart && nativeReady, 'actual native supervisor records its spawn/readiness');
    const runtimeStartupMs = Date.parse(nativeReady.ts) - Date.parse(nativeStart.ts);
    assert.ok(runtimeStartupMs >= 0 && runtimeStartupMs <= 10000, 'original native R preferred+fallback10s budget');
    mark('runtime-ready', { nativeSupervisorElapsedMs: runtimeStartupMs });
    await waitForCandidateClients(page, mark);
    const legalDialog = page.getByRole('dialog', { name: '当前版本用户协议与免责', exact: true });
    if (await legalDialog.count()) {
      await legalDialog.waitFor();
      const version = (await legalDialog.locator('h2').innerText()).split(' · ').at(-1);
      const before = await page.evaluate(() => window.dsGui.getSettings());
      assert.equal(await legalDialog.getByLabel('同意当前版本协议', { exact: true }).isChecked(), false, 'owned test profile must explicitly choose acceptance');
      await legalDialog.screenshot({ path: join(root, 'legal-confirmation.png') });
      await legalDialog.getByLabel('同意当前版本协议', { exact: true }).check();
      await legalDialog.getByRole('button', { name: '同意并保存', exact: true }).click();
      await legalDialog.waitFor({ state: 'hidden' });
      const accepted = await page.evaluate(() => window.dsGui.getSettings());
      assert.equal(accepted.legalConsent?.kind, 'accepted');
      assert.equal(accepted.legalConsent.version, version);
      mark('legal-explicit-acceptance', { version, previousVersion: before.legalConsent?.version ?? null, acceptedAt: accepted.legalConsent.acceptedAt });
    }
    const manifest = JSON.parse(readFileSync(join(root, 'runtime/dsh-plugins/plugins.json'), 'utf8'));
    const enabledPlugins = manifest.plugins.filter(row => row.disabled !== true).length;
    let poolReport;
    for (let attempt = 0; attempt < 20; attempt++) {
      const lines = readLog().split('\n').slice(0,-1).map(line => JSON.parse(line));
      const generationStart = lines.findLastIndex(row => row.category === 'runtime' && row.message.startsWith('spawn: about to spawn'));
      const current = lines.slice(generationStart);
      const report = current.flatMap(row => row.category === 'runtime' ? [...row.message.matchAll(/dsh plugins ready: phase=final elapsed=(\d+)ms \(started=(\d+), failed=(\d+), skipped=(\d+)\)/g)] : []).at(-1);
      if (report) {
        const ready = current.findLast(row => row.category === 'runtime' && row.message.startsWith('runtime ready (generation'));
        poolReport = { generation: Number(ready?.message.match(/generation (\d+)/)?.[1]), enabledPlugins, elapsedMs: Number(report[1]), started: Number(report[2]), failed: Number(report[3]), skipped: Number(report[4]) };
        break;
      }
      await pause(50);
    }
    assert.ok(poolReport, 'current native runtime generation reports final pool counts');
    mark('native-plugin-pool', poolReport);
    assert.equal(poolReport.started, enabledPlugins, 'every actually enabled native manifest plugin started');
    assert.equal(poolReport.failed, 0, 'normal native pool has no failed plugins');
    assert.equal(poolReport.skipped, 0, 'normal native pool has no skipped plugins');
    const knowledge = await request('/v1/dsh/plugin-api/api/juscite-knowledge/status', 'POST', {});
    assert.ok(knowledge.ok && knowledge.value.ok && knowledge.value.ks?.ok, 'normal candidate retains real KS health');
    owned.add(knowledge.value.ks.pid); collectRuntimePids();
    const settings = await page.evaluate(() => window.dsGui.getSettings());
    assert.ok(resolve(settings.workspaceRoot).toLowerCase().startsWith(join(root, 'home').toLowerCase()), 'default workspace is synthetic home');
    mark('callback-start');
    await task({ page, root, appDir, saveDownload: (download, target) => saveCandidateDownload(root, download, target) });
    mark('callback-complete');
  } catch (error) {
    failure ||= error;
    if (page && !page.isClosed()) await page.screenshot({ path: join(root, 'failure.png') }).catch(screenshotError => { mark('screenshot-failed', { message: screenshotError.message }); });
  } finally {
    collectRuntimePids();
    if (page && !page.isClosed()) {
      try { const reply = await request('/v1/dsh/plugin-api/api/juscite-knowledge/status', 'POST', {}); if (reply.ok && reply.value.ks?.pid) owned.add(reply.value.ks.pid); }
      catch (error) { mark('last-KS-observation-unavailable', { message: error.message }); }
    }
    if (!childClosed) {
      // Native Electron45.5 DevToolsManagerDelegate handles Browser.close by
      // Browser::Quit(), so real before-quit awaits maintenance/runtime disposal.
      if (cdp) void cdp.send('Browser.close').catch(error => { mark('quit-channel-closed', { message: error.message }); });
      let timer;
      try { await Promise.race([closed, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('owned candidate did not quit within existing15s shutdown grace')), 15000); })]); }
      catch (error) {
        failure ||= error;
        // Emergency cleanup of this exact spawned tree only; never image-name kill.
        if (!childClosed && child.exitCode === null && child.signalCode === null && child.pid) { const result = spawnSync(join(env.SystemRoot || env.WINDIR, 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { env, windowsHide: true, encoding: 'utf8', timeout: 10000 }); mark('owned-emergency-kill', { status: result.status }); }
        await closed;
      } finally { clearTimeout(timer); }
    }
    collectRuntimePids();
    for (const pid of owned) {
      // Historical PIDs may have been reused during a long UI run. Never kill
      // a PID from a log; emergency termination above uses only the live owned tree.
      if (alive(pid)) failure ||= Error('recorded runtime/KS PID remains present after app close; ownership must be checked: ' + pid);
    }
    if (child.exitCode !== 0) failure ||= Error('candidate exited ' + child.exitCode + ' (' + child.signalCode + ')');
    writeFileSync(join(root, 'candidate.stdout.log'), stdout); writeFileSync(join(root, 'candidate.stderr.log'), stderr);
    writeFileSync(join(root, 'lifecycle.json'), JSON.stringify({ appDir, pid: child.pid, ownedPids: [...owned], exitCode: child.exitCode, failure: failure?.message, events }, null, 2));
  }
  if (failure) throw failure;
  return { root };
}

/** One loopback provider fixture reused by the two actual-candidate consumers. */
export async function createCandidateModelFixture() {
  const model = 'synthetic-business-20261204', hits = [], sockets = new Set();
  const state = { mode:'success',failedSecond:false,modelsRequests:0,cacheRequests:0,templateId:'',renderCalls:0,toolResultReads:0,chatRequests:[] };
  const server = createServer(async (request, response) => {
    try {
      response.setHeader('access-control-allow-origin','*'); response.setHeader('access-control-allow-headers','*');
      if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
      if (request.method === 'GET' && request.url === '/synthetic-cache') { state.cacheRequests++; response.setHeader('cache-control','public,max-age=3600'); response.setHeader('content-type','text/plain'); return response.end('synthetic-cache-only '.repeat(8192)); }
      if (request.method === 'GET' && request.url === '/v1/models') { state.modelsRequests++; response.setHeader('content-type','application/json'); return response.end(JSON.stringify({object:'list',data:[{id:model,object:'model',context_window:32768}]})); }
      assert.equal(request.method,'POST'); assert.equal(request.url,'/v1/chat/completions');
      const chunks=[]; for await (const chunk of request) chunks.push(chunk);
      const raw=Buffer.concat(chunks).toString('utf8');
      const body=JSON.parse(raw), userIndex=body.messages.findLastIndex(row=>row.role==='user'), user=body.messages[userIndex];
      const prompt=typeof user.content==='string'?user.content:user.content.map(row=>row.text||'').join('');
      // The review strategy and party profile precede the instruction. Only a full instruction line
      // can select a phase, never an occurrence inside the JSON-encoded synthetic contract.
      const phase=/^逐项审查当前合同分段。/m.test(prompt)?'segment':/^独立复核当前合同分段及初审意见/m.test(prompt)?'independent':/^联动核查全部分段和独立复核意见/m.test(prompt)?'cross':'other';
      const contextText=phase==='other'?null:prompt.split('\n').find(line=>line.startsWith(phase==='cross'?'{"issues":':'{"start":'));
      const context=phase==='other'?null:JSON.parse(contextText);
      hits.push({phase,start:context?.start,trailingWhitespace:prompt!==prompt.trimEnd(),contextFollowedByText:!!contextText&&!prompt.trimEnd().endsWith(contextText),model:body.model,cookie:request.headers.cookie||'',tools:(body.tools||[]).map(row=>row.function?.name||row.name)});
      if(state.mode==='fail-second'&&phase==='segment'&&context.start>0&&!state.failedSecond){state.failedSecond=true;response.writeHead(400,{'content-type':'application/json'});return response.end(JSON.stringify({error:{message:'synthetic second segment unavailable'}}));}
      response.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
      const frame=(delta,finish_reason=null)=>response.write('data: '+JSON.stringify({id:'synthetic-business-'+hits.length,object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
      frame({role:'assistant'});
      if(state.mode==='hold'&&phase!=='other')return;
      if(state.mode==='chat-compact'){
        const text=body.messages.map(row=>typeof row.content==='string'?row.content:(row.content||[]).map(part=>part.text||'').join('\n')).join('\n');
        const summary=text.includes('会话压缩助手');
        const reply=summary?'S165-COMPACT-SUMMARY：S165-FACT 合成约定日2030-01-02，仅供隔离测试。':'S165合成聊天'+(state.chatRequests.filter(row=>!row.summary).length+1);
        state.chatRequests.push({summary,bytes:Buffer.byteLength(raw),text,reply});
        frame({content:reply});frame({},'stop');return response.end('data: [DONE]\n\n');
      }
      if(state.mode==='profile-template'){
        const output=body.messages.slice(userIndex+1).findLast(row=>row.role==='tool');
        if(!output){
          const tool=body.tools.find(row=>row.function?.name==='template_render');
          assert.ok(tool?.function.parameters.properties.template_id&&tool.function.parameters.properties.vars,'actual Pi tool catalog must expose template_render schema');
          assert.ok(state.templateId);state.renderCalls++;
          frame({tool_calls:[{index:0,id:'synthetic-profile-'+state.renderCalls,type:'function',function:{name:tool.function.name,arguments:JSON.stringify({template_id:state.templateId,vars:{}})}}]});frame({},'tool_calls');
        }else{
          state.toolResultReads++;
          const actual=typeof output.content==='string'?output.content:output.content.map(part=>part.text||'').join('\n');
          frame({content:'本机模板实际返回：\n'+actual});frame({},'stop');
        }
        return response.end('data: [DONE]\n\n');
      }
      let result='仅供隔离验收的合成模型响应。';
      if(context){const initial=context.issues?.filter(row=>row.source.phase==='segment')||[],at=phase==='cross'?initial[0].start:context.text.includes('付款')?context.text.indexOf('付款'):context.text.indexOf('责任');assert.ok(at>=0);const start=phase==='cross'?at:context.start+at,quote=phase==='cross'?initial[0].quote:context.text.slice(at,at+2);result=JSON.stringify({issues:[{start,end:start+quote.length,quote,replacement:quote+(phase==='segment'?'【合成初审】':phase==='independent'?'【合成独立】':'【合成联动】'),reason:'合成修改意见，不是法律结论',severity:'medium',sources:['合成原文；法律依据待人工核对'],links:phase==='cross'?initial.map(row=>row.id):(context.initial||[]).map(row=>row.id)}]});}
      frame({content:result});frame({},'stop');response.end('data: [DONE]\n\n');
    }catch(error){console.error('SYNTHETIC_MODEL_FIXTURE_ERROR',error.stack||String(error));response.destroy(error);}
  });
  server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  return {origin:'http://127.0.0.1:'+server.address().port,model,hits,state,close:async()=>{for(const socket of sockets)socket.destroy();server.closeAllConnections();await new Promise(done=>server.close(done));}};
}
