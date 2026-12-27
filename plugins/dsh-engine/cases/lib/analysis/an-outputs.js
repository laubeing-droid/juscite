import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import { sourcePages } from '../../evidence-integrity.js'
import { ITEM_KINDS, ITEM_KIND_LABEL, OUTPUT_KINDS, OUTPUT_SHAPES, masterOf, nowMs, safeJson, tx } from './an-common.js'

const transitions = {
  candidate: ['kept', 'discarded', 'regenerating'],
  kept: ['saved', 'discarded', 'regenerating'],
  saved: ['withdrawn', 'regenerating'],
  failed: ['regenerating'],
  cancelled: ['regenerating'],
}
const frozen = new Set(['discarded', 'withdrawn'])
const conflict = () => reject('output_conflict', '研判记录已变化，请刷新后核对', 409)
const viewOutputRow = (row) => ({
  id: row.id, caseId: row.case_id, messageId: row.message_id, outputType: row.kind, status: row.status,
  revision: row.revision, docId: row.doc_id, sourceRevision: row.source_revision, createdAt: row.created_at,
  regeneratedFrom: row.regenerated_from, rating: row.rating, refs: JSON.parse(row.refs),
})
const currentOutputDoc = (st, row) => st.document(row.caseId, row.docId, row.sourceRevision)

function initOutputsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS analysis_outputs(
    seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, case_id TEXT NOT NULL, message_id TEXT NOT NULL,
    kind TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, doc_id TEXT NOT NULL,
    source_revision INTEGER NOT NULL, refs TEXT NOT NULL, rating INTEGER, regenerated_from TEXT, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS analysis_message ON analysis_outputs(case_id,message_id,created_at,seq);
    CREATE TABLE IF NOT EXISTS analysis_output_events(
      output_id TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL,
      status TEXT NOT NULL, source_revision INTEGER NOT NULL, refs TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(output_id,revision))`)
}

function readOutput(st, { caseId, id }) {
  const row = st.db.prepare('SELECT * FROM analysis_outputs WHERE case_id=? AND id=?').get(caseId, id)
  if (!row) reject('output_not_found', '未找到本事项的产物', 404)
  return viewOutputRow(row)
}

function commitOutput(st, previous, next, action) {
  const revision = (previous?.revision || 0) + 1, refs = JSON.stringify(next.refs)
  tx(st.db, () => {
    if (!previous) {
      st.db.prepare(`INSERT INTO analysis_outputs(id,case_id,message_id,kind,status,revision,doc_id,source_revision,
        refs,regenerated_from,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
        next.id, next.caseId, next.messageId, next.outputType, next.status, revision,
        next.docId, next.sourceRevision, refs, next.regeneratedFrom || null, Date.now(),
      )
    } else {
      const updated = st.db.prepare('UPDATE analysis_outputs SET status=?,revision=?,source_revision=?,refs=?,rating=? WHERE case_id=? AND id=? AND revision=?')
        .run(next.status, revision, next.sourceRevision, refs, next.rating, previous.caseId, previous.id, previous.revision)
      if (!updated.changes) conflict()
    }
    st.db.prepare('INSERT INTO analysis_output_events VALUES(?,?,?,?,?,?,?,?)')
      .run(next.id, revision, action, st.comms.actor().principalId, next.status, next.sourceRevision, refs, Date.now())
  })
  return readOutput(st, next)
}

async function createOutput(st, { caseId, messageId, content, refs, regeneratedFrom, outputType = 'investigation', signal, finalize = (op) => op() }) {
  if (!content?.trim() || !messageId?.trim()) reject('empty_output', '正文或消息缺失')
  signal.throwIfAborted()
  const title = outputType === 'investigation' ? '执行研判 · 待核草稿' : '技能产出 · 待核草稿'
  const { document: doc } = await st.internal('docs/documents/create', { caseId, title, content })
  if (!doc?.id || doc.case_id !== caseId || !doc.revision) reject('draft_missing', '主档未确认保存', 502)
  signal.throwIfAborted()
  return finalize(() => commitOutput(st, null, {
    id: randomUUID(), caseId, messageId, outputType, status: 'candidate', docId: doc.id, sourceRevision: doc.revision, refs, regeneratedFrom,
  }, 'candidate'))
}

