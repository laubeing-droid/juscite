/**
 * Juscite workspace — 法规深研研究记录侧车（P05-W16 / A0308）。
 *
 * 来源登记：
 * - 来源仓库：juscite-channel-261205-v0.4.2（无许可文件，未授予复制权；照搬须自有授权）
 *   原文件：source/dist-electron/main.js 内 electron/legalResearchRecord.ts 编译段
 *   （原账登记 main.js:156502-157957, 157967-158094；record/events/notes/render 原语义）。
 * - 改了什么：原版事件文件 {id,at,tool,input,output} 之上新增 raw（完整原 JSON
 *   stringify，防 [object Object]）、图片附件只存 ID（stripImageAttachments）、
 *   listResearchEvents 字符分页（items/next_offset/total_chars）、
 *   appendNoteRevision（同 run 串行单写者 + pending 落盘 + 重启回读收尾 +
 *   record_changed 具名）、manifest 只引用现 rrId/threadId 不复制事实数据。
 *   createResearchRecord 增收 caseId（写进 request.json，仅作引用）。
 *
 * 存储：<dataDir>/workspace-data/legal-research/<runId>/ 下
 *   request.json / notes.json / notes-<n>.json / event-<eventId>.json /
 *   report.json / pending-note.json / 研究记录.md。
 * 事实/候选/原始问题的公共读面仍是 index.js 的 rr_ 面
 *（$DSH_HOME/data/juscite-research/<case>.json）；本文件只保存原始工具事件
 * 与笔记变更历史，并按调用方注入的 patchResearchNotes 投影笔记到 rr。
 */

import {loadHistory} from './review-context.js'
import {createHash, randomUUID} from 'node:crypto'
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

/** 原版笔记五节（electron/legalResearchRecord.ts RESEARCH_NOTE_SECTIONS 原样）。 */
export const RESEARCH_NOTE_SECTIONS = ['facts', 'issues', 'plan', 'findings', 'gaps']
/** 原版分页字符上限（LEGAL_RESEARCH_RECORD_PAGE_CHARS 原样）。 */
export const RESEARCH_RECORD_PAGE_CHARS = 12000

