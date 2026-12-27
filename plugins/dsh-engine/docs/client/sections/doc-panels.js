import React from 'react'
import { api, fromBase64, h, MIME, toBase64 } from './client-core.js'
import { PDF_MIME } from '../../shared/constants.js'

const { useEffect, useRef, useState } = React

export function renderCopyTemplateDialog({ documents, busy, form, onForm, onCopy, result }) {
  const option = (item) => item.title + (item.display_no ? ' · ' + item.display_no : '') + (item.artifact_role === 'deliverable' ? ' · 交付物' : item.artifact_role === 'source' ? ' · 原材料' : '')
  return h('section', { className: 'jd-stage', 'aria-label': '模板副本起草' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '模板副本起草'),
      h('p', { className: 'jd-muted' }, '从模板复制出可编辑副本：原件不可变，填写前必须先复制；缺事实以清晰占位保留。'),
      h('div', { className: 'jd-actions' },
        h('select', { value: form.sourceId, disabled: busy, onChange: (e) => onForm({ ...form, sourceId: e.target.value }), 'aria-label': '源模板' }, h('option', { value: '' }, '选择源文书/模板'), documents.map((it) => h('option', { value: it.id, key: it.id }, option(it)))),
        h('input', { type: 'number', min: 1, max: 20, value: form.count, disabled: busy, 'aria-label': '复制份数（1-20）', style: { width: 72 }, onChange: (e) => onForm({ ...form, count: e.target.value }) }),
        h('input', { type: 'text', value: form.name, disabled: busy, placeholder: '新文件名（可选）', 'aria-label': '新文件名', onChange: (e) => onForm({ ...form, name: e.target.value }) }),
        h('button', { type: 'button', disabled: busy || form.sourceId === '', onClick: onCopy }, '复制并打开副本'))),
    result && h('div', null,
      h('p', { className: 'jd-muted' }, '源 ' + result.sourceDocId + '@' + result.revision + ' · 已复制 ' + result.copies.length + ' 份' + (result.partial ? ' · 部分失败：' + result.failed.map((r) => r.filename + '（' + r.error + '）').join('、') : ' · 全部成功')),
      result.placeholders.length > 0
        ? h('div', null, h('p', { className: 'jd-muted' }, '缺值占位清单（' + result.placeholders.length + ' 项，填写前请逐项确认来源）：'), result.placeholders.map((n) => h('span', { key: n, className: 'jd-muted' }, '{{' + n + '}} ')))
        : h('p', { className: 'jd-muted' }, '副本没有检测到缺值占位。')))
}

export function renderTranslationPanel({ busy, hasCurrent, trans, onTrans, onTranslate, onConfirm, onExport }) {
  const segments = (trans.draft && trans.draft.segments) || []
  return h('section', { className: 'jd-stage', 'aria-label': '按段翻译草稿' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '按段翻译草稿（辅助）'),
      h('p', { className: 'jd-muted' }, '按段编号请求已配置的模型会话，原句/译句/术语并排逐段人工确认；未确认稿只是辅助，不覆盖原件。'),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: trans.target, disabled: busy || !hasCurrent, placeholder: '目标语言（如 英文）', 'aria-label': '目标语言', onChange: (e) => onTrans({ ...trans, target: e.target.value }) }),
        h('input', { type: 'text', value: trans.jurisdiction, disabled: busy || !hasCurrent, placeholder: '法域（可选）', 'aria-label': '法域', onChange: (e) => onTrans({ ...trans, jurisdiction: e.target.value }) }),
        h('input', { type: 'text', value: trans.segments, disabled: busy || !hasCurrent, placeholder: '段号（可选，如 0,3,7）', 'aria-label': '段号', onChange: (e) => onTrans({ ...trans, segments: e.target.value }) }),
        h('button', { type: 'button', disabled: busy || !hasCurrent || trans.target.trim() === '', onClick: onTranslate }, '按段翻译'))),
    trans.notice && h('p', { className: 'jd-muted', role: 'status' }, trans.notice),
    trans.warnings.map((r, i) => h('p', { className: 'jd-error', key: i, role: 'alert' }, (r.paragraphIndex !== undefined ? '段 ' + r.paragraphIndex + '：' : '') + r.message)),
    segments.length > 0 && h('div', null, segments.map((r) => h('article', { className: 'jd-change', key: r.paragraphIndex },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '段 ' + r.paragraphIndex), h('span', null, r.confirmed ? '已确认' : '辅助（未确认，不覆盖原件）')),
      h('div', { className: 'jd-before' }, h('small', null, '原句'), h('p', null, r.source)),
      h('div', { className: 'jd-after' }, h('small', null, '译句'), h('p', null, r.translation || '（未返回译文，保留原文）')),
      r.terms.length > 0 && h('p', { className: 'jd-muted' }, '术语：' + r.terms.join('；')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || r.confirmed || r.translation === '', onClick: () => onConfirm(r, true) }, '确认此段'),
        r.confirmed && h('button', { type: 'button', disabled: busy, onClick: () => onConfirm(r, false) }, '撤销确认'))))),
    trans.draft && h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !trans.draft.confirmed_count, onClick: onExport }, '单独导出已确认段（' + trans.draft.confirmed_count + '/' + trans.draft.segment_count + '）')))
}

