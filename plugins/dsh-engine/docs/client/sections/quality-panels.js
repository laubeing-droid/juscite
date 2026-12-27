import React from 'react'
import { api as defaultApi, h } from './client-core.js'
import { locateTableQuote } from '../../upstream/doc-heuristics/table-quote-locator.js'
import { qualityStages, qualityVerdict } from '../../review-delivery.js'

const { useEffect, useState } = React
const P04W12_CATEGORIES = ['Definitions', 'Cross-References', 'Internal Consistency', 'Parties and Entity Names', 'Numbers, Dates, and Calculations', 'Grammar and Typos', 'Numbering', 'Formatting']
const P04W12_SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 }

async function p04w12Sha256Hex(bytes) {
  if (!(globalThis.crypto && globalThis.crypto.subtle)) throw new Error('当前环境无 WebCrypto，无法计算 bytes 核对值')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function TableLocateControl({ quote, row, locateText }) {
  const [state, setState] = useState(null)
  const locate = () => {
    try {
      if (row && Array.isArray(row.tableRows) && row.tableRows.length) {
        const located = locateTableQuote({ rows: row.tableRows }, quote)
        if (located.status !== 'found') {
          setState(located.status === 'ambiguous' ? { status: 'ambiguous', reason: '引文可对应多行，不猜位置' }
            : located.status === 'limit' ? { status: 'limit', reason: '超出定位预算（格数/字数/状态上限）' }
            : { status: 'not_found', reason: '引文按列交错不可复原于任何一行' })
          return
        }
        setState({ status: 'found', reason: `唯一行：段落 ${located.row.first}–${located.row.last}` })
        if (row.firstQuote && locateText) locateText(row.firstQuote)
        return
      }
      const located = locateText ? locateText(quote) : { status: 'limit', reason: '无定位通道' }
      setState(located && located.status === 'found' ? { status: 'found', reason: '已定位并选中' } : located)
    } catch (error) { setState({ status: 'limit', reason: String(error.message || error) }) }
  }
  return h('span', { className: 'jd-actions', 'data-p04w12-locate': true },
    h('button', { type: 'button', 'data-p04w12-locate-run': true, onClick: locate }, '定位'),
    state && h('small', { className: state.status === 'found' ? 'jd-muted' : 'jd-error', 'data-p04w12-locate-status': state.status },
      state.status === 'found' ? '已定位：' + (state.reason || '')
        : state.status === 'ambiguous' ? 'ambiguous：' + (state.reason || '多处命中，未唯一定位，不选首项')
        : state.status === 'limit' ? 'limit：' + (state.reason || '超出定位预算') : 'not_found：' + (state.reason || '原文未找到')))
}

export function ProofreadPanel({ current, onAskAgent, busy, act, locateText }) {
  const [pasted, setPasted] = useState(''), [report, setReport] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const load = () => act(async () => {
    let parsed
    try { parsed = JSON.parse(pasted) } catch { throw new Error('报告不是合法 JSON（粘贴取证校对运行的 findings JSON）') }
    const findings = Array.isArray(parsed) ? parsed : parsed?.findings
    if (!Array.isArray(findings) || !findings.length) throw new Error('报告 JSON 需为非空 findings 数组（或 {findings:[…]}）')
    for (const row of findings) if (!row || typeof row !== 'object' || !row.category || !row.issue) throw new Error('每条发现至少需要 category 与 issue 字段')
    setError(''); setNotice(''); setReport({ findings, sourceRevision: current?.revision ?? null })
  })
  const adopt = (row) => act(async () => {
    if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话（docx_comments/docx_edit 通道未接线），未写入')
    if (!current) throw new Error('先打开文书')
    const reply = await onAskAgent({ documentId: current.id, revision: current.revision, text: `docx_comments 采纳取证校对发现（${row.category} @ ${row.location || '未指明位置'}）：${row.issue}${row.fix ? ' 建议修复：' + row.fix : ''}。该条为律师人工点选采纳；请以批注/修订落到对应位置，其余未点选发现不得改动正文。` })
    setNotice('已提交采纳意图（' + row.category + '）；写入仍需在修订审阅逐条接受/拒绝，未采纳条目不改正文。')
    return reply
  })
  const grouped = report ? P04W12_CATEGORIES.map((category) => ({ category, rows: report.findings.filter((r) => r.category === category).slice().sort((a, b) => (P04W12_SEVERITY_ORDER[a.severity] ?? 9) - (P04W12_SEVERITY_ORDER[b.severity] ?? 9)) })) : []
  const stale = report && current && report.sourceRevision != null && Number(current.revision) > Number(report.sourceRevision)
  return h('section', { className: 'jd-stage', 'data-p04w12-proofread': true, 'aria-label': '取证校对' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '取证校对（8 类目分 pass · 四档严重度）'), h('p', { className: 'jd-muted' }, '粘贴校对运行输出的 findings JSON；报告只是附件，人工逐条采纳才写 tracked 修订。只粘贴文本运行时报告会列明未检链接/字体/修订/元数据。')),
    h('textarea', { rows: 3, value: pasted, 'aria-label': '校对报告 JSON', 'data-p04w12-proofread-paste': true, placeholder: '{"findings":[{"severity":"critical","category":"Formatting","location":"第2段","issue":"mailto 显示 .com 实际 .com.ph","fix":"改正隐藏目标"}]}', style: { width: '100%', font: 'inherit' }, onChange: (e) => setPasted(e.target.value) }),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !pasted.trim(), 'data-p04w12-proofread-load': true, onClick: load }, '载入报告'), current && h('small', { className: 'jd-muted' }, '当前文书 r' + current.revision)),
    error && h('p', { className: 'jd-error', role: 'alert' }, error), notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    stale && h('p', { className: 'jd-error', role: 'status', 'data-p04w12-proofread-stale': true }, '报告出自 r' + report.sourceRevision + '，当前文书已是 r' + current.revision + '——已过时，请重跑取证校对。'),
    report && grouped.map((g) => g.rows.length && h('div', { className: 'jd-change', key: g.category, 'data-p04w12-pass': g.category },
      h('div', { className: 'jd-change-meta' }, h('strong', null, g.category + ' · ' + g.rows.length + ' 条'), h('span', null, '重点：' + (g.rows.slice(0, 5).map((r) => r.issue).join('；') || '无'))),
      h('table', null, h('thead', null, h('tr', null, ['Severity', 'Category', 'Location', 'Issue', 'Fix'].map((t) => h('th', { key: t }, t)))),
        h('tbody', null, g.rows.map((r, i) => h('tr', { key: i, 'data-p04w12-finding': i }, h('td', null, r.severity || 'low'), h('td', null, r.category), h('td', null, r.location || ''), h('td', null, r.issue), h('td', null, r.fix || ''),
          h('td', null, h(TableLocateControl, { quote: r.locationQuote || r.quote || r.issue, row: r, locateText }), h('button', { type: 'button', disabled: busy, 'data-p04w12-adopt': i, onClick: () => adopt(r) }, '采纳')))))))))
}

