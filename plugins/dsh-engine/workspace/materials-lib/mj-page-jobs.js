import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DOC_WORKER_EXTRACTOR_VERSION, parseDefaults, resolveParserOptions } from '../extract.mjs'
import { extractIntakeDocument, isSpreadsheetFilename } from '../intake-document.js'
import { IMAGE_EXTENSION_SET, ensureDirSync, err, nowIso } from './mat-common.js'

const pageJobActive = new Set(['queued', 'running', 'pausing', 'cancelling'])
const networkErrors = new Set(['ECONNRESET', 'ENETUNREACH', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'])

function parseSettings(input, previous, configVersion) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['parser', 'ocr', 'table'].includes(key)) ||
      ['ocr', 'table'].some(key => key in input && typeof input[key] !== 'boolean')) {
    err('material_settings_invalid', '仅可设置解析器、识别和表格摘要')
  }
  const parser = input.parser ?? previous.parser
  if (!['local', 'native'].includes(parser)) err('material_component_unavailable', '解析组件未安装')
  return {
    parser, configVersion, options: { ocr: input.ocr ?? previous.options.ocr },
    enrichers: (input.table ?? previous.enrichers.includes('table')) ? ['table'] : [],
  }
}

function handleRowError(ctx, job, row, phase, error, state, timer, signal, width) {
  if (signal.aborted) {
    row.state = job.state === 'cancelling' ? 'cancelled' : 'interrupted'
    ctx.checkpoint(job, row)
    return
  }
  if (error.code === 'material_case_denied' || error.code === 'material_model_changed') {
    row.state = 'failed'; row.error = error.code; ctx.checkpoint(job, row)
    throw error
  }
  if (error.code === 'extract_worker_TABLE_LIMIT') {
    row.state = 'failed'; row.error = 'material_table_limit'; ctx.checkpoint(job, row)
    return
  }
  if (error.code === 'material_model_unavailable') {
    state.stopped.add(phase); state.missingModel = true
    row.state = 'partial'; row.error = error.code; ctx.checkpoint(job, row)
    return
  }
  const status = error.status ?? error.statusCode ?? error.workspaceStatus
  const transient = [429, 503].includes(status) || (!status && networkErrors.has(error.cause?.code ?? error.code))
  if (!timer.aborted && transient && width > 1) state.retry.add(row)
  if (phase !== 'local' && [401, 403].includes(status)) state.stopped.add(phase)
  row.state = 'failed'
  row.error = timer.aborted ? 'material_page_timeout' : error.code === 'material_stale' ? error.code
    : Number.isInteger(status) ? 'material_http_' + status : transient ? 'material_network' : 'material_' + phase + '_failed'
  ctx.checkpoint(job, row)
}

async function processMaterialRow(ctx, job, row, phase, action, state, signal, auth, width) {
  row.attempts++
  row.phaseAttempts[phase] = (row.phaseAttempts[phase] ?? 0) + 1
  row.phase = phase; row.state = 'running'; delete row.error
  ctx.checkpoint(job, row)
  const timer = AbortSignal.timeout(ctx.timeoutMs)
  const current = AbortSignal.any([timer, signal])
  try {
    if (ctx.verifyAccess) await ctx.verifyAccess(job.caseId, auth, current)
    current.throwIfAborted()
    const result = await action(current)
    current.throwIfAborted()
    if (ctx.verifyAccess) await ctx.verifyAccess(job.caseId, auth, current)
    current.throwIfAborted()
    if (ctx.verifyAccess) ctx.checkSource(job.caseId, job.volumes[row.volume - 1])
    if (phase === 'model') {
      if (!result?.trim()) err('material_model_empty', '模型未返回页卡')
      row.card = result; row.state = 'done'
    } else {
      row.text = result.text ?? ''; row.truncated = !!result.truncated; row.localDone = true
      if (phase === 'ocr') row.ocrDone = true
      if (result.table) { row.table = result.table; row.summaryOnly = true }
      row.state = 'partial'
    }
    ctx.checkpoint(job, row)
  } catch (error) {
    handleRowError(ctx, job, row, phase, error, state, timer, signal, width)
  }
}