async function latestOutput(st, { caseId, id, messageId }) {
  if (!id) {
    const row = messageId
      ? st.db.prepare('SELECT id FROM analysis_outputs WHERE case_id=? AND message_id=? ORDER BY created_at DESC,seq DESC LIMIT 1').get(caseId, messageId)
      : st.db.prepare('SELECT id FROM analysis_outputs WHERE case_id=? ORDER BY created_at DESC,seq DESC LIMIT 1').get(caseId)
    if (!row) return { output: null }
    id = row.id
  }
  const output = readOutput(st, { caseId, id }), body = await currentOutputDoc(st, output)
  const activities = st.db.prepare('SELECT revision,action,status,actor,source_revision AS sourceRevision,created_at AS createdAt FROM analysis_output_events WHERE output_id=? ORDER BY revision').all(id)
  const related = st.db.prepare('SELECT id,status,created_at AS createdAt FROM analysis_outputs WHERE case_id=? AND message_id=? ORDER BY seq DESC').all(caseId, output.messageId)
  return { output, content: body.content, activities, related }
}

async function transitionOutput(st, input) {
  const row = readOutput(st, input), { status, rating } = input
  if (row.status === status && rating === undefined) return { output: row }
  if (row.revision !== input.base_revision) conflict()
  if (rating !== undefined) {
    if (frozen.has(row.status) || row.status === 'regenerating' || !Number.isInteger(rating) || rating < 1 || rating > 5) reject('invalid_rating', '请为可用版本评 1 至 5 分')
    return { output: rating === row.rating ? row : commitOutput(st, row, { ...row, rating }, 'rating') }
  }
  if (status === 'regenerating' || !transitions[row.status]?.includes(status)) reject('invalid_transition', '不允许该状态变更', 409)
  if (status === 'saved' && !(await currentOutputDoc(st, row)).content?.trim()) reject('empty_output', '主档正文缺失')
  return { output: commitOutput(st, row, { ...row, status }, status) }
}

async function prepareEditPayload(st, input, row, restore, signal, finalize) {
  const { caseId, id, text, fid, page, origin } = input
  if (restore) {
    if (!row || input.docId !== row.docId || input.outputType !== row.outputType) reject('revert_scope', '只能恢复同一事项和同一产物', 404)
    const version = st.db.prepare('SELECT source_revision,refs FROM analysis_output_events WHERE output_id=? AND revision=?').get(id, input.version)
    if (!version) reject('version_missing', '没有该版本', 404)
    return { content: (await st.document(caseId, row.docId, version.source_revision)).content, refs: JSON.parse(version.refs) }
  }
  if (input.replace === true) {
    if (!row || origin !== 'manual') reject('invalid_edit', '请选择已保存的草稿')
    return { content: text, refs: row.refs }
  }
  const refs = row?.refs ?? []
  if (origin === 'selection' || origin === 'ocr') {
    const file = st.evidenceStore.get(fid)
    if (!file || file.caseId !== caseId || !Number.isSafeInteger(page) || page < 1) reject('source_missing', '原件或页码无效', 404)
    refs.push({ fid, page, origin, revision: file.sha256, verification: 'unverified' })
  }
  const note = origin === 'skill' ? '技能候选 · 未核验' : '人工记录 · 未经 AI 研判'
  const content = (row ? (await currentOutputDoc(st, row)).content + '\n\n' : '') + '## ' + note + (fid ? ' · ' + fid + ' 第' + page + '页' : '') + '\n\n' + text
  if (!row) return { created: await createOutput(st, { caseId, messageId: input.messageId, content, refs, outputType: 'skill', signal, finalize }) }
  return { content, refs }
}

async function editOutput(st, input, actor, signal, restore = false, finalize) {
  if (!restore && (!input.text?.trim() || !['manual', 'selection', 'ocr', 'skill'].includes(input.origin))) reject('invalid_entry', '需要人工原文及来源')
  const row = input.id ? readOutput(st, input) : null
  if (row && (frozen.has(row.status) || row.revision !== input.base_revision)) conflict()
  const prepared = await prepareEditPayload(st, input, row, restore, signal, finalize)
  if (prepared.created) return { output: prepared.created }
  await st.comms.recheck(actor, input.caseId, 'edit', signal)
  if (readOutput(st, row).revision !== row.revision) conflict()
  const { document: doc } = await st.internal('docs/documents/update', {
    id: row.docId, expected_revision: row.sourceRevision, content: prepared.content, note: restore ? '按历史版本恢复' : '人工修改研判',
  })
  if (doc.id !== row.docId || doc.revision <= row.sourceRevision) conflict()
  return { output: commitOutput(st, row, { ...row, status: 'candidate', sourceRevision: doc.revision, refs: prepared.refs, rating: null }, restore ? 'revert' : input.replace ? 'edit' : 'append') }
}

