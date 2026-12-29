/**
 * #223 修订/批注对外署名单一常量守卫。
 * 验证 deliveries/contract-reviews/review-revisions 与 docProps 同源，且无重复硬编码字面量回潮。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DEFAULT_DOC_AUTHOR, DEFAULT_REVIEW_AUTHOR } from '../shared/constants.js'
import { createDocContractReviews } from '../contract-reviews.js'
import { buildDocx, buildTrackedDocx } from '../core/zip-docx.js'

const DOCS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(DOCS_ROOT, '..', '..', '..')
const DIST_DIR = join(REPO_ROOT, 'runtime', 'dist')
const shellRequire = createRequire(join(REPO_ROOT, 'shell-source/package.json'))
const JSZip = shellRequire('jszip')
const JSZIP_URL = pathToFileURL(shellRequire.resolve('jszip')).href
const DSH_TOOLS_URL = pathToFileURL(join(REPO_ROOT, 'runtime/dsh-shims/@deepseek-ai/dsh-tools/index.js')).href
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'jszip') return { url: JSZIP_URL, shortCircuit: true }
    if (specifier === '@deepseek-ai/dsh-tools') return { url: DSH_TOOLS_URL, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})

function collectSourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['upstream', 'test', 'client', 'py_workers', 'node_modules'].includes(name)) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) collectSourceFiles(full, out)
    else if (/\.(?:js|mjs)$/.test(name)) out.push(full)
  }
  return out
}

async function mountDocsHost(root) {
  const savedData = process.env.JUSCITE_DATA_DIR
  const savedDocsDb = process.env.JUSCITE_DOCS_DB
  const savedDsh = process.env.DSH_HOME
  process.env.JUSCITE_DATA_DIR = root
  delete process.env.JUSCITE_DOCS_DB
  delete process.env.DSH_HOME

  const imp = (rel) => import(pathToFileURL(join(DIST_DIR, rel)).href)
  const { openStore } = await imp('store/db.js')
  const { EventBus } = await imp('server/events.js')
  const { ApprovalGate } = await imp('server/approval-gate.js')
  const { UserInputGate } = await imp('server/user-input-gate.js')
  const { DshPluginHost } = await imp('host/dsh/host.js')

  const store = openStore(join(root, 'host'))
  const bus = new EventBus(store)
  const host = new DshPluginHost({
    dataDir: root, store, bus,
    gate: new ApprovalGate(store, bus, { timeoutMs: 30_000 }),
    userInputGate: new UserInputGate(), approvalPolicy: 'auto',
  })
  const mounted = await host.mountPackage(DOCS_ROOT)
  assert.equal(mounted[0].status, 'started', JSON.stringify(mounted))
  return {
    host,
    cleanup: async () => {
      await host.disposeAllAsync()
      try { store.close() } catch { /* ignore */ }
      if (savedData === undefined) delete process.env.JUSCITE_DATA_DIR; else process.env.JUSCITE_DATA_DIR = savedData
      if (savedDocsDb === undefined) delete process.env.JUSCITE_DOCS_DB; else process.env.JUSCITE_DOCS_DB = savedDocsDb
      if (savedDsh === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedDsh
    },
  }
}

test('contract-reviews 与 deliveries 共用 DEFAULT_REVIEW_AUTHOR 单常量，且 docProps 同源', async () => {
  const root = mkdtempSync(join(tmpdir(), 'juscite-223-ssot-'))
  const { cleanup } = await mountDocsHost(root)
  const db = new DatabaseSync(':memory:')
  try {
    const { REVIEW_AUTHOR, applyDeliveryDocProps, buildOpinionDocx } = await import('../deliveries/review-set-export.js')
    assert.equal(REVIEW_AUTHOR, DEFAULT_REVIEW_AUTHOR)

    const seenAuthors = []
    let rev = 1
    const docs = { getDocument: (id) => ({ id, title: '测试合同', revision: rev }) }
    const docx = {
      read: async () => ({ paragraphs: ['第一条 付款期限为十日内。', '第二条 保密期限为两年。'] }),
      edit: async (input) => {
        seenAuthors.push(input.author)
        rev += 1
        return { status: 'applied', revision: rev, changes: input.edits.map((_, index) => ({ index, wIds: [`w-${rev}-${index}`] })), errors: [] }
      },
    }
    const reviews = createDocContractReviews({ db, docs, docx })
    const run = await reviews.runReview({
      documentId: 'doc-1', revision: 1, stance: 'C', depth: 'Standard', checks: [],
      execute: () => [
        { quote: '十日内', replacement: '十五日内', reason: '延长付款宽限期', severity: 'medium' },
        { quote: '两年', replacement: '三年', reason: '延长保密期限', severity: 'low' },
      ],
    })
    await reviews.acceptProposal({ reviewId: run.id, proposalId: run.issues[0].id, expectedRevision: 1 })
    await reviews.acceptProposals({ reviewId: run.id, proposalIds: [run.issues[1].id], expectedRevision: 2 })
    assert.deepEqual(seenAuthors, [DEFAULT_REVIEW_AUTHOR, DEFAULT_REVIEW_AUTHOR])

    const opinionBytes = await buildOpinionDocx('# 审查意见\n\n第一条建议。', '审查意见书')
    const deliveryBytes = await applyDeliveryDocProps(buildDocx('正文本'))
    const trackedBytes = buildTrackedDocx({ text: '付款期限十日。', edits: [{ start: 4, end: 6, before: '十日', after: '十五日' }] })
    for (const bytes of [opinionBytes, deliveryBytes, trackedBytes]) {
      const zip = await JSZip.loadAsync(bytes)
      const core = await zip.file('docProps/core.xml').async('string')
      const app = await zip.file('docProps/app.xml').async('string')
      assert.ok(core.includes(`<dc:creator>${DEFAULT_DOC_AUTHOR}</dc:creator>`))
      assert.ok(core.includes(`<cp:lastModifiedBy>${DEFAULT_DOC_AUTHOR}</cp:lastModifiedBy>`))
      assert.ok(app.includes(`<Application>${DEFAULT_DOC_AUTHOR}</Application>`))
    }
  } finally {
    db.close()
    await cleanup()
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) } catch { /* Windows handle release */ }
  }
})