async function runBatchStage(ctx, job, batch, signal, consent, auth, state, width) {
  const results = await Promise.allSettled(batch.filter(r => !r.localDone).map(r =>
    processMaterialRow(ctx, job, r, 'local', s => ctx.local(r, s, job), state, signal, auth, width)))
  const rejected = results.find(r => r.status === 'rejected')
  if (rejected) throw rejected.reason
  for (const row of batch) {
    if (signal.aborted || job.state !== 'running') break
    if (!row.localDone || state.retry.has(row)) continue
    if (!row.text.trim() && row.config.options.ocr && !row.ocrDone && !state.stopped.has('ocr') &&
        (IMAGE_EXTENSION_SET.has(row.config.extension) || row.config.extension === '.pdf')) {
      await processMaterialRow(ctx, job, row, 'ocr', s => ctx.ocr(row, s, job), state, signal, auth, width)
      if (row.state === 'failed' || signal.aborted || job.state !== 'running') continue
    }
    if (isSpreadsheetFilename(job.volumes[row.volume - 1].name) && !row.table?.digest && consent) {
      row.state = 'partial'; row.error = 'material_table_summary_required'; ctx.checkpoint(job, row); continue
    }
    if (row.text.trim() && !row.truncated && consent && ctx.model && !state.stopped.has('model')) {
      await processMaterialRow(ctx, job, row, 'model', s => {
        ctx.checkSource(job.caseId, job.volumes[row.volume - 1])
        return extractIntakeDocument({ caseId: job.caseId, text: row.table?.digest ?? row.text, materialId: row.materialId, page: row.page, memoryPolicy: job.memoryPolicy },
          { stage: 'model', signal: s, model: input => ctx.model(input, auth) })
      }, state, signal, auth, width)
    } else {
      row.state = 'partial'
      row.error = !row.text.trim() ? 'material_text_missing' : row.truncated ? 'material_truncated'
        : !state.missingModel && state.stopped.has('model') ? 'material_model_denied' : 'material_model_unavailable'
      ctx.checkpoint(job, row)
    }
  }
}

async function runRounds(ctx, job, rows, signal, consent, auth) {
  const state = { stopped: new Set(), missingModel: false, retry: new Set() }
  for (const item of job.volumes) ctx.checkSource(job.caseId, item)
  let todo = rows
  for (const width of [8, 4, 1]) {
    if (!todo.length || signal.aborted || job.state !== 'running') break
    state.retry = new Set()
    for (let i = 0; i < todo.length && job.state === 'running' && !signal.aborted; i += width) {
      await runBatchStage(ctx, job, todo.slice(i, i + width), signal, consent, auth, state, width)
    }
    todo = [...state.retry]
  }
}

function advanceSlot(ctx) {
  if (ctx.running || ctx.closed || !ctx.slots.size) return
  const { job, controller, rows, consent, auth } = ctx.slots.values().next().value
  job.state = 'running'; ctx.save(job)
  ctx.running = runRounds(ctx, job, rows, controller.signal, consent, auth).then(() => {
    if (controller.signal.aborted) job.state = ctx.closed && job.state !== 'cancelling' ? 'interrupted' : 'cancelled'
    else if (job.state === 'pausing') job.state = 'paused'
    else {
      const all = ctx.pages(job)
      job.state = all.every(r => r.state === 'done') ? 'done' : all.every(r => r.state === 'failed') ? 'failed' : 'partial'
      if (job.state === 'done') job.cardRevision = randomBytes(16).toString('hex')
    }
  }, error => {
    job.state = 'failed'
    job.error = ['material_stale', 'material_model_changed', 'material_case_denied'].includes(error.code) ? error.code : 'material_run_failed'
  }).finally(() => {
    ctx.save(job); ctx.slots.delete(job.caseId); ctx.running = null; advanceSlot(ctx)
  })
}

function enqueuePageJob(ctx, job, rows, body, auth) {
  if (ctx.closed || ctx.slots.has(job.caseId)) err('material_case_busy', '本案已有运行或排队中的作业', 409)
  if (!rows.length) err('material_no_pending_pages', '没有符合条件的待处理页', 409)
  delete job.error; delete job.memo; delete job.cardRevision
  job.state = 'queued'
  ctx.db.exec('BEGIN')
  try {
    ctx.save(job)
    for (const row of rows) ctx.checkpoint(job, row)
    ctx.db.exec('COMMIT')
  } catch (error) { ctx.db.exec('ROLLBACK'); throw error }
  if (ctx.verifyAccess) auth.registry = job.volumes.some(v => v.storage === 'registry')
  ctx.slots.set(job.caseId, { job, rows, controller: new AbortController(), consent: body.allowModel === true, auth })
  setImmediate(() => advanceSlot(ctx))
  return { taskId: job.taskId, state: job.state }
}

