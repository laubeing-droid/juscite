import { existsSync, readFileSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, rmdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { extractFile, revisionKey } from '../extract.mjs'
import { resolveInRoot, realpathGuard, folderMoveIsAcyclic } from '../files.js'
import { moveMaterialFile, createMaterialsService } from '../materials.js'
import { createClassifierService } from '../material-classifier.js'
import { IMPORTABLE_EXTENSIONS, MAX_IMPORT_BYTES, SKIP_DIRS, str, workspaceError, readWorkspacePath, activeWorkspaceEntry } from './ws-paths.js'
import { sanitizeImportName, materialStates } from './ws-files.js'

const normFolderRel = raw => String(raw ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim()

async function importOneMaterialItem({ found, targetDirRaw, caseId, materialsStore }, item) {
  const rawName = String(item?.name ?? '').trim()
  if (item?.isDir === true || item?.is_dir === true || item?.kind === 'directory') return { name: rawName, path: null, bytes: 0, skipped: true, error: 'directory_skipped', reason: '不支持直接导入目录，请展开后逐件选择' }
  const safeName = sanitizeImportName(rawName), ext = extname(safeName).toLowerCase()
  if (!IMPORTABLE_EXTENSIONS.has(ext)) return { name: rawName, path: null, bytes: 0, error: 'unsupported_format', reason: `不支持的文件格式：${ext || '无扩展名'}` }
  let buf
  if (typeof item?.contentBase64 === 'string') buf = Buffer.from(item.contentBase64, 'base64')
  else if (typeof item?.text === 'string') buf = Buffer.from(item.text, 'utf8')
  else if (typeof item?.sourcePath === 'string' && item.sourcePath.trim()) {
    const srcAbs = resolve(item.sourcePath.trim()), srcStat = await lstat(srcAbs).catch(() => null)
    if (!srcStat) return { name: rawName, path: null, bytes: 0, error: 'source_missing' }
    if (srcStat.isDirectory()) return { name: rawName, path: null, bytes: 0, skipped: true, error: 'directory_skipped', reason: '不支持直接导入目录' }
    if (srcStat.isSymbolicLink()) return { name: rawName, path: null, bytes: 0, error: 'symlink_rejected' }
    if (srcStat.size > MAX_IMPORT_BYTES) return { name: rawName, path: null, bytes: srcStat.size, error: 'file_too_large' }
    buf = await readFile(srcAbs)
  } else return { name: rawName, path: null, bytes: 0, error: 'empty_payload' }
  const declaredSize = Number(item?.size)
  if (buf.length > MAX_IMPORT_BYTES || (Number.isFinite(declaredSize) && declaredSize > MAX_IMPORT_BYTES)) return { name: rawName, path: null, bytes: Math.max(buf.length, declaredSize || 0), error: 'file_too_large', reason: '单文件超过 100 MiB 上限' }
  const stem = ext ? safeName.slice(0, -ext.length) : safeName
  let finalName = safeName, relPath = `${targetDirRaw}/${finalName}`, counter = 2
  while (existsSync(join(found.root, relPath)) && counter <= 100) { finalName = `${stem} (${counter})${ext}`; relPath = `${targetDirRaw}/${finalName}`; counter += 1 }
  const destAbs = resolveInRoot(found.root, relPath)
  if (!destAbs || !realpathGuard(found.root, destAbs)) return { name: rawName, path: null, bytes: 0, error: 'path_escaped' }
  try {
    await writeFile(destAbs, buf, { flag: 'wx' })
    const st = await stat(destAbs), rev = revisionKey(buf)
    const mat = materialsStore.registerMaterial(relPath, { size: st.size, mtimeMs: st.mtimeMs, sha256: rev, revision: rev }, { caseId })
    return { name: finalName, originalName: rawName, path: relPath, bytes: buf.length, materialId: mat.materialId, revision: mat.revision, error: null }
  } catch (err) { return { name: rawName, path: null, bytes: 0, error: err?.code || 'write_failed', reason: err instanceof Error ? err.message : String(err) } }
}

function mountFolderCrudRoutes({ apiRoute, json, materialsStore }) {
  apiRoute('/folders/create', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}, found = readWorkspacePath(str(b.caseId ?? b.case_id)), rel = normFolderRel(b.path)
    if (!rel) throw workspaceError('目录路径不能为空', 400)
    const abs = resolveInRoot(found.root, rel)
    if (!abs || !realpathGuard(found.root, abs)) throw workspaceError('路径越界：只能访问案卷目录内', 400)
    if (existsSync(abs)) return json({ ok: false, error: 'folder_exists', path: rel, message: '同名目录或文件已存在' }, 409)
    await mkdir(abs, { recursive: true })
    return json({ ok: true, path: rel })
  })
  apiRoute('/folders/rename', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}, caseId = str(b.caseId ?? b.case_id), found = readWorkspacePath(caseId), fromRel = normFolderRel(b.from)
    const toName = sanitizeImportName(b.name ?? basename(normFolderRel(b.to))), toRel = b.to ? normFolderRel(b.to) : normFolderRel(`${dirname(fromRel) === '.' ? '' : dirname(fromRel)}/${toName}`)
    if (!fromRel || !toRel) throw workspaceError('缺少目录路径', 400)
    const fromAbs = resolveInRoot(found.root, fromRel), toAbs = resolveInRoot(found.root, toRel)
    if (!fromAbs || !toAbs || !realpathGuard(found.root, fromAbs) || !realpathGuard(found.root, toAbs)) throw workspaceError('路径越界：只能访问案卷目录内', 400)
    const st = await lstat(fromAbs).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw workspaceError('源目录不存在或不是普通目录', 404)
    if (fromRel !== toRel && existsSync(toAbs)) return json({ ok: false, error: 'folder_exists', path: toRel, message: '同名兄弟目录已存在' }, 409)
    if (fromRel !== toRel) { await rename(fromAbs, toAbs); materialsStore.updateMaterialPath(caseId, fromRel, toRel) }
    return json({ ok: true, from: fromRel, to: toRel, path: toRel })
  })
  apiRoute('/folders/move', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}, caseId = str(b.caseId ?? b.case_id), found = readWorkspacePath(caseId), fromRel = normFolderRel(b.from), toRel = normFolderRel(b.to)
    if (!fromRel || !toRel) throw workspaceError('缺少目录路径', 400)
    if (!folderMoveIsAcyclic(fromRel, toRel)) return json({ ok: false, error: 'folder_move_acyclic', from: fromRel, to: toRel, message: '不能把目录移动到自身或其后代目录内' }, 400)
    const fromAbs = resolveInRoot(found.root, fromRel), toAbs = resolveInRoot(found.root, toRel)
    if (!fromAbs || !toAbs || !realpathGuard(found.root, fromAbs) || !realpathGuard(found.root, toAbs)) throw workspaceError('路径越界：只能访问案卷目录内', 400)
    const st = await lstat(fromAbs).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw workspaceError('源目录不存在或不是普通目录', 404)
    if (existsSync(toAbs)) return json({ ok: false, error: 'folder_exists', path: toRel, message: '目标位置已存在同名目录' }, 409)
    await mkdir(dirname(toAbs), { recursive: true }); await rename(fromAbs, toAbs); materialsStore.updateMaterialPath(caseId, fromRel, toRel)
    return json({ ok: true, from: fromRel, to: toRel, path: toRel })
  })
  apiRoute('/folders/delete-empty', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}, found = readWorkspacePath(str(b.caseId ?? b.case_id)), rel = normFolderRel(b.path)
    if (!rel) throw workspaceError('目录路径不能为空', 400)
    const abs = resolveInRoot(found.root, rel)
    if (!abs || !realpathGuard(found.root, abs)) throw workspaceError('路径越界：只能访问案卷目录内', 400)
    const st = await lstat(abs).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw workspaceError('目标目录不存在或不是普通目录', 404)
    const items = await readdir(abs)
    if (items.length > 0) return json({ ok: false, error: 'folder_not_empty', path: rel, count: items.length, entries: items.slice(0, 20), message: '目录非空，请先确认并移出内含材料' }, 409)
    await rmdir(abs)
    return json({ ok: true, deleted: rel })
  })
}

