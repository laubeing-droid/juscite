import { randomUUID, createHash } from 'node:crypto'
import { reject } from '../../communication.js'
import { assembleDocx, publishWord, originalWord } from '../../case-output.js'
import { pdfRunner } from '../../evidence-segments.js'

const memoHash = (row) => createHash('sha256').update(JSON.stringify(row)).digest('hex')
const conflict = () => reject('memo_changed', '原件、卷目、转录或页卡已换版，请重新生成', 409)
const invalid = (msg) => reject('memo_invalid', msg, 422)
const title = (text) => ({ kind: 'heading', text })
const paragraph = (text) => ({ kind: 'text', text })
const ownerOf = (actor) => JSON.stringify([actor.organizationId, actor.principalId])

const persistTask = (db, task) =>
  db.prepare('UPDATE review_memo_tasks SET state=?,metadata=? WHERE id=?').run(task.status, JSON.stringify(task), task.id)
const loadBlocks = (db, id) =>
  db.prepare('SELECT data FROM review_memo_blocks WHERE task_id=? ORDER BY rowid').all(id).map((r) => JSON.parse(r.data))
const saveBlockCheckpoint = (db, task, row) =>
  db.prepare('INSERT INTO review_memo_blocks VALUES(?,?,?)').run(task.id, row.materialId, JSON.stringify(row))

function loadMemoTask(st, caseId, id, actor) {
  const r = st.db.prepare('SELECT state,metadata FROM review_memo_tasks WHERE id=? AND case_id=? AND owner=?').get(id, caseId, ownerOf(actor))
  if (!r) reject('memo_not_found', '未找到本人的本案笔录任务', 404)
  return st.workers.get(id)?.task ?? { ...JSON.parse(r.metadata), status: r.state }
}

async function readMemoSource(st, caseId, choice, actor, signal) {
  const state = await st.materialPages.read({ caseId, volumeId: choice.volume }, actor, signal, 'export')
  const material = state.items.find((i) => i.id === choice.materialId)
  if (!material) conflict()
  const { rows } = st.materialPages.range(state, { material_uid: choice.materialId })
  const pages = rows.map(({ physicalPage: page, status, layers }) => ({
    page, blank: status === 'blank', failed: !['ok', 'blank'].includes(status),
    versions: Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, v.revision])),
  }))
  const revision = memoHash([state.sha, state.revision, pages, rows.map((r) => r.layers)])
  const info = {
    volume: choice.volume, materialId: material.id, name: state.file.name, type: choice.type,
    sha: state.sha, pages, revision, images: !!choice.images, count: state.count,
  }
  if (choice.revision && choice.revision !== revision) conflict()
  return { rows, info }
}

async function verifyMemoTask(st, task, actor, signal) {
  for (const v of task.volumes) await readMemoSource(st, task.caseId, v, actor, signal)
  await st.comms.recheck(actor, task.caseId, 'edit', signal)
}

function appendPageBody(body, type, layers) {
  const current = (k) => (layers[k]?.status === 'current' ? layers[k] : null)
  const transcript = layers.transcript.text
  const cite = current('citation'), memo = current('memo'), understanding = current('understanding')
  if (type === '言词') {
    body.push(paragraph('逐字转录 · 原字、否定词及存疑标记照录'), paragraph(transcript))
    if (transcript.includes('□')) body.push(paragraph('□ 处待核原件'))
    if (memo) body.push(paragraph('笔录修订稿 r' + memo.revision + '（不替换转录）'), paragraph(memo.text))
  } else {
    const lines = transcript.split(/\r?\n/)
    if (type === '表格' && lines.some((s) => s.includes('\t'))) {
      const grid = lines.map((s) => s.split('\t'))
      if (grid.some((a) => a.length > 30) || grid.length > 5000) invalid('表格过大，请分卷')
      body.push({ kind: 'table', rows: grid })
    } else body.push(paragraph('事实内容 · 原件摘录，未核实'), paragraph(transcript))
    body.push(
      paragraph('保真摘要 · ' + (understanding?.text || '未登记理解，待核')),
      paragraph('来源陈述 · ' + (cite?.kind === '当事人陈述' ? cite.text : '待核')),
      paragraph('裁判认定 · ' + (cite?.kind === '裁判认定' ? cite.text : '待核')),
      paragraph('律师分析与证明目的 · ' + (memo?.text || '待律师补充')),
    )
  }
  if (cite) body.push(paragraph([cite.kind, cite.speaker, cite.time, cite.text, cite.source].filter(Boolean).join(' · ')))
}