export function renderReviewDeliveryPanel({ busy, hasCurrent, form, onForm, onSnapshot, onRegister, onReconcile, onSend, deliveries, reconcileResult }) {
  const kindLabel = (r) => ({ 'stakeholder-summary': '受众摘要', 'written-consent': '书面决议', 'board-minutes': '董事会纪要', 'plain-language-explanation': '白话解释' }[r.kind] || r.kind)
  const statusLabel = (r) => ({ draft: '草稿', pending_signature: '待签', registered: '已登记', sent: '已发送' }[r.status] || r.status)
  return h('section', { className: 'jd-stage', 'aria-label': '文书交付' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '文书交付'),
      h('p', { className: 'jd-muted' }, '摘要/决议/纪要按受众出稿，长度与收件人核销通过后登记交付；草稿不显示已发送，未真实登记不写 tracked。'),
      h('div', { className: 'jd-actions' },
        h('select', { value: form.kind, disabled: busy || !hasCurrent, 'aria-label': '交付类型', onChange: (e) => onForm({ ...form, kind: e.target.value }) }, [['stakeholder-summary', '受众摘要'], ['written-consent', '书面决议'], ['board-minutes', '董事会纪要']].map(([v, l]) => h('option', { value: v, key: v }, l))),
        h('input', { type: 'text', value: form.audience, disabled: busy || !hasCurrent, placeholder: '受众/会议/决议缺项（必填）', 'aria-label': '受众', onChange: (e) => onForm({ ...form, audience: e.target.value }) }),
        h('select', { value: form.channel, disabled: busy || !hasCurrent, 'aria-label': '渠道', onChange: (e) => onForm({ ...form, channel: e.target.value }) }, [['email', 'email（<200 词）'], ['slack', 'Slack（<150 词）']].map(([v, l]) => h('option', { value: v, key: v }, l))),
        h('button', { type: 'button', disabled: busy || !hasCurrent || form.audience.trim() === '', onClick: onSnapshot }, '保存草稿快照'))),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再保存交付快照（快照登记来源文书与版本）。'),
    form.text !== undefined && h('textarea', { value: form.text, rows: 3, disabled: busy || !hasCurrent, 'aria-label': '清洁稿文本（登记前必填）', placeholder: '清洁稿文本（模型会话产出后粘贴；内部说明另存不外发）', style: { width: '100%', font: 'inherit' }, onChange: (e) => onForm({ ...form, text: e.target.value }) }),
    reconcileResult && h('div', null,
      h('p', { className: 'jd-muted' }, '长度核销：' + reconcileResult.length.words + '/' + reconcileResult.length.cap + '（' + (reconcileResult.length.pass ? '过' : '拒') + '） · 收件人：' + (reconcileResult.recipients.complete ? '齐' : '缺 ' + reconcileResult.recipients.missing.join('、')) + ' · 可写 tracked：' + (reconcileResult.canClaimTracked ? '是' : '否（未真实登记或收件人未齐）')),
      reconcileResult.unverified.map((r, i) => h('p', { className: 'jd-error', key: i }, r))),
    h('h2', null, '交付记录 ', h('span', null, deliveries.length)),
    !deliveries.length && h('p', { className: 'jd-muted' }, '当前文书还没有交付记录。'),
    deliveries.map((r) => h('article', { className: 'jd-change', key: r.id },
      h('div', { className: 'jd-change-meta' }, h('strong', null, kindLabel(r) + ' · ' + r.audience), h('span', null, statusLabel(r) + ' · 长度 ' + r.length.words + '/' + r.length.cap + (r.length.pass ? ' 过' : ' 拒'))),
      h('p', { className: 'jd-muted' }, '来源 ' + r.source_of + (r.gate ? ' · 闸 ' + r.gate : '') + (r.document_id ? ' · 交付文书 ' + r.document_id : '') + (r.sent_evidence ? ' · 证据 ' + r.sent_evidence : '')),
      h('div', { className: 'jd-actions' },
        r.status === 'draft' && h('button', { type: 'button', disabled: busy, onClick: () => onRegister('pending', r) }, '转待签'),
        (r.status === 'draft' || r.status === 'pending_signature') && h('button', { type: 'button', disabled: busy, onClick: () => onRegister('register', r) }, '登记交付'),
        r.status === 'registered' && h('button', { type: 'button', disabled: busy, onClick: () => onSend(r) }, '标记已发送'),
        h('button', { type: 'button', disabled: busy, onClick: () => onReconcile(r) }, '核销')))))
}

