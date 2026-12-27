import { dirname, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { nowIso, sha256Hex, writeJsonAtomicSync } from '../lib/shared.js'
import {
  MAX_SUFFIX_ATTEMPTS, absOf, enrichList, localfs, makeDiff, pathExists, pathnorm, skipCode, suffixName, wsError,
} from './files-common.js'
import { markLibraryDeleted, updateLibraryPath } from './files-library.js'

const TTL = 900000
const OPS = { move: 'opMove', copy: 'opCopy', mkdir: 'opMkdir', trash: 'opTrash' }

export function cleanupState(state) {
  const now = Date.now()
  for (const map of [state.rootTokens, state.plans, state.confirms, state.edits]) {
    for (const [k, v] of map) if ((v.expires ?? v.until ?? 0) <= now && !v.active) map.delete(k)
  }
}

export function normalizeRunResult(result) {
  if (!result || typeof result !== 'object') return result
  result.skipped = enrichList(result.skipped)
  result.failed = enrichList(result.failed)
  result.cancelled = enrichList(result.cancelled)
  if (result.ok === true && ((result.failed?.length ?? 0) > 0 || (result.cancelled?.length ?? 0) > 0)) {
    result.ok = false
    result.partial = true
    result.code = result.code || ((result.cancelled?.length ?? 0) > 0 ? 'cancelled' : 'partial_failure')
    result.error = result.error || result.text || '部分条目失败或未执行，本批未全部成功；已完成项见 done（不报全批成功）'
  }
  if (result.ok === false && !result.error) result.error = result.text || '整理未完成'
  return result
}

function preprocessMoveCopyEntries(bound, sourceEntries) {
  const rawEntries = [], extraSkipped = [], renamedTargets = [], sameObjects = []
  for (const raw of sourceEntries) {
    let fromRel = null, toRel = null
    try { fromRel = pathnorm.normRelpath(raw?.path, pathnorm.MODE_EXISTING) } catch { /* pass through */ }
    try { toRel = pathnorm.normRelpath(raw?.to, pathnorm.MODE_NEW) } catch { /* pass through */ }
    if (!fromRel || !toRel) { rawEntries.push(raw); continue }
    const fromAbs = absOf(bound.root, fromRel), toAbs = absOf(bound.root, toRel)
    let fromStat = null
    try { fromStat = lstatSync(fromAbs) } catch { /* pass through */ }
    if (!fromStat) { rawEntries.push(raw); continue }
    if (fromStat.isDirectory() && (toRel.toLowerCase() === fromRel.toLowerCase() || toRel.toLowerCase().startsWith(fromRel.toLowerCase() + '/'))) {
      rawEntries.push(raw); continue
    }
    if (pathExists(toAbs)) {
      if (localfs.sameFile(fromAbs, toAbs)) {
        if (pathnorm.sameRelpath(fromRel, toRel)) {
          extraSkipped.push({ name: `${fromRel} → ${toRel}`, why: '源和目标是同一对象（同一条路径）', code: 'same_object' }); continue
        }
        if (fromRel.toLowerCase() === toRel.toLowerCase()) {
          sameObjects.push({ path: fromRel, to: toRel, kind: 'case_rename' })
          rawEntries.push({ ...raw, path: fromRel, to: toRel }); continue
        }
        extraSkipped.push({ name: `${fromRel} → ${toRel}`, why: '源和目标是同一对象（硬链/同 inode 指向同一文件），不覆盖也不重复搬移', code: 'same_object' }); continue
      }
      let picked = null
      for (let n = 1; n <= MAX_SUFFIX_ATTEMPTS; n++) {
        let cand = null
        try { cand = pathnorm.normRelpath(suffixName(toRel, n), pathnorm.MODE_NEW) } catch { continue }
        if (cand && !pathExists(absOf(bound.root, cand))) {
          picked = { ...raw, path: fromRel, to: cand }; renamedTargets.push({ from: toRel, to: cand }); break
        }
      }
      if (!picked) throw wsError('file_target_conflict', `目标已存在且加序号后缀 ${MAX_SUFFIX_ATTEMPTS} 次仍冲突（不覆盖）：${toRel}`, 409, { path: toRel, attempts: MAX_SUFFIX_ATTEMPTS })
      rawEntries.push(picked); continue
    }
    rawEntries.push({ ...raw, path: fromRel, to: toRel })
  }
  return { rawEntries, extraSkipped, renamedTargets, sameObjects }
}

export async function planWith(state, bound, key, q) {
  cleanupState(state)
  const stripped = String(q?.action ?? '').replace(/^fs\./, '').toLowerCase()
  const rawAction = stripped === 'rename' ? 'move' : stripped
  const sourceEntries = Array.isArray(q?.entries) ? q.entries : []
  const pre = rawAction === 'move' || rawAction === 'copy'
    ? preprocessMoveCopyEntries(bound, sourceEntries)
    : { rawEntries: sourceEntries, extraSkipped: [], renamedTargets: [], sameObjects: [] }
  let result
  if ((rawAction === 'move' || rawAction === 'copy') && sourceEntries.length > 0 && pre.rawEntries.length === 0) {
    result = {
      ok: true, action: rawAction, planned: 0, entries: [], skipped: [], has_dir: false, bytes: 0, cross_volume: false, reversible: 'none',
      state_digest: localfs.stateDigest(rawAction, [], [{ path: bound.root }], state.localDeps), entry_digests: [], dropped: 0, truncated: false,
      text: '预演：共 ' + sourceEntries.length + ' 项，0 项可执行（均为同一对象/已被跳过，见做不了的清单）。',
    }
  } else {
    result = await localfs.opPlan({ action: q?.action, entries: pre.rawEntries }, [{ path: bound.root }], state.localDeps)
    if (!result.ok) throw wsError('plan_rejected', result.error || '预演失败', 422)
  }
  const planToken = randomBytes(16).toString('hex')
  state.plans.set(planToken, {
    key: key ?? null, caseId: bound.caseId, root: bound.root, action: result.action, entries: result.entries,
    state_digest: result.state_digest, entry_digests: result.entry_digests, confirmed: false, unchecked: false, confirmToken: null, used: false, expires: Date.now() + TTL,
  })
  const { ok, planned, entries, has_dir, bytes, cross_volume, reversible, state_digest, entry_digests, dropped, truncated, text, action } = result
  const skipped = [...(result.skipped ?? []), ...pre.extraSkipped].map((row) => ({ ...row, code: row.code ?? skipCode(row.why) }))
  const baseNotice = truncated ? '目录体积统计到遍历上限，上面大小是下限。' : '预演仅只读核对清单与指纹，未写盘。'
  const notice = baseNotice + ' 指纹只覆盖条目级路径/size/mtime，不是整树内容摘要，不据单个 digest 声称整树内容不变。'
  return {
    ok, action, planned, entries, skipped, has_dir, bytes, cross_volume, reversible, state_digest, entry_digests, dropped, truncated, text, planToken,
    renamedTargets: pre.renamedTargets, sameObjects: pre.sameObjects, digest_scope: 'entry_metadata_only', notice,
  }
}

export function confirmPlan(state, bound, q) {
  cleanupState(state)
  const plan = state.plans.get(String(q?.plan_token ?? q?.planToken ?? ''))
  if (!plan || plan.expires <= Date.now()) throw wsError('plan_required', '请先只读预演生成清单再确认', 409)
  if (plan.caseId !== bound?.caseId || resolve(plan.root) !== resolve(bound.root)) throw wsError('plan_scope_mismatch', '预演清单不属于当前案卷根', 409)
  if (plan.used) throw wsError('plan_used', '该预演清单已执行过，请重新预演', 409)
  if (plan.confirmed) throw wsError('plan_already_confirmed', '本次预演已发放过确认，请勿重复发放', 409)
  plan.confirmed = true
  plan.unchecked = q?.unchecked === true || q?.skip === true
  const token = randomBytes(16).toString('hex')
  plan.confirmToken = token
  state.confirms.set(token, plan)
  return {
    confirmToken: token, unchecked: plan.unchecked, action: plan.action, planned: plan.entries.length, stateDigest: plan.state_digest,
    text: plan.unchecked ? '批准卡已明确 unchecked：允许跳过 state 复核（已记录）。' : '已发放一次性确认；执行时复核 state_digest。',
  }
}

function persistRun(state, record) {
  if (!state.actionsDir) return
  try { writeJsonAtomicSync(join(state.actionsDir, record.id, 'job.json'), record, 0o600) } catch { /* keep in memory */ }
}

function loadRun(state, id, caseId) {
  const live = state.runs.get(id)
  if (live) return live.record
  if (!state.actionsDir || !/^[a-f0-9]{8,32}$/.test(String(id))) return null
  try {
    const row = JSON.parse(readFileSync(join(state.actionsDir, id, 'job.json'), 'utf8'))
    if (row?.id === id && row.caseId === caseId) return row
  } catch { /* missing */ }
  return null
}

function listRuns(state, caseId) {
  if (!state.actionsDir || !existsSync(state.actionsDir)) return []
  let names = []
  try { names = readdirSync(state.actionsDir) } catch { names = [] }
  const out = []
  for (const name of names) { const row = loadRun(state, name, caseId); if (row) out.push(row) }
  return out.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, 30)
}