async function appendPageImage(body, st, task, info, page, fileRef, signal) {
  fileRef.file ??= await st.comms.interviewEvidence(task.caseId, { id: info.volume, sha256: info.sha }, true)
  const { file } = fileRef
  if (/\.pdf$/i.test(file.filename)) {
    const run = await pdfRunner()
    const result = await run('preview', [{ name: file.filename, bytes: Buffer.from(file.base64, 'base64') }], { page }, signal)
    body.push({ kind: 'image', base64: result.info.image })
  } else if (/\.(png|jpe?g)$/i.test(file.filename)) {
    body.push({ kind: 'image', base64: file.base64 })
  } else {
    invalid('本卷不支持插图，请改选 PDF 或图像')
  }
}

async function composeMemoBlock(st, task, info, actor, signal) {
  const { rows } = await readMemoSource(st, task.caseId, info, actor, signal)
  const { materialId, volume, type, revision } = info
  const sources = [], body = [title(info.name + ' · ' + type + ' · 原件共 ' + info.count + ' 页')]
  const fileRef = { file: null }
  for (const row of rows) {
    const { physicalPage: page, layers, status } = row
    body.push(paragraph('原页 ' + page + ' · ' + volume + ' · 转录 r' + layers.transcript.revision))
    if (status !== 'ok') { body.push(paragraph(status === 'blank' ? '空白页' : '缺页或识别失败，待补')); continue }
    sources.push({ materialId, volume, type, revision, page })
    appendPageBody(body, type, layers)
    if (info.images) await appendPageImage(body, st, task, info, page, fileRef, signal)
  }
  return { caseId: task.caseId, materialId, outputRevision: task.outputRevision, sources, body, checkpoint: randomUUID() }
}

async function executeMemoJob(st, job, actor, pauseAfter) {
  const { task, control: { signal } } = job
  try {
    const saved = loadBlocks(st.db, task.id), content = []
    for (const v of task.volumes) {
      signal.throwIfAborted()
      const existing = saved.find((r) => r.materialId === v.materialId)
      if (existing) { content.push(existing); continue }
      if (job.pause) break
      const row = await composeMemoBlock(st, task, v, actor, signal)
      await st.comms.recheck(actor, task.caseId, 'edit', signal)
      signal.throwIfAborted()
      saveBlockCheckpoint(st.db, task, row)
      content.push(row)
      if (pauseAfter === content.length) job.pause = true
      if (job.pause) break
      await new Promise((resolve) => setImmediate(resolve))
    }
    signal.throwIfAborted()
    if (job.pause) { task.status = 'paused'; return }
    await verifyMemoTask(st, task, actor, signal)
    task.coverage = st.checkMemoCoverage(task, content, task)
    if (task.coverage.status !== 'complete') { task.status = 'partial'; return }
    task.status = 'assembling'
    persistTask(st.db, task)
    const assembled = [title('阅卷笔录'), paragraph('审查尺度 · ' + task.scale), paragraph('来源版本 ' + task.outputRevision)]
    for (const [i, block] of content.entries()) { if (i) assembled.push({ kind: 'page' }); assembled.push(...block.body) }
    const bytes = await assembleDocx({ blocks: assembled, template: task.template, sourceRevision: task.outputRevision }, signal)
    await verifyMemoTask(st, task, actor, signal)
    signal.throwIfAborted()
    job.publishing = true
    task.document = await publishWord(st.comms, actor, signal, task.caseId, '阅卷笔录.docx', bytes)
    await verifyMemoTask(st, task, actor, signal)
    task.status = 'completed'
  } catch (e) {
    task.status = signal.aborted ? 'cancelled' : e.code === 'memo_changed' ? 'stale' : 'failed'
    task.error = e.code || 'memo_failed'
  } finally { persistTask(st.db, task); st.workers.delete(task.id) }
}

