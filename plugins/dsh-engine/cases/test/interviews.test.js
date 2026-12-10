/**
 * P01-W52 问卷会话文件面回归（node:test，沿仓内 *.test.js 直跑惯例）。
 *
 * 三组断言（U0340/A1264 口径，全部合成 fixture，无随机 sleep）：
 *   ① 改上游答案后旧派生值失效、回退可恢复原快照；
 *   ② 附件可打开且正文对应当前已答值（bytes 往返相等、中文文件名保真、
 *      DAFileList size/path 只首项语义 + full_list 逐项）；
 *   ③ 混合 3 页材料故障/取消保已成页并有真实缺口。
 * 两个合成窗口并发：readonly 旁观者伪造写被 server 拒；旧 revision/lease
 * 提交冲突具名 interview_lease_conflict 且草稿（快照）保留。
 *
 * dsh-shims 解析：interviews.js → index.js 引 @deepseek-ai/*；运行时由
 * DshPluginHost 注入 junction，直跑 node --test 时按 runtime/dsh-shims 映射。
 */
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..', '..', '..', '..')
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@deepseek-ai/')) {
      const [scope, name] = specifier.split('/')
      return { url: pathToFileURL(join(repoRoot, 'runtime', 'dsh-shims', scope, name, 'index.js')).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const { mountInterviews } = await import('../interviews.js')
const { CasesRegistryStore } = await import('../registry.js')

/** 合成 PDF fixture（系统 py + pikepdf）：3 页，第 2 页删 /Contents（真实结构缺页）。 */
const buildPdf = (corruptPage2) => {
  const script = [
    'import io, sys, pikepdf',
    'pdf = pikepdf.new()',
    'for i in range(3): pdf.add_blank_page(page_size=(612, 792))',
    ...(corruptPage2 ? ["del pdf.pages[1]['/Contents']"] : []),
    'buf = io.BytesIO()',
    'pdf.save(buf)',
    'sys.stdout.buffer.write(buf.getvalue())',
  ].join('\n')
  const command = process.platform === 'win32' ? 'py' : 'python3'
  const result = spawnSync(command, [...(command === 'py' ? ['-3'] : []), '-X', 'utf8', '-c', script], { encoding: 'buffer' })
  if (result.status !== 0 || result.stdout.length === 0) {
    throw new Error('合成 PDF fixture 失败: ' + String(result.stderr).slice(-200))
  }
  return Buffer.from(result.stdout)
}

/** Windows 先关 SQLite 句柄再清理临时目录。 */
const cleanup = (root, mounted) => {
  try { mounted?.store?.db?.close() } catch { /* 已关 */ }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 })
}

/** 挂载一套问卷面（registry 同库 + 会话文件区在临时目录）。 */
const mount = (root) => {
  const store = new CasesRegistryStore(join(root, 'registry.db'), join(root, 'files'))
  const routes = new Map()
  const ctx = { effect: () => {}, connection: { fetch: { register(def) { routes.set(def.path, def) } } } }
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  mountInterviews(ctx, { db: store.db, apiRoute: (path, _methods, handler) => routes.set('/api/juscite-cases' + path, handler), json, cases: store })
  const call = async (pathWithQuery, body, method = 'POST') => {
    const handler = routes.get('/api/juscite-cases' + pathWithQuery.split('?')[0])
    assert.ok(handler, '路由已注册: ' + pathWithQuery)
    const response = await handler(new Request('http://x/api/juscite-cases' + pathWithQuery, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    }))
    return { status: response.status, body: await response.json() }
  }
  return { store, call }
}

test('① 改上游答案后旧派生值失效、回退可恢复原快照（真实 session revision）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'p01w52-t1-'))
  const mounted = mount(root)
  const { call } = mounted
  try {
    const session = 'sess-①'
    await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 1 })
    // 版本 1 派生（stamp=1）
    const derived1 = await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 1, action: { kind: 'derive', answers: { 当事人: '张某', 案由: '买卖合同' } } })
    assert.equal(derived1.body.ok, true, 'derive 成功')
    assert.equal(derived1.body.derived.stamp, 1, '派生带 revision 戳')
    assert.match(derived1.body.derived.text, /张某/, '派生产物对应当前已答值')
    // 版本 2：首次提交答案
    const commit2 = await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 1, action: { kind: 'answers', token: 'tok-①-a', answers: { 当事人: '张某', 案由: '买卖合同' } } })
    assert.equal(commit2.body.ok, true, '首次答案原子提交')
    assert.equal(commit2.body.revision, 2, 'revision 推进到 2')
    // 版本 3：改上游答案
    const commit3 = await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 2, action: { kind: 'answers', token: 'tok-①-b', answers: { 当事人: '李某', 案由: '租赁合同' } } })
    assert.equal(commit3.body.ok, true, '改答案原子提交')
    assert.equal(commit3.body.revision, 3, 'revision 推进到 3')
    // 旧派生值失效：stamp(1) ≠ 当前 revision(3)
    const current = await call('/interviews/leases?session=' + encodeURIComponent(session), undefined, 'GET')
    assert.notEqual(derived1.body.derived.stamp, current.body.lease.revision, '旧派生 stamp ≠ 当前 revision（旧派生值失效）')
    // 回退可恢复原快照：读改动前（版本 2）快照
    const snapshot1 = await call('/interviews/leases?session=' + encodeURIComponent(session) + '&revision=2', undefined, 'GET')
    assert.equal(snapshot1.body.ok, true, '改动前快照可读')
    assert.equal(snapshot1.body.answers.当事人, '张某', '回退恢复原快照答案')
    assert.equal(snapshot1.body.stale, true, '旧快照带失效标记')
    assert.equal(snapshot1.body.current, 3, '快照响应带当前版本')
    // 新派生对应当前答案
    const derived2 = await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 3, action: { kind: 'derive', answers: { 当事人: '李某' } } })
    assert.match(derived2.body.derived.text, /李某/, '新派生对应当前已答值')
    assert.equal(derived2.body.derived.stamp, 3, '新派生 stamp=3')
  } finally {
    cleanup(root, mounted)
  }
})