export function renderPlainLanguageAction({ busy, hasCurrent, plain, onPlain, onExplain }) {
  return h('section', { className: 'jd-stage', 'aria-label': '白话解释' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '白话解释（派生）'),
      h('p', { className: 'jd-muted' }, '选定受众与文本走现方法侧会话产出解释；保持义务强度与期限，不因简化删例外；登记为派生文档，原件（canonical）不改。'),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: plain.audience, disabled: busy || !hasCurrent, placeholder: '受众（可选，入派生文档标题）', 'aria-label': '白话解释受众', onChange: (e) => onPlain({ ...plain, audience: e.target.value }) }),
        h('button', { type: 'button', disabled: busy || !hasCurrent || plain.explanation.trim() === '', onClick: onExplain }, '登记派生文档'))),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开原件再登记派生解释（登记时记录来源 revision）。'),
    h('textarea', { value: plain.explanation, rows: 3, disabled: busy || !hasCurrent, 'aria-label': '白话解释文本', placeholder: '解释文本（模型会话产出后粘贴；取不到条文原文时标待核，不凭记忆补内容）', style: { width: '100%', font: 'inherit' }, onChange: (e) => onPlain({ ...plain, explanation: e.target.value }) }),
    plain.result && h('p', { className: 'jd-muted' }, '派生文档 ' + plain.result.derivedId + ' · 原件 ' + plain.result.canonicalId + '@r' + plain.result.canonicalRevision + ' 未改动'))
}

const COMPLIANCE_METHOD_STEPS = {
  'hiring-review': [['jurisdiction', 'Step1 法域'], ['classification', 'Step2 分类'], ['covenants', 'Step3 限制性条款'], ['requirements', 'Step4 法域专项'], ['letter', 'Step5 信函内容']],
  'policy-drafting': [['core', '核心政策'], ['supplements', '地区补充（仅差异）'], ['cross-check', '交叉核对']],
  pia: [['trigger', 'Step0 是否需要 PIA'], ['writing', 'PIA 撰写（house format/风险质量）'], ['gate', '结论与 DPIA 闸']],
}
const COMPLIANCE_METHOD_HINT = {
  'hiring-review': '五步各出 covered/unknown/not_applicable 并保分母；不因总部或模板自动加 at-will，条款法域冲突独立标待核；未提供背景调查资料不宣称合规。',
  'policy-drafting': '核心一份、补充仅差异、内部起草注单独交付；示例不构成「无地区差异」的确定规则，不硬搬州表；核心修改后补充交叉引用须可回查。',
  pia: '内部 PIA 不含监管正式 DPIA；请求监管 DPIA 时指出缺具体监管表/字段并继续按具名要求生成完整草稿，不把内部模板标正式通过；上游政策推进后旧 PIA 标过时。',
}

