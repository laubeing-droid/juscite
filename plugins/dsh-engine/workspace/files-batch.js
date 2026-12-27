/**
 * P11-W05 批量搬删薄桥（workspace）：将 DriveFilesService / DriveFoldersService 接到本机案卷根。
 */
import { dirname, basename, join, resolve } from 'node:path'
import { existsSync, readdirSync, statSync as fsStatSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, unlink } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { nowIso, readJsonSync, writeJsonAtomicSync } from './lib/shared.js'
import { DriveError, DriveFilesService } from './vendor/access-deps/drive.files.service.mjs'
import { DriveFoldersService } from './vendor/access-deps/drive.folders.service.mjs'
import { collectOriginalSet, localfs, normKey, pathnorm, touchedByOriginal, wsError } from './materials-lib/files-common.js'

const { BACKUP_DIR, TRASH_DIR } = localfs

function precheckBatchItems(items, op, rootAbs, priorStore) {
  const checked = [], invalid = []
  for (const [index, item] of items.entries()) {
    const fromRaw = item?.from, toRaw = item?.to
    const prior = priorStore?.items?.[index]
    if (prior?.status === 'ok' && prior.from === fromRaw) { checked.push({ index, from: prior.from, to: prior.to, prior }); continue }
    let fromRel, toRel = null, fromLoc, toLoc = null
    try {
      fromRel = pathnorm.normRelpath(fromRaw, pathnorm.MODE_EXISTING)
      if (!fromRel) throw Object.assign(new Error('源路径不能为空'), { reason: '源路径不能为空' })
      fromLoc = localfs.locate(fromRel, [{ path: rootAbs }], {}, pathnorm.MODE_EXISTING)
      if (!fromLoc.ok) throw Object.assign(new Error(fromLoc.error), { reason: fromLoc.error })
      if (op !== 'delete') {
        const rawTo = toRaw !== undefined && toRaw !== null && toRaw !== '' ? toRaw : fromRel
        toRel = pathnorm.normRelpath(rawTo, pathnorm.MODE_NEW)
        if (!toRel) throw Object.assign(new Error('目标路径不能为空'), { reason: '目标路径不能为空' })
        toLoc = localfs.locate(toRel, [{ path: rootAbs }], {}, pathnorm.MODE_NEW)
        if (!toLoc.ok) throw Object.assign(new Error(toLoc.error), { reason: toLoc.error })
      }
    } catch (e) {
      const rec = { index, from: item?.from ?? '', to: item?.to ?? null, status: 'rejected', error: 'path_escape', why: e.reason || e.message }
      invalid.push(rec); checked.push(rec); continue
    }
    checked.push({ index, from: fromRel, to: toRel, fromAbs: fromLoc.abs, toAbs: toLoc?.abs ?? null })
  }
  return { checked, invalid }
}

function buildBatchPolicy(caseId, rootAbs, nameOverrides, originalSet) {
  const locate = (rel, mode) => {
    const norm = pathnorm.normRelpath(rel, mode)
    const loc = localfs.locate(norm, [{ path: rootAbs }], {}, mode)
    return { norm, loc }
  }
  return {
    async scope(_actor, workspaceId) { if (workspaceId !== caseId) throw new DriveError(403, '目标工作区不属于当前案件', 'workspace_forbidden') },
    async folderInScope(_actor, folderId) {
      if (!folderId) return
      const { loc } = locate(folderId, pathnorm.MODE_NEW)
      if (!loc.ok) throw new DriveError(400, loc.error, 'folder_outside_root')
    },
    async file(actor, fileId, need) {
      const { norm: rel, loc } = locate(fileId, pathnorm.MODE_EXISTING)
      if (!loc.ok) throw new DriveError(400, loc.error, 'path_escape')
      if (!existsSync(loc.abs)) throw new DriveError(404, '源文件不存在：' + rel, 'file_not_found')
      const st = fsStatSync(loc.abs)
      const rec = {
        id: rel, name: nameOverrides.get(rel) || basename(rel), userId: actor.userId, workspaceId: caseId,
        folderId: dirname(rel) === '.' ? '' : dirname(rel), storagePath: rel, sizeBytes: st.size,
        extension: basename(rel).includes('.') ? ('.' + basename(rel).split('.').pop().toLowerCase()) : '',
        checksum: '', description: '', isDirectory: st.isDirectory(),
      }
      if (need === 'write' && touchedByOriginal(originalSet(caseId), rec.id)) throw new DriveError(409, '需先由 owner 更新引用', 'needs_owner_update')
      return rec
    },
    async folder(actor, folderId, need) {
      const { norm: rel, loc } = locate(folderId, pathnorm.MODE_EXISTING)
      if (!loc.ok) throw new DriveError(400, loc.error, 'path_escape')
      if (!existsSync(loc.abs) || !fsStatSync(loc.abs).isDirectory()) throw new DriveError(404, '源目录不存在：' + rel, 'folder_not_found')
      if (need === 'write' && touchedByOriginal(originalSet(caseId), rel)) throw new DriveError(409, '目标目录含需 owner 更新的原件引用', 'needs_owner_update')
      return { id: rel, name: basename(rel), userId: actor.userId, workspaceId: caseId }
    },
  }
}

