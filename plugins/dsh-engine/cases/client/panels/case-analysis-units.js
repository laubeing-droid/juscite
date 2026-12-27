/* Extracted panel module: case-analysis-units.js (decomposed into <=60L sub-sections). */
import { ReasoningStatusBadge } from '../reasoning-panel-ui.tsx'
import { api, button, color, control, h, useEffect, useState } from './shared-ui.js'

const LINE = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }
const BOX = { border: '1px solid ' + color.border, padding: 10, marginBottom: 12 }

function FactsUnitSection({ caseId, facts, factEdits, setFactEdits, factSel, setFactSel, busy, act, loadFacts, loadRuns, loadIssues, setNotice }) {
  return h('section', { 'aria-label': '事实提取与复核', style: BOX },
    h('h4', null, '事实提取（分批·质量后验）'),
    h('p', { style: { color: color.muted } }, '按选中材料分批（每请求 ≤14000 字且 ≤12 条命题），只做精确重复合并；子串/矛盾陈述保留独立候选。'),
    button('提取事实', () => act(async () => {
      const prepared = await api('/analysis/prepare', { caseId, kind: 'fact_extraction' })
      setNotice('已准备 ' + prepared.batchCount + ' 批：' + ((prepared.runs || []).map((r) => '第 ' + (r.refs?.batch || 1) + ' 批').join('、')))
      for (const run of (prepared.runs || [prepared.run])) await api('/analysis/run', { caseId, runId: run.id, expectedRevision: run.revision, outboundApproved: true })
      await loadFacts(); await loadRuns(); setNotice('事实提取完成：待逐条复核与显式发布。')
    }), busy, { 'data-start-fact-extraction': true }),
    (facts?.groups || []).map((group) => h('div', { key: group.extractionKey, 'data-fact-group': true, style: { marginTop: 8 } },
      h('p', null, `覆盖 ${group.coverage.coveredChars}/${group.coverage.totalChars} 字 · 已完成 ${group.completedBatches}/${group.totalBatches} 批 · 剩余 ${group.remainingBatches} 批 · 精确重复合并 ${group.duplicateMerged} 条`),
      group.pendingOnly && h('p', { 'data-pending-only': true, style: { color: color.muted } }, '只有待补事项：不视为提取成功，请律师补录。'),
      group.candidates.map((c) => {
        const src = (c.sourceCandidateKeys || [])[0] || {}, run = group.runs.find((r) => r.runId === src.runId), edit = factEdits[c.key] ?? { text: c.human?.text ?? c.text ?? '' }
        return h('div', { key: c.key, 'data-fact-key': c.key, style: { borderTop: '1px solid ' + color.border, padding: '6px 0' } },
          h('div', { style: LINE }, h('input', { type: 'checkbox', checked: factSel.includes(c.key), onChange: (e) => setFactSel(e.target.checked ? [...factSel, c.key] : factSel.filter((k) => k !== c.key)) }), h('span', { 'data-category': c.category, style: { border: '1px solid ' + color.border, padding: '0 6px', borderRadius: 4 } }, ({ fact: '事实', legal_eval: '法律评价', unverified: '未核' })[c.category] || c.category), c.pendingOnly && h('span', { style: { color: color.muted } }, 'pendingOnly · 待补'), h('span', null, '修订 v' + (c.revision || 1)), c.duplicateMerged > 0 && h('span', null, '重复合并 ' + c.duplicateMerged)),
          h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
            h('div', { style: { flex: '1 1 220px' } }, h('small', null, 'aiOriginal'), h('p', { 'data-ai-original': true, style: { margin: '2px 0' } }, c.aiOriginal?.text || c.text)),
            h('div', { style: { flex: '1 1 220px' } }, h('small', null, 'human / 律师补录'), h('input', { style: { ...control, width: '100%' }, 'aria-label': '补录或编辑事实 ' + c.key, value: edit.text ?? '', onChange: (e) => setFactEdits({ ...factEdits, [c.key]: { text: e.target.value } }) }), h('small', null, 'sourceRefs ' + (c.sourceRefs || []).map((r) => r.materialId + (r.quote ? '「' + String(r.quote).slice(0, 20) + '」' : '')).join('；')),
              button('保存补录', () => act(async () => { if (!src.runId || !run) throw Error('缺少来源记录，无法保存补录'); const v = await api('/analysis/facts/review', { caseId, runId: src.runId, factKey: src.factKey, patch: { text: edit.text }, expectedRevision: run.revision }); setNotice('补录已保存，修订 v' + v.candidate.revision); await loadFacts(); await loadIssues() }), busy, { 'aria-label': '保存补录 ' + c.key }))))
      }),
      h('div', { style: LINE }, button('发布所选事实', () => act(async () => {
        if (!factSel.length) throw Error('请先勾选要发布的事实')
        for (const run of group.runs) { const keys = factSel.filter((k) => group.candidates.some((c) => c.key === k && (c.sourceCandidateKeys || []).some((sc) => sc.runId === run.runId && sc.factKey === k))); if (keys.length) await api('/analysis/facts/publish', { caseId, runId: run.runId, keys, expectedRevision: run.revision, operationId: 'facts-' + run.runId + '-' + keys.join(',') }) }
        setNotice('所选事实已正式采纳为快照。'); await loadFacts()
      }), busy, { 'data-publish-facts': true })))))
}

