import { basename } from 'node:path'
import { stat } from 'node:fs/promises'
import { jsonResponse } from '../lib/shared.js'
import { localfs, normKey, pathnorm, wsError } from './files-common.js'

const NO_STORE = { 'cache-control': 'no-store' }
const jsonNoStore = (body, status = 200) => jsonResponse(body, status, NO_STORE)

export function registerFileTools(ctx, tool, service) {
  const toolCase = (args) => args?.case_id ?? args?.caseId
  ctx.tools.register(tool({
    name: 'files_plan',
    description: '只读预演案卷目录整理（move/copy/mkdir/trash）：返回归一 entries、state_digest 指纹与跳过项，不写盘。路径都在案卷根内（相对路径），原件只读。',
    policy: 'auto',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id' },
      action: { type: 'string', required: true, description: 'move|copy|mkdir|trash' },
      entries: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '条目 [{path, to?}]（move/copy 带 to）' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args) { const b = service.bindingForCase(toolCase(args)); return service.planWith(b, `tool:${b.caseId}`, { action: args?.action, entries: args?.entries }) },
    presentCall: () => ({ card: 'generic', title: '文件整理预演', kind: 'read' }),
  }))
  ctx.tools.register(tool({
    name: 'files_execute',
    description: '执行已由 GUI 批准卡确认的案卷整理清单（须带批准卡发放的一次性 confirm_token；模型传 skip/entries/state_digest 无效）。',
    policy: 'on-request',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id' },
      plan_token: { type: 'string', required: true, description: 'files_plan/HTTP plan 返回的 planToken' },
      confirm_token: { type: 'string', required: true, description: '批准卡确认后发放的一次性 confirmToken' },
      skip: { type: 'boolean', description: '仅当批准卡明确 unchecked 时生效；否则拒绝' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args) { return service.executeAsTool(toolCase(args), args) },
    presentCall: () => ({ card: 'generic', title: '执行文件整理', kind: 'write' }),
  }))
  ctx.tools.register(tool({
    name: 'files_write_text',
    description: '在案卷根内写出一份文本底稿/派生文本（MODE_NEW 严格命名）；登记在册的原件只读，覆盖原件返回 original_readonly 并提示另存副本。',
    policy: 'on-request',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id' },
      path: { type: 'string', required: true, description: '案卷根内相对路径（新造名）' },
      text: { type: 'string', required: true, description: 'UTF-8 文本' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args) { return service.writeText(service.bindingForCase(toolCase(args)), null, { path: args?.path, text: args?.text }) },
    presentCall: () => ({ card: 'generic', title: '写出文本底稿', kind: 'write' }),
  }))
  ctx.tools.register(tool({
    name: 'files_edit_text',
    description: '按唯一原文替换文本底稿：缺省只出 diff 不写盘（dry_run）；apply:true 时带上 previewToken 做版本比较后原子替换，冲突 409；原件只读；重复/重叠 oldText 拒绝。',
    policy: 'on-request',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id' },
      path: { type: 'string', required: true, description: '案卷根内相对路径（读已有名走 MODE_EXISTING）' },
      old_text: { type: 'string', required: true, description: '要替换的唯一原文' },
      new_text: { type: 'string', required: true, description: '替换后的文本' },
      apply: { type: 'boolean', description: 'true 才落盘；缺省只预览 diff' },
      preview_token: { type: 'string', description: '预览返回的 previewToken' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args) { return service.editText(service.bindingForCase(toolCase(args)), null, args) },
    presentCall: () => ({ card: 'generic', title: '编辑文本底稿', kind: 'write' }),
  }))
}

export function buildFileActionRoutes(service, batch) {
  const withRoot = (perm, fn) => async (q, a) => {
    const bound = service.requireRoot(q?.root_token ?? q?.rootToken, a)
    await a.check(bound.caseId, perm)
    return fn(bound, q, a)
  }
  const withCase = (perm, requireId, fn) => async (q, a) => {
    const caseId = String(q?.caseId ?? q?.case_id ?? '')
    if (requireId && !caseId) throw wsError('case_required', '缺少案件 id', 400)
    await a.check(caseId, perm)
    return fn(caseId, q, a)
  }
  return {
    '': async (_q, a) => ({ cases: (await a.cases()).map(({ id, title }) => ({ id, title })) }),
    '/bind-root': withCase('view', true, (caseId, _q, a) => service.bindRoot(caseId, a)),
    '/plan': withRoot('view', (b, q, a) => service.planWith(b, a.key, q)),
    '/confirm': withRoot('edit', (b, q, a) => service.confirmPlan(b, a.key, q)),
    '/execute': withRoot('edit', (b, q, a) => service.executePlan(b, a.key, q)),
    '/status': withRoot('view', (b, q) => service.statusRun(b, q)),
    '/cancel': withRoot('edit', (b, q) => service.cancelRun(b, q)),
    '/write-text': withRoot('edit', (b, q, a) => service.writeText(b, a.key, q)),
    '/edit-text': withRoot('edit', (b, q, a) => service.editText(b, a.key, q)),
    '/batch': withRoot('edit', async (b, q) => {
      if (!batch?.run) throw wsError('batch_unavailable', '批量搬删服务未接线', 503)
      return { result: await batch.run({ caseId: b.caseId, root: b.root, op: q?.op, items: q?.items, batchId: q?.batch_id ?? q?.batchId }) }
    }),
    '/sync/configure': withRoot('edit', (b, q, a) => service.configureSync(b, a.key, q)),
    '/sync/status': withRoot('view', () => service.syncStatusView()),
    '/sync/run': withRoot('edit', (b, q) => service.syncRun(b, q)),
    '/sync/cancel': async () => service.syncCancel(),
    '/file-library/register': withCase('edit', true, (cid, q) => service.registerFileLink(cid, q)),
    '/file-library/list': withCase('view', false, (cid, q) => service.listFileLinks(cid, { includeDeleted: q?.includeDeleted === true || q?.include_deleted === true })),
    '/file-library/resolve': withCase('view', false, (cid, q) => service.resolveFileLink(cid, q)),
    '/file-library/cloud': withCase('edit', false, (cid, q) => service.recordCloudReceipt(cid, String(q?.fileId ?? q?.file_id ?? ''), q?.receipt ?? q?.result ?? q)),
  }
}