function buildBatchStorage(rootAbs, storageOps) {
  const absOf = (rel) => join(rootAbs, rel)
  return {
    async copyThenCommit(key, copies, commit) {
      const done = []
      try {
        for (const c of copies) {
          const src = absOf(c.sourceRef), dst = absOf(c.destinationRef)
          if (!src.startsWith(rootAbs) || !dst.startsWith(rootAbs)) throw new DriveError(400, '路径越权', 'path_escape')
          if (existsSync(dst)) throw new DriveError(409, '目标已存在：' + c.destinationRef, 'target_exists')
          await mkdir(dirname(dst), { recursive: true })
          await copyFile(src, dst, 1)
          done.push(dst)
        }
        return await commit({ id: key })
      } catch (e) {
        for (const dst of done.reverse()) await unlink(dst).catch(() => {})
        throw e
      }
    },
    async reconcileDelete(opId) {
      const op = storageOps.get(opId)
      if (!op) return null
      if (!op.failed?.length) return { status: 'trash_copy', kept: op.moved.length, note: '已移入 .workspace_sync-backup/.trash 回收副本（未进系统回收站）' }
      const restored = [], failedRestore = []
      for (const entry of [...op.moved].reverse()) {
        try {
          if (existsSync(entry.orig)) throw Object.assign(new Error('原位置已出现同名文件'), { code: 'EEXIST' })
          await mkdir(dirname(entry.orig), { recursive: true })
          await rename(entry.trash, entry.orig)
          restored.push(entry.rel)
        } catch (e) { failedRestore.push({ rel: entry.rel, error: e.code || e.message }) }
      }
      return { status: failedRestore.length ? 'partial' : 'compensated', failed: op.failed, restored, failedRestore, note: '删除失败已按存储补偿回滚已移走的条目' }
    },
  }
}