function IssuesAndAnalysisSection({ caseId, onTab, issueRun, setIssueRun, issues, setIssues, issueEdits, setIssueEdits, issueSel, setIssueSel, issueTitle, setIssueTitle, manualText, setManualText, analysis, setAnalysis, busy, act, loadIssues, setNotice }) {
  return h('div', null,
    h('section', { 'aria-label': '争点识别与人工复核', style: BOX },
      h('h4', null, '争点识别与人工复核'),
      h('div', { style: LINE },
        button('识别争点', () => act(async () => { const p = await api('/analysis/prepare', { caseId, kind: 'issue_identification' }); await api('/analysis/run', { caseId, runId: p.run.id, expectedRevision: p.run.revision, outboundApproved: true }); await loadIssues(); setNotice('争点识别完成：未知 FID 整项标 needs_review，人工字段不被覆盖。') }), busy, { 'data-start-issues': true }),
        issueRun && button('重新归一化', () => act(async () => { const v = await api('/analysis/issues/normalize', { caseId, runId: issueRun.id, expectedRevision: issueRun.revision }); setIssues(v.issues || []); setIssueRun(v.run); setNotice('已重新归一化：人工字段保持不变。') }), busy || !issueRun, { 'data-normalize-issues': true })),
      issues.map((c) => {
        const edit = issueEdits[c.key] ?? { title: c.human?.title ?? c.title ?? '', elements: (c.human?.elements ?? c.elements ?? []).join('；'), burdenOfProof: (c.human?.burdenOfProof ?? c.burdenOfProof ?? []).join('；') }
        const hasUnk = (c.reviewReasons || []).some((r) => r.startsWith('unknown_fid:'))
        return h('div', { key: c.key, 'data-issue-key': c.key, style: { borderTop: '1px solid ' + color.border, padding: '6px 0' } },
          h('div', { style: LINE }, h('input', { type: 'checkbox', checked: issueSel.includes(c.key), onChange: (e) => setIssueSel(e.target.checked ? [...issueSel, c.key] : issueSel.filter((k) => k !== c.key)) }), c.needsReview && h('span', { style: { color: color.danger } }, '待核 · ' + (c.reviewReasons || []).join(',')), h('span', null, '修订 v' + (c.revision || 1)), c.status),
          h('p', { 'data-issue-ai-title': true, style: { margin: '2px 0' } }, 'AI：' + (c.aiOriginal?.title || c.title)),
          h('p', { style: { margin: '2px 0' } }, h('small', null, `要件 ${(c.elements || []).join('；')} · 举证 ${(c.burdenOfProof || []).join('；')} · 来源 ${(c.sourceQuotes || []).join('；')}`)),
          h('div', { style: { color: hasUnk ? color.danger : color.muted, fontSize: 12 } }, 'FIDs: ' + (c.fids || []).join(', ') + (hasUnk ? ' 【未知 FID 红标待核】' : '')),
          h('div', { style: LINE }, h('input', { style: { ...control, flex: '1 1 180px' }, 'aria-label': '争点标题 ' + c.key, value: edit.title, onChange: (e) => setIssueEdits({ ...issueEdits, [c.key]: { ...edit, title: e.target.value } }) }), h('input', { style: { ...control, flex: '1 1 160px' }, 'aria-label': '争点要件 ' + c.key, value: edit.elements, onChange: (e) => setIssueEdits({ ...issueEdits, [c.key]: { ...edit, elements: e.target.value } }) }), h('input', { style: { ...control, flex: '1 1 160px' }, 'aria-label': '争点举证 ' + c.key, value: edit.burdenOfProof, onChange: (e) => setIssueEdits({ ...issueEdits, [c.key]: { ...edit, burdenOfProof: e.target.value } }) }),
            button('保存争点', () => act(async () => { if (!issueRun) throw Error('缺少争点记录'); await api('/analysis/issues/review', { caseId, runId: issueRun.id, issueKey: c.key, patch: { title: edit.title, elements: edit.elements.split(/[；;]/).map((s) => s.trim()).filter(Boolean), burdenOfProof: edit.burdenOfProof.split(/[；;]/).map((s) => s.trim()).filter(Boolean) }, expectedRevision: issueRun.revision }); await loadIssues(); setNotice('争点人工字段已保存。') }), busy, { 'aria-label': '保存争点 ' + c.key })))
      }),
      button('发布所选争点', () => act(async () => { if (!issueRun || !issueSel.length) throw Error('请先勾选要发布的争点'); await api('/analysis/issues/publish', { caseId, runId: issueRun.id, keys: issueSel, expectedRevision: issueRun.revision, operationId: 'issues-' + issueRun.id + '-' + issueSel.join(',') }); setNotice('所选争点已正式采纳。'); await loadIssues() }), busy || !issueRun, { 'data-publish-issues': true })),
    h('section', { 'aria-label': '逐争点法律分析', style: BOX },
      h('h4', null, '逐争点法律分析'),
      h('div', { style: LINE }, h('input', { style: { ...control, flex: '1 1 220px' }, 'aria-label': '争点标题', value: issueTitle, onChange: (e) => setIssueTitle(e.target.value) }),
        button('生成分析', () => act(async () => { const p = await api('/analysis/prepare', { caseId, kind: 'legal_analysis', issue: { title: issueTitle }, legalSources: [] }), ran = await api('/analysis/run', { caseId, runId: p.run.id, expectedRevision: p.run.revision, outboundApproved: true }); setAnalysis(await api('/analysis/item?caseId=' + encodeURIComponent(caseId) + '&runId=' + encodeURIComponent(ran.run.id))); setNotice('逐争点法律分析完成：原文引用/系统效力/分析三层分列。') }), busy, { 'data-start-analysis': true })),
      h('div', { style: LINE }, h('textarea', { style: { ...control, flex: '1 1 100%', minHeight: 50 }, 'aria-label': '手工分析正文', value: manualText, onChange: (e) => setManualText(e.target.value) }),
        button('保存手工分析', () => act(async () => { const v = await api('/analysis/legal-analysis/manual', { caseId, issue: { title: issueTitle }, analysisText: manualText, legalSources: [] }); setAnalysis(await api('/analysis/item?caseId=' + encodeURIComponent(caseId) + '&runId=' + encodeURIComponent(v.run.id))); setNotice('已保存律师手工分析（断网可用）。') }), busy || !manualText.trim(), { 'data-save-manual-analysis': true })),
      analysis && h('div', { 'data-analysis-layers': true },
        h('p', null, `分析记录 ${analysis.run.id} · v${analysis.run.revision} · 分析者 ${analysis.payload.analysisBy || 'model'}${analysis.payload.unverified ? ' · 待核' : ''}`),
        (analysis.payload.unverifiedFlags || []).length > 0 && h('p', { style: { color: color.danger } }, '待核标记：' + (analysis.payload.unverifiedFlags || []).join('；')),
        h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
          h('div', { style: { flex: '1 1 220px' } }, h('strong', null, '原文引用'), (analysis.payload.quoteBlocks || []).length ? (analysis.payload.quoteBlocks || []).map((q, i) => h('p', { key: i, 'data-quote-source': q.sourceId, style: { cursor: 'pointer', color: 'var(--ds-accent)' }, onClick: () => { if (onTab) onTab('evidence'); if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('juscite:focus-material', { detail: { sourceId: q.sourceId } })) } }, `[${q.sourceId}] ${q.quote}（点击按 sourceId 定位材料）`)) : h('p', { style: { color: color.muted } }, '无逐字原文引用'), (analysis.payload.rejectedQuoteBlocks || []).map((b, i) => h('p', { key: 'r' + i, style: { color: color.danger, fontSize: 12 } }, `拒绝：${b.sourceId} · ${b.reason}`))),
          h('div', { style: { flex: '1 1 220px' } }, h('strong', null, '系统效力状态'), h('p', null, analysis.payload.systemEffect || '未提供'), (analysis.payload.sourceEffects || []).map((s) => h('p', { key: s.sourceId, style: { color: s.unverified ? color.danger : color.muted } }, `法源 ${s.sourceId} · ${s.sourceStatus}/${s.validationStatus}${s.unverified ? ' · 黄标待核' : ''}`))),
          h('div', { style: { flex: '1 1 220px' } }, h('strong', null, '律师与模型分析 · ' + (analysis.payload.analysisBy || 'model')), h('p', { 'data-analysis-body': true }, analysis.payload.manualAnalysis || analysis.payload.coreConclusion || ''), h('p', { style: { color: color.muted } }, '不确定事项：' + (analysis.payload.uncertainties || []).join('；')))))))
}