export function QualityReviewPanel({ current, busy, act }) {
  const [pasted, setPasted] = useState(''), [textOnly, setTextOnly] = useState(false), [result, setResult] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const run = () => act(async () => {
    let parsed
    try { parsed = JSON.parse(pasted) } catch { throw new Error('发现 JSON 不合法（需 [{stage,severity,location,issue,suggestion,confidence,gaps?}]）') }
    const stages = qualityStages((Array.isArray(parsed) ? parsed : parsed?.findings) ?? [], { textOnly })
    setError(''); setNotice(''); setResult({ stages, verdict: qualityVerdict(stages, current?.revision ?? null), confirmed: {} })
  })
  const archive = () => act(async () => {
    if (!current) throw new Error('先打开文书'); if (!result) throw new Error('先跑八阶段审查')
    const lines = ['# 成稿质量审查（八阶段）', '', 'verdict: ' + result.verdict.verdict, '', 'critical/major/minor: ' + result.verdict.counts.critical + '/' + result.verdict.counts.major + '/' + result.verdict.counts.minor, '']
    for (const s of result.stages.stages) {
      if (!s.findings.length) continue
      lines.push('## ' + s.label)
      for (const f of s.findings) lines.push('- [' + f.severity + '] ' + (f.location || '') + ' ' + f.issue + (f.suggestion ? '（建议：' + f.suggestion + '）' : '') + ' · 置信 ' + f.confidence)
    }
    const saved = await defaultApi('review-reports', { documentId: current.id, revision: current.revision, kind: 'quality', markdown: lines.join('\n') })
    if (!saved.ok) throw new Error(saved.error || '存档失败')
    setNotice('已存档为独立报告附件：' + saved.documentId + '（锚定 r' + saved.sourceRevision + '）。')
    return saved
  })
  const confirmFinding = (key) => setResult((p) => ({ ...p, confirmed: { ...p.confirmed, [key]: !p.confirmed[key] } }))
  const stale = result && current && result.verdict.sourceRevision != null && Number(current.revision) > Number(result.verdict.sourceRevision)
  return h('section', { className: 'jd-stage', 'data-p04w12-quality': true, 'aria-label': '成稿质量审查' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '成稿质量审查（八阶段 · ready 判定）'), h('p', { className: 'jd-muted' }, '内部计算/编号/引用与外部现行法源分列证据；未核权威保 low confidence；大缺口（未决关键金额/缺签署方/旧法引用未核）不得 ready。')),
    h('textarea', { rows: 3, value: pasted, 'aria-label': '质量发现 JSON', 'data-p04w12-quality-paste': true, placeholder: '[{"stage":"internal","severity":"critical","location":"第3条","issue":"金额前后矛盾","gaps":["amount_open"]}]', style: { width: '100%', font: 'inherit' }, onChange: (e) => setPasted(e.target.value) }),
    h('div', { className: 'jd-actions' },
      h('label', null, h('input', { type: 'checkbox', checked: textOnly, 'data-p04w12-quality-textonly': true, onChange: (e) => setTextOnly(e.target.checked) }), ' 仅文本输入（未检布局/修订/元数据）'),
      h('button', { type: 'button', disabled: busy || !pasted.trim(), 'data-p04w12-quality-run': true, onClick: run }, '跑八阶段审查'),
      result && h('button', { type: 'button', disabled: busy || !current, 'data-p04w12-quality-archive': true, onClick: archive }, '存档为独立报告附件')),
    error && h('p', { className: 'jd-error', role: 'alert' }, error), notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    stale && h('p', { className: 'jd-error', role: 'status', 'data-p04w12-quality-stale': true }, '报告出自 r' + result.verdict.sourceRevision + '，当前文书已是 r' + current.revision + '——已过时。'),
    result && h('div', { 'data-p04w12-quality-result': true },
      h('p', { 'data-p04w12-quality-verdict': result.verdict.verdict }, '判定：' + result.verdict.verdict + ' · critical ' + result.verdict.counts.critical + ' / major ' + result.verdict.counts.major + ' / minor ' + result.verdict.counts.minor + ' · sourceRevision r' + result.verdict.sourceRevision + (result.verdict.hardGaps.length ? ' · 大缺口：' + result.verdict.hardGaps.join('、') : '') + (result.verdict.limitations.length ? ' · ' + result.verdict.limitations.join('；') : '')),
      result.stages.stages.map((s) => s.findings.length && h('div', { key: s.key, 'data-p04w12-stage': s.key }, h('strong', null, s.label + ' · ' + s.findings.length),
        s.findings.map((f, i) => h('label', { key: i, style: { display: 'block' } }, h('input', { type: 'checkbox', checked: !!result.confirmed[s.key + ':' + i], onChange: () => confirmFinding(s.key + ':' + i) }), ' [' + f.severity + '] ' + (f.location || '') + ' ' + f.issue + (f.suggestion ? '（建议：' + f.suggestion + '）' : '') + ' · 置信 ' + f.confidence))))))
}

