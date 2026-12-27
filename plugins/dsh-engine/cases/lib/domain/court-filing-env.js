/**
 * P13-W53（A0416）：立案环境一键检测与修复（仅环境面，不含自动网上立案执行）。
 * 来源：case-ref `src-tauri/src/court_filing_env.rs:1-13` & `standalone/court_filing_cli/env_check.py`
 * 许可：PolyForm-Noncommercial-1.0.0（原 LICENSE.txt 保留，禁止改标 MIT）
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { apiError, trimStr } from '../shared.js'
import { killProcessTree } from './court-filing-jobs.js'

const CASES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_PROXY_URL = 'http://127.0.0.1:10808'

export const COMPONENTS = Object.freeze([
  { key: 'python', label: '随包 Python' }, { key: 'venv', label: '独立运行环境（venv）' },
  { key: 'playwright', label: 'playwright 依赖' }, { key: 'chromium', label: 'Chromium 内核' },
  { key: 'core_import', label: 'CLI 核心模块 import' }, { key: 'blank_page', label: '本地空白页启动（10s）' },
  { key: 'captcha_manual', label: '人工验证码路径' },
])

export const ENV_DISCLAIMER = '环境就绪仅代表本机运行面可用；法院登录与填单执行未启用（自动网上立案不在产品范围）'

export function ensureCourtFilingJobsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS court_filing_jobs (
    id TEXT PRIMARY KEY, component TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    error TEXT NOT NULL DEFAULT '', lines TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );`)
}

function upsertEnvJob(st, id, component, status, error = '', lines = '') {
  const ts = st.now()
  if (!st.db) return { id, component, status, error, lines, created_at: ts, updated_at: ts }
  st.db.prepare(`INSERT INTO court_filing_jobs (id, component, status, error, lines, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status = excluded.status, error = excluded.error, lines = excluded.lines, updated_at = excluded.updated_at`)
    .run(id, component, status, String(error || ''), String(lines || ''), ts, ts)
  return st.db.prepare('SELECT * FROM court_filing_jobs WHERE id = ?').get(id)
}

function appendEnvJobLine(st, id, line) {
  if (!st.db) return
  const row = st.db.prepare('SELECT lines FROM court_filing_jobs WHERE id = ?').get(id)
  st.db.prepare('UPDATE court_filing_jobs SET lines = ?, updated_at = ? WHERE id = ?').run(row?.lines ? `${row.lines}\n${line}` : line, st.now(), id)
}

function listEnvJobs(st) {
  const rows = st.db ? st.db.prepare('SELECT * FROM court_filing_jobs ORDER BY created_at DESC, id ASC').all() : []
  return {
    ok: true,
    jobs: rows.map((r) => ({ ...r, lineItems: r.lines ? String(r.lines).split(/\r?\n/).filter(Boolean) : [] })),
    filingExecution: 'NOT_RUN', disclaimer: ENV_DISCLAIMER,
  }
}

const resolveBundledPython = (bundledPython) => (
  bundledPython && existsSync(bundledPython) ? bundledPython
    : process.env.JUSCITE_OFFICE_PYTHON && existsSync(process.env.JUSCITE_OFFICE_PYTHON) ? process.env.JUSCITE_OFFICE_PYTHON : null
)

function isDirWritable(dir, now) {
  try {
    const target = existsSync(dir) ? dir : dirname(dir)
    if (!existsSync(target)) mkdirSync(target, { recursive: true })
    const probe = join(target, `.w53-write-test-${now()}.tmp`)
    writeFileSync(probe, 'ok', 'utf8')
    try { unlinkSync(probe) } catch {}
    return true
  } catch { return false }
}

const VENV_PROBES = [
  { key: 'playwright', label: 'playwright 依赖', code: 'import playwright;print(playwright.__file__)', timeout: 8000, failStatus: 'missing', fallback: '未安装 playwright' },
  { key: 'core_import', label: 'CLI 核心模块 import', code: "import importlib;importlib.import_module('court_filing_kit.env_check')", useCwd: true, timeout: 8000, failStatus: 'failed', okDetail: 'court_filing_kit.env_check 可 import', fallback: 'import 失败' },
  { key: 'chromium', label: 'Chromium 内核', code: 'import os;from playwright.sync_api import sync_playwright;p=sync_playwright().start();exe=p.chromium.executable_path;p.stop();assert exe and os.path.exists(exe);print(exe)', timeout: 10000, failStatus: 'missing', fallback: '未安装 Chromium' },
  { key: 'blank_page', label: '本地空白页启动（10s）', code: 'from playwright.sync_api import sync_playwright;p=sync_playwright().start();b=p.chromium.launch(headless=True);page=b.new_page();page.goto("about:blank");b.close();p.stop();print("ok")', timeout: 10000, failStatus: 'failed', timeoutMsg: 'blank_page 10 秒超时', fallback: '启动失败' },
  { key: 'captcha_manual', label: '人工验证码路径', code: "import importlib;importlib.import_module('court_filing_kit.captcha_manual')", useCwd: true, timeout: 8000, failStatus: 'missing', okDetail: 'captcha_manual 可 import', fallback: '缺失' },
]

function probeLocalEnvironment(st) {
  const results = []
  const py = resolveBundledPython(st.bundledPython)
  if (!py) {
    results.push({ key: 'python', label: '随包 Python', status: 'missing', detail: '未找到随包 Python（不回退系统 PATH）' })
  } else {
    const r = spawnSync(py, ['-c', 'import sys;print(sys.version)'], { windowsHide: true, encoding: 'utf8', timeout: 5000 })
    results.push({ key: 'python', label: '随包 Python', status: r.status === 0 ? 'ok' : 'failed', detail: (r.stdout || r.stderr || r.error?.message || '执行失败').trim().slice(0, 120) })
  }
  if (!isDirWritable(st.effectiveVenv, st.now)) results.push({ key: 'venv', label: '独立运行环境（venv）', status: 'failed', detail: `目录不可写: ${st.effectiveVenv}` })
  else if (!existsSync(st.venvPython)) results.push({ key: 'venv', label: '独立运行环境（venv）', status: 'missing', detail: `尚未建立: ${st.effectiveVenv}` })
  else results.push({ key: 'venv', label: '独立运行环境（venv）', status: 'ok', detail: st.effectiveVenv })
  if (existsSync(st.venvPython)) {
    for (const p of VENV_PROBES) {
      const r = spawnSync(st.venvPython, ['-c', p.code], { ...(p.useCwd ? { cwd: st.upstreamDir } : {}), windowsHide: true, encoding: 'utf8', timeout: p.timeout })
      const ok = r.status === 0
      const detail = p.timeoutMsg && r.error?.code === 'ETIMEDOUT' ? p.timeoutMsg
        : (p.okDetail ? (ok ? p.okDetail : (r.stderr || p.fallback)) : (r.stdout || r.stderr || p.fallback)).trim().slice(0, 120)
      results.push({ key: p.key, label: p.label, status: ok ? 'ok' : p.failStatus, detail })
    }
  } else {
    for (const def of COMPONENTS.slice(2)) results.push({ key: def.key, label: def.label, status: 'missing', detail: '依赖 venv，请先创建独立运行环境' })
  }
  return results
}

async function runEnvCheck(st, { force = false } = {}) {
  if (!force && st.lastReport && st.now() - st.lastCheckedAt < st.cacheTtlMs) return { ...st.lastReport, cached: true }
  const results = typeof st.envCheckRunner === 'function'
    ? await st.envCheckRunner({ components: COMPONENTS, venvDir: st.effectiveVenv, upstreamDir: st.upstreamDir }).then((custom) => COMPONENTS.map((def) => {
      const hit = (custom || []).find((c) => c.key === def.key) || { status: 'missing', detail: '未检测' }
      return { key: def.key, label: def.label, status: hit.status, detail: String(hit.detail || '') }
    }))
    : probeLocalEnvironment(st)
  for (const c of results) upsertEnvJob(st, `check_${c.key}`, c.key, c.status, c.status === 'ok' ? '' : c.detail, c.detail)
  st.lastReport = {
    ok: true, components: results, verdict: results.every((c) => c.status === 'ok') ? 'ready' : 'repairable',
    filingExecution: 'NOT_RUN', disclaimer: ENV_DISCLAIMER, checkedAt: new Date(st.now()).toISOString(),
  }
  st.lastCheckedAt = st.now()
  return { ...st.lastReport, cached: false }
}

function spawnInstallProcess(st, jobId, cmd, args, env) {
  return new Promise((done) => {
    const proc = spawn(cmd, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    st.activeProcs.set(jobId, proc)
    const onChunk = (c) => { for (const ln of c.toString('utf8').split(/\r?\n/)) if (ln.trim()) appendEnvJobLine(st, jobId, ln) }
    proc.stdout?.on('data', onChunk)
    proc.stderr?.on('data', onChunk)
    proc.on('close', (code) => { st.activeProcs.delete(jobId); done(code ?? 1) })
    proc.on('error', (err) => { st.activeProcs.delete(jobId); appendEnvJobLine(st, jobId, err.message); done(1) })
  })
}

async function installSingleComponent(st, comp, effectiveProxy) {
  const jobId = `inst_${comp}_${randomUUID().slice(0, 8)}`
  if (st.lastReport?.components?.find((c) => c.key === comp)?.status === 'ok') {
    upsertEnvJob(st, jobId, comp, 'ok', '', `${comp} 已就绪，跳过重建/重复下载`)
    return { record: { id: jobId, component: comp, status: 'ok', skipped: true }, stop: false }
  }
  upsertEnvJob(st, jobId, comp, 'running', '', `开始修复 ${comp}（代理：${effectiveProxy}）`)
  if (typeof st.installerRunner === 'function') {
    const outcome = await st.installerRunner({
      jobId, component: comp, proxyUrl: effectiveProxy, requirementsPath: st.requirementsPath, venvDir: st.effectiveVenv,
      onLine: (line) => appendEnvJobLine(st, jobId, line), registerProc: (proc) => st.activeProcs.set(jobId, proc),
    })
    st.activeProcs.delete(jobId)
    const status = outcome?.cancelled ? 'cancelled' : (outcome?.ok ? 'ok' : 'failed')
    const cur = st.db?.prepare('SELECT lines FROM court_filing_jobs WHERE id = ?').get(jobId)
    upsertEnvJob(st, jobId, comp, status, outcome?.error || '', cur?.lines || '')
    return { record: { id: jobId, component: comp, status }, stop: Boolean(outcome?.cancelled || !outcome?.ok) }
  }
  const py = resolveBundledPython(st.bundledPython)
  if (!py) { upsertEnvJob(st, jobId, comp, 'failed', '未找到随包 Python', ''); return { record: { id: jobId, component: comp, status: 'failed' }, stop: true } }
  const env = { ...process.env, HTTP_PROXY: effectiveProxy, HTTPS_PROXY: effectiveProxy, PIP_RETRIES: '3', PYTHONIOENCODING: 'utf-8' }
  let cmd = py, args = ['-m', 'venv', st.effectiveVenv]
  if (comp === 'playwright') {
    cmd = st.venvPython
    args = st.requirementsPath && existsSync(st.requirementsPath)
      ? ['-m', 'pip', 'install', '-r', st.requirementsPath, '--index-url', 'https://pypi.tuna.tsinghua.edu.cn/simple']
      : ['-m', 'pip', 'install', 'playwright>=1.40,<2.0', '--index-url', 'https://pypi.tuna.tsinghua.edu.cn/simple']
  } else if (comp === 'chromium') { cmd = st.venvPython; args = ['-m', 'playwright', 'install', 'chromium'] }
  const exitCode = await spawnInstallProcess(st, jobId, cmd, args, env)
  const row = st.db?.prepare('SELECT status, lines FROM court_filing_jobs WHERE id = ?').get(jobId)
  const finalStatus = row?.status === 'cancelled' ? 'cancelled' : (exitCode === 0 ? 'ok' : 'failed')
  upsertEnvJob(st, jobId, comp, finalStatus, finalStatus === 'failed' ? `退出码 ${exitCode}` : '', row?.lines || '')
  return { record: { id: jobId, component: comp, status: finalStatus }, stop: finalStatus !== 'ok' }
}

async function startEnvInstall(st, { components = [], proxyUrl = undefined } = {}) {
  if (st.running) throw apiError('installation_busy', '已有安装任务正在运行', 409)
  const effectiveProxy = proxyUrl !== undefined ? String(proxyUrl).trim() : String(st.defaultProxy || '').trim()
  if (!effectiveProxy) throw apiError('proxy_unconfigured', '未配置本机代理（HTTP_PROXY/HTTPS_PROXY），请先填写如 http://127.0.0.1:10808 后重试', 400)
  const validKeys = new Set(COMPONENTS.map((c) => c.key))
  const targets = (Array.isArray(components) && components.length ? components : ['venv', 'playwright', 'chromium']).filter((k) => validKeys.has(k))
  if (!targets.length) throw apiError('install_components_empty', '未指定需要修复的合法组件', 400)
  if (targets.includes('playwright') && typeof st.assertOutbound === 'function') st.assertOutbound('pypi.tuna.tsinghua.edu.cn')
  if (targets.includes('chromium') && typeof st.assertOutbound === 'function') st.assertOutbound('playwright.azureedge.net')
  st.running = true
  const createdJobs = []
  try {
    for (const comp of targets) {
      const { record, stop } = await installSingleComponent(st, comp, effectiveProxy)
      createdJobs.push(record)
      if (stop) break
    }
    if (st.lastReport?.components) {
      const touched = new Map(createdJobs.filter((j) => !j.skipped).map((j) => [j.component, j.status]))
      st.lastReport = { ...st.lastReport, components: st.lastReport.components.map((c) => (touched.has(c.key) ? { ...c, status: touched.get(c.key) } : c)) }
    }
    st.lastCheckedAt = 0
    return { ok: true, jobs: createdJobs, filingExecution: 'NOT_RUN', disclaimer: ENV_DISCLAIMER }
  } finally { st.running = false }
}

function cancelEnvInstall(st, jobId) {
  const id = trimStr(jobId), proc = st.activeProcs.get(id)
  if (proc) { killProcessTree(proc); st.activeProcs.delete(id) }
  if (st.db) {
    const target = id ? st.db.prepare('SELECT * FROM court_filing_jobs WHERE id = ?').get(id)
      : st.db.prepare("SELECT * FROM court_filing_jobs WHERE status = 'running' ORDER BY created_at DESC LIMIT 1").get()
    if (target) {
      st.db.prepare("UPDATE court_filing_jobs SET status = 'cancelled', error = '用户取消安装（已装组件保留，可复跑续补）', updated_at = ? WHERE id = ?").run(st.now(), target.id)
      return { ok: true, cancelled: true, jobId: target.id, status: 'cancelled' }
    }
  }
  return { ok: true, cancelled: true, jobId: id, status: 'cancelled' }
}

export function createCourtFilingEnvService({
  dataDir, db = null, pythonPath = null, venvDir = null, upstreamDir = join(CASES_DIR, 'upstream'),
  requirementsPath = null, assertOutbound = null, envCheckRunner = null, installerRunner = null,
  defaultProxy = DEFAULT_PROXY_URL, cacheTtlMs = 60_000, now = () => Date.now(),
} = {}) {
  const effectiveDataDir = dataDir ? resolve(dataDir) : process.cwd()
  const effectiveVenv = venvDir ? resolve(venvDir) : join(effectiveDataDir, 'court-filing', 'venv')
  const st = {
    db, effectiveVenv, upstreamDir, requirementsPath, assertOutbound, envCheckRunner, installerRunner, defaultProxy, cacheTtlMs, now,
    bundledPython: pythonPath || join(effectiveDataDir, 'runtime', 'python', 'python.exe'),
    venvPython: process.platform === 'win32' ? join(effectiveVenv, 'Scripts', 'python.exe') : join(effectiveVenv, 'bin', 'python'),
    activeProcs: new Map(), lastReport: null, lastCheckedAt: 0, running: false,
  }
  if (db) {
    ensureCourtFilingJobsSchema(db)
    db.prepare("UPDATE court_filing_jobs SET status = 'interrupted', error = '应用重启，前次安装中断；可复跑续补缺件', updated_at = ? WHERE status = 'running'").run(now())
  }
  return {
    COMPONENTS,
    runCheck: (opts) => runEnvCheck(st, opts),
    startInstall: (opts) => startEnvInstall(st, opts),
    cancelInstall: (jobId) => cancelEnvInstall(st, jobId),
    listJobs: () => listEnvJobs(st),
    isRunning: () => st.running,
  }
}
