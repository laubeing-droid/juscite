// P03-W10（A0144/A0153/U0298）：docs 条款库服务——SaveAsClause「deposit on accept」
// 的服务端落点。来源：ms-word-addin（Apache-2.0）
// src/features/integration/SaveAsClause.tsx（UI 动作 createClause{name,clauseType,content}）
// + src/api/playbooks.ts addToPlaybook/clauseKey（单条 non-destructive 追加与 clause key
// 归一化），按业主 2026-12-08 取材方式复制后适配：UI 组件逻辑并入 docs-client 卡区，
// 本文件承接其服务端存储面（同 docs DB，不另开插件）；clauseKey 技术储备原型 `[^a-z0-9]+`
// 归一会把中文标题全折成 "clause" 两条款碰撞，按 A0153 差异修复为保留中文并加序号唯一化。
// 登记见 plugins/dsh-engine/PROVENANCE.md「docs 包 P03-W10」节。

import { randomUUID } from 'node:crypto'

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const invalid = (message, status = 400) => {
  const error = new Error(message)
  error.docsStatus = status
  throw error
}

// P03-W10（A0153）：clause key 归一化——修复原 clauseKey 丢非 ASCII 缺陷：
// 技术储备原型 `clauseName.toLowerCase().replace(/[^a-z0-9]+/g,'_')` 把「保密条款」「担保条款」
// 都折成 "clause"，中文条款互相碰撞。修复版保留中文字符（\p{Script=Han}）与字母数字，
// 其余折叠为 '_'，截断 60，空结果回 'clause'（技术储备原型同款兜底）。
export function clauseKeyBase(title) {
  const key = str(title)
    .toLowerCase()
    .replace(/[^\p{Script=Han}a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
  return key || 'clause'
}

// 中文标题唯一化（原名+序号）：库内同 key 的第 N 个用户加 `-2`/`-3` 序号后缀，
// 保证两个不同中文条款永不碰撞（同 key 同序号再撞则顺延，一直可写）。
export function clauseKeyOf(title, existingKeys = new Set()) {
  const base = clauseKeyBase(title)
  if (!existingKeys.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`
    if (!existingKeys.has(candidate)) return candidate
  }
}

// P03-W10（A0144/A0153）：条款库（SaveAsClause 沉淀 + 让步梯级 rungs）。
// docx_clauses 一行一条律师沉淀的条款；rungs_json 承载让步梯级（preferred/fallback/
// dealBreaker 分级，照 ms-word-addin LadderCard 的 PlaybookPosition 语义）；来源 ID/版
// 随 create 冻结、update 不覆盖（沉淀的是当时那版原件上的语言）。
export function createClausesService({ db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_clauses(id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, clause_key TEXT NOT NULL,
    source_document_id TEXT, source_revision INTEGER, rungs_json TEXT NOT NULL DEFAULT '[]', priority TEXT NOT NULL DEFAULT 'preferred',
    created_at TEXT, updated_at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS docx_clauses_key ON docx_clauses(clause_key)`)

  const rowOf = id => {
    const row = db.prepare('SELECT * FROM docx_clauses WHERE id=?').get(String(id ?? ''))
    if (!row) invalid('条款不存在', 404)
    return row
  }
  const present = row => ({
    id: row.id, title: row.title, body: row.body, clauseKey: row.clause_key,
    sourceDocumentId: row.source_document_id, sourceRevision: row.source_revision,
    priority: row.priority, rungs: JSON.parse(row.rungs_json || '[]'),
    createdAt: row.created_at, updatedAt: row.updated_at,
  })
  const keys = () => new Set(db.prepare('SELECT clause_key FROM docx_clauses').all().map(row => row.clause_key))
  const PRIORITIES = ['preferred', 'fallback', 'dealBreaker']

  // SaveAsClause 动作（A0144）：显式写入 docs 条款库。body 取卡当前（可编辑后）最终
  // 文本，来源 ID/版冻结为当时原件版本；不自动进 playbook（可选 addToPlaybook 由
  // cases 侧 appendToPlaybook 单独做）。
  const create = input => {
    const title = str(input.title) || '未命名条款'
    const body = str(input.body)
    if (!body) invalid('条款正文为空，未保存')
    const id = `clause_${randomUUID()}`
    const now = new Date().toISOString()
    const sourceRevision = input.sourceRevision === undefined || input.sourceRevision === null ? null : Number(input.sourceRevision)
    if (sourceRevision !== null && !Number.isSafeInteger(sourceRevision)) invalid('来源版本无效')
    db.prepare('INSERT INTO docx_clauses(id,title,body,clause_key,source_document_id,source_revision,rungs_json,priority,created_at,updated_at) VALUES(?,?,?,?,?,?,?, ?,?,?)')
      .run(id, title, body, clauseKeyOf(title, keys()), str(input.sourceDocumentId) || null, sourceRevision, '[]',
        PRIORITIES.includes(input.priority) ? input.priority : 'preferred', now, now)
    return present(rowOf(id))
  }

  const list = () => db.prepare('SELECT * FROM docx_clauses ORDER BY created_at DESC, id').all().map(present)

  const update = input => {
    const row = rowOf(input.id)
    // 标准 CRUD 的 update：只改 title/body/priority；来源 ID/版是沉淀快照，不随更新漂移。
    const title = input.title === undefined ? row.title : str(input.title)
    const body = input.body === undefined ? row.body : str(input.body)
    if (!body) invalid('条款正文为空，未保存')
    const priority = input.priority === undefined ? row.priority : input.priority
    if (!PRIORITIES.includes(priority)) invalid('未知优先级（preferred/fallback/dealBreaker）')
    // 改名须保持 clause_key 唯一：与自身以外任何 key 冲突时重派序号。
    let clauseKey = row.clause_key
    if (title !== row.title) {
      const others = keys(); others.delete(row.clause_key)
      clauseKey = clauseKeyOf(title, others)
    }
    db.prepare('UPDATE docx_clauses SET title=?,body=?,clause_key=?,priority=?,updated_at=? WHERE id=?')
      .run(title, body, clauseKey, priority, new Date().toISOString(), row.id)
    return present(rowOf(row.id))
  }

  // A0153：让步梯级单条原子追加。rungs 数组（或单 rung）在一个事务里全量追加——
  // 第二项失败整体回滚，不半保存；同文本 rung 已在库时幂等跳过（重复点击不重复追加）。
  // dealBreaker rung 允许沉淀为底线展示位（与 LadderCard insertable=false 的正文插入
  // 限制是两层：插入正文在客户端 richInsert 层拒绝）。
  const appendRung = input => {
    const row = rowOf(input.clauseId)
    const incoming = Array.isArray(input.rung) ? input.rung : [input.rung]
    const items = incoming.map(rung => {
      const text = str(rung?.text ?? rung)
      const priority = PRIORITIES.includes(rung?.priority) ? rung.priority : 'fallback'
      if (!text) invalid('梯级文本为空，未追加')
      return { text, priority }
    })
    if (!items.length) invalid('没有可追加的梯级')
    let appended = 0, skipped = 0
    // node:sqlite 无 .transaction()：SAVEPOINT 手工等价（docx.js save 同款），多梯级
    // 批量在保护点内全量落或全量回滚——不半保存。
    db.exec('SAVEPOINT rung_append')
    try {
      const fresh = JSON.parse(db.prepare('SELECT rungs_json FROM docx_clauses WHERE id=?').get(row.id).rungs_json || '[]')
      for (const item of items) {
        if (fresh.some(rung => rung.text === item.text && rung.priority === item.priority)) { skipped++; continue }
        fresh.push(item); appended++
      }
      db.prepare('UPDATE docx_clauses SET rungs_json=?,updated_at=? WHERE id=?').run(JSON.stringify(fresh), new Date().toISOString(), row.id)
      db.exec('RELEASE rung_append')
    } catch (error) {
      db.exec('ROLLBACK TO rung_append'); db.exec('RELEASE rung_append')
      throw error
    }
    return { ...present(rowOf(row.id)), appended, skipped }
  }

  return { create, list, update, appendRung }
}
