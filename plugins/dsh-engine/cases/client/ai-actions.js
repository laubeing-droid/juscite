// P03-W06（A1279）：AI 快捷动作面板族规则（纯函数，cases/documents 动作栏共用）。
// 交互规则参考 court-directory AssistantAccess 菜单分组 → 参数 → 结果预览 → 用户明确应用
// （仅语义参考，无源码复制）；结果先草稿/字段候选，冲突不覆稿，视觉未启用只禁用视觉项。
export const ASSISTANT_ACTION_GROUPS = [
  {
    id: 'analysis', label: '分析',
    actions: [
      { id: 'case_analyze', label: '案件要点分析', description: '只读分析本案已选材料；结果先预览，不自动写事实。', requiresModel: true, visual: false },
      { id: 'extract_facts', label: '提取要素与日期', description: '从当前源抽取实体/日期/金额字符串；识别只是候选。', requiresModel: true, visual: false },
      { id: 'draft_text', label: '草拟文书草稿', description: '产出候选草稿，用户核对后走现 owner CRUD/文书版本。', requiresModel: true, visual: false },
    ],
  },
  {
    id: 'edit', label: '建议与润色',
    actions: [
      { id: 'suggest_edits', label: '修改建议', description: '给出逐条建议（原文锚精确匹配，重复不猜）。', requiresModel: true, visual: false },
      { id: 'refine_text', label: '润色候选', description: '只产出候选草稿，不自动覆盖原件。', requiresModel: true, visual: false },
    ],
  },
  {
    id: 'vision', label: '视觉',
    actions: [
      { id: 'vision_inspect', label: '查看图片/扫描件', description: '仅当当前模型声明支持 image input 时启用。', requiresModel: true, visual: true },
    ],
  },
]

/** 按当前真实模型能力 + 当前源 ID/revision 生成可选菜单（视觉不可用只禁用该动作）。 */
export function assistantActionsFor({ modelCapabilities = {}, source = {}, revision } = {}) {
  const sourceId = typeof source.id === 'string' ? source.id.trim() : ''
  const sourceRevision = source.revision !== undefined ? Number(source.revision) : undefined
  const expectedRevision = revision !== undefined ? Number(revision) : sourceRevision
  const sourceReady = sourceId !== '' && Number.isSafeInteger(sourceRevision) && sourceRevision >= 1
    && (expectedRevision === undefined || expectedRevision === sourceRevision)
  const modelReady = modelCapabilities.modelConfigured !== false
  return ASSISTANT_ACTION_GROUPS.map(group => ({
    id: group.id, label: group.label,
    actions: group.actions.map(action => {
      const visionUnavailable = action.visual === true && modelCapabilities.vision !== true
      const disabledReason = !sourceReady ? (!sourceId ? '未选定来源对象（需源 ID 及版本）' : '来源版本已变化：请刷新后再选动作')
        : !modelReady ? '当前未配置可用模型'
          : visionUnavailable ? '当前模型不支持视觉（未启用图片输入）：仅本动作禁用，普通文本动作仍可运行'
            : ''
      return {
        ...action,
        sourceId, sourceRevision,
        disabled: disabledReason !== '',
        disabledReason,
        requiresConfirm: true,
        requiresSourceRevision: true,
      }
    }),
  }))
}

/** 参数 → adapter 输入：只带本次选定源 ID/版本 + 用户可改的参数 + 选区（若有）。 */
export function buildAssistantActionInput(actionId, { source = {}, params = {}, selection } = {}) {
  const action = ASSISTANT_ACTION_GROUPS.flatMap(group => group.actions).find(row => row.id === actionId)
  if (!action) throw new Error('未知 AI 动作：' + String(actionId))
  const sourceId = typeof source.id === 'string' ? source.id.trim() : ''
  const revision = Number(source.revision)
  if (!sourceId || !Number.isSafeInteger(revision) || revision < 1) throw new Error('该动作需要当前源 ID 与版本')
  return {
    actionId: action.id, actionLabel: action.label, kind: source.kind || 'unknown',
    source: { kind: source.kind || 'unknown', id: sourceId, revision, title: source.title || '' },
    params: params && typeof params === 'object' && !Array.isArray(params) ? { ...params } : {},
    ...(selection && typeof selection.text === 'string' && selection.text.trim() !== ''
      ? { selection: { text: selection.text, start: selection.start, end: selection.end } } : {}),
    expectedRevision: revision,
    previewOnly: true,
  }
}

/** 送到现 Pi 回合的提示词（同一 adapter 输入；要求只输出候选、不直接应用）。 */
export function buildAssistantActionPrompt(input) {
  return [
    '【AI 快捷动作·' + input.actionLabel + '】只产出候选结果供预览，不得直接写入或覆盖原件/案件事实。',
    '来源：' + JSON.stringify(input.source) + '（仅本次选定版本 r' + input.expectedRevision + '）',
    input.selection ? '选区：' + JSON.stringify(input.selection) : '',
    '参数（可改）：' + JSON.stringify(input.params),
    '结果先回预览卡，用户点「应用」后才调用现有 owner CRUD/Word 修订/现代 docs 版本；版本冲突必须拒绝覆稿。',
  ].filter(Boolean).join('\n')
}

/** AI 结果统一先为草稿/字段候选（不能把 raw AI 输出当已应用事实）。 */
export function assistantPreviewOf({ input, reply, candidateField, candidateText } = {}) {
  if (!input || !input.source) throw new Error('缺少动作输入')
  const parsed = reply && typeof reply === 'object' ? reply : {}
  const candidate = candidateField && typeof candidateField === 'object' && !Array.isArray(candidateField)
    ? candidateField
    : (parsed.candidate && typeof parsed.candidate === 'object' && !Array.isArray(parsed.candidate) ? parsed.candidate : null)
  return {
    status: 'draft', applied: false,
    actionId: input.actionId, kind: input.source.kind,
    sourceId: input.source.id, revision: input.expectedRevision,
    params: input.params,
    candidate,
    text: typeof candidateText === 'string' ? candidateText : (typeof parsed.text === 'string' ? parsed.text : ''),
    raw: reply ?? null,
    requiresExplicitApply: true,
  }
}

/** 应用闸：必须用户明确点击、来源匹配、版本未过期；冲突不覆稿。 */
export function canApplyAssistantPreview(preview, { userConfirmed = false, currentSource, currentRevision } = {}) {
  if (!preview || preview.status !== 'draft' || preview.applied === true) {
    return { ok: false, code: 'preview_required', error: '需要先有未应用的 AI 结果预览卡' }
  }
  if (userConfirmed !== true) return { ok: false, code: 'explicit_confirmation_required', error: '接受/应用必须由用户点击确认' }
  if (!currentSource || currentSource.id !== preview.sourceId) {
    return { ok: false, code: 'source_mismatch', error: '来源已切换：A 的旧回复不能应用到当前对象' }
  }
  if (Number(currentRevision) !== Number(preview.revision)) {
    return { ok: false, code: 'revision_conflict', error: '版本冲突：预览基于 r' + preview.revision + '，当前 r' + currentRevision + '；未覆盖当前稿' }
  }
  return { ok: true }
}
