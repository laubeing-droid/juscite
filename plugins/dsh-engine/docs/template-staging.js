/**
 * Template staging admission channel — 模板 stage 准入通道（P01-W11）。
 *
 * 律师上传的模板先落临时副本并异步解析确认，显式「采纳（commit）」后才写入
 * 正式模板表 doc_templates；坏件保 error 可重试可移除；同会话重复上传即替换，
 * 被替换的老解析任务晚回按 generation 过滤丢弃，不回写新 slot。
 *
 * 来源登记（plugins/dsh-engine/PROVENANCE.md「docs 包 P01-W11」节同文）：
 *   来源仓库 juscite-doc-heuristics-261205-v0.3.24（无许可文件=未授予复制权）；
 *   原文件 source/out/main/index.js（stage 通道 :2050 通道名、:2671 建表、
 *   :30958-31091 状态机、:37318 commitStagedTemplate）。
 *   转写口径（工单 A0603）：临时副本状态机 staged/error/ready/committed 与
 *   处理代次过滤保留；DAO/文件归现 docs 同库（node:sqlite template_stagings
 *   表 + dbPath 邻接 template-staging/ 目录）；doc-heuristics按 session 单行 upsert 改为
 *   每上传一行（工单列闭集 + file_name），替换=旧行标 discarded；原
 *   updateCurrentStagedTemplate 的空 catch 按工单改直抛（DB 写失败具名
 *   「模板暂存数据库写入失败」）；云 contract 规则不搬（docs 模板域无对应
 *   概念，格式契约=不等 DOCX 版式验证，commit 由 learnFromDocx 确定性解析
 *   承担）；Electron/AppSettings 层零搬运。
 *   解析链复用现有 docx 解析（learn_template 同款 extractDocxParagraphs）：
 *   stage 只做结构确认与状态机推进，正文不落库（get 只公开文件名/状态/限制）。
 *
 * HTTP 面（挂载于 docs 的 /api/juscite-docs 前缀，exact 路由无路径参数，
 * id 走 body/query——平台惯例同 evidence-catalogs/get 动词路由形状）：
 *   GET/POST /templates/stage            暂存列表（?session_id=）／上传暂存
 *   POST     /templates/stage/retry      同 id 换代次重跑解析（仅 error）
 *   POST     /templates/stage/remove     删行删临时文件（committed 拒绝）
 *   POST     /templates/stage/commit     显式采纳→docs.learnFromDocx→正式模板
 *   GET      /templates/libreoffice      透传 legacy_office_worker candidates
 *                                        结果（路径/版本/分态）＋官方下载 URL
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { basename, delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const MAX_STAGED_BYTES = 64 * 1024 * 1024
const LIBREOFFICE_OFFICIAL_URL = 'https://www.libreoffice.org/'
const STAGE_LIMITS = '仅接受 .docx 原件（≤64MiB）；需含「标签：值」字段行，采纳时才学成正式模板'
const WORKER_TIMEOUT_MS = 120_000

/** doc-heuristics stagingRoot 同款：临时副本落 dbPath 邻接目录（docs.exportRoot() 反推 dbPath 目录）。 */
function stagingRootOf(docs) {
  const dir = join(dirname(docs.exportRoot()), 'template-staging')
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 定位 legacy_office_worker.py（libreoffice 状态路由透传用）。
 * 发现顺序与 docs/tools.js documentSkillRoot 同族：JUSCITE_SKILL_ROOTS 注入根 >
 * 打包 resources/skills > 开发组装树/资产源树（向上走 8 层）> 用户根。
 * 开发树优先于 out 组装树：assets-src 是单一真源（含本票新增 candidates 子命令），
 * out/ 是打包产物镜、可能滞后。
 */
function officeWorkerPath() {
  const roots = []
  for (const part of String(process.env.JUSCITE_SKILL_ROOTS ?? '').split(delimiter)) {
    const value = part.trim()
    if (value) roots.push(value)
  }
  roots.push(join(dirname(process.execPath), 'resources', 'skills'))
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let level = 0; level < 8; level += 1) {
    roots.push(join(dir, 'packaging', 'assets-src', 'skills'))
    roots.push(join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills'))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  roots.push(String(process.env.JUSCITE_USER_SKILL_ROOT ?? '').trim() || join(homedir(), '.juscite', 'skills'))
  for (const root of roots) {
    if (!existsSync(root)) continue
    let entries
    try {
      entries = readdirSync(root)
    } catch {
      continue
    }
    for (const entry of entries) {
      const skillDir = join(root, entry)
      try {
        if (!statSync(skillDir).isDirectory()) continue
      } catch {
        continue
      }
      const manifestPath = join(skillDir, 'skill.json')
      if (!existsSync(manifestPath)) continue
      let id = ''
      try {
        id = String(JSON.parse(readFileSync(manifestPath, 'utf8')).id ?? '')
      } catch {
        continue
      }
      if (id !== 'legal-document-formatting') continue
      const worker = join(skillDir, 'scripts', 'legacy_office_worker.py')
      if (existsSync(worker)) return worker
    }
  }
  return undefined
}

/** docs/tools.js pythonCandidates 同族（无 bundled python 分支）：env 覆盖 > python3/python > py -3。 */
function officePythonCandidates() {
  const seen = new Set()
  const out = []
  const add = (command, prefix = []) => {
    const value = String(command ?? '').trim()
    if (!value) return
    const key = `${value}\u0000${prefix.join('\u0000')}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ command: value, prefix })
  }
  add(process.env.JUSCITE_OFFICE_PYTHON)
  add(process.env.JUSCITE_SKILL_PYTHON)
  add(process.env.JUSCITE_PYTHON)
  add(process.env.JUSCITE_OCR_PYTHON)
  add('python3')
  add('python')
  if (process.platform === 'win32') add('py', ['-3'])
  return out
}

function runWorkerCandidates(python, workerPath) {
  return new Promise((resolveResult) => {
    let stdout = ''
    let settled = false
    let child
    try {
      child = spawn(python.command, [...python.prefix, '-X', 'utf8', workerPath, 'candidates'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch {
      resolveResult(undefined)
      return
    }
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > 1_000_000) child.kill()
    })
    const timer = setTimeout(() => child.kill(), WORKER_TIMEOUT_MS)
    child.on('error', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveResult(undefined)
    })
    child.on('close', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveResult(stdout)
    })
  })
}

/** tools.js parseWorkerJson 同款：向后找最后一行完整 JSON 对象（库噪声可能在前后）。 */
function lastJsonObject(stdout) {
  const lines = String(stdout).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index] ?? '')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      // 继续向前扫
    }
  }
  return undefined
}

function libreOfficeReason(report) {
  const { available, available_unverified, incompatible } = report.counts ?? {}
  if (available > 0) return ''
  if (available_unverified > 0) return `检测到疑似 LibreOffice 候选 ${available_unverified} 个，但 --version 探测超时或无输出，暂不能确认可用`
  if (incompatible > 0) return `本机只找到 OpenOffice（${incompatible} 个候选），与 DOC 模板解析不兼容`
  return '未在本机发现 LibreOffice（已检查注册表/PATH/常见安装目录）'
}

/**
 * 挂载模板 stage 准入通道与 LibreOffice 状态路由（工单签名：
 * mountTemplateStaging(ctx, { db, apiRoute, json, defineTool, docs })；
 * extractDocxParagraphs 为工单五键外的必要解析链注入——avoid 与 index.js
 * 循环 import，apply() 内已在作用域。ctx 参数按工单保留（本通道零定时器/
 * 零额外 disposer，cleanup 走 apiRoute 既有登记）。
 */
export function mountTemplateStaging(ctx, { db, apiRoute, json, docs, extractDocxParagraphs }) {
  db.exec(`CREATE TABLE IF NOT EXISTS template_stagings (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    material_revision INTEGER NOT NULL DEFAULT 0,
    generation INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'staged',
    error_code TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`)

  const now = () => new Date().toISOString()
  const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
  const rowOf = (id) => db.prepare('SELECT * FROM template_stagings WHERE id = ?').get(String(id || ''))
  /** DB 写失败直接抛具名错误（工单：不做空 catch、不返回 staged 假成功）。 */
  const dbWrite = (work) => {
    try {
      return work()
    } catch (error) {
      throw fail(`模板暂存数据库写入失败: ${error.message}`, 500)
    }
  }
  const toClient = (row) => ({
    id: row.id,
    session_id: row.session_id,
    generation: row.generation,
    material_revision: row.material_revision,
    status: row.status,
    error_code: row.error_code || '',
    file_name: row.file_name,
    limits: STAGE_LIMITS,
    created_at: row.created_at,
    updated_at: row.updated_at,
  })

  /* ------------------------------------------------------ 解析状态机 ---- */

  // 会话内进行中的解析任务（id → promise）。commit 显式等待；重启后 map 失忆，
  // 列表读面把无主 staged 行标 error 可重试（doc-heuristics getStagedTemplate 同语义）。
  const processing = new Map()

  /** 解析确认（复用 learn_template 的 docx 解析链；只确认结构，不建模板不落正文）。 */
  const runParse = async (row) => {
    try {
      const bytes = readFileSync(row.file_path)
      if (bytes.length > MAX_STAGED_BYTES) throw new Error('文件超过 64MiB 上限')
      await extractDocxParagraphs(bytes) // 非有效 DOCX 在此具名失败（现链为同步函数，await 语义不变）
      dbWrite(() => db.prepare("UPDATE template_stagings SET status='ready', error_code='', updated_at=? WHERE id=? AND generation=? AND status='staged'")
        .run(now(), row.id, row.generation))
    } catch (error) {
      dbWrite(() => db.prepare("UPDATE template_stagings SET status='error', error_code=?, updated_at=? WHERE id=? AND generation=? AND status='staged'")
        .run(`PARSE_FAILED: ${error.message}`, now(), row.id, row.generation))
    }
  }

  const startParse = (row) => {
    const task = (async () => {
      await new Promise((resolve) => setImmediate(resolve))
      const current = rowOf(row.id)
      // 代次过滤：行已被替换/删除/重跑换代 → 晚回丢弃，不回写 slot（工单 A0603）。
      if (!current || current.generation !== row.generation || current.status !== 'staged') return
      await runParse(current)
    })()
    processing.set(row.id, task)
    void task.finally(() => {
      if (processing.get(row.id) === task) processing.delete(row.id)
    })
    return task
  }

  /* ---------------------------------------------------------- 动作面 ---- */

  const stage = (input) => {
    const rawBase64 = String(input?.contentBase64 ?? '')
    if (rawBase64 === '') fail('缺少文件内容（contentBase64）')
    if (rawBase64.length > Math.ceil(MAX_STAGED_BYTES / 3) * 4) fail('请选择不超过64MiB的模板文件', 413)
    const bytes = Buffer.from(rawBase64, 'base64')
    if (!bytes.length || bytes.length > MAX_STAGED_BYTES || bytes.toString('base64') !== rawBase64) fail('模板文件数据无效')
    const fileName = basename(String(input?.filename ?? input?.file_name ?? '')).trim()
    if (!/\.docx$/i.test(fileName)) fail('请选择 .docx 模板文件')
    const sessionId = String(input?.session_id ?? input?.sessionId ?? '').trim() || 'docs-panel'
    const requestedRevision = Number(input?.material_revision)
    const materialRevision = Number.isSafeInteger(requestedRevision) && requestedRevision > 0 ? requestedRevision : null

    const id = `stage-${randomUUID()}`
    const dir = join(stagingRootOf(docs), id)
    mkdirSync(dir, { recursive: true })
    const target = join(dir, fileName)
    writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 })
    let row
    try {
      row = dbWrite(() => {
        db.exec('BEGIN IMMEDIATE')
        try {
          const stamp = now()
          const previous = db.prepare("SELECT id, file_path FROM template_stagings WHERE session_id=? AND status IN ('staged','error','ready')").all(sessionId)
          const maxGeneration = Number(db.prepare('SELECT COALESCE(MAX(generation),0) AS g FROM template_stagings WHERE session_id=?').get(sessionId).g) + 1
          const generation = maxGeneration
          const revision = materialRevision ?? generation
          // 替换 slot：同会话未采纳旧行一律 discarded（临时文件随后删除）。
          db.prepare("UPDATE template_stagings SET status='discarded', error_code='REPLACED', updated_at=? WHERE session_id=? AND status IN ('staged','error','ready')")
            .run(stamp, sessionId)
          db.prepare(`INSERT INTO template_stagings
            (id, session_id, material_revision, generation, status, error_code, file_path, file_name, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'staged', '', ?, ?, ?, ?)`)
            .run(id, sessionId, revision, generation, target, fileName, stamp, stamp)
          db.exec('COMMIT')
          for (const old of previous) {
            if (old.file_path) rmSync(dirname(old.file_path), { recursive: true, force: true })
          }
          return db.prepare('SELECT * FROM template_stagings WHERE id=?').get(id)
        } catch (error) {
          try { db.exec('ROLLBACK') } catch { /* 事务未开时回滚无意义 */ }
          throw error
        }
      })
    } catch (error) {
      rmSync(dir, { recursive: true, force: true })
      throw error
    }
    startParse(row)
    return { ok: true, staged: toClient(row) }
  }

  const retry = (id) => {
    const row = rowOf(id)
    if (!row) fail('暂存记录不存在', 404)
    if (row.status !== 'error') fail('仅解析失败的暂存模板可重试', 409)
    if (processing.has(row.id)) fail('上一次解析仍在进行，请稍候', 409)
    // 同 id 换代次重跑：旧代次晚回被 generation 过滤丢弃。
    const generation = row.generation + 1
    dbWrite(() => db.prepare("UPDATE template_stagings SET generation=?, status='staged', error_code='', updated_at=? WHERE id=?")
      .run(generation, now(), row.id))
    startParse(rowOf(row.id))
    return { ok: true, staged: toClient(rowOf(row.id)) }
  }

  const remove = (id) => {
    const row = rowOf(id)
    if (!row) fail('暂存记录不存在', 404)
    if (row.status === 'committed') fail('已采纳的模板请在正式模板列表管理', 409)
    dbWrite(() => db.prepare('DELETE FROM template_stagings WHERE id=?').run(row.id))
    if (row.file_path) rmSync(dirname(row.file_path), { recursive: true, force: true })
    return { ok: true, id: row.id }
  }

  const commit = async (id, input = {}) => {
    let row = rowOf(id)
    if (!row) fail('暂存记录不存在', 404)
    if (row.status === 'committed') fail('该模板已采纳', 409)
    if (row.status === 'discarded') fail('该暂存已被新上传替换，不能采纳', 409)
    const inflight = processing.get(row.id)
    if (inflight) await inflight // 「用模板生成/采纳」才等待解析完成；聊天不阻塞
    row = rowOf(row.id)
    if (row.status === 'staged') {
      // 进程重启后任务失忆：就地补一次解析再采纳。
      await runParse(row)
      row = rowOf(row.id)
    }
    if (row.status !== 'ready') fail(`模板解析未就绪（${row.status}${row.error_code ? `：${row.error_code}` : ''}），请先重试`, 409)
    const name = String(input?.name ?? '').trim() || row.file_name.replace(/\.docx$/i, '') || '未命名模板'
    let learned
    try {
      learned = docs.learnFromDocx(row.file_path, { name, kind: String(input?.kind ?? '').trim() || '其他' })
    } catch (error) {
      dbWrite(() => db.prepare("UPDATE template_stagings SET status='error', error_code=?, updated_at=? WHERE id=? AND status='ready'")
        .run(`COMMIT_FAILED: ${error.message}`, now(), row.id))
      throw fail(`模板采纳失败: ${error.message}`)
    }
    dbWrite(() => db.prepare("UPDATE template_stagings SET status='committed', file_path='', error_code='', updated_at=? WHERE id=?")
      .run(now(), row.id))
    if (row.file_path) rmSync(dirname(row.file_path), { recursive: true, force: true })
    // 来源版本=采纳时的 material_revision（临时副本删行不删账：行保留 committed 态）。
    return { ok: true, template: learned.template, source_revision: row.material_revision, generation: row.generation }
  }

  const list = (query) => {
    // 重启自愈（doc-heuristics getStagedTemplate 同语义）：无主 staged 行=上次解析中断。
    for (const row of db.prepare("SELECT id FROM template_stagings WHERE status='staged'").all()) {
      if (!processing.has(row.id)) {
        dbWrite(() => db.prepare("UPDATE template_stagings SET status='error', error_code='PARSE_INTERRUPTED: 上次解析未完成（进程重启），可重试', updated_at=? WHERE id=? AND status='staged'")
          .run(now(), row.id))
      }
    }
    const sessionId = String(query?.session_id ?? query?.sessionId ?? '').trim()
    const rows = sessionId
      ? db.prepare('SELECT * FROM template_stagings WHERE session_id=? ORDER BY generation DESC').all(sessionId)
      : db.prepare('SELECT * FROM template_stagings ORDER BY session_id ASC, generation DESC').all()
    return { ok: true, items: rows.map(toClient) }
  }

  /* ------------------------------------------------ LibreOffice 状态面 ---- */

  // 短缓存（doc-heuristics NEGATIVE_CACHE_TTL 同量级）：页面轮询不反复全盘探测。
  let libreCache
  let libreCacheAt = 0
  const LIBRE_CACHE_MS = 10_000
  const libreOfficeStatus = async () => {
    if (libreCache && Date.now() - libreCacheAt < LIBRE_CACHE_MS) return libreCache
    const workerPath = officeWorkerPath()
    let report
    if (workerPath) {
      for (const python of officePythonCandidates()) {
        const stdout = await runWorkerCandidates(python, workerPath)
        const parsed = stdout === undefined ? undefined : lastJsonObject(stdout)
        if (parsed && Array.isArray(parsed.candidates)) {
          report = parsed
          break
        }
      }
    }
    if (!report) {
      report = {
        status: 'ok',
        operation: 'libreoffice-candidates',
        candidates: [],
        counts: { available: 0, available_unverified: 0, incompatible: 0 },
        reason: workerPath
          ? '本机没有可用的 Python 运行时，无法执行 LibreOffice 探测'
          : '未找到文书格式化技能资产（legacy_office_worker.py），无法执行 LibreOffice 探测',
      }
    } else {
      report.reason = libreOfficeReason(report)
    }
    report.download_url = LIBREOFFICE_OFFICIAL_URL
    libreCache = report
    libreCacheAt = Date.now()
    return report
  }

  /* ------------------------------------------------------------ 路由 ---- */

  apiRoute('/templates/stage', ['GET', 'POST'], async (request) => json(
    request.method === 'GET'
      ? list(Object.fromEntries(new URL(request.url).searchParams))
      : stage(await request.json()),
  ))
  apiRoute('/templates/stage/retry', ['POST'], async (request) => json(retry((await request.json()).id)))
  apiRoute('/templates/stage/remove', ['POST'], async (request) => json(remove((await request.json()).id)))
  apiRoute('/templates/stage/commit', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await commit(body.id, body))
  })
  apiRoute('/templates/libreoffice', ['GET'], async () => json(await libreOfficeStatus()))
}
