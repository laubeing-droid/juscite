/* Extracted panel module: trial-rehearsal.js (decomposed into <=60L sub-components). */
import { loadCatalogModels } from './panel-group-15.js'
import { button, color, control, h, primaryControl, useEffect, useState } from './shared-ui.js'

const MODE_LABELS = [['procedure', '一二审阶段'], ['judge', '法官视角'], ['adversarial', '对抗质证'], ['debate', '焦点辩论']]
const MODE_MAP = Object.fromEntries(MODE_LABELS)

function turnBadge(turn) {
  const base = { display: 'inline-block', padding: '1px 6px', borderRadius: 4, fontSize: 12, marginRight: 6 }
  if (turn.kind === 'human') return h('span', { 'data-trial-kind': 'human', style: { ...base, background: '#1f2937', color: '#fff' } }, '人类陈述')
  if (turn.kind === 'assumption') return h('span', { 'data-trial-kind': 'assumption', style: { ...base, background: '#fef3c7', color: '#92400e', border: '1px solid #f59e0b' } }, '模型假设 · 推演估计')
  if (turn.kind === 'cited') return h('a', { 'data-trial-kind': 'cited', href: '#evidence-' + encodeURIComponent(turn.speaker || ''), style: { ...base, background: '#e0f2fe', color: '#075985' } }, '引用原文 · ' + (turn.text || turn.speaker))
  return h('span', { 'data-trial-kind': turn.kind || 'model', style: { ...base, background: '#e5e7eb', color: '#374151' } }, '演练发言')
}

function RehearsalSetupSection({ mode, setMode, models, roleModels, setRoleModels, roleParties, setRoleParties, parties, level, setLevel, rounds, setRounds, evidence, evidenceIds, setEvidenceIds, focusOptions, focusPick, setFocusPick, focusInput, setFocusInput, runs, run, start, pickRun, busy }) {
  const toggle = (list, setList, id) => setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  const modelSelect = (role, label) => h('label', { key: role, style: { display: 'grid', gap: 4 } }, label,
    h('select', { 'aria-label': label + '模型', 'data-trial-role-model': role, value: roleModels[role], style: control, disabled: busy, onChange: (e) => setRoleModels((p) => ({ ...p, [role]: e.target.value })) }, h('option', { value: '' }, models.length ? '请选择模型' : '模型目录不可用'), ...models.map((m) => h('option', { key: m, value: m }, m))),
    h('select', { 'aria-label': label + '委托人绑定', 'data-trial-role-party': role, value: roleParties[role], style: control, disabled: busy, onChange: (e) => setRoleParties((p) => ({ ...p, [role]: e.target.value })) }, h('option', { value: '' }, '不绑定 partyId'), ...(parties || []).map((p) => h('option', { key: p.id, value: p.id }, `${p.name} · ${p.role || '当事人'} · ${p.id}`))))
  return h('div', null,
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } }, MODE_LABELS.map(([k, l]) => h('button', { key: k, type: 'button', 'data-trial-mode': k, 'aria-pressed': mode === k, onClick: () => setMode(k), disabled: busy, style: mode === k ? primaryControl : control }, l))),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 8 } }, modelSelect('plaintiff', '原告代理人'), modelSelect('defendant', '被告代理人'), modelSelect('judge', '审判长')),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 8 } },
      h('label', null, '审级 ', h('select', { 'aria-label': '审级', 'data-trial-level': true, value: level, style: control, onChange: (e) => setLevel(e.target.value) }, h('option', { value: 'first' }, '一审'), h('option', { value: 'second' }, '二审'))),
      h('label', null, '辩论轮数 ', h('input', { 'aria-label': '辩论轮数', 'data-trial-rounds': true, type: 'number', min: 1, max: 10, value: rounds, style: { ...control, width: 70 }, onChange: (e) => setRounds(e.target.value) })),
      h('span', { style: { color: color.muted } }, '模式：' + mode)),
    h('fieldset', { style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } }, h('legend', null, '所选证据（从本案 /evidence 列表）'),
      evidence.length ? evidence.map((e) => h('label', { key: e.id, style: { display: 'block' } }, h('input', { type: 'checkbox', 'data-trial-evidence': e.id, checked: evidenceIds.includes(e.id), onChange: () => toggle(evidenceIds, setEvidenceIds, e.id) }), `${e.name} · ${e.id}${e.hasText === false ? ' · 无正文（质证将被拒）' : ''}`)) : h('p', { style: { color: color.muted } }, '本案暂无证据登记')),
    mode === 'debate' && h('fieldset', { style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } }, h('legend', null, '焦点选择（debate 模式）'),
      focusOptions.map((f) => h('label', { key: f, style: { display: 'block' } }, h('input', { type: 'checkbox', 'data-trial-focus': f, checked: focusPick.includes(f) || evidenceIds.some((id) => f === '证据焦点：' + (evidence.find((e) => e.id === id)?.name || '')), onChange: () => toggle(focusPick, setFocusPick, f) }), f)),
      h('input', { 'aria-label': '自定义焦点', 'data-trial-focus-custom': true, placeholder: '自定义焦点，逗号分隔', value: focusInput, style: { ...control, width: '100%', marginTop: 4 }, onChange: (e) => setFocusInput(e.target.value) })),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' } },
      button('开始演练', start, busy || !Object.values(roleModels).some(Boolean)),
      runs.length > 1 && h('label', null, '历史演练 ', h('select', { 'aria-label': '历史演练', value: run?.id || '', style: control, onChange: (e) => pickRun(e.target.value) }, runs.map((r) => h('option', { key: r.id, value: r.id }, `${r.mode} · ${r.status} · ${new Date(r.updatedAt).toLocaleString()}`))))))
}