async function runOperationJob(state, bound, plan, record, run, rootKey, payload, deps) {
  try {
    const raw = (plan.entries ?? []).length === 0
      ? { ok: true, text: '预演清单没有可执行条目（全部已跳过）', done: [], failed: [], skipped: [], cancelled: [], undo: [] }
      : await localfs[OPS[plan.action]](payload, [{ path: bound.root }], deps)
    const result = normalizeRunResult(raw)
    if (result.stopped || run.controller.signal.aborted) {
      const code = result.code || (run.controller.signal.aborted ? 'cancelled' : undefined)
      record.status = code === 'item_timeout' ? 'failed' : 'cancelled'
      record.code = code
      record.error = result.error || '已取消'
    } else {
      record.status = result.ok ? 'completed' : 'failed'
      record.code = result.code
      record.error = result.ok ? undefined : (result.error || result.text)
    }
    record.result = result
    if (plan.action === 'move') {
      for (const e of plan.entries ?? []) if (e.to && existsSync(absOf(bound.root, e.to))) record.libraryUpdated = [...(record.libraryUpdated ?? []), updateLibraryPath(state, bound.caseId, e.path, e.to)]
    } else if (plan.action === 'trash') {
      for (const e of plan.entries ?? []) if (e.path && !pathExists(absOf(bound.root, e.path))) record.libraryUpdated = [...(record.libraryUpdated ?? []), markLibraryDeleted(state, bound.caseId, e.path)]
    }
  } catch (e) {
    record.status = run.controller.signal.aborted ? 'cancelled' : 'failed'
    record.error = e?.message || String(e)
    record.code = e?.code
  } finally {
    record.finishedAt = nowIso()
    run.active = false
    if (state.activeRoots.get(rootKey) === record.id) state.activeRoots.delete(rootKey)
    persistRun(state, record)
  }
}