function buildFileRepo(caseId, rootAbs, nameOverrides, storageOps, activity) {
  const absOf = (rel) => join(rootAbs, rel)
  return {
    async fileNameExists({ folderId, name }) {
      const rel = [folderId || '', name].filter(Boolean).join('/')
      if (!rel || rel === '.') return false
      const target = absOf(rel)
      if (!target.startsWith(rootAbs) || existsSync(target)) return true
      try { const dir = dirname(target); if (existsSync(dir)) return readdirSync(dir).some((n) => n.toLowerCase() === name.toLowerCase()) } catch { /* ignore */ }
      return false
    },
    async createCopies({ userId, workspaceId, files }) {
      return files.map((f) => ({
        file: { id: f.id, name: f.name, storagePath: [f.folderId || '', f.name].filter(Boolean).join('/'), folderId: f.folderId, workspaceId, userId },
        version: { id: f.id + '-v1' },
      }))
    },
    async moveItems({ userId, files: moves, folders }) {
      const moved = []
      for (const [isFolder, list] of [[false, moves], [true, folders]]) {
        for (const mv of list) {
          if (mv.targetWorkspaceId !== caseId) throw new DriveError(403, '跨工作区移动不允许', 'workspace_forbidden')
          const srcId = isFolder ? mv.folderId : mv.fileId
          const destRel = [mv.targetFolderId || '', isFolder ? basename(srcId) : (nameOverrides.get(srcId) || basename(srcId))].filter(Boolean).join('/')
          const dstAbs = absOf(destRel)
          if (!dstAbs.startsWith(rootAbs)) throw new DriveError(400, '目标越权', 'path_escape')
          if (existsSync(dstAbs)) throw new DriveError(409, '目标已存在：' + destRel, isFolder ? 'folder_name_exists' : 'target_exists')
          await mkdir(dirname(dstAbs), { recursive: true })
          await rename(absOf(srcId), dstAbs)
          moved.push({ id: srcId, name: basename(destRel), folderId: mv.targetFolderId || '', storagePath: destRel, userId, workspaceId: caseId, from: srcId, to: destRel, ...(isFolder ? { isFolder: true } : {}) })
        }
      }
      return { files: moved.filter((x) => !x.isFolder), folders: moved.filter((x) => x.isFolder) }
    },
    async deleteItemsWithStorageOperation({ fileIds, folderIds }) {
      const opId = 'del-' + randomBytes(8).toString('hex'), moved = [], failed = [], stamp = String(Date.now())
      for (const [kind, ids] of [['file', fileIds || []], ['folder', folderIds || []]]) {
        for (const rel of ids) {
          const srcAbs = absOf(rel), trash = join(rootAbs, BACKUP_DIR, TRASH_DIR, `${rel}.${stamp}`)
          try {
            if (!existsSync(srcAbs)) throw Object.assign(new Error('不存在'), { code: 'ENOENT' })
            await mkdir(dirname(trash), { recursive: true })
            await rename(srcAbs, trash)
            moved.push({ rel, kind, orig: srcAbs, trash })
          } catch (e) { failed.push({ rel, kind, code: e.code || e.message }) }
        }
      }
      storageOps.set(opId, { moved, failed })
      if (activity.length > 5000) activity.splice(0, 1000)
      return { storageOperationId: opId, filesDeleted: failed.length ? 0 : moved.filter((x) => x.kind === 'file').length, foldersDeleted: failed.length ? 0 : moved.filter((x) => x.kind === 'folder').length, ...(failed.length ? { failed } : {}) }
    },
  }
}

function buildFolderRepo(rootAbs) {
  const absOf = (rel) => join(rootAbs, rel)
  return {
    async collectFolderTree(id) {
      if (!existsSync(absOf(id)) || !fsStatSync(absOf(id)).isDirectory()) return [id]
      const out = [id]
      const walk = async (absDir, relDir) => {
        let ents = []; try { ents = await readdir(absDir, { withFileTypes: true }) } catch { return }
        for (const ent of ents) if (ent.isDirectory() && !ent.isSymbolicLink()) { const r = relDir + '/' + ent.name; out.push(r); await walk(join(absDir, ent.name), r) }
      }
      await walk(absOf(id), id)
      return out
    },
    async listFilesInFolders(ids) {
      const out = []
      for (const id of ids) {
        let ents = []; try { ents = await readdir(absOf(id), { withFileTypes: true }) } catch { continue }
        for (const ent of ents) if (ent.isFile() && !ent.isSymbolicLink()) out.push({ id: [id, ent.name].join('/') })
      }
      return out
    },
    async folderNameExists({ folderId, name }) { return existsSync(absOf([folderId || '', name].filter(Boolean).join('/'))) },
    async folderMoveIsAcyclic(folderId, targetFolderId) {
      const src = normKey(folderId), tgt = normKey(targetFolderId || '')
      return !tgt || !(tgt === src || tgt.startsWith(src + '/'))
    },
  }
}

async function executeDeleteBatch(checked, dirsSvc, actor) {
  const out = [], pendingRows = checked.filter((row) => !row.prior)
  let executed = 0
  try {
    const fileIds = [], folderIds = []
    for (const row of pendingRows) (fsStatSync(row.fromAbs).isDirectory() ? folderIds : fileIds).push(row.from)
    const r = await dirsSvc.deleteItems(actor, { fileIds, folderIds })
    executed = pendingRows.length
    const failedList = r.compensation?.failed || r.failed || []
    const failMap = new Map(failedList.map((f) => [f.rel, f]))
    for (const row of checked) {
      if (row.prior) { out.push({ from: row.from, to: row.to, status: 'ok', reused: true }); continue }
      const f = failMap.get(row.from)
      if (f) out.push({ from: row.from, to: null, status: 'failed', error: f.code || 'delete_failed', compensation: r.compensation })
      else if (failedList.length) out.push({ from: row.from, to: null, status: 'compensated', restored: true, compensation: r.compensation })
      else out.push({ from: row.from, to: null, status: 'ok', trash: r.compensation?.note })
    }
  } catch (e) {
    const code = e?.code || 'delete_failed'
    for (const row of checked) {
      out.push(row.prior ? { from: row.from, to: row.to, status: 'ok', reused: true } : { from: row.from, to: null, status: 'failed', error: code, ...(e?.message ? { message: e.message } : {}) })
    }
  }
  return { out, executed }
}

