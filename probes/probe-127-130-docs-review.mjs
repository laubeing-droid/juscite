#!/usr/bin/env node
/** #127/#130: real DSH mount + synthetic OOXML and plugin API workflow. @cat:守卫 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs'

ensureAbiCompatibleNode()
const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)))
const scratch = join(REPO, 'probes', 'out')
mkdirSync(scratch, { recursive: true })
const root = mkdtempSync(join(scratch, 'p127-130-'))
const { check, finish } = makeChecks()
console.log(`SYNTHETIC_ROOT=${root}`)
const environment = {
  DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'runtime'), JUSCITE_DOCS_DB: join(root, 'docs.db'),
  JUSCITE_SKILL_ROOTS: join(REPO, 'packaging', 'assets-src', 'skills'), JUSCITE_USER_SKILL_ROOT: join(root, 'user-skills'),
}
const saved = new Map(Object.keys(environment).map((key) => [key, process.env[key]]))
Object.assign(process.env, environment)
const imp = (name) => import(pathToFileURL(join(REPO, 'runtime', 'dist', name)).href)
const { openStore } = await imp('store/db.js')
const { EventBus } = await imp('server/events.js')
const { ApprovalGate } = await imp('server/approval-gate.js')
const { UserInputGate } = await imp('server/user-input-gate.js')
const { DshPluginHost } = await imp('host/dsh/host.js')
const store = openStore(environment.JUSCITE_DATA_DIR)
const bus = new EventBus(store)
const names = [], policies = []
const host = new DshPluginHost({ dataDir: environment.JUSCITE_DATA_DIR, store, bus,
  gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto',
  registerToolNames: (values) => names.push(...values), registerToolPolicies: (values) => policies.push(...values),
})
const moduleId = 'juscite.bridge.juscite-docs'
let calls = 0
const run = async (name, args, signal) => {
  const id = `p127_${++calls}`
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' })
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' })
  const tool = host.moduleHost().toolsOf(moduleId).find((row) => row.name === name)
  if (!tool) throw new Error(`未挂载工具 ${name}`)
  return tool.run(args, { threadId: id, turnId: `turn_${id}`, callId: `call_${id}`, mode: 'agent', ...(signal ? { signal } : {}) })
}
const reject = async (name, args, includes) => {
  try { await run(name, args); return false } catch (error) { return String(error.message).includes(includes) }
}

try {
  const report = await host.mountPackage(join(REPO, 'plugins', 'dsh-engine', 'docs'))
  check('M1', '真实 DSH 挂载 docs 插件', report.length === 1 && report[0].module === moduleId && report[0].status === 'started')
  check('M2', '三个新工具 EXACT-NAME 出线', ['docx_comments', 'contract_compare', 'judgment_extract'].every((name) => names.includes(name)))
  check('M3', '新增工具均保持 on-request 审批合同', ['docx_comments', 'contract_compare', 'judgment_extract'].every((name) => policies.some(([key, value]) => key === name && value === 'on-request')))
  check('M4', 'docs 工具全集 26 件（含原件读写）', host.moduleHost().toolsOf(moduleId).length === 26)
  const fixture = join(root, '合同原件.docx')
  const createFixture = spawnSync('py', ['-3', '-c', `
import sys
from zipfile import ZipFile, ZIP_DEFLATED
parts = {
'[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
'_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>合同价款为</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>人民币100元。</w:t></w:r></w:p><w:p><w:r><w:t>重复条款</w:t></w:r></w:p><w:p><w:r><w:t>重复条款</w:t></w:r></w:p><w:p><w:hyperlink r:id="rIdLink"><w:r><w:t>关联条款</w:t></w:r></w:hyperlink></w:p><w:sectPr/></w:body></w:document>',
'word/styles.xml': '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Normal"/></w:styles>',
'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid" TargetMode="External"/></Relationships>',
'word/media/image.bin': b'\\x00SYNTHETIC-IMAGE\\xff',
}
with ZipFile(sys.argv[1], 'w', ZIP_DEFLATED) as archive:
 for name, data in parts.items(): archive.writestr(name, data)
`, fixture], { encoding: 'utf8', windowsHide: true })
  if (createFixture.status !== 0) throw new Error(createFixture.stderr)
  const source = readFileSync(fixture)
  const plan = [{ search: '为人民币100', comment: '请复核价款约定。\n与签署页核对。', severity: 'high' },
    { search: '重复条款', occurrence: 2, scope: 'paragraph', comment: '请核对重复条款。' },
    { search: '关联', comment: '请确认关联条款。' }]
  const written = await run('docx_comments', { operation: 'write', path: fixture, filename: '批注甲.docx', author: '合成审查员', comments: plan })
  check('C1', '三条批注写入且闭环有效', written.applied.length === 3 && written.verification.valid && written.verification.count === 3)
  check('C2', '跨 run 定位范围精确，不扩大到整段', written.verification.comments[0].anchor === '为人民币100')
  check('C3', '整段与 hyperlink 内精确范围可达', written.verification.comments[1].anchor === '重复条款' && written.verification.comments[2].anchor === '关联')
  check('C4', '风险等级与审查人分离', written.verification.comments[0].author === '合成审查员' && written.verification.comments[0].text.startsWith('风险等级：高\n'))
  check('C5', '缺省时间为固定元数据值', written.date_policy === 'fixed_metadata' && written.verification.comments.every((row) => row.date === '2000-01-01T00:00:00Z'))
  check('C6', '原件字节零变更', readFileSync(fixture).equals(source))
  const second = await run('docx_comments', { operation: 'write', path: fixture, filename: '批注乙.docx', author: '合成审查员', comments: plan })
  check('C7', '相同输入副本逐字节确定', readFileSync(written.path).equals(readFileSync(second.path)))
  const again = await run('docx_comments', { operation: 'write', path: written.path, filename: '重复执行.docx', author: '合成审查员', comments: plan })
  check('C8', '重复执行不追加批注', again.applied.length === 0 && again.skipped.length === 3 && again.verification.count === 3)
  check('C9', '幂等输出字节稳定', readFileSync(again.path).equals(readFileSync(written.path)))
  const read = await run('docx_comments', { operation: 'read', path: written.path })
  const verify = await run('docx_comments', { operation: 'verify', path: written.path })
  check('C10', '读取/校验回读同一批注清单', read.valid && verify.valid && JSON.stringify(read.comments) === JSON.stringify(verify.comments))
  const preservation = spawnSync('py', ['-3', '-c', `
import sys
from zipfile import ZipFile
from xml.dom import minidom
with ZipFile(sys.argv[1]) as source, ZipFile(sys.argv[2]) as target:
 assert source.read('word/styles.xml') == target.read('word/styles.xml')
 assert source.read('word/media/image.bin') == target.read('word/media/image.bin')
 doc=minidom.parseString(target.read('word/document.xml'))
 w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
 assert doc.documentElement.getAttribute('xmlns:w14') == 'http://schemas.microsoft.com/office/word/2010/wordml'
 assert len(doc.getElementsByTagNameNS(w,'b')) == 2
 assert len(doc.getElementsByTagNameNS(w,'i')) == 2
 assert len(doc.getElementsByTagNameNS(w,'jc')) == 1
 assert len(doc.getElementsByTagNameNS(w,'hyperlink')) == 1
 assert all(info.date_time == (1980,1,1,0,0,0) for info in target.infolist())
 print('preserved')
`, fixture, written.path], { encoding: 'utf8', windowsHide: true })
  check('C11', '格式/样式/图片/命名空间保留，ZIP 时间固定', preservation.status === 0, preservation.stderr)
  check('N1', '无匹配拒绝，不回退挂错段', await reject('docx_comments', { operation: 'write', path: fixture, author: '合成审查员', filename: '不应生成1.docx', comments: [{ search: '不存在', comment: 'x' }] }, '命中 0'))
  check('N2', '多匹配必须精确指定', await reject('docx_comments', { operation: 'write', path: fixture, author: '合成审查员', filename: '不应生成2.docx', comments: [{ search: '重复条款', comment: 'x' }] }, '命中 2'))
  check('N3', '无审查人拒写', await reject('docx_comments', { operation: 'write', path: fixture, comments: plan }, '审查人'))
  check('N4', '导出路径穿越拒绝', await reject('docx_comments', { operation: 'write', path: fixture, filename: '../escape.docx', author: '合成审查员', comments: plan }, '路径分隔符'))
  check('N5', '禁止覆盖原件', await reject('docx_comments', { operation: 'write', path: written.path, filename: '批注甲.docx', author: '合成审查员', comments: plan }, '禁止覆盖原件'))
  check('N6', '定位失败不留半成品', !existsSync(join(root, 'exports', '不应生成1.docx')) && !existsSync(join(root, 'exports', '不应生成2.docx')))
  check('N6b', '整批中途定位失败也不输出', await reject('docx_comments', { operation: 'write', path: fixture, author: '合成审查员', filename: '整批失败.docx', comments: [plan[0], { search: '不存在', comment: 'x' }] }, '命中 0') && !existsSync(join(root, 'exports', '整批失败.docx')))
  check('N6c', '无效日历日期拒绝', await reject('docx_comments', { operation: 'write', path: fixture, author: '合成审查员', date: '2026-99-99T12:00:00Z', comments: plan }, 'month'))
  const controller = new AbortController(); controller.abort()
  let cancelled = false
  try { await run('docx_comments', { operation: 'write', path: fixture, filename: '已取消.docx', author: '合成审查员', comments: plan }, controller.signal) } catch (error) { cancelled = /cancel|取消|abort/i.test(error.message) }
  check('N7', '取消调用无输出', cancelled && !existsSync(join(root, 'exports', '已取消.docx')))
  const runningController = new AbortController()
  const interrupted = run('docx_comments', { operation: 'write', path: fixture, filename: '运行取消.docx', author: '合成审查员', comments: plan }, runningController.signal).then(() => false, (error) => /cancel|取消|abort/i.test(error.message))
  setTimeout(() => runningController.abort(), 20)
  const parallel = await run('contract_compare', { before_text: '独立调用', after_text: '独立调用' })
  check('N8', '运行中取消不留下输出，也不终止另一调用', await interrupted && !existsSync(join(root, 'exports', '运行取消.docx')) && parallel.identical)
  const alternate = join(root, '替代前缀.docx')
  const namespaceFixture = spawnSync('py', ['-3', '-c', `
import sys
from zipfile import ZipFile, ZIP_DEFLATED
with ZipFile(sys.argv[1]) as source, ZipFile(sys.argv[2], 'w', ZIP_DEFLATED) as target:
 for name in source.namelist():
  data = source.read(name)
  if name == 'word/document.xml': data = data.replace(b'xmlns:w=', b'xmlns:m=').replace(b'w:', b'm:')
  if name == '[Content_Types].xml':
   data = data.replace(b'<Types xmlns=', b'<ct:Types xmlns:ct=').replace(b'</Types>', b'</ct:Types>').replace(b'<Default ',b'<ct:Default ').replace(b'<Override ',b'<ct:Override ')
  if name == 'word/_rels/document.xml.rels':
   data = data.replace(b'<Relationships xmlns=', b'<rel:Relationships xmlns:rel=').replace(b'</Relationships>',b'</rel:Relationships>').replace(b'<Relationship ',b'<rel:Relationship ')
  target.writestr(name,data)
`, fixture, alternate], { encoding: 'utf8', windowsHide: true })
  if (namespaceFixture.status !== 0) throw new Error(namespaceFixture.stderr)
  const alternateWritten = await run('docx_comments', { operation: 'write', path: alternate, filename: '前缀批注.docx', author: '合成审查员', comments: [plan[0]] })
  check('N9', 'Word/关系/Content-Type 非默认前缀仍可写回并解析', (await run('docx_comments', { operation: 'verify', path: alternateWritten.path })).valid)
  check('N10', '既有输出不被另一调用覆盖', await reject('docx_comments', { operation: 'write', path: fixture, filename: '批注甲.docx', author: '另一合成审查员', comments: plan }, '输出文件已存在') && readFileSync(written.path).equals(readFileSync(second.path)))
  const competing = await Promise.allSettled(['合成甲', '合成乙'].map((author) => run('docx_comments', { operation: 'write', path: fixture, filename: '同名并发.docx', author, comments: [plan[0]] })))
  check('N11', '同名并发恰一成功，另一具名拒绝且产物仍可校验', competing.filter((result) => result.status === 'fulfilled').length === 1
    && competing.some((result) => result.status === 'rejected' && result.reason.message.includes('输出文件已存在'))
    && (await run('docx_comments', { operation: 'verify', path: join(root, 'exports', '同名并发.docx') })).valid)
  const comparison = await run('contract_compare', { before_path: fixture, after_path: written.path })
  check('D1', '仅批注不构成正文差异', comparison.identical && comparison.count === 0)
  const diff = await run('contract_compare', { before_text: '第一条\n原价100元\n末条', after_text: '第一条\n现价200元\n新增条款\n末条', filename: '合同比对.md' })
  check('D2', '合同增删改及来源行范围', diff.count === 1 && diff.changes[0].kind === 'replace' && diff.changes[0].before[0] === '原价100元' && diff.changes[0].after.length === 2 && diff.changes[0].before_range[0] === 2)
  check('D3', '比对报告保存可回读', existsSync(diff.path) && readFileSync(diff.path, 'utf8') === diff.content)
  const diffAgain = await run('contract_compare', { before_text: '第一条\n原价100元\n末条', after_text: '第一条\n现价200元\n新增条款\n末条' })
  check('D4', '比对确定性', JSON.stringify(diff.changes) === JSON.stringify(diffAgain.changes) && diff.content === diffAgain.content)
  const judgmentText = '合成市中级人民法院\n民事判决书\n（2026）合01民终123号\n上诉人：合成甲公司，住所合成市。\n法定代表人：甲。\n委托诉讼代理人：合成律师。\n被上诉人：合成乙公司。\n案由：买卖合同纠纷\n一审法院认为：原审说理不得冒充本院结论。\n原审判决如下：原审处理。\n二审期间：双方陈述。\n本院查明：本院确认的事实。\n本院认为：本案应依《合成规则》第十条处理。\n判决如下：\n一、维持合成处理。\n二、承担合成费用。\n审判长 合成审判员'
  const judgment = await run('judgment_extract', { text: judgmentText })
  check('J1', '案号/法院/审级/类型准确提取', judgment.judgment.case_number === '（2026）合01民终123号' && judgment.judgment.court === '合成市中级人民法院' && judgment.judgment.procedure === '二审' && judgment.judgment.document_type === '判决书')
  check('J2', '原审转述与本院认定分开', judgment.prior_instance_sections.length === 2 && judgment.judgment.court_reasoning.includes('本案应依') && !judgment.judgment.court_reasoning.includes('原审说理'))
  check('J3', '代理人归属与法条原样抽取', judgment.judgment.parties[0].attorney === '合成律师。' && judgment.judgment.applied_laws[0] === '《合成规则》第十条')
  check('J4', '来源行号与未核法律状态明确', judgment.source_ranges.court_reasoning.start_line === 13 && judgment.legal_authority_status === 'UNKNOWN' && !judgment.truncated)
  const unknown = await run('judgment_extract', { text: '未知材料\n仅有一段文字' })
  check('J5', '无证据不默认一审或判决书', unknown.judgment.procedure === 'unknown' && unknown.judgment.document_type === 'unknown' && unknown.missing.includes('case_number'))
  const claims = await run('judgment_extract', { text: '诉讼请求：\n' + Array.from({ length: 12 }, (_, i) => `${i+1}、合成请求${i+1}`).join('\n') + '\n本院认为：合成说理\n判决如下：合成结果' })
  check('J6', '十二条诉请不静默截断', claims.judgment.claims.length === 12)
  const execution = await run('judgment_extract', { text: '合成市人民法院\n执行裁定书\n（2026）合0101执12号' })
  check('J7', '执行阶段与审级分轴', execution.procedure_stage === '执行' && execution.judgment.procedure === 'unknown')
  const allegation = await run('judgment_extract', { text: '上诉人（原审被告）：合成甲。\n原告诉称：请求依法处理。\n被告辩称：不同意。' })
  check('J8', '诉称辩称不误当当事人名称，原审角色保留', allegation.judgment.parties.length === 1 && allegation.judgment.parties[0].name === '合成甲' && allegation.judgment.parties[0].original_role === '原审被告')
  const cited = await run('judgment_extract', { text: '原告：合成甲。\n原告诉称：依据《主张规则》第一条。\n一审法院认为：依据《原审规则》第二条。\n本院认为：参照《本院规则》第三条。\n判决如下：合成结果。' })
  check('J9', '当事人/原审引注不冒充本院引注，原始引用仍可追溯', cited.judgment.applied_laws.length === 1 && cited.judgment.applied_laws[0] === '《本院规则》第三条' && cited.observed_law_citations.length === 3)
  const evidenceItems = [{ name: '合成合同|原件', source: '合成当事人', purpose: '证明合意', pages: '1-3', original_status: '原件', elements: '合同成立', review_note: '核对签章', group: '合同成立', authenticity: '待复核' },
    { name: '合成流水', source: '合成提供方', purpose: '证明付款', pages: '4-5', group: '款项交付' }]
  const evidence = await run('evidence_list', { case_name: '合成案件', items: evidenceItems, options: { depth: 'deep', grouped: true } })
  check('E1', '分组/原件/要件/复核列齐全', ['## 合同成立', '## 款项交付', '原件情况', '对应要件', '复核提示', '真实性自评', '待复核事项'].every((text) => evidence.content.includes(text)))
  check('E2', 'Markdown 单元格转义与全局序号', evidence.content.includes('合成合同\\|原件') && evidence.content.includes('| 2 | 合成流水'))
  const catalogArgs = { case_name: '合成案件', items: evidenceItems, options: { variant: 'catalog', party: '合成举证方', case_number: '合成号', deadline: '待核定', submission_date: '2026-12-04', signatory: '合成提交人' } }
  const catalog = await run('evidence_list', catalogArgs)
  const catalogAgain = await run('evidence_list', catalogArgs)
  check('E3', '目录文书头和落款经模板渲染', catalog.content.startsWith('# 证据目录') && catalog.content.includes('举证方：合成举证方') && catalog.content.includes('提交人：合成提交人') && catalog.missing.length === 0)
  check('E4', '目录重复调用确定且模板只登记一份', JSON.stringify(catalog) === JSON.stringify(catalogAgain) && (await run('template_list', {})).templates.filter((row) => row.name === '证据目录').length === 1)
  check('E5', '旧四字段清单仍保持旧表头', (await run('evidence_list', { case_name: '旧合同', items: [{ name: '合成证据' }] })).content.includes('| 序号 | 证据名称 | 证据来源 | 证明内容 | 页码 |'))
  check('E6', '非法字段仍具名拒绝', await reject('evidence_list', { case_name: '合成案件', items: [{ name: '合成', invented: 'x' }] }, '未知字段'))
  const route = host.connectionFetchResolve('/api/juscite-docs/review/judgment')
  const apiResponse = await route.fetch(new Request('http://127.0.0.1/api/juscite-docs/review/judgment', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: judgmentText }) }))
  check('A1', '插件同源 API 可达且与工具同结果', apiResponse.status === 200 && (await apiResponse.json()).judgment.case_number === judgment.judgment.case_number)
  check('A2', '四条新 API 均由 docs 插件承接', ['comments', 'compare', 'judgment', 'evidence'].every((name) => host.connectionFetchResolve(`/api/juscite-docs/review/${name}`)?.pluginId.includes('juscite-docs')))
} catch (error) {
  check('UNEXPECTED', '文书生产链无未捕获错误', false, error.stack)
} finally {
  await host.disposeAll()
  check('X1', '插件退役摘除工具', host.moduleHost().toolsOf(moduleId).length === 0)
  for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
}
process.exit(finish('probe-127-130-docs-review'))