export function startRun(state, bound, plan, q) {
  if (!plan.confirmed || !plan.confirmToken) throw wsError('plan_confirm_required', '须先由批准卡确认预演清单', 409)
  const confirmToken = String(q?.confirm_token ?? q?.confirmToken ?? '')
  if (!confirmToken || state.confirms.get(confirmToken) !== plan || plan.confirmToken !== confirmToken) {
    throw wsError('confirm_token_required', '缺少批准卡一次性确认令牌（execute 必须带 GUI 确认卡发放的 token）', 403)
  }
  if (q?.skip === true && plan.unchecked !== true) throw wsError('skip_not_approved', '模型 skip 无效：批准卡未明确 unchecked，仍须 state_digest 复核', 409)
  if (plan.used) throw wsError('plan_used', '该预演清单已执行过，请重新预演', 409)
  if (plan.expires <= Date.now()) throw wsError('plan_expired', '预演清单已过期，请重新预演', 409)
  const rootKey = resolve(bound.root)
  if (state.activeRoots.has(rootKey)) throw wsError('file_action_busy', '同一案卷根已有一批整理在执行，请等待或取消后再试', 409)
  plan.used = true; state.confirms.delete(confirmToken)
  const runId = randomBytes(12).toString('hex')
  const controller = new AbortController()
  const record = {
    id: runId, caseId: bound.caseId, action: plan.action, status: 'running', unchecked: plan.unchecked === true,
    entries: plan.entries, createdAt: nowIso(), finishedAt: null, result: null, error: undefined, code: undefined,
  }
  const run = { record, controller, root: rootKey, active: true, done: null }
  state.runs.set(runId, run); state.activeRoots.set(rootKey, runId); persistRun(state, record)
  const payload = { entries: plan.entries, ...(plan.unchecked === true ? { state_digest: localfs.DIGEST_SKIP } : { state_digest: plan.state_digest, entry_digests: plan.entry_digests }) }
  const rawTimeout = Number(q?.item_timeout_ms ?? q?.itemTimeoutMs)
  const deps = { ...state.localDeps, signal: controller.signal, ...(Number.isFinite(rawTimeout) && rawTimeout > 0 && rawTimeout <= 600000 ? { itemTimeoutMs: rawTimeout } : {}) }
  run.done = runOperationJob(state, bound, plan, record, run, rootKey, payload, deps)
  void run.done
  return { runId, status: 'running', action: plan.action, unchecked: plan.unchecked === true, planToken: q?.plan_token ?? q?.planToken ?? null }
}

