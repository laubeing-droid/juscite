/**
 * Juscite workspace — 法规深研研究记录侧车（P05-W16 / A0308）。
 * 存储于 <dataDir>/workspace-data/legal-research/<runId>/。
 */
import { randomUUID } from 'node:crypto'
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { loadHistory } from './review-context.js'
import { nowIso, sha256Hex } from './lib/shared.js'
import {
  atomicJson, loadRecordFile as load,
  saveDeliveryCardPageImpl, readDeliveryCardPageImpl, readDeliveryCardPagesImpl,
  readMemoryCluesImpl, saveMemoryCluesImpl, setMemoryClueSwitchImpl, memoryClueSwitchStateImpl,
  appendSearchRecordImpl, listSearchRecordsImpl,
  saveRunManifest, readRunManifest, appendStepResult, readStepResult,
} from './research/rec-extras.js'

export { atomicJson, saveRunManifest, readRunManifest, appendStepResult, readStepResult }

export const RESEARCH_NOTE_SECTIONS = ['facts', 'issues', 'plan', 'findings', 'gaps']
export const RESEARCH_RECORD_PAGE_CHARS = 12000

function recordDirectory(root, id) {
  if (!root || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('研究记录标识无效')
  const directory = join(realpathSync(root), id)
  if (!existsSync(directory)) throw new Error(`研究记录不存在: ${id}`)
  if (lstatSync(directory).isSymbolicLink() || realpathSync(directory) !== directory) throw new Error('研究记录路径无效')
  return directory
}

function eventsOf(directory) {
  return readdirSync(directory)
    .filter((name) => /^event-[0-9a-f-]{36}\.json$/i.test(name))
    .map((name) => load(join(directory, name)))
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
}

function stripImageAttachments(event) {
  const strip = (value, depth = 0) => {
    if (depth > 6 || value === null || value === undefined) return value
    if (Array.isArray(value)) return value.map((item) => strip(item, depth + 1))
    if (typeof value === 'object') {
      const out = {}
      for (const [key, item] of Object.entries(value)) {
        out[key] = key === 'attachments' && Array.isArray(item)
          ? item.map((e) => ({ id: typeof e?.id === 'string' ? e.id : String(e?.attachmentId ?? '') }))
          : strip(item, depth + 1)
      }
      return out
    }
    return value
  }
  return { ...strip(event), input: strip(event.input), output: strip(event.output) }
}

function render(directory) {
  const header = load(join(directory, 'request.json'))
  const notes = load(join(directory, 'notes.json'))
  const evidence = eventsOf(directory)
  const history = readdirSync(directory).filter((n) => /^notes-\d+\.json$/u.test(n))
    .map((n) => load(join(directory, n))).sort((l, r) => l.revision - r.revision)
  if (!history.some((e) => e.revision === notes.revision)) history.push(notes)
  const labels = { facts: '已知及待明事实', issues: '研究争点', plan: '检索与取证计划', findings: '已核验发现及适用分析', gaps: '待核缺口与下一步' }
  return [
    '# Research 法规研究记录',
    `记录 ID：${header.id}\n笔记版本：${notes.revision}\n创建时间：${header.createdAt}`,
    `## 原始问题（不可改写）\n${header.request}`,
    ...RESEARCH_NOTE_SECTIONS.map((section) => {
      let prev = ''
      const entries = history.flatMap((entry) => {
        const content = entry.sections[section] || ''
        if (!content || content === prev) return []
        prev = content
        return [`### 记录版本 ${entry.revision}\n${content}`]
      })
      return `## ${labels[section]}\n${entries.length ? '以下按版本保留所有研究记录；新发现不会删除旧发现。存在冲突时必须明确更正并核验原文，不能把历史判断直接当作当前结论。\n' + entries.join('\n\n') : '尚未记录'}`
    }),
    '## 真实工具记录索引（程序保存，笔记不能替代原文）',
    ...evidence.map((e) => `- ${e.id}｜${e.at}｜${e.tool}｜参数：${JSON.stringify(e.input)}｜完整结果保存在对应事件中，可用 read_research_record 的 event_id 分页读取。`),
  ].join('\n\n')
}

function saveMarkdown(directory) {
  const file = join(directory, '研究记录.md')
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error('研究记录文件无效')
  const temporary = `${file}.${randomUUID()}.tmp`
  writeFileSync(temporary, render(directory), { encoding: 'utf8', flag: 'wx' })
  renameSync(temporary, file)
}

function makeQueue() {
  const map = new Map()
  return {
    map,
    enqueue(key, job) {
      const next = (map.get(key) ?? Promise.resolve()).then(job, job)
      map.set(key, next.finally(() => { if (map.get(key) === next) map.delete(key) }))
      return next
    },
  }
}

function ensureRecovered(root, runId) {
  const directory = recordDirectory(root, runId)
  const pendingPath = join(directory, 'pending-note.json')
  if (!existsSync(pendingPath)) return
  const pending = load(pendingPath)
  if (load(join(directory, 'notes.json')).revision > pending.expectedRevision) unlinkSync(pendingPath)
}

function createResearchRecordImpl(root, request, caseId = '') {
  mkdirSync(root, { recursive: true })
  const id = randomUUID()
  const directory = join(root, id)
  mkdirSync(directory)
  atomicJson(join(directory, 'request.json'), { id, request, createdAt: nowIso(), ...(caseId ? { caseId } : {}) })
  atomicJson(join(directory, 'notes.json'), { revision: 0, sections: {} })
  saveMarkdown(directory)
  return { id, file: join(directory, '研究记录.md') }
}

function readConversationHistoryImpl(root, caseId, conversationId, rrId, thread) {
  const directory = recordDirectory(root, rrId)
  if (!caseId || thread.id !== conversationId || thread.caseId !== caseId || load(join(directory, 'request.json')).caseId !== caseId) {
    throw new Error('材料问答会话与案件不匹配')
  }
  const commits = new Map(eventsOf(directory).filter((e) => e.tool === 'material-answer' && e.output.caseId === caseId && e.output.threadId === conversationId).map((e) => [e.output.turnId, e]))
  const pairs = []
  for (const turn of thread.turns) {
    const entry = commits.get(turn.id)
    if (!entry || turn.threadId !== conversationId || turn.status !== 'completed' || turn.background) continue
    const user = turn.items.find((i) => i.kind === 'user_message' && !i.background)
    const assistant = turn.items.findLast((i) => i.kind === 'assistant_text')
    if (!user?.text || !assistant?.text) continue
    if (sha256Hex(user.text) !== entry.input.promptDigest || assistant.text !== entry.output.raw) {
      throw new Error('材料问答历史正文已变化，请新建会话')
    }
    pairs.push({ turnId: turn.id, user: entry.input.question, assistant: entry.output.answer, sources: entry.output.sources })
  }
  return loadHistory(caseId, conversationId, pairs)
}

function appendResearchEventImpl(root, runId, event) {
  const directory = recordDirectory(root, runId)
  const eventId = randomUUID()
  const cleaned = stripImageAttachments({ tool: String(event?.tool ?? ''), input: event?.input ?? null, output: event?.output ?? null })
  const outputText = typeof cleaned.output === 'string' ? cleaned.output : JSON.stringify(cleaned.output ?? null)
  atomicJson(join(directory, `event-${eventId}.json`), {
    id: eventId, eventId, version: 1, timestamp: Date.now(), turnId: event.turnId, isError: event.isError === true,
    at: nowIso(), tool: cleaned.tool, input: cleaned.input, output: cleaned.output,
    raw: JSON.stringify({ tool: cleaned.tool, input: cleaned.input, output: outputText }),
  })
  saveMarkdown(directory)
  return eventId
}

function listResearchEventsImpl(root, runId, { offset = 0, limit = 50 } = {}) {
  ensureRecovered(root, runId)
  const all = eventsOf(recordDirectory(root, runId))
  const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const count = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 50
  return {
    items: all.slice(start, start + count),
    next_offset: start + count < all.length ? start + count : null,
    total_chars: all.reduce((sum, event) => sum + JSON.stringify(event).length, 0),
    total: all.length,
  }
}

function readResearchRecordImpl(root, id, eventId, offset = 0, maxChars = RESEARCH_RECORD_PAGE_CHARS) {
  ensureRecovered(root, id)
  const directory = recordDirectory(root, id)
  const notes = load(join(directory, 'notes.json'))
  let text
  if (eventId) {
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) throw new Error('工具记录标识无效')
    const event = load(join(directory, `event-${eventId}.json`))
    text = `工具：${event.tool}\n参数：${JSON.stringify(event.input)}\n完整返回：\n${typeof event.output === 'string' ? event.output : JSON.stringify(event.output)}`
  } else {
    text = render(directory)
  }
  const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const count = Number.isFinite(maxChars) ? Math.max(1, Math.min(RESEARCH_RECORD_PAGE_CHARS, Math.floor(maxChars))) : RESEARCH_RECORD_PAGE_CHARS
  const end = Math.min(text.length, start + count)
  return {
    record_id: id, revision: notes.revision, ...(eventId ? { event_id: eventId } : {}),
    text: text.slice(start, end), offset: start, next_offset: end < text.length ? end : null, total_chars: text.length,
  }
}