async function exportOutputDoc(st, input) {
  const row = readOutput(st, input)
  if (row.revision !== input.base_revision || row.status !== 'saved') conflict()
  const { content } = await currentOutputDoc(st, row)
  if (readOutput(st, row).revision !== row.revision) conflict()
  const { format } = input
  if (format === 'md') return { format, contentBase64: Buffer.from(content).toString('base64'), revision: row.sourceRevision }
  if (!['docx', 'pdf'].includes(format)) reject('unsupported_format', '仅支持 Markdown、Word 和 PDF')
  const file = await st.internal('docs/write/export', { content, format, revision: row.sourceRevision })
  if (readOutput(st, row).revision !== row.revision) conflict()
  return { format, contentBase64: file.contentBase64, revision: row.sourceRevision }
}

export function createOutputs(comms, evidenceStore) {
  const st = { db: comms.db, internal: comms.internal, document: comms.document, comms, evidenceStore }
  initOutputsSchema(st.db)
  return {
    read: (opts) => readOutput(st, opts), latest: (opts) => latestOutput(st, opts),
    commit: (prev, next, action) => commitOutput(st, prev, next, action), create: (opts) => createOutput(st, opts),
    current: (row) => currentOutputDoc(st, row), transition: (input) => transitionOutput(st, input),
    edit: (input, actor, signal, restore, finalize) => editOutput(st, input, actor, signal, restore, finalize),
    exportOutput: (input) => exportOutputDoc(st, input), transitions,
  }
}

/* ── A0954：五类案件分析产出（版本化 + 白名单锚核对）── */

function caseBlockWhitelist(env, caseId) {
  const map = new Map()
  for (const file of env.evidenceStore.listByCase(caseId)) {
    if (!file.sha256) continue
    for (const page of sourcePages(env.evidenceStore, env.evPaths, file)) {
      map.set(`${file.id}:${page.page}`, { materialId: file.id, page: page.page, text: String(page.text ?? ''), revision: page.revision, sourceRevision: file.sha256 })
    }
  }
  return map
}

function validateOutputPayload(kind, payload) {
  const shape = OUTPUT_SHAPES[kind]
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { error: 'payload 须为对象', path: '$' }
  const list = payload[shape.key]
  if (!Array.isArray(list) || !list.length) return { error: `缺少非空 ${shape.key} 数组`, path: shape.key }
  for (const [i, item] of list.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: '条目须为对象', path: `${shape.key}[${i}]` }
    for (const field of shape.need) if (typeof item[field] !== 'string' || !item[field].trim()) return { error: `缺少 ${field}`, path: `${shape.key}[${i}].${field}` }
    if (item.kind !== undefined && !ITEM_KINDS.includes(item.kind)) return { error: '未知事实类别 kind', path: `${shape.key}[${i}].kind` }
  }
  return { list }
}

const caseOutputView = (row) => ({
  id: row.id, caseId: row.case_id, kind: row.kind, version: row.version,
  payload: safeJson(row.payload_json, {}), materialIds: safeJson(row.material_ids_json, []),
  coverage: safeJson(row.coverage_json, {}), createdAt: row.created_at, createdBy: row.created_by,
})

function verifyOutputItems(list, whitelist) {
  let blocksChecked = 0, anchorsVerified = 0, anchorsUnverified = 0, unanchoredItems = 0, kindConflicts = 0
  const cleaned = [], byText = new Map()
  const items = list.map((raw) => {
    const rawAnchors = Array.isArray(raw.anchors) ? raw.anchors : (raw.blockId ? [{ blockId: raw.blockId, quote: raw.quote }] : [])
    const anchors = []
    for (const anchor of rawAnchors) {
      blocksChecked++
      const blockId = typeof anchor?.blockId === 'string' ? anchor.blockId : '', entry = whitelist.get(blockId)
      if (!entry) { cleaned.push({ blockId, reason: 'not_in_whitelist' }); continue }
      const quote = typeof anchor?.quote === 'string' ? anchor.quote : '', ok = Boolean(quote && entry.text.includes(quote))
      anchors.push({ blockId, quote, verified: ok, verification: ok ? 'verified' : 'unverified', materialId: entry.materialId, page: entry.page, sourceRevision: entry.sourceRevision })
      if (ok) anchorsVerified++; else anchorsUnverified++
    }
    const kindValue = raw.kind ?? 'counsel_judgment'
    const out = { ...raw, kind: kindValue, kindLabel: ITEM_KIND_LABEL[kindValue], anchors, unanchored: anchors.length === 0 }
    if (raw.anchors === undefined && raw.blockId === undefined) out.unanchored = true
    if (out.unanchored) unanchoredItems++
    delete out.blockId
    const key = String(out.text || '').trim().toLowerCase()
    if (key) { const group = byText.get(key) || []; group.push(out); byText.set(key, group) }
    return out
  })
  for (const group of byText.values()) {
    const kinds = [...new Set(group.map((i) => i.kind))]
    if (kinds.length > 1) { kindConflicts++; for (const item of group) { item.kindConflict = true; item.conflictKinds = kinds } }
  }
  return { items, stats: { blocksChecked, anchorsVerified, anchorsUnverified, anchorsCleaned: cleaned.length, cleaned, unanchoredItems, kindConflicts } }
}

