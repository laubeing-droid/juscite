/* Extracted panel module: trial-analysis.js (decomposed into <=60L sub-components). */
import { api, button, color, control, h, leadCell, useEffect, useState } from './shared-ui.js'

const STEPS = ['1 摄入', '2 诉请固定', '3 抗辩归类', '4 程序站', '5 请求权基础与要件', '6 决定性要件', '7 举证责任', '8 证明前景', '9 结论（留律师）']

function segAttribution(element, key, analysis, claimsInfo) {
  const raw = String(element?.[key] ?? '').trim()
  if (raw && raw !== '—') return { text: raw, missing: false }
  const name = (element?.src || {})[key] || ({ claim: '起诉状', response: '答辩状', counter: '代理意见', second: '质证意见' })[key]
  const notObtained = analysis?.scope?.not_obtained || claimsInfo?.trialInput?.scope?.not_obtained || []
  return { text: notObtained.includes(name) ? '未获取：' + name : '无书面记载', missing: true }
}

function TrialElementsMatrix({ saved, analysis, claimsInfo }) {
  const elements = (analysis?.parts || []).flatMap((p) => (p.claim_bases || []).map((cb) => ({ part: p, cb, elements: cb.elements || [] })))
  return h('div', null,
    h('h4', null, '要件矩阵（负担 unknown 显示「待核」，不默认抗辩方）'),
    elements.length === 0 && h('p', { style: { color: color.muted } }, saved ? '这版分析没有行组要件。' : '尚未保存分析；保存后此处逐要件显示矩阵。'),
    elements.length > 0 && h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '要件矩阵' },
      h('thead', null, h('tr', null, ['要件号/名称', '所属部分(track)', 'claim_ref', 'claim_basis', '负担方向', '争议/决定性', '两置信与方向', '四段攻防（原文/源/归因）'].map((t) => h('th', { key: t, style: leadCell }, t)))),
      h('tbody', null, elements.map(({ part, cb, elements: rows }) => rows.map((e) => h('tr', { key: part.label + '-' + e.id },
        h('td', { style: leadCell }, h('strong', null, e.id), ' ' + (e.name || '')),
        h('td', { style: leadCell }, part.track || '本诉'),
        h('td', { style: leadCell }, part.claim_ref || '—'),
        h('td', { style: leadCell }, `${cb.basis || ''}（${cb.norm_type || ''}）`),
        h('td', { style: leadCell, 'data-burden': e.burden || 'unknown' }, e.burden === '提出请求的一方' ? '提出请求的一方' : e.burden === '抗辩的一方' ? '抗辩的一方' : '待核'),
        h('td', { style: leadCell }, (e.dispute || '') + (e.decisive === true || e.decisive === '是' ? ' · 决定性' : '')),
        h('td', { style: leadCell }, `法律 ${e.conf_law || 'unknown'} / 证据 ${e.conf_evid || 'unknown'} / ${e.direction || 'unknown'}`),
        h('td', { style: leadCell }, ['claim', 'response', 'counter', 'second'].map((k) => { const seg = segAttribution(e, k, analysis, claimsInfo); return h('div', { key: k, style: { color: seg.missing ? color.muted : color.text } }, `${({ claim: '主张', response: '回应', counter: '反制', second: '再回应' })[k]}：${seg.text}`) }))))))))
}