async function executeCopyMoveBatch(op, caseId, checked, filesSvc, dirsSvc, nameOverrides, actor) {
  const out = []
  let executed = 0
  for (const row of checked) {
    if (row.prior) { out.push({ from: row.from, to: row.to, status: 'ok', reused: true }); continue }
    const base = { from: row.from, to: row.to }
    try {
      if (op === 'copy') {
        const wanted = row.to || row.from
        nameOverrides.set(row.from, basename(wanted))
        const created = await filesSvc.copy(actor, { fileIds: [row.from], targetWorkspaceId: caseId, targetFolderId: dirname(wanted) === '.' ? '' : dirname(wanted) })
        nameOverrides.delete(row.from); executed++
        out.push({ ...base, to: created[0]?.storagePath ?? wanted, status: 'ok' })
      } else if (fsStatSync(row.fromAbs).isDirectory()) {
        const targetFolder = dirname(row.to) === '.' ? '' : dirname(row.to)
        if (normKey(row.to) === normKey(row.from) || normKey(row.to).startsWith(normKey(row.from) + '/')) {
          throw new DriveError(400, '不能把文件夹移动到自己或子目录里', 'move_into_descendant')
        }
        const r = await dirsSvc.moveItems(actor, { fileIds: [], folderIds: [row.from], targetWorkspaceId: caseId, targetFolderId: targetFolder })
        executed++; out.push({ ...base, to: r.folders?.[0]?.storagePath ?? row.to, status: 'ok' })
      } else {
        nameOverrides.set(row.from, basename(row.to))
        const r = await dirsSvc.moveItems(actor, { fileIds: [row.from], folderIds: [], targetWorkspaceId: caseId, targetFolderId: dirname(row.to) === '.' ? '' : dirname(row.to) })
        nameOverrides.delete(row.from); executed++
        out.push({ ...base, to: r.files?.[0]?.storagePath ?? row.to, status: 'ok' })
      }
    } catch (e) {
      nameOverrides.delete(row.from)
      const code = e?.code || 'op_failed'
      out.push({ ...base, status: 'failed', error: code, ...(e?.needs_owner_update || code === 'needs_owner_update' ? { needs_owner_update: true } : {}), ...(e?.message ? { message: e.message } : {}) })
    }
  }
  return { out, executed }
}

