#!/usr/bin/env node
// @cat: 守卫
/** Fifteen bounded follow-ups: original twelve plus three #144 local sources.
 * Actual EXE/AppShell/preload/R/P only. API calls seed synthetic owner facts or
 * read them back; every asserted user action uses the product's real UI.
 * Run only in the coordinator's exclusive window, after the law-link payload
 * has been repacked. This is not an installer, legal-applicability or OCR test.
 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { withCandidatePage, createCandidateModelFixture, waitForCandidateClients } from './candidate-product-rig.mjs'

const appDir = resolve(process.argv[2] || '')
assert.ok(process.argv[2], 'usage: node probes/probe-candidate-followup-ui.mjs <actual-app-dir>')
const planned = ['empty-home-eight', 'home-three-shortcuts', 'home-task-complete', 'butler-restore-home-bell',
  'case-deadline-target', 'case-hearing-target', 'calendar-today-panel', 'calendar-ics-uid',
  'lpr-two-rows', 'local-history-step-up-clear', 'year-trend-readings', 'civil-585-local-version',
  'annual-implementation-local-source', 'noncompete-local-policy-source', 'lawyer-fees-local-policy-source']
const results = new Map(planned.map(id => [id, { id, status: 'NOT_RUN' }]))
let rootPath, provider, fatal
console.log('PLANNED_FOLLOWUP_CHECKS=' + planned.length)
const scene = async (id, work) => {
  assert.ok(results.has(id) && results.get(id).status === 'NOT_RUN', 'unique planned check: ' + id)
  try { const detail = await work(); results.set(id, { id, status: 'PASS', detail }); console.log('PASS [' + id + ']') }
  catch (error) { results.set(id, { id, status: 'FAIL', error: error.message }); console.error('FAIL [' + id + '] ' + error.message); throw error }
}
try {
  provider = await createCandidateModelFixture()
  await withCandidatePage(appDir, async ({ page, root, saveDownload }) => {
    rootPath = root; page.setDefaultTimeout(15000)
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
    const label = (name, scope = page) => scope.getByLabel(name, { exact: true })
    const api = async (domain, path, body) => {
      const response = await page.evaluate(async input => {
        const result = await window.dsGui.runtimeRequest(input.path.startsWith('/v1/') ? input.path : '/v1/dsh/plugin-api/api/juscite-' + input.domain + input.path,
          input.body === undefined ? 'GET' : 'POST', input.body === undefined ? undefined : JSON.stringify(input.body))
        return { status: result.status, data: JSON.parse(result.body || '{}') }
      }, { domain, path, body })
      assert.equal(response.status, 200, JSON.stringify(response.data)); return response.data
    }
    const open = async id => {
      await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '应用', exact: true }).click()
      await page.locator('[data-app-drawer-row="plugin:' + id + '"]').click()
    }
    const home = page.getByRole('main', { name: '工作台首页', exact: true })
    const homeCard = name => home.locator('.juscite-home-stat').filter({ has: page.getByText(name, { exact: true }) }).locator('strong')
    const readHome = async () => {
      await open('workspace-home')
      const sources = home.locator('details.juscite-home-sources')
      if (!await sources.evaluate(node => node.open)) await sources.locator('summary').click()
      await button('刷新全部来源', home).click(); await home.locator('time[aria-label="当前本机时间"]').waitFor()
    }
    const bell = page.locator('.juscite-notice-bell')
    const notices = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '消息与提醒', exact: true }) })
    const refreshBell = async () => { await bell.click(); await button('刷新', notices).click() }
    const closeBell = () => label('关闭消息与提醒', notices).click()
    const password = 'SYNTHETIC-FOLLOWUP-ONLY-20261204'
    const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'))
    const year = today.slice(0, 4), previousYear = String(Number(year) - 1)

    // Same real model-settings bootstrap as Business94; reconnect before login.
    const initial = page.getByRole('dialog').filter({ has: page.locator('#initial-setup-title') })
    if (await initial.count()) await initial.getByRole('button', { name: '关闭', exact: true }).first().click()
    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: '模型网关', exact: true }).click()
    await page.getByRole('button', { name: /^自定义/ }).click()
    await page.locator('[data-model-gateway-models] input[type=password]').fill('synthetic-followup-provider-key')
    await label('接口地址').fill(provider.origin + '/v1'); await button('测试连接并拉取清单').click()
    await page.getByText('已读取实际模型清单；选择模型并应用后生效。', { exact: true }).waitFor()
    await label('默认对话模型').selectOption(provider.model); await button('使用此模型并重新连接').click()
    await page.getByText(/模型设置已应用/).waitFor(); await waitForCandidateClients(page)
    await page.getByRole('tab', { name: '我的资料', exact: true }).click(); await button('设置访问保护').click()
    await label('用户名（3–32位字母、数字或 . _ -）').fill('synthetic.followup')
    await label('密码（至少8位）').fill(password); await label('再次输入密码').fill(password); await button('提交').click()
    await page.getByRole('status').filter({ hasText: '操作已完成' }).waitFor(); await button('已保存恢复码').click()
    assert.equal((await api('workspace', '/access/status')).stepUp, false, 'setup must not silently grant step-up')
    await page.getByRole('button', { name: /^← / }).click(); await page.locator('[data-u6-activity-rail]').waitFor()

    await scene('empty-home-eight', async () => {
      await readHome()
      const cards = home.locator('[aria-label="八项业务指标"] .juscite-home-stat')
      await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="八项业务指标"] strong')].length === 8 &&
        [...document.querySelectorAll('[aria-label="八项业务指标"] strong')].every(node => /^0(?:\.00)?$/.test(node.textContent.replaceAll(',', ''))))
      assert.equal(await cards.count(), 8); assert.ok(await cards.evaluateAll(nodes => nodes.every(node => !node.disabled)))
      assert.equal((await api('cases', '/workbench/cases')).cases.length, 0)
      assert.equal((await api('butler', '/tasks/board?status=all')).total, 0)
      return { eightValues: await cards.locator('strong').allTextContents(), freshOwningStores: true }
    })
    await scene('home-three-shortcuts', async () => {
      const nav = home.getByRole('navigation', { name: '首页快捷入口', exact: true })
      assert.equal(await nav.getByRole('button').count(), 3)
      await button('历年分析', nav).click(); await page.getByRole('table', { name: '年度业务明细', exact: true }).waitFor()
      assert.equal(await page.getByRole('tab', { name: '历年趋势', exact: true }).getAttribute('aria-selected'), 'true')
      await readHome(); await button('开庭日历', nav).click(); await page.getByRole('grid', { name: '开庭月历', exact: true }).waitFor()
      await readHome(); await button('智能录入建档', nav).click(); await page.getByRole('main', { name: '智能录入建档', exact: true }).waitFor()
      return { pages: ['juscite-statistics:history', 'hearing-calendar', 'case-intake'] }
    })

    // Only synthetic owner seeds. The same task is completed/restored by UI.
    const task = await api('butler', '/tasks', { title: '合成首页闭环唯一待办', due: today, priority: 'high' })
    await scene('home-task-complete', async () => {
      await readHome(); await page.getByRole('checkbox', { name: '完成 ' + task.title, exact: true }).waitFor()
      assert.equal(await homeCard('待办任务').innerText(), '1')
      await refreshBell(); await notices.locator('[data-notification-id="todo:' + task.id + '"]').waitFor(); await closeBell()
      await page.getByRole('checkbox', { name: '完成 ' + task.title, exact: true }).check()
      await page.getByRole('status').filter({ hasText: '待办已完成。' }).waitFor()
      assert.equal((await api('butler', '/tasks/item?id=' + task.id)).task.status, 'done')
      await page.waitForFunction(() => [...document.querySelectorAll('.juscite-home-stat')].find(node => node.querySelector('span')?.textContent === '待办任务')?.querySelector('strong')?.textContent === '0')
      await refreshBell(); await page.waitForFunction(id => !document.querySelector('[data-notification-id="todo:' + id + '"]'), task.id)
      assert.match(await bell.getAttribute('aria-label'), /0 条未读/); await closeBell()
      await open('butler-tasks'); await page.getByRole('group', { name: '待办状态筛选' }).getByRole('button', { name: /^已完成 / }).click()
      await page.locator('[data-task-id="' + task.id + '"]').waitFor()
      return { taskId: task.id, status: 'done', homeQueued: 0, bellUnread: 0 }
    })
    await scene('butler-restore-home-bell', async () => {
      await button('恢复', page.locator('[data-task-id="' + task.id + '"]')).click()
      await page.getByRole('status').filter({ hasText: '待办已恢复' }).waitFor()
      assert.equal((await api('butler', '/tasks/item?id=' + task.id)).task.status, 'queued')
      await readHome(); await page.getByRole('checkbox', { name: '完成 ' + task.title, exact: true }).waitFor()
      assert.equal(await homeCard('待办任务').innerText(), '1')
      await refreshBell(); await notices.locator('[data-notification-id="todo:' + task.id + '"]').waitFor()
      assert.match(await bell.getAttribute('aria-label'), /1 条未读/); await closeBell()
      return { taskId: task.id, status: 'queued', homeQueued: 1, bellUnread: 1 }
    })

    const caseInput = { title: '合成补验同案定位甲', party: '合成委托甲', opponent: '合成对方乙', caseNo: '(合成)补验001',
      case_type: 'civil_first', case_status: 'draft', our_role: '原告代理人', court: '合成补验法院', amount_cents: 0, agency_fee_cents: '', opened_on: today }
    const caseA = (await api('cases', '/workbench/save', caseInput)).case
    const caseB = (await api('cases', '/workbench/save', { ...caseInput, title: '合成上一年度案件乙', caseNo: '(合成)补验002', opened_on: previousYear + '-06-01' })).case
    const node = (await api('cases', '/workbench/case?id=' + caseA.id)).nodes[0]
    const deadline = (await api('schedule-links', '/deadlines/save', { title: '合成同案独立法律期限', mode: 'manual', dueDate: today, caseId: caseA.id, nodeId: node.id })).deadline
    const hearing = (await api('schedule-links', '/hearings/save', { type: '谈话', date: today, time: '10:30', caseId: caseA.id,
      court: caseInput.court, courtroom: '合成补验唯一法庭', notes: '合成通知核对记录；仅本机测试。' })).hearing
    const openCaseA = async () => {
      await open('juscite-cases-workbench')
      const row = page.locator('[data-cases-workbench] tr').filter({ has: page.getByText(caseA.title, { exact: true }) })
      await button('打开', row).click(); await page.getByRole('tablist', { name: '案件资料', exact: true }).waitFor()
    }
    await scene('case-deadline-target', async () => {
      await openCaseA(); await page.getByRole('tab', { name: '工作节点', exact: true }).click()
      await button('查看节点期限 ' + node.name).click()
      const detail = page.getByRole('article', { name: '期限详情', exact: true }); await detail.waitFor()
      assert.ok((await detail.innerText()).includes(deadline.title))
      const actual = (await api('schedule-links', '/deadlines/item?id=' + deadline.id + '&caseId=' + caseA.id)).deadline
      assert.equal(actual.nodeId, node.id); assert.equal(actual.caseId, caseA.id)
      return { caseId: caseA.id, nodeId: node.id, deadlineId: actual.id }
    })
    await scene('case-hearing-target', async () => {
      await openCaseA(); await page.getByRole('tab', { name: '庭期', exact: true }).click()
      await button(hearing.title, page.getByRole('region', { name: '本案真实庭期', exact: true })).click()
      const detail = page.getByRole('article', { name: '庭期详情', exact: true }); await detail.waitFor()
      assert.ok((await detail.innerText()).includes(hearing.courtroom))
      assert.equal((await api('schedule-links', '/hearings/item?id=' + hearing.id + '&caseId=' + caseA.id)).hearing.id, hearing.id)
      return { caseId: caseA.id, hearingId: hearing.id, noGuessedNodeRelation: true }
    })
    await scene('calendar-today-panel', async () => {
      await open('hearing-calendar'); await page.locator('[data-calendar-date="' + today + '"]').click()
      const panel = page.getByRole('complementary', { name: '当日事项', exact: true })
      await panel.locator('[data-calendar-item="' + hearing.id + '"]').waitFor()
      await button('查看庭期', panel.locator('[data-calendar-item="' + hearing.id + '"]')).click()
      assert.ok((await page.getByRole('article', { name: '庭期详情', exact: true }).innerText()).includes(hearing.courtroom))
      return { selected: today, hearingId: hearing.id }
    })
    await scene('calendar-ics-uid', async () => {
      const exported = page.waitForEvent('download'); await button('导出日历').click()
      const original = join(root, 'calendar-original.ics'); await saveDownload(await exported, original)
      const text = readFileSync(original, 'utf8'); assert.ok(text.includes('UID:' + hearing.uid))
      const uid = 'synthetic-followup-' + hearing.id + '@juscite.invalid', title = '合成ICS未核对通知'
      const imported = text.replace('UID:' + hearing.uid, 'UID:' + uid).replace(/^SUMMARY:.*$/m, 'SUMMARY:' + title)
      const inputFile = join(root, 'calendar-synthetic-import.ics'); writeFileSync(inputFile, imported)
      for (const expected of ['新增 1 项，更新 0 项', '新增 0 项，更新 0 项']) {
        const chooser = page.waitForEvent('filechooser'); await button('导入日程').click(); await (await chooser).setFiles(inputFile)
        await page.getByRole('status').filter({ hasText: expected }).waitFor()
      }
      const calendar = await api('schedule-links', '/calendar?' + new URLSearchParams({ from: today, to: today, selected: today }))
      assert.equal(calendar.external.filter(row => row.uid === uid).length, 1)
      assert.equal((await api('schedule-links', '/hearings?caseId=' + caseA.id + '&status=all')).hearings.length, 1)
      const finalDownload = page.waitForEvent('download'); await button('导出日历').click()
      const finalFile = join(root, 'calendar-after-import.ics'); await saveDownload(await finalDownload, finalFile)
      const roundtrip = readFileSync(finalFile, 'utf8').replace(/\r?\n[ \t]/g, '')
      assert.equal(roundtrip.split('UID:' + uid).length - 1, 1); assert.equal(roundtrip.split('UID:' + hearing.uid).length - 1, 1)
      return { hearingId: hearing.id, originalUid: hearing.uid, importedUid: uid, importedOnce: true, noAutomaticHearing: true }
    })

    await scene('lpr-two-rows', async () => {
      await open('juscite-calculators'); await button('民间借贷', page.getByRole('navigation', { name: '计算器分类' })).click()
      await label('计算项目').selectOption('loan.lpr_four_times'); await button('增加一笔').click()
      for (const [index, principal, date] of [[1, '100000.00', '2025-05-20'], [2, '200000.00', '2024-07-22']]) {
        await label('第' + index + '笔本金（元）').fill(principal); await label('第' + index + '笔合同成立日').fill(date)
        await label('第' + index + '笔试算日数').fill('365')
      }
      await button('逐笔试算并保存').click(); await page.getByRole('status').filter({ hasText: '已逐笔处理2笔' }).waitFor()
      const history = (await api('calc', '/history')).records
      assert.equal(history.length, 2); assert.ok(history.every(row => row.method === 'loan.lpr_four_times'))
      assert.deepEqual(history.map(row => row.params.principal_yuan).sort(), ['100000.00', '200000.00'])
      assert.equal(await page.getByRole('region', { name: '试算结果', exact: true }).count(), 2)
      for (const row of history) assert.ok((await page.locator('.jc-calc').innerText()).includes(String(row.result.annual_rate_percent)))
      return { independentHistoryIds: history.map(row => row.id), principals: history.map(row => row.params.principal_yuan) }
    })
    await scene('local-history-step-up-clear', async () => {
      await button('本机历史').click(); await page.getByRole('heading', { name: '全部本机计算底稿', exact: true }).waitFor()
      await button('查看底稿').first().waitFor()
      assert.equal(await button('查看底稿').count(), 2)
      await button('计算', page.locator('.jc-calc')).click(); await button('本机历史').click()
      await button('查看底稿').first().waitFor()
      assert.equal(await button('查看底稿').count(), 2)
      await button('清空本机历史').click(); await button('取消', page.getByRole('dialog', { name: '确认清空历史', exact: true })).click()
      assert.equal((await api('calc', '/history')).records.length, 2)
      assert.equal((await api('workspace', '/access/status')).stepUp, false)
      await button('清空本机历史').click(); await button('确认清空', page.getByRole('dialog', { name: '确认清空历史', exact: true })).click()
      const prompt = page.getByRole('dialog', { name: '重新验证身份', exact: true }); await prompt.waitFor()
      // The first denied request must leave both real worksheets intact.
      assert.equal((await api('calc', '/history')).records.length, 2)
      await label('当前密码（重新验证）', prompt).fill(password); await button('提交', prompt).click()
      await page.getByRole('status').filter({ hasText: '计算历史已清空' }).waitFor()
      assert.equal((await api('calc', '/history')).records.length, 0)
      assert.equal((await api('workspace', '/access/status')).stepUp, true)
      return { refreshed: 2, cancelPreserved: 2, preStepUpPreserved: 2, final: 0, actualStepUpDialog: true }
    })

    for (const [caseId, date, amount] of [[caseA.id, today, '230000'], [caseB.id, previousYear + '-06-02', '120000']]) {
      await api('calc', '/fees/save', { name: '合成年度读数 ' + date, amount_cents: amount, kind: 'income', status: 'received',
        occurred_on: date, received_on: date, case_id: caseId, source_type: 'manual' })
    }
    await scene('year-trend-readings', async () => {
      await open('juscite-statistics'); await page.getByRole('tab', { name: '历年趋势', exact: true }).click()
      const table = page.getByRole('table', { name: '年度业务明细', exact: true })
      const verifyRows = async expected => {
        await table.waitFor(); await page.waitForFunction(n => document.querySelectorAll('[aria-label="年度业务明细"] tbody tr').length === n, expected.annual.length)
        for (const row of expected.annual) {
          const cells = await table.locator('tbody tr').filter({ has: page.getByRole('cell', { name: row.year, exact: true }) }).getByRole('cell').allTextContents()
          assert.deepEqual(cells, ['year', 'opened', 'closed', 'received_yuan', 'pending_yuan', 'advances_yuan', 'total_pending_yuan'].map(key => String(row[key])))
        }
      }
      const all = await api('calc', '/statistics'); await verifyRows(all)
      assert.equal(all.annual.find(row => row.year === year).received_yuan, '2300.00')
      assert.equal(all.annual.find(row => row.year === previousYear).received_yuan, '1200.00')
      await label('统计年份').selectOption(previousYear); const selected = await api('calc', '/statistics?year=' + previousYear); await verifyRows(selected)
      assert.equal(selected.cards.opened, 1); assert.equal(selected.cards.received_yuan, '1200.00')
      assert.equal(await page.getByRole('img', { name: '历年收案与结案', exact: true }).count(), 1)
      assert.equal(await page.getByRole('img', { name: '历年实收与当前未收余额', exact: true }).count(), 1)
      assert.equal(await page.locator('circle[aria-label="' + previousYear + ' 收案 1件"]').count(), 1)
      assert.equal(await page.locator('circle[aria-label="' + previousYear + ' 实收 1200.00元"]').count(), 1)
      return { years: all.annual.map(row => row.year), selected: previousYear, receivedYuan: selected.cards.received_yuan }
    })
    await scene('civil-585-local-version', async () => {
      await open('juscite-calculators'); await button('违约金与逾期利息', page.getByRole('navigation', { name: '计算器分类' })).click()
      await label('计算项目').selectOption('civil.penalty')
      for (const [name, value] of [['计算基数（元）', '100000.00'], ['日率day/总率total', 'day'], ['约定日比例（%）', '0.01'], ['违约日数', '30']]) await label(name).fill(value)
      await button('试算并保存').click(); const result = page.getByRole('region', { name: '试算结果', exact: true }); await result.waitFor()
      assert.ok((await result.innerText()).includes('300.00'))
      await page.getByText('镜像版本：公布 20200528；施行 20210101。适用版本请另核。', { exact: true }).waitFor()
      await button('本机法条 · 中华人民共和国民法典', result).click()
      const localLaw = page.getByRole('region', { name: '本机法条原文', exact: true }); await localLaw.waitFor()
      assert.match(await localLaw.innerText(), /第五百八十五条/); assert.match(await localLaw.innerText(), /约定.*违约金/)
      const texts = await localLaw.locator('p').allTextContents(); assert.equal(texts.length, 3)
      assert.ok(texts.every(text => !/^第一条\s/.test(text)))
      await page.screenshot({ path: join(root, 'candidate-civil-585-local-version.png'), fullPage: true })
      return { article: '第五百八十五条', paragraphs: texts.length, promulgated: '20200528', effective: '20210101', externalLinkClicked: false, legalApplicabilityVerified: false }
    })
    await scene('annual-implementation-local-source', async () => {
      await open('juscite-calculators'); await button('工伤与劳动报酬', page.getByRole('navigation', { name: '计算器分类' })).click()
      await label('计算项目').selectOption('annual_leave')
      for (const [name, value] of [['累计工作年数', '8'], ['全年/新入职/离职：full/new/termination', 'full'], ['已安排天数', '2'], ['月工资（元，可留空）', '8700.00'], ['月计薪天数', '21.75']]) await label(name).fill(value)
      await button('试算并保存').click(); await page.getByRole('status').filter({ hasText: '试算已保存到本机' }).waitFor()
      const result = page.getByRole('region', { name: '试算结果', exact: true })
      assert.ok((await result.innerText()).includes('3600.00'))
      const record = (await api('calc', '/history')).records.find(row => row.method === 'annual_leave')
      assert.equal(record.result.remaining_days, 3)
      const ref = record.result.law_references.find(row => row.title === '企业职工带薪年休假实施办法')
      const codes = ['000000000005000000', '000000000010000000', '000000000011000000', '000000000012000000']
      assert.deepEqual(ref.article_codes, codes); assert.equal(ref.local_document.code, '1.2.156.3005.6-1300000000356120080918000000000')
      assert.equal(ref.legal_applicability_verified, false)
      await page.getByText('镜像版本：公布 20080918；施行 20080918。适用版本请另核。', { exact: true }).waitFor()
      await button('本机法条 · 企业职工带薪年休假实施办法', result).click()
      const panel = page.getByRole('region', { name: '本机法条原文', exact: true }); await panel.waitFor()
      const actual = await api('legal', ref.local_path)
      assert.deepEqual(actual.articles.map(row => row.contentCode), codes); assert.deepEqual(actual.missing, []); assert.equal(actual.capped, false)
      assert.equal(await panel.locator('p').count(), 4)
      for (const article of actual.articles) await panel.getByText(article.text, { exact: true }).waitFor()
      const officialHrefs = await result.getByRole('link', { name: '官方原文', exact: true }).evaluateAll(links => links.map(link => link.getAttribute('href')))
      assert.equal(officialHrefs.length, 2); assert.ok(officialHrefs.includes(ref.url))
      await page.screenshot({ path: join(root, 'candidate-annual-implementation-source.png'), fullPage: true })
      return { historyId: record.id, document: ref.local_document.code, codes, promulgated: '20080918', effective: '20080918', legalApplicabilityVerified: false, externalLinkClicked: false }
    })
    await scene('noncompete-local-policy-source', async () => {
      await open('juscite-calculators'); await button('工伤与劳动报酬', page.getByRole('navigation', { name: '计算器分类' })).click()
      await label('计算项目').selectOption('labor.non_compete')
      for (const [name, value] of [['离职前月平均工资（元）', '8000.00'], ['当地最低工资（元）', '2500.00'], ['最低工资依据', '合成地区' + year + '公告（仅隔离测试）'], ['已选补偿比例（%）', '30'], ['已核月数', '12']]) await label(name).fill(value)
      await button('试算并保存').click(); await page.getByRole('status').filter({ hasText: '试算已保存到本机' }).waitFor()
      const result = page.getByRole('region', { name: '试算结果', exact: true }); assert.ok((await result.innerText()).includes('30000.00'))
      const record = (await api('calc', '/history')).records.find(row => row.method === 'labor.non_compete'), ref = record.result.law_references[0]
      assert.equal(record.result.monthly_yuan, '2500.00'); assert.equal(ref.local_reference.id, 'mohrss-non-compete-2025-40')
      assert.deepEqual(ref.local_reference.paragraphs, ['p023', 'p024']); assert.equal(ref.local_document, null); assert.equal(ref.legal_applicability_verified, false)
      await button('本机政策原文 · 企业实施竞业限制合规指引', result).click()
      const panel = page.getByRole('region', { name: '本机政策原文', exact: true }); await panel.waitFor()
      const actual = await api('legal', ref.local_path); assert.equal(actual.lcccEncoded, false); assert.equal(actual.WJBS, undefined)
      assert.deepEqual(actual.articles.map(row => row.contentCode), ['p023', 'p024'])
      for (const article of actual.articles) await panel.getByText(article.text, { exact: true }).waitFor()
      const text = await panel.innerText(); assert.match(text, /政策参考资料，未入 LCCC/); assert.match(text, /第十三条/); assert.match(text, /30%/); assert.match(text, /50%/)
      assert.ok(text.includes('人社厅发〔2025〕40号 · 落款 2025-09-04；官方转载 2025-09-13。'))
      assert.ok(text.includes('来源：中国政府网客户端（页面注明来源：人力资源社会保障部网站）'))
      assert.equal(await panel.getByRole('link', { name: '已存正文的官方转载页面', exact: true }).getAttribute('href'), 'https://app.www.gov.cn/govdata/gov/202509/13/536638/article.html')
      assert.equal(await result.getByRole('link', { name: '官方原文', exact: true }).getAttribute('href'), ref.url)
      await page.screenshot({ path: join(root, 'candidate-noncompete-policy-source.png'), fullPage: true })
      return { historyId: record.id, policyId: actual.id, paragraphs: ref.local_reference.paragraphs, issuedOn: actual.source.issuedOn, publishedOn: actual.source.publishedOn, lcccEncoded: false, externalLinkClicked: false }
    })
    await scene('lawyer-fees-local-policy-source', async () => {
      await open('juscite-calculators'); await button('律师费', page.getByRole('navigation', { name: '计算器分类' })).click()
      await label('计算项目').selectOption('lawyer.contingency_fee')
      await label('标的额（元）').fill('1000000.00'); await label('已核案型（须核是否禁用风险代理）').fill('财产争议')
      await button('试算并保存').click(); await page.getByRole('status').filter({ hasText: '试算已保存到本机' }).waitFor()
      const result = page.getByRole('region', { name: '试算结果', exact: true }); assert.ok((await result.innerText()).includes('180000.00'))
      const record = (await api('calc', '/history')).records.find(row => row.method === 'lawyer.contingency_fee'), ref = record.result.law_references[0]
      assert.equal(ref.local_reference.id, 'moj-lawyer-fees-2021-87'); assert.deepEqual(ref.local_reference.paragraphs, ['p011'])
      assert.equal(ref.local_document, null); assert.equal(ref.legal_applicability_verified, false)
      await button('本机政策原文 · 关于进一步规范律师服务收费的意见', result).click()
      const panel = page.getByRole('region', { name: '本机政策原文', exact: true }); await panel.waitFor()
      const actual = await api('legal', ref.local_path); assert.equal(actual.lcccEncoded, false); assert.equal(actual.WJBS, undefined)
      assert.deepEqual(actual.articles.map(row => row.contentCode), ['p011']); await panel.getByText(actual.articles[0].text, { exact: true }).waitFor()
      const text = await panel.innerText(); assert.match(text, /政策参考资料，未入 LCCC/); assert.match(text, /（六）严格限制风险代理收费金额/)
      for (const percent of [18, 15, 12, 9, 6]) assert.ok(text.includes(percent + '%'))
      assert.ok(text.includes('司发通〔2021〕87号 · 落款 2021-12-28；官方转载 2022-04-05。')); assert.ok(text.includes('来源：会宁县人民政府（页面注明来源：司法部官网）'))
      assert.equal(await panel.getByRole('link', { name: '已存正文的官方转载页面', exact: true }).getAttribute('href'), 'https://www.huining.gov.cn/xxgk/bmxxgk/sfj/fdzdgknr/ggflfw/art/2023/art_5cf50fe642b742a0a9c44dc2cca25826.html')
      assert.equal(await result.getByRole('link', { name: '官方原文', exact: true }).getAttribute('href'), 'https://www.moj.gov.cn/pub/sfbgw/zwxxgk/fdzdgknr/fdzdgknrtzwj/202203/t20220324_451428.html')
      await page.screenshot({ path: join(root, 'candidate-lawyer-fees-policy-source.png'), fullPage: true })
      return { historyId: record.id, policyId: actual.id, paragraphs: ref.local_reference.paragraphs, issuedOn: actual.source.issuedOn, publishedOn: actual.source.publishedOn, lcccEncoded: false, externalLinkClicked: false }
    })
  })
} catch (error) { fatal = error; console.error(error.stack || String(error)) }
finally {
  if (provider) await provider.close()
  const rows = [...results.values()], summary = { planned: planned.length, pass: rows.filter(row => row.status === 'PASS').length,
    fail: rows.filter(row => row.status === 'FAIL').length, notRun: rows.filter(row => row.status === 'NOT_RUN').length }
  if (rootPath) writeFileSync(join(rootPath, 'followup-results.json'), JSON.stringify({ summary, rows, fatal: fatal?.message }, null, 2))
  console.log('FOLLOWUP_SUMMARY=' + JSON.stringify(summary))
  for (const row of rows.filter(row => row.status === 'NOT_RUN')) console.log('NOT_RUN [' + row.id + ']')
  process.exitCode = fatal || summary.fail || summary.notRun ? 1 : 0
}