export function saveAnalysisOutput(env, caseId, input, actor) {
  masterOf(env, caseId)
  const kind = input.kind
  if (!OUTPUT_KINDS.includes(kind)) reject('invalid_output_kind', '未知分析产出类型，仅支持 ' + OUTPUT_KINDS.join('/'), 422)
  const checked = validateOutputPayload(kind, input.payload)
  if (checked.error) reject('invalid_output_shape', `分析产出结构无效：${checked.path} ${checked.error}`, 422)
  const files = new Map(env.evidenceStore.listByCase(caseId).map((file) => [file.id, file]))
  const materialIds = Array.isArray(input.materialIds) && input.materialIds.length ? [...new Set(input.materialIds)] : [...files.keys()]
  const materials = materialIds.map((id) => {
    const file = files.get(id)
    if (!file) reject('invalid_material', '所选材料不属于本案', 422)
    return { id: file.id, revision: file.sha256 ?? null, name: file.name }
  })
  const { items, stats } = verifyOutputItems(checked.list, caseBlockWhitelist(env, caseId))
  const payload = { ...input.payload, [OUTPUT_SHAPES[kind].key]: items }, coverage = { materials, ...stats }
  const saved = tx(env.db, () => {
    const version = Number(env.db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM case_analysis_outputs WHERE case_id=? AND kind=?').get(caseId, kind).version) + 1
    const id = randomUUID()
    env.db.prepare('INSERT INTO case_analysis_outputs(id,case_id,kind,version,payload_json,material_ids_json,coverage_json,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, caseId, kind, version, JSON.stringify(payload), JSON.stringify(materials), JSON.stringify(coverage), actor?.principalId || 'local', nowMs())
    return env.db.prepare('SELECT * FROM case_analysis_outputs WHERE id=?').get(id)
  })
  return { output: caseOutputView(saved) }
}

export function listAnalysisOutputs(env, caseId, input = {}) {
  masterOf(env, caseId)
  if (input.kind !== undefined && !OUTPUT_KINDS.includes(input.kind)) reject('invalid_output_kind', '未知分析产出类型，仅支持 ' + OUTPUT_KINDS.join('/'), 422)
  if (input.id) {
    const row = env.db.prepare('SELECT * FROM case_analysis_outputs WHERE case_id=? AND id=?').get(caseId, input.id)
    if (!row) reject('output_missing', '未找到该分析产出', 404)
    return { output: caseOutputView(row) }
  }
  const outputs = (input.kind ? [input.kind] : OUTPUT_KINDS).map((kind) => {
    const rows = env.db.prepare('SELECT * FROM case_analysis_outputs WHERE case_id=? AND kind=? ORDER BY version DESC').all(caseId, kind)
    if (!rows.length) return { kind, latest: null, versions: [] }
    if (Number.isInteger(input.version)) {
      const row = rows.find((item) => item.version === input.version)
      if (!row) reject('output_missing', '未找到该版本分析产出', 404)
      return { kind, latest: caseOutputView(rows[0]), selected: caseOutputView(row), versions: rows.map((r) => ({ id: r.id, version: r.version, createdAt: r.created_at, createdBy: r.created_by })) }
    }
    return { kind, latest: caseOutputView(rows[0]), versions: rows.map((r) => ({ id: r.id, version: r.version, createdAt: r.created_at, createdBy: r.created_by, coverage: safeJson(r.coverage_json, {}) })) }
  })
  return { kinds: OUTPUT_KINDS, outputs }
}