export function executePlan(state, bound, q) {
  const plan = state.plans.get(String(q?.plan_token ?? q?.planToken ?? ''))
  if (!plan || plan.expires <= Date.now()) throw wsError('plan_required', '请先只读预演生成清单再执行', 409)
  if (plan.caseId !== bound.caseId || resolve(plan.root) !== resolve(bound.root)) throw wsError('plan_scope_mismatch', '预演清单不属于当前案卷根', 409)
  return startRun(state, bound, plan, q)
}

export function executeAsTool(state, bound, args) {
  const plan = state.plans.get(String(args?.plan_token ?? args?.planToken ?? ''))
  if (!plan || plan.expires <= Date.now()) throw wsError('plan_required', '请先只读预演生成清单再执行', 409)
  if (plan.caseId !== bound.caseId) throw wsError('plan_scope_mismatch', '预演清单不属于该案件', 409)
  if (args?.skip === true && plan.unchecked !== true) throw wsError('skip_not_approved', '模型 skip 无效：批准卡未明确 unchecked，仍须 state_digest 复核', 409)
  const confirmToken = String(args?.confirm_token ?? args?.confirmToken ?? '')
  if (!confirmToken || state.confirms.get(confirmToken) !== plan || plan.confirmToken !== confirmToken) {
    throw wsError('confirm_token_required', 'execute 必须带 GUI 确认卡发放的一次性 confirm_token', 403)
  }
  if (args?.entries !== undefined || args?.state_digest !== undefined) throw wsError('server_plan_only', '执行只认服务端预演清单；模型传入的 entries/state_digest 无效', 400)
  return startRun(state, bound, plan, { ...args, confirm_token: confirmToken, skip: false })
}

export function statusRun(state, bound, q) {
  cleanupState(state)
  const id = q?.run_id ?? q?.runId
  if (!id) return { runs: listRuns(state, bound.caseId) }
  const record = loadRun(state, String(id), bound.caseId)
  if (!record) throw wsError('run_not_found', '找不到该整理任务', 404)
  return { run: record, status: record.status }
}

