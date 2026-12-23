/**
 * 庭审三角色模拟会话与资产安装（P12-W51 / A0658）。
 *
 * 来源：agentor-ref v3.0.6 `product-templates/{plaintiff,judge,defendant}`（MIT）与 `electron-main.mjs` 会话面语义（无许可文件参考，已登记 `PROVENANCE.md`）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const ROLE_SLUGS = Object.freeze(['courtroom-plaintiff', 'courtroom-judge', 'courtroom-defendant'])
const err = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

export function ensureSimulationSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS simulation_assets (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      version TEXT NOT NULL,
      installed_at INTEGER NOT NULL,
      customized INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS simulation_sessions (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      role_slug TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      visible_refs_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      UNIQUE(case_id, stage, role_slug)
    );
    CREATE TABLE IF NOT EXISTS simulation_outputs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      citation_refs_json TEXT NOT NULL DEFAULT '[]',
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
}

export function installRoleAssets(db, assetsDir) {
  ensureSimulationSchema(db)
  if (!assetsDir || !existsSync(assetsDir)) {
    throw err('simulation_assets_dir_missing', `庭审角色资产目录不存在: ${assetsDir}`, 404)
  }
  const results = []
  for (const slug of ROLE_SLUGS) {
    const dir = join(assetsDir, slug)
    const tplPath = join(dir, 'template.json')
    const skillPath = join(dir, 'SKILL.md')
    if (!existsSync(tplPath) || !existsSync(skillPath)) {
      throw err('simulation_asset_incomplete', `角色资产缺失: ${slug}`, 400)
    }
    let meta = {}
    try { meta = JSON.parse(readFileSync(tplPath, 'utf8')) } catch { meta = {} }
    const version = String(meta.version || '1.0.0')
    const existing = db.prepare('SELECT * FROM simulation_assets WHERE slug = ?').get(slug)
    if (existing) {
      if (existing.customized) {
        results.push({ slug, status: 'skipped', reason: 'customized_preserved', version: existing.version })
        continue
      }
      db.prepare('UPDATE simulation_assets SET version = ?, installed_at = ? WHERE slug = ?').run(version, Date.now(), slug)
      results.push({ slug, status: 'updated', version })
    } else {
      const id = `sim_asset_${randomUUID().slice(0, 10)}`
      db.prepare('INSERT INTO simulation_assets (id, slug, version, installed_at, customized) VALUES (?,?,?,?,0)')
        .run(id, slug, version, Date.now())
      results.push({ slug, status: 'installed', version })
    }
  }
  return { ok: true, results, defaultAdvisor: 'firm-general' }
}

export function mountSimulation(ctx, registry, deps = {}) {
  const db = registry.cases.db
  ensureSimulationSchema(db)
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
  const route = (sub, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/simulation${sub}`,
    methods,
    requestBody: 'buffered',
    async fetch(req) {
      try { return json(await handler(req)) } catch (e) {
        return json({ ok: false, code: e?.code || 'simulation_error', error: e?.message || String(e) }, Number(e?.status) || 400)
      }
    },
  }), `juscite-cases: simulation${sub}`)

  const startStageSession = async ({ caseId, stage, roleSlug, extraOwnRefs = [], materials = [] }) => {
    const cid = String(caseId || '').trim()
    const st = String(stage || '').trim()
    const role = String(roleSlug || '').trim()
    if (!cid || !st || !ROLE_SLUGS.includes(role)) throw err('invalid_simulation_session', '需要合法 caseId / stage / roleSlug', 400)
    const storeRows = Array.isArray(materials) && materials.length
      ? materials
      : (deps.evidenceStore && typeof deps.evidenceStore.listByCase === 'function' ? await deps.evidenceStore.listByCase(cid) : [])
    // 公开层 = 已呈示材料；法官仅收公开层；原告/被告可加选属本案的本方资料（拒注入他案或他方秘密）
    const publicLayer = (storeRows || []).filter((m) => m.presented === true || m.layer === 'public')
    const visible = [...publicLayer]
    if (role === 'courtroom-judge') {
      if (Array.isArray(extraOwnRefs) && extraOwnRefs.length > 0) {
        throw err('judge_public_layer_only', '法官视角仅允许接收公开层材料，禁止注入私密资料', 403)
      }
    } else {
      for (const ref of extraOwnRefs || []) {
        if (ref.caseId && ref.caseId !== cid) {
          throw err('cross_case_material_denied', `禁止注入他案材料: ${ref.materialId || ref.id}`, 403)
        }
        const expectedLayer = role === 'courtroom-plaintiff' ? 'plaintiff_private' : 'defendant_private'
        if (ref.layer && ref.layer !== 'public' && ref.layer !== expectedLayer) {
          throw err('cross_party_secret_denied', `角色 ${role} 禁止注入对方私密材料`, 403)
        }
        visible.push(ref)
      }
    }
    if (typeof deps.createSideThread !== 'function') {
      throw err('simulation_thread_unavailable', '庭审模拟无工具侧会话通道未配置', 503)
    }
    const threadRes = await deps.createSideThread({ caseId: cid, toolPolicy: 'none', roleSlug: role, stage: st })
    if (!threadRes?.threadId) {
      throw err('simulation_thread_unavailable', '庭审模拟侧会话未返回有效 threadId', 503)
    }
    const id = `sim_${randomUUID().slice(0, 10)}`
    const now = Date.now()
    db.prepare(`INSERT INTO simulation_sessions (id, case_id, stage, role_slug, thread_id, visible_refs_json, status, created_at)
      VALUES (?,?,?,?,?,?, 'active', ?)
      ON CONFLICT(case_id, stage, role_slug) DO UPDATE SET thread_id=excluded.thread_id, visible_refs_json=excluded.visible_refs_json, status='active'`)
      .run(id, cid, st, role, threadRes.threadId, JSON.stringify(visible), now)
    const row = db.prepare('SELECT * FROM simulation_sessions WHERE case_id = ? AND stage = ? AND role_slug = ?').get(cid, st, role)
    const isolationReady = deps.memoryPolicyReady === true
    return {
      ok: true,
      session: {
        id: row.id,
        caseId: row.case_id,
        stage: row.stage,
        roleSlug: row.role_slug,
        threadId: row.thread_id,
        status: row.status,
        visibleRefs: visible,
        toolPolicy: 'none',
        isolationReady,
        ...(isolationReady ? {} : { note: '私密模拟隔离面未就绪，仅禁工具' }),
      },
    }
  }

  route('/install-assets', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return installRoleAssets(db, b.assetsDir || deps.assetsDir)
  })
  route('/assets', ['GET', 'HEAD'], () => ({
    ok: true,
    assets: db.prepare('SELECT * FROM simulation_assets ORDER BY slug ASC').all(),
    defaultAdvisor: 'firm-general',
  }))
  route('/sessions/start', ['POST'], async (req) => startStageSession(await req.json().catch(() => ({}))))
  route('/sessions/pause', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    db.prepare("UPDATE simulation_sessions SET status = 'paused' WHERE id = ?").run(String(b.sessionId || b.id || ''))
    return { ok: true, status: 'paused' }
  })
  route('/sessions/resume', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    db.prepare("UPDATE simulation_sessions SET status = 'active' WHERE id = ?").run(String(b.sessionId || b.id || ''))
    return { ok: true, status: 'active' }
  })
  route('/sessions/end', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    db.prepare("UPDATE simulation_sessions SET status = 'ended' WHERE id = ?").run(String(b.sessionId || b.id || ''))
    return { ok: true, status: 'ended' }
  })
  route('/sessions', ['GET', 'HEAD'], (req) => {
    const caseId = new URL(req.url).searchParams.get('caseId') || ''
    const rows = db.prepare('SELECT * FROM simulation_sessions WHERE case_id = ? ORDER BY created_at DESC').all(caseId)
    return {
      ok: true,
      caseId,
      sessions: rows.map((r) => ({
        id: r.id, caseId: r.case_id, stage: r.stage, roleSlug: r.role_slug,
        threadId: r.thread_id, status: r.status,
        visibleRefs: (() => { try { return JSON.parse(r.visible_refs_json || '[]') } catch { return [] } })(),
      })),
    }
  })
  route('/outputs', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    const sid = String(b.sessionId || b.session_id || '').trim()
    const sess = db.prepare('SELECT * FROM simulation_sessions WHERE id = ?').get(sid)
    if (!sess) throw err('simulation_session_not_found', `模拟会话不存在: ${sid}`, 404)
    if (sess.status !== 'active') throw err('simulation_session_inactive', `模拟会话已${sess.status === 'paused' ? '暂停' : '结束'}，不可新增输出`, 409)
    const id = `sim_out_${randomUUID().slice(0, 10)}`
    const kind = String(b.kind || 'analysis').trim()
    const citations = Array.isArray(b.citationRefs || b.citation_refs) ? (b.citationRefs || b.citation_refs) : []
    db.prepare('INSERT INTO simulation_outputs (id, session_id, kind, citation_refs_json, body, created_at) VALUES (?,?,?,?,?,?)')
      .run(id, sid, kind, JSON.stringify(citations), String(b.body || ''), Date.now())
    return {
      ok: true,
      output: {
        id,
        sessionId: sid,
        kind,
        citationRefs: citations,
        body: String(b.body || ''),
        canonicalMutated: false,
        perspectiveDisclaimer: `模拟推演（视角：${sess.role_slug}），不代表真实执业或裁判身份`,
      },
    }
  })
}