function adversarialPrompt(wanted, current, revisionBefore, audience) {
  return wanted === 'cold-read'
    ? '法官冷读评估（judicial-first-impression 方法）：只给原稿文本，不引入律师未给背景。七段输出（看似何案/困惑点/强感/弱感/未证假设/初判置信/说服所需），事实空跳与已有弱论证分开；「已存在但说服不足」与「缺失未证假设」不得混写；无问题段不强凑缺陷；低中高为主观沟通评估不显示胜诉率；无必要权威只指出缺口不编法条；不预测真实法官态度。被评文书：' + current.title + '（id=' + current.id + '，固定 revision=' + revisionBefore + '，受众：' + audience + '）。'
    : '对方律师单轮六段攻击（opposing-counsel-attack 方法）：固定被评 revision=' + revisionBefore + '，攻击方立场与程序阶段按当前文书；六段（核心理论/公平重构/主攻/怀疑法官/庭审点/缺失主题）按有内容输出，保原文与材料 ID 定位；「未见证据」不得改写为事实不存在；无根据措辞标事实/法源未核 UNKNOWN；这是内部单边攻击工作稿，不当平衡评估或对外发出。被评文书：' + current.title + '（id=' + current.id + '）。'
}

export function AdversarialPanel({ current, onAskAgent, editor, busy, act, api }) {
  const [report, setReport] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [archived, setArchived] = useState([]), [audience, setAudience] = useState('怀疑法官')
  const refreshArchived = () => act(async () => { if (!current) throw new Error('先打开文书'); setArchived((await api('review-reports?documentId=' + encodeURIComponent(current.id))).items ?? []) })
  const run = (wanted) => act(async () => {
    if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话（onAskAgent 通道未接线）')
    if (!current) throw new Error('先打开文书')
    setError(''); setNotice(''); setReport(null)
    const shaBefore = await p04w12Sha256Hex(await editor.current.save()), revisionBefore = current.revision
    setNotice('已提交（' + (wanted === 'cold-read' ? '法官冷读' : '对方律师攻击') + ' · 固定 r' + revisionBefore + '）……完成后将核对 bytes/revision。')
    const reply = await onAskAgent({ documentId: current.id, revision: revisionBefore, text: adversarialPrompt(wanted, current, revisionBefore, audience) })
    const markdown = typeof reply === 'string' ? reply : String(reply?.text ?? reply?.payload?.text ?? reply?.markdown ?? (reply?.payload && typeof reply.payload === 'object' ? JSON.stringify(reply.payload, null, 2) : JSON.stringify(reply, null, 2)))
    const shaAfter = await p04w12Sha256Hex(await editor.current.save()), unchanged = shaBefore === shaAfter && Number(current.revision) === Number(revisionBefore)
    const archivedReport = await api('review-reports', { documentId: current.id, revision: revisionBefore, kind: wanted, markdown })
    if (!archivedReport.ok) throw new Error(archivedReport.error || '报告存档失败')
    setNotice('完成：DOCX bytes ' + (unchanged ? '未变（核对一致 ' + shaBefore.slice(0, 12) + '…）' : '已变化（异常！前 ' + shaBefore.slice(0, 8) + ' 后 ' + shaAfter.slice(0, 8) + '）') + ' · revision 保持 r' + revisionBefore + ' · 已存档 ' + archivedReport.documentId + '。')
    setReport({ kind: wanted, markdown, shaBefore, shaAfter, unchanged, revisionBefore, documentId: archivedReport.documentId, sourceRevision: archivedReport.sourceRevision })
    setArchived((await api('review-reports?documentId=' + encodeURIComponent(current.id))).items ?? [])
  })
  const reopen = (item) => act(async () => {
    const loaded = await api('documents/get?id=' + encodeURIComponent(item.id)), content = loaded?.document?.content ?? loaded?.content ?? ''
    if (!String(content).trim()) throw new Error('报告内容为空或读取失败')
    setReport({ kind: item.kind, markdown: String(content), shaBefore: null, shaAfter: null, unchanged: null, revisionBefore: item.sourceRevision, documentId: item.id, sourceRevision: item.sourceRevision, reopened: true })
    setNotice('已重开报告 ' + item.id + '（被评版本 r' + item.sourceRevision + '）。')
  })
  return h('section', { className: 'jd-stage', 'data-p04w12-adversarial': true, 'aria-label': '对抗评估' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '对抗评估（法官冷读 · 对方律师攻击）'), h('p', { className: 'jd-muted' }, '冷读只给原稿文本不加律师未给背景；攻击是内部单边工作稿，不发客户/法庭；报告为独立附件，不改被评文书任何字节。')),
    current && h('div', { className: 'jd-actions' }, h('label', null, '受众 ', h('input', { type: 'text', value: audience, onChange: (e) => setAudience(e.target.value), style: { width: 120 } })),
      h('button', { type: 'button', disabled: busy, 'data-p04w12-cold-read': true, onClick: () => run('cold-read') }, '法官冷读'),
      h('button', { type: 'button', disabled: busy, 'data-p04w12-attack': true, onClick: () => run('opposing-attack') }, '对方律师攻击'),
      h('button', { type: 'button', disabled: busy || !current, 'data-p04w12-archived-refresh': true, onClick: refreshArchived }, '刷新报告列表')),
    error && h('p', { className: 'jd-error', role: 'alert' }, error), notice && h('p', { className: 'jd-notice', role: 'status', 'data-p04w12-adversarial-notice': true }, notice),
    report && h('div', { className: 'jd-change', 'data-p04w12-adversarial-report': report.kind },
      h('div', { className: 'jd-change-meta' }, h('strong', null, (report.kind === 'cold-read' ? '法官冷读' : '对方律师攻击') + (report.reopened ? '（重开）' : '')), h('span', null, '被评 r' + report.revisionBefore + (report.unchanged === null ? '' : report.unchanged ? ' · bytes 核对一致' : ' · bytes 已变化（异常）'))),
      h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, report.markdown.slice(0, 4000))),
    archived.length > 0 && h('div', { 'data-p04w12-archived': true }, archived.map((it) => h('div', { className: 'jd-actions', key: it.id }, h('button', { type: 'button', disabled: busy, 'data-p04w12-reopen': it.id, onClick: () => reopen(it) }, '重开 ' + (it.kind === 'cold-read' ? '冷读' : it.kind === 'opposing-attack' ? '攻击' : '质量') + '（r' + it.sourceRevision + '）')))))
}

