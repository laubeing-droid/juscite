import { h } from './client-core.js'

export function renderLanguageControl({ value = 'adapt', onChange, preview = null, disabled = false, busy = false } = {}) {
  const presets = [['zh-Hans', '中文'], ['zh-Hant', '繁中'], ['en', '英文'], ['adapt', '原文（adapt）']]
  const isPreset = presets.some(([key]) => key === value)
  return h('section', { className: 'jd-stage', 'aria-label': '输出语言' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '输出语言（outputLanguage）'),
      h('p', { className: 'jd-muted' }, '常用标签或 BCP47 高级输入；规范 tag 由后端 Intl 校验存储，非法/特殊/私用 tag 具名拒绝不冒英文兜底；模型生成需人工核对，原值（value_original/原文 refs/IDs）可回看且绝不翻译。'),
      h('div', { className: 'jd-actions' },
        h('select', { value: isPreset ? value : '', disabled: disabled || busy || typeof onChange !== 'function', 'aria-label': '输出语言常用选项', onChange: (e) => e.target.value !== '' && onChange(e.target.value) },
          presets.map(([k, l]) => h('option', { key: k, value: k }, l)), !isPreset && h('option', { value: '' }, '高级 BCP47 标签')),
        h('input', { type: 'text', value, disabled: disabled || busy, 'aria-label': '输出语言 BCP47 高级输入', placeholder: 'BCP47 标签（如 zh-Hant、pt-BR、adapt）', onChange: (e) => typeof onChange === 'function' && onChange(e.target.value) }))),
    preview && preview.ok === true && h('p', { className: 'jd-muted', role: 'status' }, '规范 tag：' + preview.tag + ' · 指令预览：' + String(preview.instruction || '').slice(0, 120)),
    preview && preview.ok === false && h('p', { className: 'jd-error', role: 'alert' }, '具名拒绝：' + (preview.error || '无效输出语言')))
}