function startCaseExtraction(ctx, type, body, materials, auth) {
  const { caseId } = body
  const defaults = ctx.settings()
  const config = parseSettings(body.overrides ?? {}, defaults, defaults.configVersion)
  const volumes = materials.map(({ materialId, name, revision, path, pages, storage }, i) => ({
    storage, materialId, name, revision, path, volume: i + 1, pages: pages.length ? pages.map(p => p.page) : [1],
  }))
  if (!volumes.length || new Set(volumes.map(v => v.materialId)).size !== volumes.length) err('material_selection_invalid', '请选择不重复的已登记材料')
  const signature = JSON.stringify([type, volumes, config, body.allowModel === true, DOC_WORKER_EXTRACTOR_VERSION, auth?.modelVersion])
  const active = ctx.slots.get(caseId)?.job
  if (active && active.signature === signature && active.state !== 'cancelling' && body.force !== true) return { taskId: active.taskId, state: active.state, reused: true }
  if (active) err('material_case_busy', '本案正在处理其他作业', 409)
  const existing = ctx.runs(caseId).find(j => j.signature === signature && !['cancelled', 'failed'].includes(j.state))
  if (existing && body.force !== true) {
    for (const v of volumes) ctx.checkSource(caseId, v)
    return { taskId: existing.taskId, state: existing.state, reused: true }
  }
  const job = { taskId: randomBytes(16).toString('hex'), caseId, type, signature, config, volumes, extractorVersion: DOC_WORKER_EXTRACTOR_VERSION, modelVersion: auth?.modelVersion, createdAt: nowIso(), memoryPolicy: 'none' }
  const rows = volumes.flatMap(v => {
    const selected = resolveParserOptions(v.name, config)
    if (!selected.available) err(selected.reason, '所选材料的解析器不可用', 422)
    return v.pages.map(page => ({ materialId: v.materialId, revision: v.revision, volume: v.volume, page, state: 'queued', attempts: 0, phaseAttempts: {}, config: selected }))
  })
  return enqueuePageJob(ctx, job, rows, body, auth)
}

function controlPageJob(ctx, action, body, auth) {
  const { caseId, taskId } = body
  const slot = ctx.slots.get(caseId)
  if (slot && slot.job.taskId === taskId) {
    const { job, controller } = slot
    if (!['pause', 'cancel'].includes(action) || job.state === 'cancelling') err('material_case_busy', '当前作业未结束', 409)
    if (job.state === 'queued') { ctx.slots.delete(caseId); job.state = action === 'cancel' ? 'cancelled' : 'paused' }
    else { job.state = action === 'cancel' ? 'cancelling' : 'pausing'; if (action === 'cancel') controller.abort('user-stop') }
    ctx.save(job)
    return { taskId, state: job.state }
  }
  const job = ctx.runs(caseId).find(j => j.taskId === taskId)
  if (!job) err('material_job_missing', '本案无此作业', 404)
  if (['pause', 'cancel'].includes(action)) {
    if (action !== 'cancel' || !['paused', 'interrupted'].includes(job.state)) err('material_not_running', '作业未在运行', 409)
    job.state = 'cancelled'; ctx.save(job)
    return { taskId, state: job.state }
  }
  if (job.state === 'cancelled') err('material_cancelled', '作业已取消', 409)
  for (const item of job.volumes) ctx.checkSource(caseId, item)
  const all = ctx.pages(job)
  if (action === 'memo') {
    if (job.state !== 'done' || !job.cardRevision || job.cardRevision !== body.cardRevision) err('material_cards_incomplete', '页卡未完成或版本不符', 409)
    job.memo = { cardRevision: job.cardRevision, text: all.map(r => '第' + r.volume + '卷 第' + r.page + '页\n' + r.card).join('\n\n') }
    ctx.save(job)
    return { taskId, memo: job.memo }
  }
  if (job.extractorVersion && job.extractorVersion !== DOC_WORKER_EXTRACTOR_VERSION) err('material_stale', '解析器版本变化，请重建作业', 409)
  if (body.allowModel && job.modelVersion && auth?.modelVersion !== job.modelVersion) err('material_model_changed', '模型配置已变化，请开始新作业', 409)
  const force = body.force === true && action === 'resume'
  const selected = all.filter(r => (!body.materialId || body.materialId === r.materialId) && (action === 'recover-failed-pages' ? r.state === 'failed' : force || r.state !== 'done'))
  for (const row of selected) {
    if (force || row.config.enrichers.includes('table') && !row.table?.digest) {
      for (const key of ['text', 'localDone', 'ocrDone', 'card', 'table', 'summaryOnly', 'truncated']) delete row[key]
    }
    row.state = 'queued'; delete row.error
  }
  if (!job.modelVersion && auth?.modelVersion) job.modelVersion = auth.modelVersion
  return enqueuePageJob(ctx, job, selected, body, auth)
}