function ReasoningAndDeliverySection({ caseId, reasoningList, reasoning, activeRun, readOnly, reasonEdits, setReasonEdits, adoptSel, setAdoptSel, claimsFilter, setClaimsFilter, keptKeys, setKeptKeys, analysisRuns, deliverSel, setDeliverSel, delivery, setDelivery, deliverTitle, setDeliverTitle, busy, act, loadReasoning, loadAnalysis, setNotice }) {
  return h('div', null,
    h('section', { 'aria-label': '推理复核台', style: BOX },
      h('h4', null, '推理复核台'),
      h('div', { style: LINE }, button('生成推理快照', () => act(async () => { const v = await api('/analysis/reasoning/generate', { caseId, frameworkCode: 'contract.breach_liability.v1', outboundApproved: true }); await loadReasoning(v.run.id); setNotice('推理快照已生成：validation ' + (v.payload.validation || '待核')) }), busy, { 'data-generate-reasoning': true })),
      reasoningList.map((s) => h('p', { key: s.id }, h('a', { href: '#', onClick: (e) => { e.preventDefault(); act(() => loadReasoning(s.id)) } }, `${s.id.slice(0, 8)} · v${s.revision} · 生成版本 ${s.generationVersion ?? '-'}`), ' ', h(ReasoningStatusBadge, { status: s.status }))),
      reasoning?.workspace && h('div', { 'data-reasoning-tree': true },
        h('p', null, `快照 ${reasoning.activeRunId} · ${reasoning.validation} · ${(reasoning.workspace.claims || []).length} 请求权 / ${(reasoning.workspace.elements || []).length} 要件 / ${(reasoning.workspace.nodes || []).length} 争点节点`),
        [...(reasoning.workspace.claims || []).map((n) => ({ path: 'claim', node: n })), ...(reasoning.workspace.elements || []).map((n) => ({ path: 'element', node: n })), ...(reasoning.workspace.nodes || []).map((n) => ({ path: 'node', node: n }))].map(({ path, node }) => {
          const eff = node.effective || node.aiOriginal || {}, edit = reasonEdits[node.id] ?? { text: eff.title || eff.name || eff.claim_key || eff.element_key || '', reason: '' }
          const label = path === 'claim' ? '请求权 ' + node.claimKey : path === 'element' ? '要件 ' + (eff.name || node.elementKey) : '争点 ' + (eff.title || node.nodeKey)
          return h('div', { key: path + node.id, 'data-reasoning-node': node.id, style: { borderTop: '1px dashed ' + color.border, padding: '4px 0' } },
            h('div', { style: LINE }, h('input', { type: 'checkbox', disabled: readOnly, checked: adoptSel.includes(node.id), onChange: (e) => setAdoptSel(e.target.checked ? [...adoptSel, node.id] : adoptSel.filter((id) => id !== node.id)) }), h('span', { style: { fontWeight: 600 } }, label), h(ReasoningStatusBadge, { status: node.reviewStatus || 'pending' }), node.aiOriginal?.title && h('small', null, 'AI 原稿：' + node.aiOriginal.title), node.humanRevision && h('small', null, '人工：' + JSON.stringify(node.humanRevision)), node.projectedIssueId && h('small', null, `投影 issueId ${node.projectedIssueId} · 来源 legal_reasoning`)),
            !readOnly && h('div', { style: LINE }, h('input', { style: { ...control, flex: '1 1 200px' }, 'aria-label': '修订内容 ' + node.id, value: edit.text ?? '', onChange: (e) => setReasonEdits({ ...reasonEdits, [node.id]: { ...edit, text: e.target.value } }) }), h('input', { style: { ...control, flex: '1 1 160px' }, 'aria-label': '修订理由 ' + node.id, placeholder: '修订理由', value: edit.reason ?? '', onChange: (e) => setReasonEdits({ ...reasonEdits, [node.id]: { ...edit, reason: e.target.value } }) }),
              button('修订节点', () => act(async () => { const patch = path === 'node' ? { title: edit.text } : path === 'element' ? { name: edit.text } : { priority: edit.text }; const v = await api('/analysis/reasoning/revise', { caseId, runId: reasoning.activeRunId, nodePath: path, nodeId: node.id, patch, reason: edit.reason || '人工修订', expectedRevision: activeRun.revision }); await loadReasoning(reasoning.activeRunId); setNotice('节点已修订 v' + (v.node.revision || 1)) }), busy, { 'aria-label': '修订节点 ' + node.id })))
        }),
        h('div', { style: LINE },
          button('采纳所选', () => act(async () => { if (!adoptSel.length) throw Error('请先勾选要采纳的节点'); const v = await api('/analysis/reasoning/adopt', { caseId, runId: reasoning.activeRunId, nodeIds: adoptSel, reason: '人工采纳', expectedRevision: activeRun.revision }); setNotice(`已采纳 ${v.adoptedNodeIds.length} 个节点，拒绝 ${v.refused.length} 项`); await loadReasoning(reasoning.activeRunId) }), busy || readOnly || !adoptSel.length, { 'data-adopt-reasoning': true }),
          button('投影到争点区', () => act(async () => { const v = await api('/analysis/reasoning/project', { caseId, runId: reasoning.activeRunId }); setNotice(`投影完成：${v.projections.length} 项（新建 ${v.created} / 复用 ${v.reused}）· ${v.note}`); await loadReasoning(reasoning.activeRunId) }), busy || !activeRun || activeRun.status !== 'adopted', { 'data-project-reasoning': true })),
        (reasoning.projections || []).map((p) => h('p', { key: p.issueId, 'data-projection-source': p.source }, `投影 ${p.issueId} · ${p.title} · 来源 ${p.source} · 关联 FID ${(p.relatedFactIds || []).join(',') || '无'} · ${p.pendingTarget || '待接底稿'}`)),
        reasoning.projectionNote && h('p', { style: { color: color.muted } }, reasoning.projectionNote))),
    h('section', { 'aria-label': '请求权过滤', style: BOX },
      h('h4', null, '请求权过滤'), h('p', { style: { color: color.muted } }, '候选来自当前推理快照的请求权清单；仅勾选的 kept keys 保留，未选不默留违约损害赔偿（fail-closed）。'),
      (reasoning?.candidate?.claims || []).map((cl) => h('label', { key: cl.claim_key, style: { display: 'block' } }, h('input', { type: 'checkbox', checked: keptKeys.includes(cl.claim_key), onChange: (e) => setKeptKeys(e.target.checked ? [...keptKeys, cl.claim_key] : keptKeys.filter((k) => k !== cl.claim_key)) }), `${cl.claim_key} · ${cl.claim_type}`)),
      h('div', { style: LINE }, button('过滤请求权', () => act(async () => {
        if (!keptKeys.length) { setClaimsFilter({ error: 'claims_none_selected', message: '请先勾选至少一个请求权；无选中不生成结论。' }); return }
        if (!reasoning?.candidate) throw Error('请先生成推理快照或提供请求权候选')
        const p = await api('/analysis/prepare', { caseId, kind: 'claims_filter', candidate: reasoning.candidate, keptClaimKeys: keptKeys, caseType: reasoning?.payload?.caseType })
        const ran = await api('/analysis/run', { caseId, runId: p.run.id, expectedRevision: p.run.revision, outboundApproved: true })
        const item = await api('/analysis/item?caseId=' + encodeURIComponent(caseId) + '&runId=' + encodeURIComponent(ran.run.id))
        setClaimsFilter({ result: item.payload.result, formalConclusion: item.payload.formalConclusion })
        setNotice(`过滤完成：保留 ${item.payload.result.keptClaimKeys.length} 个请求权，排除 ${item.payload.result.excludedClaims.length} 个。`)
      }), busy, { 'data-filter-claims': true })),
      claimsFilter?.error && h('p', { role: 'alert', style: { color: color.danger } }, `${claimsFilter.error} · ${claimsFilter.message}`),
      claimsFilter?.result && h('div', null, h('p', null, `保留：${claimsFilter.result.keptClaimKeys.join('、')} · 正式结论：${claimsFilter.formalConclusion ? '是' : '否'}`), (claimsFilter.result.excludedClaims || []).map((c) => h('p', { key: c.claimKey, style: { color: color.muted } }, `排除 ${c.claimKey}（${c.claimType}）· 理由 ${c.reason}`)))),
    h('section', { 'aria-label': '交付与重试', style: BOX },
      h('h4', null, '交付与重试'),
      h('div', { style: LINE }, h('input', { style: { ...control, flex: '1 1 180px' }, 'aria-label': '交付标题', value: deliverTitle, onChange: (e) => setDeliverTitle(e.target.value) }), button('刷新分析记录', () => act(async () => { await loadAnalysis(); setNotice('分析记录已刷新。') }), busy)),
      analysisRuns.map((r) => h('label', { key: r.id, style: { display: 'block' } }, h('input', { type: 'checkbox', checked: deliverSel.includes(r.id), onChange: (e) => setDeliverSel(e.target.checked ? [...deliverSel, r.id] : deliverSel.filter((x) => x !== r.id)) }), `${r.id.slice(0, 8)} · v${r.revision} · ${r.status} · ${new Date(r.updatedAt).toLocaleString()}`)),
      h('div', { style: LINE }, button('确认交付所选', () => act(async () => {
        if (!deliverSel.length) throw Error('请先勾选要交付的分析记录')
        const preview = await api('/analysis/deliver', { caseId, analysisRunIds: deliverSel, preview: true, title: deliverTitle })
        const desc = (preview.items || []).map((i) => `${i.runId} v${i.revision}${i.unverified ? ' [未核:' + (i.unverifiedFlags || []).join(',') + ']' : ''}`).join('\n')
        if (typeof window !== 'undefined' && !window.confirm(`确认交付以下分析集合？\n${desc}\n未核项不隐藏；缺项 ${(preview.missing || []).length} 项`)) return
        const v = await api('/analysis/deliver', { caseId, analysisRunIds: deliverSel, expectedRevisions: Object.fromEntries((preview.items || []).map((i) => [i.runId, i.revision])), title: deliverTitle })
        setDelivery(v); setNotice(v.delivered ? '交付完成：' + v.document.filename : (v.adopted ? '分析已采纳，DOCX 生成失败，可重试。' : '交付未完成')); await loadAnalysis()
      }), busy, { 'data-deliver': true })),
      delivery && h('div', { 'data-delivery-result': true },
        h('p', null, `adopted=${delivery.adopted} · delivered=${delivery.delivered}${delivery.reused ? ' · 复用已有文档' : ''}`),
        delivery.delivered && delivery.document && h('p', null, 'DOCX：' + delivery.document.filename),
        delivery.delivered === false && h('div', { style: LINE }, h('span', null, '部分完成 · retryToken ' + delivery.retryToken), button('重试交付', () => act(async () => { const v = await api('/analysis/deliver', { caseId, analysisRunIds: deliverSel, expectedRevisions: Object.fromEntries(deliverSel.map((id) => [id, analysisRuns.find((r) => r.id === id)?.revision ?? 1])), title: deliverTitle, retryToken: delivery.retryToken }); setDelivery(v); setNotice(v.delivered ? '重试成功：' + v.document.filename : '重试仍未完成，可再次重试。'); await loadAnalysis() }), busy, { 'data-retry-deliver': true })),
        (delivery.missing || []).length > 0 && h('p', { style: { color: color.danger } }, '缺项：' + delivery.missing.map((m) => `${m.runId}(${m.reason})`).join('、')),
        delivery.scope && h('p', { style: { color: color.muted } }, delivery.scope))))
}

