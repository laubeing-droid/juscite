#!/usr/bin/env node
/** Real candidate EXE -> AppShell/AppDrawer -> real preload/IPC -> actual R/P.
 * Synthetic local records/provider/SMTP only. No injected window facade, route
 * interception, source-component renderer or business-response mock.
 * Start only in the root coordinator's exclusive candidate acceptance window.
 */
// @cat: 守卫
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withCandidatePage, createCandidateModelFixture, waitForCandidateClients } from './candidate-product-rig.mjs'
import { mailFixture } from './mail-synthetic-fixture.mjs'
import { checkCalculatorNavigation, checkCalculatorRecords } from './calculator-contract.mjs'
import { makeChecks } from './rig.mjs'

const repo = fileURLToPath(new URL('..', import.meta.url)), appDir = resolve(process.argv[2] || '')
assert.ok(process.argv[2], 'usage: node probes/probe-candidate-business-ui.mjs <app-dir>')
const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip')
const { check, finish } = makeChecks(), observed = []
const plannedBusinessChecks = 76
const plannedS165Checks = 6
const addedChecks = ['task-ui-create-edit','task-ui-state-reopen','task-ui-source-delete','consultation-pending-reconciliation','consultation-received-reconciliation','mail-protocol-failure','mail-protocol-retry','mail-privacy-send-denied','mail-no-credential-leak','courier-duplicate-recovery','courier-history-reopen','courier-case-isolation']
console.log('PLANNED_BUSINESS_CHECKS=' + plannedBusinessChecks + '\nPLANNED_S165_CHECKS=' + plannedS165Checks + '\nPLANNED_ADDED_CHECKS=' + addedChecks.length + '\nPLANNED_TOTAL_CHECKS=' + (plannedBusinessChecks + plannedS165Checks + addedChecks.length))
let assertionFailed = false
function verify(id, description, success, detail) {
  observed.push(id); check(id, description, success, detail); assertionFailed ||= !success; assert.ok(success, description)
}
async function waitForAsync(page, predicate, arg) {
  let stopped = false, timer
  try {
    await Promise.race([(async () => {
      while (!stopped) {
        if (await page.evaluate(predicate, arg)) return
        if (!stopped) await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
      }
    })(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('async UI condition exceeded original 12s operation budget')), 12000) })])
  } finally { stopped = true; clearTimeout(timer) }
}
let provider, mail, artifactRoot, mailBackupProof
try {
  provider = await createCandidateModelFixture()
  const { model, hits: modelHits, state } = provider
  mail = await mailFixture()
  await withCandidatePage(appDir, async ({ page, root, saveDownload }) => {
    artifactRoot = root
    const errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(15000)
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
    const label = (name, scope = page) => scope.getByLabel(name, { exact: true })
    const status = text => page.getByRole('status').filter({ hasText: text }).waitFor()
    const refreshHome = async view => {
      const sources = view.locator('details.juscite-home-sources').filter({ has: page.locator('summary', { hasText: /^数据口径与来源状态/ }) })
      if (!await sources.evaluate(node => node.open)) await sources.locator('summary').click()
      await button('刷新全部来源', sources).click()
    }
    // Real native bridge captures the current owner cookie; never extract a
    // cookie/token or make a direct bearer request around the access boundary.
    const request = (path, body, method = body === undefined ? 'GET' : 'POST') => page.evaluate(async input => {
      const result = await window.dsGui.runtimeRequest(input.path, input.method, input.body === undefined ? undefined : JSON.stringify(input.body))
      return { status: result.status, body: JSON.parse(result.body || '{}') }
    }, { path, body, method })
    const api = async (path, body, domain = 'cases') => {
      const result = await request('/v1/dsh/plugin-api/api/juscite-' + domain + path, body)
      assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body
    }
    const open = async id => {
      await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '应用', exact: true }).click()
      await page.locator('[data-app-drawer-row="plugin:' + id + '"]').click()
    }
    const shot = name => page.screenshot({ path: join(root, name + '.png'), fullPage: true })
    // The case form, ledger and home page use the workstation's calendar.
    // Hearings explicitly request Beijing time. They can be a day apart.
    const [today, hearingDay] = await page.evaluate(() => {
      const now = new Date()
      return [now.toLocaleDateString('sv-SE'), now.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })]
    })
    const password = 'SYNTHETIC-BUSINESS-ONLY-20261204'
    const throughStepUp = async ready => {
      const dialog = page.getByRole('dialog', { name: '重新验证身份', exact: true })
      await Promise.race([dialog.waitFor(), ready.waitFor({ timeout: 60000 })])
      if (await dialog.isVisible()) { await label('当前密码（重新验证）', dialog).fill(password); await button('提交', dialog).click(); await dialog.waitFor({ state: 'hidden' }) }
      await ready.waitFor({ timeout: 60000 })
    }

    // Configure the real product through normal settings before enabling access:
    // reconnect intentionally invalidates old sessions, so setup follows it.
    const initial = page.getByRole('dialog').filter({ has: page.locator('#initial-setup-title') })
    await initial.waitFor({ state: 'visible' })
    await initial.getByRole('button', { name: '关闭', exact: true }).first().click()
    await initial.waitFor({ state: 'hidden' })
    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: '模型网关', exact: true }).click()
    await page.getByRole('button', { name: /^自定义/ }).click()
    await page.locator('[data-model-gateway-models] input[type=password]').fill('synthetic-business-provider-key')
    await label('接口地址').fill(provider.origin + '/v1')
    await button('测试连接并拉取清单').click()
    // Custom is an HTTPS-only remote provider. Keep the negative check,
    // then use the supported local OpenAI-compatible provider for loopback.
    await page.locator('[data-model-gateway-models]').getByRole('alert').filter({ hasText: 'not https' }).waitFor()
    assert.equal(provider.state.modelsRequests, 0, 'remote credentials must not reach the local server')
    await page.getByRole('button', { name: /^本地 Ollama/ }).click()
    await label('接口地址').fill(provider.origin + '/v1')
    await button('测试连接并拉取清单').click()
    await page.getByText('已读取实际模型清单；选择模型并应用后生效。', { exact: true }).waitFor()
    await label('默认对话模型').selectOption(model)
    await button('使用此模型并重新连接').click(); await page.getByText(/模型设置已应用/).waitFor()
    const reconnectClients = await waitForCandidateClients(page)
    writeFileSync(join(root, 'model-reconnect-clients.json'), JSON.stringify(reconnectClients, null, 2))
    verify('native-model', 'real settings/preload/reconnect select the synthetic local provider in the actual Pi runtime', (await request('/v1/runtime/models')).body.configured === true && await label('默认对话模型').inputValue() === model)
    await page.getByRole('tab', { name: '我的资料', exact: true }).click()
    await button('设置访问保护').click()
    await label('用户名（3–32位字母、数字或 . _ -）').fill('synthetic.business')
    await label('密码（至少8位）').fill(password); await label('再次输入密码').fill(password)
    await button('提交').click()
    await status('操作已完成')
    const access = await api('/access/status', undefined, 'workspace')
    verify('real-access', 'business chain runs under the real enabled authenticated owner, not a renderer-only gate', access.enabled === true && access.authenticated === true)
    await button('已保存恢复码').click(); await button('重新验证敏感操作').click()
    await label('当前密码（重新验证）').fill(password); await button('提交').click()
    await page.getByText('当前账户：synthetic.business · 提权有效', { exact: true }).waitFor()
    verify('real-step-up', 'normal security panel establishes actual owner step-up before sensitive business operations', (await api('/access/status', undefined, 'workspace')).stepUp === true)
    await page.getByRole('button', { name: /^← / }).click()
    await page.locator('[data-u6-activity-rail]').waitFor()
    verify('real-app-shell', 'actual candidate shows the real rail and native runtime bridge', await page.locator('[data-u6-activity-rail]').count() === 1 && await page.evaluate(() => typeof window.dsGui.runtimeRequest === 'function'))

    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '工作台', exact: true }).click()
    await page.locator('.ds-chat-composer').getByText(model, { exact: true }).waitFor()
    await open('case-leads'); await page.locator('[data-leads-workbench]').waitFor()
    await button('新建线索').click(); await label('线索标题').fill('不保存的候选草稿'); await button('取消线索编辑').click()
    verify('lead-cancel', 'normal cancellation leaves the authoritative lead store empty', (await api('/leads')).records.length === 0)
    await button('新建线索').click()
    for (const [name, value] of [['线索标题', '合成候选委托50万'], ['联系人姓名', '合成候选联系人'], ['联系电话', '000-261204'], ['线索来源', '隔离合成材料'], ['线索承办人', '合成律师'], ['拟委托人', '合成候选委托甲'], ['拟案件案号', '(2026)示民初166号'], ['拟案件案由', '合成服务合同争议'], ['拟受理机关', '合成候选法院甲'], ['拟我方角色', '原告代理人'], ['拟对方主体', '合成候选对方乙'], ['标的额（元）', '500000.00'], ['约定代理费（元，可留空）', '2000.00'], ['下次跟进日', today]]) await label(name).fill(value)
    await button('保存线索').click(); await status('线索已保存')
    const lead = (await api('/leads')).records[0]
    verify('lead-fields', '50万元 principal and 2000元 agency fee remain separate on the real source', lead.amount_cents === 50000000 && lead.agency_fee_cents === '200000')
    await button('登记跟进').click(); await label('本次跟进内容').fill('合成材料已核对，准备办理委托'); await label('约定下次跟进日').fill(today)
    await button('保存跟进').click(); await page.getByText('合成材料已核对，准备办理委托', { exact: true }).waitFor()
    await button('确认办理委托').click(); await status('办理委托完成')
    const converted = (await api('/leads/item?id=' + lead.id)).lead
    let caseDetail = await api('/workbench/case?id=' + converted.case_id), caseA = caseDetail.case
    verify('lead-conversion', 'actual lead conversion preserves all registered party/procedure/court/role/cause/amount facts and 23 nodes', caseDetail.nodes.length === 23 && caseA.amount_cents === 50000000 && caseA.agency_fee_cents === '200000' && ['title','owner','party','opponent','caseNo','case_type','cause','court','our_role'].every(key => caseA[key] === lead[key]))
    const retainer = (await api('/tasks?caseId=' + caseA.id, undefined, 'butler')).tasks.find(row => row.origin?.kind === 'lead-action')
    verify('lead-task', 'conversion derives one real Butler retainer with stable origin', retainer?.origin.id === lead.id && retainer.origin.action === 'retainer')
    await button('打开关联案件').click(); await page.getByRole('heading', { name: caseA.title, exact: true }).waitFor()
    verify('normal-case-target', 'real AppShell navigation opens the converted case and its 23 checklist nodes', await page.locator('[data-case-node-id]').count() === 23)

    let node = caseDetail.nodes[0]
    await label('调整节点 ' + node.name).click(); await label('节点名称').fill('合成候选材料核对'); await label('节点工作日期').fill(today)
    await button('保存节点调整').click(); await status('节点名称和工作日期已保存')
    node = (await api('/workbench/case?id=' + caseA.id)).nodes.find(row => row.id === node.id)
    await label('生成节点待办 ' + node.name).click(); await status('真实待办已关联')
    let task = (await api('/tasks?caseId=' + caseA.id, undefined, 'butler')).tasks.find(row => row.origin?.id === node.id)
    verify('node-task', 'normal node adjustment and derive keep the real node/date/task identity', task?.due === today && node.dueDate === today)
    const nodeBox = () => page.locator('[data-case-node-id="' + node.id + '"] input[type=checkbox]')
    await nodeBox().click(); await status('节点状态已保存')
    await page.waitForFunction(id => { const input = document.querySelector('[data-case-node-id="' + id + '"] input[type=checkbox]'); return input?.checked && !input.disabled }, node.id)
    verify('node-complete', 'checkbox completes the actual source-managed task', (await api('/tasks/item?id=' + task.id, undefined, 'butler')).task.status === 'done')
    await nodeBox().click(); await status('节点状态已保存')
    await page.waitForFunction(id => { const input = document.querySelector('[data-case-node-id="' + id + '"] input[type=checkbox]'); return input && !input.checked && !input.disabled }, node.id)
    verify('node-restore', 'restoring the source checkbox restores its real automatic task', (await api('/tasks/item?id=' + task.id, undefined, 'butler')).task.status === 'queued')

    await open('butler-tasks'); const tasksPage = page.getByRole('region', { name: '待办事项', exact: true })
    await button('新增待办', tasksPage).click(); await label('待办标题', tasksPage).fill('合成候选取消的手工待办'); await button('取消编辑', tasksPage).click()
    await button('新增待办', tasksPage).click(); await label('待办标题', tasksPage).fill('合成候选手工事项')
    await label('到期日（可留空）', tasksPage).fill(today); await label('优先级', tasksPage).selectOption('high'); await label('关联案件', tasksPage).selectOption(caseA.id)
    await button('保存待办', tasksPage).click(); await status('待办已新增')
    const manualTask = (await api('/tasks?caseId=' + caseA.id, undefined, 'butler')).tasks.find(row => row.title === '合成候选手工事项')
    const manualRow = () => tasksPage.locator('[data-task-id="' + manualTask.id + '"]')
    assert.ok(manualTask && !manualTask.origin && manualTask.priority === 'high')
    await button('编辑', manualRow()).click(); await label('待办标题', tasksPage).fill('合成候选手工事项已改')
    await label('优先级', tasksPage).selectOption('low'); await button('保存待办', tasksPage).click(); await status('待办已保存')
    const manualEdited = (await api('/tasks/item?id=' + manualTask.id, undefined, 'butler')).task
    verify('task-ui-create-edit', 'normal task form cancels, creates and edits the same manual task with entered case/date/priority', manualEdited.title === '合成候选手工事项已改' && manualEdited.priority === 'low' && manualEdited.due === today && manualEdited.caseId === caseA.id && !(await api('/tasks', undefined, 'butler')).tasks.some(row => row.title === '合成候选取消的手工待办'))
    await button('完成', manualRow()).click(); await status('待办已完成')
    await tasksPage.getByRole('group', { name: '待办状态筛选' }).getByRole('button', { name: /^已完成 / }).click(); await manualRow().waitFor()
    await button('恢复', manualRow()).click(); await status('待办已恢复')
    await page.reload(); await open('butler-tasks'); await manualRow().waitFor()
    verify('task-ui-state-reopen', 'normal completion/restore and full renderer reopening preserve manual title/priority/source/date', (await manualRow().innerText()).includes('合成候选手工事项已改') && (await manualRow().innerText()).includes('低') && (await api('/tasks/item?id=' + manualTask.id, undefined, 'butler')).task.status === 'queued')
    const derivedRow = tasksPage.locator('[data-task-id="' + task.id + '"]')
    await button('查看来源', derivedRow).click(); await page.getByRole('heading', { name: caseA.title, exact: true }).waitFor()
    assert.equal(await page.locator('[data-case-node-id="' + node.id + '"]').count(), 1)
    await open('butler-tasks'); await button('删除', manualRow()).click(); await button('保留待办').click()
    assert.equal((await api('/tasks/item?id=' + manualTask.id, undefined, 'butler')).task.id, manualTask.id)
    await button('删除', manualRow()).click(); await button('确认删除').click(); await status('待办已删除')
    verify('task-ui-source-delete', 'normal source navigation locates the actual node and deletion requires explicit confirmation', (await request('/v1/dsh/plugin-api/api/juscite-butler/tasks/item?id=' + manualTask.id)).status === 404)
    await button('查看来源', tasksPage.locator('[data-task-id="' + task.id + '"]')).click(); await page.getByRole('heading', { name: caseA.title, exact: true }).waitFor()
    await page.getByRole('tab', { name: '证据材料', exact: true }).click()
    const materialFile = join(root, '合成候选材料.txt'); writeFileSync(materialFile, '合成候选案件材料，仅用于隔离验收。')
    await label('证据原件路径').fill(materialFile); await button('登记原件').click()
    const evidenceRow = page.locator('[data-case-evidence-id]').filter({ hasText: /合成候选材料\.txt.*完整性已记录/ })
    await evidenceRow.waitFor()
    const material = (await api('/evidence?caseId=' + caseA.id)).evidence.find(row => row.name === '合成候选材料.txt')
    verify('case-material', 'normal form registers an actual case-owned original with integrity metadata', !!material?.id && material.caseId === caseA.id && typeof material.sha256 === 'string' && material.sha256.length === 64)
    assert.equal(await evidenceRow.getAttribute('data-case-evidence-id'), material.id)
    assert.equal(material.sha256, createHash('sha256').update(readFileSync(materialFile)).digest('hex'))
    await page.getByRole('tab', { name: '办案笔记', exact: true }).click(); await label('新增办案笔记').fill('合成候选案件独有笔记')
    await button('保存笔记').click(); await page.getByText('合成候选案件独有笔记', { exact: true }).waitFor()
    verify('case-note', 'normal case note is durably associated with this case', (await api('/workbench/case?id=' + caseA.id)).notes.some(row => row.body === '合成候选案件独有笔记'))

    // The only concurrent mutation below is a declared real-API fixture actor;
    // the user operation remains the stale normal UI save, with no mocked 409.
    await button('编辑', page.locator('[data-cases-workbench]')).click(); await label('案名 *').fill('不应覆盖并发写的草稿')
    const concurrent = (await api('/workbench/case?id=' + caseA.id)).case
    await api('/workbench/save', { ...concurrent, expectedRevision: concurrent.revision, title: caseA.title })
    await button('保存案件').click(); await page.getByRole('alert').filter({ hasText: /冲突|修订|更新|版本/ }).waitFor()
    verify('case-CAS', 'real stale UI write is refused without replacing the concurrent owner value', (await api('/workbench/case?id=' + caseA.id)).case.title === caseA.title)
    await button('取消').click()
    await button('刷新', page.locator('[data-cases-workbench] > header')).click()
    await page.getByRole('heading', { name: caseA.title, exact: true }).waitFor()

    await open('butler-deadlines'); await page.getByRole('heading', { name: '期限管理', exact: true }).waitFor()
    await button('登记期限').click()
    const deadlineForm = page.locator('form').filter({ has: label('期限标题') })
    await label('期限标题', deadlineForm).fill('合成候选节点复核期限'); await label('关联案件', deadlineForm).selectOption(caseA.id)
    await label('程序节点', deadlineForm).selectOption(node.id); await label('登记方式', deadlineForm).selectOption('computed')
    verify('deadline-review-required', 'computed normal form refuses save before preview and human review', await button('确认保存期限', deadlineForm).isDisabled())
    await label('起算日', deadlineForm).fill('2026-03-02'); await label('规则复核适用时点', deadlineForm).fill('2026-03-02')
    await label('规则名称', deadlineForm).fill('合成15自然日规则'); await label('期间数值', deadlineForm).fill('15')
    await label('具体期间依据（条文或通知）', deadlineForm).fill('仅合成验收用明确规则，不是法律适用结论')
    await button('预览期间计算', deadlineForm).click(); await page.getByRole('heading', { name: '推算到期日：2026-03-17', exact: true }).waitFor()
    const calculationRegion = page.getByRole('region', { name: '期间计算与来源', exact: true }), annual = (await request('/v1/juscite.deadline.law/calendar?year=2026')).body
    const sourceHref = await calculationRegion.getByRole('link', { name: '查看年度来源', exact: true }).getAttribute('href'), visibleTrace = await calculationRegion.locator('ol li').allTextContents()
    verify('deadline-real-calendar', 'real annual source/version/applicable date and full calculation trace are visible without opening an external browser', annual.available === true && sourceHref === annual.source.url && (await calculationRegion.innerText()).includes(annual.calendar_version) && (await calculationRegion.innerText()).includes(annual.source.notice) && (await calculationRegion.innerText()).includes('2026-03-02') && visibleTrace.length >= 3)
    await label('我已核对规则、起算事实、适用时点和日历来源，确认用于本案。', deadlineForm).check()
    await button('确认保存期限', deadlineForm).click(); await page.getByRole('article', { name: '期限详情', exact: true }).waitFor()
    const deadline = (await api('/deadlines?caseId=' + caseA.id, undefined, 'schedule-links')).deadlines[0]
    assert.deepEqual(deadline.calculation.result.trace, visibleTrace)
    assert.ok(deadline.calculation.input.applicableOn === '2026-03-02' && deadline.calculation.calendars.some(pack => pack.year === 2026 && pack.version === annual.calendar_version && pack.source.url === sourceHref))
    verify('deadline-saved', 'real reviewed deadline belongs to the same node and does not copy its work date', deadline.nodeId === node.id && deadline.dueDate === '2026-03-17' && (await api('/workbench/case?id=' + caseA.id)).nodes.find(row => row.id === node.id).dueDate === today)

    await open('juscite-calculators'); await label('诉讼标的额（元）').waitFor()
    // #144 allows additions. Compare every form with the approved registry.
    const calc = (path, body) => api(path, body, 'calc')
    const catalog = await calc('/catalog')
    const opened = await checkCalculatorNavigation(page, catalog)
    const exported = await checkCalculatorRecords(calc, root, async path => {
      const reply = await request(path)
      assert.equal(reply.status, 200, path)
      return reply.body
    })
    verify('calculator-groups', 'each registered form and extension opens and every core method matches its fixture, references and XLSX',
      catalog.groups.every(group => opened.includes(group.name) && group.methods.every(method => exported.includes(method))))
    await label('关联案件').selectOption(caseA.id); await label('诉讼标的额（元）').fill('100000.00')
    await button('试算并保存').click(); await status('试算已保存')
    verify('calculator-result', 'actual candidate form returns 2300.00 from the existing calculation owner', await page.getByText('2300.00', { exact: true }).count() === 1)
    await button('本机法条 · 诉讼费用交纳办法').click(); await label('本机法条原文').waitFor()
    const officialLawHrefs = await page.getByRole('link', { name: '官方原文', exact: true }).evaluateAll(links => links.map(link => link.getAttribute('href')))
    writeFileSync(join(root, 'business-source-links.json'), JSON.stringify({ calendar: { year: 2026, version: annual.calendar_version, source: annual.source, href: sourceHref, trace: visibleTrace }, law: { title: '诉讼费用交纳办法', officialHrefs: officialLawHrefs } }, null, 2))
    const lawText = await label('本机法条原文').innerText()
    verify('real-law-backlink', 'normal UI opens the real default statute through its complete final fee tier', lawText.includes('超过2000万元的部分') && lawText.includes('省、自治区、直辖市人民政府') && !lawText.includes('合成镜像') && officialLawHrefs.length > 0 && officialLawHrefs.every(href => typeof href === 'string' && href.length > 0))
    const xlsxEvent = page.waitForEvent('download'); await button('导出 XLSX 底稿').click(); const xlsx = await xlsxEvent
    await saveDownload(xlsx, join(root, 'candidate-calculation.xlsx'))
    const workbook = await JSZip.loadAsync(readFileSync(join(root, 'candidate-calculation.xlsx')))
    verify('real-xlsx', 'actual native candidate download is a readable worksheet containing the calculation', (await workbook.file('xl/worksheets/sheet1.xml').async('string')).includes('2300.00'))
    await button('本机历史').click(); await button('查看底稿').first().click()
    verify('calculation-history', 'real local history reopens the saved associated worksheet', await label('诉讼标的额（元）').inputValue() === '100000.00')

    await open('case-consultations'); await button('新建咨询').click()
    for (const [name, value] of [['咨询标题', '合成候选咨询500'], ['咨询当事人', '合成候选委托甲'], ['咨询日期（未登记可留空）', today], ['约定咨询费（元，免费请填0）', '500'], ['咨询记录', '完整候选咨询500元合成记录']]) await label(name).fill(value)
    await label('关联案件').selectOption(caseA.id); await label('结案前收付登记').selectOption('received')
    await label('咨询费实际到账日').fill(today)
    await button('保存咨询').click(); await status('咨询记录已保存')
    const consultation = (await api('/consultations')).records[0]
    await button('结案并登记费用').click(); await button('取消咨询结案').click()
    verify('consultation-cancel', 'cancelled normal closure leaves consultation open and no source fee', (await api('/consultations/item?id=' + consultation.id)).consultation.status === 'open')
    await button('结案并登记费用').click(); await label('实际咨询结案日').fill(today); await button('确认结案入账').click()
    await label('咨询实际费用').filter({ hasText: '500.00元 · 已收' }).waitFor()
    verify('consultation-fee', 'real closure books a single 500元 received source fee', (await api('/consultations/item?id=' + consultation.id)).fee.amount_cents === '50000')
    await button('打开咨询费用台账').click(); await page.getByRole('row', { name: '定位费用', exact: true }).waitFor()
    verify('exact-fee-navigation', 'actual AppShell targets the real consultation fee row', (await page.getByRole('row', { name: '定位费用', exact: true }).innerText()).includes('合成候选咨询500'))
    await page.getByRole('row', { name: '定位费用', exact: true }).getByRole('button', { name: '查看咨询', exact: true }).click()
    await button('改为咨询费待收').click(); await status('收付已更新')
    verify('consultation-reversal', 'normal source edit reverses actual ledger status without another fee', (await api('/consultations/item?id=' + consultation.id)).fee.status === 'pending')
    await open('juscite-revenue'); const revenue = page.locator('[data-revenue-workbench]')
    await label('营收案件范围', revenue).selectOption(caseA.id)
    const metric = (name, scope = revenue) => scope.locator('.jc-metrics > div').filter({ has: page.getByText(name, { exact: true }) }).locator('strong')
    await page.waitForFunction(() => [...document.querySelectorAll('[data-revenue-workbench] .jc-metrics > div')].some(row => row.querySelector('span')?.textContent === '本月已收（元）' && row.querySelector('strong')?.textContent === '0.00'))
    assert.equal((await api('/revenue?case_id=' + caseA.id, undefined, 'calc')).as_of, today)
    assert.equal(await metric('待收（元）').innerText(), '500.00')
    await open('workspace-home'); const pendingHome = page.getByRole('main', { name: '工作台首页', exact: true })
    await refreshHome(pendingHome)
    await page.waitForFunction(() => [...document.querySelectorAll('.juscite-home-stat')].some(row => row.textContent.includes('本月实收') && row.querySelector('strong')?.textContent === '0.00'))
    verify('consultation-pending-reconciliation', 'normal pending transition removes the same500 from revenue/home received totals and retains500 pending', (await pendingHome.getByRole('button', { name: /本月实收/ }).innerText()).includes('0.00') && (await api('/revenue?case_id=' + caseA.id, undefined, 'calc')).cards.pending_yuan === '500.00')
    await open('case-consultations'); await button(consultation.title).click()
    await button('登记咨询费到账').click(); await label('确认咨询费到账日').fill(today); await button('确认咨询费到账').click(); await status('收付已更新')
    await open('juscite-revenue'); await label('营收案件范围', revenue).selectOption(caseA.id)
    await page.waitForFunction(() => [...document.querySelectorAll('[data-revenue-workbench] .jc-metrics > div')].some(row => row.querySelector('span')?.textContent === '本月已收（元）' && row.querySelector('strong')?.textContent === '500.00'))
    verify('consultation-received-reconciliation', 'normal explicit receipt restores500 actual revenue with one source fee and zero pending', await metric('待收（元）').innerText() === '0.00' && (await api('/fees?case_id=' + caseA.id, undefined, 'calc')).records.filter(row => row.source_type === 'consultation' && row.source_id === consultation.id).length === 1)

    await open('workspace-home'); const home = page.getByRole('main', { name: '工作台首页', exact: true })
    await refreshHome(home)
    await page.waitForFunction(() => [...document.querySelectorAll('.juscite-home-stat')].some(row => row.textContent.includes('本月实收') && row.querySelector('strong')?.textContent === '500.00'))
    verify('home-500', 'complete candidate homepage reconciles the actual consultation receipt', (await home.getByRole('button', { name: /本月实收/ }).innerText()).includes('500.00'))
    verify('home-conversion', 'same homepage reads the actual one-of-one converted lead denominator', (await home.innerText()).includes('登记分母 1 · 转化率 100%'))
    await home.getByRole('button', { name: '合成候选法院甲', exact: true }).click()
    await label('按受诉法院精确筛选').waitFor()
    await page.waitForFunction(() => document.querySelector('input[aria-label="按受诉法院精确筛选"]')?.value === '合成候选法院甲')
    verify('home-court-route', 'actual homepage Top5 navigation supplies the exact registered court filter', await label('按受诉法院精确筛选').inputValue() === '合成候选法院甲')
    await open('juscite-statistics'); await page.getByRole('tab', { name: '历年趋势', exact: true }).click()
    verify('real-statistics', 'normal statistics shows all five dimensions and current registered annual rows', await page.getByRole('tablist', { name: '统计维度' }).getByRole('tab').count() === 5 && await page.getByRole('table', { name: '年度业务明细' }).count() === 1)

    await open('hearing-calendar'); await button('新增开庭').click()
    const hearingForm = page.getByRole('dialog', { name: '新增开庭（传票录入）', exact: true })
    await label('关联案件', hearingForm).selectOption(caseA.id); await label('庭期类型', hearingForm).selectOption('谈话')
    await label('日期', hearingForm).fill(hearingDay); await label('时间（北京时间）', hearingForm).fill('23:30')
    await label('承办法院', hearingForm).fill('合成候选法院甲'); await label('法庭 / 房间', hearingForm).fill('合成第一法庭')
    await label('审判长', hearingForm).fill('合成审判长'); await label('备注', hearingForm).fill('合成通知人工录入；不代表真实法院通知')
    await button('保存庭期', hearingForm).click()
    await label('仍要登记的原因', hearingForm).waitFor()
    assert.equal((await api('/hearings?caseId=' + caseA.id + '&status=all', undefined, 'schedule-links')).hearings.length, 0)
    await label('预计分钟数', hearingForm).fill('20')
    await button('保存庭期', hearingForm).click(); await page.getByRole('article', { name: '庭期详情', exact: true }).waitFor()
    const hearing = (await api('/hearings?caseId=' + caseA.id + '&status=all', undefined, 'schedule-links')).hearings[0]
    verify('real-hearing', 'normal form persists one same-case hearing and real monthly grid', hearing.caseId === caseA.id && hearing.type === '谈话' && hearing.estimatedMinutes === 20 && await page.getByRole('grid', { name: '开庭月历' }).count() === 1)
    await button('排期列表').click(); await label('搜索案号 / 当事人 / 法庭 / 审判长').fill('合成第一法庭')
    await page.locator('tr[data-hearing-id="' + hearing.id + '"]').waitFor()
    verify('hearing-search', 'actual schedule list filters by persisted courtroom', await page.locator('tr[data-hearing-id="' + hearing.id + '"]').count() === 1)
    await shot('candidate-hearing')

    // Real bell in the complete shell, not an injected standalone toolbar.
    await page.locator('.juscite-notice-bell').click(); const notices = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '消息与提醒', exact: true }) })
    await button('刷新', notices).click(); const noticeRow = page.locator('[data-notification-id="deadline:' + deadline.id + '"]')
    await noticeRow.waitFor(); await label('标为已读：' + deadline.title, noticeRow).click()
    await page.waitForFunction(id => document.querySelector('[data-notification-id="' + id + '"] .juscite-notice-state')?.textContent.includes('已查看'), 'deadline:' + deadline.id)
    verify('notification-read-decoupled', 'actual bell read action leaves the source legal deadline queued', (await api('/deadlines/item?id=' + deadline.id, undefined, 'schedule-links')).deadline.status === 'queued')
    await label('查看' + deadline.title, noticeRow).click(); await page.getByRole('article', { name: '期限详情', exact: true }).waitFor()
    verify('notification-source-target', 'real shell bell closes and navigates to the exact real owner entity', (await page.getByRole('article', { name: '期限详情', exact: true }).innerText()).includes(deadline.title) && !(await notices.isVisible()))

    await open('case-intake'); const intakePage = page.getByRole('main', { name: '智能录入建档', exact: true })
    await intakePage.getByRole('radio', { name: '纯离线规则', exact: true }).check(); await button('收到判决书', intakePage).click(); await button('识别并生成待核草稿', intakePage).click()
    const draft = label('人审草稿', intakePage); await draft.waitFor()
    verify('intake-review-required', 'normal offline recognition creates only a human draft, never an unreviewed case', await button('保存人审并建档', draft).isDisabled())
    await label('来件标题', draft).fill('合成候选离线来件'); await button('登记为待复核来件', draft).click(); await page.getByText('已登记到原案件库，保留待复核状态；尚未建案。', { exact: true }).waitFor()
    const intake = (await api('/intake')).records.find(row => row.title === '合成候选离线来件')
    for (const [name, value] of [['拟建案件名称', '合成候选隔离案件乙'], ['委托人', '合成隔离委托丙'], ['对方主体', '合成隔离对方丁'], ['标的额（元；未知留空）', '0'], ['我方地位', '原告代理人']]) await label(name, draft).fill(value)
    await label('案件程序类型', draft).selectOption('civil_first')
    await draft.getByRole('checkbox', { name: '我已逐项核对原文、身份、日期、标的额与待办，确认按此草稿建档', exact: true }).check()
    await button('保存人审并建档', draft).click(); await button('打开关联案件', intakePage).waitFor()
    const savedIntake = (await api('/intake/item?id=' + intake.id)).intake, caseB = savedIntake.case_id
    verify('intake-conversion', 'normal reviewed intake writes the sole source caseId and actual extra task origins', !!caseB && savedIntake.status === 'converted' && (await api('/workbench/case?id=' + caseB)).nodes.length >= 23)
    await button('打开关联案件', intakePage).click(); await page.getByRole('heading', { name: '合成候选隔离案件乙', exact: true }).waitFor()
    await page.getByRole('tab', { name: '证据材料', exact: true }).click()
    verify('cross-case-material-isolation', 'second real case cannot display first-case evidence', await page.locator('[data-case-evidence-id="' + material.id + '"]').count() === 0)
    await button('编辑', page.locator('[data-cases-workbench]')).click(); await label('状态').selectOption('active'); await label('对方主体').fill(caseA.party)
    await button('保存案件').click(); await page.locator('[data-conflict-findings]').waitFor()
    verify('real-conflict-gate', 'normal admission rejects a live existing-party conflict and preserves the editable source draft', (await api('/workbench/case?id=' + caseB)).case.case_status === 'draft' && await label('对方主体').inputValue() === caseA.party)
    await page.getByRole('checkbox', { name: '我已对命中线索完成专业复核，允许收案', exact: true }).check()
    await label('专业复核理由').fill('仅合成验收：核对既有登记来源后记录人工承接处置，不是法律结论。')
    await button('保存案件').click(); await status('案件已保存')
    verify('real-conflict-human-review', 'explicit normal professional review admits the same case without a duplicate', (await api('/workbench/case?id=' + caseB)).case.case_status === 'active' && (await api('/workbench/cases')).cases.filter(row => row.id === caseB).length === 1)

    // Three normal forms retain active sources for the later seven-source bell.
    await open('case-leads'); await button('新建线索').click(); await label('线索标题').fill('合成候选待跟进线索')
    await label('联系人姓名').fill('合成待访人'); await label('下次跟进日').fill(today); await button('保存线索').click(); await status('线索已保存')
    const activeLead = (await api('/leads')).records.find(row => row.title === '合成候选待跟进线索')
    verify('active-lead-source', 'normal follow-up source retains an explicit real date for notifications', activeLead.next_follow_up === today)
    await open('case-intake'); await button('新建来件').click(); await intakePage.getByRole('radio', { name: '纯离线规则', exact: true }).check()
    await button('收到判决书', intakePage).click(); await button('识别并生成待核草稿', intakePage).click(); await draft.waitFor()
    await label('来件标题', draft).fill('合成候选待处理材料'); await label('来件处理日（明确日期，可留空）', draft).fill(today)
    await button('登记为待复核来件', draft).click(); await page.getByText('已登记到原案件库，保留待复核状态；尚未建案。', { exact: true }).waitFor()
    const pendingIntake = (await api('/intake')).records.find(row => row.title === '合成候选待处理材料')
    verify('pending-intake-source', 'normal material registration remains pending, with a user-entered handling date', pendingIntake.status === 'pending' && pendingIntake.due === today)
    await open('juscite-revenue'); await button('登记费用').click(); await label('费用名目').fill('合成候选垫付款200')
    await label('费用金额（元）').fill('200'); await label('费用类别').selectOption('advance'); await label('费用发生日').fill(today)
    await label('约定垫付回收日（可留空）').fill(today); await label('费用关联案件').selectOption(caseA.id)
    await button('保存费用').click(); await status('费用已保存')
    const advance = (await api('/notification-sources', undefined, 'calc')).advance.find(row => row.title.includes('合成候选垫付款200'))
    verify('advance-real-source', 'normal advance registration feeds notifications from the sole finance ledger', advance?.caseId === caseA.id && advance.due === today && advance.paid && !advance.recovered)

    await open('case-parties'); await button('新建当事人').click(); await label('姓名或名称').fill('合成候选主体档案')
    await label('当事人备注').fill('候选隔离主体，专业身份未经法律认证'); await button('保存当事人档案').click(); await status('当事人档案已保存')
    const client = (await api('/clients/profiles')).records.find(row => row.name === '合成候选主体档案')
    await button('关联既有案件').click(); await label('关联已有案件').selectOption(caseA.id); await label('本案当事人身份').selectOption('CLIENT')
    await button('保存案件身份关联').click(); await status('案件身份关联已保存')
    verify('party-case-link', 'normal party form uses the existing stable client/case-party identity', (await api('/clients/profile?id=' + client.id)).links.some(row => row.case.id === caseA.id))
    await button('返回当事人列表').click(); const partyCsvEvent = page.waitForEvent('download'); await button('导出当事人CSV').click(); const partyCsv = await partyCsvEvent
    await saveDownload(partyCsv, join(root, 'candidate-parties.csv'))
    verify('party-real-export', 'actual candidate exports the registered stable party identity', readFileSync(join(root, 'candidate-parties.csv'), 'utf8').includes(client.id))

    await open('case-nonlit'); await button('新建非诉项目').click()
    await label('项目名称').fill('合成候选顾问项目'); await label('服务对象').fill('合成候选主体档案'); await label('项目类别').selectOption('advisory')
    await label('项目关联当事人').selectOption(client.id); await label('项目关联案件').selectOption(caseA.id); await label('服务范围').fill('合成合同审查')
    await button('保存非诉项目').click(); await status('非诉项目已保存')
    const project = (await api('/nonlit')).records.find(row => row.title === '合成候选顾问项目')
    verify('nonlit-real-links', 'normal advisory project belongs to actual existing case and party', project.case_id === caseA.id && project.client_id === client.id)
    await button('登记服务').click(); await label('服务事项').fill('合成候选条款讨论'); await label('服务内容').fill('仅合成服务记录')
    await label('实际服务日').fill(today); await label('服务时长（分钟）').fill('30'); await button('保存服务记录').click(); await status('服务记录已保存')
    verify('nonlit-service', 'normal advisory service records retain actual project ownership and entered date/duration', (await api('/nonlit/item?id=' + project.id)).services.some(row => row.title === '合成候选条款讨论' && row.service_on === today && row.minutes === 30))
    const original = '第一条 付款须在验收后三日内完成。\n' + '合成履行记录仅用于测试。\n'.repeat(500) + '末条 责任按约定承担。'
    await button('新建合同审查').click(); await label('审查标题').fill('合成候选长合同审查'); await label('审查立场').fill('合成服务接受方'); await label('合同全文').fill(original)
    await button('保存审查任务').click(); await status('审查任务已保存')
    const review = (await api('/nonlit/reviews?project_id=' + project.id)).reviews[0]
    state.mode = 'fail-second'; await button('开始审查').click(); await label('合同审查状态').filter({ hasText: '部分完成' }).waitFor({ timeout: 30000 })
    const partial = await api('/nonlit/reviews/item?id=' + review.id)
    verify('real-Pi-partial', 'real SDK/provider 400 preserves completed segment/independent opinions and recoverable status', partial.issues.length === 2 && partial.steps.some(row => row.status === 'failed'))
    state.mode = 'success'; await button('重试未完成审查').click(); await label('合同审查状态').filter({ hasText: '已完成' }).waitFor({ timeout: 30000 })
    let reviewed = await api('/nonlit/reviews/item?id=' + review.id)
    verify('real-Pi-resume', 'normal retry preserves prior opinions and completes five distinct real Pi phase threads', reviewed.steps.every(row => row.status === 'completed') && new Set(reviewed.steps.map(row => row.thread_id)).size === 5 && partial.issues.every(row => reviewed.issues.some(item => item.id === row.id)) && reviewed.issues.some(row => row.source.phase === 'cross' && row.links.length === 2))
    verify('review-tool-policy', 'actual Pi review wire has no tools or forwarded owner cookie', modelHits.filter(row => row.phase !== 'other').length === 6 && modelHits.filter(row => row.phase !== 'other').every(row => row.tools.length === 0 && row.cookie === ''))
    await label('选用修改 1').check(); await button('保存所选修订').click(); await status('所选修订已保存')
    await label('修订署名').fill('合成候选审阅者'); const wordEvent = page.waitForEvent('download'); await button('导出所选Word修订').click(); const word = await wordEvent
    await saveDownload(word, join(root, 'candidate-selected-review.docx')); await status('所选1条修订已导出')
    reviewed = await api('/nonlit/reviews/item?id=' + review.id)
    const wordZip = await JSZip.loadAsync(readFileSync(join(root, 'candidate-selected-review.docx'))), wordXml = await wordZip.file('word/document.xml').async('string')
    verify('selected-real-docx', 'real Word download contains only the selected tracked edit and preserves original source', reviewed.review.selected_ids.length === 1 && reviewed.review.original_text === original && wordXml.includes('付款【合成初审】') && !wordXml.includes('合成独立') && reviewed.review.last_export.applied_ids.length === 1)
    const reread = await api('/review/compare', { before_text: original, after_path: reviewed.review.last_export.path }, 'docs')
    verify('docx-readable', 'actual candidate docs reader reopens the exported revision artifact', reread.count === 1 && reread.changes[0].after.join('\n').includes('付款【合成初审】'))
    await shot('candidate-contract-review')
    await page.reload(); await open('case-nonlit'); await button(project.title).click(); await button(review.title).click(); await label('选用修改 1').waitFor()
    verify('review-reopen', 'full built renderer reload reopens the actual review selection and last exported document', await label('选用修改 1').isChecked() && await label('上次合同修订导出').count() === 1)
    await button('返回审查列表').click(); await button('新建合同审查').click(); await label('审查标题').fill('合成候选取消审查')
    await label('审查立场').fill('合成方'); await label('合同全文').fill('付款责任需核对。'); await button('保存审查任务').click(); await status('审查任务已保存')
    const cancelReview = (await api('/nonlit/reviews?project_id=' + project.id)).reviews.find(row => row.title === '合成候选取消审查')
    state.mode = 'hold'; await button('开始审查').click(); await button('取消正在进行的审查').waitFor()
    await waitForAsync(page, async id => { const reply = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-cases/nonlit/reviews/item?id=' + id, 'GET'); return JSON.parse(reply.body).steps.some(row => row.turn_id) }, cancelReview.id)
    await button('取消正在进行的审查').click(); await label('合同审查状态').filter({ hasText: '已取消' }).waitFor()
    verify('review-real-cancel', 'normal cancel interrupts owned Pi work while retaining the immutable source', (await api('/nonlit/reviews/item?id=' + cancelReview.id)).review.original_text === '付款责任需核对。')
    state.mode = 'success'; await button('重试未完成审查').click(); await label('合同审查状态').filter({ hasText: '已完成' }).waitFor({ timeout: 30000 })
    verify('review-cancel-resume', 'normal retry resumes the same cancelled review identity and completes actual phases', (await api('/nonlit/reviews/item?id=' + cancelReview.id)).review.status === 'completed')

    await open('case-mail'); await button('配置第一个邮箱').click(); await button('取消邮箱编辑').click()
    await button('新建邮箱账号').click()
    for (const [name, key] of [['邮箱名称', 'label'], ['邮箱地址', 'address'], ['SMTP服务器', 'smtp_host'], ['SMTP端口', 'smtp_port'], ['SMTP登录账号', 'smtp_username'], ['SMTP密码或授权码', 'smtp_password'], ['IMAP服务器', 'imap_host'], ['IMAP端口', 'imap_port'], ['IMAP登录账号', 'imap_username'], ['IMAP密码或授权码', 'imap_password']]) await label(name).fill(String(mail.config[key]))
    for (const channel of ['SMTP', 'IMAP']) await label(channel + '加密方式').selectOption('plain')
    await button('保存邮箱账号').click(); await status('邮箱账号已保存')
    await button('写邮件').click(); await label('收件人').fill('recipient@example.test'); await label('邮件主题').fill('合成候选案件邮件'); await label('邮件正文').fill('仅合成候选案件材料，不向外部邮箱发送。')
    await label('草稿关联案件').selectOption(caseA.id); await button('保存邮件草稿').click(); await status('草稿已保存')
    const mailDraft = (await api('/mail/threads')).threads[0].last
    verify('mail-draft-only', 'real native keychain-backed account and normal draft create no SMTP connection', mail.wire.connections === 0 && mailDraft.status === 'draft')
    await button('核对并发送').click(); await button('取消发送邮件').click()
    verify('mail-send-cancel', 'normal explicit cancellation preserves draft and never opens a socket', mail.wire.connections === 0 && (await api('/mail/message?id=' + mailDraft.id)).message.status === 'draft')
    await button('核对并发送').click(); await button('确认发送邮件').click(); await page.getByText('状态：服务器已接纳', { exact: false }).waitFor()
    verify('mail-real-local-send', 'real candidate Python/socket sends only to the owned synthetic authenticated SMTP server', mail.wire.dataMessages.length === 1 && (await api('/mail/message?id=' + mailDraft.id)).thread.case_id === caseA.id)
    mail.state.messages.set('501', Buffer.from('From: sender@example.test\r\nTo: synthetic@example.test\r\nSubject: Synthetic candidate inbound\r\nMessage-ID: <synthetic-candidate-501@example.test>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSynthetic candidate inbound body\r\n'))
    await button('返回邮件列表').click(); await button('收取邮件').click(); await button('Synthetic candidate inbound').click()
    const inbound = (await api('/notification-sources')).mail.find(row => row.title.includes('Synthetic candidate inbound'))
    verify('mail-real-local-receive', 'real IMAP import supplies a stable notification source without claiming legal identity', !!inbound?.id && mail.wire.imapCommands.includes('UID FETCH'))
    await button('关联邮件案件').click(); await label('线程关联案件').selectOption(caseA.id); await button('保存邮件案件关联').click(); await status('邮件案件关联已保存')
    verify('mail-case-link', 'normal imported thread association uses the existing exact case', (await api('/mail/message?id=' + inbound.id)).thread.case_id === caseA.id)

    // Failure controls change only the owned SMTP fixture, never a business API.
    await button('写邮件').click(); await label('收件人').fill('retry@example.test'); await label('邮件主题').fill('合成候选拒收后重试')
    await label('邮件正文').fill('合成本机协议拒收与重试。'); await label('草稿关联案件').selectOption(caseA.id)
    await button('保存邮件草稿').click(); await status('草稿已保存')
    const retryMail = (await api('/mail/threads')).threads.find(row => row.subject === '合成候选拒收后重试').last, beforeRetryData = mail.wire.dataMessages.length
    mail.state.reject.add('retry@example.test')
    await button('核对并发送').click(); await button('确认发送邮件').click(); await page.getByText('状态：未完成', { exact: false }).waitFor()
    verify('mail-protocol-failure', 'normal SMTP refusal is visible, retains the same draft identity and submits no payload', (await api('/mail/message?id=' + retryMail.id)).message.status === 'failed' && (await api('/mail/jobs')).jobs.some(row => row.message_id === retryMail.id && row.error_code === 'recipients_refused') && mail.wire.dataMessages.length === beforeRetryData)
    mail.state.reject.delete('retry@example.test')
    await button('核对并发送').click(); await button('确认发送邮件').click(); await page.getByText('状态：服务器已接纳', { exact: false }).waitFor()
    const retried = (await api('/mail/message?id=' + retryMail.id)).message
    assert.ok(retried.id === retryMail.id && retried.status === 'sent' && mail.wire.dataMessages.length === beforeRetryData + 1)
    await button('归档邮件线程').click(); await status('邮件归档状态已保存'); await button('返回邮件列表').click()
    await label('邮件归档范围').selectOption('archived'); await label('搜索邮件').fill('合成候选拒收后重试'); await button('合成候选拒收后重试').click()
    await button('恢复未归档').click(); await status('邮件归档状态已保存')
    verify('mail-protocol-retry', 'normal explicit retry sends the original failed source once, and archive/search/restore retain that message', (await api('/mail/message?id=' + retryMail.id)).message.status === 'sent' && (await api('/mail/message?id=' + retryMail.id)).thread.archived === 0)

    await open('workspace-privacy'); await page.getByRole('heading', { name: '本机隐私保护', exact: true }).waitFor()
    await button('一键开启隐私保护').click(); await throughStepUp(button('关闭隐私保护'))
    assert.equal((await request('/v1/juscite.airplane.gate/state')).body.enabled, true)
    await open('case-mail'); await button('写邮件').click(); await label('收件人').fill('blocked@example.test')
    await label('邮件主题').fill('合成候选保护拒绝'); await label('邮件正文').fill('保护开启时不得连接本机合成邮箱服务器。')
    await label('草稿关联案件').selectOption(caseA.id); await button('保存邮件草稿').click(); await status('草稿已保存')
    const blockedMail = (await api('/mail/threads?archive=all')).threads.find(row => row.subject === '合成候选保护拒绝').last, beforeBlockedConnections = mail.wire.connections
    await button('核对并发送').click(); await button('确认发送邮件').click(); await page.getByText('状态：未完成', { exact: false }).waitFor()
    const blockedJob = (await api('/mail/jobs')).jobs.find(row => row.message_id === blockedMail.id)
    const receipts = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: '收发任务与回执' }) })
    if (await receipts.getAttribute('open') === null) await receipts.locator('summary').click()
    assert.ok(blockedJob?.id)
    await receipts.locator('[data-mail-job="' + blockedJob.id + '"]').getByText('当前出站许可未允许联网，邮件操作未继续', { exact: true }).waitFor()
    verify('mail-privacy-send-denied', 'normal privacy enable refuses the actual native mail worker before any SMTP connection and preserves the failed source', blockedJob?.error_code === 'policy_blocked' && blockedJob.status === 'failed' && (await api('/mail/message?id=' + blockedMail.id)).message.status === 'failed' && mail.wire.connections === beforeBlockedConnections)
    await open('workspace-privacy'); await button('关闭隐私保护').click(); await throughStepUp(button('一键开启隐私保护'))
    assert.equal((await request('/v1/juscite.airplane.gate/state')).body.enabled, false)

    await open('case-couriers'); await button('登记寄收').click(); await label('寄收关联案件').selectOption(caseA.id)
    await page.waitForFunction(id => document.querySelector('select[aria-label="寄收关联案件"]')?.value === id && document.querySelector('form[aria-label="寄收登记表单"] button[type="submit"]')?.disabled === false, caseA.id)
    for (const [name, value] of [['寄收主题', '合成候选寄送材料'], ['承运人', '合成承运人'], ['快递单号', 'SYNTHETIC-CANDIDATE-174'], ['材料说明', '候选合成材料'], ['寄件人', '合成律师'], ['收件人', '合成收件处']]) await label(name).fill(value)
    await label('选择材料 ' + material.name).check(); await button('保存寄收记录').click(); await status('寄收记录已保存')
    const courier = (await api('/couriers')).records.find(row => row.title === '合成候选寄送材料')
    verify('courier-real-material', 'normal courier source retains actual case/material identities and honest manual verification', courier.case_id === caseA.id && courier.material_ids.includes(material.id) && courier.verification === 'UNVERIFIED')
    await button('生成跟进待办').click(); await label('快递跟进日').fill(today); await button('确认生成跟进待办').click(); await status('真实待办已关联')
    const courierDetail = await api('/couriers/item?id=' + courier.id)
    verify('courier-task', 'normal explicit follow-up derives the actual Butler task through one stable case node', !!courierDetail.record.node_id && !!courierDetail.record.task_id && (await api('/tasks/item?id=' + courierDetail.record.task_id, undefined, 'butler')).task.caseId === caseA.id)
    await button('记录跟进事件').click(); await label('跟进类型').selectOption('delivered'); await label('事件发生日期').fill(today); await label('跟进内容').fill('合成人工签收，未外部核验')
    await button('保存跟进事件').click(); await status('跟进事件已保存')
    verify('courier-not-task-completion', 'manual parcel receipt does not falsely complete legal work', (await api('/tasks/item?id=' + courierDetail.record.task_id, undefined, 'butler')).task.status === 'queued')
    await button('定位案件材料 ' + material.name).click(); await page.locator('[data-case-evidence-id="' + material.id + '"]').waitFor()
    verify('courier-material-target', 'actual courier navigation opens exact existing case evidence in the complete shell', await page.getByRole('tab', { name: '证据材料', exact: true }).getAttribute('aria-selected') === 'true')
    await shot('candidate-case-material')

    await open('case-couriers'); await button('登记寄收').click(); await label('寄收关联案件').selectOption(caseA.id)
    await label('寄收主题').fill('合成候选重复单号草稿'); await label('承运人').fill(courier.carrier); await label('快递单号').fill(courier.tracking_no)
    await button('保存寄收记录').click(); await page.getByRole('alert').filter({ hasText: '单号已有记录' }).waitFor()
    await button('打开已有单号记录').click(); await page.locator('[data-courier-record="' + courier.id + '"]').waitFor()
    verify('courier-duplicate-recovery', 'normal duplicate refusal preserves one source and opens that original record', (await api('/couriers')).records.filter(row => row.carrier === courier.carrier && row.tracking_no === courier.tracking_no).length === 1)
    await button('修改寄收记录').click(); await label('寄收备注').fill('合成候选单号核对已留痕'); await label('修改留痕理由').fill('合成核对承运人原登记信息')
    await button('保存寄收记录').click(); await status('寄收记录已保存')
    await page.getByText('合成核对承运人原登记信息', { exact: true }).waitFor()
    const courierHistory = await api('/couriers/item?id=' + courier.id)
    assert.ok(courierHistory.events.some(row => row.kind === 'edit' && row.detail.reason === '合成核对承运人原登记信息' && row.detail.before.note !== row.detail.after.note))
    await button('返回寄收列表').click(); await label('搜索寄收记录').fill(courier.tracking_no); await label('寄收排序').selectOption('title')
    await button(courier.title).waitFor(); await page.reload(); await open('case-couriers')
    await label('搜索寄收记录').fill(courier.tracking_no); await button(courier.title).click()
    verify('courier-history-reopen', 'normal search/sort and full renderer reopening preserve the corrected note and its actual edit history', (await page.locator('[data-courier-record="' + courier.id + '"]').innerText()).includes('合成候选单号核对已留痕') && (await page.locator('[data-courier-record="' + courier.id + '"]').innerText()).includes('合成核对承运人原登记信息'))
    await button('登记寄收').click(); await label('寄收关联案件').selectOption(caseB)
    await page.waitForFunction(id => document.querySelector('select[aria-label="寄收关联案件"]')?.value === id && document.querySelector('form[aria-label="寄收登记表单"] button[type="submit"]')?.disabled === false, caseB)
    assert.equal(await label('选择材料 ' + material.name).count(), 0, 'caseB material picker cannot select caseA originals')
    await label('寄收主题').fill('合成候选隔离案件乙寄收'); await label('承运人').fill('合成承运人乙'); await label('快递单号').fill('SYNTHETIC-CANDIDATE-CASE-B')
    await button('保存寄收记录').click(); await status('寄收记录已保存'); await button('返回寄收列表').click()
    await label('搜索寄收记录').fill(''); await label('筛选寄收案件').selectOption(caseB); await button('合成候选隔离案件乙寄收').waitFor()
    verify('courier-case-isolation', 'normal second-case material/list filters exclude the first source and owner rejects a foreign-case item read', await button(courier.title).count() === 0 && (await request('/v1/dsh/plugin-api/api/juscite-cases/couriers/item?id=' + courier.id + '&caseId=' + caseB)).status === 404)

    // Export through the normal native owner after mail credentials exist. Never
    // inspect the host vault itself or invoke an external viewer/browser.
    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: '我的资料', exact: true }).click(); await button('重新验证敏感操作').click()
    await label('当前密码（重新验证）').fill(password); await button('提交').click()
    await page.getByText('当前账户：synthetic.business · 提权有效', { exact: true }).waitFor()
    await page.getByRole('tab', { name: '数据备份', exact: true }).click(); await page.getByRole('heading', { name: '备份与恢复', exact: true }).waitFor()
    await button('开始导出').click(); await label('归档位置').waitFor({ timeout: 60000 })
    const mailArchivePath = await label('归档位置').inputValue()
    const archiveRelative = relative(root, mailArchivePath)
    assert.ok(!archiveRelative.startsWith('..') && !isAbsolute(archiveRelative), 'actual export remains inside the synthetic profile')
    const mailArchive = await JSZip.loadAsync(readFileSync(mailArchivePath)), members = Object.values(mailArchive.files).filter(entry => !entry.dir)
    const secretNeedles = [Buffer.from(mail.password), Buffer.from(Buffer.from(mail.password).toString('base64'))]
    assert.ok(members.some(entry => entry.name === 'stores/cases-db/data.db'), 'archive includes the actual mail/cases owner')
    for (const entry of members) { const bytes = await entry.async('nodebuffer'); assert.ok(secretNeedles.every(needle => !bytes.includes(needle)), 'mail credential absent from archive member ' + entry.name) }
    mailBackupProof = { archiveMembers: members.length, actualCasesStore: true, secretStoreAbsent: members.every(entry => !/(^|\/)secrets\.json$/.test(entry.name)), plaintextOrBase64MailPasswordAbsent: true }
    assert.ok(mailBackupProof.secretStoreAbsent)
    await page.getByRole('button', { name: /^← / }).click()

    // Real API creates only declared pagination fixtures; all read/filter/page/
    // source actions below run through the actual normal bell UI and owners.
    for (let index = 0; index < 21; index++) await api('/tasks', { title: '合成候选分页事项 ' + (index + 1), due: today, caseId: caseA.id }, 'butler')
    await page.locator('.juscite-notice-bell').click(); await button('刷新', notices).click()
    await button('刷新', notices).waitFor()
    const seven = await api('/notifications?pageSize=100', undefined, 'butler')
    verify('seven-real-notification-sources', 'complete candidate bell aggregates all seven actual P source kinds', ['todo', 'deadline', 'hearing', 'intake', 'lead', 'advance', 'mail'].every(kind => seven.items.some(row => row.kind === kind)))
    await notices.locator('[role="tabpanel"][aria-busy="false"] [data-notification-id]').nth(19).waitFor()
    const firstPage = await notices.evaluate(node => ({
      ids: [...node.querySelectorAll('[data-notification-id]')].map(row => row.dataset.notificationId),
      previousDisabled: [...node.querySelectorAll('button')].find(row => row.textContent === '上一页')?.disabled,
      busy: node.querySelector('[role="tabpanel"]')?.getAttribute('aria-busy'),
      footer: node.querySelector('.juscite-notice-footer')?.textContent
    }))
    writeFileSync(join(root, 'notification-first-page.json'), JSON.stringify(firstPage, null, 2))
    verify('notification-twenty-per-page', 'actual complete-shell bell shows twenty real records on the first page', firstPage.ids.length === 20 && firstPage.previousDisabled, JSON.stringify(firstPage))
    await button('下一页', notices).click(); await button('上一页', notices).waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelector('.juscite-notice-footer')?.textContent.includes('第 2 /'))
    verify('notification-page-boundary', 'normal next page and previous boundary use the persisted real listing', !(await button('上一页', notices).isDisabled()) && await notices.locator('[data-notification-id]').count() > 0)
    await notices.getByRole('tab', { name: /^邮件/ }).click(); const mailNotice = notices.locator('[data-notification-id="mail:' + inbound.id + '"]')
    await mailNotice.waitFor(); await label('标为已读：' + inbound.title, mailNotice).click()
    await page.waitForFunction(id => document.querySelector('[data-notification-id="' + id + '"] .juscite-notice-state')?.textContent.includes('已查看'), 'mail:' + inbound.id)
    verify('notification-mail-read-decoupled', 'marking the actual mail reminder read does not mark the business message read', (await api('/mail/message?id=' + inbound.id)).message.business_read === 0)
    await label('查看' + inbound.title, mailNotice).click(); await page.locator('[data-mail-message="' + inbound.id + '"]').waitFor()
    verify('notification-mail-target', 'real bell source navigation opens the exact imported same-case email', (await api('/mail/message?id=' + inbound.id)).thread.case_id === caseA.id)
    await button('标为业务已读').click(); await button('标为业务未读').waitFor()
    verify('mail-business-read', 'only the explicit business read changes the authoritative mail read state', (await api('/mail/message?id=' + inbound.id)).message.business_read === 1)
    await page.locator('.juscite-notice-bell').click(); await button('全部已读', notices).click()
    await page.waitForFunction(() => document.querySelector('.juscite-notice-bell')?.getAttribute('aria-label')?.includes('0 条未读'))
    verify('notification-all-read', 'actual all-read clears unread without completing the queued legal deadline or work task', (await api('/notifications', undefined, 'butler')).unread === 0 && (await api('/deadlines/item?id=' + deadline.id, undefined, 'schedule-links')).deadline.status === 'queued' && (await api('/tasks/item?id=' + courierDetail.record.task_id, undefined, 'butler')).task.status === 'queued')
    await button('关闭消息与提醒', notices).click()

    await page.reload(); await open('case-leads'); await button(lead.title).click(); await button('打开关联案件').click()
    await page.getByRole('heading', { name: caseA.title, exact: true }).waitFor()
    verify('full-reopen-case', 'actual renderer reload preserves the converted source and case', (await api('/workbench/case?id=' + caseA.id)).nodes.some(row => row.id === node.id && row.name === node.name))
    await page.getByRole('tab', { name: '办案笔记', exact: true }).click(); await page.getByText('合成候选案件独有笔记', { exact: true }).waitFor()
    verify('full-reopen-note', 'same normal case reopens its persisted independent work note', true)
    await button('编辑', page.locator('[data-cases-workbench]')).click(); await label('状态').selectOption('closed'); await label('结案日期').fill(today)
    const saveAfterPreflight = async confirm => {
      const prompt = page.waitForEvent('dialog', { timeout: 15000 }).then(async dialog => {
        const valid = dialog.type() === 'confirm' && dialog.message().startsWith('结案预检') &&
          ['待办', '期限', '庭期', '费用', '未读邮件', '确认保存？'].every(text => dialog.message().includes(text))
        if (valid && confirm) await dialog.accept()
        else await dialog.dismiss()
        assert.ok(valid, 'case closure requires the complete preflight before confirmation')
      })
      await Promise.all([prompt, button('保存案件').click()])
    }
    const beforeClosure = (await api('/workbench/case?id=' + caseA.id)).case
    await saveAfterPreflight(false)
    assert.equal((await api('/workbench/case?id=' + caseA.id)).case.revision, beforeClosure.revision)
    assert.equal((await api('/fees', undefined, 'calc')).records.filter(row => row.source_type === 'case' && row.source_id === caseA.id).length, 0)
    await saveAfterPreflight(true); await status('案件已保存'); await label('实际案件代理费').filter({ hasText: '2000.00元 · 待收' }).waitFor()
    const caseFees = (await api('/fees', undefined, 'calc')).records.filter(row => row.source_type === 'case' && row.source_id === caseA.id)
    verify('closed-case-agency-fee', 'real persistent normal closure books the separate 2000元 agency fee, never the 50万元 principal', caseFees.length === 1 && caseFees[0].amount_cents === '200000')
    await button('编辑', page.locator('[data-cases-workbench]')).click(); await saveAfterPreflight(true); await status('案件已保存')
    verify('closed-case-fee-idempotent', 'normal repeated save of the same closed source never creates another fee', (await api('/fees', undefined, 'calc')).records.filter(row => row.source_type === 'case' && row.source_id === caseA.id).length === 1)
    verify('renderer-errors', 'complete built candidate has no unhandled renderer error during business chain', errors.length === 0, errors.join('; '))

    // #165 adds six explicit scenarios, separate from the original76. Native
    // window resizing/collapse/overlay recovery belongs to root's independent
    // computer-use round; never emulate a viewport to reach those breakpoints.
    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '工作台', exact: true }).click()
    const chatWorkspace = await page.evaluate(async () => (await window.dsGui.getSettings()).workspaceRoot)
    const workspaceRelative = relative(root, chatWorkspace)
    assert.ok(workspaceRelative && !workspaceRelative.startsWith('..') && !isAbsolute(workspaceRelative), 'chat workspace belongs to the isolated account')
    const mixedCaseFile = 'S165-Workspace-合成材料.txt'
    writeFileSync(join(chatWorkspace, mixedCaseFile), '仅用于核对本机工作区路径', { flag: 'wx' })
    state.mode = 'chat-compact'; state.chatRequests = []
    const fact = 'S165-FACT 合成约定日2030-01-02，仅供隔离测试。'
    const composer = page.locator('.ds-chat-stage .ds-chat-composer > textarea')
    const chat = async prompt => {
      const replyNumber = state.chatRequests.filter(row => !row.summary).length + 1
      await composer.fill(prompt); await button('发送').click()
      await page.getByText('S165合成聊天' + replyNumber, { exact: true }).last().waitFor({ timeout: 60000 })
      await button('发送').waitFor()
    }
    for (let i = 0; i < 6; i++) await chat('S165-TURN-' + i + '\n' + (i === 0 ? fact : '') + '\nS165-ARCHIVE-' + i + '\n' + '合成聊天材料仅用于隔离验收。'.repeat(120))
    verify('s165-real-chat', 'normal composer sends six real Pi SDK rounds through the same native product and loopback provider', state.chatRequests.filter(row => !row.summary).length >= 6 && (await request('/v1/runtime/models')).body.delegate === 'pi')
    const beforeCompact = state.chatRequests.filter(row => !row.summary).at(-1)
    await composer.fill('/compact'); await button('应用命令').click()
    const compactWork = page.getByRole('button', { name: /^已压缩上下文/ }).last()
    await compactWork.waitFor({ timeout: 60000 })
    if (await compactWork.getAttribute('aria-expanded') !== 'true') await compactWork.click()
    const compactReceipt = page.getByText(/^已压缩上下文/).last()
    await compactReceipt.waitFor()
    verify('s165-compact-receipt', 'the normal compact command visibly completes using the actual Pi summary request', state.chatRequests.filter(row => row.summary).length === 1 && (await compactReceipt.innerText()).includes('已压缩上下文'))
    await chat('S165-CURRENT-ONCE：请继续依据已压缩会话。')
    const afterCompact = state.chatRequests.filter(row => !row.summary).at(-1)
    const compactProof = { beforeBytes: beforeCompact.bytes, afterBytes: afterCompact.bytes, summaries: state.chatRequests.filter(row => row.summary).length, summaryVisible: afterCompact.text.includes('S165-COMPACT-SUMMARY'), factVisible: afterCompact.text.includes(fact), oldPrefixVisible: afterCompact.text.includes('S165-ARCHIVE-0'), currentOccurrences: afterCompact.text.split('S165-CURRENT-ONCE').length - 1 }
    verify('s165-compact-next-request', 'the next actual model request is shorter and contains summary/fact/current input once while the folded prefix is absent', compactProof.afterBytes < compactProof.beforeBytes && compactProof.summaryVisible && compactProof.factVisible && !compactProof.oldPrefixVisible && compactProof.currentOccurrences === 1)
    writeFileSync(join(root, 's165-compaction-proof.json'), JSON.stringify(compactProof, null, 2))
    await shot('s165-normal-chat-compact')
    state.mode = 'success'

    const filesButton = button('对话文件')
    if (await filesButton.getAttribute('aria-pressed') !== 'true') await filesButton.click()
    const splitterProof = []
    for (const [name, increase] of [['项目与会话栏宽度', 'ArrowRight'], ['右侧标签栏宽度', 'ArrowLeft']]) {
      const splitter = page.getByRole('separator', { name, exact: true })
      await splitter.waitFor(); await splitter.focus(); await page.keyboard.press('Tab')
      const tabLeaves = !(await splitter.evaluate(node => node === document.activeElement))
      const afterTab = await page.evaluate(() => ({ label: document.activeElement?.getAttribute('aria-label') ?? null, tag: document.activeElement?.tagName ?? null, type: document.activeElement?.getAttribute('type') ?? null, documentHasFocus: document.hasFocus() }))
      await page.keyboard.press('Shift+Tab')
      const tabReturns = await splitter.evaluate(node => node === document.activeElement)
      const afterShiftTab = await page.evaluate(() => ({ label: document.activeElement?.getAttribute('aria-label') ?? null, tag: document.activeElement?.tagName ?? null, type: document.activeElement?.getAttribute('type') ?? null, documentHasFocus: document.hasFocus() }))
      const min = Number(await splitter.getAttribute('aria-valuemin')), max = Number(await splitter.getAttribute('aria-valuemax'))
      await splitter.press('Home'); await page.waitForFunction(({ name, value }) => Number(document.querySelector('[role="separator"][aria-label="' + name + '"]')?.getAttribute('aria-valuenow')) === value, { name, value: min })
      await splitter.press(increase)
      await page.waitForFunction(({ name, value }) => Number(document.querySelector('[role="separator"][aria-label="' + name + '"]')?.getAttribute('aria-valuenow')) === value, { name, value: Math.min(min + 16, max) })
      await splitter.press('End'); await page.waitForFunction(({ name, value }) => Number(document.querySelector('[role="separator"][aria-label="' + name + '"]')?.getAttribute('aria-valuenow')) === value, { name, value: max })
      splitterProof.push(await splitter.evaluate((node, facts) => {
        const style = getComputedStyle(node)
        return { ...facts, value: Number(node.getAttribute('aria-valuenow')), controlsExists: Boolean(document.getElementById(node.getAttribute('aria-controls'))), focused: node === document.activeElement,
          focusOutline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
          outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, focusVisible: node.matches(':focus-visible'),
          ariaControls: node.getAttribute('aria-controls'), activeElementLabel: document.activeElement?.getAttribute('aria-label') ?? null }
      }, { name, tabLeaves, tabReturns, afterTab, afterShiftTab, min, max }))
    }
    writeFileSync(join(root, 's165-splitters.json'), JSON.stringify({ viewport: await page.evaluate(() => ({ innerWidth, innerHeight, devicePixelRatio })), splitters: splitterProof }, null, 2))
    // Preserve the numeric range and keyboard observations without logging page contents.
    const nativeSize = await page.evaluate(() => [innerWidth, innerHeight])
    const ranges = splitterProof.map(r => [r.min, r.max, r.value, r.tabLeaves, r.tabReturns, r.controlsExists, r.focused, r.focusOutline].map(Number))
    console.log('S165_SPLITTERS=' + JSON.stringify([nativeSize, ...ranges]))
    verify('s165-keyboard-splitters', 'both actual separators accept Tab/Shift-Tab, arrows and Home/End with real range, pane linkage and visible focus', splitterProof.every(row => row.tabLeaves && row.tabReturns && row.max > row.min && row.value === row.max && row.controlsExists && row.focused && row.focusOutline))
    // Leave room for the workspace tree on smaller desktops after testing both maxima.
    await page.getByRole('separator', { name: '项目与会话栏宽度', exact: true }).press('Home')
    await page.getByRole('separator', { name: '右侧标签栏宽度', exact: true }).press('End')
    await page.locator('[data-u4-file-tree]').getByRole('button', { name: mixedCaseFile, exact: true }).waitFor()
    await shot('s165-wide-keyboard-splitters'); await button('收起右侧栏').click()

    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: '外观', exact: true }).click()
    const appearance = await page.evaluate(async () => { const saved = await window.dsGui.getSettings(); return { theme: saved.theme, scale: saved.uiFontScale, cssScale: getComputedStyle(document.documentElement).getPropertyValue('--ds-ui-scale') } })
    const themes = []
    for (const theme of ['light', 'dark', 'system']) {
      await label('界面配色').selectOption(theme)
      await page.waitForFunction(expected => document.documentElement.dataset.theme === (expected === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' : expected), theme)
      await waitForAsync(page, async expected => (await window.dsGui.getSettings()).theme === expected, theme)
      themes.push(await page.evaluate(async () => ({ theme: (await window.dsGui.getSettings()).theme, rendered: document.documentElement.dataset.theme })))
      await shot('s165-theme-' + theme)
    }
    await waitForAsync(page, async () => (await window.dsGui.getSettings()).theme === 'system')
    writeFileSync(join(root, 's165-themes.json'), JSON.stringify({ original: appearance, themes }, null, 2))
    verify('s165-themes', 'normal native settings render and persist light/dark/system themes', themes[0].theme === 'light' && themes[0].rendered === 'light' && themes[1].theme === 'dark' && themes[1].rendered === 'dark' && themes[2].theme === 'system' && ['light', 'dark'].includes(themes[2].rendered))
    await label('界面配色').selectOption(appearance.theme)
    const font = label('界面字号'), nextScale = await font.locator('option').evaluateAll((options, original) => options.map(option => option.value).find(value => value !== original), appearance.scale)
    assert.ok(nextScale, 'normal appearance page has another actual font scale')
    await font.selectOption(nextScale)
    await waitForAsync(page, async ({ scale, css }) => (await window.dsGui.getSettings()).uiFontScale === scale && getComputedStyle(document.documentElement).getPropertyValue('--ds-ui-scale') !== css, { scale: nextScale, css: appearance.cssScale })
    const fontState = await page.evaluate(async () => ({ selected: document.querySelector('select[aria-label="界面字号"]')?.value, persisted: (await window.dsGui.getSettings()).uiFontScale, cssScale: getComputedStyle(document.documentElement).getPropertyValue('--ds-ui-scale') }))
    await font.focus(); await page.keyboard.press('Tab')
    const fontFocus = await page.evaluate(() => document.activeElement !== document.body && document.activeElement?.tagName !== 'HTML')
    await font.selectOption(appearance.scale)
    await waitForAsync(page, async original => (await window.dsGui.getSettings()).uiFontScale === original.scale && getComputedStyle(document.documentElement).getPropertyValue('--ds-ui-scale') === original.cssScale && (await window.dsGui.getSettings()).theme === original.theme, appearance)
    const appearanceProgress = { themes, original: appearance, testedScale: nextScale, fontState, fontFocus, keyEvents: [] }
    const saveAppearanceProgress = () => writeFileSync(join(root, 's165-appearance-progress.json'), JSON.stringify(appearanceProgress, null, 2))
    saveAppearanceProgress()
    await page.getByRole('button', { name: /^← / }).click()
    await page.getByRole('tablist', { name: '设置分类', exact: true }).waitFor({ state: 'hidden' })
    await page.locator('[data-u6-activity-rail]').waitFor()
    await page.locator('.ds-floating-composer textarea').waitFor({ state: 'visible' })
    const zoomSnapshot = () => page.evaluate(() => {
      const active = document.activeElement, visible = selector => Boolean(document.querySelector(selector)?.getClientRects().length)
      return { at: Date.now(), ratio: devicePixelRatio, width: innerWidth, hasFocus: document.hasFocus(), settingsVisible: visible('[role="tablist"][aria-label="设置分类"]'), railVisible: visible('[data-u6-activity-rail]'), composerVisible: visible('.ds-floating-composer textarea'), activeElement: { tag: active?.tagName, role: active?.getAttribute('role'), label: active?.getAttribute('aria-label'), id: active?.id, type: active?.getAttribute('type') } }
    })
    const onZoomKey = message => { if (message.text().startsWith('__S165_ZOOM_KEY__')) { appearanceProgress.keyEvents.push(JSON.parse(message.text().slice('__S165_ZOOM_KEY__'.length))); saveAppearanceProgress() } }
    page.on('console', onZoomKey)
    await page.evaluate(() => document.addEventListener('keydown', function onKey(event) {
      if (!event.ctrlKey || !['-', '0'].includes(event.key)) return
      console.info('__S165_ZOOM_KEY__' + JSON.stringify({ at: Date.now(), key: event.key, code: event.code, ctrlKey: event.ctrlKey, isTrusted: event.isTrusted, defaultPrevented: event.defaultPrevented }))
      if (event.key === '0') document.removeEventListener('keydown', onKey)
    }))
    const zoomBefore = await zoomSnapshot(); appearanceProgress.beforeKey = zoomBefore; saveAppearanceProgress()
    let zoomed
    try {
      await page.keyboard.press('Control+-')
      await page.waitForFunction(before => devicePixelRatio < before.ratio && innerWidth > before.width, zoomBefore)
      zoomed = await zoomSnapshot(); appearanceProgress.zoomed = zoomed; saveAppearanceProgress()
      await page.keyboard.press('Control+0'); await page.waitForFunction(ratio => Math.abs(devicePixelRatio - ratio) < 0.001, zoomBefore.ratio)
    } finally { appearanceProgress.afterWait = await zoomSnapshot(); saveAppearanceProgress(); page.off('console', onZoomKey) }
    writeFileSync(join(root, 's165-appearance.json'), JSON.stringify({ themes, original: appearance, testedScale: nextScale, fontState, fontFocus, zoomBefore, zoomed, errors }, null, 2))
    verify('s165-scale-focus', 'actual font scaling preserves keyboard focus and normal native zoom changes then restores scale without renderer errors', fontFocus && zoomed.ratio < zoomBefore.ratio && zoomed.width > zoomBefore.width && errors.length === 0, errors.join('; '))

    assert.equal(await page.evaluate(async () => (await window.dsGui.getSettings()).agents.juscite.model), model)
    writeFileSync(join(root, 'business-source-ids.json'), JSON.stringify({ caseA: caseA.id, caseB, lead: lead.id, node: node.id, task: task.id, material: material.id, deadline: deadline.id, consultation: consultation.id, hearing: hearing.id, project: project.id, review: review.id, mail: inbound.id, courier: courier.id }, null, 2))
    writeFileSync(join(root, 'synthetic-provider-wire.json'), JSON.stringify(modelHits, null, 2))
  })
  // The helper has now normally closed the owned application and flushed both
  // native/runtime output streams. Inspect only these synthetic-profile logs.
  const logNames = ['shell/shell.log','candidate.stdout.log','candidate.stderr.log'], logBytes = logNames.map(name => readFileSync(join(artifactRoot, name)))
  const logNeedles = [Buffer.from(mail.password), Buffer.from(Buffer.from(mail.password).toString('base64'))]
  writeFileSync(join(artifactRoot, 'mail-credential-proof.json'), JSON.stringify({ ...mailBackupProof, logs: logNames, logsCheckedAfterNativeQuit: true, logBytes: logBytes.map(bytes => bytes.length), logFindings: logBytes.map((bytes, index) => ({ name: logNames[index], literalPresent: bytes.includes(logNeedles[0]), base64Present: bytes.includes(logNeedles[1]) })), passwordWrittenToReceipt: false }, null, 2))
  verify('mail-no-credential-leak', 'actual normal backup and flushed native/runtime logs omit the synthetic mailbox credential and native secrets store', mailBackupProof?.actualCasesStore && mailBackupProof.archiveMembers > 0 && mailBackupProof.secretStoreAbsent && logBytes.some(bytes => bytes.length > 0) && logBytes.every(bytes => logNeedles.every(needle => !bytes.includes(needle))))
} catch (error) {
  if (artifactRoot && provider) writeFileSync(join(artifactRoot, 'synthetic-provider-wire.json'), JSON.stringify(provider.hits, null, 2))
  if (!assertionFailed) check('fatal', 'actual candidate business chain completed without a fixture or product exception', false, error.stack || String(error))
  else console.error(error.stack || String(error))
} finally {
  if (artifactRoot && provider) writeFileSync(join(artifactRoot, 'synthetic-chat-compact-wire.json'), JSON.stringify(provider.state.chatRequests, null, 2))
  await provider?.close()
  await mail?.close()
  const coreObserved = observed.filter(id => !id.startsWith('s165-') && !addedChecks.includes(id)), s165Observed = observed.filter(id => id.startsWith('s165-')), addedObserved = observed.filter(id => addedChecks.includes(id))
  console.log('REACHED_BUSINESS_CHECKS=' + coreObserved.length + '\nNOT_RUN_BUSINESS_CHECKS=' + (plannedBusinessChecks - coreObserved.length) + '\nREACHED_S165_CHECKS=' + s165Observed.length + '\nNOT_RUN_S165_CHECKS=' + (plannedS165Checks - s165Observed.length) + '\nREACHED_ADDED_CHECKS=' + addedObserved.length + '\nNOT_RUN_ADDED_CHECKS=' + (addedChecks.length - addedObserved.length) + '\nARTIFACTS=' + (artifactRoot || 'launch-not-reached'))
  if (artifactRoot) writeFileSync(join(artifactRoot, 'business-checks.json'), JSON.stringify({ plannedBusinessChecks, plannedS165Checks, plannedAddedChecks: addedChecks, coreObserved, s165Observed, addedObserved, observed, notRunBusinessChecks: plannedBusinessChecks - coreObserved.length, notRunS165Checks: plannedS165Checks - s165Observed.length, notRunAddedChecks: addedChecks.length - addedObserved.length }, null, 2))
  process.exitCode = finish('PROBE-CANDIDATE-BUSINESS-UI')
}