function mountManagedMaterialsRoutes(ctx, { apiRoute, json, materialsService, classifierService, ensureAuthorized, resolveRoot }) {
  const authed = (path, methods, fn) => apiRoute(path, methods, async req => (await ensureAuthorized(req)) ?? fn(req))
  authed('/materials/tree', ['GET', 'HEAD'], async req => { const u = new URL(req.url); return json(await materialsService.tree(u.searchParams.get('subpath') ?? u.searchParams.get('path') ?? '', { root: resolveRoot(u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? '') })) })
  authed('/materials/write', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}, root = resolveRoot(str(b.caseId ?? b.case_id))
    return b.kind === 'folder' ? json(await materialsService.mkdir(b.path, { root })) : json(await materialsService.write(b.path, b.content, { root, encoding: b.encoding === 'base64' ? 'base64' : 'utf8', expectedRevision: b.expectedRevision ?? b.expected_revision }))
  })
  authed('/materials/delete', ['POST'], async req => { const b = (await req.json().catch(() => null)) ?? {}, res = await materialsService.remove(b.path, { root: resolveRoot(str(b.caseId ?? b.case_id)), confirmed: b.confirmed === true }); return json(res, res.ok ? 200 : (res.error === 'confirm_required' ? 400 : 409)) })
  authed('/materials/extract', ['GET', 'HEAD'], async req => { const u = new URL(req.url); return json(await materialsService.extract(u.searchParams.get('path') ?? '', { root: resolveRoot(u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? '') })) })
  authed('/materials/classify-plan', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}
    if (b.action === 'update' && b.planId) return json({ ok: true, plan: classifierService.updatePlanItem(b.planId, { path: b.path, category: b.category }) })
    if (b.action === 'get' && b.planId) return json({ ok: true, plan: classifierService.getPlan(b.planId) })
    if (b.action === 'list') return json({ ok: true, plans: classifierService.listPlans() })
    return json({ ok: true, plan: await classifierService.plan(resolveRoot(str(b.caseId ?? b.case_id)), { targetRoot: b.targetRoot ?? '', paths: Array.isArray(b.paths) ? b.paths : undefined, useModel: b.useModel === true }) })
  })
  authed('/materials/classify-apply', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}, planId = str(b.planId ?? b.id)
    if (!planId) return json({ ok: false, error: 'missing_plan_id' }, 400)
    const applied = await classifierService.applyPlan(planId, { only: Array.isArray(b.only) ? b.only : undefined, onlyFailed: b.onlyFailed === true, signal: req.signal })
    return json(applied, applied.ok ? 200 : 409)
  })
  ctx.tools.register(defineTool({ name: 'materials_tree', description: '列出受管资料树（仅返回相对路径，不含本机绝对路径）。', parameters: { case_id: { type: 'string' }, subpath: { type: 'string' } }, execute: args => materialsService.tree(args?.subpath ?? '', { root: resolveRoot(args?.case_id) }), presentCall: () => ({ card: 'generic', title: '受管资料树', kind: 'read' }) }))
  ctx.tools.register(defineTool({ name: 'materials_read', description: '按相对路径读取受管资料文本（拒绝二进制/符号链接越界，不返回绝对路径）。', parameters: { case_id: { type: 'string' }, path: { type: 'string', required: true }, offset: { type: 'integer' }, max_bytes: { type: 'integer' } }, execute: args => materialsService.read(args?.path, { root: resolveRoot(args?.case_id), offset: args?.offset ?? 0, maxBytes: args?.max_bytes }), presentCall: () => ({ card: 'generic', title: '读取受管资料', kind: 'read' }) }))
  ctx.tools.register(defineTool({ name: 'materials_move', description: '在受管资料树内按相对路径移动文件（禁止覆盖重名、拒绝符号链接与跨卷）。', parameters: { case_id: { type: 'string' }, from: { type: 'string', required: true }, to: { type: 'string', required: true } }, execute: args => materialsService.move(args?.from, args?.to, { root: resolveRoot(args?.case_id), caseId: args?.case_id || undefined }), presentCall: () => ({ card: 'generic', title: '移动受管资料', kind: 'write' }) }))
}

