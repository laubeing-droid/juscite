/**
 * Yuanbao DSH tool registrations (P12-W81 / A1049).
 *
 * Adapted from hermes-labs-plugins @ 9ab596a4bf468598147b2545653811f64414abce
 * Original path: yuanbao/tools.py (MIT)
 *
 * Registers the exact 5 tools via `defineTool`:
 *   - Read-only: `yb_query_group_info`, `yb_query_group_members`, `yb_search_sticker`
 *   - On-request: `yb_send_dm`, `yb_send_sticker`
 *
 * Authorization invariant:
 *   Every execution resolves the bound `{ accountId, peer }` strictly from `exec.threadId`
 *   via `service.resolveYuanbaoBinding(threadId)`. Arbitrary model-supplied `group_code` or
 *   `chat_id` differing from the bound target is refused with `channel_scope_denied`.
 *   `yb_send_sticker` refuses empty sticker params (no random sending).
 *   `yb_send_dm` returns per-item results and overall `ok` | `partial` | `failed`.
 */

export const YUANBAO_TOOL_NAMES = Object.freeze([
  'yb_query_group_info',
  'yb_query_group_members',
  'yb_search_sticker',
  'yb_send_dm',
  'yb_send_sticker',
])

function requireBinding(service, exec, targetGroupOrChat = '') {
  const threadId = typeof exec?.threadId === 'string' ? exec.threadId.trim() : ''
  if (!threadId) {
    throw new Error('channel_thread_required: Yuanbao 工具须绑定当前会话 threadId')
  }
  const binding = typeof service?.resolveYuanbaoBinding === 'function'
    ? service.resolveYuanbaoBinding(threadId)
    : null
  if (!binding || !binding.accountId || !binding.peer) {
    throw new Error('channel_scope_denied: 当前会话未绑定已启用的元宝账号')
  }
  if (targetGroupOrChat && String(targetGroupOrChat).trim() !== String(binding.peer).trim()) {
    throw new Error(`channel_scope_denied: 目标 ${targetGroupOrChat} 与当前会话绑定 ${binding.peer} 不一致`)
  }
  return binding
}

export function registerYuanbaoTools(ctx, { service, defineTool }) {
  const reg = (spec) => ctx.tools.register(defineTool(spec))

  reg({
    name: 'yb_query_group_info',
    description: '查询当前会话绑定元宝群的基本信息（只读；仅限当前会话已绑定群号）。',
    parameters: {
      group_code: { type: 'string', description: '群号（须与当前会话绑定一致）。' },
    },
    async execute(args, exec) {
      const binding = requireBinding(service, exec, args?.group_code || '')
      if (typeof service?.yuanbaoQueryGroupInfo !== 'function') {
        return { ok: false, status: 'unavailable', error: 'yuanbao_worker_unavailable' }
      }
      return service.yuanbaoQueryGroupInfo(binding, exec?.signal)
    },
    presentCall: () => ({ card: 'generic', title: '查询元宝群信息', kind: 'read' }),
  })

  reg({
    name: 'yb_query_group_members',
    description: '分页查询当前会话绑定元宝群成员（find / list_bots / list_all；按 next_offset/is_complete 逐页取，不以首页冒充全群）。',
    parameters: {
      group_code: { type: 'string', description: '群号（须与当前会话绑定一致）。' },
      mode: { type: 'string', description: 'list_all | list_bots | find，默认 list_all。' },
      query: { type: 'string', description: 'find 模式下的昵称关键词。' },
    },
    async execute(args, exec) {
      const binding = requireBinding(service, exec, args?.group_code || '')
      if (typeof service?.yuanbaoQueryGroupMembers !== 'function') {
        return { ok: false, status: 'unavailable', error: 'yuanbao_worker_unavailable' }
      }
      return service.yuanbaoQueryGroupMembers(binding, {
        mode: args?.mode || 'list_all',
        query: args?.query || '',
      }, exec?.signal)
    },
    presentCall: () => ({ card: 'generic', title: '查询元宝群成员', kind: 'read' }),
  })

  reg({
    name: 'yb_search_sticker',
    description: '检索元宝内置贴纸（TIMFaceElem）目录，返回 candidate sticker_id 与名称（只读）。',
    parameters: {
      query: { type: 'string', description: '关键词（中英文）；空字符串按表顺序返回前 N 条。' },
      limit: { type: 'integer', description: '返回上限（默认 10，最大 50）。' },
    },
    async execute(args, exec) {
      // Search is local catalogue read; still require active thread context.
      if (!exec?.threadId) throw new Error('channel_thread_required')
      const limit = Math.max(1, Math.min(50, Number(args?.limit) || 10))
      if (typeof service?.yuanbaoSearchStickers === 'function') {
        return service.yuanbaoSearchStickers(String(args?.query ?? ''), limit)
      }
      return { ok: false, status: 'unavailable', error: 'yuanbao_sticker_unavailable' }
    },
    presentCall: () => ({ card: 'generic', title: '检索元宝贴纸', kind: 'read' }),
  })

  reg({
    name: 'yb_send_dm',
    description: '向当前会话授权目标发送元宝私聊文本或已选定成果（on-request；逐件返回状态，前件失败末件成功标 partial；重名成员须指定 user_id）。',
    approvalPolicy: 'on-request',
    parameters: {
      chat_id: { type: 'string', description: '目标群/会话标识（须与当前会话绑定一致）。' },
      user_id: { type: 'string', description: '明确的接收人 user_id。' },
      name: { type: 'string', description: '接收人昵称（重名返回 candidates，不猜测发送）。' },
      text: { type: 'string', description: '私聊文本内容（顺序分块，不静默截断）。' },
      items: { type: 'array', description: '可选待发成果数组（仅已选定 artifact）。' },
    },
    async execute(args, exec) {
      const binding = requireBinding(service, exec, args?.chat_id || '')
      if (typeof service?.yuanbaoSendDm !== 'function') {
        return { ok: false, status: 'unavailable', error: 'yuanbao_worker_unavailable', results: [] }
      }
      return service.yuanbaoSendDm(binding, args || {}, exec?.signal)
    },
    presentCall: () => ({ card: 'generic', title: '发送元宝私聊', kind: 'other' }),
  })

  reg({
    name: 'yb_send_sticker',
    description: '发送指定元宝贴纸（TIMFaceElem；on-request；必须指定 sticker 名称或 ID，空参数拒绝，不随机发送）。',
    approvalPolicy: 'on-request',
    parameters: {
      sticker: { type: 'string', required: true, description: '贴纸名称或数字 sticker_id（禁止留空）。' },
      chat_id: { type: 'string', description: '目标会话标识（须与当前会话绑定一致）。' },
      reply_to: { type: 'string', description: '可选引用消息 ID。' },
    },
    async execute(args, exec) {
      const binding = requireBinding(service, exec, args?.chat_id || '')
      const sticker = typeof args?.sticker === 'string' ? args.sticker.trim() : ''
      if (!sticker) {
        return { ok: false, status: 'failed', error: 'sticker_required_no_random' }
      }
      if (typeof service?.yuanbaoSendSticker !== 'function') {
        return { ok: false, status: 'unavailable', error: 'yuanbao_worker_unavailable' }
      }
      return service.yuanbaoSendSticker(binding, { sticker, replyTo: args?.reply_to }, exec?.signal)
    },
    presentCall: () => ({ card: 'generic', title: '发送元宝贴纸', kind: 'other' }),
  })
}