test('② 附件可打开且正文对应当前已答值（bytes 相等/中文保真/列表只首项语义）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'p01w52-t2-'))
  const mounted = mount(root)
  const { call } = mounted
  try {
    const session = 'sess-②'
    const pdfBytes = buildPdf(false)
    const docxBytes = Buffer.from('PK\x03\x04 合成 DOCX 字节占位（bytes 保真用）', 'utf8')
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    // 三形态同批登记：单件×2 + 有序 List（三件）+ 同成品多格式 Collection
    const registered = await call('/interviews/files', {
      session,
      actor: '律师甲',
      files: [
        { name: '中文起诉状.pdf', mime: 'application/pdf', dataBase64: pdfBytes.toString('base64'), persistent: true },
        { name: '中文证据.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dataBase64: docxBytes.toString('base64') },
        { name: '图一.png', mime: 'image/png', dataBase64: pngBytes.toString('base64') },
      ],
      shapes: { list: { numbers: [1, 2, 3] }, collection: { pdf: 1, docx: 2 } },
    })
    assert.equal(registered.body.ok, true, '三形态登记成功')
    assert.equal(registered.body.files.length, 3, '总表逐项 3 件')
    assert.equal(registered.body.files[0].filename, '中文起诉状.pdf', 'filename 中文保真')
    assert.equal(registered.body.files[0].meta.pages, 3, 'PDF 页数探测=真实页数')
    assert.ok(registered.body.list, 'List 形态 manifest 在')
    assert.equal(registered.body.list.firstItemOnly, true, 'List size/path 只首项语义明确标注')
    assert.equal(registered.body.list.size, pdfBytes.length, 'List.size=首件真实字节（原只首项语义）')
    assert.equal(registered.body.list.count, 3, 'List 计数 3')
    assert.equal(registered.body.list.full_list.length, 3, 'full_list 逐项')
    assert.deepEqual(registered.body.list.full_list.map((item) => item.filename), ['中文起诉状.pdf', '中文证据.docx', '图一.png'], 'full_list 逐项文件名保序')
    assert.equal(registered.body.collection.num_pages, 3, 'Collection 页数=PDF 件页数')
    // 打开：正文（bytes）对应当前已答值 = 原件字节往返相等
    const opened = await call('/interviews/files/download', { session, actor: '律师甲', number: 1 })
    assert.equal(opened.body.ok, true, '附件可打开')
    assert.equal(opened.body.filename, '中文起诉状.pdf', '打开返回中文原名')
    assert.ok(Buffer.from(opened.body.dataBase64, 'base64').equals(pdfBytes), '附件正文=原件字节（往返相等）')
    const openedDocx = await call('/interviews/files/download', { session, actor: '律师甲', number: 2 })
    assert.ok(Buffer.from(openedDocx.body.dataBase64, 'base64').equals(docxBytes), 'DOCX 字节往返相等')
    // 总表读面（含逐项列数）
    const list = await call('/interviews/files?session=' + encodeURIComponent(session) + '&actor=律师甲', undefined, 'GET')
    assert.equal(list.body.count, 3, '总表 count=3')
    assert.equal(list.body.failed, 0, '总表失败计 0')
  } finally {
    cleanup(root, mounted)
  }
})