export function renderCompliancePanel({ busy, hasCurrent, form, onForm, onLoadManifest }) {
  const manifest = form.manifest, steps = COMPLIANCE_METHOD_STEPS[form.method] || []
  const unknownSteps = steps.filter(([id]) => (form.steps[id] || 'unknown') === 'unknown').map(([, label]) => label)
  const kindRows = [['pia', '内部 PIA'], ['policy_core', '核心政策'], ['policy_supplements', '地区补充']].map(([key, label]) => ({ key, label, rows: manifest ? manifest.manifest[key] : [] }))
  const statusLabel = { draft: '草稿', pending_signature: '待签', registered: '已登记', sent: '已发送' }
  return h('section', { className: 'jd-stage', 'aria-label': '合规审查' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '合规审查方法'),
      h('p', { className: 'jd-muted' }, '入职审查五步/政策起草三层/内部 PIA：方法执行在模型会话完成，此处登记审查状态与缺项并读取成套产物 manifest（同版本对账）。'),
      h('div', { className: 'jd-actions' },
        h('select', { value: form.method, disabled: busy, 'aria-label': '合规方法', onChange: (e) => onForm({ method: e.target.value, steps: {}, unverified_jurisdictions: form.unverified_jurisdictions, manifest: null }) }, [['hiring-review', '入职审查（五步）'], ['policy-drafting', '政策起草（三层）'], ['pia', '内部 PIA']].map(([v, l]) => h('option', { value: v, key: v }, l))),
        h('button', { type: 'button', disabled: busy || !hasCurrent, onClick: onLoadManifest }, '读取成套产物 manifest'))),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再读取 manifest（成套产物按来源文书版本对账）。'),
    h('p', { className: 'jd-muted' }, COMPLIANCE_METHOD_HINT[form.method] || ''),
    steps.map(([id, label]) => h('div', { className: 'jd-actions', key: id }, h('label', null, label + ' ', h('select', { value: form.steps[id] || 'unknown', disabled: busy, 'aria-label': label + ' 状态', onChange: (e) => onForm({ ...form, steps: { ...form.steps, [id]: e.target.value } }) }, [['covered', 'covered'], ['unknown', 'unknown'], ['not_applicable', 'not_applicable']].map(([v, t]) => h('option', { value: v, key: v }, t)))))),
    h('div', { className: 'jd-actions' }, h('input', { type: 'text', value: form.unverified_jurisdictions, disabled: busy, placeholder: '未核地区（逗号分隔，明列不静默）', 'aria-label': '未核地区', style: { width: 260 }, onChange: (e) => onForm({ ...form, unverified_jurisdictions: e.target.value }) })),
    unknownSteps.length > 0 && h('p', { className: 'jd-muted' }, '缺项（unknown）：' + unknownSteps.join('、') + '——unknown 不得静默变 covered。'),
    manifest && h('div', null,
      h('p', { className: 'jd-muted' }, '来源 ' + manifest.review_id + ' · 当前 r' + manifest.current_revision + ' · 成套同版本：' + (manifest.same_revision ? '是' : '否（产物版本不一致）') + ' · 内部意见分离：' + (manifest.separation_ok ? '通过' : '失败（见下）')),
      manifest.stale_ids.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '过时产物（上游已推进）：' + manifest.stale_ids.join('、')),
      manifest.separation_checks.filter((r) => !r.internal_notes_separated).map((r) => h('p', { className: 'jd-error', key: r.delivery_id, role: 'alert' }, '内部意见混入员工正文：' + r.delivery_id + ' → ' + r.document_id)),
      kindRows.map((g) => h('div', { key: g.key }, h('h2', null, g.label + ' ', h('span', null, g.rows.length)), !g.rows.length && h('p', { className: 'jd-muted' }, '暂无。'),
        g.rows.map((r) => h('p', { className: 'jd-muted', key: r.id }, r.id + ' · ' + (statusLabel[r.status] || r.status) + ' · 来源 r' + r.review_revision + (r.stale ? '（过时：上游已推进 r' + manifest.current_revision + '）' : '') + (r.document_id ? ' · 文书 ' + r.document_id : '') + (r.conditions.length > 0 ? ' · 条件 ' + r.conditions.length + ' 项' : '') + (r.has_internal_notes ? ' · 含内部意见（不外发）' : ''))))),
      manifest.manifest.internal_notes.length > 0 && h('div', null, h('h2', null, '内部意见（单独成列，不混员工正文）', h('span', null, manifest.manifest.internal_notes.length)), manifest.manifest.internal_notes.map((r) => h('p', { className: 'jd-muted', key: r.delivery_id }, r.delivery_id + '（' + r.kind + '）：' + r.internal_notes.slice(0, 80)))),
      manifest.manifest.conditions.length > 0 && h('div', null, h('h2', null, '条件表', h('span', null, manifest.manifest.conditions.length)), manifest.manifest.conditions.map((r) => h('p', { className: 'jd-muted', key: r.delivery_id }, r.delivery_id + '：' + r.items.map((it) => (it.item || '') + ' [' + (it.status || 'gap') + (it.owner ? ' · ' + it.owner : '') + ']').join('；'))))))
}

export function renderContextPanel({ busy, hasCurrent, form, onForm, contexts, onMount, onRemove }) {
  return h('section', { className: 'jd-stage', 'aria-label': '上下文文件' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '上下文文件'),
      h('p', { className: 'jd-muted' }, '把其他文书挂为本文书上下文（源/目标双边可读才可见；不能把自己挂为上下文；移除关系不删源文书）。'),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: form.contextId, disabled: busy || !hasCurrent, placeholder: '上下文文书 id', 'aria-label': '上下文文书 id', onChange: (e) => onForm({ ...form, contextId: e.target.value }) }),
        h('button', { type: 'button', disabled: busy || !hasCurrent || form.contextId.trim() === '', onClick: onMount }, '挂为上下文'))),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再管理它的上下文文件。'),
    h('h2', null, '上下文列表 ', h('span', null, contexts.length)),
    !contexts.length && h('p', { className: 'jd-muted' }, '当前文书还没有上下文文件。'),
    contexts.map((r) => h('article', { className: 'jd-change', key: r.id },
      h('div', { className: 'jd-change-meta' }, h('strong', null, r.filename || r.context_document_id), h('span', null, '双边可读')),
      h('p', { className: 'jd-muted' }, '上下文文书 ' + r.context_document_id + (r.file_type ? ' · ' + r.file_type : '')),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onRemove(r) }, '移除关系')))))
}

export function renderPreviewPanel({ busy, hasCurrent, form, onForm, preview, onGenerate, onCancel }) {
  const statusLabel = { ready: '已生成', running: '生成中', cancelled: '已取消', empty: '无可摘要文本', error: '生成失败', NOT_RUN: '未运行（无模型）', none: '尚未生成' }
  return h('section', { className: 'jd-stage', 'aria-label': 'AI 预览摘要' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, 'AI 预览摘要'),
      h('p', { className: 'jd-muted' }, '手动对本文书生成 AI 摘要（3-5 条要点）；生成中可取消；摘要由模型生成，不作为事实认定或法律判断依据；换版本后旧摘要不复用。'),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: form.model, disabled: busy || !hasCurrent, placeholder: '模型 id（AI 设置中的模型）', 'aria-label': '摘要模型 id', onChange: (e) => onForm({ ...form, model: e.target.value }) }),
        h('button', { type: 'button', disabled: busy || !hasCurrent || preview.status === 'running', onClick: onGenerate }, '生成摘要'),
        preview.status === 'running' && h('button', { type: 'button', disabled: busy, onClick: onCancel }, '取消生成'))),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再生成摘要。'),
    preview.status && h('p', { className: 'jd-muted', role: 'status' }, '状态：' + (statusLabel[preview.status] || preview.status) + (preview.cached ? '（当前版本缓存）' : '') + (preview.revision !== undefined ? ' · 版本 r' + preview.revision : '') + (preview.model_id ? ' · 模型 ' + preview.model_id : '') + (preview.reason ? ' · ' + preview.reason : '')),
    (preview.status === 'ready' || preview.status === 'running') && h('div', null, h('p', { className: 'jd-muted' }, 'AI 生成·非事实认定'), (preview.summary || []).map((line, i) => h('p', { key: i, className: 'jd-muted' }, '- ' + line))))
}

