/** P11 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P11。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P11-W04', '同案原件复制、比较、提案及逐项 ZIP', async () => {
  const { default: assert } = await import('node:assert/strict')
  const { createRequire } = await import('node:module')
  const { join } = await import('node:path')
  const { readFile, readdir, unlink, writeFile } = await import('node:fs/promises')
  const { randomBytes } = await import('node:crypto')
  const { once } = await import('node:events')
  const { createHttpServer } = await import('../runtime/dist/server/http-server.js')
  const { EventBus } = await import('../runtime/dist/server/events.js')
  const { ApprovalGate } = await import('../runtime/dist/server/approval-gate.js')
  const { UserInputGate } = await import('../runtime/dist/server/user-input-gate.js')
  const { saveDocumentZip } = await import('../shell-source/src/main/document-zip.ts')
  const { DatabaseSync } = await import('node:sqlite')
  const { absorbRig } = await import('./absorb-rig.mjs')
  const rig = await absorbRig({ prefix: 'abs-p11-w04-', plugins: ['cases', 'docs'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs' })
  let nativeHttp
  try {
    const JSZip = createRequire(join(rig.repo, 'plugins/dsh-engine/docs/package.json'))('jszip')
    const caseInput = { party: '合成委托人', case_status: 'draft', case_type: 'civil_first', our_role: '原告', amount_cents: 0 }
    const caseId = (await rig.api('/workbench/save', { ...caseInput, title: '合成甲案' }, 'cases')).case.id
    const otherCaseId = (await rig.api('/workbench/save', { ...caseInput, title: '合成乙案' }, 'cases')).case.id
    const fixture = await readFile(join(rig.repo, 'probes/fixtures/w12-lo/rev1-src.docx'))
    const baseZip = await JSZip.loadAsync(fixture)
    const doc = await baseZip.file('word/document.xml').async('string')
    baseZip.file('word/document.xml', doc.replace('<w:body>', '<w:body><w:p><w:r><w:t>合成新增比较段落</w:t></w:r></w:p>'))
    const altered = await baseZip.generateAsync({ type: 'nodebuffer' })
    const importDoc = async (bytes, matter, filename = '合成同名.docx') => (await rig.api('/docx/import', {
      filename, caseId: matter, contentBase64: bytes.toString('base64'),
    })).document
    const source = await importDoc(fixture, caseId)
    const other = await importDoc(altered, caseId)
    const foreign = await importDoc(altered, otherCaseId, '秘密异案名称.docx')
    const removed = await importDoc(fixture, caseId, '已回收合成件.docx')
    await rig.api('/documents/delete', { id: removed.id })
    const pdf = Buffer.from('%PDF-1.4\n% synthetic rendition\n%%EOF\n')
    const pdfPath = join(rig.root, 'docx', 'rendition.pdf')
    await writeFile(pdfPath, pdf)
    const db = new DatabaseSync(join(rig.root, 'docs.db'))
    db.prepare("INSERT INTO doc_renditions(document_id,revision,kind,pdf_path,status,error,engine,created_at) VALUES(?,1,'pdf',?,'ok','','fixture','2026-12-13')").run(source.id, pdfPath)
    db.close()

    const copy = await rig.api('/docx/copy', { caseId, documentId: source.id, revision: 1, count: 2 })
    assert.equal(copy.created.length, 2)
    assert.equal(new Set(copy.created.map(row => row.document_id)).size, 2)
    for (const row of copy.created) {
      const opened = await rig.api('/docx/open?documentId=' + row.document_id)
      assert.deepEqual(Buffer.from(opened.contentBase64, 'base64'), fixture)
      const rendition = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-docs/documents/renditions?documentId=' + row.document_id + '&revision=1&kind=pdf&download=1')
      assert.equal(rendition.status, 200)
      assert.match(rendition.headers.get('content-type'), /^application\/pdf/)
      assert.deepEqual(Buffer.from(await rendition.arrayBuffer()), pdf)
      assert.equal(row.renditions[0].status, 'copied')
    }
    assert.equal((await rig.request('/docx/copy', { caseId, documentId: source.id, count: 21 })).status, 400)
    assert.equal((await rig.request('/docx/copy', { caseId, documentId: foreign.id })).status, 403)
    assert.equal((await rig.request('/docx/copy', { caseId, documentId: removed.id })).status, 403)

    const versionsUrl = '/documents/versions?id=' + source.id
    const versions = await rig.api(versionsUrl)
    const compare = { caseId, left: { id: source.id, revision: 1 }, right: { id: other.id, revision: 1 }, limit: 1 }
    const page = await rig.api('/docx/compare-page', compare)
    assert.ok(page.total > 0)
    const rows = [...page.outcomes]
    let cursor = page.nextCursor
    while (cursor !== null) {
      const next = await rig.api('/docx/compare-page', { ...compare, cursor })
      assert.equal(next.total, page.total)
      rows.push(...next.outcomes)
      cursor = next.nextCursor
    }
    assert.equal(rows.length, page.total)
    assert.deepEqual(await rig.api(versionsUrl), versions)

    const replacement = { caseId, documentId: source.id, expectedRevision: 1, contentBase64: altered.toString('base64') }
    assert.equal((await rig.api('/docx/replace-original', replacement)).revision, 2)
    const reopened = await rig.api('/docx/open?documentId=' + source.id + '&revision=2')
    assert.deepEqual(Buffer.from(reopened.contentBase64, 'base64'), altered)
    assert.deepEqual(Buffer.from((await rig.api('/docx/open?documentId=' + source.id + '&revision=1')).contentBase64, 'base64'), fixture)
    assert.equal((await rig.request('/docx/replace-original', replacement)).status, 409)

    const structuralZip = new JSZip()
    const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships'
    const documentRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    const relationship = (id, kind, target) => `<Relationship Id="${id}" Type="${documentRels + kind}" Target="${target}"/>`
    structuralZip.file('[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      [['document', 'document.main'], ['styles', 'styles'], ['settings', 'settings']]
        .map(([name, kind]) => `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`).join('') + '</Types>')
    structuralZip.file('_rels/.rels', xml + `<Relationships xmlns="${packageRels}">${relationship('rId1', 'officeDocument', 'word/document.xml')}</Relationships>`)
    structuralZip.file('word/_rels/document.xml.rels', xml + `<Relationships xmlns="${packageRels}">${relationship('rId1', 'styles', 'styles.xml')}${relationship('rId2', 'settings', 'settings.xml')}</Relationships>`)
    structuralZip.file('word/document.xml', xml + `<w:document xmlns:w="${wordNamespace}"><w:body><w:p><w:r><w:t>合成条款甲。</w:t></w:r></w:p><w:p><w:r><w:t>合成条款乙。</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`)
    structuralZip.file('word/styles.xml', xml + `<w:styles xmlns:w="${wordNamespace}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`)
    structuralZip.file('word/settings.xml', xml + `<w:settings xmlns:w="${wordNamespace}"/>`)
    const structuralBytes = await structuralZip.generateAsync({ type: 'nodebuffer' })
    const proposalDoc = await importDoc(structuralBytes, caseId, '合成提案.docx')
    const targetAt = async revision => (await rig.api('/structural-targets', { documentId: proposalDoc.id, revision, kind: 'paragraph_insert' })).targets[0].target_handle
    const prepare = async baseRevision => {
      const response = await rig.tool('document_prepare', { caseId, documentId: proposalDoc.id, baseRevision, kind: 'paragraph_insert',
        author: '合成律师', reason: '核对新增段落', engineRequest: { target_handle: await targetAt(baseRevision), position: 'after', text: '合成提案追加段落。' } })
      return (response.output ?? response).proposal
    }
    const prepared = await prepare(1)
    assert.equal(prepared.status, 'prepared')
    assert.equal((await rig.api('/docx/open?documentId=' + proposalDoc.id)).revision, 1)
    const applied = await rig.tool('document_apply', { caseId, proposalId: prepared.id, expectedRevision: 1 })
    assert.equal((applied.output ?? applied).revision, 2)
    const stale = await prepare(2)
    await rig.api('/docx/save', { documentId: proposalDoc.id, expectedRevision: 2, contentBase64: fixture.toString('base64') })
    await assert.rejects(rig.tool('document_apply', { caseId, proposalId: stale.id, expectedRevision: 2 }), error => error.docsStatus === 409)
    assert.equal((await rig.api('/docx/open?documentId=' + proposalDoc.id)).revision, 3)

    const documentIds = [{ id: source.id, revision: 1 }, { id: other.id, revision: 1 }, { id: foreign.id, revision: 1 },
      { id: other.id, revision: 999 }]
    const zipInput = { caseId, documentIds, mode: 'partial', requestIndex: 'deterministic-1' }
    const [packed, repeat] = await Promise.all([rig.api('/zip', zipInput), rig.api('/zip', zipInput)])
    assert.equal(packed.downloadId, repeat.downloadId)
    assert.equal(packed.manifest.included.length, 2)
    assert.equal(packed.manifest.denied.length, 1)
    assert.equal(packed.manifest.failed.length, 1)
    assert.doesNotMatch(JSON.stringify(packed.manifest), /秘密异案名称/)
    assert.notEqual(...packed.manifest.included.map(row => row.filename))
    assert.equal(packed.path, undefined)
    assert.equal((await rig.request('/zip', { ...zipInput, mode: 'atomic' })).status, 409)
    const downloadPath = '/api/juscite-docs/zip/download?' + new URLSearchParams({ caseId, id: packed.downloadId })
    const bus = new EventBus(rig.store)
    const token = process.env.JUSCITE_RUNTIME_TOKEN
    nativeHttp = createHttpServer({
      config: { host: '127.0.0.1', port: 0, dataDir: rig.root, insecure: false, token, approvalPolicy: 'auto', startedAt: new Date() },
      store: rig.store, bus, turns: {}, servedModel: 'synthetic-p11', gate: new ApprovalGate(rig.store, bus), userInputGate: new UserInputGate(),
      dshPluginApi: {
        connectionResolve: path => rig.host.connectionFetchResolve(path),
        requestRejection: headers => rig.host.connectionRequestRejection(headers),
        webServerResolve: (method, path) => rig.host.webServerResolve(method, path),
      },
    })
    nativeHttp.listen(0, '127.0.0.1')
    await once(nativeHttp, 'listening')
    const downloadUrl = 'http://127.0.0.1:' + nativeHttp.address().port + '/v1/dsh/plugin-api' + downloadPath
    const headers = { authorization: 'Bearer ' + token }
    const head = await fetch(downloadUrl, { method: 'HEAD', headers })
    assert.equal(head.status, 200)
    assert.equal((await head.arrayBuffer()).byteLength, 0)
    const download = await fetch(downloadUrl, { headers })
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('transfer-encoding'), 'chunked')
    assert.match(download.headers.get('content-disposition'), /^attachment/)
    const archive = await JSZip.loadAsync(await download.arrayBuffer())
    assert.deepEqual(await archive.file(packed.manifest.included[0].filename).async('nodebuffer'), fixture)
    assert.deepEqual(await archive.file(packed.manifest.included[1].filename).async('nodebuffer'), altered)
    assert.deepEqual(JSON.parse(await archive.file('download-report.json').async('string')), packed.manifest)
    const direct = rig.host.connectionFetchResolve('/api/juscite-docs/zip/download')
    const deniedSession = await direct.fetch(new Request(rig.base + downloadPath, { headers: { cookie: 'session=other-synthetic' } }))
    assert.equal(deniedSession.status, 404)
    const atomic = await rig.api('/zip', { ...zipInput, mode: 'atomic', requestIndex: 'deterministic-2' })
    assert.equal(atomic.ok, false)
    assert.equal(atomic.path, undefined)
    assert.deepEqual(atomic.manifest.included, [])
    const targetFile = join(rig.root, 'saved-synthetic.zip')
    assert.equal((await saveDocumentZip(async () => targetFile, signal => fetch(downloadUrl, { headers, signal }), new AbortController().signal)).ok, true)
    assert.deepEqual(Object.keys((await JSZip.loadAsync(await readFile(targetFile))).files), Object.keys(archive.files))
    assert.deepEqual(await saveDocumentZip(async () => undefined, () => assert.fail('取消另存不得发请求'), new AbortController().signal),
      { ok: false, canceled: true })

    const bigZip = await JSZip.loadAsync(fixture)
    bigZip.file('word/media/synthetic.bin', randomBytes(10 * 1024 * 1024))
    const types = await bigZip.file('[Content_Types].xml').async('string')
    bigZip.file('[Content_Types].xml', types.replace('</Types>', '<Default Extension="bin" ContentType="application/octet-stream"/></Types>'))
    const big = await importDoc(await bigZip.generateAsync({ type: 'nodebuffer' }), caseId, '合成大件.docx')
    const route = rig.host.connectionFetchResolve('/api/juscite-docs/zip')
    const controller = new AbortController()
    const packing = route.fetch(new Request(rig.base + '/v1/dsh/plugin-api/api/juscite-docs/zip', { method: 'POST', signal: controller.signal,
      body: JSON.stringify({ caseId, documentIds: [{ id: big.id, revision: 1 }], mode: 'partial', requestIndex: 'cancel-mid-stream' }),
    }))
    const outputDir = join(rig.root, 'exports')
    const zipArtifacts = async () => (await readdir(outputDir)).filter(name => /^documents-.*\.zip(?:\.partial)?$/.test(name)).sort()
    const originalArchives = await zipArtifacts()
    let sawTemporary = false
    for (let attempt = 0; attempt < 250; attempt += 1) {
      sawTemporary = (await readdir(outputDir)).some(name => name.endsWith('.partial'))
      if (sawTemporary) break
      await new Promise(done => setTimeout(done, 4))
    }
    controller.abort()
    await packing
    assert.ok(sawTemporary, '取消前观察到真实临时包')
    assert.deepEqual(await zipArtifacts(), originalArchives, '取消不留半包或成品')
    await unlink(big.attachment_path)
    const missingLarge = await rig.api('/zip', { caseId, documentIds: [{ id: big.id, revision: 1 }, { id: other.id, revision: 1 }],
      mode: 'partial', requestIndex: 'missing-large-source' })
    assert.equal(missingLarge.manifest.failed[0].document_id, big.id)
    assert.equal(missingLarge.manifest.included[0].document_id, other.id)
  } finally {
    if (nativeHttp) { nativeHttp.closeAllConnections(); await new Promise(resolve => nativeHttp.close(resolve)) }
    await rig.close()
  }
})