export function CaseAnalysisWorkUnits({ caseId, onTab }) {
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [facts, setFacts] = useState(null), [factEdits, setFactEdits] = useState({}), [factSel, setFactSel] = useState([])
  const [issueRun, setIssueRun] = useState(null), [issues, setIssues] = useState([]), [issueEdits, setIssueEdits] = useState({}), [issueSel, setIssueSel] = useState([])
  const [analysisRuns, setAnalysisRuns] = useState([]), [analysis, setAnalysis] = useState(null), [manualText, setManualText] = useState(''), [issueTitle, setIssueTitle] = useState('合同是否有效成立？')
  const [reasoningList, setReasoningList] = useState([]), [reasoning, setReasoning] = useState(null), [reasonEdits, setReasonEdits] = useState({}), [adoptSel, setAdoptSel] = useState([])
  const [claimsFilter, setClaimsFilter] = useState(null), [keptKeys, setKeptKeys] = useState([]), [deliverSel, setDeliverSel] = useState([]), [delivery, setDelivery] = useState(null), [deliverTitle, setDeliverTitle] = useState('案件分析')
  const act = async (task) => {
    setBusy(true); setError(''); setNotice('')
    try { await task() } catch (e) { const extra = e.payload?.stale ? ' · ' + JSON.stringify(e.payload.stale) : (e.payload?.missing ? ' · ' + JSON.stringify(e.payload.missing) : (e.payload?.items ? ' · ' + JSON.stringify(e.payload.items) : '')); setError((e.payload?.code ? e.payload.code + ' · ' : '') + (e.message || '操作未完成') + extra) } finally { setBusy(false) }
  }
  const loadRuns = async () => setAnalysisRuns(((await api('/analysis/runs?caseId=' + encodeURIComponent(caseId))).items || []).filter((r) => r.kind === 'legal_analysis'))
  const loadFacts = async () => { setFacts(await api('/analysis/facts/merged?caseId=' + encodeURIComponent(caseId))); setFactEdits({}) }
  const loadIssues = async () => {
    const row = ((await api('/analysis/runs?caseId=' + encodeURIComponent(caseId))).items || []).filter((r) => r.kind === 'issue_identification').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]
    if (!row) { setIssueRun(null); setIssues([]); return }
    const item = await api('/analysis/item?caseId=' + encodeURIComponent(caseId) + '&runId=' + encodeURIComponent(row.id))
    setIssueRun(item.run); setIssues(item.payload.issues || []); setIssueEdits({})
  }
  const loadReasoning = async (runId) => { const v = await api('/analysis/reasoning/workspace?caseId=' + encodeURIComponent(caseId) + (runId ? '&runId=' + encodeURIComponent(runId) : '')); setReasoningList(v.snapshots || []); setReasoning(v) }
  const loadAnalysis = async () => { const rows = ((await api('/analysis/runs?caseId=' + encodeURIComponent(caseId))).items || []).filter((r) => r.kind === 'legal_analysis'); setAnalysisRuns(rows); if (rows[0]) setAnalysis(await api('/analysis/item?caseId=' + encodeURIComponent(caseId) + '&runId=' + encodeURIComponent(rows[0].id))) }
  useEffect(() => { let live = true; (async () => { try { await loadRuns(); await loadFacts(); await loadIssues(); await loadReasoning(); await loadAnalysis() } catch (e) { if (live) setError(e.message) } })(); return () => { live = false } }, [caseId])
  const activeRun = reasoningList.find((s) => s.id === reasoning?.activeRunId), readOnly = !reasoning || !activeRun || activeRun.status !== 'awaiting_review'
  return h('section', { 'aria-label': '上游参考分析工作单元', 'data-w06-workbench': true, style: { borderTop: '1px solid ' + color.border, marginTop: 16, paddingTop: 12, lineHeight: 1.55, overflowWrap: 'anywhere' } },
    h('h3', null, '上游参考分析工作单元'), notice && h('p', { role: 'status' }, notice), error && h('p', { role: 'alert', style: { color: color.danger } }, error),
    h(FactsUnitSection, { caseId, facts, factEdits, setFactEdits, factSel, setFactSel, busy, act, loadFacts, loadRuns, loadIssues, setNotice }),
    h(IssuesAndAnalysisSection, { caseId, onTab, issueRun, setIssueRun, issues, setIssues, issueEdits, setIssueEdits, issueSel, setIssueSel, issueTitle, setIssueTitle, manualText, setManualText, analysis, setAnalysis, busy, act, loadIssues, setNotice }),
    h(ReasoningAndDeliverySection, { caseId, reasoningList, reasoning, activeRun, readOnly, reasonEdits, setReasonEdits, adoptSel, setAdoptSel, claimsFilter, setClaimsFilter, keptKeys, setKeptKeys, analysisRuns, deliverSel, setDeliverSel, delivery, setDelivery, deliverTitle, setDeliverTitle, busy, act, loadReasoning, loadAnalysis, setNotice }))
}
