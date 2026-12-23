/**
 * P05-W81（A0743）：法律检索日志（人机共读 Markdown 文件胶水）。
 *
 * 模板来源：ResearchCore plugins/legal-research/legal-research/references/research-log-template.md（MIT）
 * 边界：
 *   - 绑定受控 workspace root 下 logs/ 目录，禁止路径逃逸
 *   - 稳定材料编号 F01/C01/A01 与核验日期，状态摘要置顶
 *   - 用户 `> 用户：` 批注原文永不删除、永不覆盖；`> 已处理：` 回写于选中批注正下方
 *   - 追加/回复前重读文件 mtime + SHA256，发现外部修改返回 { ok: false, code: 'log_changed' } 不覆盖
 *   - 31 天及以上关键材料或依赖后续裁判条目自动标需重核（30 天是重核策略，非法定效期）；失败保 UNKNOWN
 *   - 仅 ENOENT 返回空；其他读错具名返回并保留日志文件
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve, isAbsolute } from 'node:path'

export const REVERIFY_AFTER_DAYS = 30

function sha256Hex(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex')
}

function safeSegment(value, fallback = 'task') {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '-')
    .slice(0, 64)
  return cleaned || fallback
}

function resolveLogFile(root, relOrName) {
  const cleanRoot = resolve(String(root ?? ''))
  const logsDir = join(cleanRoot, 'logs')
  const candidate = resolve(isAbsolute(relOrName) ? relOrName : join(cleanRoot, relOrName))
  const rel = relative(logsDir, candidate)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw Object.assign(new Error(`日志路径越出受控 logs 目录: ${relOrName}`), { code: 'log_path_escape', status: 400 })
  }
  return { abs: candidate, rel: relative(cleanRoot, candidate).replace(/\\/g, '/'), logsDir }
}

function formatDateYmd(dateStr) {
  if (dateStr && /^\d{4}-\d{2}-\d{2}/.test(String(dateStr))) return String(dateStr).slice(0, 10)
  return new Date().toISOString().slice(0, 10)
}

function computeReverifyFlags(entries = [], nowMs = Date.now()) {
  const flagged = []
  for (const e of Array.isArray(entries) ? entries : []) {
    const id = String(e?.id ?? '').trim()
    const verifiedAt = String(e?.verifiedAt ?? e?.date ?? '').trim()
    const dependsSubsequent = e?.dependsOnSubsequentRuling === true
    let ageDays = null
    if (verifiedAt && Number.isFinite(Date.parse(verifiedAt))) {
      ageDays = Math.floor((nowMs - Date.parse(verifiedAt)) / 86_400_000)
    }
    const staleByAge = ageDays !== null && ageDays > REVERIFY_AFTER_DAYS
    if (staleByAge || dependsSubsequent || e?.status === 'UNKNOWN') {
      flagged.push({
        id: id || 'unknown',
        label: e?.title || e?.label || id || '条目',
        verifiedAt: verifiedAt || '未记录',
        ageDays,
        reason: e?.status === 'UNKNOWN'
          ? 'UNKNOWN（核验失败，仍保留可确认部分）'
          : (staleByAge && dependsSubsequent
            ? `距核验已 ${ageDays} 天（超 30 天重核策略）且依赖后续裁判`
            : staleByAge
              ? `距核验已 ${ageDays} 天（超 30 天重核策略，非法定效期）`
              : '依赖后续裁判/效力变动'),
        status: e?.status === 'UNKNOWN' ? 'UNKNOWN' : 'needs_reverification',
      })
    }
  }
  return flagged
}

/**
 * 读取日志文件：仅 ENOENT 返回 { exists: false, content: '' }；其他错误具名返回且不删除原文件。
 */
export async function readLog(root, relPath) {
  const { abs, rel } = resolveLogFile(root, relPath)
  try {
    const [content, st] = await Promise.all([readFile(abs, 'utf8'), stat(abs)])
    const hash = sha256Hex(content)
    const summary = summarizeLogStatus(content)
    return {
      ok: true,
      exists: true,
      path: rel,
      absPath: abs,
      content,
      mtimeMs: st.mtimeMs,
      sha256: hash,
      summary,
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: true, exists: false, path: rel, absPath: abs, content: '', mtimeMs: 0, sha256: '', summary: summarizeLogStatus('') }
    }
    return {
      ok: false,
      exists: true,
      path: rel,
      code: err?.code || 'log_read_error',
      error: `读取检索日志失败（${err?.code || 'unknown'}）：${err?.message || String(err)}`,
      preserved: true,
    }
  }
}

/**
 * 解析日志状态摘要与用户批注统计。
 */