function updateResearchNoteSectionImpl(root, id, section, content, expectedRevision) {
  if (!RESEARCH_NOTE_SECTIONS.includes(section) || typeof content !== 'string' || !content.trim() || content.length > 40000) {
    throw new Error('研究笔记章节或内容无效')
  }
  const directory = recordDirectory(root, id)
  const lock = join(directory, 'notes.lock')
  let descriptor
  try { descriptor = openSync(lock, 'wx') } catch { throw new Error('研究记录正在更新，请重新读取后重试') }
  try {
    const notes = load(join(directory, 'notes.json'))
    if (notes.revision !== expectedRevision) throw new Error(`研究记录版本已变化，请读取版本 ${notes.revision} 后更新，不能覆盖新内容`)
    notes.sections[section] = content
    notes.revision++
    atomicJson(join(directory, `notes-${notes.revision}.json`), notes)
    atomicJson(join(directory, 'notes.json'), notes)
    saveMarkdown(directory)
    return { revision: notes.revision }
  } finally {
    closeSync(descriptor)
    unlinkSync(lock)
  }
}

function appendNoteRevisionImpl(ctx, runId, note, expectedRevision) {
  return ctx.writers.enqueue(runId, async () => {
    const directory = recordDirectory(ctx.root, runId)
    const section = RESEARCH_NOTE_SECTIONS.includes(note?.section) ? note.section : 'findings'
    const content = typeof note?.content === 'string' ? note.content : String(note?.content ?? '')
    if (!content.trim() || content.length > 40000) throw new Error('研究笔记章节或内容无效')
    const pendingPath = join(directory, 'pending-note.json')
    atomicJson(pendingPath, { expectedRevision: Number(expectedRevision), section, content, at: nowIso() })
    try {
      const notes = load(join(directory, 'notes.json'))
      if (notes.revision !== Number(expectedRevision)) return { code: 'record_changed', revision: notes.revision }
      notes.sections[section] = content
      notes.revision++
      atomicJson(join(directory, `notes-${notes.revision}.json`), notes)
      atomicJson(join(directory, 'notes.json'), notes)
      saveMarkdown(directory)
      if (typeof ctx.patchResearchNotes === 'function') {
        await ctx.patchResearchNotes(load(join(directory, 'request.json')).caseId ?? '', content)
      }
      unlinkSync(pendingPath)
      return { code: 'ok', revision: notes.revision }
    } catch (error) {
      if (error instanceof Error && /版本已变化/.test(error.message)) {
        return { code: 'record_changed', revision: load(join(directory, 'notes.json')).revision }
      }
      throw error
    }
  })
}

