#!/usr/bin/env node
/** From the repository root, pass the actual NSIS installation directory and optional receipt directory.
 * The real renderer handles material intake and case entry. Document operations use its authenticated
 * preload bridge. Never reuse a person's profile or forward a cookie to the test process.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as poll } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const JSZip = createRequire(resolve('shell-source/package.json'))('jszip')
const title = '合成货款争议', caseNo = '(2026)示民初19号', inputName = '合成合同.docx'
const opinion = '经核对合成合同，价款为100元，交付日为六月一日。此件仅供合成测试。'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
function inside(root, path) {
  const rel = relative(root, path)
  assert.ok(rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel), 'synthetic profile required')
  return path
}

export async function fixture() {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>合成合同价款为100元。</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格中的交付日为六月一日。</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>')
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// Check the actual on-disk OOXML. runtimeRequest is a text channel and cannot carry arbitrary ZIP bytes.
export async function writeOpinion(api, root, source, caseId) {
  const imported = await api('docs/docx/import', { caseId, filename: inputName, contentBase64: source.toString('base64') })
  assert.equal(imported.document.case_id, caseId)
  const sourceId = imported.document.id
  const original = await api('docs/docx/read?documentId=' + sourceId)
  assert.ok(original.text.includes('100元') && original.text.includes('六月一日'))
  const { template } = await api('docs/templates/create', { name: '合成案件核对意见', body: '# 合成案件核对意见\n案号：{{案号}}\n{{意见}}' })
  const render = vars => api('docs/render', { templateId: template.id, caseId, vars })
  const incomplete = await render({ 案号: caseNo })
  assert.deepEqual(incomplete.missing, ['意见'])
  assert.ok(incomplete.content.includes('{{意见}}'))
  const dir = inside(root, (await api('docs/state')).exportDir)
  async function exportWord(name, text) {
    const result = await render({ 案号: caseNo, 意见: text })
    assert.deepEqual(result.missing, [])
    const path = join(dir, name + '.docx')
    assert.ok(!existsSync(path), 'no stale output')
    await api('docs/export?' + new URLSearchParams({ id: result.render.id, format: 'docx', filename: name }), undefined, 200, true)
    const bytes = readFileSync(path)
    const zip = await JSZip.loadAsync(bytes, { checkCRC32: true })
    assert.ok(zip.file('[Content_Types].xml') && zip.file('_rels/.rels'))
    const xml = await zip.file('word/document.xml').async('string')
    assert.ok(xml.includes(text) && xml.includes(caseNo))
    return { path, bytes }
  }
  const draft = await exportWord('合成核对初稿', '草稿待复核')
  const { document } = await api('docs/docx/import', { caseId, filename: '合成案件核对意见.docx', contentBase64: draft.bytes.toString('base64') })
  assert.equal(document.revision, 1)
  const final = await exportWord('合成案件核对意见', opinion)
  const save = bytes => ({ documentId: document.id, expectedRevision: 1, expectedFormat: 'docx', contentBase64: bytes.toString('base64') })
  const changed = await api('docs/docx/save', save(final.bytes))
  assert.equal(changed.revision, 2)
  await api('docs/docx/save', save(draft.bytes), 409)
  assert.ok((await api('docs/docx/read?documentId=' + document.id)).text.includes(opinion))
  return { caseId, sourceId, id: document.id, draft, final }
}

export async function restoreOpinion(api, source, { caseId, sourceId, id, draft, final }) {
  const listed = (await api('docs/documents?caseId=' + caseId)).documents
  for (const key of [sourceId, id]) assert.ok(listed.some(item => item.id === key))
  const bytes = async (key, expected) => {
    const response = await api('docs/docx/open?documentId=' + key)
    assert.equal(response.revision, expected)
    return Buffer.from(response.contentBase64, 'base64')
  }
  assert.deepEqual(await bytes(sourceId, 1), source)
  assert.deepEqual(await bytes(id, 2), final.bytes)
  for (const [revision, current, expected] of [[1, 2, draft], [2, 3, final]]) {
    const versions = (await api('docs/documents/versions?id=' + id)).versions
    const version = versions.find(row => row.revision === revision)
    assert.ok(version?.id, 'document history revision ' + revision)
    const restored = await api('docs/documents/restore-version', { id, versionId: version.id, expectedRevision: current })
    assert.equal(restored.document.revision, current + 1)
    assert.deepEqual(await bytes(id, current + 1), expected.bytes)
  }
  assert.deepEqual(readFileSync(final.path), final.bytes)
}

async function readMaterial(page, api, path) {
  const intake = page.getByRole('main', { name: '智能录入建档', exact: true })
  const batch = intake.getByRole('region', { name: '可续传材料批次', exact: true })
  const name = basename(path)
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    intake.getByRole('button', { name: '解析文档为文字（OCR）', exact: true }).click()
  ])
  assert.equal(await picker.element().getAttribute('aria-label'), '选择本机解析文档')
  await picker.setFiles(path)
  const plan = batch.locator('[aria-label="导入前核对"]')
  await plan.getByRole('listitem').filter({ hasText: name }).waitFor()
  await plan.getByRole('button', { name: '导入可接收项', exact: true }).click()
  const row = batch.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  await row.getByText('已保存', { exact: true }).waitFor()
  await row.getByText('已解析 ·', { exact: true }).waitFor({ timeout: 60000 })
  await row.getByRole('button', { name: '载入已解析文字', exact: true }).click()
  await intake.getByRole('status').filter({ hasText: '已载入本机解析文字，请核对来源。' }).waitFor()
  const text = await intake.getByLabel('来件原文', { exact: true }).inputValue()

  // The single-file job owns the text-layer receipt. Compare it with the batch UI's actual text.
  const started = performance.now()
  let { job } = await api('workspace/intake/document-text', { name, dataBase64: readFileSync(path).toString('base64') })
  while (job.status === 'running' && performance.now() - started < 60000) {
    await poll(100)
    job = (await api('workspace/intake/jobs?id=' + encodeURIComponent(job.id))).job
  }
  assert.equal(job.status, 'completed')
  assert.ok(job.result.note.includes('已读取文档文字层'))
  assert.ok(job.result.document.local && job.result.document.manualReviewRequired)
  assert.equal(text, job.result.sourceText)
  return text
}

async function main() {
  assert.equal(process.platform, 'win32', 'real Windows installation required')
  assert.ok(process.argv[2], 'supply the installed Juscite directory')
  const appDir = resolve(process.argv[2])
  for (const name of ['Juscite.exe', 'Uninstall Juscite.exe', 'resources/app.asar']) assert.ok(existsSync(join(appDir, name)), name)
  await exerciseLawyer(appDir, process.argv[3])
}

export async function exerciseLawyer(appDir, receipts) {
  const { withCandidatePage } = await import(pathToFileURL(resolve('probes/candidate-product-rig.mjs')))
  const source = await fixture()
  const phases = []
  let profile, records, sourcePath
  for (const phase of ['create', 'reopen']) {
    await withCandidatePage(appDir, async ({ page, root }) => {
      profile ??= root
      assert.equal(root, profile)
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      const api = async (path, data, expected = 200, binary = false) => {
        const reply = await page.evaluate(async ({ path, data, binary }) => {
          const r = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-' + path, data === undefined ? 'GET' : 'POST', JSON.stringify(data))
          return { status: r.status, body: binary ? '' : r.body }
        }, { path, data, binary })
        assert.equal(reply.status, expected, path + ' returned ' + reply.status)
        console.log(phase, path.split('?')[0], reply.status)
        if (!binary) return JSON.parse(reply.body)
      }
      // The isolated profile has no configured model on either boot. AppShell lazy-loads this dialog.
      const setup = page.getByRole('dialog').filter({ has: page.locator('#initial-setup-title') })
      await setup.waitFor()
      await setup.getByRole('button', { name: '关闭', exact: true }).first().click()
      await setup.waitFor({ state: 'hidden' })
      const open = async (name, label) => {
        await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '应用', exact: true }).click()
        const row = page.locator('#app-drawer-dialog [data-app-drawer-row="plugin:' + name + '"]')
        await row.getByText(label, { exact: true }).click()
        await page.locator('#app-drawer-dialog').waitFor({ state: 'hidden' })
        console.log(phase, 'opened', name)
      }
      const button = name => page.getByRole('button', { name, exact: true })
      const workspace = inside(root, await page.evaluate(async () => (await window.dsGui.getSettings()).workspaceRoot))
      if (phase === 'create') {
        mkdirSync(workspace, { recursive: true })
        sourcePath = join(workspace, inputName)
        writeFileSync(sourcePath, source, { flag: 'wx' })
      }
      assert.equal(join(workspace, inputName), sourcePath)
      const read = await page.evaluate(path => window.dsGui.readWorkspaceBinary({ path }), inputName)
      assert.ok(read.ok)
      assert.deepEqual(Buffer.from(read.dataBase64, 'base64'), source)
      await open('case-intake', '智能录入建档')
      const text = await readMaterial(page, api, phase === 'create' ? sourcePath : records.final.path)
      assert.ok(text.includes('100元') && text.includes('六月一日'))
      if (phase === 'reopen') assert.ok(text.includes(caseNo) && text.includes(opinion))
      await open('juscite-cases-workbench', '案件')
      const casesPage = page.locator('[data-cases-workbench]')
      await casesPage.getByRole('heading', { name: '案件', exact: true }).waitFor()
      if (phase === 'create') {
        await button('新建案件').click()
        const form = page.locator('form').filter({ has: button('保存案件') })
        for (const [label, value] of [['案名', title], ['委托人', '合成委托人甲'], ['案号', caseNo], ['我方角色', '原告代理人'], ['标的额（元）', '100.00']]) {
          await form.getByLabel(label === '案号' ? label : label + ' *', { exact: true }).fill(value)
        }
        await button('保存案件').click()
        await page.getByRole('status').filter({ hasText: '案件已保存' }).waitFor()
      } else {
        await casesPage.getByRole('row').filter({ hasText: title }).getByRole('button', { name: '打开', exact: true }).click()
      }
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await page.locator('[data-case-node-id]').first().waitFor()
      assert.equal(await page.locator('[data-case-node-id]').count(), 23)
      const cases = (await api('cases/workbench/cases')).cases
      assert.equal(cases.length, 1)
      const detail = await api('cases/workbench/case?id=' + cases[0].id)
      assert.equal(detail.case.amount_cents, 10000)
      assert.equal(detail.case.caseNo, caseNo)
      assert.equal(detail.nodes.length, 23)
      if (phase === 'create') records = await writeOpinion(api, root, source, detail.case.id)
      else {
        assert.equal(detail.case.id, records.caseId)
        await restoreOpinion(api, source, records)
      }
      assert.deepEqual(errors, [])
    }, profile)
    const life = JSON.parse(readFileSync(join(profile, 'lifecycle.json'), 'utf8'))
    assert.equal(life.exitCode, 0)
    const pool = life.events.find(row => row.type === 'native-plugin-pool')
    assert.ok(pool && pool.started >= 9 && pool.failed === 0 && pool.skipped === 0)
    phases.push({ phase, pid: life.pid, exitCode: life.exitCode, plugins: pool.started, elapsedMs: pool.elapsedMs })
    copyFileSync(join(profile, 'lifecycle.json'), join(profile, phase + '-lifecycle.json'))
    renameSync(join(profile, 'shell/shell.log'), join(profile, phase + '-shell.log'))
  }
  assert.deepEqual(readFileSync(sourcePath), source)
  const result = { phases, syntheticOnly: true, caseId: records.caseId, documentId: records.id, restoredRevision: 4,
    sourceSha256: digest(source), deliverySha256: digest(records.final.bytes), bytes: records.final.bytes.length }
  const out = resolve(receipts || profile)
  mkdirSync(out, { recursive: true })
  copyFileSync(records.final.path, join(out, 'lawyer-opinion.docx'))
  writeFileSync(join(out, 'lawyer-result.json'), JSON.stringify(result, null, 2) + '\n')
  console.log('PASS native lawyer workflow', JSON.stringify(result))
}

if (import.meta.main !== false) await main()