export function renderSourceDocumentPanel({ busy, form, onForm, result, verification, onLoad, onVerify }) {
  const isLdh = form.id.trim().startsWith('ldh:')
  return h('section', { className: 'jd-stage', 'aria-label': '供应商来源文档' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '供应商来源文档（ldh:）'),
      h('p', { className: 'jd-muted' }, '对 ldh: 前缀的供应商源文档按 id 读取详情：纯文本投影即时读取，供应商正文不落库；引文核验 exact/fuzzy 分列标示，仅辅助校对，不构成法律效力判断。'),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: form.id, disabled: busy, placeholder: 'ldh:连接器:长度:供应商:长度:文档ID', 'aria-label': '源文档 id', style: { width: 300 }, onChange: (e) => onForm({ ...form, id: e.target.value }) }),
        h('button', { type: 'button', disabled: busy || !isLdh, onClick: onLoad }, '读取详情'),
        result && h('button', { type: 'button', disabled: busy, onClick: onLoad }, '重新读取'))),
    form.id.trim() !== '' && !isLdh && h('p', { className: 'jd-muted' }, '只支持 ldh: 前缀的供应商源文档 id。'),
    result && h('div', null,
      h('p', { className: 'jd-muted' }, result.title + (result.type ? ' · ' + result.type : '') + ' · 引文核验方式：' + (result.quote_verification || 'exact') + (result.provider ? ' · 供应商 ' + result.provider : '')),
      Array.isArray(result.actions) && result.actions.some((a) => a.url) && h('p', { className: 'jd-muted' }, '官方链接：' + result.actions.filter((a) => a.url).map((a) => a.url).join('、')),
      h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto' } }, (result.subdocuments || []).map((it) => it.text).join('\n')),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: form.quote, disabled: busy, placeholder: '要核验的引文（原句或近似句）', 'aria-label': '待核验引文', style: { width: 300 }, onChange: (e) => onForm({ ...form, quote: e.target.value }) }),
        h('button', { type: 'button', disabled: busy || form.quote.trim() === '', onClick: onVerify }, '核验引文')),
      verification && h('p', { className: 'jd-muted' }, '核验结果（exact/fuzzy 分列）：exact ' + (verification.exact ? '✓ 原文命中' : '✗ 未命中') + ' · fuzzy ' + (verification.fuzzy ? '✓ 近似命中' : '✗ 未命中') + ' · ' + (verification.matched ? '通过当前校对规则' : '未通过当前校对规则'))))
}

export function DocsStats({ documents }) {
  const [stats, show] = useState()
  useEffect(() => {
    let active = true
    api('documents/stats').then((r) => { if (active) show(r) }, (e) => { if (active) show({ error: e.message }) })
    return () => { active = false }
  }, [documents])
  if (!stats) return null
  if (stats.error) return h('div', { role: 'alert' }, '统计不可用 · ' + stats.error)
  return h('div', { className: 'jd-muted', 'aria-label': '文书统计' }, '文书 ' + stats.total + ' 份 · 今日新增 ' + stats.today + Object.entries(stats.byKind).map(([k, n]) => ' · ' + (k || '未分类') + ' ' + n).join('') + ' · 审批：未提供')
}

const HIST_EVENTS = { created: '创建', updated: '更新', renamed: '改标题', trashed: '移入回收站', restored: '从回收站恢复', version_named: '版本改名', comment_add: '新增评论', comment_reply: '回复评论', comment_remove: '删除评论', comment_resolve: '变更解决状态' }
const HIST_SOURCES = { imported: '上传', proposed: '助手建议', suggested: '助手建议', pending: '助手建议', accepted: '接受', rejected: '拒绝', saved: '保存', copied: '复制', generated: '生成' }