export function AnnotationRelationsPanel({ api, documentId, revision, annotations }) {
  const [state, setState] = useState({ items: [], counts: null, error: '', notice: '', busy: false })
  const [form, setForm] = useState({ sources: '', targets: '', label: '', visibility: 'workspace' }), [includePrivate, setIncludePrivate] = useState(false)
  const load = async () => {
    if (!documentId) return
    try { const r = await api('annotation-relations/list?documentId=' + encodeURIComponent(documentId) + '&includePrivate=' + (includePrivate ? 'true' : 'false')); setState((s) => ({ ...s, items: r.relations || [], counts: r.counts || null, error: '' })) }
    catch (e) { setState((s) => ({ ...s, error: e.message })) }
  }
  useEffect(() => { load() }, [documentId, revision, includePrivate])
  const run = async (action) => { setState((s) => ({ ...s, busy: true, error: '', notice: '' })); try { await action() } catch (e) { setState((s) => ({ ...s, error: e.message })) } finally { setState((s) => ({ ...s, busy: false })) } }
  const create = () => run(async () => {
    await api('annotation-relations/create', { documentId, revision, sources: form.sources.split(/[,\s]+/).filter(Boolean), targets: form.targets.split(/[,\s]+/).filter(Boolean), label: form.label, visibility: form.visibility })
    setForm({ sources: '', targets: '', label: '', visibility: 'workspace' }); setState((s) => ({ ...s, notice: '标注关系已建立' })); await load()
  })
  const setVisibility = (id, visibility) => run(async () => { await api('annotation-relations/visibility', { id, visibility }); setState((s) => ({ ...s, notice: '可见范围已更新为 ' + visibility })); await load() })
  const remove = (id) => run(async () => { await api('annotation-relations/delete', { id }); setState((s) => ({ ...s, notice: '标注关系已删除（原标注保留）' })); await load() })
  return h('section', { className: 'jd-stage', 'aria-label': '标注关系', 'data-annotation-relations': true },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '标注关系'), h('p', { className: 'jd-muted' }, '标注间有向关系边（多端原样保留；只存标注 ID，不复制正文）；可见范围与删除即时生效。')),
    h('div', { className: 'jd-actions' },
      h('input', { 'aria-label': '源标注 ID（逗号分隔）', placeholder: '源标注 ID（逗号分隔）', value: form.sources, onChange: (e) => setForm({ ...form, sources: e.target.value }) }),
      h('input', { 'aria-label': '目标标注 ID（逗号分隔）', placeholder: '目标标注 ID（逗号分隔）', value: form.targets, onChange: (e) => setForm({ ...form, targets: e.target.value }) }),
      h('input', { 'aria-label': '关系标签', placeholder: '关系标签（如 支持/反驳/引用）', value: form.label, onChange: (e) => setForm({ ...form, label: e.target.value }) }),
      h('select', { 'aria-label': '可见范围', value: form.visibility, onChange: (e) => setForm({ ...form, visibility: e.target.value }) }, h('option', { value: 'workspace' }, '全部可见'), h('option', { value: 'case' }, '同案可见'), h('option', { value: 'private' }, '仅私有')),
      h('button', { type: 'button', disabled: state.busy || !documentId || !form.sources.trim() || !form.targets.trim(), onClick: create }, '建立标注关系'),
      h('label', null, h('input', { type: 'checkbox', checked: includePrivate, onChange: (e) => setIncludePrivate(e.target.checked) }), ' 显示私有关系')),
    state.error && h('p', { role: 'alert', className: 'jd-muted' }, state.error), state.notice && h('p', { role: 'status', className: 'jd-muted' }, state.notice),
    h('p', { className: 'jd-muted' }, '当前显示 ' + state.items.length + ' 条' + (state.counts ? '（有效 ' + state.counts.active + ' / 待修 ' + state.counts.pending + '）' : '') + (annotations && annotations.length ? ' · 本页可引用用户注 ' + annotations.length + ' 条' : '')),
    state.items.length === 0 && h('p', { className: 'jd-muted' }, '还没有标注关系。'),
    state.items.map((r) => h('article', { className: 'jd-change', key: r.id, 'data-annotation-relation': r.id },
      h('div', { className: 'jd-change-meta' }, h('strong', null, r.label || '(无标签)'), h('span', null, ' r' + r.revision + ' · ' + r.status + ' · ' + r.visibility)),
      h('p', { className: 'jd-muted' }, (r.sources || []).join(', ') + ' → ' + (r.targets || []).join(', ') + ' · 范围 ' + r.document_id + (r.status === 'pending' ? '（端点未匹配，待修）' : '')),
      h('div', { className: 'jd-actions' },
        h('select', { 'aria-label': '改可见范围 ' + r.id, value: r.visibility, onChange: (e) => setVisibility(r.id, e.target.value) }, h('option', { value: 'workspace' }, '全部可见'), h('option', { value: 'private' }, '仅私有'), h('option', { value: 'case' }, '同案可见')),
        h('button', { type: 'button', disabled: state.busy, onClick: () => remove(r.id) }, '删除关系')))))
}