function TrialIssuesSection({ issues, parties, issueDraft, setIssueDraft, mergePick, setMergePick, saveIssue, addIssue, busy }) {
  return h('div', null,
    h('h4', null, '争点主档（层级/类型/双方主张/待复核）'),
    issues && !issues.error && h('div', { 'data-issue-archive': true },
      h('p', { style: { color: color.muted } }, 'issueID（I001…）与证明目的 ID 分开；仅一方材料不得标无争议；底稿更新后相关争点标待复核，可保留原题/改题/合并。'),
      h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '争点主档' },
        h('thead', null, h('tr', null, ['issueID', '层级/类型', '标题', '双方主张', '事实引用', '状态', '待复核', '操作'].map((t) => h('th', { key: t, style: leadCell }, t)))),
        h('tbody', null, (issues.issues || []).map((issue) => h('tr', { key: issue.issueId, 'data-issue': issue.issueId },
          h('td', { style: leadCell }, issue.issueId + (issue.mergedInto ? '（已并入 ' + issue.mergedInto + '）' : '')),
          h('td', { style: leadCell }, `${({ core: '核心', secondary: '次级', background: '背景' })[issue.level]} / ${({ fact: '事实', legal: '法律', mixed: '混合' })[issue.kind]}`),
          h('td', { style: leadCell }, issue.title),
          h('td', { style: leadCell }, (issue.partyClaims || []).map((r) => `${r.claim}（${r.partyId}）`).join('；') || '（无）'),
          h('td', { style: leadCell }, (issue.factRefs || []).join('、') || '—'),
          h('td', { style: leadCell, 'data-issue-status': issue.status }, ({ open: 'open', pending_review: '待复核候选', confirmed: '已确认' })[issue.status] || issue.status),
          h('td', { style: leadCell, 'data-issue-stale': issue.stale ? 'true' : 'false' }, issue.stale ? '底稿已更新，待复核' : issue.review === 'single_sided_material' ? '仅一方材料，保存认证前须补对方主张' : '—'),
          !issue.mergedInto && h('td', { style: leadCell },
            button('确认', () => saveIssue({ issueId: issue.issueId, level: issue.level, kind: issue.kind, title: issue.title, partyClaims: issue.partyClaims, factRefs: issue.factRefs, evidenceRefs: issue.evidenceRefs, specRefs: issue.specRefs, status: 'confirmed' }, '争点 ' + issue.issueId + ' 已确认'), busy, { 'data-issue-confirm': issue.issueId }), ' ',
            h('input', { style: { ...control, width: 120 }, 'aria-label': issue.issueId + ' 改题', placeholder: '改题（留空=保留原题）', onBlur: (e) => { const t = e.target.value.trim(); if (t && t !== issue.title) saveIssue({ issueId: issue.issueId, level: issue.level, kind: issue.kind, title: t, partyClaims: issue.partyClaims, factRefs: issue.factRefs, evidenceRefs: issue.evidenceRefs, specRefs: issue.specRefs, status: issue.status }, '争点 ' + issue.issueId + ' 已改题') } }), ' ',
            h('select', { style: control, 'aria-label': issue.issueId + ' 合并目标', value: mergePick[issue.issueId] || '', onChange: (e) => setMergePick({ ...mergePick, [issue.issueId]: e.target.value }) }, [h('option', { key: '', value: '' }, '并入…'), ...(issues.issues || []).filter((o) => o.issueId !== issue.issueId && !o.mergedInto).map((o) => h('option', { key: o.issueId, value: o.issueId }, o.issueId))]),
            mergePick[issue.issueId] && button('合并', () => saveIssue({ action: 'merge', issueId: mergePick[issue.issueId], mergeIssueIds: [issue.issueId] }, `已合并 ${issue.issueId} → ${mergePick[issue.issueId]}`), busy, { 'data-issue-merge': issue.issueId }))))))),
    issues?.error && h('p', { role: 'note' }, '争点暂不可读：' + issues.error),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
      h('input', { style: { ...control, flex: 2 }, 'aria-label': '新争点标题', placeholder: '疑问式争点标题（如：货款金额是否已付清？）', value: issueDraft.title, onChange: (e) => setIssueDraft({ ...issueDraft, title: e.target.value }) }),
      h('select', { style: control, 'aria-label': '争点层级', value: issueDraft.level, onChange: (e) => setIssueDraft({ ...issueDraft, level: e.target.value }) }, ['core', 'secondary', 'background'].map((v) => h('option', { key: v, value: v }, v))),
      h('select', { style: control, 'aria-label': '争点类型', value: issueDraft.kind, onChange: (e) => setIssueDraft({ ...issueDraft, kind: e.target.value }) }, ['fact', 'legal', 'mixed'].map((v) => h('option', { key: v, value: v }, v))),
      h('select', { style: control, 'aria-label': '主张方', value: issueDraft.partyId, onChange: (e) => setIssueDraft({ ...issueDraft, partyId: e.target.value }) }, [h('option', { key: '', value: '' }, '主张方'), ...parties.map((p) => h('option', { key: p.id, value: p.id }, `${p.name || p.id}（${p.role || ''}）`))]),
      h('input', { style: { ...control, flex: 1 }, 'aria-label': '该方主张', placeholder: '该方主张（照录）', value: issueDraft.claim, onChange: (e) => setIssueDraft({ ...issueDraft, claim: e.target.value }) }),
      h('input', { style: control, 'aria-label': '事实引用 FID', placeholder: 'FID（逗号分隔）', value: issueDraft.factRefs, onChange: (e) => setIssueDraft({ ...issueDraft, factRefs: e.target.value }) }),
      h('label', { style: { display: 'inline-flex', gap: 4, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: issueDraft.candidate, onChange: (e) => setIssueDraft({ ...issueDraft, candidate: e.target.checked }) }), '记为模型候选'),
      button('新增争点', addIssue, busy)))
}