function recordDirectory(root, id) {
  if (!root || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('研究记录标识无效')
  const base = realpathSync(root)
  const directory = join(base, id)
  if (!existsSync(directory)) throw new Error(`研究记录不存在: ${id}`)
  if (lstatSync(directory).isSymbolicLink() || realpathSync(directory) !== directory) throw new Error('研究记录路径无效')
  return directory
}

function load(file) {
  if (lstatSync(file).isSymbolicLink()) throw new Error('研究记录文件无效')
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function atomicJson(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`
  writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx' })
  renameSync(temporary, file)
}

function eventsOf(directory) {
  return readdirSync(directory)
    .filter((name) => /^event-[0-9a-f-]{36}\.json$/i.test(name))
    .map((name) => load(join(directory, name)))
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
}

/** 图片附件只存 ID：深拷贝并把 attachments 内非 id 字段剥掉（A0308）。 */
function stripImageAttachments(event) {
  const strip = (value, depth = 0) => {
    if (depth > 6 || value === null || value === undefined) return value
    if (Array.isArray(value)) return value.map((item) => strip(item, depth + 1))
    if (typeof value === 'object') {
      const out = {}
      for (const [key, item] of Object.entries(value)) {
        if (key === 'attachments' && Array.isArray(item)) {
          out[key] = item.map((entry) => ({ id: typeof entry?.id === 'string' ? entry.id : String(entry?.attachmentId ?? '') }))
        } else {
          out[key] = strip(item, depth + 1)
        }
      }
      return out
    }
    return value
  }
  return { ...strip(event), input: strip(event.input), output: strip(event.output) }
}

/** 原版 render（目录 → 研究记录.md 文本）原样移植。 */
function render(directory) {
  const header = load(join(directory, 'request.json'))
  const notes = load(join(directory, 'notes.json'))
  const evidence = eventsOf(directory)
  const history = readdirSync(directory)
    .filter((name) => /^notes-\d+\.json$/u.test(name))
    .map((name) => load(join(directory, name)))
    .sort((left, right) => left.revision - right.revision)
  if (!history.some((entry) => entry.revision === notes.revision)) history.push(notes)
  const labels = { facts: '已知及待明事实', issues: '研究争点', plan: '检索与取证计划', findings: '已核验发现及适用分析', gaps: '待核缺口与下一步' }
  return [
    '# channel 法规研究记录',
    `记录 ID：${header.id}\n笔记版本：${notes.revision}\n创建时间：${header.createdAt}`,
    `## 原始问题（不可改写）\n${header.request}`,
    ...RESEARCH_NOTE_SECTIONS.map((section) => {
      let previous = ''
      const entries = history.flatMap((entry) => {
        const content = entry.sections[section] || ''
        if (!content || content === previous) return []
        previous = content
        return [`### 记录版本 ${entry.revision}\n${content}`]
      })
      return `## ${labels[section]}\n${entries.length ? '以下按版本保留所有研究记录；新发现不会删除旧发现。存在冲突时必须明确更正并核验原文，不能把历史判断直接当作当前结论。\n' + entries.join('\n\n') : '尚未记录'}`
    }),
    '## 真实工具记录索引（程序保存，笔记不能替代原文）',
    ...evidence.map((event) => `- ${event.id}｜${event.at}｜${event.tool}｜参数：${JSON.stringify(event.input)}｜完整结果保存在对应事件中，可用 read_research_record 的 event_id 分页读取。`),
  ].join('\n\n')
}

function saveMarkdown(directory) {
  const file = join(directory, '研究记录.md')
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error('研究记录文件无效')
  const temporary = `${file}.${randomUUID()}.tmp`
  writeFileSync(temporary, render(directory), { encoding: 'utf8', flag: 'wx' })
  renameSync(temporary, file)
}

/**
 * P05-W16 研究记录侧车工厂。patchResearchNotes 由 index.js 注入
 *（把笔记投影到现 rr 公共面），本文件不反向依赖 index.js。
 */
export function createResearchRecordStore({ dataDir, patchResearchNotes } = {}) {
  const root = join(dataDir, 'workspace-data', 'legal-research')
  /** 同 run 串行单写者：每 run 一个 Promise 链（并发互斥验收）。 */
  const writers = new Map()
  const enqueue = (runId, job) => {
    const previous = writers.get(runId) ?? Promise.resolve()
    const next = previous.then(job, job)
    writers.set(runId, next.finally(() => {
      if (writers.get(runId) === next) writers.delete(runId)
    }))
    return next
  }
  /** P05-W17：交付卡片分页同 jobId 串行单写者（并发互斥 + 原子替换）。 */
  const deliveryWriters = new Map()
  const enqueueDelivery = (jobId, job) => {
    const previous = deliveryWriters.get(jobId) ?? Promise.resolve()
    const next = previous.then(job, job)
    deliveryWriters.set(jobId, next.finally(() => {
      if (deliveryWriters.get(jobId) === next) deliveryWriters.delete(jobId)
    }))
    return next
  }

  const ensureRecovered = (runId) => {
    // 重启回读：pending 已提交（notes.json.revision 已越过 pending 期望版本）→
    // 只删 pending 收尾；未提交 → 原样保留，等下次 appendNoteRevision 应用。
    const directory = recordDirectory(root, runId)
    const pendingPath = join(directory, 'pending-note.json')
    if (!existsSync(pendingPath)) return
    const pending = load(pendingPath)
    const notes = load(join(directory, 'notes.json'))
    if (notes.revision > pending.expectedRevision) unlinkSync(pendingPath)
  }

  return {
    /** 原版 createLegalResearchRecord；增收 caseId 仅作引用（manifest 不复制事实数据）。 */
    createResearchRecord(request, caseId = '') {
      mkdirSync(root, { recursive: true })
      const id = randomUUID()
      const directory = join(root, id)
      mkdirSync(directory)
      atomicJson(join(directory, 'request.json'), { id, request, createdAt: new Date().toISOString(), ...(caseId ? { caseId } : {}) })
      atomicJson(join(directory, 'notes.json'), { revision: 0, sections: {} })
      saveMarkdown(directory)
      return { id, file: join(directory, '研究记录.md') }
    },

    /** 原版 reopenLegalResearchRecord（request 不一致具名拒绝——同 rrId 同原始问题）。 */
    reopenResearchRecord(id, request) {
      const directory = recordDirectory(root, id)
      ensureRecovered(id)
      const header = load(join(directory, 'request.json'))
      if (header.request !== request) throw new Error('研究记录与原任务不一致，无法继续')
      return { id, file: join(directory, '研究记录.md'), events: eventsOf(directory) }
    },

    /** A0308 appendResearchEvent：input 为 object 时同步存完整原 JSON 字符串
     *（raw），图片附件只存 ID。工具保存失败向上抛（调用方记 recordError 门槛）。 */
    readConversationHistory(caseId,conversationId,rrId,thread) {
      const directory=recordDirectory(root,rrId)
      if(!caseId||thread.id!==conversationId||thread.caseId!==caseId||load(join(directory,'request.json')).caseId!==caseId)
        throw new Error('材料问答会话与案件不匹配')
      const commits=new Map(eventsOf(directory).filter(e=>e.tool==='material-answer'&&
        e.output.caseId===caseId&&e.output.threadId===conversationId).map(e=>[e.output.turnId,e]))
      const pairs=[]
      for(const turn of thread.turns){
        const entry=commits.get(turn.id)
        if(!entry||turn.threadId!==conversationId||turn.status!=='completed'||turn.background)continue
        const user=turn.items.find(i=>i.kind==='user_message'&&!i.background)
        const assistant=turn.items.findLast(i=>i.kind==='assistant_text')
        if(!user?.text||!assistant?.text)continue
        if(createHash('sha256').update(user.text).digest('hex')!==entry.input.promptDigest||assistant.text!==entry.output.raw)
          throw new Error('材料问答历史正文已变化，请新建会话')
        pairs.push({turnId:turn.id,user:entry.input.question,assistant:entry.output.answer,sources:entry.output.sources})
      }
      return loadHistory(caseId,conversationId,pairs)
    },
    appendReviewRecord({rrId,node,input,...result}) {
      return this.appendResearchEvent(rrId,{tool:'law-review/'+node,input,output:result})
    },
    recordToolEvent(runId,event) {
      try { return {eventId:this.appendResearchEvent(runId,event),status:'persisted'} }
      catch(error) { return {status:'unpersisted',reason:error.code||'event_write_failed'} }
    },
    readToolEvents(runId,after=0,limit=50) {
      const rows=eventsOf(recordDirectory(root,runId))
      if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>100) throw new Error('分页范围无效')
      const next_offset=after+limit<rows.length?after+limit:null
      const items=rows.slice(after,after+limit)
      return {items,next_offset,total:rows.length,complete:after===0&&next_offset===null}
    },
    appendResearchEvent(runId, event) {
      const directory = recordDirectory(root, runId)
      const eventId = randomUUID()
      const cleaned = stripImageAttachments({
        tool: String(event?.tool ?? ''),
        input: event?.input ?? null,
        output: event?.output ?? null,
      })
      const outputText = typeof cleaned.output === 'string' ? cleaned.output : JSON.stringify(cleaned.output ?? null)
      atomicJson(join(directory, `event-${eventId}.json`), {
        id: eventId, eventId, version:1, timestamp:Date.now(), turnId:event.turnId, isError:event.isError===true,
        at: new Date().toISOString(),
        tool: cleaned.tool,
        input: cleaned.input,
        output: cleaned.output,
        // 完整原 JSON（stringify）——TurnItem 已截断的以库里全 JSON 为准。
        raw: JSON.stringify({ tool: cleaned.tool, input: cleaned.input, output: outputText }),
      })
      saveMarkdown(directory)
      return eventId
    },

    /** A0308 listResearchEvents：{items, next_offset, total_chars}。items 为
     * 完整事件对象（含 raw 全 JSON 字符串），不静默截断；next_offset 非空表示
     * 还有未读页。 */
    listResearchEvents(runId, { offset = 0, limit = 50 } = {}) {
      ensureRecovered(runId)
      const directory = recordDirectory(root, runId)
      const all = eventsOf(directory)
      const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
      const count = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 50
      const items = all.slice(start, start + count)
      const next = start + count < all.length ? start + count : null
      return {
        items,
        next_offset: next,
        total_chars: all.reduce((sum, event) => sum + JSON.stringify(event).length, 0),
        total: all.length,
      }
    },

    /** 原版 readLegalResearchRecord（text 字符分页 + event_id 全文读取）原样。 */
    readResearchRecord(id, eventId, offset = 0, maxChars = RESEARCH_RECORD_PAGE_CHARS) {
      ensureRecovered(id)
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
        record_id: id,
        revision: notes.revision,
        ...(eventId ? { event_id: eventId } : {}),
        text: text.slice(start, end),
        offset: start,
        next_offset: end < text.length ? end : null,
        total_chars: text.length,
      }
    },

    /** 原版 updateLegalResearchRecord 语义（revision 检查 + 历史快照）原样。 */
    updateResearchNoteSection(id, section, content, expectedRevision) {
      if (!RESEARCH_NOTE_SECTIONS.includes(section) || typeof content !== 'string' || !content.trim() || content.length > 40000) {
        throw new Error('研究笔记章节或内容无效')
      }
      const directory = recordDirectory(root, id)
      const lock = join(directory, 'notes.lock')
      let descriptor
      try {
        descriptor = openSync(lock, 'wx')
      } catch {
        throw new Error('研究记录正在更新，请重新读取后重试')
      }
      try {
        const notes = load(join(directory, 'notes.json'))
        if (notes.revision !== expectedRevision) {
          throw new Error(`研究记录版本已变化，请读取版本 ${notes.revision} 后更新，不能覆盖新内容`)
        }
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
    },

    /** A0308 appendNoteRevision：同 run 串行单写者。先存 pending，再应用
     * revision 检查 + 历史快照，再投影 rr 公共面，最后删 pending。外部已改
     *（revision 不匹配）返回 {code:'record_changed'}；重启后回读实际已提交
     * 值收尾（ensureRecovered）。 */
    appendNoteRevision(runId, note, expectedRevision) {
      return enqueue(runId, async () => {
        const directory = recordDirectory(root, runId)
        const section = RESEARCH_NOTE_SECTIONS.includes(note?.section) ? note.section : 'findings'
        const content = typeof note?.content === 'string' ? note.content : String(note?.content ?? '')
        if (!content.trim() || content.length > 40000) throw new Error('研究笔记章节或内容无效')
        const pendingPath = join(directory, 'pending-note.json')
        atomicJson(pendingPath, { expectedRevision: Number(expectedRevision), section, content, at: new Date().toISOString() })
        try {
          const notes = load(join(directory, 'notes.json'))
          if (notes.revision !== Number(expectedRevision)) {
            return { code: 'record_changed', revision: notes.revision }
          }
          notes.sections[section] = content
          notes.revision++
          atomicJson(join(directory, `notes-${notes.revision}.json`), notes)
          atomicJson(join(directory, 'notes.json'), notes)
          saveMarkdown(directory)
          if (typeof patchResearchNotes === 'function') {
            const header = load(join(directory, 'request.json'))
            await patchResearchNotes(header.caseId ?? '', content)
          }
          unlinkSync(pendingPath)
          return { code: 'ok', revision: notes.revision }
        } catch (error) {
          // pending 保留：重启回读实际已提交值后收尾（ensureRecovered）。
          if (error instanceof Error && /版本已变化/.test(error.message)) {
            const notes = load(join(directory, 'notes.json'))
            return { code: 'record_changed', revision: notes.revision }
          }
          throw error
        }
      })
    },

    /** 原版 saveLegalResearchReport 原样（report.json + semanticAcceptance 如实标注）。 */
    saveResearchReport(id, report) {
      const directory = recordDirectory(root, id)
      atomicJson(join(directory, 'report.json'), { report, savedAt: new Date().toISOString(), semanticAcceptance: 'requires_separate_review' })
    },

    readReport(id) {
      const directory = recordDirectory(root, id)
      const file = join(directory, 'report.json')
      return existsSync(file) ? load(file) : null
    },

    readRequest(id) {
      return load(join(recordDirectory(root, id), 'request.json'))
    },

    /** P05-W17（A0306/A0402）交付卡片分页：按 jobId 原子保存实际落库全序 ID / missing /
     * 顺序 / 正文版本引用；同 jobId 串行写，重启顺序稳定（读回按 page 升序）。 */
    async saveDeliveryCardPage(jobId, { ids, missing = [], order, page = 1, bodyRefs, versions, topN, pageSize, total, truncated } = {}) {
      const key = deliveryJobId(jobId)
      const pageNo = Number(page)
      if (!Number.isSafeInteger(pageNo) || pageNo < 1) throw new Error('交付卡片页码无效')
      const list = (value, name) => {
        if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item === '')) throw new Error(`交付卡片 ${name} 无效`)
        return [...value]
      }
      const storedIds = list(ids, 'ids')
      const storedMissing = list(missing, 'missing')
      const storedOrder = order === undefined ? [...storedIds] : list(order, 'order')
      const refs = bodyRefs !== undefined ? bodyRefs : versions
      const record = {
        jobId: key, page: pageNo,
        ids: storedIds, missing: storedMissing, order: storedOrder,
        ...(refs !== undefined ? { bodyRefs: refs } : {}),
        ...(topN !== undefined ? { topN: Number(topN) } : {}),
        ...(pageSize !== undefined ? { pageSize: Number(pageSize) } : {}),
        stored: storedIds.length,
        ...(total !== undefined ? { total: Number(total) } : {}),
        ...(truncated !== undefined ? { truncated: truncated === true } : {}),
        savedAt: new Date().toISOString(),
      }
      return enqueueDelivery(key, async () => {
        const directory = join(root, 'delivery-cards', key)
        mkdirSync(directory, { recursive: true })
        const file = join(directory, `page-${pageNo}.json`)
        if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error('交付卡片文件无效')
        atomicJson(file, record)
        return { jobId: key, page: pageNo, stored: storedIds.length, missing: storedMissing.length, ids: storedIds, order: storedOrder, savedAt: record.savedAt }
      })
    },

    readDeliveryCardPage(jobId, page = 1) {
      const key = deliveryJobId(jobId)
      const pageNo = Number(page)
      if (!Number.isSafeInteger(pageNo) || pageNo < 1) throw new Error('交付卡片页码无效')
      const file = join(root, 'delivery-cards', key, `page-${pageNo}.json`)
      if (!existsSync(file)) return null
      return load(file)
    },

    /** 分页合并读回：pages 按 page 升序，全序字段取最新页，重启后顺序不变。 */
    readDeliveryCardPages(jobId) {
      const key = deliveryJobId(jobId)
      const directory = join(root, 'delivery-cards', key)
      if (!existsSync(directory)) return { jobId: key, pages: [], pageCount: 0, ids: [], missing: [], order: [], bodyRefs: null, stored: 0 }
      const pages = readdirSync(directory)
        .filter((name) => /^page-\d+\.json$/.test(name))
        .map((name) => load(join(directory, name)))
        .sort((a, b) => a.page - b.page)
      const latest = pages.at(-1)
      return {
        jobId: key, pages, pageCount: pages.length,
        ids: latest?.ids ?? [], missing: latest?.missing ?? [], order: latest?.order ?? [],
        bodyRefs: latest?.bodyRefs ?? null, stored: latest?.stored ?? 0,
        ...(latest?.topN !== undefined ? { topN: latest.topN } : {}),
        ...(latest?.pageSize !== undefined ? { pageSize: latest.pageSize } : {}),
        ...(latest?.total !== undefined ? { total: latest.total } : {}),
        ...(latest?.truncated !== undefined ? { truncated: latest.truncated } : {}),
      }
    },

    /** dispose：等待在途串行写收尾（不再接新任务）。 */
    async dispose() {
      const pending = [...writers.values(), ...deliveryWriters.values()]
      await Promise.allSettled(pending)
    },
  }
}