function RedactSummaryBox({ shown, result }) {
  const parts = shown?.parts ? Object.entries(shown.parts) : [], categories = shown?.categories ? Object.entries(shown.categories) : []
  const blockers = shown?.blockers ? (shown.blockers.residual || []) : [], opaque = Array.isArray(shown?.opaqueParts) ? shown.opaqueParts : []
  return h('div', { 'data-redact-summary': '1' },
    h('p', { className: 'jd-muted' }, '覆盖：' + String(shown.coverage || '') + ' · 状态：' + String(shown.status || (shown.preview ? 'preview' : '')) + ' · 不可逆副本禁还原'),
    parts.length > 0 && h('ul', { 'data-redact-parts': '1' }, parts.map(([p, c]) => h('li', { key: p, 'data-redact-part': p }, '逐部件：' + p + ' × ' + c))),
    categories.length > 0 && h('ul', { 'data-redact-categories': '1' }, categories.map(([n, r]) => h('li', { key: n, 'data-redact-category': n + ':' + String(r && r.status) }, n + ' → ' + String(r && r.status) + (r && r.count !== undefined ? ' × ' + r.count : '')))),
    opaque.length > 0 && h('p', { className: 'jd-muted', 'data-redact-partial': '1' }, 'partial · 未覆盖位置（不可读部件，不能宣称全部清除）：' + opaque.join('、')),
    blockers.length > 0 && h('ul', { 'data-redact-residuals': '1' }, blockers.map((r, i) => h('li', { key: 'r' + i, 'data-redact-residual-reason': r.reason }, '残留/阻断：' + r.reason + ' · ' + r.part + ' · ' + r.where))),
    result && h('div', { className: 'jd-actions', 'data-redact-result': '1' },
      h('a', { href: result.downloadUrl, download: result.filename || 'sanitized.docx', 'data-redact-download': '1' }, '下载脱敏副本'),
      h('button', { type: 'button', disabled: true, 'data-redact-restore-disabled': '1', title: '不可逆副本禁还原' }, '还原（不可逆副本不可还原）')))
}

