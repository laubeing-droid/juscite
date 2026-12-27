/* Extracted panel module: fact-sheet.js (decomposed into <=60L sub-components). */
import { api, button, color, control, h, leadCell, useEffect, useState } from './shared-ui.js'

const STANCE_OPTS = [['claim', '立场：请求方'], ['defend', '立场：抗辩方'], ['neutral', '立场：中立'], ['unknown', '立场：未定']]
const CONF_OPTS = [['critical', '置信：critical'], ['normal', '置信：normal'], ['context', '置信：context'], ['unknown', '置信：unknown']]
const DIR_OPTS = [['请求方有利', '方向：请求方有利'], ['抗辩方有利', '方向：抗辩方有利'], ['中立', '方向：中立'], ['unknown', '方向：unknown']]

function FactSheetRow({ f, index, claimsInfo, excludedIds, busy, save, patchFact, reorder }) {
  const grpKey = (f.group || '').trim() || (f.issue || '').trim() || '未分组'
  const g = (claimsInfo?.groups || []).find((x) => x.group === grpKey)
  return h('tr', { key: f.fid },
    h('td', { style: leadCell }, h('strong', null, f.fid), ' v' + f.factVersion),
    h('td', { style: leadCell }, String(f.displayOrder || index + 1)),
    h('td', { style: leadCell }, `${f.date || '未填'}（${f.dateCertainty}）`),
    h('td', { style: leadCell }, f.item),
    h('td', { style: leadCell },
      h('div', null, f.text),
      (f.sources || []).map((s, i) => h('div', { key: i, style: { color: s.relation === 'conflict' ? color.danger : color.muted, marginTop: 4 } },
        `${s.relation === 'conflict' ? '⚠ 冲突两说并列：' : '出处：'}${s.sourceId}@${String(s.sourceRevision).slice(0, 12)}${s.page ? ' 第' + s.page + '页' : ''}${s.paragraph ? ' 第' + s.paragraph + '段' : ''}${s.quote ? '「' + s.quote + '」' : ''} · ${s.factStatus}`))),
    h('td', { style: leadCell }, h('input', { style: { ...control, width: 120 }, placeholder: '律师填争点（同时为分组）', defaultValue: f.issue || '', onBlur: (e) => { if (e.target.value !== (f.issue || '')) save([{ op: 'update', fid: f.fid, patch: { issue: e.target.value } }]) } })),
    h('td', { style: leadCell, 'data-three-markers': f.fid },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
        h('select', { 'aria-label': f.fid + ' 立场', value: f.stance || 'unknown', style: control, disabled: busy, onChange: (e) => patchFact(f, { stance: e.target.value }) }, STANCE_OPTS.map(([v, t]) => h('option', { key: v, value: v }, t))),
        h('select', { 'aria-label': f.fid + ' 置信分档', value: f.confidenceTier || 'unknown', style: control, disabled: busy, onChange: (e) => patchFact(f, { confidenceTier: e.target.value }) }, CONF_OPTS.map(([v, t]) => h('option', { key: v, value: v }, t))),
        h('select', { 'aria-label': f.fid + ' 方向', value: f.direction || 'unknown', style: control, disabled: busy, onChange: (e) => patchFact(f, { direction: e.target.value }) }, DIR_OPTS.map(([v, t]) => h('option', { key: v, value: v }, t)))),
      h('input', { style: { ...control, width: 160, marginTop: 4 }, 'aria-label': f.fid + ' 来源引用', placeholder: '来源引用（材料/页/段）', defaultValue: f.sourceRef || '', disabled: busy, onBlur: (e) => { if (e.target.value !== (f.sourceRef || '')) patchFact(f, { sourceRef: e.target.value }) } }),
      excludedIds.has('claim:' + f.fid) && h('span', { 'data-source-gap': f.fid, role: 'note', style: { color: color.danger, display: 'block', marginTop: 4 } }, '缺口：缺来源引用，不上图'),
      claimsInfo?.error && h('span', { style: { color: color.muted, display: 'block' } }, '三标计数暂不可读：' + claimsInfo.error)),
    h('td', { style: leadCell, 'data-decisive-cell': f.fid },
      h('label', { style: { display: 'inline-flex', gap: 4, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: !!f.decisive, disabled: busy, 'aria-label': f.fid + ' 决定性要件', onChange: (e) => patchFact(f, { decisive: e.target.checked }) }), '决定性要件'),
      g && h('span', { 'data-decisive-count': g.group, role: g.over ? 'alert' : undefined, style: { display: 'block', marginTop: 4, color: g.over ? color.danger : color.muted, fontWeight: g.over ? 700 : 400 } }, `本组决定性 ${g.decisive}/${g.limit || 2}${g.over ? '（>2 请裁剪，不静默截断）' : ''}`)),
    h('td', { style: leadCell }, h('details', null, h('summary', null, (f.pairTraces || []).length + ' 条留痕'), (f.pairTraces || []).map((t, i) => h('div', { key: i, style: { borderTop: '1px solid ' + color.border, paddingTop: 4, marginTop: 4 } }, h('div', null, `${t.action} · 对象 r${t.objectRevision} · ${t.author || ''} · ${new Date(t.at).toLocaleString('sv-SE')}`), t.aiSuggestion && h('div', { style: { color: color.muted } }, 'AI 建议：' + t.aiSuggestion), t.finalText && h('div', null, '人定稿：' + t.finalText), t.reason && h('div', { style: { color: color.muted } }, '理由：' + t.reason))))),
    h('td', { style: leadCell }, button('置顶重排', () => reorder(f.fid), busy), ' ', button('删除', () => save([{ op: 'delete', fid: f.fid }]), busy)))
}