export async function cancelRun(state, bound, q) {
  const rootKey = resolve(bound.root)
  const run = state.runs.get(q?.run_id ?? q?.runId) || state.runs.get(state.activeRoots.get(rootKey))
  if (!run || !run.active) {
    const record = loadRun(state, String(q?.run_id ?? ''), bound.caseId)
    return { cancelled: false, run: record || null, status: record?.status || 'not_running' }
  }
  run.controller.abort(Object.assign(new Error('用户取消'), { code: 'cancelled' }))
  await run.done
  return { cancelled: true, run: run.record, status: run.record.status }
}

export async function writeText(state, bound, q) {
  let rel
  try { rel = pathnorm.normRelpath(q?.path, pathnorm.MODE_NEW) } catch (e) { throw wsError('path_rejected', e.reason || e.message, 422) }
  if (!rel) throw wsError('path_required', '缺少文件路径', 400)
  if (state.isOriginal(bound.caseId, rel)) return { ok: false, code: 'original_readonly', error: 'original_readonly', hint: '另存副本', path: rel }
  const located = localfs.locate(rel, [{ path: bound.root }], {}, pathnorm.MODE_NEW)
  if (!located.ok) throw wsError('path_rejected', located.error, 422)
  if (!located.rest) throw wsError('path_required', '目标须是案卷根内的文件路径', 400)
  const st = await stat(located.abs).catch(() => null)
  if (st?.isDirectory()) throw wsError('target_is_directory', '目标路径是目录', 409)
  if (st?.isFile() && state.isOriginal(bound.caseId, rel)) return { ok: false, code: 'original_readonly', error: 'original_readonly', hint: '另存副本', path: rel }
  if (typeof q?.text !== 'string') throw wsError('text_required', '请提供文本内容', 400)
  const bytes = Buffer.from(q.text, 'utf8')
  await mkdir(dirname(located.abs), { recursive: true })
  const tmp = join(dirname(located.abs), `.workspace_sync-tmp-write-${process.pid}-${randomBytes(4).toString('hex')}`)
  await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 })
  try { await rename(tmp, located.abs) } catch (e) { await unlink(tmp).catch(() => {}); throw e }
  return { ok: true, applied: true, path: rel, bytes: bytes.length, sha256: sha256Hex(bytes) }
}

async function applyEditCommit(state, bound, key, q, rel, target, newContent, diff, afterSha) {
  if (state.isOriginal(bound.caseId, rel)) return { ok: false, code: 'original_readonly', error: 'original_readonly', hint: '另存副本', path: rel }
  cleanupState(state)
  let snap
  const previewToken = q?.preview_token ?? q?.previewToken
  if (previewToken) {
    snap = state.edits.get(String(previewToken))
    if (!snap || snap.caseId !== bound.caseId || snap.rel !== rel || (snap.key !== null && snap.key !== key)) throw wsError('preview_token_invalid', '预览令牌无效，请重新预览', 409)
    if (snap.used) throw wsError('preview_token_used', '该预览已应用过；同意后只生成一份派生版本，请重新预览', 409)
    if (snap.expires <= Date.now()) throw wsError('preview_token_expired', '预览已过期，请重新预览', 409)
  } else {
    const em = q?.expected_mtime_ms ?? q?.expectedMtimeMs, es = q?.expected_size ?? q?.expectedSize
    if (em === undefined || es === undefined) throw wsError('preview_required', '请先预览并携带 previewToken（或 expected_mtime_ms/expected_size）', 409)
    snap = { mtimeMs: Number(em), size: Number(es), sha256: null, expires: Infinity, used: false }
  }
  const curSt = await stat(target).catch(() => null)
  if (!curSt?.isFile() || Math.round(curSt.mtimeMs) !== Math.round(snap.mtimeMs) || curSt.size !== snap.size) {
    throw wsError('edit_version_conflict', '文件在预览后已变化（版本冲突 409），请重新预览', 409)
  }
  if (snap.sha256 && sha256Hex(await readFile(target)) !== snap.sha256) {
    throw wsError('edit_version_conflict', '文件内容在预览后已变化（版本冲突 409），请重新预览', 409)
  }
  const tmp = join(dirname(target), `.workspace_sync-tmp-edit-${process.pid}-${randomBytes(4).toString('hex')}`)
  await writeFile(tmp, Buffer.from(newContent, 'utf8'), { flag: 'wx', mode: 0o600 })
  try { await rename(tmp, target) } catch (e) { await unlink(tmp).catch(() => {}); throw e }
  if (previewToken && snap) snap.used = true
  const after = await stat(target)
  return { ok: true, dry_run: false, applied: true, path: rel, diff: diff.text, diffStats: { added: diff.added, removed: diff.removed }, revision: { mtimeMs: after.mtimeMs, size: after.size, sha256: afterSha } }
}