export function renderElementPanel({ busy = false, types = [], catalog = null, selectedMbid = '', onSelect, result = null, draft = null, notice = '', onLoad, onGenerate, onDownload } = {}) {
  const typeList = Array.isArray(types) && types.length > 0 ? types : (catalog && Array.isArray(catalog.types) ? catalog.types : [])
  const selected = typeList.find((it) => (it.mbid || it.id) === selectedMbid) || typeList[0] || {}
  const layoutLabel = selected.actual_layout_label || selected.actualLayoutLabel || (selected.has_dedicated_word_template ? '专用要素式 Word 模板' : (selected.id ? '通用要素表（非官方专用模板）' : (selected.layout || '要素式原件（按来源类型）')))
  const sourceLabel = selected.source_kind === 'necessary_custom_content' ? '自定义通用底稿（不冒称全国/地方统一官表）' : (selected.layout || selected.source_kind || '来源待核')
  const missing = result && Array.isArray(result.missing_required) ? result.missing_required : []
  const canGenerate = result && result.can_generate === true && missing.length === 0
  return h('section', { className: 'jd-stage', 'aria-label': '要素模板' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '要素模板（62 类要素式目录）'),
      h('p', { className: 'jd-muted' }, '按 62 类要素目录选案由，从材料抽取要素逐项复核后用要素模板出稿；缺必填可存草稿并标缺项，完整出稿前 API 与按钮均拒绝；原件只读，Word 版式走现模板库/docxtpl worker。'),
      h('div', { className: 'jd-actions' },
        h('select', { value: selectedMbid || (selected.mbid || selected.id || ''), disabled: busy, 'aria-label': '要素文书类型', onChange: (e) => typeof onSelect === 'function' && onSelect(e.target.value) },
          typeList.map((it) => h('option', { key: it.mbid || it.id, value: it.mbid || it.id }, (it.name || '') + ' · ' + (it.mbid || it.id) + (it.quality_level === 'refined' ? ' · 精校' : '')))),
        typeof onLoad === 'function' && h('button', { type: 'button', disabled: busy, onClick: () => onLoad(selectedMbid || (selected.mbid || selected.id || '')) }, '读取模板要素'),
        typeof onDownload === 'function' && h('button', { type: 'button', disabled: busy || !selectedMbid, onClick: () => onDownload(selectedMbid || selected.id) }, '重下'))),
    h('p', { className: 'jd-muted' }, '来源：' + sourceLabel + ' · 实际版式：' + layoutLabel + (selected.schema_derived ? ' · 字段 schema 由原件要素推导（非预制专用 schema）' : '') + (selected.has_official_template === false ? ' · 未冒称官方专用模板' : '')),
    notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    result && h('div', null,
      h('p', { className: 'jd-muted' }, '抽取草稿：' + (result.title || result.document_type || selected.name || '') + ' · 模板 ' + (result.template_id || '') + '@' + (result.template_version || '') + (result.can_save_draft ? ' · 可存草稿' : '') + ' · 待复核字段 ' + ((result.fields || []).filter((f) => f.needs_review).length)),
      missing.length > 0 ? h('p', { className: 'jd-error', role: 'alert' }, '缺必填项（' + missing.length + '）：' + missing.join('、') + '；草稿可存，完整出稿被拒；不以空字符串假齐。') : h('p', { className: 'jd-muted' }, '必填要素齐全，可完整出稿。'),
      (result.fields || []).map((f) => h('article', { className: 'jd-change', key: f.key },
        h('div', { className: 'jd-change-meta' }, h('strong', null, f.label || f.key), h('span', null, f.required ? '必填' : '选填')),
        h('p', null, f.value || '（缺项，待核）'),
        h('p', { className: 'jd-muted' }, '原文依据：' + (f.evidence || '无') + ' · 证据状态 ' + (f.evidence_status || 'missing') + ' · confidence ' + f.confidence + '（模型自评分，非证据正确率）' + (f.needs_review ? ' · 待核' : ''))))),
    h('div', { className: 'jd-actions' }, typeof onGenerate === 'function' && h('button', { type: 'button', disabled: busy || !canGenerate, title: missing.length ? '缺必填字段，完整出稿被拒' : '', onClick: () => onGenerate(selectedMbid || selected.id) }, '完整出稿'), draft && h('p', { className: 'jd-muted' }, '草稿：' + (draft.id || draft.draftId || '') + ' · ' + (draft.status || 'draft'))))
}

