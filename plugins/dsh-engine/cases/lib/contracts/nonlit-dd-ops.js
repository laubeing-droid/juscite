/**
 * Due diligence reporting, rounds, export, batching, and import handlers for nonlit.js.
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError, invalid } from '../shared.js'
import { revConflict } from './http.js'
import { requireCalendarDate } from '../../workbench.js'

const day = (value, label) => (value === '' || value === undefined ? '' : requireCalendarDate(value, label))
const text = (input, keys) => Object.fromEntries(keys.map((key) => {
  if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`)
  return [key, (input[key] ?? '').trim()]
}))
const requiredText = (value) => { if (typeof value !== 'string' || !value.trim()) throw invalid('必填文字不能为空'); return value.trim() }
const missingItem = (item) => !['已提供', '不适用'].includes(item.coverage)

const readReport = (db, id, revision) => {
  const row = db.prepare('SELECT snapshot FROM dd_reports WHERE request_id=? AND revision=?').get(id, revision)
  if (!row) throw invalid('报告版本不存在')
  return JSON.parse(row.snapshot)
}

export function handleDdRound(ctx, input, o) {
  const { db, state } = ctx
  const { coverage, receipts } = state(o.dd.id), prior = coverage.find((r) => r.id === input.itemId)
  if (input.itemId && !prior) throw invalid('请求行不属于本轮计划')
  if (input.expectedRevision !== (prior?.revision ?? 0)) throw revConflict('请求行已更新，请重新读取')
  const item = text(input, ['requirement', 'origin', 'period', 'provider', 'handover', 'proof', 'condition', 'coverage', 'check', 'method', 'limits', 'note'])
  if (!item.requirement || !item.origin) throw invalid('请填写请求内容与依据')
  if (!['未提供', '部分', '已提供', '替代材料', '不适用', '现场查看'].includes(item.coverage) || !['待核', '存疑', '已核'].includes(item.check)) throw invalid('覆盖或核验状态不明')
  if (item.coverage === '不适用' && !item.note) throw invalid('请注明不适用理由')
  if (item.coverage === '现场查看' && (!item.method || !item.limits)) throw invalid('请注明现场查看方法及范围限制')
  const sources = receipts.filter((r) => input.receiptIds?.includes(r.id)).map((r) => ({ id: r.id, material: r.material_id, revision: r.material_revision }))
  if (sources.length !== (input.receiptIds ?? []).length) throw invalid('请重新选择本请求当前收件')
  if (item.condition === '空模板') item.coverage = '未提供'
  if (item.condition === '期间不全') item.coverage = '部分'
  if (item.condition === '内容矛盾' || item.coverage !== '已提供') item.check = '待核'
  if (['已提供', '部分', '替代材料'].includes(item.coverage) && !sources.length) throw invalid('覆盖状态需要实际收件')
  const entry = { ...item, id: prior?.id ?? randomUUID(), revision: input.expectedRevision + 1, sources, operator: o.actor, at: Date.now() }
  db.prepare('INSERT INTO dd_rounds VALUES(?,?,?,?)').run(o.dd.id, entry.id, entry.revision, JSON.stringify(entry))
  return { entry }
}

export async function handleDdFollow(ctx, input, o) {
  const { coverage, issues } = ctx.state(o.dd.id)
  const target = [...coverage.filter(missingItem), ...issues].find((r) => r.id === input.id)
  if (!target || input.confirm !== true) throw invalid('请选择并确认待跟进的缺口或问题')
  const task = await o.get('butler/tasks', {
    caseId: o.caseId, source: 'dd:' + o.dd.id + ':' + target.id,
    title: '尽调跟进 · ' + (target.requirement || target.category) + ' · ' + target.id, due: day(input.due, '跟进日'),
  })
  if (!task.id || task.caseId !== o.caseId) throw new NamedApiError('dependency_invalid', '未取得同案待办', 502)
  return { task }
}

export function handleDdReport(ctx, input, o) {
  const { db, state } = ctx
  if (input.revision) return readReport(db, o.dd.id, input.revision)
  if (!['阶段稿', '最终稿'].includes(input.stage)) throw invalid('请选择交付阶段')
  const current = state(o.dd.id), last = current.reports[0]?.revision ?? 0, prior = last ? readReport(db, o.dd.id, last) : null
  const { issues, coverage, receipts, history, closing, links } = current
  const earlier = new Map((prior?.issues ?? []).map((i) => [i.id, i]))
  const changes = issues.map((i) => {
    const old = earlier.get(i.id)
    return {
      id: i.id,
      change: !old ? '新增' : i.handling === '已解决' && old.handling !== i.handling ? '新解决'
        : ['pending', 'green', 'yellow', 'red'].indexOf(i.severity) > ['pending', 'green', 'yellow', 'red'].indexOf(old.severity) ? '升级' : '延续',
    }
  })
  const snapshot = {
    requestId: o.dd.id, stage: input.stage, revision: last + 1, createdAt: new Date().toISOString(), legalBasis: 'UNKNOWN',
    plan: JSON.parse(o.dd.scope_json), issues, coverage, history, receipts, closing, links, changes,
    added: receipts.filter((r) => !prior?.receipts.some((p) => p.id === r.id)).map((r) => r.material_id),
    removed: (prior?.receipts ?? []).filter((p) => !receipts.some((r) => r.id === p.id)).map((p) => p.material_id),
    coverageChanges: coverage.filter((r) => !prior?.coverage.some((p) => p.id === r.id && p.revision === r.revision && p.coverage === r.coverage)),
  }
  db.prepare('INSERT INTO dd_reports VALUES(?,?,?)').run(o.dd.id, snapshot.revision, JSON.stringify(snapshot))
  return snapshot
}

export async function handleDdExport(ctx, input, o) {
  const r = readReport(ctx.db, o.dd.id, input.revision), { kind } = input
  const format = { coverage: 'xlsx', issues: 'md', supplement: 'docx', work: 'docx', management: 'docx', workHtml: 'html', managementHtml: 'html' }[kind]
  if (!format) throw invalid('未知导出类型')
  const name = o.dd.id + '-r' + r.revision + '-' + kind + '.' + format
  const header = [o.dd.id, r.stage, '报告版本 ' + r.revision, r.createdAt, '法源 UNKNOWN', '计划 ' + r.plan.version, '基准日 ' + (r.plan.asOf || '待核')]
  const row = (i) => [i.id, String(i.revision), i.requirement, i.period, i.coverage, i.check, i.provider, i.handover, i.proof, i.condition, i.method, i.limits, i.note, i.sources.map((s) => s.material + ' r' + s.revision).join('、')]
  const management = kind.startsWith('management'), issues = r.issues.filter((i) => !management || i.approved)
  const content = ['# ' + header.join(' · '), '范围与限制 ' + JSON.stringify(r.plan)]
  if (kind === 'supplement') {
    content.push('## 补件请求（未发送）', ...r.coverage.filter(missingItem).map((i) => row(i).join(' · ')))
  } else {
    content.push('## 核验限制', ...r.coverage.filter((i) => missingItem(i) || i.check !== '已核').map((i) => row(i).join(' · ')),
      '已登记 ' + r.receipts.length + ' 份，未读或不可读 ' + r.receipts.filter((i) => i.read_status !== 'reviewed').length + ' 份。')
    for (const i of issues) {
      content.push('## ' + i.category + ' · ' + i.id + ' · ' + i.severity,
        '底稿 ' + i.source.id + ' r' + i.source.revision + ' ' + i.source.start + '–' + i.source.end + ' · ' + i.material,
        '判断 ' + (i.judgment || '待核') + ' · 核验 ' + i.verification + ' · 影响 ' + (i.impact || '待核') + ' · 依据 ' + (i.basis || '待核'),
        '限制 ' + (i.limits || '待核') + ' · 处理 ' + (i.handling || '待处理') + ' · 条件 ' + i.actions.join('、') + ' · ' + (i.cpRef || '') + ' ' + (i.cpVersion || ''))
      if (!management) content.push(JSON.stringify(i))
    }
  }
  const md = content.join('\n\n')
  if (format === 'md' || format === 'html') {
    const html = '<!doctype html><meta charset="utf-8"><pre style="white-space:pre-wrap">' + md.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</pre>'
    return { name, base64: Buffer.from(format === 'md' ? md : html).toString('base64') }
  }
  const spec = format === 'xlsx'
    ? { format, sheets: [{ name: '覆盖表', rows: [header, ['请求行', '版本', '要求', '期间', '覆盖', '核验', '提供人', '时间', '交接凭据', '原状', '方法', '限制', '备注', '材料位置'], ...r.coverage.map(row)] }, { name: '历轮回件', rows: [header, ...r.history.map(row)] }] }
    : { format, content: md }
  const result = await o.get('docs/write/export', spec)
  if (!result.contentBase64) throw new NamedApiError('dependency_invalid', '文书服务未返回导出件', 502)
  return { name, base64: result.contentBase64 }
}

export async function handleDdBatch(ctx, input, o) {
  const { db, receipts, state } = ctx
  const all = receipts(o.dd.id), ids = input.receiptIds ?? all.map((r) => r.id), columns = input.columns
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw invalid('请明确选择不重复的收件')
  if (!Array.isArray(columns) || !columns.length || new Set(columns).size !== columns.length || columns.some((c) => typeof c !== 'string' || !c.trim())) throw invalid('请填写不重复的目标列')
  const rows = ids.map((id, index) => {
    const r = all.find((row) => row.id === id)
    if (!r) throw invalid('所选收件不属于本次尽调请求')
    return { row: index + 1, receiptId: r.id, id: r.material_id, revision: r.material_revision, title: r.title }
  })
  const id = randomUUID()
  const manifest = { id, caseId: o.caseId, requestId: o.dd.id, rows, columns, sent: 0, operator: o.actor, instructions: '仅核对选定版本。返回 JSON 数组，每行含 row、id、revision、cells，逐列给出 column、value、quote。未知项留待核对。' }
  db.prepare("INSERT INTO dd_batches VALUES(?,?,?,'[]','[]',1)").run(id, o.dd.id, JSON.stringify(manifest))
  return { ...state(o.dd.id), batchId: id }
}

export async function handleDdImport(ctx, input, o) {
  const { db, state, document, issueRules } = ctx
  const batch = state(o.dd.id).batches.find((b) => b.id === input.batchId)
  if (!batch || batch.stale || batch.revision !== input.expectedRevision) throw revConflict('请核对批次和材料版本')
  const { rows, columns } = batch.manifest
  const save = () => {
    o.ensure()
    const updated = db.prepare('UPDATE dd_batches SET results=?,qa_sample_json=?,revision=revision+1 WHERE id=? AND revision=?').run(JSON.stringify(batch.results), JSON.stringify(batch.samples), batch.id, batch.revision)
    if (!updated.changes) throw revConflict('批次已更新')
    batch.revision++
  }
  if (input.sample) {
    if (!Array.isArray(input.sample) || !input.sample.length || new Set(input.sample.map((r) => r.row)).size !== input.sample.length) throw invalid('抽样记录不完整')
    const entries = input.sample.map(({ row, outcome, reason }) => {
      const r = batch.results.find((res) => res.row === row)
      if (!r || !['error', 'pass'].includes(outcome) || (outcome === 'pass' && r.cells.some((c) => !c.matched))) throw invalid('未核实的回收行不能标为抽检正确')
      return { row, outcome, reason: requiredText(reason) }
    })
    for (const entry of entries) await document(o, rows[entry.row - 1].id, rows[entry.row - 1].revision)
    batch.samples.push({ entries, operator: o.actor, at: Date.now(), expand: entries.some((e) => e.outcome === 'error') })
    save()
  } else {
    const local = input.local === true, records = local ? rows.filter((r) => !batch.results.some((prev) => prev.row === r.row)) : input.results
    if (!Array.isArray(records) || new Set(records.map((r) => r.row)).size !== records.length) throw invalid('导入行号重复或格式错误')
    for (const record of records) {
      const row = rows[record.row - 1]
      if (!row || row.row !== record.row || record.id !== row.id || record.revision !== row.revision) throw revConflict('结果行与指定材料或版本不符')
      if (batch.results.some((r) => r.row === row.row)) throw revConflict('该行已有结果，不能覆盖')
      const doc = await document(o, row.id, row.revision)
      const cells = local ? columns.map((column) => {
        const hit = issueRules.find((rule) => rule[0] === column)?.[1]?.exec(doc.content)
        const quote = hit?.[0] ?? (doc.content.includes(column) ? column : '')
        return { column, value: quote ? '命中候选' : '待核', quote }
      }) : record.cells
      if (!Array.isArray(cells) || new Set(cells.map((c) => c.column)).size !== cells.length || cells.some((c) => !columns.includes(c.column))) throw invalid('结果列与批次不符')
      const result = columns.map((column) => {
        const cell = cells.find((c) => c.column === column), quote = typeof cell?.quote === 'string' ? cell.quote : ''
        const start = quote.trim() ? doc.content.indexOf(quote) : -1
        return { column, value: cell?.value ?? null, quote, matched: start >= 0, source: { id: doc.id, revision: doc.revision, start, end: start < 0 ? null : start + quote.length } }
      })
      batch.results.push({ row: row.row, id: row.id, revision: row.revision, origin: local ? 'local' : 'manual_import', cells: result })
      if (local) save()
    }
    if (!local) save()
  }
  return state(o.dd.id)
}