export function summarizeLogStatus(content) {
  const text = String(content ?? '')
  const lines = text.split(/\r?\n/)
  const progressMatch = /-\s*\*\*进度\*\*[：:]\s*(.+)/.exec(text)
  const judgmentMatch = /-\s*\*\*当前判断\*\*[：:]\s*(.+)/.exec(text)
  const limitMatch = /-\s*\*\*渠道限制\*\*[：:]\s*(.+)/.exec(text)
  const updatedMatch = /-\s*\*\*最近更新\*\*[：:]\s*(.+)/.exec(text)
  const materialIds = [...new Set((text.match(/\b[FCA]\d{2,}\b/g) || []))]
  const userAnnotations = lines.filter((l) => /^\s*>\s*用户[：:]/.test(l)).map((l) => l.trim())
  const handledAnnotations = lines.filter((l) => /^\s*>\s*已处理[：:]/.test(l)).map((l) => l.trim())
  const needsReverify = /需重核|needs_reverification/.test(text)
  const hasUnknown = /\bUNKNOWN\b/.test(text)
  const summaryAtTop = (() => {
    const idxSum = text.indexOf('## 状态摘要')
    const idxCycle = text.indexOf('## 周期记录')
    return idxSum >= 0 && (idxCycle < 0 || idxSum < idxCycle)
  })()
  return {
    progress: progressMatch ? progressMatch[1].trim() : '未知',
    judgment: judgmentMatch ? judgmentMatch[1].trim() : '',
    channelLimit: limitMatch ? limitMatch[1].trim() : '无',
    lastUpdated: updatedMatch ? updatedMatch[1].trim() : '',
    materialIds,
    userAnnotationCount: userAnnotations.length,
    handledAnnotationCount: handledAnnotations.length,
    userAnnotations,
    needsReverify,
    hasUnknown,
    summaryAtTop,
  }
}

/**
 * 创建人机共读检索日志（状态摘要置顶，含 F01/C01 编号、来源定位与核验日）。
 */
export async function createResearchLog(root, caseId, taskId, {
  topic = '未命名检索命题',
  date = undefined,
  materials = [],
  channelLimit = '无',
  progress = '检索中',
  judgment = '待补充检索结果与核验结论',
} = {}) {
  const ymd = formatDateYmd(date)
  const logId = `log_${safeSegment(taskId, 'task')}_${ymd.replace(/-/g, '')}`
  const filename = `检索日志-${ymd}-${safeSegment(taskId, 'task')}-${safeSegment(topic, '命题').slice(0, 24)}.md`
  const relPath = `logs/${filename}`
  const { abs, logsDir } = resolveLogFile(root, relPath)
  await mkdir(logsDir, { recursive: true })

  const defaultMats = Array.isArray(materials) && materials.length
    ? materials
    : [
      { id: 'F01', kind: 'law', title: '（待填法规）', location: '（待填来源与条号）', verifiedAt: ymd, status: '待核' },
      { id: 'C01', kind: 'case', title: '（待填案例）', location: '（待填案号与段落）', verifiedAt: ymd, status: '待核' },
    ]
  const reverify = computeReverifyFlags(defaultMats)
  const matLines = defaultMats.map((m) =>
    `- **${m.id}** ${m.title || ''}｜来源定位：${m.location || '未登记'}｜核验日：${m.verifiedAt || ymd}｜状态：${m.status || '待核'}`,
  )
  const content = [
    `# 法律检索日志 · ${topic}`,
    '',
    `> 任务：${taskId} · 案件：${caseId} · 模板来源：references/research_core-research-log-template.md（ResearchCore，MIT）`,
    '',
    '## 状态摘要',
    '',
    `- **进度**：${progress}`,
    `- **当前判断**：${judgment}（关联编号：${defaultMats.map((m) => m.id).join('、')}）`,
    `- **渠道限制**：${channelLimit}`,
    `- **需要用户回答**：无`,
    `- **最近更新**：${ymd}`,
    ...(reverify.length ? [`- **需重核提示**：${reverify.map((r) => `${r.id}(${r.reason})`).join('；')}`] : []),
    '',
    '---',
    '',
    '## 信息整合',
    '',
    ...matLines,
    '',
    '## 周期记录',
    '',
    `### 周期 1（${ymd}）`,
    '',
    `- **检索命题**：${topic}`,
    `- **来源与渠道**：无新增 / 渠道失败 / 未开展 须分别列明；已读书籍条文不自动视为已核现行法。`,
    '',
  ].join('\n')

  await writeFile(abs, content, 'utf8')
  const st = await stat(abs)
  return {
    ok: true,
    logId,
    path: relPath,
    topic,
    date: ymd,
    mtimeMs: st.mtimeMs,
    sha256: sha256Hex(content),
    reverify,
    summary: summarizeLogStatus(content),
  }
}

