/**
 * P09-W06（A0450 语料库自动品牌）：JS↔branding.py 桥。
 *
 * branding.py 随包提供确定性本地 monogram（中文首字不丢）、AI Images HTTP 与 README
 * 候选；本模块只负责定位随包 Office Python、隔离隐藏子进程、超时/取消与命名错误。
 * 不联网的本地图标路径不依赖任何 key；AI 失败/取消只返回具名错误，不触碰原库。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const brandingScript = join(here, 'branding.py')

export function brandingError(code, message) {
  return Object.assign(new Error(message), { code, brandingCode: code })
}

export function brandingPython() {
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) return supplied
  for (let root = here; ; root = dirname(root)) {
    for (const candidate of [
      join(root, 'assets', 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3'),
      join(root, 'packaging', 'assets-src', 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3'),
    ]) if (existsSync(candidate)) return candidate
    if (root === dirname(root)) break
  }
  return process.platform === 'win32' ? 'py' : 'python3'
}

/** Run branding.py with a JSON request on stdin; hidden window; abort/timeout kills child. */
export function runBrandingPython(request, { signal, timeoutMs = 60_000 } = {}) {
  const command = brandingPython()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(brandingError('branding_cancelled', 'AI 美化已取消，原库未变'))
    const args = command.toLowerCase().endsWith('py') ? ['-3', '-I', '-B', '-X', 'utf8', brandingScript]
      : ['-I', '-B', '-X', 'utf8', brandingScript]
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', settled = false, timer
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      fn(value)
    }
    const onAbort = () => {
      try { child.kill() } catch { /* already gone */ }
      finish(reject, brandingError('branding_cancelled', 'AI 美化已取消，原库未变'))
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
    timer = setTimeout(() => {
      try { child.kill() } catch { /* already gone */ }
      finish(reject, brandingError(signal?.aborted ? 'branding_cancelled' : 'branding_python_timeout', signal?.aborted ? 'AI 美化已取消，原库未变' : '品牌化子进程超时已终止'))
    }, Math.max(100, Number(timeoutMs) || 60_000))
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.on('error', () => { /* child exits early; close handler decides */ })
    child.on('error', (error) => finish(reject, brandingError('branding_python_unavailable', `随包 Python 不可用：${error.message}`)))
    child.on('close', () => {
      let parsed = null
      try { parsed = JSON.parse(stdout.trim()) } catch { parsed = null }
      if (parsed && parsed.ok === true) return finish(resolve, parsed)
      if (parsed && parsed.ok === false) return finish(reject, brandingError(parsed.code || 'branding_failed', parsed.message || '品牌化未完成'))
      finish(reject, brandingError('branding_python_failed', '品牌化子进程未返回有效结果：' + (stderr.trim().slice(-300) || 'empty output')))
    })
    try { child.stdin.end(JSON.stringify(request), 'utf8') } catch { /* handled by error events */ }
  })
}

async function ensureDir(path) { await mkdir(path, { recursive: true }) }

/** 确定性本地图标（无联网/无 key）；中文首字由 branding.py 处理。 */
export async function generateLocalIcon({ dataDir, wikiId, title, seed, signal, timeoutMs } = {}) {
  const safe = String(wikiId || 'default').replace(/[^A-Za-z0-9_.-]/g, '_')
  const dir = join(dataDir, 'branding', safe)
  await ensureDir(dir)
  const outPath = join(dir, 'local.png')
  const result = await runBrandingPython({ action: 'monogram', title: String(title || '语料库'), seed: String(seed ?? wikiId ?? title ?? 'corpus'), out_path: outPath }, { signal, timeoutMs })
  return {
    ref: `branding/${safe}/local.png`, path: outPath, initials: result.initials ?? '', color: result.color ?? '',
    bytes: result.bytes ?? 0, sha256: result.sha256 ?? '', format: result.format ?? 'png', source: 'local',
    fontCandidates: result.font_candidates ?? 0,
  }
}

/** AI 图标（Images HTTP）；失败/无 key/取消抛具名错误且不覆盖原库。 */
export async function generateAiIcon({ dataDir, wikiId, title, description, seed, ai = {}, signal, timeoutMs } = {}) {
  const apiKey = String(ai.apiKey || ai.api_key || '').trim()
  if (!apiKey) throw brandingError('branding_ai_unconfigured', '未配置图像生成密钥（无 key 态，保留本地图标）')
  const baseUrl = String(ai.baseUrl || ai.base_url || '').trim()
  const endpoint = ai.endpoint || (baseUrl ? `${baseUrl.replace(/\/+$/, '')}/images/generations` : '')
  if (!endpoint) throw brandingError('branding_ai_unconfigured', '未配置图像服务地址（保留本地图标）')
  const safe = String(wikiId || 'default').replace(/[^A-Za-z0-9_.-]/g, '_')
  const dir = join(dataDir, 'branding', safe)
  await ensureDir(dir)
  const outPath = join(dir, 'ai.png')
  const result = await runBrandingPython({
    action: 'logo', mode: 'ai', title: String(title || '语料库'), description: String(description || ''),
    seed: String(seed ?? wikiId ?? title ?? 'corpus'), out_path: outPath,
    ai: { api_key: apiKey, base_url: baseUrl, endpoint, model: ai.model || undefined, size: ai.size || undefined, timeout_seconds: timeoutMs ? Math.max(1, Math.floor(timeoutMs / 1000)) : undefined },
  }, { signal, timeoutMs })
  return { ref: `branding/${safe}/ai.png`, path: outPath, bytes: result.bytes ?? 0, sha256: result.sha256 ?? '', format: result.format ?? 'png', source: 'ai', endpoint: result.endpoint ?? endpoint }
}

/** README 候选（Python 统一生成；不写入库正文，采纳由人工路由完成）。 */
export async function generateReadmeCandidate({ title, description, signal, timeoutMs } = {}) {
  const result = await runBrandingPython({ action: 'readme', title: String(title || '未命名语料库'), description: String(description || '') }, { signal, timeoutMs })
  return String(result.candidate || '')
}

export function parseBrandingState(raw) {
  if (raw && typeof raw === 'object') return raw
  if (typeof raw === 'string' && raw.trim()) {
    try { const parsed = JSON.parse(raw); return parsed && typeof parsed === 'object' ? parsed : {} } catch { return {} }
  }
  return {}
}