async function runBatch(state, { caseId, root, op, items, batchId } = {}) {
  if (state.closed) throw wsError('files_batch_closed', '批量服务已关闭', 503)
  if (!['copy', 'move', 'delete'].includes(op)) throw wsError('batch_op_invalid', 'op 只支持 copy/move/delete', 400)
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) throw wsError('batch_items_invalid', '请选择 1 至 200 项', 400)
  if (typeof root !== 'string' || !root) throw wsError('root_required', '缺少案卷根', 400)
  const rootAbs = resolve(root)
  let safeBatchId = null
  if (batchId !== undefined && batchId !== null && batchId !== '') {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(String(batchId))) throw wsError('batch_id_invalid', 'batch_id 只允许字母数字与 . _ -', 400)
    safeBatchId = String(batchId)
  }
  const priorStore = safeBatchId && state.batchesDir ? readJsonSync(join(state.batchesDir, safeBatchId + '.json'), null) : null
  const { checked, invalid } = precheckBatchItems(items, op, rootAbs, priorStore)
  if (invalid.length) {
    return { ok: false, status: 'rejected', error: 'path_escape', message: '存在越权或非法路径，整批未执行', items: checked.map((r) => ({ from: r.from, to: r.to ?? null, status: r.status || 'skipped', ...(r.error ? { error: r.error } : {}), ...(r.prior ? { reused: true } : {}) })), executed: 0 }
  }
  if (op !== 'copy') {
    const orig = state.originalSet(caseId)
    for (const row of checked) {
      if (!row.prior && touchedByOriginal(orig, row.from)) {
        return {
          ok: false, status: 'needs_owner_update', needs_owner_update: true, error: 'needs_owner_update',
          message: '目标路径有材料/证据引用，须先由 owner 更新引用后再改名或删除',
          items: checked.map((r) => ({ from: r.from, to: r.to ?? null, status: 'rejected', error: r.index === row.index ? 'needs_owner_update' : (r.prior ? 'ok' : 'skipped'), needs_owner_update: r.index === row.index })),
        }
      }
    }
  }
  const nameOverrides = new Map(), storageOps = new Map(), actor = { userId: 'local_single_user' }
  const activityRepo = {
    async recordFile(fileId, userId, kind, detail) { state.activity.push({ kind, fileId, userId, ...(detail ? { detail } : {}) }) },
    async recordWorkspace(workspaceId, userId, kind, _d, extra) { state.activity.push({ kind, workspaceId, userId, ...(extra || {}) }) },
  }
  const policy = buildBatchPolicy(caseId, rootAbs, nameOverrides, state.originalSet)
  const storage = buildBatchStorage(rootAbs, storageOps)
  const { repo, foldersRepo } = buildBatchRepos(caseId, rootAbs, nameOverrides, storageOps, state.activity)
  const filesSvc = new DriveFilesService({ repository: repo, policy, activity: activityRepo, storage, effects: { async indexVersion() {} } })
  const dirsSvc = new DriveFoldersService({ folders: foldersRepo, files: repo, policy, activity: activityRepo, storage })
  const { out, executed } = op === 'delete'
    ? await executeDeleteBatch(checked, dirsSvc, actor)
    : await executeCopyMoveBatch(op, caseId, checked, filesSvc, dirsSvc, nameOverrides, actor)
  const ok = out.every((r) => r.status === 'ok')
  if (safeBatchId && state.batchesDir) {
    try { writeJsonAtomicSync(join(state.batchesDir, safeBatchId + '.json'), { batchId: safeBatchId, op, caseId, updatedAt: nowIso(), items: out }, 0o600) } catch { /* ignore */ }
  }
  return { ok, status: ok ? 'completed' : 'partial', op, caseId, items: out, executed }
}

export function createFilesBatchService({ dataDir, materialJobs } = {}) {
  const manifestDir = dataDir ? join(dataDir, 'workspace-data', 'material-jobs', 'cases') : null
  const state = {
    batchesDir: dataDir ? join(dataDir, 'workspace-data', 'file-batches') : null,
    activity: [], closed: false,
    originalSet: (cid) => collectOriginalSet(cid, materialJobs, manifestDir),
  }
  return { run: (opts) => runBatch(state, opts), close() { state.closed = true }, activity: state.activity }
}

export function registerFilesBatch(ctx, { dataDir, defineTool: tool = defineTool, materialJobs, readWorkspacePath } = {}) {
  const service = createFilesBatchService({ dataDir, materialJobs, readWorkspacePath })
  ctx.tools.register(tool({
    name: 'files_batch',
    description: '批量复制/移动/删除案卷内文件（逐件回执；copy 去重名、move 拒子目录环、越权整批拒、delete 失败补偿可见；有材料/证据引用的路径返回 needs_owner_update 拒绝直接破坏原件）。',
    policy: 'on-request',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id' },
      op: { type: 'string', required: true, description: 'copy|move|delete' },
      items: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '[{from,to?}] 相对案卷根的路径' },
      batch_id: { type: 'string', description: '可选批次幂等键：已成功项重跑不重做' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args) {
      const caseId = args?.case_id ?? args?.caseId
      if (typeof caseId !== 'string' || !caseId) throw wsError('case_required', '缺少案件 id', 400)
      const found = readWorkspacePath(caseId)
      return service.run({ caseId: found.caseId, root: found.root, op: args?.op, items: args?.items, batchId: args?.batch_id ?? args?.batchId })
    },
    presentCall: () => ({ card: 'generic', title: '批量搬删文件', kind: 'write' }),
  }))
  ctx.effect(() => () => service.close())
  return service
}
