/**
 * P05-W81（A0723）：法律调研报告结构完整性判定与受控续写（至多 5 次）。
 *
 * 复用来源：upstream/upstream-doc-tools/legal-research-workflow.mjs（upstream-doc-tools，PolyForm-Noncommercial-1.0.0）
 * 固定红线：
 *   - 四段标题 + 300 字仅算结构完整（structureComplete），绝不自动标来源/法律已核（sourcesAssessed 恒 false）
 *   - PKU/元典名称 + 160 字符不证明拿到正文，绝不抑制官方检索或引文核验
 *   - 续写至多 5 轮，仍缺节返回 partial 并保已得全文；取消/新要求立即结束后续轮
 *   - 无真实案例时如实保留缺口，不为凑齐章节编造案例
 *   - 生成阶段 toolPolicy: 'none'，不在此偷偷调用付费外部查询
 */

import {
  REPORT_SECTION_DEFS,
  isPublishedLegalResearchPlan,
  isCompleteLegalResearchReport,
  hasCompleteLegalResearchReport,
  legalResearchStageInstruction,
} from './upstream/upstream-doc-tools/legal-research-workflow.mjs'

export const MAX_CONTINUE_ROUNDS = 5

/**
 * 评估调研报告结构完整性（结构缺口与来源待核严格分列）。
 * 接受纯文本字符串或 `{ content, text, items, turnId, verificationStatus, sources }` 对象。
 */
export function assessReportCompleteness(doc) {
  const isObj = doc && typeof doc === 'object'
  const text = typeof doc === 'string'
    ? doc
    : String(isObj ? (doc.content ?? doc.text ?? '') : '')
  const normalized = text.replace(/\r/g, '').trim()
  const charCount = normalized.length
  const planOnly = isPublishedLegalResearchPlan(normalized) && !isCompleteLegalResearchReport(normalized)

  const presentSections = []
  const missingSections = []
  for (const def of REPORT_SECTION_DEFS) {
    if (def.pattern.test(normalized)) presentSections.push(def.key)
    else missingSections.push({ key: def.key, label: def.label, reason: 'missing_heading' })
  }

  const structureByItems = isObj && Array.isArray(doc.items) && doc.turnId
    ? hasCompleteLegalResearchReport(doc.items, doc.turnId, normalized)
    : false
  const structureComplete = isCompleteLegalResearchReport(normalized) || structureByItems

  const gaps = []
  if (planOnly) gaps.push({ kind: 'plan_only', label: '仅有调研规划，尚未产出正式报告' })
  if (charCount < 300) gaps.push({ kind: 'too_short', label: `正文不足 300 字（当前 ${charCount} 字）` })
  for (const sec of missingSections) {
    gaps.push({ kind: 'missing_section', section: sec.key, label: `缺少章节：${sec.label}` })
  }

  // 严格不采用 vendor 名称+160 字符抑制官方检索或引文核验
  const hasVendorNameHint = /(?:pkulaw|北大法宝|yuandian|元典)/i.test(normalized)
  const verificationStatus = isObj && doc.verificationStatus === 'failed'
    ? 'verification_failed'
    : 'unverified'
  const sourceScope = {
    sourcesAssessed: false,
    verificationStatus,
    officialVerificationSuppressed: false,
    vendorNameHintOnly: hasVendorNameHint,
    ...(hasVendorNameHint ? { note: '仅出现数据库名称或短摘录不证明已取得官方/案例正文，官方检索与引文核验不被抑制。' } : {}),
  }

  // 若无真实案例正文标记，明确留缺口，禁止编造
  const casesSection = presentSections.includes('cases')
  const noCaseDeclared = /暂无相关案例|未检索到相关案例|无可用案例|待补案例/.test(normalized)
  if (!casesSection || noCaseDeclared) {
    gaps.push({ kind: 'case_gap', section: 'cases', label: '缺少经核验的真实案例（不得为凑齐章节编造）' })
  }

  const structureState = structureComplete ? 'complete' : (planOnly ? 'plan_only' : 'partial')
  return {
    structureComplete,
    structureState,
    sourcesAssessed: false,
    verificationStatus,
    readable: charCount > 0,
    exportable: charCount > 0,
    officialVerificationSuppressed: false,
    charCount,
    presentSections,
    missingSections,
    gaps,
    sourceScope,
    panels: {
      structure: {
        status: structureState,
        matchedCount: presentSections.length,
        requiredCount: 4,
        charCount,
        missing: missingSections.map((s) => s.label),
      },
      sources: {
        status: verificationStatus,
        sourcesAssessed: false,
        officialVerificationSuppressed: false,
        message: verificationStatus === 'verification_failed'
          ? '核验未通过；草稿仍可阅读与导出，不得标为已核。'
          : '标题齐全不等于来源与现行法已核；须逐项人工核验原文与效力。',
      },
    },
  }
}

