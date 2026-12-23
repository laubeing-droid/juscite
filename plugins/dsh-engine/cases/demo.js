/**
 * P12-W52（A0614）：内置演示案件一键体验 + 一次安装防复种。
 *
 * 来源：juscite-UpstreamDoc-261205-v1.3.7（**NONE / 无许可文件**，见 assets/demo-case/.../SOURCE.md，不得标为 MIT）
 *   参考 out-tests/main/services/demoService.js 显式创建与只回滚本次目录算法。
 *   六份虚构资产随包位于 assets/demo-case/演示案件-民间借贷纠纷/。
 */
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NamedApiError } from './index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
export const DEMO_DATASET_VERSION = 'demo-private-lending-v1'
export const DEMO_ASSETS_DIR = join(HERE, 'assets', 'demo-case', '演示案件-民间借贷纠纷')

export const DEMO_ASSET_FILES = [
  '00-案件简介.txt',
  '01-证据清单.csv',
  '02-收条.txt',
  '03-微信聊天记录摘录.txt',
  '04-银行流水摘要.csv',
  '05-起诉状草稿.txt',
]

export const DEMO_PURPOSES = {
  '00-案件简介.txt': { purpose: '案件背景简介（虚构演示材料，非已核实事实）', section: 'statement', verified: false },
  '01-证据清单.csv': { purpose: '证据目录索引（待核对原件与证明对象）', section: 'excerpt', verified: false },
  '02-收条.txt': { purpose: '证明借贷合意、借款金额 20 万元及还款期限（虚构）', section: 'excerpt', verified: false },
  '03-微信聊天记录摘录.txt': { purpose: '反映催收经过及“利息我也认”表述（性质待核，不自动视为有效利率约定）', section: 'statement', verified: false },
  '04-银行流水摘要.csv': { purpose: '证明 20 万元交付及 2023-01-10 支付 5,000 元（5,000 元款项性质待核，未核实）', section: 'excerpt', verified: false },
  '05-起诉状草稿.txt': { purpose: '当事人诉讼主张草稿（LPR 四倍逾期利息主张仅系文书主张，非已核法律结论）', section: 'pleading', verified: false },
}