function deliveryJobId(jobId) {
  if (typeof jobId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(jobId)) throw new Error('交付卡片任务标识无效')
  return jobId
}

/* ── P13-W07（A1240/A0908）：作业级 manifest/step 结果存储 ──
 * 与既有研究记录侧车同根（<dataDir>/workspace-data/legal-research/workflow-manifests/），
 * 只保存研究作业的 manifest 与步骤结果/输出引用；不复制对话消息正文，不建第二 checkpoint 库。
 * 签名兼容对象式 {dataDir, runId, manifest} 与位置式 (dataDir, runId, manifest)。 */
function workflowJobDirectory(dataDir, runId) {
  if (typeof dataDir !== 'string' || dataDir === '') throw new Error('缺少 dataDir')
  if (typeof runId !== 'string' || !/^[0-9a-zA-Z_-]{1,80}$/.test(runId)) throw new Error('作业标识无效')
  const root = join(dataDir, 'workspace-data', 'legal-research', 'workflow-manifests')
  const directory = join(root, runId)
  mkdirSync(join(directory, 'steps'), { recursive: true })
  return directory
}

function workflowArgs(first, second, third, fourth) {
  if (first && typeof first === 'object') {
    return { dataDir: first.dataDir, runId: first.runId, manifest: first.manifest, stepKey: first.stepKey, result: first.result }
  }
  return { dataDir: first, runId: second, manifest: third, stepKey: third && typeof third === 'object' && third.stepKey ? third.stepKey : undefined, result: fourth ?? (third && typeof third === 'object' ? third : undefined) }
}