async function guardExternalConflict(root, relPath, expectedSha256, expectedMtimeMs) {
  const cur = await readLog(root, relPath)
  if (!cur.ok) return { conflict: false, readError: cur }
  if (!cur.exists) {
    return { conflict: true, code: 'log_missing', message: '日志文件不存在，拒绝静默新建覆盖', current: cur }
  }
  if (expectedSha256 && cur.sha256 !== expectedSha256) {
    return { conflict: true, code: 'log_changed', message: '检测到外部修改（内容哈希变化），未覆盖原日志', current: cur }
  }
  if (!expectedSha256 && Number.isFinite(expectedMtimeMs) && Math.abs(cur.mtimeMs - expectedMtimeMs) > 0.5) {
    return { conflict: true, code: 'log_changed', message: '检测到外部修改（mtime 变化），未覆盖原日志', current: cur }
  }
  return { conflict: false, current: cur }
}

/**
 * 追加新周期内容到日志尾部（重读校验外部修改冲突；永不删除或覆盖既有 `> 用户：` 批注）。
 */
export async function appendLogSection(root, relPath, {
  heading = '',
  body = '',
  expectedSha256 = undefined,
  expectedMtimeMs = undefined,
  materials = [],
  date = undefined,
  nowMs = Date.now(),
} = {}) {
  const check = await guardExternalConflict(root, relPath, expectedSha256, expectedMtimeMs)
  if (check.readError) return check.readError
  if (check.conflict) {
    return { ok: false, code: check.code, message: check.message, path: relPath, sha256: check.current?.sha256, mtimeMs: check.current?.mtimeMs }
  }
  const ymd = formatDateYmd(date)
  const reverify = computeReverifyFlags(materials, nowMs)
  const blockLines = [
    '',
    heading ? `### ${heading}（${ymd}）` : `### 周期追加（${ymd}）`,
    '',
    String(body || '').trim(),
  ]
  if (reverify.length) {
    blockLines.push('', '**重核检查（30 天策略，非法定效期）**：')
    for (const r of reverify) blockLines.push(`- [需重核] ${r.id} ${r.label}｜核验日：${r.verifiedAt}｜${r.reason}`)
  }
  const next = `${check.current.content.replace(/\s*$/, '')}\n${blockLines.join('\n')}\n`
  const updated = next.replace(/(-\s*\*\*最近更新\*\*[：:]\s*).+/, `$1${ymd}`)
  await writeFile(check.current.absPath, updated, 'utf8')
  const st = await stat(check.current.absPath)
  return {
    ok: true,
    path: check.current.path,
    mtimeMs: st.mtimeMs,
    sha256: sha256Hex(updated),
    reverify,
    summary: summarizeLogStatus(updated),
  }
}

/**
 * 在选中的 `> 用户：` 批注正下方插入 `> 已处理：` 回复（原文逐字保留，冲突拒覆盖）。
 */
export async function replyToAnnotation(root, relPath, {
  annotationMatch = '',
  reply = '',
  expectedSha256 = undefined,
  expectedMtimeMs = undefined,
} = {}) {
  const target = String(annotationMatch ?? '').trim()
  const replyText = String(reply ?? '').trim()
  if (!target || !replyText) {
    return { ok: false, code: 'validation_error', message: 'annotationMatch 与 reply 均必填' }
  }
  const check = await guardExternalConflict(root, relPath, expectedSha256, expectedMtimeMs)
  if (check.readError) return check.readError
  if (check.conflict) {
    return { ok: false, code: check.code, message: check.message, path: relPath, sha256: check.current?.sha256, mtimeMs: check.current?.mtimeMs }
  }
  const lines = check.current.content.split(/\r?\n/)
  const idx = lines.findIndex((l) => /^\s*>\s*用户[：:]/.test(l) && l.includes(target))
  if (idx < 0) {
    return { ok: false, code: 'annotation_not_found', message: `未找到匹配的用户批注：${target}`, path: relPath }
  }
  lines.splice(idx + 1, 0, `> 已处理：${replyText}`)
  const updated = lines.join('\n')
  await writeFile(check.current.absPath, updated, 'utf8')
  const st = await stat(check.current.absPath)
  return {
    ok: true,
    path: check.current.path,
    mtimeMs: st.mtimeMs,
    sha256: sha256Hex(updated),
    summary: summarizeLogStatus(updated),
    lineIndex: idx + 1,
  }
}

export { computeReverifyFlags, resolveLogFile, basename }