function HistoryBody({ id, data, busy, preview, view, reply, to, audit, refresh, post, inspect, button }) {
  const line = (c) => h('p', { key: c.id }, c.deleted ? '原评论已删' : c.author + ' · ' + c.body, !c.deleted && button('删除评论', () => refresh(data.revision, () => post('remove', { commentId: c.id }))))
  return h('div', null,
    data.versions.map((v) => h('article', { className: 'jd-change', key: v.revision },
      h('strong', null, 'r' + v.revision + ' · ' + (v.displayName || v.title)),
      v.note && h('p', null, '保存说明 · ' + v.note),
      v.changes.length ? v.changes.map((c) => h('p', { key: c.id }, (HIST_SOURCES[c.status] || c.status) + ' · 操作 ' + c.id + (c.changeIds.length ? ' · 修订 ' + c.changeIds.join('、') : '') + (c.callId ? ' · 调用 ' + c.callId : '') + (c.reason ? ' · ' + c.reason : ''))) : h('p', null, v.source || '未记录修订操作'),
      v.versionId && h('form', { onSubmit: (e) => { e.preventDefault(); refresh(data.revision, () => api('versions/rename', { documentId: id, versionId: v.versionId, displayName: new FormData(e.currentTarget).get('name') })) } }, h('input', { name: 'name', required: true, maxLength: 120, defaultValue: v.displayName || '', 'aria-label': 'r' + v.revision + ' 显示名' }), h('button', { disabled: busy }, '改名')),
      button('打开原件', () => inspect(v.revision, false), !v.hasOriginal),
      button(v.hasOriginal ? '下载原件' : '无 DOCX 原件', () => inspect(v.revision, true), !v.hasOriginal),
      button('讨论 r' + v.revision, () => refresh(v.revision)))),
    preview && h('section', null, h('h4', null, '原件只读 · r' + preview.revision), preview.paragraphs.map((t, i) => h('p', { key: i }, t)), button('关闭原件', () => view(null))),
    h('h4', null, '版本讨论 · r' + data.revision + '（不写入 Word 批注）'),
    data.comments.map((c) => h('article', { key: c.id }, line(c), c.anchor_text && h('blockquote', null, (c.page ? '第 ' + c.page + ' 页 · ' : '') + (c.section || '') + ' ' + c.anchor_text + (c.located ? '' : ' · 未定位到当前段落')), c.replies.map(line), !c.deleted && !c.resolved && button('回复', () => to(c.id)), !c.deleted && button(c.resolved ? '已解决 · 重开' : '解决', () => refresh(data.revision, () => post('resolve', { commentId: c.id, resolved: !c.resolved }))))),
    h('form', { key: data.revision + ':' + (reply || 'root'), onSubmit: (e) => { e.preventDefault(); const f = e.currentTarget, vals = Object.fromEntries(new FormData(f)); refresh(data.revision, async () => { await post(reply ? 'reply' : 'add', { ...vals, commentId: reply }); f.reset() }) } }, !reply && h('input', { name: 'anchor_text', placeholder: '引用原文（可选）', maxLength: 4000 }), h('textarea', { name: 'body', required: true, maxLength: 10000, 'aria-label': '评论正文' }), h('button', { disabled: busy }, reply ? '提交回复' : '发表评论'), reply && button('取消回复', () => to(null))),
    h('h4', null, '本件活动'),
    data.events.map((e) => h('p', { key: e.id }, new Date(e.acted_at).toLocaleString() + ' · ' + (HIST_EVENTS[e.action] || e.action) + ' · ' + (e.actor === 'system' ? '系统记录' : e.actor))),
    audit && h('div', null, h('h4', null, '审计日志（按当前文书过滤）'), audit.error ? h('p', { role: 'alert' }, '审计日志不可用 · ' + audit.error) : audit.length ? audit.map((e) => h('p', { key: e.id }, new Date(e.createdAt).toLocaleString() + ' · ' + e.kind + ' · ' + e.id)) : h('p', { className: 'jd-muted' }, '暂无审计记录')))
}

export function DocumentHistory({ id }) {
  const [data, show] = useState(), [busy, setBusy] = useState(false), [error, report] = useState(''), [preview, view] = useState(), [reply, to] = useState(null), [audit, setAudit] = useState(null)
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [])
  useEffect(() => {
    let active = true
    api('shelf/audit-events?subject=' + encodeURIComponent(id) + '&limit=20').then((r) => { if (active) setAudit(r.events || []) }, (e) => { if (active) setAudit({ error: e.message }) })
    return () => { active = false }
  }, [id])
  const run = async (fn) => {
    const token = ++request.current; setBusy(true); report('')
    try { await fn(() => token === request.current) } catch (e) { if (token === request.current) report(e.message) } finally { if (token === request.current) setBusy(false) }
  }
  const get = (q) => api('documents/history?' + new URLSearchParams({ documentId: id, ...q }))
  const refresh = (revision, action) => run(async (live) => { if (action) await action(); const res = await get(revision ? { revision } : {}); if (live()) { show(res); to(null); view(null) } })
  const button = (title, fn, disabled = false) => h('button', { type: 'button', disabled: busy || disabled, onClick: fn }, title)
  const post = (action, params) => api('documents/comments', { documentId: id, revision: data.revision, action, ...params })
  const inspect = (revision, download) => run(async (live) => {
    const file = await get({ revision, ...(download ? { download: 1 } : { preview: 1 }) })
    if (!live()) return
    if (!download) { view(file); return }
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([fromBase64(file.contentBase64)], { type: MIME }))
    a.href = url; a.download = file.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  return h('details', { 'aria-label': '版本与评论', onToggle: (e) => { if (e.currentTarget.open && !data) refresh() } },
    h('summary', null, '版本、讨论与活动'), error && h('p', { role: 'alert' }, error), button('刷新历史', () => refresh(data?.revision)),
    data && h(HistoryBody, { id, data, busy, preview, view, reply, to, audit, refresh, post, inspect, button }))
}