test('③ 混合 3 页材料故障/取消保已成页并有真实缺口', async () => {
  const root = mkdtempSync(join(tmpdir(), 'p01w52-t3-'))
  const mounted = mount(root)
  const { call } = mounted
  try {
    const session = 'sess-③'
    const corruptPdf = buildPdf(true)
    const registered = await call('/interviews/files', {
      session,
      actor: '律师甲',
      files: [{ name: '混合三页材料.pdf', mime: 'application/pdf', dataBase64: corruptPdf.toString('base64') }],
    })
    assert.equal(registered.body.ok, true, '混合材料登记成功')
    const number = registered.body.files[0].number
    // 取消即达（worker 仍在启动/逐页中）：保已成页、缺口=未探测页（总页数来自登记 meta）
    const running = await call('/interviews/leases', { session, actor: '律师甲', action: { kind: 'pages', token: 'tok-③-cancel', number } })
    assert.equal(running.body.ok, true, '页探针作业已受理')
    assert.equal(running.body.status, 'running', '作业运行中')
    const cancelled = await call('/interviews/leases', { session, actor: '律师甲', action: { kind: 'cancel', token: 'tok-③-cancel' } })
    assert.equal(cancelled.body.ok, true, '取消受理')
    assert.equal(cancelled.body.status, 'cancelled', '作业记为已取消')
    assert.ok(Array.isArray(cancelled.body.pages), '已成页结果保留（数组）')
    assert.ok(cancelled.body.okCount === cancelled.body.pages.length, '已成页计数=保留页数')
    assert.ok(Array.isArray(cancelled.body.gapPages) && cancelled.body.gapPages.length > 0, '真实缺口>0')
    assert.deepEqual(cancelled.body.gap?.reason, 'cancelled', '缺口原因=cancelled（不冒全成功）')
    // 逐页探针完成路径：第 2 页真实缺 /Contents → 具名页故障、1/3 成页、缺口=[2]
    const probed = await call('/interviews/leases', { session, actor: '律师甲', action: { kind: 'pages', token: 'tok-③-fault', number } })
    assert.equal(probed.body.ok, true, '第二个探针作业受理')
    // 同 token 重放：幂等返回 running/最终态，不重复执行
    const replay = await call('/interviews/leases', { session, actor: '律师甲', action: { kind: 'pages', token: 'tok-③-fault', number } })
    assert.deepEqual(replay.body, probed.body, '同 token 重放幂等')
    // 轮询至终态（固定 20ms 步长，无随机 sleep；最多 ~10s）
    let final = probed.body
    for (let attempt = 0; attempt < 500 && final.status === 'running'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      const polled = await call('/interviews/leases', { session, actor: '律师甲', action: { kind: 'pages', token: 'tok-③-fault', number } })
      final = polled.body
    }
    assert.equal(final.status, 'done', '页探针完成')
    assert.equal(final.total, 3, '总页数=3')
    assert.equal(final.pages[0].ok, true, '第 1 页成页')
    assert.equal(final.pages[1].ok, false, '第 2 页具名故障')
    assert.equal(final.pages[1].error, 'interview_page_fault', '页故障具名')
    assert.deepEqual(final.gapPages, [2], '真实缺口=[2]')
    assert.equal(final.okCount, 2, '已成页 2 页保留')
  } finally {
    cleanup(root, mounted)
  }
})

test('两个合成窗口并发：readonly 伪造写被拒；旧 revision/lease 冲突保草稿；AJAX 同 token 幂等', async () => {
  const root = mkdtempSync(join(tmpdir(), 'p01w52-t4-'))
  const mounted = mount(root)
  const { call } = mounted
  try {
    const session = 'sess-并发'
    await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 1 })
    const commit = await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 1, action: { kind: 'answers', token: 'tok-并发-1', answers: { 当事人: '张某' } } })
    assert.equal(commit.body.revision, 2, '窗口 A 提交到版本 2')
    // 窗口 B（旁观者）伪造 read_only=false 写答：server 侧拒（不信 client 字段授权）
    const forged = await call('/interviews/leases', { session, actor: '旁观者乙', read_only: false, expectedRevision: 2, action: { kind: 'answers', token: 'tok-并发-B', answers: { 当事人: '伪造' } } })
    assert.equal(forged.status, 409, '伪造写 HTTP 409')
    assert.equal(forged.body.code, 'interview_lease_conflict', '伪造写具名租约冲突')
    assert.equal(forged.body.holder, '律师甲', '冲突载荷指明持有者')
    // 旧 revision 提交：409 具名且草稿（快照）保留
    const stale = await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 1, action: { kind: 'answers', token: 'tok-并发-stale', answers: { 当事人: '旧值' } } })
    assert.equal(stale.status, 409, '旧 revision HTTP 409')
    assert.equal(stale.body.code, 'interview_lease_conflict', '旧 revision 具名冲突')
    const snapshot2 = await call('/interviews/leases?session=' + encodeURIComponent(session) + '&revision=2', undefined, 'GET')
    assert.equal(snapshot2.body.answers.当事人, '张某', '冲突后草稿（快照）保留为张某')
    // AJAX 同 token 重放：返回已记录结果、revision 不再推进
    const replay = await call('/interviews/leases', { session, actor: '律师甲', expectedRevision: 2, action: { kind: 'answers', token: 'tok-并发-1', answers: { 当事人: '不应生效' } } })
    assert.equal(replay.body.answers.当事人, '张某', '重放返回已记录结果')
    assert.equal(replay.body.revision, 2, '重放不推进版本（业务动作不重复执行）')
    const current = await call('/interviews/leases?session=' + encodeURIComponent(session), undefined, 'GET')
    assert.equal(current.body.lease.revision, 2, '会话版本保持 2')
  } finally {
    cleanup(root, mounted)
  }
})