export function renderStagingPanel({ busy = false, staging = null, fields = [], missing = [], confirmations = {}, notice = '', onStage, onFieldChange, onConfirm, onCancel } = {}) {
  const fieldList = Array.isArray(fields) && fields.length > 0 ? fields : (staging && Array.isArray(staging.fields) ? staging.fields : [])
  const missingList = Array.isArray(missing) && missing.length > 0 ? missing : (staging && Array.isArray(staging.missing) ? staging.missing : [])
  const confirmedCount = fieldList.filter((f) => confirmations[f.key] && String(confirmations[f.key].value ?? f.value ?? '').trim() !== '').length
  return h('section', { className: 'jd-stage', 'aria-label': '要素预填' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '要素预填（AI 候选 → 律师逐字段确认）'),
      h('p', { className: 'jd-muted' }, '模板字段 + 案件立场/已选材料摘要投影生成字段候选（带来源 ID/版本/页/原文）；律师逐字段确认后才写入生成请求；未确认字段保持 missing，未确认不写正式文书。'),
      h('div', { className: 'jd-actions' },
        typeof onStage === 'function' && h('button', { type: 'button', disabled: busy, onClick: onStage }, '生成候选'),
        typeof onConfirm === 'function' && h('button', { type: 'button', disabled: busy || !staging || confirmedCount === 0, onClick: () => onConfirm(confirmations) }, '确认已选字段（' + confirmedCount + '/' + fieldList.length + '）'),
        typeof onCancel === 'function' && staging && h('button', { type: 'button', disabled: busy, onClick: onCancel }, '取消暂存'))),
    notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    staging && h('p', { className: 'jd-muted' }, '暂存 ' + (staging.id || staging.stagingId || '') + ' · 状态 ' + (staging.status || 'staged') + ' · 候选 ' + fieldList.filter((f) => f.status === 'candidate' || f.value).length + ' · missing ' + missingList.length),
    missingList.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '缺项（missing）：' + missingList.map((it) => it.label || it.key || it).join('、') + '；未确认字段不会写入正式文书。'),
    fieldList.map((f) => {
      const confirm = confirmations[f.key] || {}, value = confirm.value !== undefined ? confirm.value : (f.value || '')
      return h('article', { className: 'jd-change', key: f.key },
        h('div', { className: 'jd-change-meta' }, h('strong', null, f.label || f.key), h('span', null, (f.status || (f.value ? 'candidate' : 'missing')) + (f.required ? ' · 必填' : '') + (confirm.confirmed ? ' · 已确认' : ' · 未确认'))),
        h('p', { className: 'jd-muted' }, f.source ? ('来源：' + (f.source.id || '无 ID') + ' · r' + (f.source.revision ?? '?') + (f.source.page != null ? ' · 第 ' + f.source.page + ' 页' : '') + (f.source.quote ? ' · 原文「' + String(f.source.quote).slice(0, 60) + '」' : '')) : '无来源（缺项，不猜测姓名/金额/日期）'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value, disabled: busy, 'aria-label': (f.label || f.key) + ' 字段值', placeholder: f.label || f.key, onChange: (e) => typeof onFieldChange === 'function' && onFieldChange(f.key, { value: e.target.value, confirmed: true }) }),
          h('label', null, h('input', { type: 'checkbox', checked: !!confirm.confirmed, disabled: busy || String(value).trim() === '', onChange: (e) => typeof onFieldChange === 'function' && onFieldChange(f.key, { value, confirmed: e.target.checked }) }), ' 确认此字段'),
          confirm.confirmed && String(value).trim() === '' && h('span', { className: 'jd-error' }, '空字符串不算补齐')))
    }))
}

