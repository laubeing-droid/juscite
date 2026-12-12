// P03-W10（A0153/A0144）：cases playbook 侧薄增量——红线沉淀回 playbook 的单条原子
// 追加。来源：ms-word-addin（Apache-2.0）src/api/playbooks.ts addToPlaybook（non-
// destructive learning/apply add_fallback 单条追加，不整表 PUT），按业主 2026-12-08
// 取材方式复制后适配：cases 插件原无 playbook 存储，本文件自建 case_playbooks 同库
// SQLite 表；传编辑后最终文本（edited），不传 active 旧建议（A0144 差异：原
// addToPlaybook 传 proposal 未含 edited 会沉淀旧建议）。登记见
// plugins/dsh-engine/PROVENANCE.md「docs 包 P03-W10」节。

const invalid = message => { const error = new Error(message); error.docsStatus = 400; throw error }

// playbook 条目形态：[{clauseId, clauseKey, text, source, savedAt}]；text 一律是
// SaveAsClause 卡当前（可编辑后）最终文本；source 带来源条款库 ID/来源文书 ID/版，
// 不能默认为组织批准范本（A0144：AddToPlaybook 只追加所选 rung 保版本/来源）。
export function createPlaybooksService({ db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_playbooks(id TEXT PRIMARY KEY, name TEXT, items_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT)`)

  const rowOf = id => {
    const row = db.prepare('SELECT * FROM case_playbooks WHERE id=?').get(String(id ?? ''))
    if (!row) { const error = new Error('playbook 不存在'); error.docsStatus = 404; throw error }
    return row
  }
  const present = row => ({ id: row.id, name: row.name, items: JSON.parse(row.items_json || '[]'), updatedAt: row.updated_at })

  // 首次使用建默认 playbook（SaveAsClause 卡「追加 playbook」无需先手动建簿）。
  // 未给 playbookId 时落同一默认簿（固定 ID），幂等与条目数按簿累计。
  const DEFAULT_PLAYBOOK_ID = 'playbook_default_team'
  const ensure = playbookId => {
    const wanted = String(playbookId ?? '').trim()
    const id = wanted || DEFAULT_PLAYBOOK_ID
    const row = db.prepare('SELECT * FROM case_playbooks WHERE id=?').get(id)
    if (row) return row
    db.prepare('INSERT INTO case_playbooks(id,name,items_json,updated_at) VALUES(?,?,?,?)')
      .run(id, '团队条款库', '[]', new Date().toISOString())
    return rowOf(id)
  }

  // A0153/A0144：单条原子追加（同 clauseId 同文本幂等，重复点击不重复追加）；
  // text 取编辑后最终文本，缺文本具名拒绝不落库。node:sqlite 无 .transaction()：
  // SAVEPOINT 手工等价（cases 域 BEGIN/COMMIT 手工惯例同语义）。
  const appendToPlaybook = input => {
    const text = typeof input.edited === 'string' ? input.edited.trim() : ''
    if (!text) invalid('追加内容为空（传编辑后最终文本），未追加')
    const row = ensure(input.playbookId)
    const clauseId = typeof input.clauseId === 'string' ? input.clauseId.trim() : ''
    if (!clauseId) invalid('须给出来源条款 ID（clauseId），未追加')
    let appended = 0, skipped = 0
    db.exec('SAVEPOINT playbooks_append')
    try {
      const fresh = JSON.parse(db.prepare('SELECT items_json FROM case_playbooks WHERE id=?').get(row.id).items_json || '[]')
      const entry = {
        clauseId,
        clauseKey: typeof input.clauseKey === 'string' && input.clauseKey.trim() ? input.clauseKey.trim() : '',
        text,
        priority: ['preferred', 'fallback', 'dealBreaker'].includes(input.priority) ? input.priority : 'fallback',
        source: {
          documentId: typeof input.sourceDocumentId === 'string' ? input.sourceDocumentId : '',
          revision: Number.isSafeInteger(input.sourceRevision) ? input.sourceRevision : null,
        },
        savedAt: new Date().toISOString(),
      }
      if (fresh.some(item => item.clauseId === entry.clauseId && item.text === entry.text)) { skipped++ }
      else { fresh.push(entry); appended++ }
      db.prepare('UPDATE case_playbooks SET items_json=?,updated_at=? WHERE id=?').run(JSON.stringify(fresh), entry.savedAt, row.id)
      db.exec('RELEASE playbooks_append')
    } catch (error) {
      db.exec('ROLLBACK TO playbooks_append'); db.exec('RELEASE playbooks_append')
      throw error
    }
    return { ...present(rowOf(row.id)), appended, skipped }
  }

  const get = id => present(rowOf(id))
  const list = () => db.prepare('SELECT * FROM case_playbooks ORDER BY updated_at DESC, id').all().map(present)
  return { ensure, appendToPlaybook, get, list }
}
