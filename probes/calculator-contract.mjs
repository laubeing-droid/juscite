// #144 A5/A8. Approved navigation, saved calculations and original evidence.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CALCULATOR_GROUPS, sources } from '../plugins/dsh-engine/legal/calc/calculators.js'
import { publicCases } from './calculator-cases.mjs'

const extensions = [
  { name: '费率表', methods: ['fee_scale.calculate'], control: '载入费率表' },
  { name: '已装计算工具', methods: ['tool.invoke'], control: '已装计算工具' },
]

export async function checkCalculatorNavigation(page, catalog) {
  assert.deepEqual(catalog.groups, CALCULATOR_GROUPS)
  const groups = [...CALCULATOR_GROUPS, ...extensions]
  const nav = page.getByRole('navigation', { name: '计算器分类' })
  const menu = page.getByLabel('计算项目', { exact: true })
  assert.deepEqual(await nav.getByRole('button').allTextContents(), groups.map(g => g.name))
  for (const group of groups) {
    const button = nav.getByRole('button', { name: group.name, exact: true })
    await button.click()
    assert.equal(await button.getAttribute('aria-pressed'), 'true', group.name)
    assert.equal(await menu.inputValue(), group.methods[0])
    const options = menu.locator('option')
    assert.deepEqual(await options.evaluateAll(rows => rows.map(r => r.value)), group.methods)
    for (const label of await options.allTextContents()) assert.match(label, /\p{Script=Han}/u, group.name)
    for (const method of group.methods) {
      await menu.selectOption(method)
      assert.equal(await menu.inputValue(), method)
      if (group.control) {
        await page.getByLabel(group.control, { exact: true }).waitFor()
      } else if (method === 'loan.lpr_four_times') {
        await page.getByRole('button', { name: '逐笔试算并保存', exact: true }).waitFor()
      } else {
        const form = page.locator('[data-calc-workbench] form')
        await form.getByRole('button', { name: '试算并保存', exact: true }).waitFor()
        const { fields } = catalog.methods.find(row => row.id === method)
        assert.ok(fields.length || method === 'court_fee.public_notice', method)
        const labels = await form.locator('.jc-fields > label, .jc-fields > fieldset > legend').allTextContents()
        for (const field of fields) assert.ok(labels.some(label => label.startsWith(field.label)), method + ' / ' + field.label)
      }
    }
    console.log('CALCULATOR_NAV ' + group.name + ' ' + group.methods.join(','))
  }
  await nav.getByRole('button', { name: '诉讼费用', exact: true }).click()
  return groups.map(group => group.name)
}

// Statutes and local policies are distinct from user-supplied rates,
// arithmetic and the external regulator's notice.
const statutes = {
  court_fee: '诉讼费用交纳办法', work_injury: '工伤保险条例', lawyer: '关于进一步规范律师服务收费的意见',
  'labor.double_wage': '最高人民法院关于审理劳动争议案件适用法律问题的解释（二）',
  'labor.non_compete': '企业实施竞业限制合规指引', 'labor.severance': '中华人民共和国劳动合同法',
  'labor.piece_rate': '中华人民共和国劳动法', 'labor.special_overtime': '中华人民共和国劳动法',
  'labor.overtime_parameters': '中华人民共和国劳动法', annual_leave: '职工带薪年休假条例',
  'personal_injury.compensation': '最高人民法院关于审理人身损害赔偿案件适用法律若干问题的解释',
  'tax.annual': '中华人民共和国个人所得税法', 'loan.lpr_four_times': '最高人民法院关于审理民间借贷案件适用法律若干问题的规定',
  'interest.delay': '最高人民法院关于执行程序中计算迟延履行期间的债务利息适用法律若干问题的解释',
  'interest.execution': '最高人民法院关于执行程序中计算迟延履行期间的债务利息适用法律若干问题的解释',
  'civil.penalty': '中华人民共和国民法典', 'period.generic': '中华人民共和国民事诉讼法', 'period.add_months': '中华人民共和国民法典',
}

export async function checkCalculatorRecords(call, root, readOriginal) {
  const XLSX = createRequire(new URL('../runtime/package.json', import.meta.url))('xlsx')
  const originals = new Map()
  const checked = []
  for (const method of new Set(CALCULATOR_GROUPS.flatMap(g => g.methods))) {
    const fixture = publicCases.find(row => row.target === method)
    assert.ok(fixture, 'missing independent calculation for ' + method)
    const { input, expected } = fixture
    const { result, history_id } = await call('/calculate', { method, params: input })
    for (const [k, v] of Object.entries(expected)) assert.equal(result[k], v, method + ' / ' + k)
    assert.ok(history_id, method)
    const file = await call('/export?format=base64&id=' + encodeURIComponent(history_id))
    const bytes = Buffer.from(file.base64, 'base64')
    const book = XLSX.read(bytes, { type: 'buffer' })
    const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 })
    const cell = label => rows.find(row => row[0] === label)?.[1]
    assert.equal(cell('计算器'), method)
    assert.deepEqual(JSON.parse(cell('输入')), input, method)
    assert.deepEqual(JSON.parse(cell('完整结果')), result, method)
    assert.ok(Object.values(expected).map(String).includes(cell('主要结果')), method + ' / 主要结果')
    assert.ok(cell('依据')?.trim(), method + ' / 依据')
    if (method === 'work_injury.death') {
      assert.equal(cell('抚恤金月合计'), '8800.00')
      assert.equal(cell('抚恤金月上限'), '8000.00')
      assert.ok(rows.some(row => row[0] === '抚恤金月上限' && row[2].includes('超过上限，须依法分配')))
      assert.deepEqual(rows.filter(row => /^(配偶|其他供养亲属) /.test(row[0])).map(row => row[1]), ['3200.00', '2400.00', '3200.00'])
    }
    if (method === 'interest.segmented') assert.equal(cell('本息合计'), '103000.00')
    if (method === 'lawyer.quote') assert.equal(cell('上浮前费用'), '8000.00')
    const title = statutes[method] ?? statutes[method.split('.')[0]]
    if (title) assert.equal(result.law_references[0]?.title, title, method)
    if (method === 'traffic.allocate') assert.match(result.basis.url, /^https:\/\/www\.nfra\.gov\.cn\//)
    for (const ref of result.law_references) {
      assert.equal(ref.local_missing, null)
      assert.equal(ref.legal_applicability_verified, false)
      assert.ok(rows.some(r => r[0] === '条文定位' && r[1] === ref.title && r[2] === ref.articles))
      assert.ok(ref.local_path && rows.some(r => r[0] === '原文' && r[2] === ref.local_path))
      if (!readOriginal) continue
      if (!originals.has(ref.local_path)) originals.set(ref.local_path, await readOriginal(ref.local_path))
      const doc = originals.get(ref.local_path)
      if (ref.local_reference) assert.equal(doc.id, sources.local_policy_references[ref.title].id)
      else assert.equal(doc.WJBS, sources.local_articles[ref.title].document_code)
      assert.equal(doc.capped, false)
      assert.deepEqual(doc.missing, [])
      assert.ok(doc.articles.length && doc.articles.every(row => row.text.trim()))
      assert.deepEqual(doc.articles.map(r => r.contentCode).sort(), [...(ref.local_reference?.paragraphs ?? ref.article_codes)].sort())
    }
    writeFileSync(join(root, method + '.xlsx'), bytes)
    checked.push(method)
    console.log('CALCULATOR_XLSX ' + method + ' ' + cell('主要结果') + ' ' + cell('依据'))
  }
  return checked
}