const PDF_STATUS_LABELS = { skipped_small: '小于 1 MiB，保留原件', no_gain: '收益不足 5%，保留原件', failed_use_original: '压缩未完成，保留原件', compressed: '已压缩' }
async function encodePdfToolFiles(files) {
  const input = []
  for (const file of files) {
    if (file.size > 32 * 1024 * 1024) throw Error('单件请控制在 32 MiB 以内。')
    input.push({ name: file.name, content: toBase64(new Uint8Array(await file.arrayBuffer())) })
  }
  return input
}

function PdfToolsFieldset({ files, request, reset, move, setManual, secret, thread, setThread, signed, confirm, setConfirm, manual, pages, setPages, angle, setAngle, fields, values, change, page, setPage, setResult, box, setBox, text, setText, result, button }) {
  return h('fieldset', { disabled: !!request }, h('legend', null, '在本机生成副本，原件保持不变'),
    h('label', null, '选择 PDF 或图片', h('input', { type: 'file', multiple: true, accept: '.pdf,.jpg,.jpeg,.png,.tif,.tiff,.webp,.bmp', onChange: (e) => { reset(Array.from(e.target.files)); setManual(false); e.target.value = '' } })),
    h('ol', null, files.map((f, i) => h('li', { key: i }, f.name, i > 0 && h('button', { type: 'button', onClick: () => move(i, -1) }, '上移'), i < files.length - 1 && h('button', { type: 'button', onClick: () => move(i, 1) }, '下移')))),
    h('label', null, '本次口令', h('input', { ref: secret, type: 'password', autoComplete: 'off' })),
    h('label', null, '仅检测时可填线程 ID，授权该线程在 60 秒内解锁本件一次', h('input', { value: thread, onChange: (e) => setThread(e.target.value) })),
    signed && h('label', { role: 'alert' }, h('input', { type: 'checkbox', checked: confirm, onChange: (e) => setConfirm(e.target.checked) }), '检测到签名。修改会影响签名有效性，衍生副本未验证签名。确认本次修改'),
    h('div', { className: 'jd-actions' }, button('检测 PDF', 'inspect'), button('解锁副本', 'decrypt'), button('识别表单', 'form-inspect'), button('图片转 PDF' + (manual ? '（调整顺序）' : '（自然排序）'), 'images-to-pdf'), button('合并 PDF', 'merge'), button('压缩副本', 'compress')),
    h('label', null, '提取或旋转页码（逗号分隔）', h('input', { value: pages, onChange: (e) => setPages(e.target.value) })),
    button('提取所选页', 'split'), h('select', { 'aria-label': '顺时针角度', value: angle, onChange: (e) => setAngle(Number(e.target.value)) }, [90, 180, 270].map((a) => h('option', { key: a, value: a }, a + '°'))), button('旋转所选页', 'rotate'),
    fields.map((f, i) => h('p', { key: i }, h('label', null, f.field_id + ' · 第 ' + f.page + ' 页 · 控件 ' + f.widget + ' · ' + f.rect.join(', '),
      f.readOnly || f.value === undefined ? h('span', null, '不可修改') : f.type === 'text' ? h('input', { value: values[i] ?? f.value, onChange: (e) => change(i, e.target.value) })
        : h('select', { multiple: f.type === 'multi', value: values[i] ?? (f.type === 'multi' ? [].concat(f.value) : f.type === 'radio' ? '' : f.value), onChange: (e) => change(i, f.type === 'multi' ? Array.from(e.target.selectedOptions, (o) => o.value) : e.target.value || undefined) },
          f.type === 'radio' && h('option', { value: '' }, '不修改 · 当前 ' + f.value), [...f.options, ...(f.type === 'checkbox' ? ['Off'] : [])].map((v) => h('option', { key: v, value: v }, v)))),
      Object.hasOwn(values, i) && h('button', { type: 'button', onClick: () => change(i, undefined) }, '撤回此值'))),
    fields.length > 0 && button('填写所改控件', 'form-fill', !Object.keys(values).length),
    h('div', null, h('label', null, '预览页', h('input', { type: 'number', min: 1, value: page, onChange: (e) => { setPage(Number(e.target.value)); setResult() } })),
      h('label', null, '从左上角起的 x,y,宽,高（pt）', h('input', { value: box, onChange: (e) => { setBox(e.target.value); setResult() } })),
      h('label', null, '叠写文字（留空只预览）', h('input', { value: text, onChange: (e) => { setText(e.target.value); setResult() } })),
      button('预览校验图', 'preview'), button('确认叠写', 'overlay', !result?.previewId)))
}