export function ensureDemoSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_installs (
      id TEXT PRIMARY KEY,
      dataset_version TEXT NOT NULL,
      case_id TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('completed', 'deleted')),
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS demo_materials (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      asset_name TEXT NOT NULL,
      copied_path TEXT NOT NULL,
      content_text TEXT NOT NULL,
      purpose TEXT NOT NULL,
      section_kind TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      fictional INTEGER NOT NULL DEFAULT 1,
      tag TEXT NOT NULL DEFAULT 'demo',
      created_at INTEGER NOT NULL
    );
  `)
}

export function seedDemoAssets() {
  return DEMO_ASSET_FILES.map((name) => {
    const fullPath = join(DEMO_ASSETS_DIR, name)
    if (!existsSync(fullPath)) {
      throw new NamedApiError('demo_asset_missing', `演示资产缺失：${name}`, 500)
    }
    const meta = DEMO_PURPOSES[name]
    return {
      name,
      sourcePath: fullPath,
      content: readFileSync(fullPath, 'utf8'),
      purpose: meta.purpose,
      sectionKind: meta.section,
      verified: false,
      fictional: true,
    }
  })
}

export function createDemoCase(registry, { confirmRebuild = false, failAfterCopyCount = -1 } = {}) {
  const db = registry.cases.db
  ensureDemoSchema(db)

  const active = db.prepare(
    "SELECT * FROM demo_installs WHERE dataset_version = ? AND state = 'completed' ORDER BY created_at DESC LIMIT 1",
  ).get(DEMO_DATASET_VERSION)
  if (active) {
    const stillExists = registry.cases.get(active.case_id)
    if (stillExists && stillExists.lifecycle !== 'trash' && stillExists.deleted_at === '') {
      const materials = db.prepare('SELECT * FROM demo_materials WHERE case_id = ? ORDER BY asset_name ASC').all(active.case_id)
      return { alreadySeeded: true, state: 'completed', caseId: active.case_id, installId: active.id, fictional: true, materials }
    }
    // 演示案已被删除，自动标记 install 为 deleted，且绝不自动补种
    db.prepare("UPDATE demo_installs SET state = 'deleted' WHERE id = ?").run(active.id)
  }

  const deletedRow = db.prepare(
    "SELECT * FROM demo_installs WHERE dataset_version = ? AND state = 'deleted' ORDER BY created_at DESC LIMIT 1",
  ).get(DEMO_DATASET_VERSION)
  if (deletedRow && confirmRebuild !== true) {
    return {
      alreadySeeded: true,
      state: 'deleted',
      rebuilt: false,
      caseId: deletedRow.case_id,
      message: '演示案件已被删除，不会自动补种；如需重新体验请确认后手动重建。',
    }
  }

  const assets = seedDemoAssets()
  const installId = `demo_${randomUUID().slice(0, 12)}`
  const createdCaseId = `case_demo_${randomUUID().slice(0, 8)}`
  const targetDir = registry.cases.caseRoot ? join(registry.cases.caseRoot, createdCaseId) : null
  let createdDir = null

  const tx = !db.isTransaction
  if (tx) db.exec('BEGIN IMMEDIATE')
  try {
    const created = registry.cases.create({
      id: createdCaseId,
      title: '演示：民间借贷纠纷（虚构）',
      party: '李慧（虚构）',
      owner: '演示律师',
      stage: 'intake',
    })
    if (targetDir) {
      mkdirSync(join(targetDir, 'evidence'), { recursive: true })
      createdDir = targetDir
    }
    const now = Date.now()
    const insMat = db.prepare(`INSERT INTO demo_materials
      (id, case_id, asset_name, copied_path, content_text, purpose, section_kind, verified, fictional, tag, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, 'demo', ?)`)
    const materials = []
    for (let i = 0; i < assets.length; i += 1) {
      const a = assets[i]
      if (failAfterCopyCount >= 0 && i === failAfterCopyCount) {
        throw new NamedApiError('demo_copy_failed', `模拟复制演示资产失败：${a.name}`, 500)
      }
      const matId = `dmat_${created.id}_${i + 1}`
      let copiedPath = a.sourcePath
      if (createdDir) {
        copiedPath = join(createdDir, 'evidence', a.name)
        copyFileSync(a.sourcePath, copiedPath)
      }
      insMat.run(matId, created.id, a.name, copiedPath, a.content, a.purpose, a.sectionKind, now)
      materials.push({
        id: matId,
        caseId: created.id,
        assetName: a.name,
        copiedPath,
        content: a.content,
        purpose: a.purpose,
        sectionKind: a.sectionKind,
        verified: false,
        fictional: true,
        tag: 'demo',
      })
    }
    db.prepare('INSERT INTO demo_installs (id, dataset_version, case_id, state, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(installId, DEMO_DATASET_VERSION, created.id, 'completed', now)
    registry.cases.appendAudit?.('demo.case.created', created.id, {
      installId,
      datasetVersion: DEMO_DATASET_VERSION,
      materialCount: materials.length,
      fictional: true,
    })
    if (tx) db.exec('COMMIT')
    return {
      alreadySeeded: false,
      rebuilt: Boolean(deletedRow),
      state: 'completed',
      installId,
      caseId: created.id,
      title: created.title,
      fictional: true,
      materials,
    }
  } catch (error) {
    if (tx && db.isTransaction) { try { db.exec('ROLLBACK') } catch {} }
    // 只回滚本次创建的演示目录，不碰任何已有案件目录
    if (createdDir && existsSync(createdDir)) {
      try { rmSync(createdDir, { recursive: true, force: true }) } catch {}
    }
    throw error
  }
}

export function getDemoStatus(registry) {
  const db = registry.cases.db
  ensureDemoSchema(db)
  const latest = db.prepare('SELECT * FROM demo_installs WHERE dataset_version = ? ORDER BY created_at DESC LIMIT 1').get(DEMO_DATASET_VERSION)
  if (!latest) return { seeded: false, state: 'none', installs: [] }
  let state = latest.state
  if (state === 'completed') {
    const row = registry.cases.get(latest.case_id)
    if (!row || row.lifecycle === 'trash' || row.deleted_at !== '') {
      db.prepare("UPDATE demo_installs SET state = 'deleted' WHERE id = ?").run(latest.id)
      state = 'deleted'
    }
  }
  const installs = db.prepare('SELECT * FROM demo_installs ORDER BY created_at DESC').all()
  const materials = state === 'completed'
    ? db.prepare('SELECT * FROM demo_materials WHERE case_id = ? ORDER BY asset_name ASC').all(latest.case_id)
    : []
  return { seeded: true, state, latestInstallId: latest.id, caseId: latest.case_id, fictional: true, installs, materials }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export function mountDemo(ctx, registry) {
  ensureDemoSchema(registry.cases.db)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/demo${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases/demo${path}`)

  route('/status', ['GET', 'HEAD'], () => getDemoStatus(registry))
  route('/create', ['POST'], async (req) => {
    const raw = await req.text()
    const b = raw.trim() ? JSON.parse(raw) : {}
    return createDemoCase(registry, {
      confirmRebuild: b.confirmRebuild === true || b.confirm === true,
      failAfterCopyCount: Number.isInteger(b._failAfterCopyCount) ? b._failAfterCopyCount : -1,
    })
  })
}