async function hashOneFile(rawPath, found, caseId, materialJobs, regs, streamSha256, signal) {
  let rel
  try { rel = pathnorm.normRelpath(rawPath, pathnorm.MODE_EXISTING) } catch (e) { throw wsError('path_rejected', e.reason || e.message, 422) }
  if (!rel) throw wsError('path_required', '缺少文件路径', 400)
  const located = localfs.locate(rel, [{ path: found.root }], {}, pathnorm.MODE_EXISTING)
  if (!located.ok) throw wsError('path_rejected', located.error, 422)
  if (!located.rest) throw wsError('not_a_file', '目标不是普通文件', 422)
  const st = await stat(located.abs).catch(() => null)
  if (!st) throw wsError('file_not_found', '文件不存在', 404)
  if (st.isDirectory()) throw wsError('not_a_file', '目标是目录，拒绝计算摘要', 422)
  if (!st.isFile()) throw wsError('not_a_file', '目标不是普通文件', 422)
  if (!regs.has(rel)) {
    let hit = null
    try {
      for (const job of materialJobs?.list?.(caseId)?.jobs ?? []) {
        for (const item of job.items ?? []) if (typeof item.path === 'string' && normKey(item.path) === normKey(rel)) { hit = item; break }
      }
    } catch { /* ignore */ }
    regs.set(rel, hit)
  }
  const reg = regs.get(rel)
  const regDigest = reg && (typeof reg.digest === 'string' ? reg.digest : (reg.digest?.sha256 || reg.sha256))
  if (regDigest) return { ok: true, path: rel, name: basename(located.abs), size: reg.size ?? st.size, sha256: regDigest, sourceId: reg.materialId ?? null, revision: reg.revision ?? null, cached: true }
  try {
    const hashed = await streamSha256(located.abs, { signal })
    return { ok: true, path: rel, name: basename(located.abs), size: hashed.size, mtimeMs: hashed.mtimeMs, sha256: hashed.sha256, sourceId: reg?.materialId ?? null, revision: reg?.revision ?? null, cached: false }
  } catch (e) {
    if (e?.code === 'changed_during_read') return { ok: false, error: 'changed_during_read', path: rel }
    if (['EACCES', 'EPERM'].includes(e?.code)) throw wsError('unreadable', '文件不可读，拒绝计算摘要', 403)
    if (e?.code === 'ENOENT') throw wsError('file_not_found', '文件不存在', 404)
    throw e
  }
}

export function mountFileApiRoutes(apiRoute, service, { readWorkspacePath, materialJobs, streamSha256 }) {
  apiRoute('/update-diagnostics', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return jsonNoStore({ ok: true, events: service.listUpdateDiagnostics(Number(new URL(request.url).searchParams.get('limit')) || 50) })
    }
    let body
    try { body = await request.json() } catch { throw wsError('invalid_json', '请求体不是 JSON', 400) }
    if (body?.ok === true) return jsonNoStore({ ok: true, recorded: false, events: service.listUpdateDiagnostics(10) })
    return jsonNoStore({ ok: true, recorded: true, event: service.recordUpdateDiagnostic(body ?? {}), events: service.listUpdateDiagnostics(10) })
  })
  apiRoute('/file-digest', ['POST'], async (request) => {
    let body
    try { body = await request.json() } catch { throw wsError('invalid_json', '请求体不是 JSON', 400) }
    const caseId = String(body?.caseId ?? body?.case_id ?? '')
    if (!caseId) throw wsError('case_required', '缺少案件 id', 400)
    const found = readWorkspacePath(caseId), regs = new Map()
    const hashOne = (p) => hashOneFile(p, found, caseId, materialJobs, regs, streamSha256, request.signal)
    const paths = Array.isArray(body?.paths) ? body.paths : (body?.comparePath ? [body.path, body.comparePath] : null)
    if (paths) {
      if (paths.length !== 2 || paths.some((p) => typeof p !== 'string')) throw wsError('compare_invalid', '对比须给两条案卷相对路径', 400)
      const a = await hashOne(paths[0]), b = await hashOne(paths[1])
      if (a.ok === false || b.ok === false) return jsonNoStore({ ok: false, error: a.error || b.error, items: [a, b] }, 409)
      return jsonNoStore({ ok: true, items: [a, b], match: a.sha256 === b.sha256, compared: [paths[0], paths[1]] })
    }
    if (typeof body?.path !== 'string') throw wsError('path_required', '缺少文件路径', 400)
    const one = await hashOne(body.path)
    return jsonNoStore(one, one.ok === false ? 409 : 200)
  })
}