export async function editText(state, bound, key, q) {
  let rel
  try { rel = pathnorm.normRelpath(q?.path, pathnorm.MODE_EXISTING) } catch (e) { throw wsError('path_rejected', e.reason || e.message, 422) }
  if (!rel) throw wsError('path_required', '缺少文件路径', 400)
  if (state.isOriginal(bound.caseId, rel)) return { ok: false, code: 'original_readonly', error: 'original_readonly', hint: '另存副本', path: rel }
  const located = localfs.locate(rel, [{ path: bound.root }], {}, pathnorm.MODE_EXISTING)
  if (!located.ok) throw wsError('path_rejected', located.error, 422)
  const target = located.abs
  const st = await stat(target).catch(() => null)
  if (!st?.isFile()) throw wsError('file_not_found', '文件不存在或不是普通文件', 404)
  const oldText = q?.old_text ?? q?.oldText, newText = q?.new_text ?? q?.newText
  if (typeof oldText !== 'string' || oldText.length === 0) throw wsError('old_text_required', '请提供要替换的原文 oldText', 400)
  if (typeof newText !== 'string') throw wsError('new_text_required', '请提供替换后的 newText', 400)
  let buf, content
  try { buf = await readFile(target) } catch (e) { throw wsError('unreadable', '文件不可读：' + (e.code || 'error'), 403) }
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { throw wsError('not_text', '目标不是可读文本文件', 400) }
  let count = 0, first = -1
  for (let idx = content.indexOf(oldText); idx !== -1; idx = content.indexOf(oldText, idx + 1)) { count++; if (first < 0) first = idx; if (count > 1) break }
  if (count === 0) throw wsError('old_text_not_found', '原文 oldText 在文件中不存在', 409)
  if (count > 1) throw wsError('old_text_not_unique', 'oldText 在该文件出现多次或重叠，拒绝歧义替换（请提供唯一原文）', 409)
  const newContent = content.slice(0, first) + newText + content.slice(first + oldText.length)
  const diff = makeDiff(content, newContent, rel)
  const beforeSha = sha256Hex(buf), afterSha = sha256Hex(Buffer.from(newContent, 'utf8'))
  if (q?.apply !== true) {
    cleanupState(state)
    const previewToken = randomBytes(16).toString('hex')
    state.edits.set(previewToken, { key: key ?? null, caseId: bound.caseId, root: bound.root, rel, mtimeMs: st.mtimeMs, size: st.size, sha256: beforeSha, afterSha, expires: Date.now() + TTL, used: false })
    return {
      ok: true, dry_run: true, applied: false, path: rel, diff: diff.text, diffStats: { added: diff.added, removed: diff.removed },
      revision: { mtimeMs: st.mtimeMs, size: st.size, sha256: beforeSha }, previewToken,
      note: '仅预览：文件字节未改变。apply:true 须带 previewToken 并在版本变化时重试。',
    }
  }
  return applyEditCommit(state, bound, key, q, rel, target, newContent, diff, afterSha)
}