export function RedactCopyPanel({ api, current }) {
  const [form, setForm] = useState({ values: '', mode: 'true-delete', metadataScrub: true })
  const [state, setState] = useState({ busy: false, error: '', notice: '', preview: null, result: null })
  const run = async (kind) => {
    if (!current) { setState((s) => ({ ...s, error: '先打开文书' })); return }
    const values = form.values.split(/\r?\n/).map((v) => v.trim()).filter(Boolean)
    if (!values.length) { setState((s) => ({ ...s, error: '请填写选值列表（每行一个待删除敏感值）' })); return }
    setState((s) => ({ ...s, busy: true, error: '', notice: '' }))
    try {
      const body = { docId: current.id, revision: current.revision, values, mode: form.mode, metadataScrub: form.metadataScrub, ...(kind === 'apply' ? { expectedRevision: current.revision } : {}) }
      const res = await api(kind === 'apply' ? 'docx/redact-apply' : 'docx/redact-preview', body)
      if (kind === 'apply') setState((s) => ({ ...s, busy: false, result: res, notice: res.status === 'clean' ? '已生成独立脱敏副本（不可逆）' : '已生成脱敏副本：partial（存在未覆盖位置，未宣称全部清除）' }))
      else setState((s) => ({ ...s, busy: false, preview: res, notice: '预览已按部件统计（未写库、未改原件）' }))
    } catch (f) { setState((s) => ({ ...s, busy: false, error: (f && f.message) || String(f) })) }
  }
  const shown = state.result || state.preview
  return h('section', { className: 'jd-stage', 'aria-label': '脱敏副本', 'data-redact-copy': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '脱敏副本'), h('p', { className: 'jd-muted' }, '在独立派生副本上真删除指定敏感值（原件字节不改、清不干净不签发）；副本不可逆，禁还原。')),
    h('label', null, '选值列表（每行一个值）', h('textarea', { rows: 3, 'aria-label': '选值列表', 'data-redact-values': '1', value: form.values, placeholder: '每行一个待删除敏感值（最长优先；不截断）', onChange: (e) => setForm({ ...form, values: e.target.value }) })),
    h('div', { className: 'jd-actions' },
      h('label', null, '模式 ', h('select', { 'aria-label': '模式', 'data-redact-mode': '1', value: form.mode, onChange: (e) => setForm({ ...form, mode: e.target.value }) }, h('option', { value: 'true-delete' }, 'true-delete（真删除）'), h('option', { value: 'blackbar' }, 'blackbar（黑条）'))),
      h('label', null, h('input', { type: 'checkbox', 'data-redact-metadata': '1', checked: form.metadataScrub, onChange: (e) => setForm({ ...form, metadataScrub: e.target.checked }) }), ' 元数据清理'),
      h('button', { type: 'button', 'data-redact-preview': '1', disabled: state.busy || !current || !form.values.trim(), onClick: () => run('preview') }, '预览脱敏副本'),
      h('button', { type: 'button', 'data-redact-apply': '1', disabled: state.busy || !current || !form.values.trim(), onClick: () => run('apply') }, '生成副本')),
    state.error && h('p', { role: 'alert', className: 'jd-error', 'data-redact-error': '1' }, state.error),
    state.notice && h('p', { role: 'status', className: 'jd-notice', 'data-redact-notice': '1' }, state.notice),
    shown && h(RedactSummaryBox, { shown, result: state.result }))
}