test('/review/revisions 缺省署名落 DEFAULT_REVIEW_AUTHOR，且允许 UI 显式覆盖', async () => {
  const root = mkdtempSync(join(tmpdir(), 'juscite-223-route-'))
  const { host, cleanup } = await mountDocsHost(root)
  try {
    const route = host.connectionFetchResolve('/api/juscite-docs/review/revisions')
    assert.ok(route, '/api/juscite-docs/review/revisions 路由须已注册')
    const text = '甲方应于十日内支付价款。'
    const start = text.indexOf('十日内')
    const edits = [{ id: 'e1', start, end: start + 3, before: '十日内', after: '十五日内' }]
    const post = (body) => route.fetch(new Request('http://127.0.0.1/api/juscite-docs/review/revisions', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }))

    const defRes = await post({ text, edits, filename: 'default-author.docx' })
    assert.equal(defRes.status, 200)
    const defZip = await JSZip.loadAsync(Buffer.from((await defRes.json()).base64, 'base64'))
    assert.ok((await defZip.file('word/document.xml').async('string')).includes(`w:author="${DEFAULT_REVIEW_AUTHOR}"`))
    assert.ok((await defZip.file('docProps/core.xml').async('string')).includes(`<dc:creator>${DEFAULT_DOC_AUTHOR}</dc:creator>`))

    const blankRes = await post({ text, edits, author: '   ', filename: 'blank-author.docx' })
    assert.equal(blankRes.status, 200)
    const blankZip = await JSZip.loadAsync(Buffer.from((await blankRes.json()).base64, 'base64'))
    assert.ok((await blankZip.file('word/document.xml').async('string')).includes(`w:author="${DEFAULT_REVIEW_AUTHOR}"`))

    const customRes = await post({ text, edits, author: '王律师', filename: 'ui-override.docx' })
    assert.equal(customRes.status, 200)
    const customXml = await (await JSZip.loadAsync(Buffer.from((await customRes.json()).base64, 'base64'))).file('word/document.xml').async('string')
    assert.ok(customXml.includes('w:author="王律师"'))
    assert.equal(customXml.includes(`w:author="${DEFAULT_REVIEW_AUTHOR}"`), false)
  } finally {
    await cleanup()
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) } catch { /* Windows handle release */ }
  }
})

test('静态守卫：docs 源码内禁止出现重复硬编码署名常量', () => {
  const violations = []
  for (const file of collectSourceFiles(DOCS_ROOT)) {
    const rel = relative(DOCS_ROOT, file).replaceAll('\\', '/')
    if (rel === 'shared/constants.js') continue
    const src = readFileSync(file, 'utf8')
    if (/['"]Juscite Review['"]/.test(src)) violations.push(`${rel}: hardcoded 'Juscite Review'`)
    if (/\bREVIEW_AUTHOR\s*=\s*['"][^'"]+['"]/.test(src)) violations.push(`${rel}: hardcoded REVIEW_AUTHOR literal`)
    if (/\bDELIVERY_DOC_AUTHOR\s*=\s*['"][^'"]+['"]/.test(src)) violations.push(`${rel}: hardcoded DELIVERY_DOC_AUTHOR literal`)
    if (/<dc:creator>Juscite<\/dc:creator>/.test(src)) violations.push(`${rel}: hardcoded <dc:creator>Juscite</dc:creator>`)
  }
  assert.deepEqual(violations, [], `发现重复硬编码署名：\n${violations.join('\n')}`)
})