function RehearsalRunSection({ run, turns, failures, waitingHint, speech, setSpeech, speak, advance, cancel, makeReport, exportDocx, report, exported, busy }) {
  const modeStatus = run.status === 'waiting' ? '等待人工发言' : run.status === 'partial' ? '部分失败（partial）' : run.status === 'completed' ? '已完成' : run.status === 'cancelled' ? '已取消' : '进行中'
  return h('section', { 'aria-label': '演练回合列表', 'data-trial-run': run.id },
    h('h4', null, `演练 ${run.id} · ${MODE_MAP[run.mode] || run.mode || ''} · ${modeStatus}`),
    h('p', null, `阶段 ${run.stage} · 第 ${run.round} 轮 · nextRole ${run.nextRole || ''} · r${run.revision}`),
    run.status === 'partial' && h('div', { 'data-trial-partial': true, style: { color: color.danger } },
      h('p', null, '真实 partial：以下角色/回合失败，未整组假成功。'),
      failures.length ? failures.map((f, i) => h('p', { key: i }, `${f.role} · ${f.stage} · 第 ${f.round} 轮 · ${f.code} · ${f.message}`)) : h('p', null, '失败详情缺失'),
      h('p', { 'data-trial-usage': true, style: { color: color.muted } }, 'usage 对账：失败回合不并入成功用量')),
    waitingHint && h('p', { 'data-trial-waiting-note': true, role: 'status', style: { background: '#fef3c7', padding: 6 } }, waitingHint),
    h('div', { style: { marginTop: 8 } }, turns.map((t) => h('div', { key: t.id, 'data-trial-turn': t.seq, style: { padding: '6px 0', borderBottom: '1px solid ' + color.border } },
      turnBadge(t), h('span', { style: { color: color.muted, fontSize: 12 } }, `#${t.seq} · ${t.roleLabel} · ${t.stageLabel} · 第 ${t.round} 轮`),
      h('div', { style: { whiteSpace: 'pre-wrap' } }, t.text || '（空）'),
      t.usage && (t.usage.totalTokens || t.usage.promptTokens || t.usage.input) ? h('small', { style: { color: color.muted } }, ' usage ' + JSON.stringify(t.usage)) : null))),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
      h('input', { 'aria-label': '演练发言', 'data-trial-speech': true, value: speech, placeholder: run.waiting ? '等待人工发言，请在此输入' : '仅等待人工发言时可提交', disabled: busy || !run.waiting, style: { ...control, flex: '1 1 300px' }, onChange: (e) => setSpeech(e.target.value) }),
      button('提交发言', speak, busy || !run.waiting || !speech.trim()),
      button('下一步', advance, busy || ['completed', 'cancelled', 'partial'].includes(run.status)),
      button('取消演练', cancel, busy || ['completed', 'cancelled'].includes(run.status)),
      button('生成报告', makeReport, busy), button('导出 DOCX', exportDocx, busy || !run)),
    report && h('section', { 'aria-label': '演练报告', 'data-trial-report': true, style: { marginTop: 8, padding: 10, background: color.card } }, h('h4', null, `演练报告 · ${report.mode} · ${report.status}${report.partial ? ' · partial' : ''}`), h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto' } }, report.markdown || '')),
    exported && h('p', { 'data-trial-export': true, role: 'status' }, `DOCX：${exported.filename} · ${exported.path || ''} · ${exported.bytes ?? ''} 字节（docs/review/revisions）`))
}