async function runExportMatrix(caseId, sheet, analysis, buildPayload) {
  if (!analysis || !analysis.confirmed) throw new Error('律师明确确认这一版之前不导出：先「确认这一版」，再出表校验')
  const station = (r) => (r.verdict === 'unknown' ? 'unknown' + (r.basis ? '：' + r.basis : '') : r.verdict + (r.basis ? '：' + r.basis : ''))
  const matrix = {
    case: { title: '庭审对抗分析表　·　' + (analysis.case?.title || caseId), triage: analysis.case?.triage || '（待律师填：初步研判）', stance: analysis.case?.stance || '原告向', procedural: { jurisdiction: station(analysis.procedural?.jurisdiction || { verdict: 'unknown' }), parties: station(analysis.procedural?.parties || { verdict: 'unknown' }), res_judicata: station(analysis.procedural?.res_judicata || { verdict: 'unknown' }) }, counterattacks: analysis.counterattacks || [] },
    claims: analysis.claims || [], parts: analysis.parts || [], scope: analysis.scope || {},
    ...(analysis.emphasis && typeof analysis.emphasis === 'object' ? { emphasis: analysis.emphasis } : {}),
    ...(typeof analysis.scattered === 'boolean' ? { scattered: analysis.scattered } : {}),
  }
  const resp = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/trial-matrix-export', 'POST', JSON.stringify({ matrix, formats: ['xlsx', 'check'] }))
  let val; try { val = JSON.parse(resp.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
  if (!resp.ok) throw new Error(typeof val.error === 'string' ? val.error : '出表校验未完成')
  const failed = (val.results || []).filter((r) => !r.ok)
  if (failed.length) throw new Error('docs 桥返回失败：' + failed.map((r) => `${r.format} ${r.error || ''}`).join('；'))
  await api('/facts/trial/analysis', { caseId, expectedRevision: sheet.revision, ...buildPayload({ markExported: true }) })
  const link = (val.results || []).find((r) => r.format === 'xlsx' && r.path)
  return '已出表并通过 check_claims 校验' + (link ? '：' + link.path : '') + '；这版已标记导出，再改须换新 analysisId'
}

export function TrialAnalysisPanel({ caseId, parties = [] }) {
  const [sheet, setSheet] = useState(null), [claimsInfo, setClaimsInfo] = useState(null), [trial, setTrial] = useState(null), [issues, setIssues] = useState(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [maturity, setMaturity] = useState('L1')
  const [proc, setProc] = useState({ jurisdiction: 'unknown', parties: 'unknown', resJudicata: 'unknown' }), [procBasis, setProcBasis] = useState({ jurisdiction: '', parties: '', resJudicata: '' })
  const [analysisId, setAnalysisId] = useState(''), [caDraft, setCaDraft] = useState({ requestingParty: '', handling: '' }), [caGap, setCaGap] = useState(null)
  const [issueDraft, setIssueDraft] = useState({ title: '', level: 'core', kind: 'fact', partyId: '', claim: '', factRefs: '', candidate: false }), [mergePick, setMergePick] = useState({})
  const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.status === 409 ? `保存被拒（${e.payload?.code || '版本冲突'}）：${e.message}` : e.message) } finally { setBusy(false) } }
  const load = () => run(async () => {
    setSheet(await api('/facts/sheet?caseId=' + encodeURIComponent(caseId)))
    try { setClaimsInfo(await api('/facts/claims?caseId=' + encodeURIComponent(caseId))) } catch (e) { setClaimsInfo({ error: e.message }) }
    try { setTrial(await api('/facts/trial/analysis?caseId=' + encodeURIComponent(caseId))) } catch { setTrial(null) }
    try { setIssues(await api('/facts/trial/issues?caseId=' + encodeURIComponent(caseId))) } catch (e) { setIssues({ error: e.message }) }
  })
  useEffect(() => { load() }, [caseId])
  if (!sheet) return h('p', { style: { color: color.muted } }, error || '正在读取攻防分析…')
  const analysis = trial?.trialAnalysis || null, saved = analysis !== null
  const usedAnalysisId = analysisId.trim() || (saved && !analysis.exported ? analysis.analysisId : `TA-${caseId.slice(-6)}-r${sheet.revision}-${analysis ? analysis.updatedAt : Date.now()}`)
  const defendantParties = parties.filter((p) => String(p.role || '').includes('OPPOSING') || /被告/.test(`${p.role || ''} ${p.name || ''}`))
  const buildPayload = (extra) => {
    const input = claimsInfo?.trialInput || null; if (!input) return null
    const st = (k) => ({ verdict: proc[k] || 'unknown', basis: procBasis[k] || '' })
    return { analysisId: usedAnalysisId, basisRevision: sheet.revision, claims: input.claims || [], parts: input.parts || [], claim_bases: (input.parts || []).flatMap((p) => p.claim_bases || []), elements: (input.parts || []).flatMap((p) => (p.claim_bases || []).flatMap((cb) => cb.elements || [])), scope: { ...(input.scope || {}), maturity }, procedural: { jurisdiction: st('jurisdiction'), parties: st('parties'), res_judicata: st('resJudicata') }, counterattacks: analysis?.counterattacks || [], case: input.case || undefined, emphasis: input.emphasis || undefined, scattered: typeof input.scattered === 'boolean' ? input.scattered : undefined, ...extra }
  }
  const saveAnalysis = (extra) => run(async () => { const payload = buildPayload(extra); if (!payload) throw new Error('底稿推演不可用（决定性要件超限或无判断）：请先在上方底稿里裁剪/补来源引用'); const v = await api('/facts/trial/analysis', { caseId, expectedRevision: sheet.revision, ...payload }); setAnalysisId(v.analysisId); setNotice(`已保存攻防分析 ${v.analysisId}${v.confirmed ? '（已确认）' : '（草稿）'} · 底稿 r${v.revision}`); await load() })
  const registerCa = () => run(async () => { const v = await api('/facts/trial/counterattacks', { caseId, expectedRevision: sheet.revision, counterattack: { kind: '反诉', requestingParty: caDraft.requestingParty.trim(), handling: caDraft.handling.trim() } }); setCaGap(v.gap || null); setNotice(v.duplicate ? '该反诉已登记过（幂等未重放）' : '已登记反诉（track=反诉，提出方为被告）'); await load() })
  const exportMatrix = () => run(async () => { setNotice(await runExportMatrix(caseId, sheet, analysis, buildPayload)); await load() })
  const saveIssue = (body, okMsg) => run(async () => { await api('/facts/trial/issues', { caseId, expectedRevision: sheet.revision, ...body }); setNotice(okMsg); await load() })
  const addIssue = () => { if (!issueDraft.title.trim() || !issueDraft.partyId.trim() || !issueDraft.claim.trim()) { setError('争点需要：标题、一方 partyId 与该方主张'); return } saveIssue({ issue: { title: issueDraft.title.trim(), level: issueDraft.level, kind: issueDraft.kind, partyClaims: [{ partyId: issueDraft.partyId.trim(), claim: issueDraft.claim.trim() }], factRefs: issueDraft.factRefs.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean), ...(issueDraft.candidate ? { source: 'model' } : {}) } }, issueDraft.candidate ? '已记为模型候选（pending_review，待律师复核）' : '已新增争点（open）'); setIssueDraft({ ...issueDraft, title: '', claim: '', factRefs: '' }) }
  return h('div', { 'data-trial-analysis': true, style: { marginTop: 16, borderTop: '1px solid ' + color.border, paddingTop: 12 } },
    h('h3', null, '攻防分析（九步法）'),
    h('p', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, color: color.muted } }, STEPS.map((s) => h('span', { key: s }, s))),
    h('p', { style: { color: color.muted } }, '可只手工分析：不等模型、不等在线法条、不等全量材料。模型建议只是候选（pending_review），律师确认才成定论。'),
    claimsInfo && !claimsInfo.trialInput && h('p', { role: 'alert', 'data-trial-input-missing': true, style: { color: color.danger } }, '底稿推演暂不可用：' + (claimsInfo.rejection?.message || claimsInfo.error || '请先在底稿补判断与来源引用')),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
      h('input', { style: { ...control, width: 240 }, 'aria-label': '分析版本 analysisId', placeholder: 'analysisId（新版本换新 ID）', value: analysisId, onChange: (e) => setAnalysisId(e.target.value) }),
      h('select', { style: control, 'aria-label': '材料成熟度', value: maturity, onChange: (e) => setMaturity(e.target.value) }, ['L0', 'L1', 'L2', 'L3'].map((v) => h('option', { key: v, value: v }, '成熟度 ' + v))),
      ['jurisdiction', 'parties', 'resJudicata'].map((k) => h('select', { key: k, style: control, 'aria-label': '程序·' + k, value: proc[k], onChange: (e) => setProc({ ...proc, [k]: e.target.value }) }, [['已过', k + ' 已过'], ['unknown', k + ' unknown（待核）'], ['有瑕疵', k + ' 有瑕疵']].map(([v, t]) => h('option', { key: v, value: v }, t)))),
      button('保存分析' + (saved && !analysis.exported ? '（技术储备原型本）' : '（新版本）'), () => saveAnalysis({}), busy || !claimsInfo?.trialInput)),
    ['jurisdiction', 'parties', 'resJudicata'].map((k) => h('input', { key: 'b-' + k, style: { ...control, width: '100%', marginBottom: 4 }, 'aria-label': '程序依据·' + k, placeholder: '程序三项依据（unknown 时必填依据）：' + { jurisdiction: '管辖', parties: '主体', resJudicata: '重复起诉' }[k], value: procBasis[k], onChange: (e) => setProcBasis({ ...procBasis, [k]: e.target.value }) })),
    saved && h('div', { 'data-trial-state': analysis.analysisId, style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } }, h('strong', null, `当前分析 ${analysis.analysisId} · 所据底稿 r${analysis.basisRevision}${analysis.basisRevision < sheet.revision ? `（底稿已到 r${sheet.revision}，保存即显式刷新）` : ''}`), h('div', null, `律师确认：${analysis.confirmed ? `是（${analysis.confirmedBy || ''}）` : '否——确认前不导出'} · 导出：${analysis.exported ? '已导出（再改须换新 analysisId）' : '未导出'}`), analysis.confirmed && !analysis.exported && button('出表+图校验（docs Python 桥）', exportMatrix, busy, { 'data-export-trial': true })),
    h('h4', null, '反诉（track=反诉，提出方为被告）'),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 6 } }, h('select', { style: control, 'aria-label': '反诉请求方（被告）', value: caDraft.requestingParty, onChange: (e) => setCaDraft({ ...caDraft, requestingParty: e.target.value }) }, [h('option', { key: '', value: '' }, '选择反诉请求方（被告）'), ...defendantParties.map((p) => h('option', { key: p.id, value: p.id }, `${p.name || p.id}（${p.role || ''}）`))]), h('input', { style: { ...control, flex: 1 }, 'aria-label': '反诉处理路径', placeholder: '处理路径（本案反诉/另案，及费用与期限）', value: caDraft.handling, onChange: (e) => setCaDraft({ ...caDraft, handling: e.target.value }) }), button('登记反诉', registerCa, busy || !caDraft.requestingParty || !caDraft.handling.trim())),
    caGap && h('p', { role: 'alert', 'data-counterattack-gap': true, style: { color: color.danger } }, '缺口：' + caGap.message),
    (analysis?.counterattacks || []).length > 0 && h('ul', { 'data-counterattack-list': true }, analysis.counterattacks.map((r, i) => h('li', { key: i }, `${r.kind || ''} · ${r.requestingPartyName || r.requestingParty} · ${r.handling || ''}`))),
    h(TrialElementsMatrix, { saved, analysis, claimsInfo }),
    h(TrialIssuesSection, { issues, parties, issueDraft, setIssueDraft, mergePick, setMergePick, saveIssue, addIssue, busy }),
    notice && h('p', { role: 'status' }, notice), error && h('p', { role: 'alert' }, error))
}
