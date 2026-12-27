// P12-W21（A0913）：选定文书摘要/描述/目录候选批动作（不覆原文，支持中途取消）。

function initCandidateSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS action_candidate (
      id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, source_revision INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN('summary','description','outline')),
      content TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'candidate',
      applied_revision INTEGER, error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_action_candidate_doc ON action_candidate(doc_id, created_at DESC);`)
}

async function runSingleSummary({ db, docs, llmTurn }, docId, kind, signal) {
  if (signal?.aborted) return { docId, ok: false, skipped: true, error: 'action_cancelled' }
  try {
    const doc = docs?.getDocument ? docs.getDocument(docId) : null
    if (!doc) return { docId, ok: false, error: 'document_not_found' }
    const produced = await llmTurn({ docId, revision: Number(doc.revision ?? 1), kind, text: String(doc.content ?? ''), signal })
    const candidateContent = typeof produced === 'string' ? produced : String(produced?.text ?? produced?.content ?? '')
    if (!candidateContent.trim()) return { docId, ok: false, code: 'empty_model_output', error: 'empty_model_output' }
    if (signal?.aborted) return { docId, ok: false, skipped: true, error: 'action_cancelled' }
    const candidateId = `cand_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
    db.prepare(`INSERT INTO action_candidate (id, doc_id, source_revision, kind, content, status, created_at) VALUES (?, ?, ?, ?, ?, 'candidate', ?)`)
      .run(candidateId, docId, Number(doc.revision ?? 1), kind, candidateContent, Date.now())
    return { docId, ok: true, candidateId, sourceRevision: Number(doc.revision ?? 1), content: candidateContent }
  } catch (err) {
    if (err?.name === 'AbortError' || err?.cancelled || signal?.aborted) return { docId, ok: false, skipped: true, error: 'action_cancelled' }
    if (Number(err?.status || err?.docsStatus) === 503 || err?.code === 'summary_model_unconfigured') {
      throw Object.assign(new Error(err?.message || '文书批动作模型通道未配置'), { code: 'summary_model_unconfigured', status: 503, docsStatus: 503 })
    }
    return { docId, ok: false, error: err?.message || String(err) }
  }
}

export function createDocActionsService({ db, docs, llmTurn }) {
  initCandidateSchema(db)
  async function runSummaryAction({ docIds = [], kind = 'summary', signal } = {}) {
    if (!['summary', 'description', 'outline'].includes(kind)) {
      throw Object.assign(new Error(`非法批动作类型: ${kind}`), { code: 'invalid_action_kind', status: 400 })
    }
    if (typeof llmTurn !== 'function') {
      throw Object.assign(new Error('文书批动作模型通道未配置'), { code: 'summary_model_unconfigured', status: 503, docsStatus: 503 })
    }
    const results = []
    for (const rawId of docIds) results.push(await runSingleSummary({ db, docs, llmTurn }, String(rawId), kind, signal))
    return { kind, cancelled: Boolean(signal?.aborted), results }
  }

  function applyCandidate(candidateId) {
    const row = db.prepare('SELECT * FROM action_candidate WHERE id = ?').get(String(candidateId))
    if (!row) throw Object.assign(new Error(`候选不存在: ${candidateId}`), { code: 'candidate_not_found', status: 404 })
    const doc = docs.getDocument(row.doc_id)
    if (!doc) throw Object.assign(new Error(`文书不存在: ${row.doc_id}`), { code: 'document_not_found', status: 404 })
    const updated = docs.updateDocument(row.doc_id, { content: `${String(doc.content ?? '')}\n\n---\n[${row.kind}]\n${row.content}` })
    db.prepare("UPDATE action_candidate SET status = 'applied', applied_revision = ? WHERE id = ?").run(Number(updated.revision ?? 1), row.id)
    return { ok: true, candidateId: row.id, docId: row.doc_id, sourceRevision: Number(row.source_revision), appliedRevision: Number(updated.revision ?? 1), originalPreserved: true }
  }

  function listCandidates(docId) {
    return {
      candidates: db.prepare('SELECT * FROM action_candidate WHERE doc_id = ? ORDER BY created_at DESC').all(String(docId)).map((r) => ({
        id: r.id, docId: r.doc_id, sourceRevision: Number(r.source_revision), kind: r.kind, content: r.content,
        status: r.status, appliedRevision: r.applied_revision ? Number(r.applied_revision) : null, error: r.error, createdAt: Number(r.created_at),
      })),
    }
  }

  return { runSummaryAction, applyCandidate, listCandidates }
}