export function renderLitigationPanel({ busy = false, docType = 'complaint', goal = '', materials = [], selectedFids = [], confirmedParties = [], draft = null, citations = [], rejectedCitations = [], missing = [], retrieval = null, changes = [], notice = '', onDocTypeChange, onGoalChange, onToggleMaterial, onSelect, onGenerate, onRefine, onCancel, onCitationBack } = {}) {
  return h('section', { className: 'jd-stage', 'aria-label': '诉讼文书生成' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '诉讼文书生成（起诉/答辩）'), h('p', { className: 'jd-muted' }, '选择文书类型、诉讼目标与双方材料后生成草稿；逐处引用回查证据（同名不同 FID 各自定位，跨案材料不能带入）；证明目的不冒成证据内容；缺事实标缺不编诉请。')),
    notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    h('div', { className: 'jd-cr-row' },
      h('label', null, '文书类型 ', h('select', { value: docType, disabled: busy, onChange: (e) => typeof onDocTypeChange === 'function' && onDocTypeChange(e.target.value) }, h('option', { value: 'complaint' }, '民事起诉状'), h('option', { value: 'answer' }, '民事答辩状'))),
      h('label', null, '诉讼目标 ', h('input', { type: 'text', value: goal, disabled: busy, placeholder: '如：追讨本金与逾期利息（待核实处标缺）', onChange: (e) => typeof onGoalChange === 'function' && onGoalChange(e.target.value) }))),
    h('div', { className: 'jd-cr-row' }, h('strong', null, '我方当事人：'), confirmedParties.length ? h('span', null, confirmedParties.map((r) => r.name + (r.role ? '（' + r.role + '）' : '（角色待核）')).join('、')) : h('span', { className: 'jd-error' }, '请明确我方当事人——不从附件猜受托方')),
    h('div', { className: 'jd-actions' }, h('p', { className: 'jd-muted' }, '双方材料（按 FID/revision 冻结选中范围）：')),
    materials.map((m) => h('label', { className: 'jd-cr-row', key: m.fid + ':' + m.revision }, h('input', { type: 'checkbox', checked: selectedFids.includes(m.fid), disabled: busy, onChange: () => typeof onToggleMaterial === 'function' && onToggleMaterial(m) }), h('span', null, (m.side === 'opposing' ? '对方' : '我方') + ' · ' + m.name + ' · FID ' + m.fid + ' @ r' + m.revision + (m.page ? ' · 第' + m.page + '页' : '')))),
    h('div', { className: 'jd-actions' },
      typeof onSelect === 'function' && h('button', { type: 'button', disabled: busy || !selectedFids.length, onClick: onSelect }, '保存选择（' + selectedFids.length + ' 件材料）'),
      typeof onGenerate === 'function' && h('button', { type: 'button', disabled: busy || !selectedFids.length, onClick: onGenerate }, busy ? '生成中…' : '生成草稿'),
      typeof onCancel === 'function' && busy && h('button', { type: 'button', onClick: onCancel }, '取消生成')),
    draft && h('div', { className: 'jd-actions' }, typeof onRefine === 'function' && h('button', { type: 'button', disabled: busy, onClick: onRefine }, '按指令精炼'), h('p', { className: 'jd-muted' }, '草稿 ' + (draft.draftId || '') + ' · 轮次 ' + (draft.round ?? 0) + ' · 状态 ' + (draft.status || ''))),
    retrieval && h('p', { className: 'jd-muted' }, '检索面：' + (retrieval.mode || 'fts') + (retrieval.warning ? '（' + retrieval.warning + '）' : '（FTS 关键词检索；语义索引未就绪时如实显示，不伪称语义）')),
    missing.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '缺事实（待核，不编案情/诉请）：' + missing.join('、')),
    rejectedCitations.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '拒采纳引用（不在选中范围）：' + rejectedCitations.map((r) => r.evidence_item_id).join('、')),
    citations.map((r, i) => h('article', { className: 'jd-change', key: (r.evidence_item_id || 'c') + ':' + i },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '引用 [证据#' + (r.evidence_item_id || '') + ']'), h('span', null, (r.pages && r.pages.length ? '第 ' + r.pages.join('/') + ' 页' : '页码待核') + ' · ' + (r.verified === true ? '回读命中' : r.verified === false ? '回读未命中（拒采）' : '未回读'))),
      h('p', null, '原文「' + String(r.quote || '').slice(0, 80) + '」'), h('p', { className: 'jd-muted' }, '证明目的（律师主张）：' + String(r.purpose || '未填') + ' · 用于：' + String(r.used_in || '')),
      h('div', { className: 'jd-actions' }, typeof onCitationBack === 'function' && h('button', { type: 'button', disabled: busy || !r.blockId, onClick: () => onCitationBack(r) }, '回读上下文')))),
    changes.length > 0 && h('p', { className: 'jd-muted' }, '原件实时变更：' + changes.map((r) => (r.label || r.blockId || '') + (r.decision ? '（' + r.decision + '）' : '（待接受/拒绝）')).join('；')))
}