export function createMaterialPageJobs({ dataDir, checkSource, local, ocr, model, verifyAccess, timeoutMs = 120000 }) {
  const dir = ensureDirSync(join(dataDir, 'workspace-data', 'material-jobs'))
  const db = new DatabaseSync(join(dir, 'pages.db'))
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000')
  db.exec('CREATE TABLE IF NOT EXISTS material_runs(id TEXT PRIMARY KEY, case_id TEXT, body TEXT);' +
    'CREATE TABLE IF NOT EXISTS material_pages(job_id TEXT,material_id TEXT,volume INTEGER,page INTEGER,state TEXT,attempts INTEGER,result_ref TEXT,source_revision TEXT,PRIMARY KEY(job_id,material_id,page));' +
    'CREATE TABLE IF NOT EXISTS material_settings(id INTEGER PRIMARY KEY, body TEXT)')
  const ctx = {
    db, checkSource, local, ocr, model, verifyAccess, timeoutMs, slots: new Map(), running: null, closed: false,
    save: job => db.prepare('INSERT INTO material_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(job.taskId, job.caseId, JSON.stringify(job)),
    checkpoint: (job, row) => db.prepare('INSERT OR REPLACE INTO material_pages VALUES(?,?,?,?,?,?,?,?)').run(job.taskId, row.materialId, row.volume, row.page, row.state, row.attempts, JSON.stringify(row), row.revision),
    pages: job => db.prepare('SELECT result_ref FROM material_pages WHERE job_id=? ORDER BY volume,page').all(job.taskId).map(v => JSON.parse(v.result_ref)),
    runs: caseId => db.prepare('SELECT body FROM material_runs WHERE case_id=? ORDER BY rowid DESC').all(caseId).map(v => JSON.parse(v.body)),
    settings: () => JSON.parse(db.prepare('SELECT body FROM material_settings WHERE id=1').get()?.body ?? 'null') ?? parseDefaults,
  }
  for (const { body } of db.prepare('SELECT body FROM material_runs').all()) {
    const job = JSON.parse(body)
    if (pageJobActive.has(job.state)) { job.state = job.state === 'cancelling' ? 'cancelled' : 'interrupted'; ctx.save(job) }
  }
  return {
    startCaseExtraction: (type, body, materials, auth) => startCaseExtraction(ctx, type, body, materials, auth),
    control: (action, body, auth) => controlPageJob(ctx, action, body, auth),
    settings: ctx.settings,
    configure(input) {
      const old = ctx.settings(), next = parseSettings(input, old, old.configVersion + 1)
      db.prepare('INSERT OR REPLACE INTO material_settings VALUES(1,?)').run(JSON.stringify(next))
      return next
    },
    list(caseId) {
      return ctx.runs(caseId).map(({ signature, ...job }) => {
        const rows = ctx.pages(job)
        const items = job.volumes.map(v => {
          const matches = rows.filter(r => r.materialId === v.materialId)
          const state = matches.every(r => r.state === 'done') ? 'done' : matches.some(r => r.state === 'failed') ? 'failed' : matches.every(r => r.state === 'queued') ? 'queued' : 'partial'
          return { materialId: v.materialId, name: v.name, state, attempts: matches.reduce((n, r) => n + r.attempts, 0), pages: matches }
        })
        return { ...job, items }
      })
    },
    async close() {
      ctx.closed = true
      for (const { controller } of ctx.slots.values()) controller.abort('disposed')
      await ctx.running
      db.close()
    },
  }
}