export function PdfTools() {
  const [files, setFiles] = useState([]), [result, setResult] = useState(), [fields, setFields] = useState([]), [values, setValues] = useState({})
  const [request, setRequest] = useState(''), [error, setError] = useState(''), [signed, setSigned] = useState(false), [confirm, setConfirm] = useState(false)
  const [manual, setManual] = useState(false), [pages, setPages] = useState('1'), [angle, setAngle] = useState(90), [page, setPage] = useState(1)
  const [box, setBox] = useState('30,30,180,24'), [text, setText] = useState(''), [thread, setThread] = useState(''), [allowance, setAllowance] = useState('')
  const secret = useRef(null), live = useRef(true), active = useRef('')
  useEffect(() => { live.current = true; return () => { live.current = false; if (active.current) void api('pdf-tools/cancel', { requestId: active.current }).catch(() => console.warn('PDF stop unavailable')) } }, [])
  const reset = (next) => { setFiles(next); setResult(); setError(''); setValues({}); setFields([]); setConfirm(false); setSigned(false); setThread(''); if (secret.current) secret.current.value = '' }
  const move = (i, dir) => { const next = files.slice(); next.splice(i + dir, 0, next.splice(i, 1)[0]); reset(next); setManual(true) }
  async function run(op) {
    const requestId = crypto.randomUUID(); active.current = requestId; setRequest(requestId); setError('')
    const passwords = secret.current.value ? [secret.current.value] : []; secret.current.value = ''
    const options = { manualOrder: manual, confirmSignature: confirm }
    if (op === 'rotate' || op === 'split') { options.pages = pages.split(/[,，]/).map(Number); options.angle = angle }
    if (op === 'form-fill') options.changes = Object.entries(values).map(([i, v]) => ({ page: fields[i].page, widget: fields[i].widget, field_id: fields[i].field_id, value: v }))
    if (op === 'preview' || op === 'overlay') { options.page = page; if (text) options.boxes = [{ page, rect: box.split(/[,，]/).map(Number), text }] }
    const previewId = result?.previewId; setResult(); setConfirm(false)
    try {
      const input = await encodePdfToolFiles(files)
      if (!live.current || active.current !== requestId) return
      const value = await api('pdf-tools/' + op, { files: input, passwords, options, previewId, requestId, ...(op === 'inspect' && thread.trim() ? { threadId: thread.trim(), allowTool: true } : {}) })
      if (!live.current) return
      if (value.authorized) setAllowance(value.requestId); setResult(value); setSigned(!!value.signed)
      if (value.fields) { setFields(value.fields); setValues({}) }
    } catch (e) { if (e.message.includes('PDF_SIGNATURE_CONFIRM_REQUIRED')) setSigned(true); setError(e.message) }
    finally { active.current = ''; setRequest(''); setThread('') }
  }
  const button = (title, op, disabled = false) => h('button', { type: 'button', disabled: !files.length || disabled, onClick: () => run(op) }, title)
  const change = (index, value) => {
    const copy = { ...values }, f = fields[index]
    if (f.type === 'radio') for (const i in copy) if (fields[i].field_id === f.field_id) delete copy[i]
    if (value === undefined) delete copy[index]; else copy[index] = value
    setValues(copy)
  }
  return h('details', { 'aria-label': 'PDF 工具', style: { flexShrink: 0, minHeight: 32, maxHeight: '60vh', overflow: 'auto', marginBottom: 12 } }, h('summary', null, 'PDF 工具'),
    h(PdfToolsFieldset, { files, request, reset, move, setManual, secret, thread, setThread, signed, confirm, setConfirm, manual, pages, setPages, angle, setAngle, fields, values, change, page, setPage, setResult, box, setBox, text, setText, result, button }),
    allowance && h('button', { type: 'button', onClick: async () => { try { await api('pdf-tools/cancel', { requestId: allowance, revoke: true }); setAllowance(''); setResult() } catch (e) { setError(e.message) } } }, '撤销上次线程解锁授权'),
    request && h('button', { type: 'button', onClick: async () => { try { await api('pdf-tools/cancel', { requestId: request }) } catch (e) { setError(e.message) } } }, '停止 PDF 任务'),
    error && h('p', { role: 'alert' }, error),
    result && h('p', { role: 'status' }, '页数 ' + result.page_count + (result.locked ? ' · 锁定' : result.sourceEncrypted ? ' · 原件加密' : '') + (result.authorized ? ' · 已授权一次' : '') + (result.signatureStatus === 'modified_not_validated' ? ' · 修改后签名未经验证' : '') + (result.status ? ' · ' + (PDF_STATUS_LABELS[result.status] || result.status) : '')),
    result?.image && h('img', { alt: 'PDF 校验图', src: 'data:image/png;base64,' + result.image, style: { maxWidth: '100%' } }),
    result?.content && h('button', { type: 'button', onClick: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([fromBase64(result.content)], { type: PDF_MIME })); a.download = result.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000) } }, '下载 PDF 副本'))
}