function runMemoJob(st, task, actor, pauseAfter) {
  if (st.closing || st.workers.has(task.id) || st.workers.size >= 2) reject('memo_busy', '任务正忙，请稍后重试', 409)
  task.status = 'running'
  delete task.error
  persistTask(st.db, task)
  const job = { task, control: new AbortController() }
  st.workers.set(task.id, job)
  job.finished = executeMemoJob(st, job, actor, pauseAfter)
}

async function startMemoTask(st, q, actor, signal) {
  const { caseId, template = 'litigation', scale = '逐页核读', materials } = q
  if (!Array.isArray(materials) || !materials.length || materials.length > 80 ||
    !['academic', 'litigation', 'legal-default'].includes(template) ||
    !['逐页核读', '争点核对', '证据审查'].includes(scale)) {
    invalid('请选择材料、审查尺度及样式')
  }
  const volumes = []
  for (const v of materials) {
    if (!['言词', '文书', '表格', '图片'].includes(v.type) || volumes.some((w) => w.materialId === v.materialId)) {
      invalid('请确认材料类型并去重')
    }
    const { info } = await readMemoSource(st, caseId, v, actor, signal)
    if (volumes.some((w) => w.volume === v.volume && w.pages.some((x) => info.pages.some((y) => x.page === y.page)))) {
      invalid('同一原页不可重复计入')
    }
    volumes.push(info)
  }
  const outputRevision = memoHash({ caseId, volumes, template, scale })
  const task = { caseId, id: randomUUID(), volumes, outputRevision, sourceRevision: outputRevision, template, scale, status: 'paused' }
  await st.comms.recheck(actor, caseId, 'edit', signal)
  if (st.closing || st.workers.size >= 2) reject('memo_busy', '任务正忙，请稍后重试', 409)
  st.db.prepare('INSERT INTO review_memo_tasks VALUES(?,?,?,?,?,?)').run(task.id, caseId, ownerOf(actor), task.status, JSON.stringify(task), Date.now())
  runMemoJob(st, task, actor, q.pauseAfter)
  return task
}

export async function dispatchMemoAction(st, q, actor, signal) {
  const { caseId, id, action } = q
  await st.access.must(caseId, 'export')
  if (action === 'list') {
    return { tasks: st.db.prepare('SELECT id,created FROM review_memo_tasks WHERE case_id=? AND owner=? ORDER BY created DESC').all(caseId, ownerOf(actor)) }
  }
  await st.access.must(caseId, 'edit')
  const task = action === 'start' ? await startMemoTask(st, q, actor, signal) : loadMemoTask(st, caseId, id, actor)
  if (action === 'pause' || action === 'cancel') {
    const job = st.workers.get(id)
    if (job?.publishing) reject('memo_publishing', '已开始登记成品，不能撤销', 409)
    if (action === 'cancel') {
      if (job) job.control.abort()
      else if (['paused', 'failed', 'partial'].includes(task.status)) { task.status = 'cancelled'; persistTask(st.db, task) }
    } else if (job) {
      if (task.status === 'assembling') reject('memo_assembling', '已完成逐件检查点，正在装配', 409)
      job.pause = true; task.status = 'pausing'
    }
    await job?.finished
  } else if (action === 'resume') {
    if (!['paused', 'failed', 'cancelled'].includes(task.status)) reject('memo_not_resumable', '任务当前不可恢复', 409)
    await verifyMemoTask(st, task, actor, signal)
    runMemoJob(st, task, actor, q.pauseAfter)
  } else if (!['status', 'start', 'download'].includes(action)) invalid('请选择笔录操作')
  const saved = loadBlocks(st.db, task.id)
  let stale = task.status === 'stale'
  if (!st.workers.has(task.id)) {
    try { await verifyMemoTask(st, task, actor, signal) } catch (e) {
      if (!['memo_changed', 'material_missing', 'material_changed'].includes(e.code)) throw e
      stale = true
    }
  }
  if (action === 'download') {
    if (stale || !task.document || task.status !== 'completed') reject('memo_unavailable', '成品未完成或来源已过期', 409)
    return originalWord(st.comms, caseId, task.document)
  }
  return {
    task: { ...task, ...(stale ? { status: 'stale', document: null } : {}), completed: saved.length },
    blocks: saved.map((r) => ({ ...r, body: r.body.filter((b) => b.kind !== 'image') })),
  }
}
