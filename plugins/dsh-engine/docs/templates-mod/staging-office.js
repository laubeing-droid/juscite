import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { WORKER_TIMEOUT_MS } from '../shared/constants.js'

const LIBREOFFICE_OFFICIAL_URL = 'https://www.libreoffice.org/'
const LIBRE_CACHE_MS = 10_000

function collectSkillRoots() {
  const roots = []
  for (const part of String(process.env.JUSCITE_SKILL_ROOTS ?? '').split(delimiter)) {
    const v = part.trim()
    if (v) roots.push(v)
  }
  roots.push(join(dirname(process.execPath), 'resources', 'skills'))
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let level = 0; level < 9; level += 1) {
    roots.push(join(dir, 'packaging', 'assets-src', 'skills'))
    roots.push(join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills'))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  roots.push(String(process.env.JUSCITE_USER_SKILL_ROOT ?? '').trim() || join(homedir(), '.juscite', 'skills'))
  return roots
}

function officeWorkerPath() {
  for (const root of collectSkillRoots()) {
    if (!existsSync(root)) continue
    let entries
    try { entries = readdirSync(root) } catch { continue }
    for (const entry of entries) {
      const skillDir = join(root, entry)
      try { if (!statSync(skillDir).isDirectory()) continue } catch { continue }
      const manifestPath = join(skillDir, 'skill.json')
      if (!existsSync(manifestPath)) continue
      let id = ''
      try { id = String(JSON.parse(readFileSync(manifestPath, 'utf8')).id ?? '') } catch { continue }
      if (id !== 'legal-document-formatting') continue
      const worker = join(skillDir, 'scripts', 'legacy_office_worker.py')
      if (existsSync(worker)) return worker
    }
  }
  return undefined
}

function officePythonCandidates() {
  const seen = new Set(), out = []
  const add = (command, prefix = []) => {
    const value = String(command ?? '').trim()
    if (!value) return
    const key = `${value}\u0000${prefix.join('\u0000')}`
    if (seen.has(key)) return
    seen.add(key); out.push({ command: value, prefix })
  }
  for (const k of ['JUSCITE_OFFICE_PYTHON', 'JUSCITE_SKILL_PYTHON', 'JUSCITE_PYTHON', 'JUSCITE_OCR_PYTHON']) add(process.env[k])
  add('python3'); add('python')
  if (process.platform === 'win32') add('py', ['-3'])
  return out
}

function runWorkerCandidates(python, workerPath) {
  return new Promise((resolveResult) => {
    let stdout = '', settled = false, child
    try {
      child = spawn(python.command, [...python.prefix, '-X', 'utf8', workerPath, 'candidates'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch { resolveResult(undefined); return }
    const finish = (val) => { if (!settled) { settled = true; clearTimeout(timer); resolveResult(val) } }
    child.stdout?.on('data', (chunk) => { stdout += chunk; if (stdout.length > 1_000_000) child.kill() })
    const timer = setTimeout(() => child.kill(), WORKER_TIMEOUT_MS)
    child.on('error', () => finish(undefined))
    child.on('close', () => finish(stdout))
  })
}

function lastJsonObject(stdout) {
  const lines = String(stdout).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i] ?? '')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {}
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

export function createLibreOfficeStatusFetcher() {
  let cache, cacheAt = 0
  return async () => {
    if (cache && Date.now() - cacheAt < LIBRE_CACHE_MS) return cache
    const workerPath = officeWorkerPath()
    let report
    if (workerPath) {
      for (const python of officePythonCandidates()) {
        const stdout = await runWorkerCandidates(python, workerPath)
        const parsed = stdout === undefined ? undefined : lastJsonObject(stdout)
        if (parsed && Array.isArray(parsed.candidates)) { report = parsed; break }
      }
    }
    if (!report) {
      report = {
        status: 'ok', operation: 'libreoffice-candidates', candidates: [],
        counts: { available: 0, available_unverified: 0, incompatible: 0 },
        reason: workerPath ? '本机没有可用的 Python 运行时，无法执行 LibreOffice 探测' : '未找到文书格式化技能资产（legacy_office_worker.py），无法执行 LibreOffice 探测',
      }
    } else {
      report.reason = libreOfficeReason(report)
    }
    report.download_url = LIBREOFFICE_OFFICIAL_URL
    cache = report; cacheAt = Date.now()
    return report
  }
}
