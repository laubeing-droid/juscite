import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createSessionLibrary, fail } from './session-library.js'
import { privacyRequestOwner } from './privacy.js'

export { fail }

function id(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) fail('session_invalid_id')
  return value
}

export function createSessionsService({ dataDir }) {
  const dir = join(dataDir, 'sessions')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'composer.sqlite'))
  db.exec(`CREATE TABLE IF NOT EXISTS drafts (
    threadId TEXT PRIMARY KEY, text TEXT NOT NULL, revision INTEGER NOT NULL, updatedAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS question_refs (
    threadId TEXT, inputId TEXT, turnId TEXT, itemId TEXT, status TEXT, delivered INTEGER,
    PRIMARY KEY(threadId, inputId))`)
  if (!db.prepare("PRAGMA table_info(drafts)").all().some(column => column.name==='resources'))
    db.exec("ALTER TABLE drafts ADD COLUMN resources TEXT NOT NULL DEFAULT '[]'")
  const library = createSessionLibrary(db)
  const read = db.prepare('SELECT * FROM drafts WHERE threadId=?')
  const save = db.prepare(`INSERT INTO drafts(threadId,text,revision,updatedAt,resources) VALUES(?,?,1,?,?)
    ON CONFLICT(threadId) DO UPDATE SET text=excluded.text, updatedAt=excluded.updatedAt, resources=excluded.resources,
    revision=revision+1 WHERE revision=? RETURNING *`)
  const record = db.prepare(`INSERT INTO question_refs VALUES(?,?,?,?,?,?)
    ON CONFLICT(threadId,inputId) DO UPDATE SET status=excluded.status, delivered=max(delivered,excluded.delivered)`)
  const receipt = db.prepare('SELECT delivered FROM question_refs WHERE threadId=? AND inputId=?')
  const draftKey = key => typeof key==='string' && key.startsWith('new:') && key.length<=4096 ? key : id(key)
  const get = key => read.get(draftKey(key)) ?? { threadId:key, text:'', revision:0 }
  return {
    db,
    close: () => db.close(),
    perform:library.perform,
    listDrafts: key => key ? { draft:get(key) } : {
      drafts:db.prepare("SELECT * FROM drafts WHERE text<>'' OR resources<>'[]' ORDER BY updatedAt DESC").all()
    },
    saveDraft({threadId, text, revision, resourceIds=[]}) {
      if(!Array.isArray(resourceIds)||resourceIds.some(v=>typeof v!=='string'||!v))fail('invalid_draft_resources')
      draftKey(threadId)
      if (typeof text !== 'string' || !Number.isSafeInteger(revision) || revision < 0) fail('invalid_draft')
      if (revision && !read.get(threadId)) fail('draft_conflict',409)
      const draft = save.get(threadId,text,new Date().toISOString(),JSON.stringify(resourceIds),revision)
      if (!draft) fail('draft_conflict',409,{draft:get(threadId)})
      return {draft}
    },
    async question(request, action, input) {
      const threadId = id(input.threadId)
      const threadPath = '/v1/threads/' + threadId
      const qid = action === 'list' ? null : id(input.inputId)
      const path = '/v1/user-inputs/' + qid
      const call = privacyRequestOwner(request,[threadPath,path])
      const load = async () => {
        const thread = await call(threadPath)
        if (thread.id !== threadId) fail('session_thread_mismatch',409)
        const questions = []
        for (const turn of thread.turns) for (const item of turn.items) {
          if (item.kind !== 'user_input' || (qid && item.inputId !== qid)) continue
          const {inputId, status, questions: prompts, answers, skipped, resolvedAt} = item
          const delivered = receipt.get(threadId,inputId)?.delivered === 1
          record.run(threadId,inputId,turn.id,item.id,status,Number(delivered))
          questions.push({threadId,inputId,status,questions:prompts,answers,skipped,resolvedAt,delivered})
        }
        return questions
      }
      const questions = await load()
      if (!qid) return {questions}
      const current = questions[0]
      if (!current) fail('question_not_found',404)
      if (current.status === 'cancelled') fail('question_cancelled',409,current)
      if (action === 'refresh') return current
      if (current.status === 'submitted') {
        // Only redeliver the existing answer to the UI. Never re-enter the runtime gate.
        if (action === 'retry' && !current.delivered) {
          const claimed = db.prepare('UPDATE question_refs SET delivered=1 WHERE threadId=? AND inputId=? AND delivered=0').run(threadId,qid)
          if (claimed.changes) return {...current,delivered:true}
        }
        fail('question_already_answered',409,current)
      }
      if (current.status !== 'pending') fail('question_not_pending',409)
      if (action === 'retry') fail('question_not_answered',409)
      try {
        await call(path,{answers:input.answers,skipped:input.skipped})
      } catch (error) {
        const [latest] = await load()
        if (latest?.status === 'submitted') fail('question_already_answered',409,latest)
        if (latest?.status === 'cancelled') fail('question_cancelled',409,latest)
        throw error
      }
      const [updated] = await load()
      if (updated?.status !== 'submitted') fail('question_delivery_pending',409)
      return updated
    }
  }
}
