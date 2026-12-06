#!/usr/bin/env node
/** Complete non-installed candidate main, actual UI/preload/IPC/R/P.
 * Synthetic homes/data/account and127.0.0.1 fixture only. Never human-signs.
 */
// @cat: 守卫
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withCandidatePage, createCandidateModelFixture, waitForCandidateClients } from './candidate-product-rig.mjs';

const appDir = resolve(process.argv[2] || '');
assert.ok(process.argv[2], 'usage: node probes/probe-candidate-native-ui.mjs <final-app-dir>');
const planned = ['actual-preload','initial-model-unconfigured','normal-settings','model-probe-baseline','profile-save','account-setup','recovery-codes','logout-boundary','logout-owner-denied','wrong-login','normal-login','account-tabs','approved-publication','formal-consent-record','bundled-notices','privacy-normal-entry','privacy-one-click','privacy-model-egress-denied','privacy-no-NER','normal-text-review','unsigned-no-delivery','cancel-real-review','cache-real-priming','cache-normal-clear','operation-log-page','backup-normal-entry','backup-export','backup-prepare','backup-confirmation','backup-restore','restore-relogin','restored-profile','keep3-surface','no-page-exceptions'];
const results = new Map(), password = 'synthetic-candidate-password-164', username = 'synthetic-candidate';
// Product file CSP intentionally denies renderer HTTP, even to loopback. The
// filled-cache -> zero case belongs to the real Electron mini probe, not a CSP bypass.
planned[planned.indexOf('cache-real-priming')] = 'renderer-csp-blocks-direct-network';
planned.splice(planned.indexOf('initial-model-unconfigured')+1,0,'initial-local-privacy');
planned.splice(planned.indexOf('profile-save'),0,'model-applied','template-source-schema');
planned.splice(planned.indexOf('profile-save')+1,0,'profile-chat-render','profile-chat-live');
const baselinePlanned = [...planned], gatewayPlanned = ['normal-mcp-center','normal-skills-management'];
planned.splice(planned.indexOf('template-source-schema'),0,...gatewayPlanned);
const check = (id, ok, detail) => { results.set(id, { id, status: ok ? 'PASS' : 'FAIL', ...(detail ? { detail } : {}) }); console.log((ok ? 'PASS ' : 'FAIL ') + id); assert.ok(ok, id); };
async function waitForAsync(page, predicate, arg, timeout = 12000) {
  let stopped = false, timer;
  try {
    await Promise.race([(async () => {
      while (!stopped) {
        if (await page.evaluate(predicate, arg)) return;
        if (!stopped) await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      }
    })(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('async UI condition exceeded ' + timeout + 'ms operation budget')), timeout); })]);
  } finally { stopped = true; clearTimeout(timer); }
}
// Same stateless SDK transport as probe-137-gateway-ui; only127, no public source call.
async function createMcpFixture() {
  const sdk = join(appDir,'resources/app.asar.unpacked/juscite/node_modules/@modelcontextprotocol/sdk/dist/esm/server');
  const { McpServer } = await import(pathToFileURL(join(sdk,'mcp.js')).href);
  const { StreamableHTTPServerTransport } = await import(pathToFileURL(join(sdk,'streamableHttp.js')).href);
  const hits = [], active = new Set();
  const server = createServer(async (req,res) => {
    try {
      if (req.url !== '/mcp') { res.writeHead(404); res.end(); return; }
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString('utf8'), body = raw ? JSON.parse(raw) : undefined;
      const authenticated = req.headers.authorization === 'Bearer synthetic-native-mcp-137';
      hits.push({method:req.method,rpc:body?.method,authenticated});
      if (!authenticated) { res.writeHead(401,{'content-type':'application/json'}); res.end(JSON.stringify({error:'Unauthorized synthetic MCP'})); return; }
      const mcp = new McpServer({name:'synthetic-native-mcp-137',version:'1'});
      const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      active.add(mcp);
      mcp.registerTool('source_quote',{description:'Synthetic source; no legal authority',inputSchema:{},annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false}},() => ({content:[{type:'text',text:'仅为合成资料，无法律效力。'}]}));
      res.on('close',() => { void mcp.close().finally(() => active.delete(mcp)); });
      await mcp.connect(transport); await transport.handleRequest(req,res,body);
    } catch (error) { if (!res.headersSent) res.writeHead(500); res.end(error.message); }
  });
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  return {url:'http://127.0.0.1:'+server.address().port+'/mcp',hits,async close() { server.closeAllConnections(); await new Promise(done => server.close(done)); await Promise.all([...active].map(mcp => mcp.close())); }};
}
let artifact, failure, currentScenario;
const fixture = await createCandidateModelFixture();
let mcpFixture;
try {
  mcpFixture = await createMcpFixture();
  const { origin } = fixture;
  await withCandidatePage(appDir, async ({ page, root }) => {
    artifact = root; const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const request = (path, body) => page.evaluate(async ({ path, body }) => {
      const reply = await window.dsGui.runtimeRequest(path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body));
      return { ok: reply.ok, status: reply.status, value: JSON.parse(reply.body) };
    }, { path, body });
    const dismissSetup = async () => {
      const dialog = page.getByRole('dialog').filter({ has: page.locator('#initial-setup-title') });
      if (await dialog.isVisible()) await dialog.getByRole('button', { name:'关闭',exact:true }).first().click();
    };
    const settings = async tab => {
      await dismissSetup();
      const tabs = page.getByRole('tablist', { name:'设置分类',exact:true });
      if (!await tabs.isVisible()) await page.locator('[data-u6-activity-rail]').getByRole('button', { name:'设置',exact:true }).click();
      await tabs.getByRole('tab', { name:tab,exact:true }).click();
    };
    const leaveSettings = async () => {
      await page.getByRole('button',{name:/^← /}).click();
      await page.getByRole('tablist',{name:'设置分类',exact:true}).waitFor({state:'hidden'});
    };
    const saveProfile = async name => {
      await settings('我的资料'); await page.getByRole('button',{name:'编辑资料',exact:true}).click();
      for (const [label,value] of Object.entries({'姓名':name,'律师事务所或单位':'合成测试律师事务所','执业证号':'SYNTHETIC-ONLY','联系电话':'13800138000','所在城市':'合成测试市','电子邮箱':'synthetic@example.invalid'})) await page.getByLabel(label,{exact:true}).fill(value);
      await page.getByRole('button',{name:'保存资料',exact:true}).click();
      await page.getByRole('status').filter({hasText:'资料已保存'}).waitFor();
    };
    const login = async (secret = password) => {
      await page.getByLabel('登录用户名',{exact:true}).fill(username); await page.getByLabel('登录密码',{exact:true}).fill(secret);
      await page.getByRole('button',{name:'提交',exact:true}).click();
    };
    const stepUp = async () => {
      const dialog = page.getByRole('dialog',{name:'重新验证身份',exact:true});
      try { await dialog.waitFor({timeout:1500}); } catch (error) { if (error.name === 'TimeoutError') return; throw error; }
      await dialog.getByLabel('当前密码（重新验证）',{exact:true}).fill(password); await dialog.getByRole('button',{name:'提交',exact:true}).click();
      await dialog.waitFor({state:'hidden'});
    };
    const probeModel = async (baseUrl = origin+'/v1') => {
      await settings('模型网关'); await page.getByRole('button',{name:/^自定义/}).click();
      await page.locator('[data-model-gateway-models] input[type=password]').fill('synthetic-loopback-model-key');
      await page.getByLabel('接口地址',{exact:true}).fill(baseUrl);
      await page.getByRole('button',{name:'测试连接并拉取清单',exact:true}).click();
    };
    const renderProfileInChat = async expected => {
      const back = page.getByRole('button',{name:/^← /}); if(await back.isVisible())await back.click();
      await page.locator('[data-u6-activity-rail]').getByRole('button',{name:'工作台',exact:true}).click();
      await page.locator('textarea').last().fill('请调用已提供的合成落款模板，使用当前已保存资料生成并展示文书落款，不得自行编造身份。');
      await page.getByRole('button',{name:'发送',exact:true}).click();
      await page.locator('[data-message-anchor] .ds-chat-answer').filter({hasText:'本机模板实际返回：'}).filter({hasText:expected}).last().waitFor({timeout:60000});
      await page.getByRole('button',{name:'停止',exact:true}).waitFor({state:'hidden'});
    };
    check('actual-preload', await page.evaluate(() => window.dsGui.platform === 'win32' && typeof window.dsGui.backupAction === 'function' && typeof window.dsGui.getMaintenanceState === 'function'));
    const capability = await request('/v1/runtime/models'); check('initial-model-unconfigured', capability.ok && capability.value.configured === false);
    const firstRun = page.getByRole('dialog').filter({has:page.locator('#initial-setup-title')});
    await firstRun.getByRole('button',{name:'先使用本机脱敏',exact:true}).click();
    await page.getByRole('heading',{name:'本机隐私保护',exact:true}).waitFor();
    check('initial-local-privacy', !await firstRun.isVisible() && (await request('/v1/runtime/models')).value.configured === false && fixture.state.modelsRequests === 0);
    await page.screenshot({path:join(root,'native-first-local-privacy.png')});
    await settings('我的资料'); check('normal-settings', await page.locator('[data-professional-profile]').isVisible());
    await probeModel(); await page.getByText('已读取实际模型清单；选择模型并应用后生效。',{exact:true}).waitFor();
    check('model-probe-baseline', fixture.state.modelsRequests > 0);
    await page.getByLabel('默认对话模型',{exact:true}).selectOption(fixture.model); await page.getByRole('button',{name:'使用此模型并重新连接',exact:true}).click();
    await page.getByText(/模型设置已应用/).waitFor();
    const reconnectedClients = await waitForCandidateClients(page);
    writeFileSync(join(root,'model-client-adoption.json'),JSON.stringify(reconnectedClients,null,2));
    check('model-applied',(await request('/v1/runtime/models')).value.configured === true);
    currentScenario = 'normal-mcp-center';
    const gatewayTabs = page.getByRole('tablist',{name:'模型网关',exact:true});
    assert.deepEqual(await gatewayTabs.getByRole('tab').allTextContents(),['模型','法律数据 MCP','技能']);
    await gatewayTabs.getByRole('tab',{name:'法律数据 MCP',exact:true}).click();
    for (const name of ['北大法宝','威科先行','企查查','天眼查']) {
      const card = page.getByRole('region',{name:name+'连接器',exact:true});
      await card.waitFor(); assert.equal(await card.getByRole('checkbox',{name:'启用'+name,exact:true}).isChecked(),false);
      assert.ok(await card.getByRole('link',{name:'申请 Token · 官方说明',exact:true}).getAttribute('href'));
    }
    assert.ok(!(await page.locator('[data-mcp-gateway]').innerText()).includes('元典'));
    await page.getByLabel('自定义MCP名称',{exact:true}).fill('synthetic-native-137');
    await page.getByLabel('自定义MCP地址',{exact:true}).fill(mcpFixture.url);
    await page.getByRole('region',{name:'自定义 MCP 连接',exact:true}).locator('input[type=password]').fill('synthetic-native-mcp-137');
    await page.getByRole('button',{name:'保存自定义连接',exact:true}).click();
    await page.getByRole('status').filter({hasText:'自定义连接已保存在本机，默认关闭'}).waitFor();
    await waitForCandidateClients(page);
    const mcpCard = page.locator('[data-mcp-connection="synthetic-native-137"]');
    assert.equal(await mcpCard.getByRole('checkbox',{name:'启用synthetic-native-137',exact:true}).isChecked(),false);
    assert.equal(mcpFixture.hits.length,0,'saving a default-off source sends no MCP request');
    await mcpCard.getByRole('button',{name:'启用并测试synthetic-native-137',exact:true}).click();
    await page.getByRole('status').filter({hasText:'synthetic-native-137连接成功，实际读取 1 个工具'}).waitFor({timeout:60000});
    await waitForCandidateClients(page);
    const mcpCatalog = await request('/v1/runtime/mcp/catalog');
    assert.ok(mcpCatalog.ok && mcpCatalog.value.servers.some(server => server.id === 'synthetic-native-137' && server.status === 'connected'));
    assert.ok(mcpCatalog.value.tools.some(tool => tool.toolId === 'synthetic-native-137/source_quote'));
    assert.ok(mcpFixture.hits.some(hit => hit.rpc === 'initialize' && hit.authenticated) && mcpFixture.hits.some(hit => hit.rpc === 'tools/list' && hit.authenticated));
    await leaveSettings(); await settings('模型网关');
    await gatewayTabs.getByRole('tab',{name:'法律数据 MCP',exact:true}).click(); await mcpCard.waitFor();
    const savedMcp = await page.evaluate(async () => JSON.parse((await window.dsGui.getDeepseekConfigFile()).content));
    check('normal-mcp-center',await mcpCard.getByRole('checkbox',{name:'启用synthetic-native-137',exact:true}).isChecked() && savedMcp.servers['synthetic-native-137'].url === mcpFixture.url && savedMcp.servers['synthetic-native-137'].enabled === true);
    await page.screenshot({path:join(root,'native-mcp-center.png')});
    currentScenario = 'normal-skills-management';
    await gatewayTabs.getByRole('tab',{name:'技能',exact:true}).click();
    const skills = page.locator('[data-skills-panel]'), skillPath = '/v1/dsh/plugin-api/api/juscite-skills-catalog/';
    await skills.getByRole('heading',{name:'本机技能',exact:true}).waitFor();
    const skillCatalog = await request(skillPath+'list'), packagedSkill = skillCatalog.value.skills.find(skill => skill.id === 'contract-review');
    assert.ok(skillCatalog.ok && packagedSkill && packagedSkill.enabled !== false);
    assert.equal(resolve(packagedSkill.root).toLowerCase(),resolve(join(appDir,'resources/skills/contract-review')).toLowerCase());
    await skills.getByLabel('搜索技能',{exact:true}).fill(packagedSkill.id);
    await skills.getByText(packagedSkill.description,{exact:true}).waitFor();
    const skillToggle = skills.getByRole('checkbox',{name:'启用'+packagedSkill.name,exact:true});
    assert.equal(await skillToggle.isChecked(),true);
    await skillToggle.click(); await skills.getByText('已关闭',{exact:true}).waitFor();
    const disabled = await request(skillPath+'resolve-turn',{prompt:'/contractreview',filePaths:[]});
    assert.ok(disabled.ok && !disabled.value.activeSkillIds.includes(packagedSkill.id));
    await leaveSettings(); await settings('模型网关');
    await gatewayTabs.getByRole('tab',{name:'技能',exact:true}).click(); await skillToggle.waitFor();
    assert.equal(await skillToggle.isChecked(),false,'normal settings reopen reads persisted disabled state');
    assert.equal((await request(skillPath+'list')).value.skills.find(skill => skill.id === packagedSkill.id).enabled,false);
    await skillToggle.click(); await skills.getByLabel('搜索技能',{exact:true}).fill(packagedSkill.id);
    await skills.getByText('已启用',{exact:true}).waitFor();
    const enabled = await request(skillPath+'resolve-turn',{prompt:'/contractreview',filePaths:[]});
    check('normal-skills-management',enabled.ok && enabled.value.activeSkillIds.includes(packagedSkill.id) && enabled.value.injectionText?.includes('# 合同审查助手'));
    await page.screenshot({path:join(root,'native-skills-management.png')});
    currentScenario = undefined;
    const source=readFileSync(join(appDir,'resources/app.asar.unpacked/juscite/plugins/dsh-engine/docs/index.js'),'utf8'),decl=source.slice(source.indexOf("name: 'template_render'"),source.indexOf("name: 'template_render'")+1800);
    check('template-source-schema',decl.includes('template_id:')&&decl.includes('vars:')&&decl.includes('required: true'));
    await saveProfile('合成备份律师甲'); const profile = await request('/v1/dsh/plugin-api/api/juscite-workspace/profile'); check('profile-save', profile.value.profile.name === '合成备份律师甲');
    const seeded=await request('/v1/dsh/plugin-api/api/juscite-docs/templates/create',{name:'候选合成落款模板',kind:'函件',body:'{{律师姓名}}\n{{律师身份}}\n{{律师事务所}}\n{{执业证号}}\n落款：{{落款}}'});assert.ok(seeded.ok);
    fixture.state.templateId=seeded.value.template.id;fixture.state.mode='profile-template';
    await renderProfileInChat('合成测试律师事务所　执业律师　合成备份律师甲');check('profile-chat-render',fixture.state.renderCalls===1&&fixture.state.toolResultReads===1);
    await saveProfile('合成当前资料律师丙');await renderProfileInChat('合成测试律师事务所　执业律师　合成当前资料律师丙');check('profile-chat-live',fixture.state.renderCalls===2&&fixture.state.toolResultReads===2);
    fixture.state.mode='success';await saveProfile('合成备份律师甲');
    await page.getByRole('button',{name:'设置访问保护',exact:true}).click();
    await page.getByLabel('用户名（3–32位字母、数字或 . _ -）',{exact:true}).fill(username);
    await page.getByLabel('密码（至少8位）',{exact:true}).fill(password); await page.getByLabel('再次输入密码',{exact:true}).fill(password);
    await page.getByRole('button',{name:'提交',exact:true}).click();
    const codes = page.getByLabel('一次性恢复码',{exact:true}); await codes.waitFor();
    check('account-setup', (await request('/v1/dsh/plugin-api/api/juscite-workspace/access/status')).value.enabled === true);
    check('recovery-codes', (await codes.inputValue()).trim().split(/\s+/).length === 8);
    await page.getByRole('button',{name:'已保存恢复码',exact:true}).click(); await page.getByRole('button',{name:'退出登录',exact:true}).click();
    await page.getByRole('heading',{name:'Juscite 访问保护',exact:true}).waitFor();
    await page.getByLabel('登录用户名',{exact:true}).waitFor({timeout:12000}); check('logout-boundary', await page.getByLabel('登录用户名',{exact:true}).isVisible());
    check('logout-owner-denied', (await request('/v1/dsh/plugin-api/api/juscite-workspace/profile')).status === 401);
    await login('synthetic-wrong-password'); await page.getByRole('alert').waitFor();
    check('wrong-login', (await request('/v1/dsh/plugin-api/api/juscite-workspace/access/status')).value.authenticated === false);
    await login(); await page.getByRole('heading',{name:'Juscite 访问保护',exact:true}).waitFor({state:'hidden'}); await dismissSetup(); await settings('我的资料');
    check('normal-login', (await request('/v1/dsh/plugin-api/api/juscite-workspace/access/status')).value.authenticated === true);
    await page.getByRole('button',{name:'账户与安全',exact:true}).click(); const account = page.getByRole('dialog',{name:'账户与安全',exact:true});
    check('account-tabs', await account.getByRole('tab').count() === 5); await account.getByRole('button',{name:'关闭弹窗',exact:true}).click();
    await settings('用户协议与免责'); await page.getByRole('tab',{name:'用户协议',exact:true}).waitFor();
    check('approved-publication', await page.getByText('当前版本正式文本。',{exact:false}).isVisible());
    await page.getByText('已同意此版本协议',{exact:false}).waitFor();
    await waitForAsync(page, async () => { const consent=(await window.dsGui.getSettings()).legalConsent; return consent?.kind === 'accepted' && consent.version === '2026-12-06.1'; }); check('formal-consent-record',true);
    await page.getByRole('button',{name:'查看随附第三方许可声明',exact:true}).click(); const notices = await page.getByLabel('随附第三方许可声明全文',{exact:true}).innerText();
    check('bundled-notices', notices === readFileSync(join(appDir,'resources/document/THIRD-PARTY-NOTICES.md'),'utf8'));
    await page.getByRole('button',{name:'打开本机脱敏',exact:true}).first().click(); await page.getByRole('heading',{name:'本机隐私保护',exact:true}).waitFor(); check('privacy-normal-entry',true);
    await page.getByRole('button',{name:'一键开启隐私保护',exact:true}).click(); await stepUp(); await page.getByRole('button',{name:'关闭隐私保护',exact:true}).waitFor();
    check('privacy-one-click', (await request('/v1/juscite.airplane.gate/state')).value.enabled === true);
    await page.screenshot({path:join(root,'native-privacy-main.png')});
    const before = fixture.state.modelsRequests; await probeModel('https://synthetic-egress.invalid/v1');
    await page.locator('[data-model-gateway-models]').getByText(/隐私|离线|联网.*拒绝/).first().waitFor(); check('privacy-model-egress-denied',fixture.state.modelsRequests === before);
    await page.getByRole('button',{name:'打开本机脱敏',exact:true}).first().click(); await page.getByRole('heading',{name:'本机隐私保护',exact:true}).waitFor();
    // State polling is unverified; the explicit UI action runs the public doctor.
    await page.getByRole('button',{name:'引擎与资料管理',exact:true}).click();
    await page.getByRole('button',{name:'检查引擎就绪',exact:true}).click();
    await page.getByRole('status').filter({hasText:'当前缺少可分发 NER 模型，能复核但不能签署交付。'}).waitFor({timeout:30000});
    await page.getByRole('button',{name:'刷新状态',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'缺少可分发 NER 模型'}).waitFor();
    check('privacy-no-NER', await page.getByRole('alert').filter({hasText:'缺少可分发 NER 模型'}).isVisible());
    await page.getByRole('button',{name:'粘贴文字',exact:true}).click(); await page.getByLabel('待脱敏文字',{exact:true}).fill('合成律师测试甲，合成电话13800138000，仅供本机复核。');
    await page.getByRole('button',{name:'创建本机复核任务',exact:true}).click(); await page.getByRole('heading',{name:'等待人工复核与签署',exact:true}).waitFor({timeout:40000}); check('normal-text-review',true);
    // Do not openExternal: that would launch the user's default browser profile.
    await page.getByRole('button',{name:'检查签署并领取文件',exact:true}).click();
    await page.getByText('尚无签署后的交付文件，请在本机复核页完成必需项并签署。',{exact:true}).waitFor();
    check('unsigned-no-delivery',await page.getByLabel('已签署脱敏稿',{exact:true}).count() === 0);
    await page.getByRole('button',{name:'取消当前正文任务',exact:true}).click(); await page.getByRole('heading',{name:'已取消',exact:true}).waitFor(); check('cancel-real-review',true);
    await page.getByRole('button',{name:'关闭隐私保护',exact:true}).click(); await stepUp(); await page.getByRole('button',{name:'一键开启隐私保护',exact:true}).waitFor();
    const beforeDirect = fixture.state.cacheRequests;
    const csp = await page.evaluate(async url => {
      const origin = new URL(url).origin;
      let onViolation, timer;
      const violation = new Promise(done => {
        onViolation = event => {
          if (event.effectiveDirective === 'connect-src' && (event.blockedURI === origin || event.blockedURI === url)) {
            done({directive:event.effectiveDirective,disposition:event.disposition});
          }
        };
        document.addEventListener('securitypolicyviolation',onViolation);
        timer = setTimeout(() => done(null),5000);
      });
      try {
        let rejected = false;
        try { await fetch(url); } catch (error) { rejected = error instanceof TypeError; }
        return {rejected,violation:await violation};
      } finally { clearTimeout(timer); document.removeEventListener('securitypolicyviolation',onViolation); }
    },origin+'/synthetic-cache');
    check('renderer-csp-blocks-direct-network',csp.rejected && csp.violation?.directive === 'connect-src' && csp.violation.disposition === 'enforce' && fixture.state.cacheRequests === beforeDirect);
    await settings('数据与缓存'); await page.getByRole('button',{name:'清理 HTTP 缓存',exact:true}).click();
    await page.getByRole('dialog',{name:'确认清理缓存',exact:true}).getByRole('button',{name:'确认清理 HTTP 缓存',exact:true}).click();
    await page.getByRole('status').filter({hasText:'HTTP 缓存已清理'}).waitFor(); check('cache-normal-clear',(await page.evaluate(() => window.dsGui.getCacheState())).bytes === 0);
    await settings('操作日志'); await page.getByText('shell.http-cache.cleared',{exact:true}).first().waitFor(); check('operation-log-page',true);
    await settings('数据备份'); await page.getByRole('heading',{name:'备份与恢复',exact:true}).waitFor(); check('backup-normal-entry',true);
    await page.getByRole('button',{name:'开始导出',exact:true}).click(); await page.getByLabel('归档位置',{exact:true}).waitFor({timeout:60000}); const archive = await page.getByLabel('归档位置',{exact:true}).inputValue();
    check('backup-export', existsSync(archive) && !relative(root,archive).startsWith('..'));
    await saveProfile('合成恢复前律师乙'); await settings('数据备份');
    // Playwright's remote CDP upload uses in-memory File payloads. Electron's
    // real webUtils requires a disk-backed File, so use Chromium's local-path API.
    const filePicker = await page.context().newCDPSession(page);
    try {
      const {root:document} = await filePicker.send('DOM.getDocument');
      const {nodeId} = await filePicker.send('DOM.querySelector',{nodeId:document.nodeId,selector:'input[aria-label="选择本机备份ZIP"]'});
      assert.ok(nodeId,'actual normal backup file input exists');
      await filePicker.send('DOM.setFileInputFiles',{nodeId,files:[archive]});
    } finally { await filePicker.detach(); }
    await page.getByLabel('恢复方式',{exact:true}).selectOption('replace'); await page.getByRole('button',{name:'校验并预览',exact:true}).click();
    await page.getByRole('region',{name:'恢复预览',exact:true}).waitFor({timeout:60000}); check('backup-prepare',true);
    await page.getByRole('button',{name:'核对并准备恢复',exact:true}).click(); const confirm = page.getByRole('alertdialog',{name:'确认本机恢复',exact:true});
    check('backup-confirmation',await confirm.getByRole('button',{name:'验证身份并执行',exact:true}).isDisabled());
    await confirm.getByRole('checkbox').check(); await confirm.getByRole('button',{name:'验证身份并执行',exact:true}).click(); await stepUp();
    await waitForAsync(page, async () => { const value=await window.dsGui.getMaintenanceState(); return value.phase === 'completed' && !value.busy && !value.blocked; },undefined,60000); check('backup-restore',true);
    await page.getByLabel('登录用户名',{exact:true}).waitFor(); check('restore-relogin',true); await login(); await page.getByRole('heading',{name:'Juscite 访问保护',exact:true}).waitFor({state:'hidden'}); await dismissSetup();
    await settings('我的资料'); await page.getByText('合成备份律师甲',{exact:true}).first().waitFor(); check('restored-profile',(await request('/v1/dsh/plugin-api/api/juscite-workspace/profile')).value.profile.name === '合成备份律师甲');
    await settings('数据备份'); await page.getByRole('button',{name:'刷新回滚点',exact:true}).click(); await page.getByText('回滚点 1',{exact:true}).waitFor(); check('keep3-surface',await page.getByRole('button',{name:'从此点回滚',exact:true}).count() <= 3);
    await page.screenshot({path:join(root,'native-backup-final.png')}); check('no-page-exceptions',errors.length === 0,JSON.stringify(errors));
  });
} catch (error) { failure = error; if (currentScenario && !results.has(currentScenario)) results.set(currentScenario,{id:currentScenario,status:'FAIL',detail:error.message}); console.error(error.stack); process.exitCode = 1; }
finally {
  await mcpFixture?.close();
  await fixture.close();
  const rows = planned.map(id => results.get(id) || {id,status:'NOT_RUN'});
  const families = {baseline39:rows.filter(row => baselinePlanned.includes(row.id)),gateway137:rows.filter(row => gatewayPlanned.includes(row.id))};
  if (artifact) writeFileSync(join(artifact,'native-ui-results.json'),JSON.stringify({installed:false,syntheticOnly:true,checks:rows,families,failure:failure?.message},null,2));
  for (const [name,items] of Object.entries(families)) console.log(name+': '+items.filter(row => row.status === 'PASS').length+'/'+items.length+' PASS; '+items.filter(row => row.status === 'FAIL').length+' FAIL; '+items.filter(row => row.status === 'NOT_RUN').length+' NOT_RUN');
  console.log('CANDIDATE-NATIVE-UI '+rows.filter(row=>row.status==='PASS').length+'/'+planned.length+' PASS; '+rows.filter(row=>row.status==='FAIL').length+' FAIL; '+rows.filter(row=>row.status==='NOT_RUN').length+' NOT_RUN; installation/upgrade/cross-user NOT_RUN');
}