export function renderSpecializedPanel({ busy = false, kind = 'authorization', mode = 'single', matters = '', preserveAmount = '', clueText = '', clients = [], result = null, notice = '', onKindChange, onModeChange, onMattersChange, onPreserveAmountChange, onClueTextChange, onBuild } = {}) {
  const kindLabels = { authorization: '授权委托材料', preservation: '财产保全材料', supplementary: '补充协议' }
  return h('section', { className: 'jd-stage', 'aria-label': '专用材料成包' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '专用材料一键成包'), h('p', { className: 'jd-muted' }, '授权/保全/补充协议三类；律师确认代理权限、当事人、财产线索与请求后调用；缺项标 partial 不整套假成功；授权权限空白阻止外发；不自动决定冻结额或送达；不代签章。')),
    notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    h('div', { className: 'jd-cr-row' },
      h('label', null, '材料类型 ', h('select', { value: kind, disabled: busy, onChange: (e) => typeof onKindChange === 'function' && onKindChange(e.target.value) }, Object.entries(kindLabels).map(([v, l]) => h('option', { value: v, key: v }, l))),
        kind === 'authorization' && h('span', null, ' · 授权选择 ', h('select', { value: mode, disabled: busy, onChange: (e) => typeof onModeChange === 'function' && onModeChange(e.target.value) }, h('option', { value: 'single' }, '单份（逐委托人）'), h('option', { value: 'combined' }, '联合（多委托人合并一份）'))))),
    kind === 'authorization' && h('div', { className: 'jd-cr-row' }, h('label', null, '授权权限（代理事项，空白不外发） ', h('input', { type: 'text', value: matters, disabled: busy, placeholder: '如：一般授权/特别授权（列明权限）', onChange: (e) => typeof onMattersChange === 'function' && onMattersChange(e.target.value) }))),
    kind === 'preservation' && h('div', { className: 'jd-cr-row' }, h('label', null, '保全金额（律师确认，不自动决定冻结额） ', h('input', { type: 'text', value: preserveAmount, disabled: busy, placeholder: '如：人民币 100,000 元及利息', onChange: (e) => typeof onPreserveAmountChange === 'function' && onPreserveAmountChange(e.target.value) })), h('label', null, '财产线索（逐被申请人） ', h('input', { type: 'text', value: clueText, disabled: busy, placeholder: '如：张三：名下房产一处（沪不动产证号…）', onChange: (e) => typeof onClueTextChange === 'function' && onClueTextChange(e.target.value) }))),
    clients.length > 0 && h('p', { className: 'jd-muted' }, '当事人：' + clients.map((r) => r.name + (r.type === 'legal' ? '（法人）' : '（自然人）')).join('、')),
    h('div', { className: 'jd-actions' }, typeof onBuild === 'function' && h('button', { type: 'button', disabled: busy, onClick: onBuild }, busy ? '成包中…' : '生成专用材料包')),
    result && h('div', null,
      h('p', { className: result.status === 'complete' ? 'jd-muted' : 'jd-error', role: 'status' }, '包 ' + (result.packageId || '') + ' · 类型 ' + (result.kind || '') + ' · 状态 ' + (result.status || '') + (result.externalSendBlocked ? ' · 授权权限空白，已阻止外发' : '')),
      result.missing && result.missing.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '缺件清单（逐人列明，同名不覆盖）：' + result.missing.join('；')),
      (result.files || []).map((r) => h('div', { className: 'jd-cr-row', key: r.filename }, h('span', null, (r.label || '') + ' · ' + (r.filename || '') + (r.documentId ? ' · doc ' + r.documentId + ' @ r' + r.revision : '') + (r.status === 'failed' ? ' · 失败：' + (r.error || '') : ''))))))
}