export function saveRunManifest(...args) {
  const { dataDir, runId, manifest } = workflowArgs(...args)
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('作业 manifest 无效')
  const directory = workflowJobDirectory(dataDir, runId)
  const file = join(directory, 'manifest.json')
  atomicJson(file, { ...manifest, runId, savedAt: new Date().toISOString() })
  return { runId, path: file }
}

export function readRunManifest(...args) {
  const { dataDir, runId } = workflowArgs(...args)
  const directory = workflowJobDirectory(dataDir, runId)
  const file = join(directory, 'manifest.json')
  if (!existsSync(file)) return null
  if (lstatSync(file).isSymbolicLink()) throw new Error('作业 manifest 文件无效')
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function appendStepResult(...args) {
  const raw = workflowArgs(...args)
  const stepKey = raw.stepKey ?? raw.result?.stepKey
  if (typeof stepKey !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(stepKey)) throw new Error('步骤标识无效')
  if (!raw.result || typeof raw.result !== 'object' || Array.isArray(raw.result)) throw new Error('步骤结果无效')
  const directory = workflowJobDirectory(raw.dataDir, raw.runId)
  const file = join(directory, 'steps', `${stepKey}.json`)
  const record = { stepKey, ...raw.result, savedAt: new Date().toISOString() }
  atomicJson(file, record)
  return { runId: raw.runId, stepKey, resultId: stepKey, path: file }
}

export function readStepResult(...args) {
  const raw = workflowArgs(...args)
  const stepKey = raw.stepKey ?? raw.result?.stepKey
  if (typeof stepKey !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(stepKey)) throw new Error('步骤标识无效')
  const directory = workflowJobDirectory(raw.dataDir, raw.runId)
  const file = join(directory, 'steps', `${stepKey}.json`)
  if (!existsSync(file)) return null
  if (lstatSync(file).isSymbolicLink()) throw new Error('步骤结果文件无效')
  return JSON.parse(readFileSync(file, 'utf8'))
}