function FactSheetFooter({ caseId, sheet, anchorDraft, setAnchorDraft, digests, busy, run, load, setNotice, downloadSnapshot, refreshDigests, notice, error }) {
  return h('div', null,
    h('div', { style: { marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 } },
      h('input', { style: control, placeholder: 'FID', value: anchorDraft.fid, onChange: (e) => setAnchorDraft({ ...anchorDraft, fid: e.target.value }) }),
      h('input', { style: control, placeholder: '材料 ID（已登记源）', value: anchorDraft.sourceId, onChange: (e) => setAnchorDraft({ ...anchorDraft, sourceId: e.target.value }) }),
      h('input', { style: control, placeholder: '页码', value: anchorDraft.page, onChange: (e) => setAnchorDraft({ ...anchorDraft, page: e.target.value }) }),
      h('input', { style: { ...control, flex: 1 }, placeholder: '引用原文（quote）', value: anchorDraft.quote, onChange: (e) => setAnchorDraft({ ...anchorDraft, quote: e.target.value }) }),
      h('select', { style: control, value: anchorDraft.relation, onChange: (e) => setAnchorDraft({ ...anchorDraft, relation: e.target.value }) }, ['support', 'supplement', 'conflict'].map((v) => h('option', { key: v, value: v }, { support: 'support 支持', supplement: 'supplement 补充', conflict: 'conflict 冲突' }[v]))),
      button('挂来源锚', () => run(async () => { await api('/facts/source', { caseId, fid: anchorDraft.fid, anchor: { sourceId: anchorDraft.sourceId.trim(), page: Number(anchorDraft.page) || null, quote: anchorDraft.quote, relation: anchorDraft.relation, factStatus: 'material' } }); setNotice('已挂锚'); await load() }), busy || !anchorDraft.fid.trim() || !anchorDraft.sourceId.trim())),
    h('div', { style: { marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' } }, button('导出快照（交 docs 出件）', downloadSnapshot, busy), button('复算三摘要', refreshDigests, busy), h('span', { style: { color: color.muted, alignSelf: 'center' } }, '当前底稿 r' + sheet.revision)),
    digests && h('div', { 'data-factsheet-digests': true, style: { marginTop: 8, border: '1px solid ' + color.border, borderRadius: 6, padding: 8 } },
      h('strong', null, '三重哈希（方法 ' + (digests.current?.methodVersion || digests.digests?.methodVersion || '') + '）'),
      h('div', null, 'input_hash：' + (digests.digests?.inputHash || '（未存）')),
      h('div', null, 'intake_digest：' + (digests.digests?.intakeDigest || '（未存）')),
      h('div', null, 'output_digest：' + (digests.digests?.outputDigest || '（未存）')),
      h('div', null, '当前复算 input_hash：' + digests.current.inputHash),
      digests.stale ? h('div', { style: { color: color.danger } }, '已过期原因：' + digests.stale.join('；') + '（旧意见书可读但标源版本过期，不冒充当前确认）') : h('div', { style: { color: color.muted } }, '与当前输入一致（仅排序变化不影响 input_hash）')),
    notice && h('p', { role: 'status' }, notice), error && h('p', { role: 'alert' }, error))
}

export function FactSheetPanel({ caseId }) {
  const [sheet, setSheet] = useState(null), [staleRefs, setStaleRefs] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [draft, setDraft] = useState({ text: '', item: '', date: '', dateCertainty: 'exact' }), [filter, setFilter] = useState('')
  const [anchorDraft, setAnchorDraft] = useState({ fid: '', sourceId: '', page: '', quote: '', relation: 'support' }), [digests, setDigests] = useState(null), [claimsInfo, setClaimsInfo] = useState(null)
  const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.status === 409 ? '保存被拒（版本冲突或已变更）：' + e.message : e.message) } finally { setBusy(false) } }
  const load = () => run(async () => {
    const value = await api('/facts/sheet?caseId=' + encodeURIComponent(caseId)); setSheet(value); setStaleRefs(value.staleRefs || [])
    try { setClaimsInfo(await api('/facts/claims?caseId=' + encodeURIComponent(caseId))) } catch (e) { setClaimsInfo({ error: e.message }) }
  })
  useEffect(() => { load() }, [caseId])
  if (!sheet) return h('p', { style: { color: color.muted } }, error || '正在读取底稿…')
  const facts = (sheet.payload.facts || []).filter((f) => !f.deleted).filter((f) => !filter || (f.text + f.item + (f.issue || '') + (f.group || '') + (f.sourceRef || '')).includes(filter)).sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0))
  const save = (ops) => run(async () => { const v = await api('/facts/save', { caseId, expectedRevision: sheet.revision, operations: ops, digestContext: { claims: [], defenses: [], proceduralPosture: '' } }); setNotice('已保存 · 底稿 r' + v.revision); await load() })
  const patchFact = (f, patch) => save([{ op: 'update', fid: f.fid, patch }])
  const excludedIds = new Set((claimsInfo?.excluded || []).map((x) => x.claimId))
  const reorder = (fid) => run(() => save([{ op: 'reorder', order: [fid, ...facts.map((f) => f.fid).filter((id) => id !== fid)] }]))
  const downloadSnapshot = () => run(async () => {
    const v = await api('/facts/export', { caseId, expectedRevision: sheet.revision }), bytes = Uint8Array.from(atob(v.snapshotBase64), (c) => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/json' })), a = document.createElement('a'); a.href = url; a.download = `casefile-${caseId}-r${sheet.revision}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('已导出底稿快照' + (v.check && !v.check.ok ? `（判据提示 ${v.check.violations.length} 条，见校验面板）` : ''))
  })
  const refreshDigests = () => run(async () => setDigests(await api('/facts/digests?caseId=' + encodeURIComponent(caseId) + '&claims=&defenses=&proceduralPosture=')))
  return h('div', { 'data-factsheet': true },
    h('p', { style: { color: color.muted } }, '事实底稿：FID 一经分配不再变动、删行留墓碑不回收；原材料/原文/日期精度/事项/出处/待核并排行；增删、排序、筛选与律师填写的争点都写同一底稿。'),
    staleRefs.length > 0 && h('div', { role: 'alert', 'data-factsheet-tombstones': true, style: { border: '1px solid ' + color.danger, borderRadius: 6, padding: 8, marginBottom: 8 } }, staleRefs.map((row, i) => h('p', { key: i }, '旧引用指向墓碑：' + row.message))),
    claimsInfo?.groups && h('div', { 'data-decisive-summary': true, style: { marginBottom: 8 } }, h('span', { style: { color: color.muted } }, '判断三标与决定性要件计数（颜色只作视觉标记，不标事实已证）：'), claimsInfo.groups.map((g) => h('span', { key: g.group, 'data-group': g.group, style: { marginRight: 10, color: g.over ? color.danger : color.muted, fontWeight: g.over ? 700 : 400 } }, `${g.group} · 决定性 ${g.decisive}/${g.limit || 2}${g.over ? '（>2 请裁剪，不静默截断）' : ''}`)), claimsInfo.violations?.length > 0 && h('p', { role: 'alert', 'data-decisive-rejection': claimsInfo.violations[0].code, style: { color: color.danger } }, claimsInfo.rejection ? claimsInfo.rejection.message : claimsInfo.violations[0].message)),
    claimsInfo?.checkFacts && !claimsInfo.checkFacts.ok && h('div', { role: 'note', 'data-check-facts': true, style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } }, h('strong', null, '措辞检查（封闭动词表/定性词表，只约束模型撰写标题）'), claimsInfo.checkFacts.violations.map((v, i) => h('p', { key: i, style: { color: color.danger, margin: '4px 0' } }, v.message)), h('span', { style: { color: color.muted } }, '原文/引文与合同名中的合法词保留；命中/未命中不定法律结论。')),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } }, h('input', { style: { ...control, flex: 1 }, placeholder: '事项（动词+宾语，≤15字）', value: draft.item, onChange: (e) => setDraft({ ...draft, item: e.target.value }) }), h('input', { style: { ...control, flex: 2 }, placeholder: '事实文字（照录原文）', value: draft.text, onChange: (e) => setDraft({ ...draft, text: e.target.value }) }), h('input', { style: control, type: 'date', value: draft.date, onChange: (e) => setDraft({ ...draft, date: e.target.value }) }), h('select', { style: control, value: draft.dateCertainty, onChange: (e) => setDraft({ ...draft, dateCertainty: e.target.value }) }, ['exact', 'month', 'year', 'range'].map((v) => h('option', { key: v, value: v }, v))), button('新增事实', () => save([{ op: 'add', fact: draft }]), busy || !draft.text.trim() || !draft.item.trim())),
    h('input', { style: { ...control, marginBottom: 8 }, placeholder: '筛选（文字/事项/争点）', value: filter, onChange: (e) => setFilter(e.target.value) }),
    h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '事实底稿' },
      h('thead', null, h('tr', null, ['FID', '序', '日期（精度）', '事项', '原文与出处', '争点/待核', '三标（立场/置信/方向）与来源引用', '决定性要件', '成对决定', '操作'].map((t) => h('th', { key: t, style: leadCell }, t)))),
      h('tbody', null, facts.map((f, index) => h(FactSheetRow, { key: f.fid, f, index, claimsInfo, excludedIds, busy, save, patchFact, reorder })))),
    h(FactSheetFooter, { caseId, sheet, anchorDraft, setAnchorDraft, digests, busy, run, load, setNotice, downloadSnapshot, refreshDigests, notice, error }))
}