export function renderStanceConfirmPanel({ busy, hasCurrent, current, stance, onStanceChange, onStanceConfirm } = {}) {
  const locked = stance && stance.locked === true
  const fields = [['partyId', '立场当事人'], ['role', '角色'], ['purpose', '审查目的'], ['type', '合同类型'], ['riskScale', '风险尺度']]
  return h('section', { className: 'jd-stage', 'aria-label': '首轮立场确认', 'data-stance-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '首轮立场确认'), h('p', { className: 'jd-muted' }, '五项一次问全并锁 revision；已有立场直接采用，再审同版不再追问；角色与实际当事人分开，空/多候选保持待确认。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再确认立场。'),
    hasCurrent && locked && h('div', { 'data-stance-locked': '1' }, h('p', { className: 'jd-muted', role: 'status' }, '已有立场（不再追问）：' + fields.map(([k, l]) => l + '=' + (stance[k] || '（待确认）')).join(' · ') + ' · 已锁 r' + stance.revision)),
    hasCurrent && h('div', null, h('p', { className: 'jd-muted' }, '将锁定：' + (current.title || '') + ' @ r' + current.revision),
      h('div', { className: 'jd-actions' }, fields.map(([key, label]) => h('label', { key }, label + ' ', key === 'riskScale'
        ? h('select', { value: (stance && stance[key]) || '均衡', disabled: busy, 'aria-label': label, onChange: (e) => onStanceChange(current.id, { [key]: e.target.value }) }, ['严格', '均衡', '快速'].map((v) => h('option', { value: v, key: v }, v)))
        : h('input', { value: (stance && stance[key]) || '', disabled: busy, placeholder: '待确认（不代选）', 'aria-label': label, style: { width: 140 }, onChange: (e) => onStanceChange(current.id, { [key]: e.target.value }) })))),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-stance-confirm': '1', onClick: () => onStanceConfirm(current.id) }, '确认立场（锁本版）'))))
}

export function renderDeliverySetPanel({ busy, hasCurrent, current, delivery, selectedCount, onExport, onRedux, redux } = {}) {
  const cards = [['redline', '红线'], ['clean', '清洁'], ['memo', '意见书']]
  const failures = (delivery?.items ?? []).filter((r) => r.status === 'rejected' || r.status === 'not-found')
  return h('section', { className: 'jd-stage', 'aria-label': '交付三卡', 'data-delivery-set-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '交付三卡（红线/清洁/意见书）'), h('p', { className: 'jd-muted' }, '三套产物出自同一 sourceRevision 与同一选定改动集；既有他人未决修订不被隐式接受（只导已选定条目）；一修改失败三卡同列该失败。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再导出成套交付。'),
    hasCurrent && h('div', null,
      h('p', { className: 'jd-muted', 'data-delivery-basis': '1' }, '同源：' + (current.title || '') + ' @ r' + current.revision + ' · 选定改动 ' + (delivery?.items?.length ?? selectedCount) + ' 条' + (delivery ? ' · job ' + (delivery.id || '') : '')),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-delivery-export': '1', onClick: onExport }, busy ? '导出中…' : '导出三套产物'), h('button', { type: 'button', disabled: busy, 'data-redux-run': '1', onClick: onRedux }, '运行红线归约（deal-redux）')),
      delivery && h('div', { className: 'jd-actions' }, cards.map(([key, label]) => {
        const file = (delivery.files ?? []).find((r) => r.kind === key)
        return h('article', { key, className: 'jd-change', 'data-delivery-card': key, style: { minWidth: 180 } }, h('strong', null, label), h('p', { className: 'jd-muted' }, file ? file.filename + ' · ' + file.size + 'B' : (delivery.sets ?? []).includes(key) ? '未产出（见失败列）' : '未选'), failures.length > 0 && h('p', { className: 'jd-error', role: 'alert', 'data-delivery-failed': '1' }, '失败同列：' + failures.map((r) => r.reason || r.detail || r.id).join('；')))
      })),
      redux && h('div', { 'data-redux-table': '1' }, h('h3', null, '一页谈判立场表（deal-redux）'),
        h('p', { className: redux.table?.complete ? 'jd-muted' : 'jd-error', role: 'status', 'data-redux-arithmetic': '1' }, redux.table.arithmetic + (redux.table.complete ? '（全量）' : '（unaccounted≠0 不发全量页）')),
        h('table', { style: { fontSize: 12, borderCollapse: 'collapse', width: '100%' } },
          h('thead', null, h('tr', null, ['position', '改动', '条款', '数', '若接受', 'response'].map((l) => h('th', { key: l, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)' } }, l)))),
          h('tbody', null, (redux.table.rows ?? []).map((r) => h('tr', { key: r.position }, h('td', null, r.position + ' ' + r.title), h('td', null, r.whatChanges.slice(0, 80)), h('td', null, (r.clauseRefs ?? []).join('、')), h('td', null, String(r.editCount)), h('td', null, r.effectIfAccepted), h('td', { 'data-redux-response': '1' }, r.response))))),
        h('p', { className: 'jd-muted' }, '尾注：' + redux.table.tail.cosmeticAndMechanical + ' · 批注未复现 ' + redux.table.tail.commentsNotReproduced + ' 条 · ' + redux.table.tail.authorsAndDateRange))))
}

export function renderMemoView({ busy, hasCurrent, current, memo, onJump } = {}) {
  return h('section', { className: 'jd-stage', 'aria-label': '审查意见书', 'data-memo-view': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '审查意见书（MemoView）'), h('p', { className: 'jd-muted' }, '长理由完整展示；锚点跳回正文；无锚 flag 序号不可点；源版本改动后旧 memo 标来源版。')),
    !memo && h('p', { className: 'jd-muted' }, '尚未生成意见书——在交付三卡导出成套产物后在此查看。'),
    memo && h('div', null,
      hasCurrent && memo.meta?.sourceRevision !== undefined && Number(memo.meta.sourceRevision) < Number(current?.revision ?? 0) && h('p', { className: 'jd-error', role: 'status', 'data-memo-stale': '1' }, '来源版提示：本意见书出自 r' + memo.meta.sourceRevision + '，当前文书已到 r' + current.revision + '（旧 memo 标来源版，跳转前请核对条款仍在）'),
      memo.meta?.stale && h('p', { className: 'jd-error', role: 'status', 'data-memo-stale-meta': '1' }, '来源版提示：' + memo.meta.stale),
      memo.memoDocx && h('p', { className: 'jd-muted' }, '意见书 DOCX 已登记：doc ' + memo.memoDocx.documentId + ' @ r' + memo.memoDocx.revision),
      (memo.groups ?? []).length === 0 && h('p', { className: 'jd-muted' }, '本轮无红线修改且无 flags：意见书为空（纯增量）。'),
      (memo.groups ?? []).map((g) => h('div', { key: g.key }, h('h3', null, g.title + ' (' + g.items.length + ')'), g.items.map((it) => h('div', { key: it.footnote, className: 'jd-change' },
        h('div', { className: 'jd-change-meta' }, h('span', null, '[' + it.footnote + '] ' + it.clauseName + (it.sectionReference ? '（' + it.sectionReference + '）' : '')),
          it.locate?.anchor ? h('button', { type: 'button', 'data-memo-anchor': it.locate.anchor, disabled: busy, onClick: () => onJump(it.locate.anchor, it.locate.text) }, '跳回正文') : h('span', { className: 'jd-muted', 'data-memo-noanchor': '1' }, '无锚序号（不可点）')),
        h('p', null, it.takeaway), it.reason && it.reason !== it.takeaway && h('p', { className: 'jd-muted', 'data-memo-reason': '1' }, '理由：' + it.reason),
        it.risk && h('p', { className: 'jd-muted' }, '风险：' + it.risk), it.suggestion && h('p', { className: 'jd-muted' }, '建议：' + it.suggestion),
        h('p', { className: 'jd-muted' }, '人工决定：' + (it.decision === 'accepted' ? '接受' : it.decision === 'rejected' ? '否决' : '待决') + (it.verification ? ' · 来源核验：' + it.verification : '')))))),
      h('details', null, h('summary', null, '意见书全文（Markdown）'), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, memo.memo ?? ''))))
}

export function renderVerifyReportView({ busy, hasCurrent, report, onRun } = {}) {
  const statusLabel = { pass: '通过', fail: '未通过', blocked: '阻断', 'not-applicable': '不适用' }
  return h('section', { className: 'jd-stage', 'aria-label': '交付前核查', 'data-verify-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '交付前核查（六闸）'), h('p', { className: 'jd-muted' }, '引用绑定/数字绑定/渲染就绪/红线定位/保密外发/占位符清查；报告逐项列已核范围与缺件；匹配成功不自动宣称法律有效。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再跑核查。'),
    hasCurrent && h('div', null, h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-verify-run': '1', onClick: onRun }, busy ? '核查中…' : '运行六闸核查')),
      report && h('div', { 'data-verify-report': '1' },
        h('p', { className: report.status === 'PASS' ? 'jd-muted' : 'jd-error', role: 'status', 'data-verify-status': report.status }, '总状态 ' + report.status + ' · 产物 ' + (report.deliverable?.documentId ?? '') + ' @ r' + (report.deliverable?.revision ?? '') + ' · 源 ' + (report.source?.documentId ?? '') + ' @ r' + (report.source?.revision ?? '')),
        Object.values(report.gates ?? {}).map((g) => h('div', { key: g.id, className: 'jd-change', 'data-verify-gate': g.id },
          h('div', { className: 'jd-change-meta' }, h('strong', null, g.id), h('span', { className: g.status === 'pass' ? 'jd-decision-accepted' : g.status === 'fail' || g.status === 'blocked' ? 'jd-decision-rejected' : 'jd-decision-pending' }, statusLabel[g.status] ?? g.status)),
          h('p', { className: 'jd-muted' }, g.summary), (g.findings ?? []).map((r, i) => h('p', { key: i, className: 'jd-error' }, '- ' + (r.detail ?? r.description))))))))
}

export function renderInsightPanel({ busy, hasCurrent, insights, onGenerate, onConfirmTask } = {}) {
  const items = insights?.items ?? [], levelLabel = { high: '高', medium: '中', low: '低' }
  return h('section', { className: 'jd-stage', 'aria-label': '文档快览', 'data-insight-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '文档快览（注意项）'), h('p', { className: 'jd-muted' }, '全文上限 15000 字符、注意项 2–5 条，超限显式标截取范围；快览不是全文审查（全文审查走合同审查流水线）。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再生成快览。'),
    hasCurrent && h('div', null, h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-insight-generate': '1', onClick: onGenerate }, busy ? '快览生成中…' : '生成本版快览')),
      insights?.quickSight?.truncated && h('p', { className: 'jd-error', role: 'status', 'data-quick-sight-range': '1' }, 'quick-sight 截取范围：' + insights.quickSight.range + '（共 ' + insights.quickSight.totalChars + ' 字符），范围之外未读'),
      insights?.note && h('p', { className: 'jd-notice', role: 'status', 'data-insight-note': '1' }, insights.note),
      items.map((r) => h('div', { key: r.id, className: 'jd-change', 'data-insight-level': r.level, 'data-insight-id': r.id },
        h('div', { className: 'jd-change-meta' }, h('span', null, (levelLabel[r.level] ?? r.level) + ' · ' + r.category + (r.location ? ' · ' + r.location : '')),
          r.analyzed !== 'yes' && h('span', { className: 'jd-error' }, '未分析'),
          r.confirmed ? h('span', { className: 'jd-muted', 'data-insight-confirmed': '1' }, '已确认为待办' + (r.linkedTaskId ? '（task ' + r.linkedTaskId + '）' : '')) : (r.level === 'high' || r.level === 'medium') && r.analyzed === 'yes' ? h('button', { type: 'button', disabled: busy, 'data-insight-confirm': '1', onClick: () => onConfirmTask(r) }, '确认为待办') : null),
        h('p', null, r.summary)))))
}