export function createResearchRecordStore({ dataDir, patchResearchNotes } = {}) {
  const root = join(dataDir, 'workspace-data', 'legal-research')
  const writers = makeQueue()
  const deliveryWriters = makeQueue()
  const ctx = { root, patchResearchNotes, writers, enqueueDelivery: (k, j) => deliveryWriters.enqueue(k, j) }
  return {
    createResearchRecord: (request, caseId = '') => createResearchRecordImpl(root, request, caseId),
    reopenResearchRecord(id, request) {
      const directory = recordDirectory(root, id)
      ensureRecovered(root, id)
      if (load(join(directory, 'request.json')).request !== request) throw new Error('研究记录与原任务不一致，无法继续')
      return { id, file: join(directory, '研究记录.md'), events: eventsOf(directory) }
    },
    readConversationHistory: (caseId, cid, rrId, thread) => readConversationHistoryImpl(root, caseId, cid, rrId, thread),
    appendReviewRecord({ rrId, node, input, ...result }) { return appendResearchEventImpl(root, rrId, { tool: `law-review/${node}`, input, output: result }) },
    recordToolEvent(runId, event) {
      try { return { eventId: appendResearchEventImpl(root, runId, event), status: 'persisted' } }
      catch (error) { return { status: 'unpersisted', reason: error.code || 'event_write_failed' } }
    },
    readToolEvents(runId, after = 0, limit = 50) {
      const rows = eventsOf(recordDirectory(root, runId))
      if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('分页范围无效')
      const next_offset = after + limit < rows.length ? after + limit : null
      return { items: rows.slice(after, after + limit), next_offset, total: rows.length, complete: after === 0 && next_offset === null }
    },
    appendResearchEvent: (runId, event) => appendResearchEventImpl(root, runId, event),
    listResearchEvents: (runId, opts) => listResearchEventsImpl(root, runId, opts),
    readResearchRecord: (id, eventId, offset, maxChars) => readResearchRecordImpl(root, id, eventId, offset, maxChars),
    updateResearchNoteSection: (id, sec, content, rev) => updateResearchNoteSectionImpl(root, id, sec, content, rev),
    appendNoteRevision: (runId, note, rev) => appendNoteRevisionImpl(ctx, runId, note, rev),
    saveResearchReport: (id, report) => atomicJson(join(recordDirectory(root, id), 'report.json'), { report, savedAt: nowIso(), semanticAcceptance: 'requires_separate_review' }),
    readReport(id) { const f = join(recordDirectory(root, id), 'report.json'); return existsSync(f) ? load(f) : null },
    readRequest: (id) => load(join(recordDirectory(root, id), 'request.json')),
    saveDeliveryCardPage: (jobId, opts) => saveDeliveryCardPageImpl(ctx, jobId, opts),
    readDeliveryCardPage: (jobId, page) => readDeliveryCardPageImpl(root, jobId, page),
    readDeliveryCardPages: (jobId) => readDeliveryCardPagesImpl(root, jobId),
    readMemoryClues: (caseId) => readMemoryCluesImpl(root, caseId),
    saveMemoryClues: (caseId, clues) => saveMemoryCluesImpl(root, caseId, clues),
    setMemoryClueSwitch: (caseId, opts) => setMemoryClueSwitchImpl(root, caseId, opts),
    memoryClueSwitchState: (caseId, cid) => memoryClueSwitchStateImpl(root, caseId, cid),
    readMemoryClueSwitch: (caseId, cid = '') => memoryClueSwitchStateImpl(root, caseId, cid).enabled === true,
    appendSearchRecord: (rec) => appendSearchRecordImpl(root, rec),
    listSearchRecords: (limit) => listSearchRecordsImpl(root, limit),
    async dispose() { await Promise.allSettled([...writers.map.values(), ...deliveryWriters.map.values()]) },
  }
}