export function TrialRehearsalPanel({ caseId, evidence = [], parties = [], api: call }) {
  const [mode, setMode] = useState('procedure'), [models, setModels] = useState([]), [roleModels, setRoleModels] = useState({ plaintiff: '', defendant: '', judge: '' }), [roleParties, setRoleParties] = useState({ plaintiff: '', defendant: '', judge: '' })
  const [evidenceIds, setEvidenceIds] = useState([]), [focusPick, setFocusPick] = useState([]), [focusInput, setFocusInput] = useState(''), [level, setLevel] = useState('first'), [rounds, setRounds] = useState(3)
  const [runs, setRuns] = useState([]), [run, setRun] = useState(null), [turns, setTurns] = useState([]), [failures, setFailures] = useState([]), [speech, setSpeech] = useState('')
  const [report, setReport] = useState(null), [exported, setExported] = useState(null), [waitingHint, setWaitingHint] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const runOp = async (fn, ok) => { setBusy(true); setError(''); setNotice(''); try { const v = await fn(); if (ok) setNotice(ok); return v } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + (e.message || '操作未完成')); return null } finally { setBusy(false) } }
  const loadItem = async (id) => { const item = await call('/trial/item?id=' + encodeURIComponent(id)); setRun(item.run); setTurns(item.turns || []); setFailures(item.failures || []); if (item.report) setReport(item.report); return item }
  const loadRuns = async () => {
    const list = await call('/trial/runs?caseId=' + encodeURIComponent(caseId)), items = list.items || []
    setRuns(items); let target = ''
    try { const saved = window.sessionStorage?.getItem('juscite-trial-run:' + caseId); if (saved && items.some((r) => r.id === saved)) target = saved } catch {}
    if (!target && items[0]) target = items[0].id
    if (target) await loadItem(target)
    return list
  }
  useEffect(() => {
    let active = true
    loadCatalogModels().then((list) => { if (!active) return; setModels(list); setRoleModels((p) => ({ plaintiff: p.plaintiff || list[0] || '', defendant: p.defendant || list[1] || list[0] || '', judge: p.judge || list[2] || list[0] || '' })) }).catch(() => {})
    loadRuns().catch((e) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [caseId])
  const pickRun = (id) => runOp(async () => { try { window.sessionStorage?.setItem('juscite-trial-run:' + caseId, id) } catch {} setReport(null); setExported(null); setWaitingHint(''); await loadItem(id) })
  const focusOptions = mode === 'debate' ? [...new Set([...evidence.filter((e) => evidenceIds.includes(e.id)).map((e) => '证据焦点：' + e.name), ...focusPick])] : []
  const start = () => runOp(async () => {
    const roles = ['plaintiff', 'defendant', 'judge'].filter((r) => roleModels[r]).map((r) => ({ role: r, model: roleModels[r], ...(roleParties[r] ? { partyId: roleParties[r] } : {}) }))
    const focusIds = mode === 'debate' ? [...new Set([...focusOptions, ...focusInput.split(/[\n,，]/).map((s) => s.trim()).filter(Boolean)])] : []
    const v = await call('/trial/start', { caseId, mode, roles, evidenceIds, focusIds, level, rounds: Number(rounds) || 3 })
    try { window.sessionStorage?.setItem('juscite-trial-run:' + caseId, v.run.id) } catch {}
    setReport(null); setExported(null); setWaitingHint(''); await loadItem(v.run.id); await loadRuns(); return v
  }, '演练已创建')
  const advance = () => runOp(async () => { const v = await call('/trial/advance', { id: run.id, expectedRevision: run.revision }); setWaitingHint(v.status === 'waiting' ? `需人工发言：${v.stage} · ${v.nextRole || ''}${v.hint ? ' · ' + v.hint : ''}` : ''); await loadItem(run.id); return v })
  const speak = () => runOp(async () => { const v = await call('/trial/speak', { id: run.id, text: speech, expectedRevision: run.revision }); setSpeech(''); setWaitingHint(v.status === 'waiting' ? `仍需人工发言：${v.stage} · ${v.nextRole || ''}` : ''); await loadItem(run.id); return v })
  const cancel = () => runOp(async () => { const v = await call('/trial/cancel', { id: run.id }); setWaitingHint(''); await loadItem(run.id); return v }, '已取消演练')
  const makeReport = () => runOp(async () => { const v = await call('/trial/report?id=' + encodeURIComponent(run.id)); setReport(v); return v })
  const exportDocx = () => runOp(async () => { const author = (window.prompt('导出 author（署名）', '合成律师') || '').trim(); if (!author) return; const v = await call('/trial/export', { id: run.id, author, expectedRevision: run.revision }); setExported(v); setNotice('DOCX 已生成：' + v.filename); return v })
  return h('section', { 'aria-label': '模拟庭审演练', 'data-trial-panel': true, style: { lineHeight: 1.6 } },
    h('h3', null, '模拟庭审（四模式）'),
    h('p', { style: { color: color.muted } }, '演练仅为模拟，不是真实庭审笔录或法院认定；等待人工发言时立即停住，回复后只推进一步。'),
    h(RehearsalSetupSection, { mode, setMode, models, roleModels, setRoleModels, roleParties, setRoleParties, parties, level, setLevel, rounds, setRounds, evidence, evidenceIds, setEvidenceIds, focusOptions, focusPick, setFocusPick, focusInput, setFocusInput, runs, run, start, pickRun, busy }),
    error && h('p', { role: 'alert', 'data-trial-error': true, style: { color: color.danger } }, error),
    notice && h('p', { role: 'status', 'data-trial-notice': true, style: { color: color.muted } }, notice),
    run && h(RehearsalRunSection, { run, turns, failures, waitingHint, speech, setSpeech, speak, advance, cancel, makeReport, exportDocx, report, exported, busy }))
}