export function mountMaterialsCrudRoutes(ctx, config, env) {
  const { dataDir, apiRoute, json, access, materialsStore } = env
  const defaultRoot = config?.materialsRoot ? resolve(String(config.materialsRoot)) : join(dataDir || join(homedir(), '.juscite'), 'workspace-data', 'materials', 'managed')
  const resolveRoot = caseId => { const cid = str(caseId); if (cid) return readWorkspacePath(cid).root; const active = activeWorkspaceEntry(); return active?.root && existsSync(active.root) ? active.root : defaultRoot }
  const isReferenced = relPath => {
    const norm = String(relPath ?? '').replace(/\\/g, '/').replace(/^\/+/, ''), refs = []
    for (const [k, row] of materialStates) if ((k.replace(/\\/g, '/').endsWith(`/${norm}`) || k.replace(/\\/g, '/') === norm) && row?.current?.referenced) refs.push(`material:${k}`)
    const refFile = join(dataDir || '', 'workspace-data', 'materials', 'references.json')
    if (dataDir && existsSync(refFile)) { try { const hit = JSON.parse(readFileSync(refFile, 'utf8'))?.[norm]; if (Array.isArray(hit) && hit.length > 0) refs.push(...hit.map(String)) } catch { /* ignore */ } }
    return { referenced: refs.length > 0, usages: refs }
  }
  const ensureAuthorized = async req => {
    if (process.env.JUSCITE_TEAM_MODE !== '1') return null
    try {
      if (!new Headers(req?.headers ?? {}).get('cookie')) return json({ ok: false, code: 'unauthorized', error: '未登录，拒绝访问受管资料' }, 401)
      const st = typeof access?.authorizeRequest === 'function' ? await access.authorizeRequest(req) : null
      return st?.authenticated === true ? null : json({ ok: false, code: 'unauthorized', error: '会话无效，拒绝访问受管资料' }, 401)
    } catch { return json({ ok: false, code: 'forbidden', error: '权限校验失败，拒绝访问受管资料' }, 403) }
  }
  const materialsService = createMaterialsService({ root: defaultRoot, extractFile, isReferenced, materialsStore, skipDirs: SKIP_DIRS })
  const classifierService = createClassifierService({ dataDir: dataDir || undefined, extractText: extractFile, isStrictIsolated: false })
  apiRoute('/materials/import', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}, caseId = str(b.caseId ?? b.case_id)
    if (!caseId) throw workspaceError('缺少案件 id', 400)
    const found = readWorkspacePath(caseId), targetDirRaw = normFolderRel(b.targetDir ?? b.target_dir ?? 'evidence') || 'evidence', dirAbs = resolveInRoot(found.root, targetDirRaw)
    if (!dirAbs || !realpathGuard(found.root, dirAbs)) throw workspaceError('目标目录越界：只能导入到当前案卷目录内', 400)
    await mkdir(dirAbs, { recursive: true })
    const rawItems = Array.isArray(b.items) ? b.items : (b.name ? [b] : []), items = []
    for (const item of rawItems) items.push(await importOneMaterialItem({ found, targetDirRaw, caseId, materialsStore }, item))
    return json({ ok: true, caseId, targetDir: targetDirRaw, count: items.length, items })
  })
  apiRoute('/materials/move', ['POST'], async req => {
    const authErr = await ensureAuthorized(req); if (authErr) return authErr
    const b = (await req.json().catch(() => null)) ?? {}, caseId = str(b.caseId ?? b.case_id)
    if (b.strict === true || b.overwrite === false || !caseId) {
      const root = resolveRoot(caseId)
      if (Array.isArray(b.items)) { const items = []; for (const e of b.items) items.push(await materialsService.move(e?.from ?? e?.sourcePath, e?.to ?? e?.destPath, { root, caseId: caseId || undefined })); return json({ ok: items.every(i => i.ok), items }) }
      const moved = await materialsService.move(b.from ?? b.sourcePath, b.to ?? b.destPath, { root, caseId: caseId || undefined })
      return json(moved, moved.ok ? 200 : (moved.error === 'conflict' || moved.error === 'cross_volume' ? 409 : 400))
    }
    const found = readWorkspacePath(caseId), moveOne = async (f, t) => { const m = await moveMaterialFile(found.root, f, t); if (m.ok && !m.idempotent) materialsStore.updateMaterialPath(caseId, m.from, m.to); return m }
    if (Array.isArray(b.items)) { const items = []; for (const e of b.items) { try { items.push(await moveOne(e?.from, e?.to)) } catch (err) { items.push({ ok: false, from: e?.from ?? null, to: e?.to ?? null, error: err?.code || 'move_failed', message: err instanceof Error ? err.message : String(err) }) } } return json({ ok: true, caseId, items }) }
    const moved = await moveOne(b.from, b.to); return json(moved, moved.ok ? 200 : 500)
  })
  apiRoute('/materials/resolve', ['GET', 'HEAD'], async req => { const u = new URL(req.url), cid = u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? '', mid = u.searchParams.get('materialId') ?? u.searchParams.get('material_id') ?? '', r = materialsStore.resolveMaterial(cid, mid, { root: readWorkspacePath(cid).root }); return json(r, r.ok ? 200 : 404) })
  apiRoute('/materials/list', ['GET', 'HEAD'], async req => { const u = new URL(req.url), cid = u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? ''; readWorkspacePath(cid); return json({ ok: true, caseId: cid, items: materialsStore.listMaterials(cid) }) })
  mountFolderCrudRoutes(env)
  mountManagedMaterialsRoutes(ctx, { apiRoute, json, materialsService, classifierService, ensureAuthorized, resolveRoot })
}