/**
 * 创建调研报告受控续写服务（绑定 docs shelf 状态读写与 Pi 受控生成回调）。
 */
export function createResearchReportService({
  pi = null,
  docsRead = null,
  docsWrite = null,
  stateStore = null,
  maxRoundsDefault = MAX_CONTINUE_ROUNDS,
} = {}) {
  const memStates = new Map()

  const readState = (docId) => {
    if (stateStore && typeof stateStore.getResearchReportState === 'function') {
      return stateStore.getResearchReportState(docId)
    }
    return memStates.get(docId) || null
  }

  const writeState = (docId, patch) => {
    const prev = readState(docId) || {
      docId,
      structureState: 'partial',
      continueCount: 0,
      sourceScope: { sourcesAssessed: false, officialVerificationSuppressed: false },
    }
    const next = {
      docId,
      structureState: patch.structureState ?? prev.structureState,
      continueCount: Math.min(MAX_CONTINUE_ROUNDS, Math.max(0, Number(patch.continueCount ?? prev.continueCount))),
      sourceScope: {
        ...(patch.sourceScope ?? prev.sourceScope),
        sourcesAssessed: false,
        officialVerificationSuppressed: false,
      },
    }
    if (stateStore && typeof stateStore.saveResearchReportState === 'function') {
      return stateStore.saveResearchReportState(next)
    }
    memStates.set(docId, next)
    return next
  }

  const getStatus = (docId, docOverride = null) => {
    const id = String(docId || '').trim()
    if (!id) throw Object.assign(new Error('docId is required'), { code: 'validation_error', status: 400 })
    const doc = docOverride ?? (typeof docsRead === 'function' ? docsRead(id) : null)
    const content = typeof doc === 'string' ? doc : String(doc?.content ?? '')
    const assessment = assessReportCompleteness(doc || '')
    const stored = readState(id) || {
      docId: id,
      structureState: assessment.structureState,
      continueCount: 0,
      sourceScope: assessment.sourceScope,
    }
    return {
      ok: true,
      docId: id,
      structureState: stored.structureState,
      continueCount: stored.continueCount,
      remainingRounds: Math.max(0, MAX_CONTINUE_ROUNDS - stored.continueCount),
      maxRounds: MAX_CONTINUE_ROUNDS,
      sourceScope: { ...assessment.sourceScope, sourcesAssessed: false },
      assessment,
      contentChars: content.length,
    }
  }

  /**
   * 受控续写：缺节时用户启动续写，至多 5 轮；仍缺返回 partial 并保已得全文；
   * signal 取消或出现新要求立即结束后续轮；生成阶段强制 toolPolicy: 'none'。
   */
  const continueReport = async (docId, {
    maxRounds = maxRoundsDefault,
    signal = null,
    hasNewUserRequest = null,
    content: initialContent = undefined,
    piRun = pi,
  } = {}) => {
    const id = String(docId || '').trim()
    if (!id) throw Object.assign(new Error('docId is required'), { code: 'validation_error', status: 400 })
    const cap = Math.min(MAX_CONTINUE_ROUNDS, Math.max(1, Number(maxRounds || MAX_CONTINUE_ROUNDS)))

    let content = initialContent
    if (content === undefined) {
      const existing = typeof docsRead === 'function' ? docsRead(id) : null
      content = typeof existing === 'string' ? existing : String(existing?.content ?? '')
    }
    let state = readState(id) || { docId: id, structureState: 'partial', continueCount: 0, sourceScope: { sourcesAssessed: false } }
    let assessment = assessReportCompleteness(content)
    const roundsExecuted = []
    let stoppedReason = ''

    const saveDraft = async (nextContent, nextAssessment) => {
      if (typeof docsWrite === 'function') {
        await docsWrite({ docId: id, content: nextContent, structureState: nextAssessment.structureState })
      }
      state = writeState(id, {
        structureState: nextAssessment.structureState,
        continueCount: state.continueCount,
        sourceScope: nextAssessment.sourceScope,
      })
    }

    if (assessment.structureComplete) {
      state = writeState(id, {
        structureState: 'complete',
        continueCount: state.continueCount,
        sourceScope: assessment.sourceScope,
      })
      return {
        ok: true,
        docId: id,
        status: 'complete',
        stoppedReason: 'structure_complete',
        content,
        continueCount: state.continueCount,
        remainingRounds: Math.max(0, MAX_CONTINUE_ROUNDS - state.continueCount),
        roundsExecuted,
        assessment,
      }
    }

    while (!assessment.structureComplete && state.continueCount < MAX_CONTINUE_ROUNDS && roundsExecuted.length < cap) {
      if (signal?.aborted) {
        stoppedReason = 'cancelled'
        break
      }
      if (typeof hasNewUserRequest === 'function' && hasNewUserRequest()) {
        stoppedReason = 'new_user_request'
        break
      }
      if (typeof piRun !== 'function') {
        throw Object.assign(new Error('研究报告续写模型通道未配置'), {
          code: 'research_model_unconfigured',
          stoppedReason: 'model_unavailable',
          status: 503,
          docsStatus: 503,
        })
      }

      const roundNo = state.continueCount + 1
      const instruction = [
        legalResearchStageInstruction({
          planPublished: isPublishedLegalResearchPlan(content),
          reportComplete: false,
        }),
        `当前缺失章节：${assessment.missingSections.map((s) => s.label).join('、') || '正文不足 300 字'}`,
        '仅补足结构缺口；若无真实检索案例，须如实写明“暂无可用案例（待补核）”，严禁编造案号/裁判内容。',
      ].join('\n')

      let reply = ''
      try {
        const res = await piRun({
          docId: id,
          round: roundNo,
          content,
          instruction,
          toolPolicy: 'none',
          signal,
        })
        reply = typeof res === 'string' ? res : String(res?.text ?? res?.content ?? '')
      } catch (err) {
        if (Number(err?.status || err?.docsStatus) === 503 || err?.code === 'research_model_unconfigured') {
          throw Object.assign(new Error(err?.message || '研究报告续写模型通道未配置'), {
            code: 'research_model_unconfigured',
            stoppedReason: 'model_unavailable',
            status: 503,
            docsStatus: 503,
          })
        }
        state = writeState(id, {
          structureState: 'partial',
          continueCount: roundNo,
          sourceScope: assessment.sourceScope,
        })
        roundsExecuted.push({ round: roundNo, ok: false, error: err?.message || String(err) })
        await saveDraft(content, assessment)
        stoppedReason = signal?.aborted ? 'cancelled' : 'round_failed'
        break
      }

      if (reply.trim()) {
        content = content.trim() ? `${content.trim()}\n\n${reply.trim()}` : reply.trim()
      }
      assessment = assessReportCompleteness(content)
      state = writeState(id, {
        structureState: assessment.structureState,
        continueCount: roundNo,
        sourceScope: assessment.sourceScope,
      })
      roundsExecuted.push({
        round: roundNo,
        ok: true,
        structureState: assessment.structureState,
        appendedChars: reply.trim().length,
      })
      await saveDraft(content, assessment)

      if (signal?.aborted) {
        stoppedReason = 'cancelled'
        break
      }
      if (typeof hasNewUserRequest === 'function' && hasNewUserRequest()) {
        stoppedReason = 'new_user_request'
        break
      }
    }

    if (!stoppedReason) {
      stoppedReason = assessment.structureComplete
        ? 'structure_complete'
        : (state.continueCount >= MAX_CONTINUE_ROUNDS ? 'max_rounds_reached' : 'round_cap_reached')
    }

    return {
      ok: true,
      docId: id,
      status: assessment.structureComplete ? 'complete' : 'partial',
      stoppedReason,
      content,
      continueCount: state.continueCount,
      remainingRounds: Math.max(0, MAX_CONTINUE_ROUNDS - state.continueCount),
      roundsExecuted,
      assessment,
      sourcesAssessed: false,
    }
  }

  return {
    MAX_CONTINUE_ROUNDS,
    assessReportCompleteness,
    getStatus,
    continueReport,
  }
}
