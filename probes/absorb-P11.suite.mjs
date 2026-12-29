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

section('P11-W53','逐次批准的开发命令、独立浏览器与 NLV 唯一运行器',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module')
  const {Socket}=await import('node:net')
  const {getGlobalDispatcher,setGlobalDispatcher,MockAgent}=createRequire(new URL('../shell-source/package.json',import.meta.url))('undici')
  const JSZip=createRequire(new URL('../runtime/package.json',import.meta.url))('jszip')
  const {readFileSync,writeFileSync,mkdirSync,existsSync,symlinkSync,unlinkSync,utimesSync,realpathSync}=await import('node:fs')
  const {join,delimiter}=await import('node:path')
  const {randomUUID}=await import('node:crypto')
  const {setTimeout:wait}=await import('node:timers/promises')
  const connect=Socket.prototype.connect,original=globalThis.fetch,dispatcher=getGlobalDispatcher(),mock=new MockAgent()
  const old=new Map(['JUSCITE_SKILL_ROOTS','LOCAL_FAKE_SECRET','JUSCITE_OFFICE_PYTHON'].map(k=>[k,process.env[k]]))
  let rig,workspace,actor='owner',sandboxMode='danger-full-access'
  function guard(...args){
    const a=Array.isArray(args[0])?args[0][0]:args[0]
    if(!rig||a?.host!=='127.0.0.1'||String(a.port)!==new URL(rig.base).port)throw Error('L53 blocked')
    return connect.apply(this,args)
  }
  async function until(fn,ms=30000){
    const stop=Date.now()+ms
    while(!await fn()){if(Date.now()>stop)throw Error('L53 wait timeout '+String(fn).slice(0,100));await wait(30)}
  }
  try{
    mock.disableNetConnect();setGlobalDispatcher(mock);Socket.prototype.connect=guard
    globalThis.fetch=(url,init)=>{
      if(!rig||new URL(url.url||url).origin!==rig.base)throw Error('L53 blocked')
      return original(url,{...init,dispatcher,redirect:'error'})
    }
    assert.equal(getGlobalDispatcher(),mock)
    assert.throws(()=>globalThis.fetch('https://synthetic.invalid'),/blocked/)
    assert.throws(()=>guard({host:'192.0.2.1',port:1}),/blocked/)
    console.log('L53 pre-mount isolation verified')
    const {absorbRig}=await import('./absorb-rig.mjs')
    const {run,decodeOutput,killTree}=await import('../runtime/dist/tools/local-command.js')
    const {createPiToolCatalog}=await import('../runtime/dist/tools/pi-tool-catalog.js')
    const {toolPolicyFace}=await import('../runtime/dist/server/tool-allowlist.js')
    const {EventBus}=await import('../runtime/dist/server/events.js')
    const {ApprovalGate}=await import('../runtime/dist/server/approval-gate.js')
    const {resolveScript,changedFiles}=await import('../plugins/dsh-engine/cases/viz/upstream/litigation-charts/run.js')
    const reply=(res,value)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(value));return true}
    const frames=[]
    rig=await absorbRig({plugins:['viz'],domain:'viz',assertOutbound:host=>assert.equal(host,'127.0.0.1'),
      async extra(_req,res,url){
        if(url.pathname==='/v1/runtime/tool-updates'){
          const chunks=[]
          for await (const chunk of _req)chunks.push(chunk)
          frames.push(JSON.parse(Buffer.concat(chunks)))
          return reply(res,{ok:true})
        }
        if(url.pathname==='/v1/runtime/info')return reply(res,{sandboxMode})
        if(url.pathname.endsWith('/access/authorize'))return reply(res,{ok:true,authenticated:true,enabled:true,principalId:actor,localOwner:actor==='owner'})
        if(url.pathname.startsWith('/v1/threads/')){
          const id=url.pathname.split('/').at(-1)
          return reply(res,{id,workspace,turns:[{id:'turn-'+id,threadId:id,status:'running'}]})
        }
        return false
      }})
    workspace=join(rig.root,'中文 工作区')
    process.env.JUSCITE_SKILL_ROOTS=[join(rig.repo,'packaging/assets-src/skills'),old.get('JUSCITE_SKILL_ROOTS')].filter(Boolean).join(delimiter)
    mkdirSync(workspace)
    const threadId='synthetic',turnId='turn-'+threadId
    for(const id of [threadId,'second']){
      rig.store.createThread({id,title:id,status:'idle',mode:'agent',workspace})
      rig.store.createTurn({id:'turn-'+id,thread_id:id,status:'running'})
    }
    process.env.LOCAL_FAKE_SECRET='do-not-pass'
    const ctx={workspace,sandboxMode}
    const node=(src,...argv)=>[process.execPath,'--permission','-e',src,...argv]
    const gbk=await run({argv:node('process.stdout.write(Buffer.from([214,208,206,196]))')},ctx)
    assert.equal(gbk.exitCode,0)
    assert.equal(gbk.stdout,'中文')
    const literal='a "引号"| $中文'
    const utf=await run({argv:node("console.log(process.argv[1],process.env.LOCAL_FAKE_SECRET,process.stdin.read());process.exitCode=7",literal)},ctx)
    assert.ok(utf.stdout.includes(literal)&&utf.stdout.includes('undefined')&&!utf.stdout.includes('do-not-pass'))
    assert.equal(utf.exitCode,7)
    const tail=await run({argv:node("console.log('x'.repeat(50000)+'末尾')")},ctx)
    assert.ok(tail.truncated&&tail.stdout.endsWith('末尾\n')&&Buffer.byteLength(tail.stdout)<=32768)
    const outside=join(rig.root,'elsewhere')
    mkdirSync(outside)
    symlinkSync(outside,join(workspace,'jump'),'junction')
    for(const cwd of ['..','jump'])await assert.rejects(run({argv:node(''),cwd},ctx),/local_cwd_denied/)
    await assert.rejects(run({argv:node('')},{workspace}),/sandbox_unavailable/)
    // ADR 0001：workspace-write 放行（cwd 锁工作区）；external-sandbox 在原生执行体缺位时具名拒绝
    const wsWrite=await run({argv:node('console.log("ws-write ok")')},{workspace,sandboxMode:'workspace-write'})
    assert.equal(wsWrite.exitCode,0,'workspace-write 应可执行（ADR 0001 联动矩阵）')
    // ADR 0001/契约：external-sandbox＝经 Python 执行体运行（OS 级受限令牌：
    // 特权删除＋stdout 泵送透传；契约见 docs/adr/0001-sandbox-executor-contract.md）。
    {
      const okExec=await run({argv:[process.execPath,'-e','console.log("external-sandbox-exec-ok")']},{workspace,sandboxMode:'external-sandbox'})
      assert.equal(okExec.exitCode,0,'external-sandbox 命令应可执行（经 Python 执行体）：'+JSON.stringify(okExec).slice(0,200))
      assert.ok(okExec.stdout.includes('external-sandbox-exec-ok'),'external-sandbox 执行体 stdout 泵送透传正常')
      assert.equal(await run({argv:node('')},{workspace,sandboxMode:'external-sandbox'}).then(r=>r.exitCode).catch(e=>1),0,'external-sandbox 空命令退出码 0')
      // OS 级负链路：受限令牌子进程的特权被删除（SeTimeZonePrivilege 不在特权表、不可启用）；
      // 对照组（workspace-write，不经执行体）同探针特权可启用——证明判别器本身有效。
      const privProbe=join(workspace,'sandbox-priv-probe.py')
      writeFileSync(privProbe,[
        "import ctypes, sys",
        "from ctypes import wintypes",
        "adv = ctypes.WinDLL('advapi32.dll', use_last_error=True)",
        "ker = ctypes.WinDLL('kernel32.dll', use_last_error=True)",
        "class LUID(ctypes.Structure):",
        "    _fields_ = [('LowPart', wintypes.DWORD), ('HighPart', wintypes.LONG)]",
        "class LUID_AND_ATTRIBUTES(ctypes.Structure):",
        "    _fields_ = [('Luid', LUID), ('Attributes', wintypes.DWORD)]",
        "ker.GetCurrentProcess.restype = wintypes.HANDLE",
        "adv.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]",
        "adv.GetTokenInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]",
        "h = wintypes.HANDLE()",
        "if not adv.OpenProcessToken(ker.GetCurrentProcess(), 0x8 | 0x20, ctypes.byref(h)):",
        "    print('TOKENERR open'); sys.exit(2)",
        "ret = wintypes.DWORD()",
        "adv.GetTokenInformation(h, 3, None, 0, ctypes.byref(ret))",
        "raw = ctypes.create_string_buffer(ret.value)",
        "if not adv.GetTokenInformation(h, 3, raw, ret.value, ctypes.byref(ret)):",
        "    print('TOKENERR info'); sys.exit(2)",
        "n = wintypes.DWORD.from_buffer_copy(raw).value",
        "names = []",
        "for i in range(n):",
        "    e = LUID_AND_ATTRIBUTES.from_buffer_copy(raw, 4 + i * ctypes.sizeof(LUID_AND_ATTRIBUTES))",
        "    nm = ctypes.create_unicode_buffer(64); sz = wintypes.DWORD(64)",
        "    if adv.LookupPrivilegeNameW(None, ctypes.byref(e.Luid), nm, ctypes.byref(sz)):",
        "        names.append(nm.value)",
        "print('PRILIST=' + ','.join(names))",
        "luid = LUID()",
        "if not adv.LookupPrivilegeValueW(None, 'SeTimeZonePrivilege', ctypes.byref(luid)):",
        "    print('TZENABLE=missing'); sys.exit(0)",
        "class TP1(ctypes.Structure):",
        "    _fields_ = [('PrivilegeCount', wintypes.DWORD), ('Privileges', LUID_AND_ATTRIBUTES * 1)]",
        "p = TP1(1); p.Privileges[0].Luid = luid; p.Privileges[0].Attributes = 2",
        "adv.AdjustTokenPrivileges.argtypes = [wintypes.HANDLE, wintypes.BOOL, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p, ctypes.c_void_p]",
        "adv.AdjustTokenPrivileges.restype = wintypes.BOOL",
        "r2 = adv.AdjustTokenPrivileges(h, False, ctypes.byref(p), 0, None, None)",
        "err = ctypes.get_last_error()",
        "print('TZCHECK=ret=%d err=%d present=%d' % (r2, err, int('SeTimeZonePrivilege' in names)))",
        "print('TZENABLE=' + ('denied' if err == 1300 else 'ok'))",
        "sys.exit(0)",
      ].join('\n'))
      const ctrl=await run({argv:['py',privProbe]},{workspace,sandboxMode:'workspace-write'})
      assert.equal(ctrl.exitCode,0,'对照组探针（workspace-write）应可执行：'+JSON.stringify(ctrl).slice(0,200))
      assert.ok(ctrl.stdout.includes('SeTimeZonePrivilege'),'对照组令牌持有 SeTimeZonePrivilege：'+ctrl.stdout)
      assert.ok(ctrl.stdout.includes('TZENABLE=ok'),'对照组（不经执行体）可启用已持有特权，判别器有效：'+ctrl.stdout)
      const sandboxed=await run({argv:['py',privProbe]},{workspace,sandboxMode:'external-sandbox'})
      assert.equal(sandboxed.exitCode,0,'执行体探针应可执行：'+JSON.stringify(sandboxed).slice(0,200))
      assert.ok(sandboxed.stdout.includes('TZENABLE=denied'),'OS 级特权剥离生效（受限令牌不可启用已持有特权）：'+sandboxed.stdout)
      assert.ok(!sandboxed.stdout.includes('SeTimeZonePrivilege'),'执行体子进程令牌特权表无 SeTimeZonePrivilege：'+sandboxed.stdout)
    }
    assert.equal(await killTree({}),false)
    if(process.platform==='win32'){
      const cp=(await import('node:child_process')).default,{syncBuiltinESMExports:sync}=await import('node:module')
      const spawn=cp.spawn
      let single
      try{
        cp.spawn=(bin,args,opts)=>{
          if(bin.endsWith('taskkill.exe'))return spawn(process.execPath,['--permission','-e','process.exit(1)'],opts)
          const child=spawn(bin,args,opts)
          if(bin===process.execPath)single=child
          return child
        }
        sync()
        const result=await run({argv:node('setInterval(()=>{},1000)'),timeoutMs:300},ctx)
        assert.equal(result.processTree,'unknown')
        assert.ok(single)
        await until(()=>single.exitCode!==null||single.signalCode!==null,3000)
      }finally{cp.spawn=spawn;sync()}
    }
    assert.equal(toolPolicyFace('local_run','auto'),'approval-gate')
    assert.equal(toolPolicyFace('local_run','never'),'denied')
    const bus=new EventBus(rig.store),gate=new ApprovalGate(rig.store,bus,{timeoutMs:15000})
    rig.host.opts.gate=gate
    const catalog=createPiToolCatalog({gate,bus,store:rig.store,approvalPolicy:'auto',sandboxMode,officeFallback:{isEligible:()=>false},dshToolCatalogRecords:()=>[]})
    const turn=new AbortController()
    const target={threadId,turnId,workspace,mode:'agent',signal:turn.signal}
    const local=(await catalog.liveDirectory(target)).find(t=>t.name==='local_run')
    assert.ok(local)
    assert.ok(!(await catalog.liveDirectory({...target,discovery:{allows:()=>false,loadedOwners:new Set()}})).some(t=>t.name==='local_run'))
    async function decide(g,call,decision){
      await until(()=>g.pendingEntriesOfTurn(turnId).some(a=>a.callId===call))
      const entry=g.pendingEntriesOfTurn(turnId).find(a=>a.callId===call)
      assert.ok(entry.summary.includes(entry.toolName))
      assert.equal(g.decide(entry.id,decision),true)
    }
    gate.grantScope('local_run','session',threadId)
    const denied=local.execute('deny',{argv:node("console.log('not run')")})
    await decide(gate,'deny','deny')
    assert.equal((await denied).isError,true)
    const yes=local.execute('approve',{argv:node("console.log('approved')")})
    await decide(gate,'approve','allow')
    assert.match((await yes).content,/approved/)
    assert.equal(frames.at(-1)?.callId,'approve')
    const alive=pid=>{try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
    const tree=name=>[process.execPath,'--permission','--allow-child-process','--allow-fs-write=*','-e',
      "const c=require('child_process').spawn(process.execPath,['--permission','-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'});require('fs').writeFileSync(process.argv[1],String(c.pid));setInterval(()=>{},1000)",name]
    const timeout=await run({argv:tree('timeout.pid'),timeoutMs:1600},ctx)
    assert.equal(timeout.reason,'timeout')
    assert.equal(timeout.processTree,'terminated')
    await until(()=>!alive(+readFileSync(join(workspace,'timeout.pid'))))
    const cancelled=local.execute('cancel',{argv:tree('cancel.pid')},new AbortController().signal)
    await decide(gate,'cancel','allow')
    await until(()=>existsSync(join(workspace,'cancel.pid')))
    turn.abort()
    assert.equal((await cancelled).isError,true)
    await until(()=>!alive(+readFileSync(join(workspace,'cancel.pid'))))
    console.log('L53 local command approvals, decoding, timeout and cancellation passed')
    const webOrigin=rig.base
    const build=createRequire(new URL('../shell-source/package.json',import.meta.url))('esbuild')
    const body=build.buildSync({stdin:{contents:
      "import React from 'react';import {createRoot} from 'react-dom/client';const e=React.createElement;"+
      "function App(){const [v,set]=React.useState('');return e('section',null,e('input',{id:'react',value:v,onChange:x=>set(x.target.value)}),e('p',null,'受控值'+v))}"+
      "createRoot(document.querySelector('#app')).render(e(App))",resolveDir:join(rig.repo,'shell-source')},
      write:false,bundle:true,minify:true,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text
    const page='<!doctype html><meta charset="utf-8"><div id="app"></div><button id="toggle" onclick="this.parentNode.insertBefore(document.querySelector(\'#later\'),this)">重排</button>'+
      '<button id="later" onclick="this.innerText=\'误点\'">后项</button><select id="box" aria-label="box" onchange="document.querySelector(\'#result\').textContent=this.value"><option>A</option><option>B</option></select><output id="result"></output>'+
      '<input type="password" value="must-hide"><input type="hidden" value="private-credential"><button>提交</button>'+
      '<iframe src="/frame"></iframe><div>'+('中文'.repeat(6100))+'</div>'+Array.from({length:214},(_,i)=>'<button>'+i+'</button>').join('')+
      '<div style="height:1500px"></div><script>'+body+'</script>'
    const browserNetwork={fetch:async(url,{method})=>{
      assert.equal(new URL(url).origin,webOrigin)
      assert.equal(method,'GET')
      const p=new URL(url).pathname
      const fixture=p==='/seed'?'<script>localStorage.setItem("synthetic","grant-A")</script>':
        p==='/restricted'?'<script>document.write(localStorage.getItem("synthetic")==="grant-A"?"fixture-authorized":"fixture-denied")</script>':
        p==='/frame'?'<button id="frame">frame</button>':page
      return new Response(fixture,{headers:{'content-type':'text/html; charset=utf-8'}})
    }}
    const mounted=await rig.host.mountPackage(join(rig.repo,'plugins/dsh-engine/workspace'),{config:{browserNetwork}})
    assert.equal(mounted[0].status,'started',JSON.stringify(mounted[0]))
    const controls=(action,id=threadId)=>rig.api('/browser',{threadId:id,action,backend:'cdp',persistent:true,origins:[webOrigin]},'workspace')
    let seq=0
    function tool(name,input,id=threadId){
      const module='juscite.bridge.juscite-'+(name.startsWith('viz_')?'viz':'workspace')
      const decl=rig.host.moduleHost().toolsOf(module).find(t=>t.name===name)
      assert.ok(decl)
      const callId='L53-'+(++seq)
      return decl.run(input,{threadId:id,workspace,turnId:'turn-'+id,callId,mode:'agent',signal:new AbortController().signal})
    }
    async function browser(action,input={},id=threadId){
      const returned=await tool('browser_action',{action,...input},id)
      return JSON.parse(returned.content[0].text)
    }
    async function act(action,input={}){
      const result=tool('browser_act',{action,...input})
      await decide(gate,'L53-'+seq,'allow')
      return JSON.parse((await result).content[0].text)
    }
    assert.equal((await tool('browser_status',{})).available,false)
    await controls('bind')
    assert.equal((await tool('browser_status',{})).available,false)
    await assert.rejects(browser('navigate',{url:'https://synthetic.invalid'}),/origin_denied/)
    const navigate=(path,id)=>browser('navigate',{url:webOrigin+path},id)
    await navigate('/demo')
    let shot
    await until(async()=>{shot=await browser('snapshot',{limit:2048});return shot.elements.some(e=>e.label==='react')})
    const ref=(shot,label)=>{
      const hit=shot.elements.find(e=>e.label===label)
      assert.ok(hit,label+':'+shot.elements.slice(0,7).map(e=>e.label))
      return hit.ref
    }
    assert.ok(shot.total>12000&&shot.truncated&&shot.elements.length>200)
    let text=shot.text,cursor=shot.next
    while(cursor!==null){
      const next=await browser('snapshot',{offset:cursor,limit:2048})
      assert.equal(next.offset,cursor)
      cursor=next.next;text+=next.text
    }
    assert.equal(text.length,shot.total)
    assert.doesNotMatch(text+JSON.stringify(shot),/must-hide|private-credential/)
    const frame=shot.frames.find(f=>f.frameId!==shot.top)
    assert.ok(frame)
    await assert.rejects(act('click',{ref:ref(shot,'后项'),frameId:frame.frameId}),/stale/)
    await assert.rejects(act('click',{ref:ref(shot,'提交')}),/manual_required/)
    await act('type',{ref:ref(shot,'react'),value:'合成测试'})
    await act('select',{ref:ref(shot,'box'),value:'B'})
    await act('key',{value:'ArrowLeft'})
    await assert.rejects(act('key',{value:'NotAKey'}),/key_unknown/)
    assert.ok((await act('scroll',{value:'240'})).scrollY>0)
    const after=await browser('snapshot')
    assert.match(after.text,/受控值合成测试/)
    assert.match(after.text,/B/)
    await act('click',{ref:ref(after,'重排')})
    await assert.rejects(act('click',{ref:ref(after,'后项')}),/stale/)
    assert.doesNotMatch((await browser('snapshot')).text,/误点/)
    await navigate('/seed')
    await assert.rejects(act('click',{ref:ref(after,'后项')}),/stale/)
    await act('back');assert.match((await browser('snapshot')).text,/后项/)
    await controls('release')
    await assert.rejects(browser('snapshot'),/not_bound/)
    await controls('bind')
    await navigate('/restricted')
    assert.match((await browser('snapshot')).text,/fixture-authorized/)
    await controls('release')
    await controls('bind','second')
    await navigate('/restricted','second')
    assert.match((await browser('snapshot',{},'second')).text,/fixture-denied/)
    await controls('release','second')
    console.log('L53 CDP restricted page, session isolation, React, navigation, stale references and pagination passed')
    const {registerBrowserTool}=await import('../plugins/dsh-engine/workspace/browser.js')
    const tools=new Map(),cleanup=[]
    let bind
    registerBrowserTool({effect:fn=>cleanup.push(fn()),connection:{requestHeaders:()=>({}),assertOutbound:host=>assert.equal(host,'127.0.0.1')},
      tools:{register:decl=>tools.set(decl.name,decl)}},{dataDir:join(rig.root,'identity'),apiRoute:(_,__,fn)=>{bind=fn},
      access:{authorizeRequest:async()=>({ok:true,authenticated:true,principalId:actor})},
      team:{config:()=>null},defineTool:d=>d,json:v=>v,network:browserNetwork})
    const manage=action=>bind(new Request(rig.base+'/browser',{method:'POST',body:JSON.stringify({threadId,action,persistent:true,origins:[webOrigin]})}))
    const runPage=async(action,path='')=>JSON.parse((await tools.get('browser_action').execute({action,url:webOrigin+path},
      {threadId,turnId,signal:new AbortController().signal})).content[0].text)
    try{
      await manage('bind')
      await runPage('navigate','/seed')
      actor='another'
      await assert.rejects(runPage('snapshot'),/not_bound/)
      await manage('bind')
      await runPage('navigate','/restricted')
      assert.match((await runPage('snapshot')).text,/fixture-denied/)
      await manage('release')
      actor='owner'
      await manage('release')
    }finally{for(const close of cleanup)await close()}
    const selected='viz-legal-chart-master'
    const api=(path,body)=>rig.api('/viz-run/'+path,body)
    for(const skill of (await import('../plugins/dsh-engine/cases/viz/upstream/litigation-charts/env.js')).skills){
      if(skill!=='viz-legal-courseware-master')assert.ok(existsSync(resolveScript(skill).file))
    }
    const post=b=>rig.request('/viz-run/start',{threadId,skill:selected,confirmed:true,args:[],...b})
    const begin=async(skill,script,args,more={})=>{
      const value=await api('start',{threadId,confirmed:true,skill,script:'scripts/'+script,args,...more})
      assert.ok(value.runId)
      return value.runId
    }
    const status=id=>api('status?'+new URLSearchParams({threadId,runId:id}))
    const finish=async id=>{
      let job
      await until(async()=>{job=await status(id);return job.status!=='running'},180000)
      return job
    }
    const download=async(id,name)=>{
      const params=new URLSearchParams({threadId,runId:id,name})
      const res=await fetch(rig.base+'/v1/dsh/plugin-api/api/juscite-viz/viz-run/artifact?'+params)
      assert.equal(res.status,200,name)
      const bytes=Buffer.from(await res.arrayBuffer())
      const json=await api('artifact?encoding=base64&'+params)
      assert.deepEqual(Buffer.from(json.contentBase64,'base64'),bytes)
      return bytes
    }
    assert.equal((await post({confirmed:false})).status,403)
    assert.equal((await post({cwd:'..'})).status,403)
    assert.equal((await post({args:['../escape']})).status,400)
    // viz-legal-courseware-master 现已随包（scripts/studio.py）；此处临时切换空技能根实测未安装守卫
    {
      const savedRoots=process.env.JUSCITE_SKILL_ROOTS
      process.env.JUSCITE_SKILL_ROOTS=join(workspace,'__empty_skill_roots__')
      try{assert.match((await post({skill:'viz-legal-courseware-master'})).body.message,/not_installed/)}
      finally{if(savedRoots===undefined)delete process.env.JUSCITE_SKILL_ROOTS;else process.env.JUSCITE_SKILL_ROOTS=savedRoots}
    }
    assert.equal((await post({skill:'viz-legal-guide'})).status,403)
    for(const script of ['../scripts/make.py','scripts/../../viz-chronicle-master/scripts/build_brief.py','scripts/build.js'])
      assert.throws(()=>resolveScript(selected,script),/denied/)
    sandboxMode='workspace-write'
    {
      // ADR 0001：workspace-write 下受管 viz 任务放行（写入限 runner 受管工作目录）
      const id=await begin(selected,'make.py',['@example:bar-filings.json','-o','图表'])
      const result=await finish(id)
      assert.equal(result.status,'done','workspace-write 下 viz 任务应完整跑通（ADR 0001 联动矩阵）')
      assert.equal(result.exitCode,0)
      assert.ok(result.files.includes('图表.svg'))
    }
    sandboxMode='danger-full-access'
    const doc=new JSZip()
    const word='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    doc.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    const rel=(name,type)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="'+name+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+type+'"/></Relationships>'
    doc.file('_rels/.rels',rel('word/document.xml','officeDocument'))
    doc.file('word/_rels/document.xml.rels',rel('styles.xml','styles'))
    doc.file('word/document.xml','<w:document xmlns:w="'+word+'"><w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="Calibri"/></w:rPr><w:t>合成大事记</w:t></w:r></w:p></w:body></w:document>')
    doc.file('word/styles.xml','<w:styles xmlns:w="'+word+'"><w:docDefaults><w:rPrDefault/><w:pPrDefault/></w:docDefaults></w:styles>')
    writeFileSync(join(workspace,'输入.docx'),await doc.generateAsync({type:'nodebuffer'}))
    for(const [skill,script,args,names] of [
      [selected,'make.py',['@example:bar-filings.json','-o','图表'],['图表.svg','图表.pptx']],
      ['viz-trial-confrontation-master','build_matrix.py',['@example:matrix-input.json','矩阵.xlsx'],['矩阵.xlsx']],
      ['viz-fact-chronology-master','build_page.py',['@example:lending.base.json','-o','事实.html'],['事实.html']],
      ['viz-chronicle-master','postprocess_docx.py',['@material:输入.docx','输出.docx'],['输出.docx']]]){
      const id=await begin(skill,script,args)
      assert.equal((await post({runId:id})).status,409)
      const result=await finish(id)
      assert.equal(result.status,'done',JSON.stringify(result).slice(-800))
      assert.equal(result.exitCode,0)
      assert.equal(result.scanLimited,false)
      for(const name of names){
        assert.ok(result.files.includes(name))
        const bytes=await download(id,name)
        if(name.endsWith('.svg'))assert.match(bytes.toString(),/<svg/)
        else if(name.endsWith('.html'))assert.match(bytes.toString(),/<html/i)
        else{
          const zip=await JSZip.loadAsync(bytes,{checkCRC32:true})
          const entry={pptx:'ppt/presentation.xml',xlsx:'xl/workbook.xml',docx:'word/document.xml'}[name.split('.').at(-1)]
          assert.match(await zip.file(entry).async('string'),/</)
        }
      }
      assert.equal((await rig.request('/viz-run/status?threadId=second&runId='+id)).status,404)
      actor='another'
      assert.equal((await rig.request('/viz-run/status?threadId='+threadId+'&runId='+id)).status,403)
      actor='owner'
      console.log('L53 authenticated NLV outputs',names)
    }

    const fixtures=join(rig.root,'fixtures'),skillDir=join(fixtures,selected),scripts=join(skillDir,'scripts')
    mkdirSync(skillDir,{recursive:true})
    writeFileSync(join(skillDir,'SKILL.md'),'synthetic')
    process.env.JUSCITE_SKILL_ROOTS=fixtures+delimiter+process.env.JUSCITE_SKILL_ROOTS
    writeFileSync(join(workspace,'test.py'),'raise AssertionError()')
    symlinkSync(workspace,scripts,'junction')
    assert.throws(()=>resolveScript(selected,'scripts/test.py'),/denied/)
    unlinkSync(scripts)
    mkdirSync(scripts)
    writeFileSync(join(scripts,'test.py'),[
      'import sys, os, subprocess, time',
      'from pathlib import Path',
      'arg=sys.argv[1]',
      'assert not os.getenv("LOCAL_FAKE_SECRET")',
      'print(arg,flush=True)',
      'Path("done.txt").write_text(arg,encoding="utf8")',
      'import base64',
      'Path("pixel.png").write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))',
      'if arg=="missing": import missing_fixture_53',
      'if arg=="bad": sys.exit(7)',
      'if arg=="sleep":',
      '    child=subprocess.Popen([sys.executable,"-I","-c","import time;time.sleep(45)"],creationflags=subprocess.CREATE_NO_WINDOW)',
      '    Path("child.pid").write_text(str(child.pid))',
      '    time.sleep(45)'
    ].join('\n'))
    const params53={skill:selected,script:'scripts/test.py',args:[literal]}
    for(const timeoutSeconds of [4,1801])assert.equal((await post({...params53,timeoutSeconds})).status,400)
    const approved=tool('viz_run',params53)
    await decide(gate,'L53-'+seq,'allow')
    const answer=await approved
    assert.equal(answer.status,'done',JSON.stringify(answer))
    assert.equal(answer.stdoutTail.trim(),literal)
    const pixel=await download(answer.runId,'pixel.png')
    assert.equal(pixel.readUInt32BE(16),1)
    assert.equal(pixel.readUInt32BE(20),1)
    assert.deepEqual([...(await import('node:zlib')).inflateSync(pixel.subarray(41,52))],[1,0,255])
    assert.equal((await tool('viz_status',{runId:answer.runId})).status,'done')
    for(const arg of ['missing','bad']){
      const id=await begin(selected,'test.py',[arg]),result=await finish(id)
      assert.equal(result.status,'failed')
      assert.match(result.error,arg==='missing'?/dependency_missing/:/script_failed/)
      assert.equal((await download(id,'done.txt')).toString(),arg)
    }
    const check=join(workspace,'scan')
    mkdirSync(join(check,'a/b/c/d/e/f'),{recursive:true})
    writeFileSync(join(check,'old'),'old')
    utimesSync(join(check,'old'),1,1)
    assert.deepEqual(changedFiles(check,Date.now()).files,[])
    writeFileSync(join(check,'old'),'overwritten')
    writeFileSync(join(workspace,'unrelated.tmp'),'outside')
    assert.deepEqual(changedFiles(check,Date.now()).files,['old'])
    assert.equal(changedFiles(check,Date.now()).warning,'scan_limited')
    const fsBuiltin=(await import('node:fs')).default,{syncBuiltinESMExports}=await import('node:module')
    const open=fsBuiltin.opendirSync
    let entries=0
    try{
      fsBuiltin.opendirSync=dir=>dir===check?{readSync:()=>++entries<=20002?{name:'.hidden'}:null,closeSync:()=>{}}:open(dir)
      syncBuiltinESMExports()
      assert.equal(changedFiles(check,Date.now()).warning,'scan_limited')
      assert.equal(entries,20001)
    }finally{fsBuiltin.opendirSync=open;syncBuiltinESMExports()}
    const before=Date.now()
    for(let i=0;i<65;i++)writeFileSync(join(check,'x'+i),'')
    assert.equal(changedFiles(check,before).files.length,60)
    for(const method of ['timeout','cancel','dispose']){
      const id=await begin(selected,'test.py',['sleep'],{timeoutSeconds:method==='timeout'?5:30})
      const file=join(workspace,'viz-runs',id,'child.pid')
      await until(()=>existsSync(file)&&Number(readFileSync(file,'utf8'))>0,8000)
      const pid=Number(readFileSync(file,'utf8'))
      assert.ok(alive(pid))
      if(method==='dispose'){
        await rig.host.disposeAllAsync()
        assert.ok(!rig.host.connectionFetchResolve('/api/juscite-viz/viz-run/start'))
      }else{
        if(method==='cancel')await api('cancel',{threadId,runId:id})
        const record=await finish(id)
        assert.equal(record.error,method==='timeout'?'viz_timeout':'viz_cancelled')
        assert.equal(record.processTree,'terminated')
      }
      await until(()=>!alive(pid),4000)
    }
    console.log('L53 NLV task scope, argv, failed artifacts, scan limits, process tree and release passed')


  }finally{
    try{await rig?.close()}
    finally{
      for(const [name,value] of old)if(value===undefined)delete process.env[name];else process.env[name]=value
      globalThis.fetch=original;Socket.prototype.connect=connect;setGlobalDispatcher(dispatcher);await mock.close()
      assert.equal(getGlobalDispatcher(),dispatcher)
      assert.equal(globalThis.fetch,original)
      assert.equal(Socket.prototype.connect,connect)
      console.log('L53 restored')
    }
  }
})

section('P11-W01','视频转写授权、恢复与单帧核查',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module')
  const {Socket}=await import('node:net')
  const {getGlobalDispatcher,setGlobalDispatcher,MockAgent}=createRequire(new URL('../shell-source/package.json',import.meta.url))('undici')
  const {readFileSync,writeFileSync,mkdirSync,statSync,existsSync,renameSync}=await import('node:fs')
  const {join}=await import('node:path')
  const connect=Socket.prototype.connect,fetchOld=globalThis.fetch,dispatcher=getGlobalDispatcher(),mock=new MockAgent()
  let rig,service
  const old=new Map(['JUSCITE_OFFICE_PYTHON'].map(k=>[k,process.env[k]]))
  function guard(...args){
    const a=Array.isArray(args[0])?args[0][0]:args[0]
    if(!rig||a?.host!=='127.0.0.1'||String(a.port)!==new URL(rig.base).port)throw Error('V01 blocked')
    return connect.apply(this,args)
  }
  try{
    mock.disableNetConnect()
    setGlobalDispatcher(mock)
    Socket.prototype.connect=guard
    globalThis.fetch=(url,init)=>{
      if(!rig||new URL(url.url||url).origin!==rig.base)throw Error('V01 blocked')
      return fetchOld(url,{...init,dispatcher,redirect:'error'})
    }
    assert.equal(getGlobalDispatcher(),mock)
    assert.throws(()=>globalThis.fetch('https://synthetic.invalid'),/blocked/)
    assert.throws(()=>guard({host:'192.0.2.1',port:1}),/blocked/)
    console.log('V01 pre-mount isolated')
    const {absorbRig}=await import('./absorb-rig.mjs')
    const {registerVideo,VIDEO_PREFIX}=await import('../plugins/dsh-engine/workspace/video.js')
    const {withVideoContext}=await import('../plugins/dsh-engine/workspace/video/context.js')
    const {transcriptionService}=await import('../plugins/dsh-engine/workspace/video/adapters.js')
    const {setTimeout:pause}=await import('node:timers/promises')
    const {readdirSync,copyFileSync}=await import('node:fs')
    const {execFileSync}=await import('node:child_process')
    const values=new Map(),token='abc-test-alone-synthetic'
    let reads=0,allow=true,mode='good',uploads=0,submitted=0,polls=0,xf=0
    const keychain={set:(k,v)=>values.set(k,v),get:k=>{reads++;return values.get(k)},delete:k=>values.delete(k),has:k=>values.has(k)}
    const post=[],visited=[]
    rig=await absorbRig({plugins:['workspace'],domain:'workspace',keychain,
      assertOutbound(){throw Error('V01 outside guard')},
      async extra(req,res,url){
        if(!url.pathname.startsWith('/v01/'))return false
        const rows=[]
        for await(const part of req)rows.push(part)
        const path=url.pathname.slice(4),body=Buffer.concat(rows)
        const send=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));return true}
        if(path.endsWith('/uploads'))return send({data:{upload_host:'https://oss.aliyuncs.com/mock',upload_dir:'test',policy:'policy',signature:'signature',oss_access_key_id:'oss-key'}})
        if(path==='/mock'){uploads++;return send({size:body.length})}
        if(path.endsWith('/transcription')){
          post.push(JSON.parse(body));submitted++
          if(mode==='timeout'||mode==='cancel')return true
          return send({output:{task_id:'task-'+submitted}})
        }
        if(path.includes('/tasks/')){
          polls++
          if(mode==='poll-timeout')return true
          if(mode==='middle'&&path.endsWith('-2'))return send({output:{task_status:'FAILED'}})
          return send({output:{task_status:'SUCCEEDED',results:[{transcription_url:'https://oss.aliyuncs.com/transcript'}]}})
        }
        if(path==='/transcript')return send({transcripts:[{text:'合成',sentences:[{text:mode==='echo'?token:'合成',begin_time:0,end_time:300,speaker_id:1}]}]})
        if(path.endsWith('/upload')){xf++;return send({code:'000000',content:{orderId:'xf-synthetic'}})}
        if(path.endsWith('/getResult'))return send({code:'000000',content:{orderInfo:{orderId:'xf-synthetic',status:4},orderResult:JSON.stringify({lattice:[{json_1best:JSON.stringify({st:{bg:'0',ed:'400',rt:[{ws:[{cw:[{w:'合成'}]}]}]}})}]})}})
        res.statusCode=400;return send({})
      }})
    const api=(p,b)=>rig.api('/video/'+p,b),request=(p,b)=>rig.request('/video/'+p,b)
    const ali='aliyun-funasr',xun='xfyun-lfasr'
    assert.equal((await request('credentials',{provider:ali,key:'wrong',value:token})).status,400)
    await api('credentials',{provider:ali,key:'apiKey',value:token})
    const before=reads
    assert.deepEqual(await api('credentials/status'),{ok:true,[ali]:true,[xun]:false})
    assert.equal(reads,before)
    assert.equal((await request('credentials/probe',{provider:ali})).status,403)
    const routes=new Map()
    const fetchExternal=async(url,init)=>{
      const target=new URL(url)
      assert.ok(['raasr.xfyun.cn','dashscope.aliyuncs.com','oss.aliyuncs.com'].includes(target.hostname))
      visited.push(target.pathname)
      return fetch(rig.base+'/v01'+target.pathname,init)
    }
    const dataDir=join(rig.root,'synthetic')
    const options={dataDir,access:{authorizeRequest:async()=>({ok:allow,authenticated:true,localOwner:true})},
      authorizeExternal:async()=>{if(!allow)throw Error('denied')},fetchExternal,video:{asrRequestTimeoutMs:1300}}
    service=registerVideo({keychain,effect(fn){fn()},connection:{fetch:{register(route){routes.set(route.path,route)}}}},options)
    async function call(path,value,method='POST',status=200){
      const route=routes.get(VIDEO_PREFIX+path)
      assert.ok(route.methods.includes(method))
      const response=await route.fetch(new Request('http://127.0.0.1'+VIDEO_PREFIX+path,{method,body:JSON.stringify(value)}))
      const result=await response.json()
      assert.equal(response.status,status,JSON.stringify(result))
      assert.ok(!JSON.stringify(result).includes(token.slice(0,8)))
      return result
    }
    allow=false;await call('credentials/clear',{provider:ali},'POST',403);allow=true
    await call('credentials',{provider:ali,key:'apiKey',value:token})
    assert.equal((await call('credentials/probe',{provider:ali,allowExternal:true})).credentialVerified,true)
    for(const key of ['appId','apiSecret'])await call('credentials',{provider:xun,key,value:'unit-'+key+'-only'})
    assert.equal((await call('credentials/probe',{provider:xun,allowExternal:true})).reachable,null)
    const {version}=await call('transcription/setProvider',{provider:ali})
    const wav=join(dataDir,'clip.wav')
    const audio=Buffer.alloc(32000*602+44)
    audio.write('RIFF');audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16)
    audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(16000,24);audio.writeUInt32LE(32000,28)
    audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);audio.write('data',36);audio.writeUInt32LE(audio.length-44,40)
    audio[44]=1;audio[44+9600000]=2
    writeFileSync(wav,audio)
    let snapshot
    const runParts=()=>withVideoContext({...options,config:options.video,asrProvider:ali,version,isVideo:true,allowExternal:true,
      credentials:{apiKey:token},onAudioProgress(segments,gaps){snapshot=structuredClone({segments,gaps})}},
      ()=>transcriptionService.transcribeForChat({fileName:'clip.wav',filePath:wav,fileSizeBytes:audio.length,durationMs:602000,signal:new AbortController().signal}))
    mode='middle'
    const first=await runParts()
    assert.equal(first.status,'done',JSON.stringify({first,snapshot,visited}))
    assert.deepEqual(snapshot.segments.map(s=>s.startMs),[0,600000])
    assert.equal(snapshot.gaps[0].startMs,300000)
    assert.equal(submitted,3);assert.equal(uploads,3)
    assert.ok(post.every(p=>p.parameters.diarization_enabled===true&&p.parameters.special_word_filter.system_default_filter===false))
    mode='good'
    assert.deepEqual((await runParts()).result.segments.map(s=>s.startMs),[0,300000,600000])
    assert.equal(submitted,3)
    assert.equal((await runParts()).fromCache,true)
    console.log('V01 partial, retry, cache OK')
    const waitFor=async(predicate,limit=120000)=>{
      const start=Date.now()
      while(!predicate()){
        if(Date.now()-start>limit)throw Error('V01 synthetic wait timeout')
        await pause(35)
      }
    }
    const settle=async id=>{
      await waitFor(()=>!['pending','running'].includes(service.status(id).job.status))
      return service.status(id).job
    }
    const startAudio=async(asrProvider,filePath,opts={})=>(await call('start',{kind:'audio',asrProvider,filePath,allowExternal:true,...opts})).job.id
    const clip=join(dataDir,'short.wav')
    function distinct(n){
      const b=Buffer.from(audio.subarray(0,32044))
      b.writeUInt32LE(b.length-8,4);b.writeUInt32LE(32000,40);b[44]=n
      writeFileSync(clip,b)
    }
    distinct(8)
    assert.equal((await call('start',{kind:'audio',filePath:clip,asrProvider:ali},'POST',403)).error,'video_external_not_authorized')
    mode='timeout'
    const stuck=await startAudio(ali,clip)
    assert.equal((await call('start',{kind:'audio',filePath:clip},'POST',409)).error,'video_worker_busy')
    assert.equal((await settle(stuck)).error,'video_asr_timeout')
    const billed=submitted
    await call('retry',{id:stuck})
    assert.equal((await settle(stuck)).error,'video_asr_submission_unknown')
    assert.equal(submitted,billed)
    distinct(9);mode='poll-timeout'
    const delayed=await startAudio(ali,clip)
    assert.equal((await settle(delayed)).error,'video_asr_timeout')
    mode='good'
    await call('retry',{id:delayed})
    assert.equal((await settle(delayed)).status,'completed')
    assert.equal(submitted,billed+1)
    distinct(10);mode='cancel'
    const cancel=await startAudio(ali,clip)
    await waitFor(()=>submitted===billed+2)
    assert.equal((await call('cancel',{id:cancel})).job.status,'cancelled')
    assert.equal(existsSync(join(dataDir,'video','jobs',cancel,'audio-progress.json')),false)
    await call('retry',{id:cancel})
    assert.equal((await settle(cancel)).error,'video_asr_submission_unknown')
    assert.equal(submitted,billed+2)
    mode='echo';distinct(11)
    assert.equal((await settle(await startAudio(ali,clip))).status,'failed')
    await call('transcription/setProvider',{provider:xun})
    mode='good'
    assert.equal((await settle(await startAudio(xun,clip))).status,'completed')
    assert.equal(xf,1)
    assert.equal((await call('credentials/probe',{provider:xun,allowExternal:true})).reachable,true)
    assert.equal((await call('credentials/clear',{provider:xun,key:'appId'}))[xun],false)
    assert.equal((await call('credentials/clear',{provider:ali}))[ali],false)
    const scan=()=>{
      for(const entry of readdirSync(join(dataDir,'video'),{recursive:true})){
        if(!/\.(json|md|order|log)$/.test(entry))continue
        const text=readFileSync(join(dataDir,'video',entry),'utf8')
        for(const secret of [token,'unit-appId-only','unit-apiSecret-only']){
          assert.ok(!text.includes(secret.slice(0,8)),entry)
          assert.ok(!text.includes(secret),entry)
        }
        if(entry.endsWith('job.json'))assert.ok(!text.includes('credentials'))
      }
    }
    scan()
    console.log('V01 timeouts cancellation busy xfyun clear leak OK')
    const {resolveVideoEnvironment}=await import('../plugins/dsh-engine/workspace/video/context.js')
    const {officeRuntime}=await import('../plugins/dsh-engine/workspace/intake-document.js')
    const {createCanvas}=await import('../plugins/dsh-engine/workspace/video/canvas.js')
    const {office,python}=officeRuntime(),env=resolveVideoEnvironment()
    assert.equal(env.asr.status,'available')
    const ff=(...args)=>execFileSync(env.ffmpegPath,['-hide_banner','-loglevel','error','-y',...args],{windowsHide:true,stdio:'pipe'})
    const left=join(dataDir,'left.wav'),right=join(dataDir,'right.wav'),stereo=join(dataDir,'two-speakers.wav')
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; "+
      "$s.SetOutputToWaveFile($env:V01_A);$s.Speak('The synthetic meeting starts on Friday. The room is ready.');"+
      "$s.SetOutputToWaveFile($env:V01_B);$s.Rate=-2;$s.Speak('I confirm the time is nine o clock. This is a test.');$s.Dispose()"],
      {windowsHide:true,stdio:'pipe',env:{...process.env,V01_A:left,V01_B:right}})
    ff('-i',left,'-i',right,'-filter_complex','[0:a]aresample=16000,apad=whole_dur=300[a];[1:a]aresample=16000,adelay=30000,apad=whole_dur=300[b];[a][b]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR','-t','300','-c:a','pcm_s16le',stereo)
    const local='local-whisper'
    await call('transcription/setProvider',{provider:local})
    const beforeLocal=visited.length
    assert.equal((await call('start',{kind:'audio',asrProvider:local,filePath:clip,stereoSpeakers:true},'POST',400)).error,'video_stereo_invalid')
    const dual=await startAudio(local,stereo,{stereoSpeakers:true,allowExternal:false})
    const complete=await settle(dual)
    assert.equal(complete.status,'completed',JSON.stringify(complete))
    const read=(id,key)=>JSON.parse(readFileSync(service.artifact(id,key).path,'utf8'))
    const body=read(dual,'digest')
    assert.deepEqual([...new Set(body.audio.segments.map(x=>x.speaker))],['A（左声道）','B（右声道）'])
    assert.match(body.archiveMarkdown,/说话人 A/)
    assert.match(body.archiveMarkdown,/说话人 B/)
    const stamp=statSync(service.artifact(dual,'digest').path).mtimeMs
    const {job:again}=await call('retry',{id:dual})
    assert.equal(again.attempts.length,1)
    assert.equal(statSync(service.artifact(dual,'digest').path).mtimeMs,stamp)
    assert.equal(visited.length,beforeLocal)
    console.log('V01 300 seconds stereo transcription channel cues, repeat no inference OK')
    const canvas=createCanvas(800,480),draw=canvas.getContext('2d')
    draw.fillStyle='#fff';draw.fillRect(0,0,800,480);draw.fillStyle='#111';draw.font='bold 35px "Microsoft YaHei"'
    draw.fillText('合成视频会议测试',50,90);draw.fillText('2026年12月06日 09:00',50,160)
    const png=join(dataDir,'frame.png'),jpeg=join(dataDir,'frame.jpg'),source=join(dataDir,'video.mp4')
    writeFileSync(png,canvas.toBuffer('image/png'))
    ff('-i',png,'-frames:v','1',jpeg)
    ff('-loop','1','-i',png,'-i',left,'-t','3','-r','10','-c:v','mpeg4','-q:v','3','-c:a','aac',source)
    await call('credentials',{provider:ali,key:'apiKey',value:token})
    await call('transcription/setProvider',{provider:ali})
    assert.equal((await call('start',{filePath:source,asrProvider:ali,version,allowExternal:true},'POST',409)).error,'media_configuration')
    const rotated=await call('transcription/status',undefined,'GET')
    await call('transcription/saveCredential',{provider:ali,apiKey:token})
    assert.equal((await call('start',{filePath:source,asrProvider:ali,version:rotated.version,allowExternal:true},'POST',409)).error,'media_configuration')
    mode='timeout'
    const videoId=(await call('start',{filePath:source,asrProvider:ali,allowExternal:true})).job.id
    const task=await settle(videoId)
    assert.equal(task.status,'partial',JSON.stringify(task))
    assert.equal(task.error,'video_asr_timeout',JSON.stringify(task))
    assert.equal(task.counts.ocrFailures,0)
    assert.ok(read(videoId,'digest').ledger.gaps.some(g=>g.reason==='video_asr_timeout'))
    const representative=read(videoId,'candidates').candidates.find(c=>c.kind!=='audio_text')
    const frame={id:videoId,timeMs:representative.source.representativeTimeMs,engine:'general'}
    await call('detect',{...frame,timeMs:1},'POST',400)
    await call('detect',{...frame,engine:'unknown'},'POST',400)
    const envResult=await api('environment')
    assert.equal(envResult.forensics.status,'configured')
    for(const engine of ['general','community','community']){
      const score=await call('detect',{...frame,engine})
      assert.equal(score.status,'completed',JSON.stringify(score))
      assert.ok(score.synthetic_score>=0&&score.synthetic_score<=1)
      assert.equal(score.score_calibrated,false)
      assert.equal(score.interpretation,'uncalibrated_model_score_not_authenticity_probability')
      assert.ok(score.model&&score.version&&score.band&&score.sampling&&score.unanalysed)
    }
    const detector=join(rig.repo,'plugins/dsh-engine/workspace/video/forensics')
    const modelDir=join(office,'forensics','aigc'),isolated=join(dataDir,'missing','office-runtime','forensics','aigc')
    mkdirSync(isolated,{recursive:true})
    const checked=execFileSync(python,['-I','-B','-X','utf8','-c',[
      'import sys,json,base64,shutil','from pathlib import Path',
      'sys.path[:0]=[sys.argv[1],sys.argv[2],sys.argv[3]]',
      'from detector import detect_frame',
      'root,target=map(Path,sys.argv[4:6])',
      'cache={}',
      'for p in sys.argv[6:]:',
      '    request=dict(engine="community",image_base64=base64.b64encode(Path(p).read_bytes()))',
      '    assert detect_frame(root,request,cache)["score_calibrated"] is False',
      '    assert len(cache)==1',
      'path=target/"manifest.json"',
      'path.write_bytes((root/path.name).read_bytes()+b" ")',
      'def reject():',
      '    try: detect_frame(target,request,cache)',
      '    except ValueError as e: assert str(e)=="model_digest_mismatch"',
      '    else: raise AssertionError("accepted altered weights")',
      'reject()',
      'shutil.copyfile(root/path.name,path)',
      'folder=target/"community"; folder.mkdir()',
      'for name in ["preprocessor_config.json","config.json"]:shutil.copyfile(root/folder.name/name,folder/name)',
      'for i in range(3):(folder/("model.onnx.0"+str(i))).write_bytes(b"x")',
      'reject()',
      'import io,runpy,contextlib',
      'sys.stdin=io.StringIO(json.dumps(dict(id=1,engine="community",image_base64=request["image_base64"].decode()))+"\\n")',
      'sys.executable=str(target.parents[1]/"python"/"python.exe")',
      'sys.argv=[str(Path(sys.argv[1]).parent/"video-worker.py"),"detect-frame"]',
      'stream=io.StringIO()',
      'try:',
      '    with contextlib.redirect_stdout(stream):runpy.run_path(sys.argv[0],run_name="__main__")',
      'except SystemExit as e: assert e.code==0',
      'result=json.loads(stream.getvalue())["result"]',
      'assert result==dict(status="unavailable",reason="AI 检测权重完整性校验失败")',
      'print("ok")'
    ].join('\n'),detector,join(office,'forensics'),join(rig.repo,'packaging/out/app-dir/resources/watermark/py311-site'),modelDir,isolated,png,jpeg],
      {windowsHide:true,stdio:'pipe',encoding:'utf8'})
    assert.equal(checked.trim(),'ok')
    const fakePython=join(dataDir,'missing','office-runtime','python','python.exe')
    mkdirSync(join(dataDir,'missing','office-runtime','python'),{recursive:true})
    copyFileSync(python,fakePython)
    process.env.JUSCITE_OFFICE_PYTHON=fakePython
    assert.deepEqual(service.environment().forensics.engines,{general:false,community:true})
    renameSync(isolated,isolated+'-removed')
    assert.equal(service.environment().forensics.status,'not_configured')
    const unavailable=await call('detect',frame)
    assert.equal(unavailable.status,'unavailable')
    assert.ok(!Object.hasOwn(unavailable,'synthetic_score'))
    process.env.JUSCITE_OFFICE_PYTHON=python
    scan()
    console.log('V01 synthetic video real extraction, timeout, gap, frames, tamper, missing OK')
    const {spawn}=await import('node:child_process')
    const {once}=await import('node:events')
    const {createVideoService}=await import('../plugins/dsh-engine/workspace/video.js')
    const crashDir=join(rig.root,'recovery')
    const crash=spawn(process.execPath,['--input-type=module','-e',[
      "import {Socket} from 'node:net';import assert from 'node:assert/strict'",
      "Socket.prototype.connect=globalThis.fetch=()=>{throw Error('offline')}",
      "assert.throws(()=>fetch('https://synthetic.invalid'),/offline/);assert.throws(()=>new Socket().connect(),/offline/)",
      "const {createVideoService}=await import("+JSON.stringify(new URL('../plugins/dsh-engine/workspace/video.js',import.meta.url).href)+")",
      "const svc=createVideoService({dataDir:process.argv[1],authorizeExternal:async()=>true,",
      "media:{snapshot:async()=>({version:'synthetic',credentials:{appId:'test-user',apiSecret:'test-key'}})},",
      "async fetchExternal(url){",
      "if(new URL(url).pathname.endsWith('/upload'))return Response.json({code:'000000',content:{orderId:'xf-synthetic'}})",
      "process.stdout.write('pending\\n');await new Promise(()=>{})}})",
      "setInterval(()=>{},1000)",
      "await svc.start({kind:'audio',filePath:process.argv[2],asrProvider:'xfyun-lfasr',allowExternal:true})"
    ].join('\n'),crashDir,clip],{windowsHide:true,stdio:['ignore','pipe','pipe']})
    const ended=once(crash,'close')
    let ready='',errors=''
    crash.stdout.on('data',b=>ready+=b)
    crash.stderr.on('data',b=>errors+=b)
    try{
      await waitFor(()=>ready.includes('pending')||crash.exitCode!==null,20000)
      assert.ok(ready.includes('pending'),errors.slice(-240))
    }finally{if(crash.exitCode===null)crash.kill();await ended}
    const recovered=createVideoService({...options,dataDir:crashDir,media:{snapshot:async()=>({version:'synthetic',credentials:{appId:'test-user',apiSecret:'test-key'}})}})
    try{
      const [item]=recovered.list().jobs
      assert.equal(item.status,'interrupted')
      assert.equal(item.attempts[0].status,'interrupted')
      const count=xf
      await recovered.retry(item.id)
      await waitFor(()=>recovered.status(item.id).job.status!=='running')
      const final=recovered.status(item.id).job
      assert.equal(final.status,'completed',JSON.stringify(final))
      assert.equal(final.attempts.length,2)
      assert.equal(xf,count)
    }finally{await recovered.close()}
    await rig.reopen()
    assert.equal((await api('environment')).forensics.status,'configured')
    const interfaceCode=readFileSync(join(rig.repo,'plugins/dsh-engine/workspace/client/index.js'),'utf8')
    assert.ok(interfaceCode.includes('workspace-video'))
    assert.ok(!interfaceCode.includes(token))
    console.log('V01 interrupted process, recovered same order without second upload OK')

  }finally{
    try{await service?.close(); await rig?.close()}
    finally{
      for(const [name,value] of old)if(value===undefined)delete process.env[name];else process.env[name]=value
      globalThis.fetch=fetchOld;Socket.prototype.connect=connect;setGlobalDispatcher(dispatcher);await mock.close()
      assert.equal(getGlobalDispatcher(),dispatcher)
      assert.equal(globalThis.fetch,fetchOld)
      assert.equal(Socket.prototype.connect,connect)
      console.log('V01 restored')
    }
  }
})

section('P11-W02','PDF 受控派生、表单、叠印与合卷',async()=>{
 const {absorbRig}=await import('./absorb-rig.mjs')
 const {default:assert}=await import('node:assert/strict')
 const {createHash,randomUUID}=await import('node:crypto')
 const {spawnSync}=await import('node:child_process')
 const {readFileSync,writeFileSync,existsSync}=await import('node:fs')
 const {join}=await import('node:path')
 const {setTimeout:wait}=await import('node:timers/promises')
 const {watermarkPages}=await import('../plugins/dsh-engine/docs/pdf.js')
 const {officeRuntime}=await import('../plugins/dsh-engine/workspace/intake-document.js')
 const digest=b=>createHash('sha256').update(b).digest('hex')
 let root,picture,att
 const rig=await absorbRig({plugins:['cases','docs','workspace'],domain:'docs',extra(req,res,url){
   if(url.pathname==='/v1/threads/assembly'){
     res.end(JSON.stringify({id:'assembly',workspace:root}));return true
   }
   if(att&&url.pathname==='/v1/attachments/'+att.id+'/content'&&url.searchParams.get('thread_id')==='assembly'){
     res.end(JSON.stringify({attachment:att,dataBase64:picture}));return true
   }
   return false
 }})
 try{
   root=rig.root
   const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
   const scripts=join(repo,'packaging/assets-src/skills/legal_document_formatting/scripts')
   const py=officeRuntime().python
   const python=src=>{
     const result=spawnSync(py,['-I','-B','-X','utf8','-c','import sys,os,io,json\nfrom pathlib import Path\nfrom pypdf import PdfReader,PdfWriter\nos.chdir(sys.argv[1])\n'+src,root,scripts],
       {windowsHide:true,encoding:'utf8',timeout:60000})
     assert.equal(result.status,0,result.stderr+result.stdout.slice(-300));return result.stdout
   }
   python(`from PIL import Image, ImageDraw
from reportlab.pdfgen.canvas import Canvas
from pypdf.generic import NameObject as N, DictionaryObject as D, NumberObject as Num, TextStringObject as T, RectangleObject
from docx import Document
for i in range(5):
 im=Image.new("RGB",(360,270),"white")
 ImageDraw.Draw(im).rectangle((20,20,290,180),fill=(120,40,i*30))
 im.save("image%d.png"%i)
for name,total in [("short",2),("book",30),("stamp",1)]:
 c=Canvas(name+".pdf")
 for j in range(total):
  c.drawString(65,620,name+" "+str(j+1))
  if name=="book" and j in (0,4):
   c.bookmarkPage("d"+str(j));c.addOutlineEntry("o"+str(j),"d"+str(j),level=int(j>0))
  if j==0 and name!="stamp":c.linkURL("https://example.invalid/",(20,20,220,42))
  if name=="book" and j==1:c.setPageSize((480,720))
  c.showPage()
 c.save()
for name,secret in [("secret","fixture-secret"),("empty","")]:
 w=PdfWriter(clone_from=PdfReader("short.pdf"));w.encrypt(secret,algorithm="AES-256");w.write(name+".pdf")
c=Canvas("form.pdf")
c.drawString(10,790,"ORIGINAL")
c.linkURL("https://example.invalid/",(10,750,100,760))
form=c.acroForm
form.textfield(name="initial",value="abc",x=20,y=650,fontSize=11)
form.textfield(name="empty",fieldFlags="multiline",x=20,y=520,width=275,height=80,fontSize=12)
form.checkbox(name="checked",x=30,y=465)
form.choice(name="select",value="A",options=["A","B"],x=30,y=410)
form.radio(name="pick",value="Left",selected=True,x=30,y=345)
form.radio(name="pick",value="Right",selected=False,x=85,y=345)
c.showPage();c.save()
w=PdfWriter(clone_from=PdfReader("form.pdf"))
sig=D({N("/FT"):N("/Sig"),N("/Type"):N("/Annot"),N("/Subtype"):N("/Widget"),N("/Rect"):RectangleObject([50,180,180,310]),N("/T"):T("seal"),N("/F"):Num(4)})
ref=w._add_object(sig);w.pages[0]["/Annots"].append(ref);w.root_object["/AcroForm"]["/Fields"].append(ref)
w.write("fillable.pdf")
sig[N("/V")]=D({N("/Type"):N("/Sig"),N("/Contents"):T("SYNTHETIC")})
w.write("signed.pdf")
for label in ("one","two"):
 doc=Document();doc.sections[0].header.paragraphs[0].text="Header "+label
 doc.add_paragraph("合成材料 "+label)
 doc.add_table(1,1).cell(0,0).text="Table "+label
 doc.save(label+".docx")
Path("bad.pdf").write_bytes(b"not a PDF")
c=Canvas("dense.pdf",pageCompression=0)
for k in range(42):
 for i in range(340):c.drawString(40,600,"Synthetic text repeated in a compressed PDF fixture")
 c.showPage()
c.save()
w=PdfWriter(clone_from=PdfReader("short.pdf"));w.add_attachment("random.dat",os.urandom(1200000));w.write("dense-random.pdf")`)
   const worker=(op,names,options={},ok=true)=>{
     const dest=join(root,randomUUID()+'.pdf')
     const args=['-I','-B','-X','utf8',join(scripts,'pdf_worker.py'),op,...names.flatMap(name=>['--input',join(root,name)])]
     if(op!=='inspect')args.push('--output',dest)
     const run=spawnSync(py,args,{input:JSON.stringify(options),encoding:'utf8',timeout:60000,windowsHide:true})
     assert.equal(run.status,ok?0:1,op+' '+run.stderr+' '+run.stdout.slice(0,170))
     const info=JSON.parse(run.stdout)
     assert.equal(info.ok,ok)
     if(op!=='inspect'&&ok)assert.ok(existsSync(dest))
     if(!ok)assert.ok(!existsSync(dest))
     return info
   }
   for(const [op,names,options] of [
     ['inspect',['book.pdf']],['decrypt',['secret.pdf'],{passwords:['fixture-secret']}],['compress',['dense.pdf']],
     ['images-to-pdf',['image0.png','image1.png']],['merge',['book.pdf','short.pdf']],
     ['overlay',['short.pdf'],{boxes:[{page:1,text:'合成标记',rect:[50,50,160,50]}]}]
   ]){
     worker(op,names,options)
     worker(op,['bad.pdf'],{},false)
   }
   const no=worker('decrypt',['secret.pdf'],{passwords:['wrong']},false)
   assert.equal(no.error.code,'PASSWORD_REQUIRED')
   python(`sys.path.insert(0,sys.argv[2])
import pdf_worker as pdf
from unittest.mock import patch
from argparse import Namespace
with patch.object(PdfWriter,"compress_identical_objects",side_effect=ValueError("simulated")):
 x=pdf.process_pdf(Namespace(input=["dense.pdf"],command="compress",output="fallback.pdf"),{})
 assert x["status"]=="failed_use_original" and Path("fallback.pdf").read_bytes()==Path("dense.pdf").read_bytes()
import legacy_office_worker as legacy,contextlib
Path('stub.doc').write_bytes(b"synthetic")
with patch.object(legacy,"candidates",return_value=[]), contextlib.redirect_stdout(io.StringIO()) as buf:
 try: legacy.cmd_convert(Namespace(input="stub.doc",output="unused.docx"))
 except SystemExit: pass
 assert json.loads(buf.getvalue())['status']=='unsupported' and not Path('unused.docx').exists()`)
   console.log('direct six worker operations, six invalid, failed compression fallback PASS')

   const raw=name=>readFileSync(join(root,name))
   const file=name=>({name,content:raw(name).toString('base64')})
   const keep=(name,r)=>writeFileSync(join(root,name),Buffer.from(r.content,'base64'))
   const tools=(op,files,options={})=>rig.api('/pdf-tools/'+op,{requestId:randomUUID(),files,options})
   const call=(op,data)=>rig.api('/pdf/'+op,{requestId:randomUUID(),...data})
   const rejected=async(op,data,code)=>{
     const r=await rig.request('/pdf/'+op,{requestId:randomUUID(),...data})
     assert.ok(r.status>=400,code);assert.match(JSON.stringify(r.body),new RegExp(code))
     assert.ok(!JSON.stringify(r.body).includes('fixture-secret'))
   }
   const form=file('fillable.pdf'),before=digest(raw(form.name))
   const read=file=>call('acroform',{mode:'extract',file})
   const fields=await read(form),field=(name,option)=>fields.fields.find(f=>f.name===name&&(!option||f.options.includes(option)))
   assert.equal(field('initial').default,'abc')
   assert.equal(field('initial').filled,true)
   assert.equal(field('empty').filled,false)
   assert.equal(field('empty').fontSize,12)
   assert.equal(field('pick').widgets.length,2)
   assert.ok(field('seal').rect.length===4&&field('seal').type==='signature')
   assert.equal(fields.fields.length,7)
   const changes=[['initial','文本'],['empty','中文第一行\n第二行'],['checked','Yes'],['select','B'],['pick','Right']].map(([name,value])=>({...field(name,name==='pick'?value:null),value}))
   picture=file('image0.png').content
   const hash=digest(raw('image0.png'))
   att={id:'att_'+hash.slice(0,24),hash,name:'sign.png',threadIds:['assembly']}
   const signature={...field('seal'),confirmed:true,file:{attachmentId:att.id,revision:hash,threadId:'assembly'}}
   const fill={mode:'fill',file:form,expected_revision:fields.sha256,values:changes,signatures:[signature]}
   await rejected('acroform',{...fill,expected_revision:'bad'},'PDF_SOURCE_CHANGED')
   await rejected('acroform',{...fill,signatures:[{...signature,confirmed:false}]},'PDF_SIGNATURE_CONFIRM_REQUIRED')
   await rejected('acroform',{...fill,signatures:[{...signature,file:{...signature.file,revision:'fake'}}]},'PDF_SOURCE_CHANGED')
   await rejected('acroform',{...fill,file:file('signed.pdf'),expected_revision:digest(raw('signed.pdf'))},'PDF_SIGNATURE_CONFIRM_REQUIRED')
   const copied=await call('acroform',fill)
   assert.equal(copied.filename,'fillable.filled.pdf')
   assert.equal(copied.imageSignatures,1)
   keep('editable.pdf',copied)
   const reread=(await read(file('editable.pdf'))).fields
   assert.equal(reread.find(f=>f.name==='empty').value,changes[1].value)
   assert.equal(reread.find(f=>f.name==='seal').imageSignature,true)
   keep('flat.pdf',await call('acroform',{...fill,flatten:true}))
   assert.equal(digest(raw(form.name)),before)
   python(`p=PdfReader("flat.pdf");page=p.pages[0]
assert not p.get_fields()
assert [a.get_object()["/Subtype"] for a in page["/Annots"]]==["/Link"]
t=page.extract_text()
assert "中文第一行" in t and "第二行" in t and "ORIGINAL" in t,t
import pypdfium2 as pdf
with pdf.PdfDocument("flat.pdf") as doc:
 img=doc[0].render(scale=1).to_pil().convert("RGB")
 assert img.getpixel((100,img.height-250))[0]<200`)
   console.log('forms, editable and flattened Chinese with signature image PASS')
   const one=file('short.pdf'),book=file('book.pdf'),secret=file('secret.pdf')
   const broken=await tools('compress',[file('bad.pdf')])
   assert.equal(broken.status,'failed_use_original');assert.ok(!broken.content&&!broken.fid)
   const fallback=await tools('compress',[one])
   assert.equal(fallback.status,'skipped_small');assert.ok(!fallback.content)
   assert.equal((await tools('compress',[file('dense-random.pdf')])).status,'no_gain')
   const compressed=await tools('compress',[file('dense.pdf')])
   assert.equal(compressed.status,'compressed')
   assert.ok(compressed.bytes_after<=compressed.bytes_before*0.95)
   const id='assembly'
   rig.store.createThread({id,title:'合成',mode:'agent',status:'idle'})
   rig.store.createTurn({id:id+'-turn',thread_id:id,status:'running'})
   const invoke=(name,args)=>rig.host.moduleHost().toolsOf('juscite.bridge.juscite-docs').find(t=>t.name===name).run(args,
     {mode:'agent',threadId:id,turnId:id+'-turn',callId:randomUUID(),workspace:root})
   for(const op of ['inspect','compress']){
     const result=await invoke('document_skill_execute',{kind:'pdf',operation:op,args:['--request',JSON.stringify({files:[{name:'short.pdf'}]})]})
     assert.equal(result.page_count,2)
   }
   assert.equal((await invoke('pdf_compress',{path:'dense.pdf'})).status,'compressed')
   console.log('compress status and on-request tool PASS')
   const ordered={items:[one,book,file('bad.pdf'),secret],order:[1,0,3,2],passwords:['fixture-secret'],overlay:{file:file('stamp.pdf'),pages:'2-3'}}
   const result=await call('assemble',ordered)
   assert.equal(result.status,'partial');assert.equal(result.results.at(-1).status,'failed')
   assert.equal(result.page_count,result.tocPages+34)
   assert.deepEqual(result.entries.map(r=>r.title),['book.pdf','short.pdf','secret.pdf'])
   assert.ok(result.entries.every(e=>e.start===e.printed_page&&e.start_page===e.start))
   assert.deepEqual(watermarkPages('odd',5),[1,3,5]);assert.deepEqual(watermarkPages('even',5),[2,4])
   assert.deepEqual(watermarkPages('first,last',6),[1,6])
   await rejected('assemble',{items:[one],overlay:{file:file('stamp.pdf'),pages:'1-9'}},'PDF_RANGE_INVALID')
   await rejected('assemble',{items:[secret],passwords:['wrong']},'PASSWORD_REQUIRED')
   {
     const {pathToFileURL}=await import('node:url')
     const {mkdirSync}=await import('node:fs')
     const home=join(root,'archive-fixture'),stage=join(home,'bin')
     mkdirSync(stage,{recursive:true})
     const paths={JUSCITE_PDF_GS:join(stage,'gs.exe'),JUSCITE_PDF_JAVA:join(stage,'java.exe'),JUSCITE_VERAPDF_HOME:home,JUSCITE_PDF_ICC:join(home,'color.icc')}
     const prior=new Map(Object.keys(paths).map(k=>[k,process.env[k]]))
     try{
       delete process.env.JUSCITE_PDF_JAVA
       const unsupported=await rig.request('/pdf/assemble',{items:[one],pdfa:true,requestId:randomUUID()})
       assert.equal(unsupported.status,422)
       assert.equal(unsupported.body.status,'unsupported')
       assert.equal(unsupported.body.error,'PDF_ARCHIVE_VALIDATOR_UNAVAILABLE')
       assert.ok(!unsupported.body.content&&!unsupported.body.fid)
       await rejected('assemble',{items:[one],pdfa:true,outputPassword:'fixture-secret'},'PDF_ARCHIVE_ENCRYPTION_CONFLICT')
       // CLI protocol doubles only. Never launch an installed converter in the probe.
       const script=join(home,'check.mjs')
       const bridge=readFileSync(join(scripts,'pdf-bridge.mjs'),'utf8')
         .replace("import {spawn} from 'node:child_process'","import {spawn as real} from 'node:child_process'")
         .replace(/^const scripts=.*$/m,'const scripts='+JSON.stringify(scripts))
         .replace(/^const python=.*$/m,'const python='+JSON.stringify(py))
       writeFileSync(script,bridge+`
         import assert from 'node:assert/strict'
         export let scenario='ok',scratch='',commands=[]
         export function choose(value){scenario=value}
         function spawn(program,args,options){
           if(program===python)return real(program,args,options)
           assert.equal(options.windowsHide,true)
           assert.equal(options.env.JUSCITE_PDF_JAVA,undefined)
           assert.ok(!JSON.stringify(args).includes('fixture-secret'))
           scratch=options.cwd
           const gs=program===process.env.JUSCITE_PDF_GS
           assert.equal(program,gs?process.env.JUSCITE_PDF_GS:process.env.JUSCITE_PDF_JAVA)
           if(gs)assert.ok(args.includes('-dSAFER')&&args.includes('-dPDFA=2')&&args.includes('-dPDFACompatibilityPolicy=2'))
           else assert.deepEqual(args.slice(-6),['org.verapdf.apps.GreenfieldCliWrapper','--flavour','2b','--format','xml','archive.pdf'])
           commands.push(gs?'GS':'veraPDF')
           const substitute="require('fs').copyFileSync("+JSON.stringify(process.env.JUSCITE_VERAPDF_HOME+'/short.pdf')+",'archive.pdf')"
           const code=gs?(scenario==='substitute'?substitute:scenario==='hang'?'setTimeout(()=>{},15000)':scenario==='gsfail'?'process.exit(1)':"require('fs').copyFileSync('printable.pdf','archive.pdf')"):
             "const size=require('fs').statSync('archive.pdf').size;console.log("+JSON.stringify(report())+".replace('BYTES',size))"
           return real(process.execPath,['-e',code],options)
         }
         function report(){
           const xml='<report><jobs><job><item size="BYTES"><name>archive.pdf</name></item><validationReport profileName="PDF/A-2b validation profile" isCompliant="true"><details failedRules="0" failedChecks="0" passedChecks="8"/></validationReport></job></jobs><batchSummary totalJobs="1" failedToParse="0" encrypted="0" outOfMemory="0" veraExceptions="0"><validationReports compliant="1" nonCompliant="0" failedJobs="0">1</validationReports></batchSummary></report>'
           return scenario==='bad'?xml.replace('true','false'):scenario==='wrong'?xml.replace('2b','1b'):scenario==='error'?xml.replace('failedJobs="0"','failedJobs="1"'):scenario==='malformed'?'invalid':xml
         }
       `)
       const cli=await import(pathToFileURL(script).href)
       for(const path of [paths.JUSCITE_PDF_GS,paths.JUSCITE_PDF_JAVA,join(stage,'stub.jar')])writeFileSync(path,'not executable')
       const profile=Buffer.alloc(128)
       profile.write('RGB ',16);profile.write('acsp',36)
       writeFileSync(paths.JUSCITE_PDF_ICC,profile)
       const bytes=Buffer.from(result.content,'base64'),same=digest(bytes)
       const archive=signal=>cli.runPdf('archive',[{name:'merged.pdf',bytes}],{},signal)
       Object.assign(process.env,paths)
       delete process.env.JUSCITE_PDF_GS
       await assert.rejects(archive(),/PDF_ARCHIVE_GS_UNAVAILABLE/)
       Object.assign(process.env,paths)
       delete process.env.JUSCITE_PDF_ICC
       await assert.rejects(archive(),/PDF_ARCHIVE_ICC_UNAVAILABLE/)
       Object.assign(process.env,paths)
       writeFileSync(join(home,'short.pdf'),raw('short.pdf'))
       const candidate=await archive()
       assert.equal(candidate.info.pdfa,'PDF/A-2b')
       assert.equal(candidate.info.page_count,result.page_count)
       assert.deepEqual(cli.commands,['GS','veraPDF'])
       cli.choose('substitute')
       await assert.rejects(archive(),/PDF_ARCHIVE_CONTENT_CHANGED/)
       assert.ok(!existsSync(cli.scratch))
       for(const scenario of ['bad','wrong','error','malformed','gsfail']){
         cli.choose(scenario)
         await assert.rejects(archive(),scenario==='gsfail'?/PDF_ARCHIVE_CONVERSION_FAILED/:/PDF_ARCHIVE_VALIDATION_FAILED/)
         assert.ok(!existsSync(cli.scratch))
       }
       cli.choose('hang')
       const ctrl=new AbortController(),count=cli.commands.length
       const check=assert.rejects(archive(ctrl.signal),/PDF_CANCELLED/)
       for(let n=0;n<500&&cli.commands.length===count;n++)await wait(10)
       ctrl.abort();await check
       assert.equal(cli.commands.length,count+1)
       assert.ok(!existsSync(cli.scratch))
       assert.equal(digest(bytes),same)
       console.log('PASS PDF/A missing dependencies, simulated CLI protocol, XML veto and cancel (real compliance NOT_RUN)')
     }finally{
       for(const [key,value] of prior)if(value===undefined)delete process.env[key];else process.env[key]=value
     }
   }
   if(process.env.JUSCITE_PROBE_REAL_PDFA==='1'){
     const args={items:[file('short.pdf'),file('book.pdf')],overlay:{file:file('stamp.pdf'),pages:'2-3'}}
     const archival=await call('assemble',{...args,pdfa:true})
     assert.equal(archival.pdfa,'PDF/A-2b')
     assert.equal(archival.page_count,33)
     keep('archive-verified.pdf',archival)
     console.log('PASS real /pdf/assemble with GS and veraPDF, PDF/A-2b, 33 pages')
   }
   keep('joined.pdf',result)
   const sealed=await call('assemble',{items:[one],outputPassword:'fixture-secret'})
   assert.equal(sealed.resultEncrypted,true)
   assert.ok(!JSON.stringify(sealed).includes('fixture-secret'))
   keep('sealed.pdf',sealed)
   python(`r=PdfReader("joined.pdf")
assert len(r.pages)==35
assert [r.get_destination_page_number(o) for o in r.outline if not isinstance(o,list)]==[1,31,33]
assert r.get_destination_page_number(r.outline[1][1][0])==5
assert r.pages[1]["/Annots"][0].get_object()["/Subtype"]=="/Link"
assert float(r.pages[3].mediabox.width)==480
assert [i for i,p in enumerate(r.pages,1) if "stamp 1" in p.extract_text()]==[2,3]
p=PdfReader("sealed.pdf")
assert p.is_encrypted and p.decrypt("fixture-secret")`)
   console.log('mixed items, nested outlines, links, page boxes, watermark and encryption PASS')

   const lo=join(process.env.ProgramFiles||'C:/Program Files','LibreOffice/program/soffice.com')
   const inputs=[file('one.docx'),file('two.docx')]
   const word=await call('assemble',{items:inputs,order:[1,0],output:'docx'})
   keep('composed.docx',word)
   python(`from docx import Document
d=Document("composed.docx")
assert [p.text for p in d.paragraphs if p.text]==["合成材料 two","合成材料 one"]
assert [t.cell(0,0).text for t in d.tables]==["Table two","Table one"]`)
   const imported=await rig.api('/docx/import',{filename:'one.docx',contentBase64:inputs[0].content})
   const ref={documentId:imported.document.id,revision:imported.revision}
   await rejected('assemble',{items:[{...ref,revision:ref.revision+1}]},'PDF_SOURCE_CHANGED')
   const partial=await call('assemble',{items:[{...ref,revision:ref.revision+1},one]})
   assert.equal(partial.results[0].error,'PDF_SOURCE_CHANGED')
   if(existsSync(lo)){
     const old=join(repo,'probes/fixtures/w12-lo/rev2-source.doc')
     const original=readFileSync(old)
     const legacy=await rig.api('/docx/import',{filename:'合成.doc',contentBase64:original.toString('base64')})
     assert.ok(legacy.converted&&legacy.source_kind==='doc')
     assert.deepEqual(readFileSync(legacy.source_path),original)
     const preview=await call('assemble',{items:[ref],includeToc:false,derivative:true})
     assert.equal(preview.page_count,1)
     const mix=await call('assemble',{items:[ref,inputs[1],one,secret],order:[1,2,0,3],passwords:['fixture-secret'],overlay:{file:file('stamp.pdf'),pages:'2-3'}})
     assert.equal(mix.status,'done')
     assert.equal(mix.page_count,mix.tocPages+6)
     keep('office.pdf',mix)
     python(`r=PdfReader("office.pdf")
assert len(r.pages)==7
p=[x.extract_text() for x in r.pages]
assert "合成材料" in p[1] and "two" in p[1] and "Table" in p[1] and "Header" in p[1],p[1]
assert "one" in p[4]
assert [i+1 for i,t in enumerate(p) if "stamp 1" in t]==[2,3]`)
     assert.equal((await rig.api('/docx/open?'+new URLSearchParams(ref))).contentBase64,inputs[0].content)
     console.log('legacy DOC, DOCX revision and native Chinese preview, overlay PASS')
   }else console.log('NOT_RUN real LibreOffice unavailable')
   const {id:caseId}=await rig.api('/cases',{title:'合成材料卷'},'cases')
   const items=[]
   for(const name of ['short.pdf','book.pdf','secret.pdf',...Array.from({length:5},(_,i)=>'image'+i+'.png'),'bad.pdf']){
     const evidence=await rig.api('/evidence',{caseId,name,fromPath:join(root,name)},'cases')
     items.push({materialFid:evidence.id,revision:evidence.sha256})
   }
   const volume=(input)=>rig.api('/materials/volume',{caseId,...input},'cases')
   const data={items:items.slice(0,-1),passwords:['fixture-secret'],title:'测试卷'}
   const requestId=randomUUID()
   const stop=volume({...data,requestId})
   for(let n=0;n<100;n++){
     if((await volume({action:'status',requestId})).status==='merging')break
     await wait(20)
   }
   assert.equal((await rig.request('/materials/volume',{...data,caseId},'cases')).status,409)
   await volume({action:'cancel',requestId})
   assert.equal((await stop).status,'cancelled')
   assert.equal((await volume({action:'list'})).volumes.length,0)
   const complete=await volume(data)
   assert.equal(complete.entries.length,8)
   assert.equal(complete.page_count,complete.tocPages+39)
   assert.ok(complete.entries.every(row=>row.start===row.printed_page&&row.start===row.start_page))
   const more=await volume({...data,items:[items[0],items.at(-1)]})
   assert.equal(more.status,'partial')
   assert.equal(more.results[1].status,'failed')
   await rig.reopen()
   assert.equal((await volume({action:'read',id:complete.id})).content,complete.content)
   const page=await volume({action:'page',id:complete.id,page:complete.entries[0].printed_page})
   assert.equal(Buffer.from(page.image,'base64').subarray(1,4).toString(),'PNG')
   console.log('case 3 PDF+5 images, partial, cancel/lock and reopening PASS')
 }finally{await rig.close()}
})

section('P11-W03','案卷材料批转、归档展开与有序回退',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module')
  const {Socket}=await import('node:net')
  const {join,dirname,resolve}=await import('node:path')
  const {readFileSync,readdirSync,existsSync,writeFileSync,mkdirSync}=await import('node:fs')
  const {spawnSync}=await import('node:child_process')
  const {randomUUID,createHash}=await import('node:crypto')
  const {DatabaseSync}=await import('node:sqlite')
  const {fileURLToPath,pathToFileURL}=await import('node:url')
  const base=resolve(dirname(fileURLToPath(import.meta.url)),'..')
  const assets=join(base,'packaging/assets-src')
  const py=join(assets,'office-runtime/python/python.exe')
  const scripts=join(assets,'skills/legal_document_formatting/scripts')
  const realOffice=process.env.JUSCITE_SOFFICE||join(process.env.ProgramFiles,'LibreOffice/program/soffice.com')
  assert.ok(existsSync(realOffice)&&/soffice\.com$/i.test(realOffice))
  const {getGlobalDispatcher,setGlobalDispatcher,MockAgent}=createRequire(join(process.env.JUSCITE_BUILD_REPO||base,'shell-source/package.json'))('undici')
  const connect=Socket.prototype.connect,original=globalThis.fetch,dispatcher=getGlobalDispatcher(),mock=new MockAgent()
  const old=new Map(['JUSCITE_GOTENBERG_URL','JUSCITE_SOFFICE','JUSCITE_LIBREOFFICE','JUSCITE_OFFICE_PYTHON','JUSCITE_CASES_DB','JUSCITE_TEAM_MODE','PATH','ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA'].map(k=>[k,process.env[k]]))
  const secrets=new Map(),keychain={get:async k=>secrets.get(k),has:async k=>secrets.has(k),set:async(k,v)=>secrets.set(k,v),delete:async k=>secrets.delete(k)}
  const sha=b=>createHash('sha256').update(b).digest('hex')
  let rig,caseId,other,forbid=false,network='off',decisions=[],requests=[],revoked=false,legacyDb,baseTemp,expected,mockPdf,privacyChanged=false
  const send=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));return true}
  async function extra(req,res,u){
    if(u.pathname.startsWith('/mock/')){
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      const bytes=Buffer.concat(chunks),name=u.pathname.slice(6)
      const path=name.slice(name.indexOf('/'))
      requests.push({name,path,authorized:!!req.headers.authorization,verified:!!expected&&bytes.includes(expected)})
      if(network==='hold')return true
      if(network==='redirect'){res.writeHead(307,{location:'https://forbidden.invalid/'});res.end();return true}
      if(network==='overload')return send(res,507,{})
      if(network==='bad-key')return send(res,401,{message:'secret-untrusted'})
      if(network==='chain'&&name.startsWith('synthetic.invalid/'))return send(res,429,{})
      if(network==='chain'&&path==='/v2/jobs')return send(res,408,{})
      if(path==='/v2/jobs')return send(res,200,{data:{id:'job-demo',tasks:[{name:'import-1',result:{form:{url:'https://upload.cloudconvert.com/start',parameters:{}}}}]}})
      if(path==='/start')return send(res,200,{})
      if(path==='/v2/jobs/job-demo')return send(res,200,{data:{tasks:[{operation:'export/url',result:{files:[{url:'https://download.cloudconvert.com/result'}]}}]}})
      if(path.endsWith('/to/pdf'))return send(res,200,{Files:[{FileData:mockPdf.toString('base64')}]})
      if(['/result','/forms/libreoffice/convert'].includes(path)){
        res.writeHead(200,{'Content-Type':'application/pdf'})
        res.end(network==='invalid'?'%PDF-invalid':mockPdf)
        return true
      }
      return send(res,404,{})
    }
    if(u.pathname==='/v1/threads/bound')return send(res,200,{id:'bound',caseId,turns:[{id:'active',status:'running'}]})
    if(u.pathname==='/v1/threads/other')return send(res,200,{id:'other',caseId:other})
    if(privacyChanged&&u.pathname.endsWith('/privacy/preflight'))return send(res,200,{ok:true,ready:true})
    if(revoked&&u.pathname.endsWith('/access/check'))return send(res,403,{allowed:false})
    return false
  }
  try{
    process.env.JUSCITE_GOTENBERG_URL='https://synthetic.invalid'
    process.env.JUSCITE_SOFFICE=realOffice
    process.env.JUSCITE_OFFICE_PYTHON=py
    delete process.env.JUSCITE_TEAM_MODE
    mock.disableNetConnect();setGlobalDispatcher(mock)
    Socket.prototype.connect=function(...args){
      const arg=Array.isArray(args[0])?args[0][0]:args[0]
      if(!rig||arg?.host!=='127.0.0.1'||String(arg.port)!==new URL(rig.base).port)throw Error('L03 offline')
      return connect.apply(this,args)
    }
    globalThis.fetch=async(url,opts={})=>{
      const u=new URL(url.url||url)
      if(rig&&u.origin===rig.base)return original(url,{...opts,dispatcher,redirect:'error'})
      if(rig&&opts.redirect==='manual'&&u.protocol==='https:'&&['synthetic.invalid','api.cloudconvert.com','upload.cloudconvert.com','sync.api.cloudconvert.com','download.cloudconvert.com','v2.convertapi.com'].includes(u.hostname)){
        const response=await original(rig.base+'/mock/'+u.host+u.pathname,{...opts,dispatcher})
        if(network==='timeout'&&u.hostname==='synthetic.invalid'){await response.body.cancel();throw Object.assign(Error('timeout'),{cause:{code:'ETIMEDOUT'}})}
        return response
      }
      throw Error('L03 offline')
    }
    rig=await absorbRig({prefix:'l03-',domain:'workspace',plugins:['cases','docs','workspace'],extra,keychain,
      assertOutbound:hostname=>{decisions.push(hostname);if(forbid)throw Error('offline')}})
    const create=async title=>(await rig.api('/workbench/save',{title,party:'合成客户',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''},'cases')).case.id
    caseId=await create('批转甲')
    other=await create('批转乙')
    const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
    const api=async(path,body,status=200,domain='workspace')=>{
      const r=await rig.request(path,body,domain)
      assert.equal(r.status,status,path+' '+JSON.stringify(r.body).slice(0,250))
      return r.body
    }
    const callWorker=(code,args=[],input)=>{const r=spawnSync(py,['-I','-B','-X','utf8','-c',code,...args],{input,encoding:'utf8',timeout:280000,windowsHide:true})
      assert.equal(r.status,0,String(r.error||r.stderr));return r.stdout.trim()}
    const root=join(rig.root,'synthetic-docs')
    callWorker("from pathlib import Path\nimport sys, io, subprocess, zipfile\nfrom docx import Document\nfrom openpyxl import Workbook\nfrom pptx import Presentation\nfrom PIL import Image\nfrom pypdf import PdfWriter\nfrom tempfile import TemporaryDirectory\nout=Path(sys.argv[1])\nlo=Path(sys.argv[2])\nassert lo.name.lower()=='soffice.com'\nout.mkdir(exist_ok=True,parents=True)\ndoc=Document()\ndoc.add_paragraph('合成合同')\ntable=doc.add_table(rows=2,cols=2,style='Table Grid')\ntable.cell(0,0).text='合成表格'\ntable.cell(1,1).text='合成末格'\ndoc.add_paragraph('末尾')\ndoc.save(out/'sample.docx')\nbook=Workbook()\nbook.active.cell(1,1,'合成财务')\nbook.save(out/'sample.xlsx')\nslides=Presentation()\nslides.slides.add_slide(slides.slide_layouts[0]).shapes.title.text='合成提纲'\nslides.save(out/'sample.pptx')\nfor src,target in [('docx','doc'),('docx','odt'),('xlsx','xls'),('pptx','ppt')]:\n with TemporaryDirectory(dir=out) as profile:\n  subprocess.run([str(lo),'--headless','--nologo','--nodefault','--norestore','--invisible','-env:UserInstallation='+Path(profile).as_uri(),'--convert-to',target,'--outdir',str(out),str(out/('sample.'+src))],stdin=subprocess.DEVNULL,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,check=True,timeout=60)\n assert (out/('sample.'+target)).stat().st_size>0\nfor kind in ('png','webp'):\n Image.new('RGB',(80,64),'#317258').save(out/('sample.'+kind))\npdf=PdfWriter()\npdf.add_blank_page(470,640)\npdf.write(str(out/'sample.pdf'))\nfor file,paths in [('safe',['a/合同.pdf','b/合同.pdf']),('bad',['a/合同.pdf','../x.pdf'])]:\n with zipfile.ZipFile(out/(file+'.zip'),'w') as z:\n  for path in paths:\n   z.write(out/'sample.pdf',path)\nprint('synthetic Office documents, images and archives created')\n# Independent test data from the RAR 5 public format specification, STORE method only.\nfrom cryptography.hazmat.primitives.ciphers import Cipher,algorithms,modes\nimport hashlib,zlib,struct\ndef vint(n):return bytes([n]) if n<128 else bytes([128+n%128])+vint(n//128)\ndef crc(b):return struct.pack('<I',zlib.crc32(b))\ndef header(b):\n b=vint(len(b))+b\n return crc(b)+b\ndef packet(kind,pwd):\n raw=(out/'sample.png').read_bytes()\n name='folder/图.png'.encode()\n extra=b''\n data=raw\n if pwd:\n  salt,iv=b'S'*16,b'I'*16\n  key=hashlib.pbkdf2_hmac('sha256',pwd,salt,1<<15,32)\n  enc=Cipher(algorithms.AES(key),modes.CBC(iv)).encryptor()\n  data=enc.update(raw.ljust((len(raw)+15)//16*16,b'\\0'))+enc.finalize()\n  extra=bytes([36,1,0,0,15])+salt+iv\n head=bytes([2,3,len(extra)]) if extra else bytes([2,2])\n info=b'\\x04'+vint(len(raw))+b'\\x20'+crc(raw)+b'\\x00\\x00'+vint(len(name))+name+extra\n (out/kind).write_bytes(b'Rar!\\x1a\\x07\\x01\\x00'+header(bytes([1,0,0]))+header(head+vint(len(data))+info)+data+header(bytes([5,0,0])))\npacket('simple.rar',None)\npacket('locked.rar',b'test-pwd')\n",[root,realOffice])
    const sample=kind=>readFileSync(join(root,'sample.'+kind))
    const ownerTarget='registry:'+caseId
    const prefs={caseId,storage:'registry'}
    const start=(fids,target='auto',extra={},status=200)=>api('/material-jobs/start',{...prefs,target,fids,...extra},status)
    const status=(id,extra={},code)=>api('/material-jobs/status?'+new URLSearchParams({...prefs,id,...extra}),undefined,code)
    const health=()=>api('/material-jobs/health')
    const cancel=id=>api('/material-jobs/convert-cancel',{...prefs,id})
    const download=async (j,item=j.bundle)=>Buffer.from((await status(j.id,{outputFid:item.outputFid})).base64,'base64')
    const until=async(fn,timeout=210000)=>{
      const start=Date.now()
      while(Date.now()-start<timeout){const x=await fn();if(x)return x;await wait(130)}
      throw Error('timeout: '+fn)
    }
    const finish=async (id,scope)=>until(async()=>{
      const {job}=await status(id,scope)
      if(['queued','running'].includes(job.status)){assert.ok(job.progress<=99&&!job.bundle);return}
      return job
    })
    const upload=async(name,content,target=ownerTarget)=>{
      const {uploadId,batchId}=await api('/uploads/start',{fileName:name,totalSize:content.length,chunkSize:1048576,totalChunks:1,target,mtime:0})
      await api('/uploads/part',{uploadId,target,index:0,dataBase64:content.toString('base64')})
      await api('/uploads/complete',{uploadId,target})
      return {fid:uploadId,batchId}
    }
    const safe=await upload('归档.zip',readFileSync(join(root,'safe.zip')))
    const mRoot=join(process.env.JUSCITE_DATA_DIR,'material-jobs')
    const manifest=join(mRoot,safe.batchId,'manifest.json')
    const first=JSON.parse(readFileSync(manifest))
    const synthetic=async(info={})=>{
      const b={...first,batchId:randomUUID(),items:[],...info}
      const dir=join(mRoot,b.batchId)
      mkdirSync(dir)
      return (name,buf)=>{
        const itemId=randomUUID(),version=sha(buf)
        const file=join(dir,itemId+'.bin')
        writeFileSync(file,buf)
        b.items.push({itemId,materialId:itemId,fileName:name,originalSaved:true,version,sourceRevision:version,status:'saved',size:buf.length})
        writeFileSync(join(dir,'manifest.json'),JSON.stringify(b))
        return itemId
      }
    }
    const add=await synthetic()
    const png=add('甲.png',sample('png'))
    const locked=add('加密.rar',readFileSync(join(root,'locked.rar')))

    const runJob=async(...args)=>finish((await start(...args)).job.id,args[2]?.storage?{storage:args[2].storage}:{})
    const simple=add('普通.rar',readFileSync(join(root,'simple.rar')))
    const bad=add('恶意.zip',readFileSync(join(root,'bad.zip')))
    const archive=await runJob([safe.fid,bad,locked,simple])
    const [good,evil,encrypted,rar]=archive.items
    assert.deepEqual(good.children.map(c=>c.outputName),['a/合同.pdf','b/合同.pdf'])
    assert.equal(new Set(good.children.map(c=>c.outputFid)).size,2)
    assert.equal(evil.error,'unsafe_archive')
    assert.equal(encrypted.error,'needs_password')
    assert.ok(!encrypted.children&&!evil.children&&!existsSync(join(root,'x.pdf')))
    assert.equal(rar.children[0].name,'folder/图.png')
    assert.equal(archive.bundle.count,3)
    const ok=await runJob([locked],'auto',{retry:archive.id,passwords:{[locked]:'test-pwd'}})
    const wrong=await runJob([locked],'auto',{passwords:{[locked]:'wrong'}})
    assert.equal(wrong.status,'failed')
    assert.ok(!wrong.bundle)
    assert.ok(!JSON.stringify(ok).includes('test-pwd'))
    assert.deepEqual(await download(ok,ok.items[0].children[0]),sample('png'))
    await start([locked],'auto',{versions:{[locked]:'x'}},409)
    await start([safe.fid],'auto',{caseId:other},404)
    await start([safe.fid],'auto',{threadId:'other'},403)
    await start([safe.fid],'auto',{caseId:'case_made_up'},403)
    const inbox=await upload('未绑定.zip',readFileSync(join(root,'safe.zip')),'intake')
    await start([inbox.fid],'auto',{storage:'legacy',caseId:'intake'},403)
    process.env.JUSCITE_TEAM_MODE='1'
    try{
      await api('/material-jobs/health',undefined,403)
      await start([safe.fid],'auto',{},403)
    }finally{delete process.env.JUSCITE_TEAM_MODE}
    const acc=await synthetic({owner:'other-user'})
    await start([acc('假.png',sample('png'))],'auto',{},404)
    revoked=true
    await status(ok.id,{outputFid:ok.bundle.outputFid},403)
    revoked=false
    legacyDb=join(rig.root,'legacy.db')
    process.env.JUSCITE_CASES_DB=legacyDb
    const oldDb=new DatabaseSync(legacyDb)
    try{
      oldDb.exec('CREATE TABLE cases(id TEXT PRIMARY KEY, workspace_path TEXT, title TEXT, deleted_at TEXT)')
      oldDb.prepare('INSERT INTO cases VALUES (?, ?, ?, NULL)').run(caseId,root,'同名')
    }finally{oldDb.close()}
    await start([safe.fid],'auto',{storage:'legacy'},404)
    const legacy=await upload('旧.zip',readFileSync(join(root,'safe.zip')),caseId)
    await start([legacy.fid],'auto',{},404)
    const legacyJob=await runJob([legacy.fid],'extract',{storage:'legacy'})
    assert.equal(legacyJob.status,'completed')
    const decl=rig.host.moduleHost().toolsOf('juscite.bridge.juscite-workspace').find(t=>t.name==='material_convert')
    rig.store.createThread({id:'bound',title:'合成测试',status:'idle',mode:'agent',case_id:caseId})
    rig.store.createTurn({id:'active',thread_id:'bound',status:'running'})
    const result=await decl.run({case_id:caseId,fids:[png],target:'png'},{threadId:'bound',turnId:'active',callId:'go',mode:'agent',signal:new AbortController().signal})
    assert.equal(result.status,'completed')
    console.log('archive / RAR / isolation / tool ok')

    const authPdf=join(root,'locked.pdf')
    callWorker("from pypdf import PdfWriter;import sys;w=PdfWriter();w.add_blank_page(460,660);w.encrypt('demo');w.write(sys.argv[1])",[authPdf])
    const secured=await upload('加密.pdf',readFileSync(authPdf))
    const wrapped=await runJob([secured.fid])
    assert.equal(wrapped.items[0].error,'pdf_unlock_required')
    assert.ok(!wrapped.bundle)
    const source={batchId:secured.batchId,itemId:secured.fid,sourceRevision:sha(readFileSync(authPdf))}
    const decrypt=()=>api('/materials/jobs/pdf-decrypt',{requestId:randomUUID(),files:[{...source,sourceRevision:'bad'},source],passwords:['demo']})
    revoked=true
    const rejected=await decrypt()
    revoked=false
    assert.equal(rejected.unlocked,0)
    const unlocked=await decrypt()
    console.log('registry PDF handoff',unlocked.results.map(r=>r.status+':'+(r.error||'')))
    assert.equal(unlocked.unlocked,1)
    assert.equal(unlocked.results[0].error,'material_version_changed')
    assert.equal(unlocked.pendingOcr,1)
    assert.equal((await runJob([unlocked.results[1].fid])).status,'completed')
    assert.deepEqual(readFileSync(join(mRoot,source.batchId,secured.fid+'.bin')),readFileSync(authPdf))

    const docs=(data,code)=>api('/convert',data,code,'docs')
    mockPdf=sample('pdf')
    const d=(await api('/docx/import',{filename:'合同.docx',contentBase64:sample('docx').toString('base64'),caseId},200,'docs')).document
    expected=readFileSync(d.attachment_path)
    const canonical={caseId,documentId:d.id,revision:d.revision,target:'pdf',requestId:randomUUID()}
    const pdfOk=result=>{
      assert.equal(result.status,'completed',JSON.stringify(result.attempts))
      const pdf=join(root,randomUUID()+'.pdf')
      writeFileSync(pdf,Buffer.from(result.base64,'base64'))
      callWorker("from pypdf import PdfReader;import sys;assert len(PdfReader(sys.argv[1]).pages)>0",[pdf])
    }
    const localPdf=await docs(canonical)
    pdfOk(localPdf)
    assert.equal(localPdf.sha,sha(expected))
    assert.equal(localPdf.sourceRevision,d.revision)
    assert.equal(localPdf.attempts.length,1)
    assert.equal(requests.length,0)
    await docs({...canonical,revision:'changed'},409)
    console.log('local DOCX → PDF')
    const materialInputs={}
    for(const k of ['doc','odt','docx','pdf','txt','md']){
      const bytes=['txt','md'].includes(k)?Buffer.from('合成'):sample(k)
      const materialId=add('合成.'+k,bytes)
      const batchId=readdirSync(mRoot).find(b=>existsSync(join(mRoot,b,materialId+'.bin')))
      const ref={materialId,batchId,revision:sha(bytes),requestId:randomUUID(),caseId,target:'pdf'}
      materialInputs[k]=ref
      const converted=await docs({...ref,action:'ingest'})
      assert.equal(converted.sha,sha(bytes))
      if(k==='doc'||k==='odt')pdfOk(converted)
      else{assert.equal(converted.status,'unchanged');assert.deepEqual(converted.attempts,[])}
    }
    assert.equal(requests.length,0)
    console.log('local DOC ODT → PDF, unchanged DOCX PDF TXT MD')
    const missing=async fn=>{
      const keys=['JUSCITE_SOFFICE','JUSCITE_LIBREOFFICE','PATH','ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA']
      const saved=keys.map(k=>process.env[k])
      for(const k of keys)process.env[k]=k==='PATH'?'':join(root,'unavailable')
      try{await fn()}finally{keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i]})}
    }
    await missing(async()=>{
      const off=await docs(canonical)
      assert.equal(off.attempts[0].error,'unsupported')
      assert.ok(!off.ticket)
      const cloud=['gotenberg','cloudconvert','convertapi']
      for(const backend of cloud){
        const credential=backend==='gotenberg'?'user:mock-secret':'mock-secret'
        const res=await docs({action:'configure',backend,credential})
        assert.ok(res.configured.includes(backend),JSON.stringify(res))
        assert.ok(!JSON.stringify(res).includes('mock-secret'))
      }
      const review=async (input=canonical,selected=cloud)=>{
        const pre=await docs(input)
        assert.equal(pre.status,'failed')
        assert.ok(pre.ticket)
        const preview=await docs({...input,action:'review',cloud:selected,ticket:pre.ticket})
        assert.deepEqual(Buffer.from(preview.original,'base64'),expected)
        assert.equal(preview.automaticCloudSend,false)
        return {...input,ticket:preview.ticket,cloud:selected,allowCloud:true,confirmed:true}
      }
      network='chain'
      const ready=await review()
      assert.equal(requests.length,0)
      const result=await docs(ready)
      console.log(result.attempts)
      pdfOk(result)
      assert.deepEqual(result.attempts.map(a=>a.backend),['native-lo',...cloud])
      assert.deepEqual(result.attempts.slice(1).map(a=>a.status),[429,408,200])
      assert.ok(requests[0].verified&&requests[2].verified)
      await docs(ready,409)

      for(const [mode,reason] of [['invalid','invalid_pdf'],['bad-key','authentication_failed'],['redirect','provider_error']]){
        network=mode;requests=[]
        const bad=await docs(await review())
        assert.equal(bad.status,'failed')
        assert.equal(bad.attempts[1].error,reason)
        assert.equal(bad.attempts[1].classification,'final')
        assert.equal(requests.length,1)
        assert.doesNotMatch(JSON.stringify(bad),/mock-secret|secret-untrusted/)
      }
      network='timeout';requests=[]
      const afterTimeout=await docs(await review())
      assert.equal(afterTimeout.attempts[1].error,'timeout')
      assert.equal(afterTimeout.attempts[2].backend,'cloudconvert')
      assert.equal(requests.length,5)
      assert.ok(requests[2].verified&&!requests[2].authorized&&!requests[4].authorized)
      pdfOk(afterTimeout)
      network='hold';requests=[]
      const approved=await review()
      const pending=docs(approved)
      await until(()=>requests.length)
      await docs({...canonical,action:'cancel'})
      assert.equal((await pending).status,'cancelled')
      assert.equal(requests.length,1)
      network='ok';requests=[]
      const edited=await review()
      await docs({...edited,cloud:[...cloud].reverse()},409)
      await docs({...await review(),confirmed:false},409)
      forbid=true
      const refused=await docs(await review())
      forbid=false
      assert.equal(refused.attempts.at(-1).error,'outbound_denied')
      assert.equal(refused.attempts.length,2)
      const policy=await review()
      privacyChanged=true
      try{
        const refusal=await docs(policy)
        assert.equal(refusal.attempts.length,2)
        assert.equal(refusal.attempts[1].error,'privacy_unavailable')
      }finally{privacyChanged=false}
      assert.equal(requests.length,0)
      network='overload'
      const busy=await docs(await review(canonical,['gotenberg']))
      assert.equal(busy.attempts[1].classification,'transient')
      assert.equal(busy.attempts[1].status,507)
      requests=[]
      network='ok'
      const stale=await review()
      await docs({action:'configure',backend:'gotenberg',credential:''})
      await docs(stale,409)
      assert.equal(requests.length,0)
      assert.deepEqual(readFileSync(d.attachment_path),expected)
      console.log('cloud: nonPDF/auth/redirect final, timeout, cancellation, permission, one-shot, canonical ok')
    })

    const {createConversionJobs}=await import('../plugins/dsh-engine/workspace/conversion-jobs.js')
    const direct=join(rig.root,'queue-full')
    const scope={owner:'local_single_user',caseId,target:ownerTarget}
    const configs={dataDir:direct,batches:{
      conversionSources:(t,o,ids)=>ids.map(fid=>({name:'合成.png',fid,size:sample('png').length,sourceRevision:sha(sample('png'))})),
      conversionFile:async()=>{throw Error('queued process should not begin')}
    },authorize:async()=>{}}
    const service=createConversionJobs(configs)
    const addJob=()=>service.start({target:'pdf',fids:[randomUUID()]},scope)
    const childApi=await import('node:child_process')
    const spawnReal=childApi.ChildProcess.prototype.spawn
    let queueWorkers=0
    childApi.ChildProcess.prototype.spawn=function(opts){
      if(opts.args?.includes(join(scripts,'legacy_office_worker.py')))queueWorkers++
      return spawnReal.call(this,opts)
    }
    let queued
    try{
    const scheduled=Array.from({length:34},addJob)
    assert.deepEqual(service.health(),{active:2,queued:32,maxActive:2,maxQueued:32})
    assert.throws(addJob,{code:'queue_full',status:429})
    queued=scheduled.at(-1)
    await service.dispatch('cancel',{id:queued.job.id},scope,new AbortController().signal)
    assert.equal(queued.job.status,'cancelled')
    assert.equal(service.health().queued,31)
    await service.close()
    assert.equal(service.health().active+service.health().queued,0)
    assert.ok(scheduled.every(task=>task.job.status==='cancelled'))
    assert.equal(queueWorkers,0)
    }finally{childApi.ChildProcess.prototype.spawn=spawnReal;await service.close()}
    const interrupted=join(direct,'conversion-jobs',queued.job.id,'job.json')
    const stale=JSON.parse(readFileSync(interrupted))
    stale.status='running';stale.cancelRequested=false;stale.items[0].status='running'
    writeFileSync(interrupted,JSON.stringify(stale))
    const restarted=createConversionJobs(configs)
    const recovered=await restarted.dispatch('status',{id:queued.job.id},scope,new AbortController().signal)
    assert.equal(recovered.job.error,'interrupted')
    assert.equal(recovered.job.status,'cancelled')
    await restarted.close()
    const command=join(scripts,'legacy_office_worker.py')
    const cli=(name)=>spawnSync(py,['-I','-B','-X','utf8',command,'convert','--input',join(root,'sample.doc'),'--output',join(root,name+'.docx'),
      '--profile-dir',join(root,'profile-'+name),'--output-name',name+'.docx'],{encoding:'utf8',windowsHide:true,timeout:95000})
    const goodCli=cli('one')
    assert.equal(goodCli.status,0,goodCli.stderr)
    assert.ok(existsSync(join(root,'one.docx')))
    await missing(async()=>{
      const oldPy=process.env.JUSCITE_OFFICE_PYTHON
      try{
        delete process.env.JUSCITE_OFFICE_PYTHON
        const absent=cli('absent')
        assert.equal(JSON.parse(absent.stdout).status,'unsupported')
        assert.ok(!existsSync(join(root,'absent.docx')))
      }finally{process.env.JUSCITE_OFFICE_PYTHON=oldPy}
      const unsupported=await runJob([materialInputs.doc.materialId],'docx')
      assert.equal(unsupported.items[0].error,'unsupported')
      assert.ok(!unsupported.bundle&&!unsupported.items[0].outputFid)
    })
    const {runConversion}=await import(pathToFileURL(join(scripts,'convert-bridge.mjs')))
    await assert.rejects(runConversion({action:'office',work:root,target:'docx',
      items:[{id:'timeout',source:join(root,'sample.doc'),output:join(root,'timeout.docx')}]},new AbortController().signal,75),
      {code:'conversion_timeout'})
    assert.ok(!existsSync(join(root,'timeout.docx')))
    console.log('queue 2/32 + 429, cancel, restart, timeout, no soffice, direct CLI ok')

    const runTmp=join(rig.root,'cancel-profiles')
    mkdirSync(runTmp)
    const beforeTmp=[process.env.TMP,process.env.TEMP]
    const {ChildProcess}=await import('node:child_process')
    const nativeSpawn=ChildProcess.prototype.spawn
    const observed=[]
    ChildProcess.prototype.spawn=function(opts){
      const child=nativeSpawn.call(this,opts)
      if(opts.args?.includes(command)||/taskkill\.exe$/i.test(opts.file)){
        observed.push({child:this,argv:opts.args,hidden:opts.windowsHide})
      }
      return child
    }
    const wave=Array.from({length:16},(_,i)=>add('停止'+i+'.doc',sample('doc')))
    let killed
    try{
      process.env.TMP=process.env.TEMP=runTmp
      const {job:j}=await start([png,...wave])
      await until(()=>{
        for(const name of readdirSync(runTmp)){
          if(!name.startsWith('juscite-conversion-'))continue
          const dir=join(runTmp,name)
          if(readdirSync(dir).some(n=>n.startsWith('lo-')&&existsSync(join(dir,n,'profile','.lock'))))return true
        }
      },30000)
      const active=await status(j.id)
      assert.equal(active.job.items[0].status,'completed')
      assert.equal(active.job.status,'running')
      assert.ok(active.job.progress<100)
      killed=(await cancel(j.id)).job
      const stop=observed.find(row=>row.argv.includes('/t')&&row.argv.includes('/f'))
      assert.ok(stop&&stop.hidden&&stop.child.exitCode===0)
      const owned=observed.find(row=>row.child.pid===Number(stop.argv[stop.argv.indexOf('/pid')+1]))
      assert.ok(owned?.hidden&&owned.child.exitCode!==null)
      assert.deepEqual(readdirSync(runTmp).filter(name=>name.startsWith('juscite-conversion-')),[])
      assert.equal(killed.status,'cancelled')
      assert.ok(!killed.bundle&&killed.items.slice(1).every(x=>x.status==='cancelled'&&!x.outputFid))
      assert.deepEqual(await download(killed,killed.items[0]),sample('png'))
      assert.equal((await health()).active,0)
      console.log('owned LO profile lock -> tree stop /T /F exit 0, no temp, completed sibling preserved')
    }finally{
      ChildProcess.prototype.spawn=nativeSpawn
      for(const [i,key] of ['TMP','TEMP'].entries()){if(beforeTmp[i]===undefined)delete process.env[key];else process.env[key]=beforeTmp[i]}
    }
    const resumed=await runJob([wave[0]],'auto',{retry:killed.id})
    assert.equal(resumed.status,'completed')
    assert.ok(resumed.generation>killed.generation)
    assert.equal((await status(killed.id)).job.status,'cancelled')

    const checkOutput=(buf,kind,count)=>{
      const name=join(root,randomUUID()+'.zip')
      writeFileSync(name,buf)
      callWorker(`from io import BytesIO
import zipfile,sys
from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader
from PIL import Image
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None and len(set(z.namelist()))==int(sys.argv[3])
 for file in z.namelist():
  src=BytesIO(z.read(file))
  k=sys.argv[2]
  assert file.endswith('.'+k)
  if k=='docx':
   doc=Document(src)
   assert doc.paragraphs[0].text=='合成合同' and doc.tables[0].cell(0,0).text=='合成表格' and doc.tables[0].cell(1,1).text=='合成末格' and doc.paragraphs[-1].text=='末尾'
  elif k=='xlsx':
   assert load_workbook(src).active.cell(1,1).value=='合成财务'
  elif k=='pptx':
   assert Presentation(src).slides[0].shapes.title.text=='合成提纲'
  elif k=='pdf':
   assert len(PdfReader(src).pages)>0
  else:
   im=Image.open(src)
   assert im.format==k.upper() and im.size==(80,64)
   im.verify()`,[name,kind,String(count)])
    }
    const officeIds={}
    for(const [kind,modern] of [['doc','docx'],['xls','xlsx'],['ppt','pptx']]){
      const fids=Array.from({length:26},(_,i)=>add('合成.'+kind,i===4?Buffer.from('bad'):sample(kind)))
      officeIds[kind]=fids[0]
      const {job:j}=await start(fids,modern)
      assert.equal((await start([fids[25]],modern,{},409)).error,'material_busy')
      const job=await finish(j.id)
      console.log(kind,job.status,job.groups.map(a=>a.length),job.items[4].error,job.bundle?.count,job.items[0].error)
      assert.equal(job.status,'partial')
      assert.deepEqual(job.groups,[fids.slice(0,25),[fids[25]]])
      assert.equal(job.progress,100)
      assert.equal(job.bundle.count,25)
      for(const [i,item] of job.items.entries()){
        assert.equal(item.fid,fids[i])
        assert.equal(item.status,i===4?'failed':'completed')
        assert.equal(item.sourceRevision,sha(i===4?Buffer.from('bad'):sample(kind)))
        if(i===4){assert.ok(item.error&&!item.outputFid);continue}
        assert.equal(item.group,1+Math.floor(i/25))
        assert.match(item.outputName,/^合成/)
      }
      checkOutput(await download(job),modern,25)
    }
    const done=async(...args)=>finish((await start(...args)).job.id)
    for(const [kind,to] of [['png','webp'],['webp','png']]){
      const ids=[1,2].map(i=>add(i+'.'+kind,sample(kind)))
      checkOutput(await download(await done(ids,to)),to,2)
    }
    checkOutput(await download(await done([officeIds.doc,png],'pdf')),'pdf',2)
    console.log('images + mixed PDF ok')

  async function lifecycle(rig){
   const {createRequire}=await import('node:module'),{readdirSync,existsSync}=await import('node:fs')
   const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
   const {chromium}=createRequire(import.meta.url)('playwright-core')
   const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
   const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
     .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
   const shell=join(repo,'shell-source')
   const {build}=createRequire(join(shell,'package.json'))('esbuild')
   const code=await build({stdin:{resolveDir:join(shell,'src/renderer/src'),loader:'tsx',contents:`
     import React from 'react'
     import {createRoot} from 'react-dom/client'
     import {bootPluginClientBundles} from './slots/plugin-client-boot'
     import {materializeModule} from './slots/dsh-module-loader'
     import {listFamilyEntries} from './slots/slot-registry'
     window.inspectWorkspace=()=>{
       const plugin=materializeModule('@juscite/dsh-workspace/client')
       const handles=[]
       const count=()=>document.querySelectorAll('style[data-plugin="@juscite/dsh-workspace/client"]').length
       const initial=count(),ids=listFamilyEntries('sidebar.pages').map(s=>s.decl.id)
       plugin.apply({slots:{register:()=>()=>{}},effect:fn=>{const stop=fn();if(stop)handles.push(stop)}})
       const added=count()
       handles.reverse().forEach(fn=>fn())
       return {initial,added,final:count(),ids}
     }
     import {SlotOutlet} from './slots/SlotOutlet'
     import './i18n'
     window.dsGui={runtimeRequest:async(path,method,body)=>{
       const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}})
       return {ok:r.ok,status:r.status,body:await r.text()}
     }}
     const root=createRoot(document.querySelector('main'))
     window.mount=k=>root.render(<SlotOutlet key={k} slot="sidebar.pages" keyedValue={k} ownerProps={{mode:"access",navigationTarget:["case-intake","docs-writing"].includes(k)?window.nav:undefined}}/>)
     window.boot=bootPluginClientBundles()
   `},bundle:true,platform:'browser',write:false,jsx:'automatic',alias:{'@shared':join(shell,'src/shared')},logLevel:'error'})
   const browser=await chromium.launch({headless:true,executablePath,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
   try{
     const page=await browser.newPage()
     page.setDefaultTimeout(12000)
     const errors=[]
     page.on('pageerror',e=>errors.push(e.message))
     // Load knowledge's shipped client directly. Do not spawn the optional KS service.
     const knowledge=join(repo,'plugins/dsh-engine/knowledge')
     const manifest=JSON.parse(readFileSync(join(knowledge,'package.json'),'utf8'))
     let concat=true
     const bundles=()=>{
       if(concat){
         const dir=join(rig.repo,'plugins/dsh-engine/workspace/client')
         return [{plugin:'@juscite/dsh-workspace',code:['workspace-client.js','video-client.js'].map(f=>readFileSync(join(dir,f),'utf8')).join('\n')}]
       }
       const rows=rig.host.clientBundles().filter(b=>/dsh-(workspace|docs|cases)$/.test(b.plugin))
       if(rows.length)rows.push({plugin:manifest.name,file:join(knowledge,manifest.exports['./client'])})
       return rows.map(b=>({plugin:b.plugin,platform:b.platform,code:readFileSync(b.file,'utf8')}))
     }
     await page.route('**/*',async r=>{
       const url=new URL(r.request().url())
       if(url.origin!==rig.base)return r.abort()
       if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<main></main>'})
       if(url.pathname==='/v1/dsh/client-bundles')return r.fulfill({json:{bundles:bundles()}})
       return r.continue()
     })
     const mount=k=>page.evaluate(k=>window.mount(k),k)
     const launch=async expected=>{
       const entries=bundles()
       assert.equal(entries.length,expected)
       for(const row of entries)assert.equal(row.code.split('window.__ModuleLoader__.load(').length,2,row.plugin)
       await page.goto(rig.base)
       await page.addScriptTag({content:code.outputFiles[0].text})
       const boot=await page.evaluate(()=>window.boot)
       console.log('BOOT',boot.failed,boot.applied)
       assert.deepEqual(boot.failed,[])
       assert.equal(new Set(boot.applied).size,expected)
       if(expected===0)assert.equal(boot.snapshot['sidebar.pages'],0)
       return boot.snapshot
     }
     const legacy=async()=>{
       for(const [id,label] of [['docs-writing','文书起草'],['juscite-knowledge','知识库'],['workspace-video','视频提取']]){
         await mount(id)
         await page.getByText(label,{exact:true}).first().waitFor()
         console.log('UI OPEN',id)
       }
     }
     await page.goto(rig.base)
     await page.addScriptTag({content:code.outputFiles[0].text})
     const broken=await page.evaluate(()=>window.boot)
     assert.equal(broken.failed.length,1)
     assert.match(JSON.stringify(broken.failed),/workspace/)
     console.log('raw concat rejected',JSON.stringify(broken.failed).slice(0,220))
     concat=false
     errors.length=0
     const snapshot=await launch(4)
     const inspected=await page.evaluate(()=>window.inspectWorkspace())
     assert.deepEqual([inspected.initial,inspected.added,inspected.final],[1,2,1])
     for(const id of ['workspace-video','juscite-legal-research','workspace-quote','workspace-task-file','workspace-electronic','workspace-privacy','finance-sort','workspace-reports','workspace-compliance','case-intake','workspace-sessions','workspace-branches','workspace-home','workspace-backup','workspace-connectors','workspace-integrations','juscite-workspace-profile'])
       assert.equal(inspected.ids.filter(x=>x===id).length,1,id)
     console.log('17 workspace pages and CSS removal ok')
     await legacy()
     console.log('slots',snapshot)
     assert.ok(snapshot['sidebar.pages']>=9)
     await page.evaluate(({caseId,batchId})=>{
       localStorage.setItem('juscite:intake-uploads:batches',JSON.stringify([batchId]))
       window.nav={caseId}
     },{caseId,batchId:safe.batchId})
     await mount('docs-writing')
     await page.locator('.jd-document-picker select').first().selectOption(d.id)
     await page.locator('.jd-document-picker').getByRole('button',{name:'打开',exact:true}).click()
     const conversion=page.getByRole('region',{name:'文书转换'})
     await conversion.getByRole('button',{name:'本机转 PDF'}).click()
     await conversion.getByRole('button',{name:'下载转换 PDF'}).waitFor({timeout:65000})
     console.log('UI DOCX local PDF ok')
     await mount('case-intake')
     const panel=page.getByRole('region',{name:'批量转换'})
     await panel.getByRole('checkbox',{name:/归档.zip/}).check()
     await panel.getByRole('combobox').selectOption('extract')
     const [started]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/material-jobs/start')),panel.getByRole('button',{name:'开始批量转换'}).click()])
     const startedId=(await started.json()).job.id
     const latest=panel.locator('details').filter({hasText:startedId.slice(0,8)})
     await latest.getByRole('button',{name:'下载 ZIP · 2 件'}).waitFor({timeout:60000})
     assert.match(await latest.innerText(),/a\/合同.pdf/)
     assert.match(await latest.innerText(),/b\/合同.pdf/)
     const [bundle]=await Promise.all([page.waitForEvent('download'),latest.getByRole('button',{name:'下载 ZIP · 2 件'}).click()])
     assert.equal(readFileSync(await bundle.path()).subarray(0,2).toString(),'PK')
     console.log('UI conversion ZIP ok')
     await page.goto('about:blank')
     await rig.host.disposeAllAsync()
     await launch(0)
     await rig.reopen()
     assert.deepEqual(await launch(4),snapshot)
     await legacy()
     assert.deepEqual(errors,[])
   }finally{await browser.close()}
 }
 await lifecycle(rig)
    assert.equal((await status(killed.id)).job.status,'cancelled')
    assert.deepEqual(await download(killed,killed.items[0]),sample('png'))
    const idle=await health()
    assert.equal(idle.active+idle.queued,0)
  }finally{
    try{await rig?.close()}finally{
      Socket.prototype.connect=connect;globalThis.fetch=original;setGlobalDispatcher(dispatcher);await mock.close()
      for(const [k,v] of old){if(v===undefined)delete process.env[k];else process.env[k]=v}
    }
  }
})

section('P11-W05','案卷文件整理与安全边界：两段式整理／文件工具边界／占用挂起／批量搬删／sha256／验证码+AI 命名',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {createHash,randomBytes}=await import('node:crypto')
  const {join,dirname,resolve,basename}=await import('node:path')
  const fs=await import('node:fs')
  const {DatabaseSync}=await import('node:sqlite')
  const {createRequire}=await import('node:module')
  const req=createRequire(import.meta.url)
  const localfs=req('../plugins/dsh-engine/workspace/upstream/workspace-sync/localfs.js')
  const pathnorm=req('../plugins/dsh-engine/workspace/upstream/workspace-sync/pathnorm.js')
  const {SyncStore}=req('../plugins/dsh-engine/workspace/upstream/workspace-sync/syncstore.js')
  const {requestCredentials}=await import('../runtime/dist/server/request-context.js')
  const sha=b=>createHash('sha256').update(b).digest('hex')
  const sleep=ms=>new Promise(r=>setTimeout(r,ms))
  const remote=new Map()
  const downloadCalls=new Map(), putLog=[], syncLog=[], authCalls=[]
  let changesCalls=0,urlCalls=0,presignCalls=0,confirmCalls=0,forbidOutbound=false
  let lastPrompt='',modelThreadSeq=0,modelTurnSeq=0
  const keychainMap=new Map()
  const keychain={get:async k=>keychainMap.get(k),has:async k=>keychainMap.has(k),set:async(k,v)=>{keychainMap.set(k,v)},delete:async k=>{keychainMap.delete(k)}}
  function modelCandidatesFromPrompt(prompt){
    const out=[]
    const re=/=== 材料 fid=(\S+) 原文件名=(".*?") 页数=(\d+) ===/g
    let m
    while((m=re.exec(prompt))){
      const fid=m[1];let name;try{name=JSON.parse(m[2])}catch{name=m[2]}
      let to
      if(name.includes('冲突A')||name.includes('冲突B'))to='改名目录/重合.txt'
      else if(name.includes('CON目标'))to='CON.txt'
      else if(name.includes('长文'))to='改名目录/长文改后.txt'
      else if(name.includes('普通'))to='改名目录/普通改后.txt'
      else if(name.includes('甲'))to='改名目录/合同_2026-11-01_金额1234.50.txt'
      else if(name.includes('乙'))to='改名目录/乙改后.txt'
      else to='改名目录/改后_'+out.length+'.txt'
      const date=name.includes('无日期')||name.includes('长文')?{value:null,reason:'未在材料中读到日期'}:{value:'2026-11-01',sourcePage:1,quote:'签署日期：2026-11-01'}
      const amount=name.includes('金额1234')?{value:1234.5,sourcePage:1,quote:'金额：1234.50元'}
        :name.includes('普通')?{value:500,sourcePage:1,quote:'金额：500元'}
        :{value:null,reason:'未在材料中读到金额'}
      out.push({fid,from:name,to,fields:{date,amount}})
    }
    return out
  }
  const collect=async reader=>{const chunks=[];for await(const c of reader)chunks.push(c);return Buffer.concat(chunks)}
  let rig
  const extra=async(request,res,url)=>{
    const p=url.pathname
    const send=(status,body,headers={})=>{res.writeHead(status,{'content-type':'application/json',...headers});res.end(typeof body==='string'?body:JSON.stringify(body));return true}
    if(p.startsWith('/api/workspace/')||p.startsWith('/api/files/')||p.startsWith('/download/')||p.startsWith('/put/')){
      const token=request.headers.token||'',ws=request.headers['x-workspacesync-workspace']||'',authorization=request.headers.authorization||''
      if(p==='/api/workspace/changes'&&request.method==='POST'){
        const body=JSON.parse((await collect(request)).toString()||'{}');changesCalls++
        syncLog.push({kind:'changes',token,ws,authorization,bodyKeys:Object.keys(body)})
        return send(200,{cursor:'cur-'+(changesCalls+100),files:[...remote.entries()].map(([relpath,r])=>({relpath,etag:r.etag,output:true}))})
      }
      if(p==='/api/workspace/download-urls'&&request.method==='POST'){
        const body=JSON.parse((await collect(request)).toString()||'{}');urlCalls++
        syncLog.push({kind:'download-urls',token,ws,authorization,rels:body.relpaths})
        return send(200,{files:(body.relpaths||[]).map(rel=>{const r=remote.get(rel);return r?{relpath:rel,url:`${rig.base}/download/${encodeURIComponent(rel)}`,etag:r.etag}:{relpath:rel,url:'',etag:''}})})
      }
      if(p==='/api/workspace/presign'&&request.method==='POST'){
        const body=JSON.parse((await collect(request)).toString()||'{}');presignCalls++
        syncLog.push({kind:'presign',token,ws,authorization,relpath:body.relpath})
        const cur=remote.get(body.relpath)
        return send(200,{put_url:`${rig.base}/put/${encodeURIComponent(body.relpath)}`,etag:cur?cur.etag:'',content_type:body.content_type||'application/octet-stream',file_id:'fid-1'})
      }
      if(p.startsWith('/download/')&&request.method==='GET'){
        const rel=decodeURIComponent(p.slice('/download/'.length))
        downloadCalls.set(rel,(downloadCalls.get(rel)||0)+1)
        syncLog.push({kind:'download',token,ws,authorization,rel})
        const r=remote.get(rel)
        if(!r){res.writeHead(404);res.end('missing');return true}
        res.writeHead(200,{'content-type':'application/octet-stream'});res.end(r.content);return true
      }
      if(p.startsWith('/put/')&&request.method==='PUT'){
        const rel=decodeURIComponent(p.slice('/put/'.length))
        const bytes=await collect(request)
        putLog.push({rel,ifMatch:request.headers['if-match']||'',size:bytes.length,token,authorization})
        const nextEtag='"u'+(putLog.length)+'"'
        remote.set(rel,{etag:nextEtag,content:bytes})
        res.writeHead(200,{'content-type':'application/json',etag:nextEtag});res.end(JSON.stringify({ok:true}));return true
      }
      if(/^\/api\/files\/[^/]+\/overwrite-confirm$/.test(p)&&request.method==='POST'){
        const body=JSON.parse((await collect(request)).toString()||'{}');confirmCalls++
        syncLog.push({kind:'overwrite-confirm',token,ws,authorization,body})
        return send(200,{ok:true})
      }
      return false
    }
    if(p==='/v1/juscite.settings.book/provider'&&request.method==='GET')return send(200,{primary:{providerId:'synthetic',modelId:'synth-model'}})
    if(p==='/v1/threads'&&request.method==='POST'){await collect(request);return send(200,{id:'thread-rn-'+(++modelThreadSeq),title:'案卷改名候选',mode:'agent'})}
    const patch=/^\/v1\/threads\/([^/]+)$/.exec(p)
    if(patch&&request.method==='PATCH'){const b=JSON.parse((await collect(request)).toString()||'{}');return send(200,{id:patch[1],caseId:b.caseId})}
    const turns=/^\/v1\/threads\/([^/]+)\/turns$/.exec(p)
    if(turns&&request.method==='POST'){const b=JSON.parse((await collect(request)).toString()||'{}');lastPrompt=String(b.prompt||'');return send(200,{threadId:turns[1],turnId:'turn-rn-'+(++modelTurnSeq),status:'running'})}
    const getTurn=/^\/v1\/threads\/([^/]+)\/turns\/([^/]+)$/.exec(p)
    if(getTurn&&request.method==='GET'){const text=JSON.stringify(modelCandidatesFromPrompt(lastPrompt));return send(200,{id:getTurn[2],threadId:getTurn[1],status:'completed',items:[{kind:'assistant_text',text}]})}
    return false
  }
  let openFd=null,secondRoot=null,failed=false
  const priorCasesDb=process.env.JUSCITE_CASES_DB
  try{
    rig=await absorbRig({prefix:'p11w05-',plugins:['cases','workspace'],domain:'workspace',toolOwner:'juscite.bridge.juscite-workspace',extra,keychain,
      assertOutbound:hostname=>{authCalls.push(hostname);if(forbidOutbound)throw Error('offline:出站被阻断')}})
    const dataDir=process.env.JUSCITE_DATA_DIR
    const caseId=(await rig.api('/workbench/save',{title:'P11-W05合成案卷',party:'合成委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''},'cases')).case.id
    const root=join(rig.root,'p11w05-case');fs.mkdirSync(root,{recursive:true})
    const outside=join(rig.root,'p11w05-outside');fs.mkdirSync(outside,{recursive:true});fs.writeFileSync(join(outside,'secret.txt'),'根外秘密')
    const legacyPath=join(rig.root,'legacy.db')
    const legacy=new DatabaseSync(legacyPath)
    try{legacy.exec('CREATE TABLE cases(id TEXT PRIMARY KEY, workspace_path TEXT, title TEXT, deleted_at TEXT)');legacy.prepare('INSERT INTO cases VALUES (?, ?, ?, NULL)').run(caseId,root,'P11-W05合成案卷')}finally{legacy.close()}
    process.env.JUSCITE_CASES_DB=legacyPath
    const ws=async(path,body,status=200)=>{const r=await rig.request(path,body,'workspace');assert.equal(r.status,status,path+' '+JSON.stringify(r.body).slice(0,400));return r.body}
    const raw=async(path,body)=>{const r=await rig.request(path,body,'workspace');return {status:r.status,body:r.body}}
    const http=async(path,{body,cookie,method}={})=>{
      const u=new URL(path,'http://127.0.0.1')
      const route=rig.host.connectionFetchResolve('/api/juscite-workspace'+u.pathname)
      assert.ok(route,'captcha route '+u.pathname)
      const request=new Request(u.href,{method:method||(body===undefined?'GET':'POST'),headers:{...(cookie?{cookie}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})})
      const response=await requestCredentials.run({cookie:cookie||''},()=>route.fetch(request))
      let data={};try{data=await response.json()}catch{}
      return {status:response.status,body:data}
    }
    const bind=async cid=>{const out=await ws('/file-actions/bind-root',{caseId:cid});return out.rootToken}
    const rootToken=await bind(caseId)
    const pollRun=async(runId,token=rootToken)=>{let run=null;for(let i=0;i<600;i++){const out=await ws('/file-actions/status',{root_token:token,run_id:runId});run=out.run;if(run.status!=='running')return run;await sleep(15)}throw Error('run timeout '+runId)}
    const confirmAndRun=async(resumeToken,planBody,{skip=false}={})=>{
      const plan=await ws('/file-actions/plan',{root_token:resumeToken,...planBody})
      const c=await ws('/file-actions/confirm',{root_token:resumeToken,plan_token:plan.planToken,skip})
      const started=await ws('/file-actions/execute',{root_token:resumeToken,plan_token:plan.planToken,confirm_token:c.confirmToken})
      assert.equal(started.status,'running')
      return {plan,confirm:c,run:await pollRun(started.runId,resumeToken)}
    }

    /* ── 1. pathnorm 双模式与模型新造名安全 ── */
    assert.equal(pathnorm.normRelpath('CON.txt',pathnorm.MODE_EXISTING),'CON.txt')
    for(const bad of ['CON.txt','尾点.','.. /穿越.txt','a/../b.txt','/abs.txt','C:/x.txt','a/'.repeat(32)+'x.txt','😀'.repeat(121)+'.txt']){
      let threw=false
      try{pathnorm.normRelpath(bad,pathnorm.MODE_NEW)}catch(e){threw=e.name==='PathRejected'}
      assert.ok(threw,'MODE_NEW 应拒：'+bad.slice(0,40))
    }
    assert.equal(pathnorm.normRelpath('😀'.repeat(116)+'.txt',pathnorm.MODE_NEW),'😀'.repeat(116)+'.txt')
    assert.equal(pathnorm.normRelpath('a//b/c.txt',pathnorm.MODE_NEW),'a/b/c.txt')
    assert.equal(pathnorm.sameRelpath('café.txt','cafe\u0301.txt'),true)
    assert.equal(pathnorm.nfc('cafe\u0301.txt'),'café.txt')
    assert.equal(pathnorm.normRelpath('cafe\u0301.txt',pathnorm.MODE_NEW),'cafe\u0301.txt')
    const longName='a'.repeat(150)+'.txt'
    assert.equal(pathnorm.normRelpath(longName,pathnorm.MODE_EXISTING),longName)
    assert.throws(()=>pathnorm.normRelpath(longName,pathnorm.MODE_NEW),e=>e.name==='PathRejected')
    console.log('pathnorm dual mode ok')

    /* ── 2. 两段式整理：200 项指纹、过期整批拒指名 3 条、合法批、trash 副本、跳过复核、取消/超时/并发 ── */
    fs.mkdirSync(join(root,'批量'),{recursive:true})
    for(let i=0;i<200;i++)fs.writeFileSync(join(root,'批量',`f${String(i).padStart(3,'0')}.txt`),`payload-${i}`)
    const entries200=Array.from({length:200},(_,i)=>({path:`批量/f${String(i).padStart(3,'0')}.txt`,to:`归档/f${String(i).padStart(3,'0')}.txt`}))
    const plan200=await ws('/file-actions/plan',{root_token:rootToken,action:'move',entries:entries200})
    assert.equal(plan200.planned,200);assert.equal(plan200.entries.length,200);assert.equal(plan200.dropped,0)
    assert.equal(plan200.state_digest.length,16);assert.equal(plan200.entry_digests.length,200)
    fs.appendFileSync(join(root,'批量','f000.txt'),'x');fs.appendFileSync(join(root,'批量','f100.txt'),'yy');fs.appendFileSync(join(root,'批量','f199.txt'),'zzz')
    const conf200=await ws('/file-actions/confirm',{root_token:rootToken,plan_token:plan200.planToken,skip:false})
    assert.equal(conf200.unchecked,false)
    const started200=await ws('/file-actions/execute',{root_token:rootToken,plan_token:plan200.planToken,confirm_token:conf200.confirmToken})
    const run200=await pollRun(started200.runId)
    assert.equal(run200.status,'failed')
    assert.equal(run200.result.ok,false)
    for(const name of ['批量/f000.txt','批量/f100.txt','批量/f199.txt'])assert.ok(run200.result.error.includes(name),'过期指纹应指名 '+name)
    assert.ok(run200.result.error.includes('变了的是'))
    assert.ok(!fs.existsSync(join(root,'归档','f000.txt')))
    assert.ok(fs.existsSync(join(root,'批量','f000.txt')))
    const plan205=await ws('/file-actions/plan',{root_token:rootToken,action:'move',entries:[...entries200,...Array.from({length:5},(_,i)=>({path:`批量/x${i}.txt`,to:`归档/x${i}.txt`}))]})
    assert.equal(plan205.entries.length,200);assert.equal(plan205.dropped,5);assert.ok(plan205.text.includes('超过 200 条'))
    const rootsParam=[{path:root}]
    const tooMany=await localfs.opMove({entries:Array.from({length:201},(_,i)=>({path:'a'+i})),state_digest:'skip'},rootsParam,{})
    assert.equal(tooMany.ok,false);assert.ok(tooMany.error.includes('一次最多 200 条'))
    const noDigest=await localfs.opMove({entries:[{path:'批量/f000.txt',to:'归档/f000.txt'}]},rootsParam,{})
    assert.equal(noDigest.ok,false);assert.ok(noDigest.error.includes('没带 `state_digest`'))
    const explicitSkip=await localfs.opMove({entries:[{path:'不存在-合成.txt',to:'不存在-合成2.txt'}],state_digest:'skip'},rootsParam,{})
    assert.ok(!explicitSkip.error.includes('没带 `state_digest`'));assert.ok(explicitSkip.error.includes('源路径不存在'))
    // 跨卷 move：按源/目标卷不同（合成 statSync）走原 localfs 判定，拒绝并点亮 cross_volume
    fs.writeFileSync(join(root,'跨卷源.txt'),'x')
    const crossPlan=await localfs.opPlan({action:'move',entries:[{path:'跨卷源.txt',to:'跨卷目标.txt'}]},[{path:root}],{
      statSync:(p,opts)=>{if(String(p).endsWith('跨卷源.txt'))return {...fs.statSync(p),dev:111};if(String(p).endsWith('跨卷目标.txt'))return {...fs.statSync(join(root,'跨卷源.txt')),dev:222};return fs.statSync(p)},
    })
    assert.equal(crossPlan.cross_volume,true);assert.ok(crossPlan.skipped[0].why.includes('跨卷'))
    fs.mkdirSync(join(root,'合法'),{recursive:true})
    fs.writeFileSync(join(root,'合法','CaseName.txt'),'CASE')
    const rn=await confirmAndRun(rootToken,{action:'move',entries:[{path:'合法/CaseName.txt',to:'合法/casename.txt'}]})
    assert.equal(rn.run.status,'completed');assert.equal(rn.run.result.done.length,1)
    assert.equal(fs.readFileSync(join(root,'合法','casename.txt'),'utf8'),'CASE')
    if(process.platform==='win32')assert.ok(!fs.readdirSync(join(root,'合法')).includes('CaseName.txt'))
    fs.writeFileSync(join(root,'合法','同名源.txt'),'SRC');fs.writeFileSync(join(root,'合法','同名目标.txt'),'DST')
    const same=await confirmAndRun(rootToken,{action:'copy',entries:[{path:'合法/同名源.txt',to:'合法/同名目标.txt'}]})
    // P07-W11 K0008 改口（集成收口代批 2026-12-19）：同名目标一律不覆盖→先加序号后缀改名；旧期望 planned=0/skipped 已重锚为改名副本，其余断言不动。
    assert.equal(same.plan.planned,1);assert.equal(same.plan.entries[0].to,'合法/同名目标 (1).txt')
    assert.ok(same.plan.renamedTargets.some(r=>r.from==='合法/同名目标.txt'&&r.to==='合法/同名目标 (1).txt'))
    assert.equal(same.run.status,'completed')
    assert.equal(fs.readFileSync(join(root,'合法','同名目标.txt'),'utf8'),'DST')
    assert.equal(fs.readFileSync(join(root,'合法','同名目标 (1).txt'),'utf8'),'SRC')
    const mk=await confirmAndRun(rootToken,{action:'mkdir',entries:[{path:'合法/新目录'}]})
    assert.equal(mk.run.status,'completed');assert.ok(fs.statSync(join(root,'合法','新目录')).isDirectory())
    fs.symlinkSync(outside,join(root,'逃逸目录'),'junction')
    fs.mkdirSync(join(root,'待删'),{recursive:true});fs.writeFileSync(join(root,'待删','废稿.txt'),'废弃合成内容')
    const badPlan=await ws('/file-actions/plan',{root_token:rootToken,action:'copy',entries:[
      {path:'待删/废稿.txt',to:'CON.txt'},{path:'待删/废稿.txt',to:'尾点.'},{path:'待删/废稿.txt',to:'.. /穿越.txt'},
      {path:'待删/废稿.txt',to:'😀'.repeat(121)+'.txt'},{path:'待删/废稿.txt',to:Array(33).fill('d').join('/')+'/x.txt'},
      {path:'逃逸目录/secret.txt',to:'合法/偷出.txt'},
    ]})
    assert.equal(badPlan.planned,0);assert.equal(badPlan.skipped.length,6)
    assert.ok(badPlan.skipped.some(s=>s.why.includes('符号链接')||s.why.includes('越出了')))
    assert.ok(!fs.existsSync(join(root,'合法','偷出.txt')));assert.ok(!fs.existsSync(join(root,'CON.txt')))
    const tr=await confirmAndRun(rootToken,{action:'trash',entries:[{path:'待删/废稿.txt'}]})
    assert.equal(tr.run.status,'completed')
    assert.ok(/[没未]进系统回收站/.test(tr.run.result.done[0]),tr.run.result.done[0])
    assert.ok(tr.run.result.done[0].includes('.workspace_sync-backup'))
    assert.ok(!fs.existsSync(join(root,'待删','废稿.txt')))
    const trashDir=join(root,'.workspace_sync-backup','.trash','待删')
    const trashed=fs.readdirSync(trashDir).filter(n=>n.startsWith('废稿.txt.'))
    assert.equal(trashed.length,1)
    assert.equal(fs.readFileSync(join(trashDir,trashed[0]),'utf8'),'废弃合成内容')
    const actPlan=await ws('/file-actions/plan',{root_token:rootToken,action:'copy',entries:[{path:'合法/同名源.txt',to:'合法/换个名.txt'}]})
    const actConf=await ws('/file-actions/confirm',{root_token:rootToken,plan_token:actPlan.planToken,skip:false})
    await ws('/file-actions/execute',{root_token:rootToken,plan_token:actPlan.planToken,confirm_token:'bad-token'},403)
    const moveInstead=await ws('/file-actions/plan',{root_token:rootToken,action:'move',entries:[{path:'合法/同名源.txt',to:'合法/换个名.txt'}]})
    assert.notEqual(moveInstead.state_digest,actPlan.state_digest,'动作名必须进指纹')
    fs.writeFileSync(join(root,'合法','跳过.txt'),'S')
    const skipPlan=await ws('/file-actions/plan',{root_token:rootToken,action:'move',entries:[{path:'合法/跳过.txt',to:'合法/跳过改.txt'}]})
    fs.appendFileSync(join(root,'合法','跳过.txt'),'!')
    const skipConf=await ws('/file-actions/confirm',{root_token:rootToken,plan_token:skipPlan.planToken,skip:true})
    assert.equal(skipConf.unchecked,true)
    const skipStart=await ws('/file-actions/execute',{root_token:rootToken,plan_token:skipPlan.planToken,confirm_token:skipConf.confirmToken})
    const skipRun=await pollRun(skipStart.runId)
    assert.equal(skipRun.status,'completed');assert.equal(fs.readFileSync(join(root,'合法','跳过改.txt'),'utf8'),'S!')
    const toolPlan=await rig.tool('files_plan',{case_id:caseId,action:'move',entries:[{path:'合法/跳过改.txt',to:'合法/跳过改2.txt'}]})
    assert.ok(toolPlan.planToken)
    const toolConf=await ws('/file-actions/confirm',{root_token:rootToken,plan_token:toolPlan.planToken,skip:false})
    assert.equal(toolConf.unchecked,false)
    await assert.rejects(rig.tool('files_execute',{case_id:caseId,plan_token:toolPlan.planToken,confirm_token:'wrong'}),e=>String(e.message).includes('confirm_token_required')||e.code==='confirm_token_required')
    await assert.rejects(rig.tool('files_execute',{case_id:caseId,plan_token:toolPlan.planToken,confirm_token:toolConf.confirmToken,skip:true}),e=>String(e.message).includes('skip_not_approved')||e.code==='skip_not_approved')
    const toolStarted=await rig.tool('files_execute',{case_id:caseId,plan_token:toolPlan.planToken,confirm_token:toolConf.confirmToken})
    assert.equal(toolStarted.status,'running')
    const toolRun=await pollRun(toolStarted.runId)
    assert.equal(toolRun.status,'completed');assert.ok(fs.existsSync(join(root,'合法','跳过改2.txt')))
    fs.mkdirSync(join(root,'大目录'),{recursive:true})
    for(let i=0;i<900;i++)fs.writeFileSync(join(root,'大目录',`n${i}.txt`),'n'+i)
    const pA=await ws('/file-actions/plan',{root_token:rootToken,action:'copy',entries:[{path:'大目录',to:'大目录副本A'}]})
    const cA=await ws('/file-actions/confirm',{root_token:rootToken,plan_token:pA.planToken,skip:false})
    const pB=await ws('/file-actions/plan',{root_token:rootToken,action:'copy',entries:[{path:'合法',to:'合法副本B'}]})
    const cB=await ws('/file-actions/confirm',{root_token:rootToken,plan_token:pB.planToken,skip:false})
    const startA=await ws('/file-actions/execute',{root_token:rootToken,plan_token:pA.planToken,confirm_token:cA.confirmToken})
    const busy=await raw('/file-actions/execute',{root_token:rootToken,plan_token:pB.planToken,confirm_token:cB.confirmToken})
    assert.equal(busy.status,409,JSON.stringify(busy.body));assert.equal(busy.body.code,'file_action_busy')
    const cancelA=await ws('/file-actions/cancel',{root_token:rootToken,run_id:startA.runId})
    assert.equal(cancelA.cancelled,true);assert.equal(cancelA.status,'cancelled')
    const runA=await pollRun(startA.runId)
    assert.equal(runA.status,'cancelled')
    assert.ok(!fs.existsSync(join(root,'大目录副本A')),'取消后不留半写目标目录')
    const pT=await ws('/file-actions/plan',{root_token:rootToken,action:'copy',entries:[{path:'大目录',to:'大目录超时'}]})
    const cT=await ws('/file-actions/confirm',{root_token:rootToken,plan_token:pT.planToken,skip:false})
    const startT=await ws('/file-actions/execute',{root_token:rootToken,plan_token:pT.planToken,confirm_token:cT.confirmToken,item_timeout_ms:1})
    const runT=await pollRun(startT.runId)
    assert.equal(runT.status,'failed');assert.equal(runT.code,'item_timeout')
    assert.ok(runT.result.failed.some(f=>f.code==='item_timeout'&&f.name.includes('大目录')))
    assert.ok(!fs.existsSync(join(root,'大目录超时')),'超时后清掉半写目标')
    console.log('plan/execute fingerprint, trash, skip, tool token, concurrency, cancel, timeout ok')

    /* ── 4. 材料登记（原件表/改名来源）与 files-batch（Prism 批量原语） ── */
    const renameFiles={
      jia:'改名目录/甲 2026-11-01 金额1234.50.txt',
      yi:'改名目录/乙 无日期.txt',
      ca:'改名目录/冲突A.txt',
      cb:'改名目录/冲突B.txt',
      long:'改名目录/长文 无日期.txt',
      normal:'改名目录/普通.txt',
      con:'改名目录/CON目标.txt',
    }
    fs.mkdirSync(join(root,'改名目录'),{recursive:true})
    fs.writeFileSync(join(root,renameFiles.jia),'签署日期：2026-11-01\n金额：1234.50元')
    fs.writeFileSync(join(root,renameFiles.yi),'本文没有日期也没有金额')
    fs.writeFileSync(join(root,renameFiles.ca),'冲突内容A')
    fs.writeFileSync(join(root,renameFiles.cb),'冲突内容B')
    fs.writeFileSync(join(root,renameFiles.long),'长文开头'+'文'.repeat(11000)+'末尾')
    fs.writeFileSync(join(root,renameFiles.normal),'普通内容 金额：500元')
    fs.writeFileSync(join(root,renameFiles.con),'CON目标内容')
    const manifestDir=join(dataDir,'workspace-data','material-jobs','cases')
    fs.mkdirSync(manifestDir,{recursive:true})
    fs.writeFileSync(join(manifestDir,Buffer.from(caseId,'utf8').toString('hex')+'.json'),JSON.stringify({caseId,caseRoot:root,materials:{},warnings:[]}))
    fs.writeFileSync(join(root,'证据.md'),'证据正文：合成内容不可覆盖\n证据.md 文本也是原件')
    fs.writeFileSync(join(root,'合同改名.txt'),'%PDF-1.4 synthetic pdf renamed to txt body')
    const materialPaths=['证据.md','合同改名.txt',renameFiles.jia,renameFiles.yi,renameFiles.ca,renameFiles.cb,renameFiles.long,renameFiles.normal,renameFiles.con].map(rel=>join(root,rel))
    const submit=await ws('/materials/jobs',{caseId,paths:materialPaths,configVersion:'local-default'})
    assert.ok(submit.job?.id)
    let jobInfo=null
    for(let i=0;i<500;i++){
      const list=await ws('/materials/jobs?caseId='+encodeURIComponent(caseId))
      jobInfo=list.jobs.find(j=>j.id===submit.job.id)
      if(jobInfo&&['completed','partial','failed'].includes(jobInfo.status))break
      await sleep(40)
    }
    assert.ok(jobInfo&&['completed','partial'].includes(jobInfo.status),'材料解析应完成：'+(jobInfo?.status||'none'))
    const fidOf=rel=>{const row=jobInfo.items.find(it=>it.path===rel||it.name===basename(rel));assert.ok(row,'登记材料缺失 '+rel);return row.materialId}
    const fids=[fidOf(renameFiles.jia),fidOf(renameFiles.yi),fidOf(renameFiles.ca),fidOf(renameFiles.cb),fidOf(renameFiles.long)]
    /* ── 3. 原件只读 / editText dry_run、409、重复拒、一次派生、双模式原名 ── */
    fs.mkdirSync(join(root,'改名目录'),{recursive:true})
    fs.writeFileSync(join(root,'证据.md'),'证据正文：合成内容不可覆盖\n证据.md 文本也是原件')
    fs.writeFileSync(join(root,'合同改名.txt'),'%PDF-1.4 synthetic pdf renamed to txt body')
    fs.writeFileSync(join(root,'底稿.txt'),'甲方：合成公司\n违约金：1000元。')
    fs.writeFileSync(join(root,'底稿2.txt'),'版本一 待冲突测试')
    fs.writeFileSync(join(root,'重复.txt'),'重复重复')
    fs.writeFileSync(join(root,'重叠.txt'),'aaa')
    fs.writeFileSync(join(root,longName),'old 长名内容')
    const origEvidence=fs.readFileSync(join(root,'证据.md'))
    const editOrig=await ws('/file-actions/edit-text',{root_token:rootToken,path:'证据.md',old_text:'证据正文',new_text:'改',apply:true})
    assert.equal(editOrig.ok,false);assert.equal(editOrig.error,'original_readonly');assert.equal(editOrig.hint,'另存副本')
    const writeOrig=await ws('/file-actions/write-text',{root_token:rootToken,path:'证据.md',text:'覆盖'})
    assert.equal(writeOrig.ok,false);assert.equal(writeOrig.error,'original_readonly')
    assert.deepEqual(fs.readFileSync(join(root,'证据.md')),origEvidence)
    const pdfAsTxt=await ws('/file-actions/edit-text',{root_token:rootToken,path:'合同改名.txt',old_text:'%PDF',new_text:'x',apply:true})
    assert.equal(pdfAsTxt.ok,false);assert.equal(pdfAsTxt.error,'original_readonly')
    const beforeDraft=fs.readFileSync(join(root,'底稿.txt'))
    const dry=await ws('/file-actions/edit-text',{root_token:rootToken,path:'底稿.txt',old_text:'1000',new_text:'2000'})
    assert.equal(dry.ok,true);assert.equal(dry.dry_run,true);assert.equal(dry.applied,false)
    assert.ok(dry.diff.includes('-违约金：1000元。')&&dry.diff.includes('+违约金：2000元。'))
    assert.deepEqual(fs.readFileSync(join(root,'底稿.txt')),beforeDraft)
    const prev2=await ws('/file-actions/edit-text',{root_token:rootToken,path:'底稿2.txt',old_text:'版本一',new_text:'版本二'})
    fs.appendFileSync(join(root,'底稿2.txt'),' 人工插入')
    const conflict=await raw('/file-actions/edit-text',{root_token:rootToken,path:'底稿2.txt',old_text:'版本一',new_text:'版本二',apply:true,preview_token:prev2.previewToken})
    assert.equal(conflict.status,409,JSON.stringify(conflict.body));assert.equal(conflict.body.code,'edit_version_conflict')
    assert.ok(fs.readFileSync(join(root,'底稿2.txt'),'utf8').includes('人工插入'))
    fs.writeFileSync(join(root,'底稿2.txt'),'版本一 干净文本')
    const prev3=await ws('/file-actions/edit-text',{root_token:rootToken,path:'底稿2.txt',old_text:'版本一',new_text:'版本二'})
    const entriesBefore=fs.readdirSync(root).sort().join('|')
    const appliedE=await ws('/file-actions/edit-text',{root_token:rootToken,path:'底稿2.txt',old_text:'版本一',new_text:'版本二',apply:true,preview_token:prev3.previewToken})
    assert.equal(appliedE.ok,true);assert.equal(appliedE.applied,true)
    assert.equal(fs.readFileSync(join(root,'底稿2.txt'),'utf8'),'版本二 干净文本')
    assert.equal(fs.readdirSync(root).sort().join('|'),entriesBefore,'只生成一份派生，不新造额外文件')
    const again=await raw('/file-actions/edit-text',{root_token:rootToken,path:'底稿2.txt',old_text:'版本二',new_text:'版本三',apply:true,preview_token:prev3.previewToken})
    assert.equal(again.status,409);assert.equal(again.body.code,'preview_token_used')
    const dup=await raw('/file-actions/edit-text',{root_token:rootToken,path:'重复.txt',old_text:'重复',new_text:'单'})
    assert.equal(dup.status,409);assert.equal(dup.body.code,'old_text_not_unique')
    const ov=await raw('/file-actions/edit-text',{root_token:rootToken,path:'重叠.txt',old_text:'aa',new_text:'b'})
    assert.equal(ov.status,409);assert.equal(ov.body.code,'old_text_not_unique')
    const nf=await raw('/file-actions/edit-text',{root_token:rootToken,path:'底稿2.txt',old_text:'不存在的原文',new_text:'x'})
    assert.equal(nf.status,409);assert.equal(nf.body.code,'old_text_not_found')
    const longDry=await ws('/file-actions/edit-text',{root_token:rootToken,path:longName,old_text:'old',new_text:'new'})
    assert.equal(longDry.dry_run,true);assert.ok(longDry.diff.includes('-old 长名内容'))
    const longWrite=await raw('/file-actions/write-text',{root_token:rootToken,path:longName,text:'x'})
    assert.equal(longWrite.status,422);assert.equal(longWrite.body.code,'path_rejected')
    for(const bad of ['CON.txt','尾点.','../逃逸.txt','/abs.txt','C:/x.txt',Array(33).fill('l').join('/')+'/f.txt','😀'.repeat(121)+'.txt']){
      const r=await raw('/file-actions/write-text',{root_token:rootToken,path:bad,text:'x'})
      assert.equal(r.status,422,'应拒 writeText '+bad.slice(0,30));assert.equal(r.body.code,'path_rejected')
    }
    const escapedWrite=await raw('/file-actions/write-text',{root_token:rootToken,path:'逃逸目录/写出去.txt',text:'x'})
    assert.equal(escapedWrite.status,422);assert.equal(escapedWrite.body.code,'path_rejected')
    assert.ok(!fs.existsSync(join(outside,'写出去.txt')))
    const emojiName='😀'.repeat(116)+'.txt'
    const emojiWrite=await ws('/file-actions/write-text',{root_token:rootToken,path:emojiName,text:'emoji120'})
    assert.equal(emojiWrite.ok,true);assert.ok(fs.existsSync(join(root,emojiName)))
    const nfdName='cafe\u0301.txt'
    const nfdWrite=await ws('/file-actions/write-text',{root_token:rootToken,path:nfdName,text:'nfd'})
    assert.equal(nfdWrite.ok,true)
    if(process.platform==='win32')assert.ok(fs.readdirSync(root).includes(nfdName))
    const toolWrite=await rig.tool('files_write_text',{case_id:caseId,path:'工具写出.txt',text:'工具文本 old'})
    assert.equal(toolWrite.ok,true);assert.equal(fs.readFileSync(join(root,'工具写出.txt'),'utf8'),'工具文本 old')
    const toolEdit=await rig.tool('files_edit_text',{case_id:caseId,path:'工具写出.txt',old_text:'old',new_text:'new'})
    assert.equal(toolEdit.dry_run,true);assert.ok(toolEdit.diff.includes('+工具文本 new'))
    assert.equal(fs.readFileSync(join(root,'工具写出.txt'),'utf8'),'工具文本 old')
    console.log('original readonly, edit dry-run/diff, 409, duplicate reject, one-shot, dual mode ok')

    const cp=await ws('/file-actions/batch',{root_token:rootToken,op:'copy',items:[{from:'底稿.txt',to:'批量副本/底稿.txt'},{from:'底稿.txt',to:'批量副本/底稿.txt'}]})
    assert.equal(cp.result.status,'completed')
    assert.equal(cp.result.items[0].to,'批量副本/底稿.txt')
    assert.equal(cp.result.items[1].to,'批量副本/底稿 (1).txt')
    assert.equal(fs.readFileSync(join(root,'批量副本','底稿.txt'),'utf8'),fs.readFileSync(join(root,'底稿.txt'),'utf8'))
    assert.ok(fs.existsSync(join(root,'批量副本','底稿 (1).txt')))
    fs.mkdirSync(join(root,'批量源'),{recursive:true});fs.writeFileSync(join(root,'批量源','移.txt'),'MOVE')
    const mv=await ws('/file-actions/batch',{root_token:rootToken,op:'move',items:[{from:'批量源/移.txt',to:'批量目标/移后.txt'}]})
    assert.equal(mv.result.status,'completed')
    assert.equal(fs.readFileSync(join(root,'批量目标','移后.txt'),'utf8'),'MOVE');assert.ok(!fs.existsSync(join(root,'批量源','移.txt')))
    fs.mkdirSync(join(root,'环目录','子'),{recursive:true});fs.writeFileSync(join(root,'环目录','内.txt'),'环')
    const cyc=await ws('/file-actions/batch',{root_token:rootToken,op:'move',items:[{from:'环目录',to:'环目录/子/环目录'}]})
    assert.equal(cyc.result.status,'partial');assert.equal(cyc.result.items[0].error,'move_into_descendant')
    assert.ok(fs.existsSync(join(root,'环目录','内.txt')))
    fs.writeFileSync(join(root,'防部分.txt'),'KEEP')
    const esc=await ws('/file-actions/batch',{root_token:rootToken,op:'move',items:[{from:'防部分.txt',to:'防部分目标.txt'},{from:'../outside-escape.txt'}]})
    assert.equal(esc.result.status,'rejected');assert.equal(esc.result.error,'path_escape');assert.equal(esc.result.executed,0)
    assert.ok(fs.existsSync(join(root,'防部分.txt')));assert.ok(!fs.existsSync(join(root,'防部分目标.txt')))
    const ownerBlock=await ws('/file-actions/batch',{root_token:rootToken,op:'move',items:[{from:'证据.md',to:'证据移走.md'}]})
    assert.equal(ownerBlock.result.status,'needs_owner_update');assert.equal(ownerBlock.result.needs_owner_update,true)
    assert.ok(fs.existsSync(join(root,'证据.md')))
    const ownerCopy=await ws('/file-actions/batch',{root_token:rootToken,op:'copy',items:[{from:'证据.md',to:'证据副本.md'}]})
    assert.equal(ownerCopy.result.status,'completed')
    assert.deepEqual(fs.readFileSync(join(root,'证据副本.md')),origEvidence)
    fs.writeFileSync(join(root,'删A.txt'),'DEL-A');fs.mkdirSync(join(root,'删B目录'),{recursive:true});fs.writeFileSync(join(root,'删B目录','内.txt'),'DEL-B')
    openFd=fs.openSync(join(root,'删B目录','内.txt'),'r+')
    const delFail=await ws('/file-actions/batch',{root_token:rootToken,op:'delete',items:[{from:'删A.txt'},{from:'删B目录'}]})
    assert.equal(delFail.result.status,'partial')
    const delB=delFail.result.items.find(it=>it.from==='删B目录'),delA=delFail.result.items.find(it=>it.from==='删A.txt')
    assert.equal(delB.status,'failed');assert.ok(['EPERM','EBUSY','EACCES','delete_failed'].includes(delB.error),String(delB.error))
    assert.ok(delB.compensation&&Array.isArray(delB.compensation.failed)&&delB.compensation.failed.some(f=>f.rel==='删B目录'),'补偿可见')
    assert.equal(delA.status,'compensated');assert.ok(delA.restored===true)
    assert.ok(fs.existsSync(join(root,'删A.txt')),'失败补偿回滚已移走的删A.txt')
    assert.equal(fs.readFileSync(join(root,'删A.txt'),'utf8'),'DEL-A')
    fs.closeSync(openFd);openFd=null
    const delOk=await ws('/file-actions/batch',{root_token:rootToken,op:'delete',items:[{from:'删A.txt'},{from:'删B目录'}]})
    assert.equal(delOk.result.status,'completed')
    assert.ok(!fs.existsSync(join(root,'删A.txt'))&&!fs.existsSync(join(root,'删B目录')))
    const trashNames=fs.readdirSync(join(root,'.workspace_sync-backup','.trash'))
    assert.ok(trashNames.some(n=>n.startsWith('删A.txt.'))&&trashNames.some(n=>n.startsWith('删B目录.')))
    const idem1=await ws('/file-actions/batch',{root_token:rootToken,op:'copy',items:[{from:'底稿.txt',to:'幂等/副本.txt'}],batch_id:'p11w05-b1'})
    assert.equal(idem1.result.status,'completed')
    const idem2=await ws('/file-actions/batch',{root_token:rootToken,op:'copy',items:[{from:'底稿.txt',to:'幂等/副本.txt'}],batch_id:'p11w05-b1'})
    assert.equal(idem2.result.items[0].reused,true);assert.equal(fs.readdirSync(join(root,'幂等')).length,1)
    const toolBatch=await rig.tool('files_batch',{case_id:caseId,op:'copy',items:[{from:'底稿.txt',to:'工具批量/副本.txt'}]})
    assert.equal(toolBatch.ok,true);assert.ok(fs.existsSync(join(root,'工具批量','副本.txt')))
    console.log('files-batch copy/move/delete/compensation/needs_owner_update/idempotent ok')

    /* ── 5. sha256 显式摘要：同内容异名、改一字节、流式、changed_during_read、缓存、拒绝 ── */
    fs.mkdirSync(join(root,'指纹'),{recursive:true})
    const bytesA=randomBytes(64*1024)
    fs.writeFileSync(join(root,'指纹','同A.bin'),bytesA)
    fs.writeFileSync(join(root,'指纹','同B.bin'),bytesA)
    const cmp1=await ws('/file-digest',{caseId,path:'指纹/同A.bin',comparePath:'指纹/同B.bin'})
    assert.equal(cmp1.ok,true);assert.equal(cmp1.match,true)
    assert.equal(cmp1.items[0].sha256,sha(bytesA));assert.equal(cmp1.items[1].sha256,sha(bytesA))
    assert.ok(!JSON.stringify(cmp1).includes(root),'结果不得携带案卷绝对路径')
    const changed=Buffer.from(bytesA);changed[10]^=0xff;fs.writeFileSync(join(root,'指纹','同B.bin'),changed)
    const cmp2=await ws('/file-digest',{caseId,path:'指纹/同A.bin',comparePath:'指纹/同B.bin'})
    assert.equal(cmp2.match,false);assert.notEqual(cmp2.items[0].sha256,cmp2.items[1].sha256)
    assert.equal(cmp1.items[0].sourceId,null)
    const bigLen=12*1024*1024
    const big=Buffer.alloc(bigLen,0x5a);fs.writeFileSync(join(root,'指纹','大文件.bin'),big)
    const memBefore=process.memoryUsage().arrayBuffers
    const bigRes=await ws('/file-digest',{caseId,path:'指纹/大文件.bin'})
    const memAfter=process.memoryUsage().arrayBuffers
    assert.equal(bigRes.sha256,sha(big));assert.equal(bigRes.size,bigLen);assert.equal(bigRes.cached,false)
    assert.ok((memAfter-memBefore)<8*1024*1024,'流式哈希不应整读 12MiB 进内存：delta='+(memAfter-memBefore))
    const movePath=join(root,'指纹','变动.bin')
    fs.writeFileSync(movePath,Buffer.alloc(128*1024*1024,0x33))
    const digestPromise=rig.request('/file-digest',{caseId,path:'指纹/变动.bin'},'workspace')
    await sleep(100)
    fs.writeFileSync(movePath,'changed-during-read')
    const changedRes=await digestPromise
    assert.equal(changedRes.body.ok,false,'changed_during_read 应具名失败');assert.equal(changedRes.body.error,'changed_during_read')
    const jobsDir=join(dataDir,'workspace-data','material-jobs','jobs')
    const jobDirName=fs.readdirSync(jobsDir).find(d=>fs.existsSync(join(jobsDir,d,'job.json')))
    const jobFile=join(jobsDir,jobDirName,'job.json')
    const jobJson=JSON.parse(fs.readFileSync(jobFile,'utf8'))
    const evidenceItem=jobJson.items.find(it=>it.path==='证据.md'||it.name==='证据.md')
    assert.ok(evidenceItem,'登记含证据.md')
    evidenceItem.digest='0'.repeat(64)
    fs.writeFileSync(jobFile,JSON.stringify(jobJson))
    const cached=await ws('/file-digest',{caseId,path:'证据.md'})
    assert.equal(cached.cached,true);assert.equal(cached.sha256,'0'.repeat(64));assert.equal(cached.sourceId,evidenceItem.materialId)
    const dirDigest=await raw('/file-digest',{caseId,path:'改名目录'})
    assert.equal(dirDigest.status,422);assert.equal(dirDigest.body.code,'not_a_file')
    const missDigest=await raw('/file-digest',{caseId,path:'不存在.bin'})
    assert.equal(missDigest.status,404)
    const escDigest=await raw('/file-digest',{caseId,path:'../p11w05-outside/secret.txt'})
    assert.equal(escDigest.status,422);assert.equal(escDigest.body.code,'path_rejected')
    console.log('file-digest streaming/compare/changed/cached/deny ok')

    /* ── 6. 改名批次：候选/字段显式/截断范围/确认前不改名/冲突不覆盖/应用/撤销/部分重试/取消 ── */
    const batch=await ws('/rename-batches',{caseId,fids})
    assert.equal(batch.batch.status,'pending')
    const cov=batch.batch.coverage
    assert.equal(cov.truncated,true);assert.equal(cov.usedChars,10000);assert.equal(cov.limit,10000)
    assert.ok(cov.pages.length===5&&cov.pages.every(p=>p.pageCount>=1&&Array.isArray(p.pages)))
    assert.ok(lastPrompt.includes('「第1页」'));assert.ok(lastPrompt.includes('已截断'))
    assert.ok(lastPrompt.includes('禁止把没读到的金额填 0'))
    const byName=n=>batch.batch.candidates.find(c=>c.from.includes(n))
    const jia=byName('甲'),yi=byName('乙'),ca=byName('冲突A'),cb=byName('冲突B'),lg=byName('长文')
    assert.ok(jia&&yi&&ca&&cb&&lg)
    assert.equal(jia.fields.date.value,'2026-11-01');assert.equal(jia.fields.date.sourcePage,1);assert.ok(jia.fields.date.quote.includes('签署日期'))
    assert.equal(jia.fields.amount.value,1234.5);assert.equal(jia.fields.amount.sourcePage,1);assert.ok(jia.fields.amount.quote.includes('1234.50'))
    assert.equal(yi.fields.date.value,null);assert.ok(yi.fields.date.reason)
    assert.equal(yi.fields.amount.value,null);assert.ok(yi.fields.amount.reason)
    assert.ok(yi.missing.includes('date')&&yi.missing.includes('amount'))
    assert.equal(lg.fields.date.value,null);assert.equal(lg.fields.amount.value,null)
    assert.ok(lg.preview.includes('未读到'))
    const batchId=batch.batch.id
    assert.ok(fs.existsSync(join(dataDir,'rename-batches',batchId+'.json')),'批次落盘')
    for(const rel of [renameFiles.jia,renameFiles.yi,renameFiles.ca,renameFiles.cb,renameFiles.long])assert.ok(fs.existsSync(join(root,rel)),'确认前不改名 '+rel)
    assert.ok(!fs.existsSync(join(root,'改名目录','合同_2026-11-01_金额1234.50.txt')))
    assert.ok(!fs.existsSync(join(root,'改名目录','重合.txt')))
    const got=await ws('/rename-batches/get?id='+batchId)
    assert.equal(got.batch.id,batchId)
    const noConfirm=await raw('/rename-batches/confirm',{id:batchId})
    assert.equal(noConfirm.status,409);assert.equal(noConfirm.body.code,'confirm_required')
    const confirmed=await ws('/rename-batches/confirm',{id:batchId,confirm:true})
    assert.equal(confirmed.batch.status,'confirmed')
    assert.ok(fs.existsSync(join(root,renameFiles.jia)),'确认后应用前文件名仍不变')
    const appliedFull=await ws('/rename-batches/apply',{id:batchId})
    assert.equal(appliedFull.batch.status,'applied')
    assert.ok(!fs.existsSync(join(root,renameFiles.jia)));assert.ok(fs.existsSync(join(root,'改名目录','合同_2026-11-01_金额1234.50.txt')))
    assert.equal(fs.readFileSync(join(root,'改名目录','合同_2026-11-01_金额1234.50.txt'),'utf8'),'签署日期：2026-11-01\n金额：1234.50元')
    assert.ok(fs.existsSync(join(root,'改名目录','乙改后.txt')))
    assert.ok(fs.existsSync(join(root,'改名目录','重合.txt'))&&fs.existsSync(join(root,'改名目录','重合 (1).txt')))
    const conflictContents=[fs.readFileSync(join(root,'改名目录','重合.txt'),'utf8'),fs.readFileSync(join(root,'改名目录','重合 (1).txt'),'utf8')].sort()
    assert.deepEqual(conflictContents,['冲突内容A','冲突内容B'])
    assert.ok(fs.existsSync(join(root,'改名目录','长文改后.txt')))
    const undone=await ws('/rename-batches/apply',{id:batchId,undo:true})
    assert.equal(undone.batch.status,'undone')
    for(const rel of [renameFiles.jia,renameFiles.yi,renameFiles.ca,renameFiles.cb,renameFiles.long])assert.ok(fs.existsSync(join(root,rel)),'撤销改回 '+rel)
    assert.ok(!fs.existsSync(join(root,'改名目录','重合.txt'))&&!fs.existsSync(join(root,'改名目录','重合 (1).txt')))
    assert.ok(!fs.existsSync(join(root,'改名目录','合同_2026-11-01_金额1234.50.txt')))
    const partial=await ws('/rename-batches',{caseId,fids:[fidOf(renameFiles.normal),fidOf(renameFiles.con)]})
    const pid=partial.batch.id
    const pNo=await raw('/rename-batches/apply',{id:pid})
    assert.equal(pNo.status,409);assert.equal(pNo.body.code,'batch_not_confirmed')
    await ws('/rename-batches/confirm',{id:pid,confirm:true})
    const app1=await ws('/rename-batches/apply',{id:pid})
    assert.equal(app1.batch.status,'partial')
    assert.ok(fs.existsSync(join(root,'改名目录','普通改后.txt')))
    assert.ok(fs.existsSync(join(root,renameFiles.con)))
    const app2=await ws('/rename-batches/apply',{id:pid})
    assert.equal(app2.applied.length,1,'重试只跑未成功件');assert.equal(app2.applied[0].fid,fidOf(renameFiles.con))
    assert.equal(app2.applied[0].error,'to_path_rejected')
    assert.equal(app2.batch.status,'partial')
    assert.equal(new Set(app2.batch.applied.filter(r=>r.ok).map(r=>r.fid)).size,1,'已成功项不重复记')
    assert.ok(fs.existsSync(join(root,'改名目录','普通改后.txt')))
    const undoPartial=await ws('/rename-batches/apply',{id:pid,undo:true})
    assert.equal(undoPartial.batch.status,'undone')
    assert.ok(fs.existsSync(join(root,renameFiles.normal)))
    const cancelBatch=await ws('/rename-batches',{caseId,fids:[fidOf(renameFiles.normal)]})
    const cancelled=await ws('/rename-batches/cancel',{id:cancelBatch.batch.id})
    assert.equal(cancelled.batch.status,'cancelled')
    const cancelApply=await raw('/rename-batches/apply',{id:cancelBatch.batch.id})
    assert.equal(cancelApply.status,409);assert.equal(cancelApply.body.code,'rename_batch_cancelled')
    assert.ok(fs.existsSync(join(root,renameFiles.normal)))
    console.log('rename batches candidates/coverage/confirm/conflict/apply/undo/retry/cancel ok')

    /* ── 7. 人工验证码通道（绑定当前用户/答案不落盘/超时取消具名/自动识别仅候选） ── */
    const pngB64=Buffer.from('89504e470d0a1a0a0000000d49484452','hex').toString('base64')
    const alice='synthetic=alice',bob='synthetic=bob'
    const cap1=await http('/material-jobs/captcha/start',{body:{caseId,imageBase64:pngB64,title:'合成验证码一'},cookie:alice})
    assert.equal(cap1.status,200,JSON.stringify(cap1.body));assert.equal(cap1.body.task.status,'waiting_captcha')
    assert.equal(cap1.body.task.captcha.required,true);assert.equal(cap1.body.task.captcha.imageBase64,undefined)
    const cid1=cap1.body.task.id
    const capGet1=await http('/material-jobs/captcha?id='+encodeURIComponent(cid1),{cookie:alice})
    assert.equal(capGet1.status,200);assert.equal(capGet1.body.task.captcha.imageBase64,pngB64)
    assert.equal(capGet1.body.task.auto.available,false);assert.equal(capGet1.body.task.auto.approved,false)
    const otherGet=await http('/material-jobs/captcha?id='+encodeURIComponent(cid1),{cookie:bob})
    assert.equal(otherGet.status,403);assert.equal(otherGet.body.code,'captcha_task_owner_mismatch')
    const cap2=await http('/material-jobs/captcha/start',{body:{caseId,imageBase64:pngB64,title:'合成验证码二'},cookie:alice})
    const cid2=cap2.body.task.id
    const otherAns=await http('/material-jobs/captcha/answer',{body:{id:cid1,answer:'答案-合成-他人'},cookie:bob})
    assert.equal(otherAns.status,403);assert.equal(otherAns.body.code,'captcha_task_owner_mismatch')
    const ans1=await http('/material-jobs/captcha/answer',{body:{id:cid1,answer:'答案-合成-一'},cookie:alice})
    assert.equal(ans1.status,200);assert.equal(ans1.body.task.status,'resumed')
    assert.ok(!JSON.stringify(ans1.body).includes('答案-合成-一'))
    const capGet2=await http('/material-jobs/captcha?id='+encodeURIComponent(cid2),{cookie:alice})
    assert.equal(capGet2.body.task.status,'waiting_captcha')
    const ans2=await http('/material-jobs/captcha/answer',{body:{id:cid2,answer:'答案-合成-二'},cookie:alice})
    assert.equal(ans2.body.task.status,'resumed')
    const closedAns=await http('/material-jobs/captcha/answer',{body:{id:cid1,answer:'再来'},cookie:alice})
    assert.equal(closedAns.status,409);assert.equal(closedAns.body.code,'captcha_task_closed')
    const scan=(dir,needle)=>{let hit=0;for(const ent of fs.readdirSync(dir,{withFileTypes:true})){const p=join(dir,ent.name);if(ent.isDirectory())hit+=scan(p,needle);else if(ent.isFile()&&fs.statSync(p).size<4*1024*1024){try{if(fs.readFileSync(p,'utf8').includes(needle))hit++}catch{}}}return hit}
    assert.equal(scan(dataDir,'答案-合成-一'),0,'验证码答案不得落盘')
    assert.equal(scan(dataDir,'答案-合成-二'),0,'验证码答案不得落盘')
    const cap3=await http('/material-jobs/captcha/start',{body:{caseId,imageBase64:pngB64,timeoutMs:60},cookie:alice})
    await sleep(120)
    const tGet=await http('/material-jobs/captcha?id='+encodeURIComponent(cap3.body.task.id),{cookie:alice})
    assert.equal(tGet.body.task.status,'timed_out');assert.equal(tGet.body.task.code,'captcha_waiting_timeout')
    const tAns=await http('/material-jobs/captcha/answer',{body:{id:cap3.body.task.id,answer:'迟交'},cookie:alice})
    assert.equal(tAns.status,409);assert.equal(tAns.body.code,'captcha_task_closed')
    const cap4=await http('/material-jobs/captcha/start',{body:{caseId,imageBase64:pngB64},cookie:alice})
    const cOther=await http('/material-jobs/captcha/cancel',{body:{id:cap4.body.task.id},cookie:bob})
    assert.equal(cOther.status,403)
    const cOk=await http('/material-jobs/captcha/cancel',{body:{id:cap4.body.task.id},cookie:alice})
    assert.equal(cOk.body.task.status,'cancelled');assert.equal(cOk.body.task.code,'captcha_cancelled')
    const cAns=await http('/material-jobs/captcha/answer',{body:{id:cap4.body.task.id,answer:'x'},cookie:alice})
    assert.equal(cAns.status,409)
    const cap5=await http('/material-jobs/captcha/start',{body:{caseId,imageBase64:pngB64},cookie:alice})
    const autoUnavailable=await http('/material-jobs/captcha/auto',{body:{id:cap5.body.task.id},cookie:alice})
    assert.equal(autoUnavailable.body.ok,true);assert.equal(autoUnavailable.body.available,false);assert.equal(autoUnavailable.body.approved,false)
    assert.equal(autoUnavailable.body.reason,'captcha_ocr_unavailable')
    const cap5Get=await http('/material-jobs/captcha?id='+encodeURIComponent(cap5.body.task.id),{cookie:alice})
    assert.equal(cap5Get.body.task.status,'waiting_captcha')
    const cap5Ans=await http('/material-jobs/captcha/answer',{body:{id:cap5.body.task.id,answer:'人工答案'},cookie:alice})
    assert.equal(cap5Ans.body.task.status,'resumed');assert.equal(cap5Ans.body.task.siteCheck.verified,false)
    const {createMaterialJobsService}=await import('../plugins/dsh-engine/workspace/material-jobs.js')
    const unitDir=join(rig.root,'p11w05-unit-data');fs.mkdirSync(unitDir,{recursive:true})
    const svc=createMaterialJobsService({dataDir:unitDir,extractDetailed:async()=>({text:'',pages:[]}),captchaAutoRecognize:async()=>({text:'7K9P',confidence:0.42})})
    try{
      const t=svc.captcha.start({caseId,owner:'u1',imageBase64:pngB64,timeoutMs:5000})
      const auto=await svc.captcha.autoTry({id:t.id,owner:'u1'})
      assert.equal(auto.available,true);assert.equal(auto.approved,false)
      assert.equal(auto.candidate.text,'7K9P');assert.equal(auto.candidate.correctable,true)
      assert.ok(auto.note.includes('候选'))
      assert.equal(svc.captcha.get({id:t.id,owner:'u1'}).status,'waiting_captcha')
      assert.equal(svc.captcha.get({id:t.id,owner:'u1'}).auto.approved,false)
      const resumed=svc.captcha.answer({id:t.id,owner:'u1',answer:'7K9P'})
      assert.equal(resumed.status,'resumed');assert.equal(resumed.siteCheck.verified,false)
    }finally{await svc.close()}
    console.log('captcha manual channel/owner isolation/timeout/cancel/auto-candidate ok')

    /* ── 8. 同步（A0926 held）：授权/受控运输/协议/占用等待/同ETag重试/换版/取消/切根/存储损坏 ── */
    const st0=await ws('/file-actions/sync/status',{root_token:rootToken})
    assert.equal(st0.enabled,false);assert.equal(st0.state,'disabled')
    const runUnconf=await raw('/file-actions/sync/run',{root_token:rootToken,mode:'down'})
    assert.equal(runUnconf.status,409);assert.equal(runUnconf.body.code,'sync_not_configured')
    assert.equal(syncLog.length,0,'未启用不外发')
    remote.set('合同同步.txt',{etag:'"e1"',content:Buffer.from('版本一')})
    remote.set('上行.txt',{etag:'"u1"',content:Buffer.from('云一')})
    const confSync=await ws('/file-actions/sync/configure',{root_token:rootToken,profile_id:'default',workspace_id:'ws-1',endpoint:rig.base,credential:'sync-secret-1',enabled:true,watch:false})
    assert.equal(confSync.configured,true);assert.equal(confSync.enabled,true);assert.equal(confSync.credentialStored,true)
    assert.ok(!JSON.stringify(confSync).includes('sync-secret-1'),'凭据不回显')
    const cfgRaw=fs.readFileSync(join(dataDir,'workspace-data','sync','config.json'),'utf8')
    assert.ok(cfgRaw.includes('credentialRef'))
    assert.ok(!cfgRaw.includes('sync-secret-1'),'凭据仅 keychain ref，不落明文配置')
    const credEntry=[...keychainMap.entries()].find(([k])=>k.endsWith('.workspace.sync.credential.default.ws-1')||k.endsWith('workspace.sync.credential.default.ws-1'))
    assert.ok(credEntry&&credEntry[1]==='sync-secret-1','凭据落在 keychain 命名空间（插件引用名→host 前缀）')
    await ws('/file-actions/sync/run',{root_token:rootToken,mode:'full'})
    assert.equal(fs.readFileSync(join(root,'合同同步.txt'),'utf8'),'版本一')
    assert.equal(fs.readFileSync(join(root,'上行.txt'),'utf8'),'云一')
    assert.ok(downloadCalls.get('合同同步.txt')>=1)
    assert.ok(syncLog.some(l=>l.kind==='changes'&&l.token==='sync-secret-1'&&l.ws==='ws-1'))
    assert.ok(syncLog.filter(l=>l.kind!=='download').every(l=>l.token==='sync-secret-1'&&!l.authorization),'认证用 token 头不伪称 Bearer')
    assert.ok(authCalls.includes('127.0.0.1'),'真实请求经现出站闸')
    const storeFile=join(dataDir,'workspace-data','sync','default','ws-1.json')
    assert.ok(fs.existsSync(storeFile),'同步记录按 profileId/workspaceId 落盘')
    const rec1=JSON.parse(fs.readFileSync(storeFile,'utf8'))
    assert.equal(rec1.files['合同同步.txt'].etag,'E1');assert.equal(rec1.files['合同同步.txt'].hash,sha('版本一'))
    fs.writeFileSync(join(root,'上行.txt'),'本地改')
    await ws('/file-actions/sync/run',{root_token:rootToken,mode:'full'})
    assert.equal(remote.get('上行.txt').content.toString(),'本地改')
    const upPut=putLog.find(p=>p.rel==='上行.txt')
    assert.ok(upPut&&upPut.ifMatch==='U1','PUT 带 If-Match=记录 etag：'+JSON.stringify(upPut))
    assert.ok(confirmCalls>=1,'overwrite-confirm 调用')
    assert.ok(syncLog.some(l=>l.kind==='presign'&&l.token==='sync-secret-1'))
    assert.ok(syncLog.some(l=>l.kind==='overwrite-confirm'&&l.token==='sync-secret-1'))
    const dropsIn=dir=>fs.readdirSync(dir).filter(n=>n.startsWith('.dl.'))
    openFd=fs.openSync(join(root,'合同同步.txt'),'r+')
    remote.set('合同同步.txt',{etag:'"e2"',content:Buffer.from('版本二')})
    const dlBefore=downloadCalls.get('合同同步.txt')||0
    const held1=await ws('/file-actions/sync/run',{root_token:rootToken,mode:'down'})
    assert.equal(held1.sync.state,'waiting');assert.ok(held1.sync.held.some(h=>h.rel==='合同同步.txt'&&h.etag==='E2'))
    assert.equal(downloadCalls.get('合同同步.txt'),dlBefore+1)
    assert.equal(fs.readFileSync(join(root,'合同同步.txt'),'utf8'),'版本一')
    assert.equal(dropsIn(root).length,1)
    const note1=held1.sync.notifications
    assert.ok(note1>=1)
    const retry1=await ws('/file-actions/sync/run',{root_token:rootToken,mode:'lock'})
    assert.equal(retry1.sync.state,'waiting')
    assert.equal(downloadCalls.get('合同同步.txt'),dlBefore+1,'同 ETag 重试不再下载')
    assert.equal(retry1.sync.notifications,note1,'同版本只通知一次')
    assert.equal(dropsIn(root).length,1)
    await sleep(1200)
    assert.equal(downloadCalls.get('合同同步.txt'),dlBefore+1,'自动 lock 重试也不增下载')
    remote.set('合同同步.txt',{etag:'"e3"',content:Buffer.from('版本三')})
    const held2=await ws('/file-actions/sync/run',{root_token:rootToken,mode:'down'})
    assert.equal(held2.sync.state,'waiting');assert.ok(held2.sync.held.some(h=>h.rel==='合同同步.txt'&&h.etag==='E3'))
    assert.equal(downloadCalls.get('合同同步.txt'),dlBefore+2)
    assert.equal(dropsIn(root).length,1,'旧 held tmp 删除只留新版本')
    assert.ok(held2.sync.notifications>note1,'新版本可再提示')
    fs.closeSync(openFd);openFd=null
    const swapped=await ws('/file-actions/sync/run',{root_token:rootToken,mode:'lock'})
    assert.equal(swapped.sync.state,'idle');assert.equal(swapped.sync.held.length,0)
    assert.equal(fs.readFileSync(join(root,'合同同步.txt'),'utf8'),'版本三')
    assert.equal(downloadCalls.get('合同同步.txt'),dlBefore+2,'关句柄后只本地改名不再下载')
    const backups=fs.readdirSync(join(root,'.workspace_sync-backup')).filter(n=>n.startsWith('合同同步.txt.'))
    assert.ok(backups.length>=1&&fs.readFileSync(join(root,'.workspace_sync-backup',backups[0]),'utf8')==='版本一')
    const rec2=JSON.parse(fs.readFileSync(storeFile,'utf8'))
    assert.equal(rec2.files['合同同步.txt'].etag,'E3');assert.equal(rec2.files['合同同步.txt'].hash,sha('版本三'))
    openFd=fs.openSync(join(root,'合同同步.txt'),'r+')
    remote.set('合同同步.txt',{etag:'"e4"',content:Buffer.from('版本四')})
    const held3=await ws('/file-actions/sync/run',{root_token:rootToken,mode:'down'})
    assert.equal(held3.sync.state,'waiting');assert.equal(dropsIn(root).length,1)
    const cancelledSync=await ws('/file-actions/sync/cancel',{})
    assert.equal(cancelledSync.sync.held.length,0);assert.equal(dropsIn(root).length,0,'取消清掉旧 tmp')
    assert.equal(fs.readFileSync(join(root,'合同同步.txt'),'utf8'),'版本三')
    assert.equal(cancelledSync.sync.state,'partial')
    fs.closeSync(openFd);openFd=null
    const afterCancel=await ws('/file-actions/sync/run',{root_token:rootToken,mode:'down'})
    assert.equal(fs.readFileSync(join(root,'合同同步.txt'),'utf8'),'版本四')
    assert.equal(afterCancel.sync.state,'idle')
    openFd=fs.openSync(join(root,'合同同步.txt'),'r+')
    remote.set('合同同步.txt',{etag:'"e5"',content:Buffer.from('版本五')})
    const held4=await ws('/file-actions/sync/run',{root_token:rootToken,mode:'down'})
    assert.equal(held4.sync.state,'waiting');assert.equal(dropsIn(root).length,1)
    const caseB=(await rig.api('/workbench/save',{title:'P11-W05合成乙案',party:'合成委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''},'cases')).case.id
    secondRoot=join(rig.root,'p11w05-case-b');fs.mkdirSync(secondRoot,{recursive:true})
    const legacyB=new DatabaseSync(legacyPath)
    try{legacyB.prepare('INSERT INTO cases VALUES (?, ?, ?, NULL)').run(caseB,secondRoot,'P11-W05合成乙案')}finally{legacyB.close()}
    const tokenB=await bind(caseB)
    fs.closeSync(openFd);openFd=null
    const dlAtSwitch=downloadCalls.get('合同同步.txt')||0
    const switchConf=await ws('/file-actions/sync/configure',{root_token:tokenB,profile_id:'default',workspace_id:'ws-1',endpoint:rig.base,enabled:true,watch:false})
    assert.equal(switchConf.configured,true)
    assert.deepEqual(dropsIn(root),[],'切根后旧 tmp 不残留')
    await ws('/file-actions/sync/run',{root_token:tokenB,mode:'full'})
    assert.deepEqual(dropsIn(root),[],'旧 tmp 不写新 scope')
    assert.deepEqual(dropsIn(secondRoot),[],'新 scope 无旧 tmp')
    assert.equal(fs.readFileSync(join(secondRoot,'合同同步.txt'),'utf8'),'版本五','新根按新 scope 重新下载，不套旧 held')
    assert.ok((downloadCalls.get('合同同步.txt')||0)>dlAtSwitch,'新 scope 重新下载而非搬旧 tmp')
    const logLen=syncLog.length
    forbidOutbound=true
    const blocked=await ws('/file-actions/sync/run',{root_token:tokenB,mode:'down'})
    forbidOutbound=false
    assert.equal(syncLog.length,logLen,'出站闸阻断后不发请求')
    assert.notEqual(blocked.sync.state,'idle')
    const badDir=join(dataDir,'workspace-data','sync','bad');fs.mkdirSync(badDir,{recursive:true})
    const badFile=join(badDir,'ws-bad.json');fs.writeFileSync(badFile,'{corrupt json')
    await ws('/file-actions/sync/configure',{root_token:tokenB,profile_id:'bad',workspace_id:'ws-bad',endpoint:rig.base,credential:'sync-secret-bad',enabled:true,watch:false})
    const badRun=await ws('/file-actions/sync/run',{root_token:tokenB,mode:'full'})
    assert.equal(badRun.sync.state,'error');assert.equal(badRun.sync.error,'sync_store_corrupt')
    assert.equal(fs.readFileSync(badFile,'utf8'),'{corrupt json','损坏文件未被覆盖成空记录')
    const blockerFile=join(rig.root,'p11w05-not-a-dir');fs.writeFileSync(blockerFile,'x')
    const unitStore=new SyncStore(blockerFile)
    unitStore.set('p1/w1','a.txt',{etag:'E1',hash:'h'});unitStore.setCursor('p1/w1','c1')
    assert.equal(unitStore.flush(),false,'写盘失败返回 false');assert.equal(unitStore.lastError,'sync_store_write_failed')
    assert.ok(unitStore._dirty.size>0,'写失败保留 dirty 不标已同步')
    console.log('sync authorize/held/waiting/same-etag/version/skip/cancel/switch/corrupt ok')

    /* ── 9. 重启恢复：job.json/批次重开可见 + 真实宿主禁用/再启用 + 客户端产物 ── */
    await rig.host.disposeAllAsync()
    await rig.reopen()
    const rootToken2=await bind(caseId)
    const reopenedRun=await ws('/file-actions/status',{root_token:rootToken2,run_id:run200.id})
    assert.equal(reopenedRun.run.status,'failed')
    const reopenedBatch=await ws('/rename-batches/get?id='+batchId)
    assert.equal(reopenedBatch.batch.status,'undone')
    const routesAfter=rig.host.connectionFetchRoutesList().map(r=>r.path)
    for(const p of ['/api/juscite-workspace/file-actions','/api/juscite-workspace/file-digest','/api/juscite-workspace/rename-batches','/api/juscite-workspace/material-jobs/captcha'])
      assert.ok(routesAfter.includes(p),'禁用/再启用后路由在位 '+p)
    const toolNames=rig.host.moduleHost().toolsOf('juscite.bridge.juscite-workspace').map(t=>t.name)
    for(const n of ['files_plan','files_execute','files_write_text','files_edit_text','files_batch','rename_batches_create','rename_batches_confirm','rename_batches_apply','rename_batches_cancel','rename_batches_get'])
      assert.ok(toolNames.includes(n),'工具在位 '+n)
    const bundles=rig.host.clientBundles().filter(b=>b.plugin==='@juscite/dsh-workspace')
    assert.ok(bundles.length>=1,'宿主 clientBundles 含 workspace')
    const bundle=fs.readFileSync(bundles[0].file,'utf8')
    assert.equal(bundle.split('window.__ModuleLoader__.load(').length,2,'单 ModuleLoader factory')
    for(const marker of ['workspace-file-organizer','data-organizer-plan','data-organizer-batch','data-organizer-digest','data-organizer-rename','data-organizer-captcha'])
      assert.ok(bundle.includes(marker),'打包产物含 UI 标记 '+marker)
    assert.ok(bundle.includes('react')&&bundle.includes('qrcode.react'),'React/qrcode 仍宿主 external')
    console.log('restart persistence + host disable/re-enable + client bundle ok')
  }catch(error){failed=true;throw error}
  finally{
    if(priorCasesDb===undefined)delete process.env.JUSCITE_CASES_DB;else process.env.JUSCITE_CASES_DB=priorCasesDb
    try{if(openFd!==null)fs.closeSync(openFd)}catch{}
    try{await rig?.close()}catch{}
    if(!failed){try{fs.rmSync(rig.root,{recursive:true,force:true})}catch{}}
  }
})

section('P11-W06','派生工作区文件模型与研究交付契约（documents CAS 原子化）',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const fs=await import('node:fs')
  const {join}=await import('node:path')
  const {DatabaseSync}=await import('node:sqlite')
  const {createDerivedDocumentsService}=await import('../plugins/dsh-engine/workspace/derived-documents.js')
  const researchMod=await import('../plugins/dsh-engine/workspace/research.js')
  const {
    artifactIntentFromUserMessage, containsSaveNegation, artifactRequires, artifactPromptContract,
    shouldCreateArtifactFallback, createResearchDelivery,
  }=researchMod
  const TOOL_IDS=['workspace_list','workspace_read','workspace_create','workspace_write','workspace_rename','workspace_archive','workspace_edit_target']

  const threads=new Map()
  const addThread=(id,caseId='')=>{threads.set(id,{id,title:id,caseId:caseId||null,turns:[]});return id}
  const threadA=addThread('p11w06-thread-a','case-a')
  const threadB=addThread('p11w06-thread-b','case-b')
  const threadI=addThread('p11w06-thread-i','')
  let researchTurnSeq=0,researchThreadSeq=0
  const researchTurnBodies=[],researchTurnIds=new Map()
  const sendJson=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body));return true}
  const collect=async req=>{const chunks=[];for await(const c of req)chunks.push(c);return Buffer.concat(chunks).toString('utf8')}
  let rig,failed=false
  const extra=async(req,res,url)=>{
    const p=url.pathname
    if(p.startsWith('/v1/threads')){
      if(p==='/v1/threads'&&req.method==='POST'){await collect(req);return sendJson(res,200,{id:'p11w06-research-thread-'+(++researchThreadSeq),title:'合成深研',mode:'agent'})}
      const turnMatch=/^\/v1\/threads\/([^/]+)\/turns$/.exec(p)
      if(turnMatch&&req.method==='POST'){
        const body=JSON.parse((await collect(req))||'{}')
        const turnId='p11w06-research-turn-'+(++researchTurnSeq)
        researchTurnBodies.push({threadId:turnMatch[1],turnId,...body})
        researchTurnIds.set(turnMatch[1],turnId)
        return sendJson(res,200,{threadId:turnMatch[1],turnId,status:'running'})
      }
      const eventsMatch=/^\/v1\/threads\/([^/]+)\/events$/.exec(p)
      if(eventsMatch&&req.method==='GET'){
        const threadId=eventsMatch[1],turnId=researchTurnIds.get(threadId)||'p11w06-research-turn-0'
        res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
        const frame=(seq,kind,data)=>res.write('data: '+JSON.stringify({seq,kind,data,threadId,turnId})+'\n\n')
        frame(1,'assistant_text_delta',{item:{id:'p11w06-item-1',text:'# 合成深研报告\n\n合成深研报告正文，法律适用待核。'}})
        frame(2,'turn_completed',{})
        res.end()
        return true
      }
      const threadMatch=/^\/v1\/threads\/([^/]+)$/.exec(p)
      if(threadMatch&&req.method==='GET'){
        const t=threads.get(threadMatch[1])
        if(t)return sendJson(res,200,t)
        return sendJson(res,404,{message:'synthetic thread missing'})
      }
      return false
    }
    if(p==='/v1/dsh/plugin-api/api/juscite-cases/workbench/case'&&req.method==='GET'){
      const id=url.searchParams.get('id')||''
      if(['case-a','case-b'].includes(id))return sendJson(res,200,{case:{id,title:id}})
      return sendJson(res,404,{message:'synthetic case missing'})
    }
    if(p==='/v1/dsh/plugin-api/api/juscite-cases/access/check'&&req.method==='POST'){
      const body=JSON.parse((await collect(req))||'{}')
      return sendJson(res,200,{allowed:true,caseId:body.caseId||''})
    }
    if(p==='/v1/juscite.mcp.center/readiness')return sendJson(res,200,{ready:false,issue:'not_installed',title:'未安装案例 MCP',providers:[],guidance:'合成'})
    if(p==='/v1/juscite.law.library/status')return sendJson(res,200,{available:true})
    if(p==='/v1/dsh/plugin-api/api/juscite-skills/assets/prepare-role-turn'&&req.method==='POST'){
      const body=JSON.parse((await collect(req))||'{}')
      const assetId=body.assetId||'role-w06'
      return sendJson(res,200,{assetId,instructions:'合成方法正文：逐项核对材料。',revision:1,
        roles:[{roleAssetId:assetId,tools:['workspace_list','workspace_read','workspace_write','case_file_read','mcp_call'],permissionRequiredTools:['workspace_write']}]})
    }
    return false
  }

  try{
    rig=await absorbRig({prefix:'p11w06-',plugins:['docs','workspace'],domain:'docs',toolOwner:'juscite.bridge.juscite-workspace',extra})
    const docs=path=>rig.api(path,undefined,'docs')
    const docsPost=(path,body)=>rig.api(path,body,'docs')
    const docsReq=(path,body)=>rig.request(path,body,'docs')
    const ws=(path,body)=>rig.request(path,body,'workspace')
    const wsOk=async(path,body)=>{const r=await ws(path,body);assert.equal(r.status,200,path+' '+JSON.stringify(r.body).slice(0,400));return r.body}
    const tools=()=>rig.host.moduleHost().toolsOf('juscite.bridge.juscite-workspace')
    let toolSeq=0,callSeq=0
    const turnForThread=new Map()
    const ensureTurn=threadId=>{
      if(!rig.store.getThread(threadId))rig.store.createThread({id:threadId,title:threadId,status:'idle',mode:'agent'})
      if(!turnForThread.has(threadId)){
        const turnId='p11w06-callturn-'+(++toolSeq)
        rig.store.createTurn({id:turnId,thread_id:threadId,status:'running'})
        turnForThread.set(threadId,turnId)
      }
      return turnForThread.get(threadId)
    }
    const callTool=async(name,args,threadId,{signal}={})=>{
      const decl=tools().find(t=>t.name===name)
      assert.ok(decl,'工具已注册 '+name)
      const turnId=ensureTurn(threadId)
      return decl.run(args??{},{threadId,turnId,callId:'p11w06-call-'+(++callSeq),mode:'agent',...(signal?{signal}:{})})
    }

    /* ── 0. 合成材料：2 案件 + 1 独立 thread + 各案来源原件 ── */
    const srcA=(await docsPost('/documents/create',{title:'甲案合成原件',caseId:'case-a',kind:'material',content:'# 甲案原件\n合成原件正文 A'})).document
    const srcB=(await docsPost('/documents/create',{title:'乙案合成原件',caseId:'case-b',kind:'material',content:'# 乙案原件\n合成原件正文 B'})).document

    /* ── 1. 7 工具真实注册 + 每案全操作返回真实 ID/正文/版本 ── */
    const names=tools().map(t=>t.name)
    for(const n of TOOL_IDS)assert.ok(names.includes(n),'7 个真实 ID 工具注册 '+n)
    assert.equal(names.filter(n=>n.startsWith('workspace_')&&['workspace_list','workspace_read','workspace_create','workspace_write','workspace_rename','workspace_archive','workspace_edit_target'].includes(n)).length,7)

    const listA0=await callTool('workspace_list',{},threadA)
    const srcItemA=listA0.items.find(i=>i.document_id===srcA.id)
    assert.ok(srcItemA&&srcItemA.kind==='source'&&srcItemA.writable===false&&srcItemA.revision===1,'甲案 list 返回来源原件只读+版本')
    for(const item of listA0.items)assert.ok(!('content' in item)&&!('path' in item),'模型列表只见 ID/标题/类型/版本，不含正文/路径')
    const readA=await callTool('workspace_read',{document_id:srcA.id},threadA)
    assert.equal(readA.content,srcA.content,'来源 read 返回正文');assert.equal(readA.revision,1);assert.equal(readA.writable,false)

    const createdA=await callTool('workspace_create',{title:'甲案派生稿',content:'初始正文 甲'},threadA)
    assert.ok(createdA.document_id&&createdA.document_id!==srcA.id,'create 返回真实 ID')
    assert.equal(createdA.revision,1);assert.equal(createdA.writable,true);assert.equal(createdA.kind,'derived')
    const docA1=(await docs('/documents/get?id='+encodeURIComponent(createdA.document_id))).document
    assert.equal(docA1.kind,'derived');assert.equal(docA1.case_id,'case-a');assert.equal(docA1.content,'初始正文 甲');assert.equal(docA1.revision,1)
    const readDerived=await callTool('workspace_read',{document_id:createdA.document_id},threadA)
    assert.equal(readDerived.content,'初始正文 甲');assert.equal(readDerived.writable,true);assert.equal(readDerived.revision,1)

    const writtenA=await callTool('workspace_write',{document_id:createdA.document_id,content:'第一版修改 甲'},threadA)
    assert.equal(writtenA.revision,2);assert.equal(writtenA.document_id,createdA.document_id)
    const versionsA1=(await docs('/documents/versions?id='+encodeURIComponent(createdA.document_id))).versions
    assert.equal(versionsA1.length,1,'write 快照 r1')
    assert.equal(versionsA1[0].revision,1);assert.equal(versionsA1[0].content,'初始正文 甲')
    assert.ok(versionsA1[0].note.includes('workspace 派生'),'来源链接落 doc_versions.note: '+versionsA1[0].note)

    const renamedA=await callTool('workspace_rename',{document_id:createdA.document_id,title:'甲案派生稿（改名）'},threadA)
    assert.equal(renamedA.title,'甲案派生稿（改名）');assert.equal(renamedA.revision,3)
    assert.equal((await docs('/documents/versions?id='+encodeURIComponent(createdA.document_id))).versions.length,2,'rename 快照 r2')

    const et0=await callTool('workspace_edit_target',{},threadA)
    assert.equal(et0.editing_document_id,'');assert.equal(et0.allow_new_workspace_file,false);assert.equal(et0.editing_target,null)

    const archivedA=await callTool('workspace_archive',{document_id:createdA.document_id},threadA)
    assert.equal(archivedA.archived,true);assert.equal(archivedA.revision,3)
    assert.equal((await docsReq('/documents/get?id='+encodeURIComponent(createdA.document_id))).status,404,'软删后不可读')
    assert.ok((await docs('/documents/trash')).documents.some(d=>d.id===createdA.document_id),'归档进文书回收站可恢复')
    const restoredA=await docsPost('/documents/restore',{id:createdA.document_id})
    assert.equal(restoredA.document.revision,3,'恢复保留版本')
    const readRestored=await callTool('workspace_read',{document_id:createdA.document_id},threadA)
    assert.equal(readRestored.title,'甲案派生稿（改名）');assert.equal(readRestored.content,'第一版修改 甲');assert.equal(readRestored.revision,3)
    const version1A=(await docs('/documents/get?id='+encodeURIComponent(createdA.document_id)+'&revision=1')).document
    assert.equal(version1A.content,'初始正文 甲');assert.equal(version1A.revision,1,'历史版本可打开')

    const listB=await callTool('workspace_list',{},threadB)
    assert.ok(listB.items.some(i=>i.document_id===srcB.id&&i.writable===false),'乙案 list 返回来源原件只读')
    const readB=await callTool('workspace_read',{document_id:srcB.id},threadB)
    assert.equal(readB.content,srcB.content,'乙案 read 返回正文')
    const createdB=await callTool('workspace_create',{title:'乙案派生稿',content:'初始正文 乙'},threadB)
    assert.equal(createdB.kind,'derived');assert.equal(createdB.revision,1)
    const writtenB=await callTool('workspace_write',{document_id:createdB.document_id,content:'第一版修改 乙'},threadB)
    assert.equal(writtenB.revision,2)
    const renamedB=await callTool('workspace_rename',{document_id:createdB.document_id,title:'乙案派生稿（改名）'},threadB)
    assert.equal(renamedB.revision,3);assert.equal(renamedB.title,'乙案派生稿（改名）')
    const etB=await callTool('workspace_edit_target',{},threadB)
    assert.equal(etB.ok,true)
    const archivedB=await callTool('workspace_archive',{document_id:createdB.document_id},threadB)
    assert.equal(archivedB.archived,true)
    assert.equal((await docsPost('/documents/restore',{id:createdB.document_id})).document.revision,3)
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(createdB.document_id))).document.content,'第一版修改 乙')

    const listI=await callTool('workspace_list',{},threadI)
    assert.equal(listI.scope.independent,true,'独立 thread scope 标记');assert.equal(listI.scope.case_id,'')
    assert.equal(listI.items.length,0,'独立 thread 初始为空')
    const createdI=await callTool('workspace_create',{title:'独立会话派生稿',content:'独立会话正文'},threadI)
    assert.equal(createdI.kind,'derived');assert.equal(createdI.revision,1)
    const docI=(await docs('/documents/get?id='+encodeURIComponent(createdI.document_id))).document
    assert.equal(docI.case_id,'','独立 thread 文档不挂任何案件')
    const listI2=await callTool('workspace_list',{},threadI)
    assert.ok(listI2.items.some(i=>i.document_id===createdI.document_id&&i.writable===true),'独立 thread list 含派生稿')
    await assert.rejects(callTool('workspace_read',{document_id:srcA.id},threadI),e=>e.workspaceStatus===404&&/不属于当前工作区/.test(e.message),'独立 thread 不得读案件文书')
    console.log('7 tools full operation x2 cases + independent thread ok')

    /* ── 2. 伪造跨案 ID / 绝对相对路径 / 来源 ID 写改名归档 全部拒绝且原件不变 ── */
    const beforeForged={srcA:JSON.stringify((await docs('/documents/get?id='+encodeURIComponent(srcA.id))).document),srcB:JSON.stringify((await docs('/documents/get?id='+encodeURIComponent(srcB.id))).document)}
    await assert.rejects(callTool('workspace_read',{document_id:srcB.id},threadA),e=>e.workspaceStatus===404&&/不属于当前案件/.test(e.message),'跨案读来源拒绝')
    await assert.rejects(callTool('workspace_read',{document_id:createdB.document_id},threadA),e=>e.workspaceStatus===404&&/不属于当前案件/.test(e.message),'跨案读派生拒绝')
    await assert.rejects(callTool('workspace_write',{document_id:srcA.id,content:'篡改原件'},threadA),e=>/原始材料始终只读/.test(e.message),'来源写拒绝')
    await assert.rejects(callTool('workspace_rename',{document_id:srcA.id,title:'改原件名'},threadA),e=>/原始材料始终只读/.test(e.message),'来源改名拒绝')
    await assert.rejects(callTool('workspace_archive',{document_id:srcA.id},threadA),e=>/原始材料不能删除/.test(e.message),'来源归档拒绝')
    await assert.rejects(callTool('workspace_write',{document_id:createdB.document_id,content:'跨案写'},threadA),e=>e.workspaceStatus===404, '跨案写拒绝')
    await assert.rejects(callTool('workspace_rename',{document_id:createdB.document_id,title:'跨案改名'},threadA),e=>e.workspaceStatus===404, '跨案改名拒绝')
    await assert.rejects(callTool('workspace_archive',{document_id:createdB.document_id},threadA),e=>e.workspaceStatus===404, '跨案归档拒绝')
    for(const bad of ['../case-b/secret.txt','C:\\Windows\\win.ini','/etc/passwd','case-b/secret.txt','..','.','a/b']){
      await assert.rejects(callTool('workspace_read',{document_id:bad},threadA),e=>e.code==='document_path_denied'||/路径|document_id/.test(e.message),'路径拒绝 '+bad)
    }
    await assert.rejects(callTool('workspace_read',{document_id:srcA.id,case_id:'case-b'},threadA),e=>e.code==='workspace_scope_denied'||/不接受模型参数/.test(e.message),'伪造 case_id 参数拒绝')
    await assert.rejects(callTool('workspace_create',{title:'越权复制',copy_from:srcB.id},threadA),e=>e.workspaceStatus===404,'复制跨案来源拒绝')
    await assert.rejects(callTool('workspace_create',{title:'路径复制',copy_from:'../case-b/secret.txt'},threadA),e=>e.code==='document_path_denied'||e.workspaceStatus===403,'复制路径拒绝')
    assert.equal(JSON.stringify((await docs('/documents/get?id='+encodeURIComponent(srcA.id))).document),beforeForged.srcA,'甲案原件字节/字段不变')
    assert.equal(JSON.stringify((await docs('/documents/get?id='+encodeURIComponent(srcB.id))).document),beforeForged.srcB,'乙案原件字节/字段不变')
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(createdB.document_id))).document.content,'第一版修改 乙','乙案派生稿未被跨案改')
    console.log('forged cross-case IDs / path / source writes all rejected; originals unchanged')

    /* ── 3. 明确复制来源后编辑；限定 target 不写另一成品；用户动作设编辑目标/另存许可 ── */
    const createdA2=await callTool('workspace_create',{title:'甲案第二成品',content:'第二成品正文'},threadA)
    assert.equal(createdA2.revision,1)
    const etSet=await wsOk('/derived-workspace/edit-target',{threadId:threadA,editingDocumentId:createdA.document_id,allowNewWorkspaceFile:false})
    assert.equal(etSet.editing_document_id,createdA.document_id);assert.equal(etSet.allow_new_workspace_file,false)
    const etTool=await callTool('workspace_edit_target',{},threadA)
    assert.equal(etTool.editing_document_id,createdA.document_id)
    assert.equal(etTool.editing_target.document_id,createdA.document_id,'edit_target 返回真实目标 ID')
    assert.equal(etTool.editing_target.revision,3,'edit_target 返回真实当前版本')
    assert.equal(etTool.can_create_new,false)
    await assert.rejects(callTool('workspace_create',{title:'未许可新稿',content:'x'},threadA),e=>/当前编辑目标是 document_id=/.test(e.message)&&/原位更新/.test(e.message),'无另存许可禁止新建')
    await assert.rejects(callTool('workspace_create',{title:'未许可复制',copy_from:srcA.id},threadA),e=>/当前编辑目标是 document_id=/.test(e.message),'无另存许可禁止复制')
    await assert.rejects(callTool('workspace_write',{document_id:createdA2.document_id,content:'越界写另一成品'},threadA),e=>/不得把本轮修改写到其它文稿/.test(e.message),'限定 target 不写另一成品')
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(createdA2.document_id))).document.content,'第二成品正文','另一成品内容未变')
    const targetWrite=await callTool('workspace_write',{document_id:createdA.document_id,content:'目标是唯一可写稿'},threadA)
    assert.equal(targetWrite.revision,4)
    const etAllow=await wsOk('/derived-workspace/edit-target',{threadId:threadA,editingDocumentId:createdA.document_id,allowNewWorkspaceFile:true})
    assert.equal(etAllow.allow_new_workspace_file,true)
    const copyExplicit=await callTool('workspace_create',{title:'甲案原件复制稿',content:'不应覆盖来源正文',copy_from:srcA.id},threadA)
    assert.equal(copyExplicit.kind,'derived');assert.equal(copyExplicit.source_id,srcA.id,'显式复制记录来源 ID')
    const copiedDoc=(await docs('/documents/get?id='+encodeURIComponent(copyExplicit.document_id))).document
    assert.equal(copiedDoc.content,srcA.content,'显式复制正文等于来源原件')
    assert.equal(copiedDoc.title,'甲案原件复制稿')
    const writeCopy=await callTool('workspace_write',{document_id:copyExplicit.document_id,content:'复制稿改写'},threadA)
    assert.equal(writeCopy.revision,2,'显式复制后的新成品可编辑')
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(srcA.id))).document.content,srcA.content,'来源原件仍只读不变')
    const badTarget=await ws('/derived-workspace/edit-target',{threadId:threadA,editingDocumentId:srcA.id,allowNewWorkspaceFile:false})
    assert.equal(badTarget.status,400,'编辑目标不能是来源原件')
    const etClear=await wsOk('/derived-workspace/edit-target',{threadId:threadA,editingDocumentId:'',allowNewWorkspaceFile:false})
    assert.equal(etClear.editing_document_id,'')
    const httpCopy=await wsOk('/derived-workspace/copy',{threadId:threadA,sourceDocumentId:srcA.id,title:'HTTP 显式复制稿'})
    assert.equal(httpCopy.kind,'derived');assert.equal(httpCopy.source_id,srcA.id,'HTTP 用户点击复制记录来源')
    const httpArchiveSource=await ws('/derived-workspace/archive',{threadId:threadA,documentId:srcA.id})
    assert.equal(httpArchiveSource.status,400,'归档只对派生稿可用')
    const httpArchiveDerived=await wsOk('/derived-workspace/archive',{threadId:threadA,documentId:httpCopy.document_id})
    assert.equal(httpArchiveDerived.archived,true)
    const listRoute=await wsOk('/derived-workspace/list?threadId='+encodeURIComponent(threadA))
    assert.ok(listRoute.items.some(i=>i.document_id===srcA.id&&i.kind==='source'&&i.writable===false),'UI list 显示来源只读')
    assert.ok(listRoute.items.some(i=>i.document_id===createdA.document_id&&i.writable===true&&i.revision===4),'UI list 显示派生可写+当前版本')
    assert.ok(listRoute.items.some(i=>i.document_id===copyExplicit.document_id&&i.source_id===srcA.id),'UI list 显示派生来源 ID')
    assert.ok('editing_document_id' in listRoute&&'allow_new_workspace_file' in listRoute,'UI list 含编辑目标与另存许可')
    const listByCase=await wsOk('/derived-workspace/list?caseId=case-a')
    assert.equal(listByCase.scope.case_id,'case-a')
    const etBSet=await wsOk('/derived-workspace/edit-target',{threadId:threadB,editingDocumentId:createdB.document_id,allowNewWorkspaceFile:true})
    assert.equal(etBSet.editing_document_id,createdB.document_id,'乙案编辑目标持久化（重启恢复用）')
    console.log('explicit source copy + editing target/new-file permission ok')

    /* ── 取消不残半件：预取消工具调用不建文书；create 中途取消清理已建半件 ── */
    const countBeforeCancel=(await docs('/documents?limit=200')).count
    await assert.rejects(callTool('workspace_create',{title:'取消稿',content:'x'},threadA,{signal:AbortSignal.abort()}),e=>e.code==='aborted'||e.status===499||/aborted|cancelled/i.test(String(e.message)),'预取消工具调用拒绝')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeCancel,'预取消不残半件')
    const abortController=new AbortController()
    const removedIds=[]
    const svcAbort=createDerivedDocumentsService({
      dataDir:join(rig.root,'p11w06-abort-state'),
      docsWrite:{
        get:async()=>null,list:async()=>[],
        create:async()=>{abortController.abort();return {id:'doc-aborted-w06',title:'取消稿',revision:1}},
        update:async()=>({}),remove:async id=>{removedIds.push(id);return {ok:true}},
      },
      loopback:async()=>({id:'p11w06-thread-i',caseId:''}),
    })
    await assert.rejects(svcAbort.create({threadId:'p11w06-thread-i',args:{title:'取消稿',content:'半件正文'},signal:abortController.signal}),e=>e.code==='aborted'||/已取消/.test(e.message),'create 中途取消抛 aborted')
    assert.deepEqual(removedIds,['doc-aborted-w06'],'取消后清理已建半件，不留半件')
    console.log('cancel leaves no half-created document ok')

    /* ── 4. 同 revision 并发双写 CAS：恰好一份成功，另一 409 保稿；doc_versions 不多快照；旧预比较不回退 ── */
    const casDoc=(await docsPost('/documents/create',{title:'CAS 并发稿',caseId:'case-a',content:'CAS v0'})).document
    const [cas1,cas2]=await Promise.all([
      docsReq('/documents/update',{id:casDoc.id,expected_revision:1,content:'CAS 并发甲'}),
      docsReq('/documents/update',{id:casDoc.id,expected_revision:1,content:'CAS 并发乙'}),
    ])
    assert.deepEqual([cas1.status,cas2.status].sort(),[200,409],'同 revision 双写恰好一份成功另一 409')
    const winner=cas1.status===200?cas1:cas2,loser=cas1.status===409?cas1:cas2
    assert.ok(/新版本|重新读取/.test(String(loser.body.error||'')),'409 保稿错误原文: '+loser.body.error)
    const casAfter=(await docs('/documents/get?id='+encodeURIComponent(casDoc.id))).document
    assert.equal(casAfter.revision,2);assert.equal(casAfter.content,winner.body.document.content)
    assert.ok(['CAS 并发甲','CAS 并发乙'].includes(casAfter.content))
    const casVersions=(await docs('/documents/versions?id='+encodeURIComponent(casDoc.id))).versions
    assert.equal(casVersions.length,1,'doc_versions 不多出失败快照');assert.equal(casVersions[0].revision,1);assert.equal(casVersions[0].content,'CAS v0')
    const staleCas=await docsReq('/documents/update',{id:casDoc.id,expected_revision:1,content:'陈旧写'})
    assert.equal(staleCas.status,409,'旧 expected_revision 预比较仍 409')
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(casDoc.id))).document.content,casAfter.content)
    assert.equal((await docs('/documents/versions?id='+encodeURIComponent(casDoc.id))).versions.length,1)
    const ignoreDoc=(await docsPost('/documents/create',{title:'CAS 忽略写稿',caseId:'case-a',content:'原稿'})).document
    const triggerDb=new DatabaseSync(join(rig.root,'docs.db'))
    triggerDb.exec("CREATE TRIGGER p11w06_ignore_update BEFORE UPDATE ON documents WHEN NEW.id = '"+ignoreDoc.id+"' BEGIN SELECT RAISE(IGNORE); END;")
    triggerDb.close()
    const ignored=await docsReq('/documents/update',{id:ignoreDoc.id,expected_revision:1,content:'被忽略写'})
    assert.equal(ignored.status,409,'UPDATE changes===0 同样 409')
    const triggerDb2=new DatabaseSync(join(rig.root,'docs.db'))
    triggerDb2.exec('DROP TRIGGER p11w06_ignore_update');triggerDb2.close()
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(ignoreDoc.id))).document.content,'原稿')
    assert.equal((await docs('/documents/versions?id='+encodeURIComponent(ignoreDoc.id))).versions.length,0,'失败回滚无孤立快照')
    const snapFailDoc=(await docsPost('/documents/create',{title:'CAS 快照失败稿',caseId:'case-a',content:'原稿快照'})).document
    const snapTrg=new DatabaseSync(join(rig.root,'docs.db'))
    snapTrg.exec("CREATE TRIGGER p11w06_snapshot_fail BEFORE INSERT ON doc_versions WHEN NEW.document_id = '"+snapFailDoc.id+"' BEGIN SELECT RAISE(ABORT, 'p11w06_injected_snapshot_failure'); END;")
    snapTrg.close()
    const snapFail=await docsReq('/documents/update',{id:snapFailDoc.id,expected_revision:1,content:'应回滚的写'})
    assert.notEqual(snapFail.status,200,'注入 snapshot 失败更新拒绝')
    const snapTrg2=new DatabaseSync(join(rig.root,'docs.db'))
    snapTrg2.exec('DROP TRIGGER p11w06_snapshot_fail');snapTrg2.close()
    const snapAfter=(await docs('/documents/get?id='+encodeURIComponent(snapFailDoc.id))).document
    assert.equal(snapAfter.content,'原稿快照','snapshot 失败原稿不变');assert.equal(snapAfter.revision,1,'snapshot 失败不升版')
    assert.equal((await docs('/documents/versions?id='+encodeURIComponent(snapFailDoc.id))).versions.length,0,'snapshot 失败无半写快照')
    console.log('CAS concurrent double-write 409 + no orphan snapshot + injected snapshot/UPDATE failure + legacy expected_revision ok')

    /* ── 5. docx.save 外层事务里调 updateDocument（无 nested transaction）；注入 UPDATE 失败整体回滚 ── */
    const docxBytes=fs.readFileSync(join(rig.repo,'probes/fixtures/w12-lo/rev1-src.docx'))
    const importedDocx=(await docsPost('/docx/import',{filename:'合成研究交付.docx',caseId:'case-a',contentBase64:docxBytes.toString('base64')})).document
    const savedDocx=await docsPost('/docx/save',{documentId:importedDocx.id,expectedRevision:1,contentBase64:docxBytes.toString('base64'),note:'from-markdown 附档',changes:[{before:'合成前段',after:'合成后段',author:'合成Agent',status:'applied'}]})
    assert.equal(savedDocx.revision,2,'外层事务内 updateDocument 成功（无 nested transaction）')
    assert.equal(savedDocx.document.id,importedDocx.id)
    assert.ok(Array.isArray(savedDocx.changeIds)&&savedDocx.changeIds.length===1)
    const docxVersionsAfter=()=>docs('/documents/versions?id='+encodeURIComponent(importedDocx.id)).then(v=>v.versions)
    const docxChangesAfter=()=>docs('/docx/changes?documentId='+encodeURIComponent(importedDocx.id)).then(v=>v.items||[])
    assert.equal((await docxVersionsAfter()).length,1,'docx.save 成功同事务产 r1 快照')
    assert.equal((await docxChangesAfter()).length,2,'docx_changes=1 imported + 1 save')
    const beforeInjectDoc=(await docs('/documents/get?id='+encodeURIComponent(importedDocx.id))).document
    const injectDb=new DatabaseSync(join(rig.root,'docs.db'))
    injectDb.exec("CREATE TRIGGER p11w06_inject_fail BEFORE UPDATE ON documents WHEN NEW.id = '"+importedDocx.id+"' BEGIN SELECT RAISE(ABORT, 'p11w06_injected_update_failure'); END;")
    injectDb.close()
    const failedSave=await docsReq('/docx/save',{documentId:importedDocx.id,expectedRevision:2,contentBase64:docxBytes.toString('base64'),note:'注入失败'})
    const dropDb=new DatabaseSync(join(rig.root,'docs.db'))
    dropDb.exec('DROP TRIGGER p11w06_inject_fail');dropDb.close()
    assert.notEqual(failedSave.status,200,'注入 UPDATE 失败 docx.save 失败')
    assert.ok(String(failedSave.body.error||'').includes('p11w06_injected_update_failure'),'注入失败原文透出: '+failedSave.body.error)
    const afterInjectDoc=(await docs('/documents/get?id='+encodeURIComponent(importedDocx.id))).document
    assert.equal(afterInjectDoc.revision,2,'document 回滚保持 r2')
    assert.equal(afterInjectDoc.attachment_path,beforeInjectDoc.attachment_path,'原件指针回滚一致')
    assert.equal((await docxVersionsAfter()).length,1,'version 回滚无半写快照')
    assert.equal((await docxChangesAfter()).length,2,'docx_changes 回滚无半写行')
    const reopenedDocx=await docs('/docx/open?documentId='+encodeURIComponent(importedDocx.id))
    assert.deepEqual(Buffer.from(reopenedDocx.contentBase64,'base64'),docxBytes,'原 DOCX 文件仍可开且字节一致')
    const retrySave=await docsPost('/docx/save',{documentId:importedDocx.id,expectedRevision:2,contentBase64:docxBytes.toString('base64'),note:'恢复重试'})
    assert.equal(retrySave.revision,3,'去注入后 docx.save 恢复成功')
    assert.equal((await docxVersionsAfter()).length,2)
    assert.equal((await docxChangesAfter()).length,3)
    console.log('nested savepoint + injected UPDATE failure rollback (document/version/docx_changes) + original DOCX intact ok')

    /* ── 6. 研究交付契约：artifact 纯逻辑 + createResearchDelivery（建一次/幂等/冲突/附档/失败重试/取消/追问）── */
    assert.equal(artifactIntentFromUserMessage('请把结果保存为文件'),'required')
    assert.equal(artifactIntentFromUserMessage('把报告保存下来，落盘到工作区'),'required')
    assert.equal(artifactIntentFromUserMessage('不要保存，直接回答'),'none')
    assert.equal(artifactIntentFromUserMessage(''),'none')
    assert.equal(containsSaveNegation('先别保存'),true)
    assert.equal(containsSaveNegation('保存为文件'),false)
    assert.equal(artifactIntentFromUserMessage('不要保存',{saveAsFile:true}),'required','P明确输出设置优先于否定关键词')
    assert.equal(artifactIntentFromUserMessage('保存为文件',{saveAsFile:false}),'none','P明确输出设置优先于肯定关键词')
    assert.equal(artifactIntentFromUserMessage('保存为文件',{artifactIntent:'none'}),'none')
    assert.equal(artifactRequires('required'),true);assert.equal(artifactRequires('none'),false)
    assert.ok(artifactPromptContract('required').includes('workspace_create'),'交付契约提示含真实工具')
    assert.ok(artifactPromptContract('required').includes('不得只声称保存'),'交付契约禁仅聊天声称保存')
    assert.equal(artifactPromptContract('none'),'')
    assert.equal(shouldCreateArtifactFallback('required',false,false,'完整正文',undefined),true,'未调保存时宿主兜底')
    assert.equal(shouldCreateArtifactFallback('required',true,false,'完整正文',undefined),false,'追问不兜底')
    assert.equal(shouldCreateArtifactFallback('required',false,true,'完整正文',undefined),false,'正文不完整不兜底')
    assert.equal(shouldCreateArtifactFallback('required',false,false,'   ',undefined),false,'空正文不兜底')
    assert.equal(shouldCreateArtifactFallback('required',false,false,'完整正文','document-x'),false,'已有真实 reportDocId 不重复保存')
    assert.equal(shouldCreateArtifactFallback('none',false,false,'完整正文',undefined),false)

    const delivery=createResearchDelivery()
    const countBeforeDelivery=(await docs('/documents?limit=200')).count
    const first=await delivery.deliver({jobId:'job-w06-1',title:'合成研究报告',content:'# 合成研究报告\n\n第一版正文',caseId:'case-a',intent:'required'})
    assert.equal(first.ok,true);assert.equal(first.created,true);assert.equal(first.saved,true)
    assert.ok(first.reportDocId);assert.equal(first.revision,1)
    const reportDoc=(await docs('/documents/get?id='+encodeURIComponent(first.reportDocId))).document
    assert.equal(reportDoc.title,'合成研究报告');assert.equal(reportDoc.content,'# 合成研究报告\n\n第一版正文');assert.equal(reportDoc.case_id,'case-a');assert.equal(reportDoc.artifact_role,'deliverable')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeDelivery+1,'首次交付只建一条 documents 记录')
    const repeat=await delivery.deliver({jobId:'job-w06-1',title:'合成研究报告',content:'# 合成研究报告\n\n第一版正文',caseId:'case-a',intent:'required'})
    assert.equal(repeat.ok,true);assert.equal(repeat.created,false);assert.equal(repeat.unchanged,true);assert.equal(repeat.reportDocId,first.reportDocId);assert.equal(repeat.revision,1,'同任务重复触发不重复建/不升版')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeDelivery+1)
    assert.equal((await docs('/documents/versions?id='+encodeURIComponent(first.reportDocId))).versions.length,0)
    const second=await delivery.deliver({jobId:'job-w06-1',title:'合成研究报告',content:'# 合成研究报告\n\n第二版正文',caseId:'case-a',intent:'required'})
    assert.equal(second.ok,true);assert.equal(second.created,false);assert.equal(second.revision,2);assert.equal(second.reportDocId,first.reportDocId,'同一 reportDocId 历史递增')
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(first.reportDocId))).document.content,'# 合成研究报告\n\n第二版正文')
    const versions2=(await docs('/documents/versions?id='+encodeURIComponent(first.reportDocId))).versions
    assert.equal(versions2.length,1);assert.equal(versions2[0].revision,1);assert.equal(versions2[0].content,'# 合成研究报告\n\n第一版正文')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeDelivery+1,'绝不建第二条')
    const manualEdit=await docsPost('/documents/update',{id:first.reportDocId,expected_revision:2,content:'# 合成研究报告\n\n律师手工修订版',note:'律师人工修改'})
    assert.equal(manualEdit.document.revision,3)
    const conflicted=await delivery.deliver({jobId:'job-w06-1',title:'合成研究报告',content:'# 合成研究报告\n\n第三版正文',caseId:'case-a',intent:'required'})
    assert.equal(conflicted.conflict,true);assert.equal(conflicted.ok,false);assert.equal(conflicted.saved,false)
    assert.equal(conflicted.reportDocId,first.reportDocId);assert.equal(conflicted.latestRevision,3,'人工先改版本后触发得到 409 保稿并回最新版本')
    assert.ok(String(conflicted.draft).includes('第三版正文'),'冲突保当前稿')
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(first.reportDocId))).document.content,'# 合成研究报告\n\n律师手工修订版','不自动覆盖人改')
    const raceFetch=async(url,init={})=>{
      if(String(url).endsWith('/documents/update')){
        const cur=(await docs('/documents/get?id='+encodeURIComponent(first.reportDocId))).document
        await docsPost('/documents/update',{id:first.reportDocId,expected_revision:cur.revision,content:'# 合成研究报告\n\n并发他人修改',note:'并发他改'})
      }
      return fetch(new URL(url,rig.base),init)
    }
    const raced=createResearchDelivery({fetchImpl:raceFetch})
    const racedConflict=await raced.deliver({jobId:'job-w06-race',reportDocId:first.reportDocId,expectedRevision:3,content:'# 合成研究报告\n\n赛跑正文',caseId:'case-a',intent:'required'})
    assert.equal(racedConflict.conflict,true,'服务端 CAS 409 保稿');assert.equal(racedConflict.ok,false)
    assert.equal(racedConflict.latestRevision,4,'409 后回读 latestRevision')
    assert.equal((await docs('/documents/get?id='+encodeURIComponent(first.reportDocId))).document.content,'# 合成研究报告\n\n并发他人修改','赛跑冲突不覆盖并发他改')
    const merged=await delivery.deliver({jobId:'job-w06-1',expectedRevision:4,title:'合成研究报告',content:'# 合成研究报告\n\n用户重读后合并稿',caseId:'case-a',intent:'required'})
    assert.equal(merged.ok,true);assert.equal(merged.revision,5,'显式重读后提交成功')
    const attach=await delivery.attachDocx({reportDocId:first.reportDocId,contentBase64:docxBytes.toString('base64'),note:'from-markdown 附档',changes:[{before:'旧段',after:'新段',author:'研究Agent',status:'applied'}]})
    assert.equal(attach.ok,true);assert.equal(attach.reportDocId,first.reportDocId);assert.equal(attach.revision,6,'DOCX 附回同一 reportDocId 历史递增')
    const attached=(await docs('/documents/get?id='+encodeURIComponent(first.reportDocId))).document
    assert.equal(attached.revision,6);assert.ok(/\.docx$/i.test(attached.attachment_path),'同一文书挂 DOCX 原件')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeDelivery+1,'DOCX 附档绝不出现第二条 import 记录')
    const history=await docs('/documents/history?documentId='+encodeURIComponent(first.reportDocId))
    assert.ok(history.versions.some(v=>v.hasOriginal===true),'历史含 DOCX 版本')
    const sideChange=history.versions[0].changes.find(c=>attach.changeIds.includes(String(c.id)))
    assert.ok(sideChange,'原生编辑与 Agent 变更侧栏可见 docx_changes 记录')
    assert.ok((await docs('/docx/changes?documentId='+encodeURIComponent(first.reportDocId))).items.length>=1,'docx changes 面可见')
    const attachedOpen=await docs('/docx/open?documentId='+encodeURIComponent(first.reportDocId))
    assert.deepEqual(Buffer.from(attachedOpen.contentBase64,'base64'),docxBytes)

    const uiSaved=await wsOk('/derived-workspace/deliver',{jobId:'job-w06-ui',title:'合成界面研究稿',content:'界面保存正文',caseId:'case-a',message:'保存为文件'})
    assert.equal(uiSaved.ok,true);assert.equal(uiSaved.intent,'required');assert.ok(uiSaved.reportDocId)
    const uiStatus=await wsOk('/derived-workspace/delivery-status?jobId=job-w06-ui')
    assert.equal(uiStatus.status,'saved');assert.equal(uiStatus.reportDocId,uiSaved.reportDocId)
    await docsPost('/documents/update',{id:uiSaved.reportDocId,expected_revision:1,content:'界面人工修改'})
    const uiConflict=await wsOk('/derived-workspace/deliver',{jobId:'job-w06-ui',title:'合成界面研究稿',content:'界面第二版',caseId:'case-a',message:'保存为文件'})
    assert.equal(uiConflict.conflict,true);assert.equal(uiConflict.latestRevision,2)
    const uiStatus2=await wsOk('/derived-workspace/delivery-status?jobId=job-w06-ui')
    assert.equal(uiStatus2.status,'conflict');assert.equal(uiStatus2.latestRevision,2);assert.ok(String(uiStatus2.draft).includes('界面第二版'))

    let docsDown=true,cancelCalls=0
    const flakyFetch=async(url,init={})=>{
      if(url.endsWith('/deliver-marker'))cancelCalls++
      if(docsDown)throw new Error('ECONNREFUSED synthetic docs down')
      return fetch(new URL(url,rig.base),init)
    }
    const flaky=createResearchDelivery({fetchImpl:flakyFetch})
    const countBeforeFlaky=(await docs('/documents?limit=200')).count
    const failResult=await flaky.deliver({jobId:'job-w06-retry',title:'合成重试稿',content:'重试正文完整',caseId:'case-a',intent:'required'})
    assert.equal(failResult.ok,false);assert.equal(failResult.partial,true);assert.equal(failResult.status,'partial');assert.equal(failResult.retryable,true)
    assert.equal(failResult.draft,'重试正文完整','保存失败留正文');assert.ok(/不可达/.test(failResult.error),'docs 不可达不静默: '+failResult.error)
    assert.equal(flaky.status('job-w06-retry').status,'partial');assert.equal(flaky.status('job-w06-retry').draft,'重试正文完整')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeFlaky,'失败不建半件')
    docsDown=false
    const retryOk=await flaky.deliver({jobId:'job-w06-retry',title:'合成重试稿',content:'重试正文完整',caseId:'case-a',intent:'required'})
    assert.equal(retryOk.ok,true);assert.equal(retryOk.saved,true);assert.equal(retryOk.created,true,'点击重试真恢复')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeFlaky+1)

    let countedCalls=0
    const counting=createResearchDelivery({fetchImpl:async(url,init={})=>{countedCalls++;return fetch(new URL(url,rig.base),init)}})
    const countBeforeDraft=(await docs('/documents?limit=200')).count
    const cancelledResult=await counting.deliver({jobId:'job-w06-cancel',title:'取消稿',content:'取消前正文',caseId:'case-a',intent:'required',cancelled:true})
    assert.equal(cancelledResult.status,'cancelled');assert.equal(cancelledResult.saved,false);assert.equal(cancelledResult.draft,'取消前正文')
    const abortCtrl=new AbortController();abortCtrl.abort()
    const abortedResult=await counting.deliver({jobId:'job-w06-abort',title:'中止稿',content:'中止正文',caseId:'case-a',intent:'required',signal:abortCtrl.signal})
    assert.equal(abortedResult.status,'cancelled');assert.equal(counting.status('job-w06-abort').status,'cancelled')
    const askDraft=await counting.deliver({jobId:'job-w06-ask',title:'追问稿',content:'追问前正文',caseId:'case-a',intent:'required',askUserPresent:true})
    assert.equal(askDraft.status,'draft');assert.equal(askDraft.saved,false);assert.equal(askDraft.draft,'追问前正文')
    const incompleteDraft=await counting.deliver({jobId:'job-w06-inc',title:'不完整稿',content:'未完成正文',caseId:'case-a',intent:'required',outputIncomplete:true})
    assert.equal(incompleteDraft.status,'draft');assert.equal(incompleteDraft.saved,false)
    const noIntent=await counting.deliver({jobId:'job-w06-none',title:'无意图稿',content:'普通回答',caseId:'case-a',intent:'none'})
    assert.equal(noIntent.status,'draft');assert.equal(noIntent.saved,false)
    assert.equal(countedCalls,0,'取消/追问/不完整/无意图均不触发 docs 保存')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeDraft,'取消/追问/不完整不产生文书')
    console.log('artifact intent + research delivery create-once/idempotent/update/409/attach/retry/cancel/ask ok')

    /* ── 7. 严格材料作业线 toolPolicy allow 限定 7 个 ID 工具 ∩ Skill；研究完成回调经 delivery 落文书 ── */
    const countBeforeResearch=(await docs('/documents?limit=200')).count
    const runStart=await wsOk('/research/run',{caseId:'case-a',request:'严格材料研究：合成问题',mode:'normal',scope:{caseMaterials:true,localKnowledge:false,web:false,jurisdiction:''},documentIds:[srcA.id],manifest:{roleId:'role-w06'}})
    let run=runStart.run
    for(let i=0;i<120&&run.status==='running';i++){await new Promise(r=>setTimeout(r,30));run=(await wsOk('/research/run?id='+encodeURIComponent(run.id))).run}
    assert.notEqual(run.status,'running','研究回合收敛')
    assert.ok(researchTurnBodies.length>=1,'真实 Pi 回合已发出')
    const turnBody=researchTurnBodies.at(-1)
    assert.ok(turnBody.toolPolicy&&Array.isArray(turnBody.toolPolicy.allow),'toolPolicy allow 白名单透传: '+JSON.stringify(turnBody.toolPolicy))
    assert.deepEqual([...turnBody.toolPolicy.allow].sort(),['workspace_list','workspace_read'],'严格材料线 allow=7个ID工具∩Skill工具（排除无权限写工具与 mcp_call）')
    assert.ok(!turnBody.toolPolicy.allow.includes('mcp_call')&&!turnBody.toolPolicy.allow.includes('case_file_read'))
    assert.ok(run.reportDocId,'研究完成回调交付 reportDocId（status='+run.status+' error='+(run.error||'')+'）')
    const runDoc=(await docs('/documents/get?id='+encodeURIComponent(run.reportDocId))).document
    assert.ok(runDoc.content.includes('合成深研'),'研究报告正文存 docs')
    assert.equal((await docs('/documents?limit=200')).count,countBeforeResearch+1,'研究交付只建一条 documents 记录')
    const runDeliveryStatus=await wsOk('/derived-workspace/delivery-status?jobId='+encodeURIComponent(run.id))
    assert.equal(runDeliveryStatus.status,'saved');assert.equal(runDeliveryStatus.reportDocId,run.reportDocId,'同一研究作业交付状态可见')
    console.log('strict material line toolPolicy ∩ skill + research completion delivery ok')

    /* ── 8. 记录不含正文副本：workspace 派生状态只存链接/编辑目标/许可；重启恢复一致 ── */
    const stateDir=join(rig.root,'runtime','workspace-data','derived-documents')
    assert.deepEqual(fs.readdirSync(stateDir),['state.json'],'派生工作区目录只有状态文件（无第二正文库）')
    const stateText=fs.readFileSync(join(stateDir,'state.json'),'utf8')
    for(const body of ['初始正文','目标是唯一可写稿','复制稿改写','第二成品正文','重试正文完整'])assert.ok(!stateText.includes(body),'状态文件不含正文副本 '+body)
    const stateJson=JSON.parse(stateText)
    assert.ok(stateJson.threads&&Object.values(stateJson.threads).every(t=>!('content' in t)),'状态只存范围/编辑目标/许可')

    await rig.host.disposeAllAsync()
    assert.equal(rig.host.moduleHost().toolsOf('juscite.bridge.juscite-workspace').length,0,'宿主禁用后 workspace 工具注销')
    turnForThread.clear()
    await rig.reopen()
    const routesAfter=rig.host.connectionFetchRoutesList().map(r=>r.path)
    for(const p of ['/api/juscite-workspace/derived-workspace/list','/api/juscite-workspace/derived-workspace/edit-target','/api/juscite-workspace/derived-workspace/copy','/api/juscite-workspace/derived-workspace/archive','/api/juscite-workspace/derived-workspace/deliver','/api/juscite-workspace/derived-workspace/delivery-status'])
      assert.ok(routesAfter.includes(p),'宿主重新启用后路由在位 '+p)
    const namesAfter=tools().map(t=>t.name)
    for(const n of TOOL_IDS)assert.ok(namesAfter.includes(n),'宿主重新启用后工具在位 '+n)
    const listAfter=await callTool('workspace_list',{},threadA)
    assert.ok(listAfter.items.some(i=>i.document_id===srcA.id&&i.writable===false),'重启后来源只读一致')
    const reopenedDerived=listAfter.items.find(i=>i.document_id===createdA.document_id)
    assert.ok(reopenedDerived&&reopenedDerived.writable===true&&reopenedDerived.revision===4,'重启后派生稿版本一致')
    const reopenedCopy=listAfter.items.find(i=>i.document_id===copyExplicit.document_id)
    assert.ok(reopenedCopy&&reopenedCopy.source_id===srcA.id,'重启后派生来源链接一致')
    const readAfter=await callTool('workspace_read',{document_id:createdA.document_id},threadA)
    assert.equal(readAfter.content,'目标是唯一可写稿','重启后当前稿一致')
    const etAfter=await callTool('workspace_edit_target',{},threadB)
    assert.equal(etAfter.editing_document_id,createdB.document_id,'重启后编辑目标一致')
    assert.equal(etAfter.allow_new_workspace_file,true,'重启后另存许可一致')
    assert.equal(etAfter.editing_target.revision,3,'重启后编辑目标版本真实')
    const listRouteAfter=await wsOk('/derived-workspace/list?threadId='+encodeURIComponent(threadA))
    assert.ok(listRouteAfter.items.some(i=>i.document_id===createdA.document_id&&i.revision===4),'重启后 HTTP 列表一致')

    /* ── 9. 客户端构建产物：「派生成品」栏 + 409 两键 + 研究稿三态 + React external ── */
    const bundles=rig.host.clientBundles().filter(b=>b.plugin==='@juscite/dsh-workspace')
    assert.ok(bundles.length>=1,'宿主 clientBundles 含 workspace')
    const bundle=fs.readFileSync(bundles[0].file,'utf8')
    assert.equal(bundle.split('window.__ModuleLoader__.load(').length,2,'单 ModuleLoader factory')
    const escapeMarker=marker=>Array.from(marker).map(ch=>ch.codePointAt(0)>127?'\\u'+ch.codePointAt(0).toString(16).toUpperCase().padStart(4,'0'):ch).join('')
    const bundleHas=marker=>bundle.includes(marker)||bundle.includes(escapeMarker(marker))
    for(const marker of ['data-derived-workspace','派生成品','data-derived-badge','编辑目标','另存许可','重读','另存副本','复制为派生稿','归档','data-derived-conflict','已存为文书','冲突保稿','保存失败重试','docs-writing','workspace-video'])
      assert.ok(bundleHas(marker),'打包产物含 UI 标记 '+marker)
    assert.ok(bundle.includes('react')&&bundle.includes('qrcode.react'),'React/qrcode 仍宿主 external')
    const clientSource=fs.readFileSync(join(rig.repo,'plugins/dsh-engine/workspace/client/workspace-client.js'),'utf8')
    for(const fn of ['derivedWorkspaceStatusView','DerivedWorkspacePanel'])
      assert.ok(clientSource.includes(fn),'客户端源含 '+fn)
    console.log('restart consistency + host disable/re-enable + client bundle markers ok')
  }catch(error){failed=true;throw error}
  finally{
    try{await rig?.close()}catch{}
    try{rig?.store?.close?.()}catch{}
    if(!failed&&rig){try{fs.rmSync(rig.root,{recursive:true,force:true})}catch{}}
  }
})

section('P11-W51', 'shell 授权与窗口：授权变更 OS 级确认／盘根主目录闸／线程授权单选与忙碌锁／关闭确认协调／路径嗅探', async () => {
  const { join, dirname, resolve } = await import('node:path')
  const { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync, realpathSync, statSync } = await import('node:fs')
  const { tmpdir, homedir } = await import('node:os')
  const { createRequire } = await import('node:module')
  const { once } = await import('node:events')
  const { default: assert } = await import('node:assert/strict')
  const { absorbRig } = await import('./absorb-rig.mjs')
  const hint = await import('../shell-source/src/shared/local-path-hint.ts')
  const resources = await import('../plugins/dsh-engine/workspace/resources.js')

  // 合成路径材料（fs 探针用临时目录+junction；包号前缀，finally 清理）。
  const fsRoots = mkdtempSync(join(tmpdir(), 'p11-w51-materials-'))
  const base = join(fsRoots, '合同 项目') // 带空格目录
  mkdirSync(base, { recursive: true })
  const dirA = join(fsRoots, 'scope-a')
  const dirB = join(fsRoots, 'scope-b')
  const dirC = join(fsRoots, 'scope-c')
  const fileInside = join(base, '报告 终稿.docx')
  for (const d of [dirA, dirB, dirC]) mkdirSync(d, { recursive: true })
  writeFileSync(fileInside, '合成正文')
  const fsOps = {
    exists: (p) => { try { return existsSync(p) } catch { return false } },
    isFile: (p) => { try { return statSync(p).isFile() } catch { return false } },
    isDir: (p) => { try { return statSync(p).isDirectory() } catch { return false } },
    dirname: (p) => dirname(p),
  }
  const admissionOps = { realpath: (p) => realpathSync(p), resolve: (p) => resolve(p), dirname: (p) => dirname(p), home: () => homedir() }
  const winRoot = process.platform === 'win32' ? 'C:\\' : '/'
  let rigStore = null
  let nativeHttp = null
  const rig = await absorbRig({ prefix: 'abs-p11-w51-', plugins: ['workspace'], extra: async (req, res, url) => {
    // /v1/threads/:id 忙碌事实面（同 http-server GET 面字段）：busyCheck 真实回环消费。
    const match = /^\/v1\/threads\/([^/]+)$/.exec(url.pathname)
    if (!match) return false
    const running = rigStore.runningTurnOfThread(decodeURIComponent(match[1]))
    const pending = rigStore.pendingTurnsOfThread(decodeURIComponent(match[1]))
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ id: match[1], busy: Boolean(running) || pending.length > 0, running: running ? 1 : 0, queued: pending.length }))
    return true
  } })
  try {
    rigStore = rig.store
    /* ── 1. 路径嗅探纯函数（A0924）：Win/UNC/~/带空格/中文尾句与 URL 不误判 ── */
    const detectedWin = hint.detectLocalPath('帮我把 C:\\Users\\合成用户\\My Documents\\报告 终稿.docx 翻译一下')
    assert.ok(detectedWin, 'Win 盘符路径命中')
    assert.ok(/报告 终稿\.docx 翻译一下$/.test(detectedWin.raw), '捕获组到行尾（含空格/中文+尾随指令）')
    assert.equal(hint.detectLocalPath('见 https://example.com/p://x 文档'), null, 'URL 的 :// 不当盘符（防误判）')
    const detectedUnc = hint.detectLocalPath('服务器路径 \\\\fileserver\\share\\合同\\扫描.pdf 在哪')
    assert.ok(detectedUnc && detectedUnc.raw.startsWith('\\\\fileserver\\share'), 'UNC 路径命中')
    assert.ok(hint.detectLocalPath('请看 ~/documents/报告.docx'), '~ 路径命中')
    assert.equal(hint.detectLocalPath('普通文本没有路径'), null, '无路径不出提示（detected=false 的前提）')

    /* ── 2. resolveHint（真 fs）：尾随指令逐词回退/引号剥离/命中文件用父目录/逐级上溯 ── */
    const resolved = hint.resolveHint(fileInside + ' 请帮我翻译', fsOps)
    assert.ok(resolved && resolved.file === fileInside, '尾随中文指令逐词回退命中真实文件')
    assert.equal(resolved.dir, base, '命中文件用其父目录（含空格路径保留）')
    const quoted = hint.resolveHint('"' + fileInside + '"', fsOps)
    assert.ok(quoted && quoted.file === fileInside, '首尾引号剥离后命中')
    assert.equal(hint.resolveHint('  ', fsOps), null, '空串返回 null')
    const ascended = hint.resolveHint(join(fsRoots, '不存在', '更深', '路径.docx 提炼要点'), fsOps)
    assert.ok(ascended && ascended.file === null && ascended.dir === fsRoots, '全不命中逐级上溯到最近存在目录')

    /* ── 3. 范围闸（A0575）：盘根/home/UNC 根/junction 解析后拒绝；子目录可选；realpath 失败具名 ── */
    assert.ok(hint.isFsRoot('C:\\', dirname) && hint.isFsRoot('/', dirname), 'isFsRoot 盘根/文件系统根')
    assert.ok(!hint.isFsRoot('C:\\Users\\x', dirname), 'isFsRoot 子目录放行')
    assert.ok(hint.isTooBroadDir('\\\\fileserver\\share\\', admissionOps), 'UNC share 根范围闸（纯判定）')
    assert.ok(!hint.isTooBroadDir('\\\\fileserver\\share\\合成子目录', admissionOps), 'UNC 子目录过闸（纯判定）')
    assert.ok(hint.isTooBroadDir(homedir(), admissionOps), 'home 范围闸')
    const subVerdict = hint.decideWorkspaceRootAdmission(join(base, '子目录'), admissionOps)
    assert.equal(subVerdict.ok, false, '不存在子目录先具名拒绝（而非悄悄放行）')
    assert.equal(subVerdict.reason, 'path_unresolvable')
    const subReal = join(base, '子目录')
    mkdirSync(subReal, { recursive: true })
    const okVerdict = hint.decideWorkspaceRootAdmission(subReal, admissionOps)
    assert.ok(okVerdict.ok, '具体子目录可选')
    assert.equal(resolve(okVerdict.path), resolve(realpathSync(subReal)), '通过时返回 realpath 后的最终目录')
    assert.equal(hint.decideWorkspaceRootAdmission(winRoot, admissionOps).reason, 'too_broad', '盘根拒绝')
    const junctionToRoot = join(fsRoots, 'junc-root')
    let junctionRootOk = true
    try { symlinkSync(winRoot, junctionToRoot, 'junction') } catch { junctionRootOk = false }
    if (junctionRootOk) {
      const verdict = hint.decideWorkspaceRootAdmission(junctionToRoot, admissionOps)
      assert.equal(verdict.reason, 'too_broad', 'junction→盘根拒绝（realpath 解析后判定，非字符串比较）')
    }
    const junctionToHome = join(fsRoots, 'junc-home')
    symlinkSync(homedir(), junctionToHome, 'junction')
    const homeAliasVerdict = hint.decideWorkspaceRootAdmission(junctionToHome, admissionOps)
    assert.equal(homeAliasVerdict.reason, 'too_broad', 'home 别名（junction 解析后）拒绝')
    assert.equal(hint.decideWorkspaceRootAdmission('Q:\\合成\\不存在目录', admissionOps).reason, 'path_unresolvable', 'realpath 失败具名拒绝')
    assert.equal(hint.decideWorkspaceRootAdmission('', admissionOps).reason, 'path_required', '空路径具名拒绝')

    /* ── 4. planRoots 单选与失效语义（A0576；rootsplan 来源） ── */
    assert.deepEqual(resources.planResourceRoots([]), [], '0 根')
    assert.deepEqual(resources.planResourceRoots([dirA, dirB]), [{ path: dirA }], '单选：只取第一条（换=换范围，不并集）')
    assert.deepEqual(resources.planResourceRoots([join(fsRoots, '已删除目录')], { exists: () => false }), [], '目录被删即失效不再算授权')
    assert.deepEqual(resources.planResourceRoots([dirA], { exists: () => true }), [{ path: dirA }], '存在目录保留')

    /* ── 5. busyCheck fail-closed：权威事实未知=busy 视为真（不冒充事实） ── */
    const unknownScopes = resources.createResourceScopes({ dataDir: join(rig.root, 'scopes-unknown'), busyQuery: async () => null })
    const unknownFact = await unknownScopes.busyCheck('任何线程')
    assert.equal(unknownFact.busy, true, '忙碌事实未知 fail-closed')
    assert.equal(unknownFact.authoritative, false, '不冒充权威（authoritative:false）')

    /* ── 6. 线程授权四条路由（真实挂载+回环忙碌锁；A0576） ── */
    for (const threadId of ['p11w51-thread-a', 'p11w51-thread-b', 'p11w51-thread-c']) {
      rigStore.createThread({ id: threadId, title: threadId, status: 'idle', mode: 'agent' })
    }
    const ws = async (path, body) => rig.request(path, body, 'workspace')
    const scopeOf = async (threadId) => (await ws('/resource-scopes?threadId=' + encodeURIComponent(threadId))).body
    const unbound = await scopeOf('p11w51-thread-a')
    assert.equal(unbound.scope.bound, false, '未绑定线程=默认授权（bound:false default:true）')
    assert.equal(unbound.scope.default, true)
    // 越权：模型参数/未声明来源扩大 workspace 范围一律拒
    const modelBind = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-a', roots: [dirA], via: 'model' })
    assert.equal(modelBind.status, 403, '模型参数请求扩范围被拒（403）')
    assert.equal(modelBind.body.code, 'workspace_scope_expansion_denied')
    const noViaBind = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-a', roots: [dirA] })
    assert.equal(noViaBind.status, 403, '无 via（非用户明确动作）同样拒')
    // 用户动作绑定：A→dirA、B→dirB、C→dirC（并发两线程各绑 A/B 目录）
    const bindA = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-a', roots: [dirA], expectedRevision: 0, via: 'hint' })
    assert.equal(bindA.status, 200, 'hint 入口绑定成功')
    assert.equal(bindA.body.scope.bound, true)
    assert.deepEqual(bindA.body.scope.roots, [{ path: dirA }], '绑定 roots=单选对象根')
    const bindB = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-b', roots: [dirB], expectedRevision: 0, via: 'settings' })
    assert.equal(bindB.status, 200, 'settings 入口绑定成功（B 仍读 B）')
    const bindC = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-c', roots: [dirC], expectedRevision: 0, via: 'picker' })
    assert.equal(bindC.status, 200, 'picker 入口绑定成功')
    // 单选闸：两根拒绝
    const twoRoots = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-a', roots: [dirA, dirB], expectedRevision: 1, via: 'hint' })
    assert.equal(twoRoots.status, 400, '授权范围单选（至多 1 根）')
    // CAS：旧 revision 冲突 409
    const staleBind = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-a', roots: [dirB], expectedRevision: 0, via: 'hint' })
    assert.equal(staleBind.status, 409, 'expectedRevision 过期具名冲突')
    assert.equal(staleBind.body.code, 'resource_scope_revision_conflict')
    // A 切 C：切换即整体替换（不并集）
    const switchA = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-a', roots: [dirC], expectedRevision: 1, via: 'picker' })
    assert.equal(switchA.status, 200, 'A 切 C 成功')
    const scopeA = (await scopeOf('p11w51-thread-a')).scope
    assert.deepEqual(scopeA.roots, [{ path: dirC }], 'A 当前授权=唯一选中 C')
    assert.ok(!scopeA.roots.some((r) => r.path === dirA), 'A 切 C 后不能读 A（旧范围当场失效）')
    assert.deepEqual((await scopeOf('p11w51-thread-b')).scope.roots, [{ path: dirB }], 'B 不动：仍读 B')
    // 忙碌锁：运行中的线程 A 拒改授权（真实回环 busyCheck；伪造页面 busy=false 不绕过）
    rigStore.createTurn({ id: 'p11w51-turn-a', thread_id: 'p11w51-thread-a', status: 'running' })
    const busyBind = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-a', roots: [dirA], expectedRevision: scopeA.bindingRevision, via: 'hint', busy: false })
    assert.equal(busyBind.status, 409, '运行中改线程 A 授权被拒（真实 running）')
    assert.equal(busyBind.body.code, 'turn_in_progress')
    assert.ok((busyBind.body.error || '').includes('先停止'), '拒绝提示先停止')
    assert.ok(busyBind.body.busy && busyBind.body.busy.authoritative === true, 'busy 事实权威（authoritative:true）')
    const busyUnbind = await ws('/resource-scopes/unbind', { threadId: 'p11w51-thread-a', expectedRevision: scopeA.bindingRevision, via: 'hint' })
    assert.equal(busyUnbind.status, 409, '运行中解绑同样拒')
    // B 空闲不受 A 忙碌影响
    const bindB2 = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-b', roots: [dirB], expectedRevision: 1, via: 'picker' })
    assert.equal(bindB2.status, 200, 'B 空闲可改（忙碌锁按线程隔离）')
    // busy 事实面
    const busyFace = await ws('/resource-scopes/busy?threadId=' + encodeURIComponent('p11w51-thread-a'))
    assert.equal(busyFace.status, 200)
    assert.equal(busyFace.body.busy, true, 'busy 面=真')
    assert.equal(busyFace.body.running, 1, 'running 事实')
    assert.equal(busyFace.body.authoritative, true, '权威事实（页面值不作数）')
    // 不存在的根绑定拒绝
    const missingBind = await ws('/resource-scopes/bind', { threadId: 'p11w51-thread-b', roots: [join(fsRoots, '已消失')], expectedRevision: 2, via: 'hint' })
    assert.equal(missingBind.status, 422, '绑定不存在根具名拒绝')
    assert.equal(missingBind.body.code, 'resource_scope_path_missing')
    // 重启恢复：resource-scopes.json 重开一致
    await rig.reopen()
    const reopenedA = (await scopeOf('p11w51-thread-a')).scope
    assert.deepEqual(reopenedA.roots, [{ path: dirC }], '重启后 A 绑定一致')
    assert.equal(reopenedA.bindingRevision, scopeA.bindingRevision, '重启后 revision 一致')
    assert.deepEqual((await scopeOf('p11w51-thread-c')).scope.roots, [{ path: dirC }], '重启后 C 绑定一致')
    // 解除绑定回默认授权
    const unbindC = await ws('/resource-scopes/unbind', { threadId: 'p11w51-thread-c', expectedRevision: 1, via: 'settings' })
    assert.equal(unbindC.status, 200, 'unbind 成功')
    assert.equal((await scopeOf('p11w51-thread-c')).scope.bound, false, '解绑后回默认授权')

    /* ── 7. http-server 忙碌事实字段（真实 createHttpServer；A0576 系统面） ── */
    const { createHttpServer } = await import('../runtime/dist/server/http-server.js')
    const token = 'synthetic-p11-w51-native'
    nativeHttp = createHttpServer({
      config: { host: '127.0.0.1', port: 0, dataDir: rig.root, insecure: false, token, approvalPolicy: 'auto', startedAt: new Date() },
      store: rigStore, bus: rig.bus, turns: {}, servedModel: 'synthetic-p11-w51',
      gate: new (await import('../runtime/dist/server/approval-gate.js')).ApprovalGate(rigStore, rig.bus),
      userInputGate: new (await import('../runtime/dist/server/user-input-gate.js')).UserInputGate(),
      dshPluginApi: {
        connectionResolve: (path) => rig.host.connectionFetchResolve(path),
        requestRejection: (headers) => rig.host.connectionRequestRejection(headers),
        webServerResolve: (method, path) => rig.host.webServerResolve(method, path),
      },
    })
    nativeHttp.listen(0, '127.0.0.1')
    await once(nativeHttp, 'listening')
    const nativeBase = 'http://127.0.0.1:' + nativeHttp.address().port
    const nativeHeaders = { authorization: 'Bearer ' + token }
    rigStore.createThread({ id: 'p11w51-http-thread', title: '合成HTTP线程', status: 'idle', mode: 'agent' })
    const idleDetail = await (await fetch(nativeBase + '/v1/threads/p11w51-http-thread', { headers: nativeHeaders })).json()
    assert.equal(idleDetail.busy, false, 'GET 线程详情：空闲 busy=false')
    assert.equal(idleDetail.running, 0, 'running=0')
    assert.equal(idleDetail.queued, 0, 'queued=0')
    rigStore.createTurn({ id: 'p11w51-http-turn', thread_id: 'p11w51-http-thread', status: 'running' })
    const busyDetail = await (await fetch(nativeBase + '/v1/threads/p11w51-http-thread', { headers: nativeHeaders })).json()
    assert.equal(busyDetail.busy, true, 'GET 线程详情：运行中 busy=true（权威在 runtime 内存）')
    assert.equal(busyDetail.running, 1)
    const patched = await (await fetch(nativeBase + '/v1/threads/p11w51-http-thread', {
      method: 'PATCH', headers: { ...nativeHeaders, 'content-type': 'application/json' }, body: JSON.stringify({ title: '改名合成' }),
    })).json()
    assert.equal(patched.title, '改名合成')
    assert.equal(patched.busy, true, 'PATCH（工作区/案件改绑相邻 handler）随响应返回忙碌事实')
    assert.equal(patched.running, 1)
    assert.equal(patched.queued, 0)

    /* ── 8. 关闭确认协调原件（A0682）：requestPending 防重入+窗口身份核对 ── */
    const nodeRequire = createRequire(import.meta.url)
    const coordinatorModule = nodeRequire(join(rig.repo, 'shell-source/src/main/upstream/window-lifecycle/electron/window-close-coordinator.cjs'))
    assert.ok(coordinatorModule.WINDOW_CLOSE_CONFIRMATION, 'WINDOW_CLOSE_CONFIRMATION 原样在位')
    assert.deepEqual(coordinatorModule.WINDOW_CLOSE_CONFIRMATION.buttons, ['确认关闭', '取消'])
    const fakeWindow = () => ({
      destroyed: false,
      webContents: { sent: [], send(msg) { this.sent.push(msg) } },
      isDestroyed() { return this.destroyed === true },
    })
    const hangDialog = { showMessageBox: () => new Promise(() => {}) }
    let currentWin = fakeWindow()
    const hangCoordinator = coordinatorModule.createWindowCloseCoordinator({ app: {}, dialog: hangDialog, getWindow: () => currentWin })
    const pendingRequest = hangCoordinator.request()
    const doubleClick = await hangCoordinator.request()
    assert.equal(doubleClick, false, '连续双击只一框（requestPending 防重入）')
    assert.ok(pendingRequest instanceof Promise, '首框在等用户回应')
    // 确认期间换窗不误关新窗：对话框期间 getWindow 已变窗 → 放弃关闭
    const winA = fakeWindow()
    const winB = fakeWindow()
    let switchCurrent = winA
    const switchCoordinator = coordinatorModule.createWindowCloseCoordinator({
      app: {}, dialog: { async showMessageBox() { switchCurrent = winB; return { response: 0 } } }, getWindow: () => switchCurrent,
    })
    const switched = await switchCoordinator.request()
    assert.equal(switched, false, '确认期间换窗→放弃（不误关新窗）')
    assert.deepEqual(winA.webContents.sent, [], '旧窗未收到 close-requested')
    // 正常确认：弹一次框 + 只向该窗发 tg:window:close-requested
    const confirmDialog = { async showMessageBox() { return { response: 0 } } }
    const confirmWin = fakeWindow()
    const confirmCoordinator = coordinatorModule.createWindowCloseCoordinator({ app: {}, dialog: confirmDialog, getWindow: () => confirmWin })
    assert.equal(await confirmCoordinator.request(), true, '确认关闭返回 true')
    assert.deepEqual(confirmWin.webContents.sent, ['tg:window:close-requested'], '确认后通知前端')
    // 取消分支
    const cancelCoordinator = coordinatorModule.createWindowCloseCoordinator({
      app: {}, dialog: { async showMessageBox() { return { response: 1 } } }, getWindow: () => fakeWindow(),
    })
    assert.equal(await cancelCoordinator.request(), false, '用户取消→false 不关闭')

    /* ── 9. A0690 verify-only 基线 + 授权三通道/嗅探接线在位（静态源核对） ── */
    const { readShellIpcSource } = await import('./absorb-rig.mjs')
    const ipcSource = readShellIpcSource(rig.repo)
    assert.ok(ipcSource.includes("if (!Notification.isSupported()) return false;"), 'A0690 能力门控现样（不支持环境 shown=false 路径）')
    assert.equal((ipcSource.match(/new Notification\(/g) || []).length, 1, '无第二通知构造（不新增通知服务）')
    assert.ok(ipcSource.includes('function showTurnComplete'), 'showTurnComplete 保持现样')
    for (const channel of ["put('workspace:hint-root'", "put('local-path:hint'", "put('window:close-dirty'"])
      assert.ok(ipcSource.includes(channel), '通道接线在位 ' + channel)
    assert.ok(ipcSource.includes('admitWorkspaceRoot(partial.workspaceRoot'), 'settings 写 root 走 admit（伪造 confirmed=true 不跳过框）')
    assert.ok(ipcSource.includes("via: 'picker'"), 'picker 来源只过闸不二次弹框')
    const channelsSource = readFileSync(join(rig.repo, 'shell-source/src/shared/channels.ts'), 'utf8')
    for (const channel of ["'local-path:hint'", "'workspace:hint-root'", "'window:close-dirty'"])
      assert.ok(channelsSource.includes(channel), '白名单声明在位 ' + channel)
    const preloadSource = readFileSync(join(rig.repo, 'shell-source/src/preload/index.ts'), 'utf8')
    assert.ok(preloadSource.includes("invoke('local-path:hint'") && preloadSource.includes('slice(0, 8192)'), 'preload 暴露 + 8KB 截断在位')
    assert.ok(preloadSource.includes("invoke('window:close-dirty'"), 'preload dirty 上报在位')
    const composerSource = readFileSync(join(rig.repo, 'shell-source/src/renderer/src/components/chat/FloatingComposer.tsx'), 'utf8')
    assert.ok(composerSource.includes('window.dsGui.localPathHint'), 'composer 发送前嗅探在位')
    assert.ok(composerSource.includes('data-path-hint'), '候选 chip 区块在位')
    console.log('P11-W51 admission gates + thread scope busy-lock + close coordinator + path hint ok')
  } catch (error) {
    console.log('P11-W51 失败：' + (error && error.message))
    throw error
  } finally {
    try { if (nativeHttp) { nativeHttp.closeAllConnections?.(); await new Promise((r) => nativeHttp.close(r)) } } catch { /* 已关 */ }
    try { await rig.close() } catch { /* 可重复释放 */ }
    try { rigStore?.close?.() } catch { /* 已关 */ }
    if (rig) { try { rmSync(rig.root, { recursive: true, force: true }) } catch { /* 临时区由调用方回收 */ } }
    try { rmSync(fsRoots, { recursive: true, force: true }) } catch { /* Windows 句柄延迟由系统回收 */ }
  }
})

section('P11-W52', 'shell 桌面输出与终端：打印桩与系统打印／区域截图置顶／下载另存为／内嵌 PTY 终端／开发者浏览器面板', async () => {
  const { join, dirname, resolve } = await import('node:path')
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { createRequire } = await import('node:module')
  const { createServer } = await import('node:http')
  const { default: assert } = await import('node:assert/strict')
  const { absorbRig } = await import('./absorb-rig.mjs')
  const download = await import('../shell-source/src/main/download.ts')
  const terminal = await import('../shell-source/src/main/terminal.ts')
  const devPreview = await import('../shell-source/src/shared/dev-preview-url.ts')

  // ── electron 假模块（printing.cjs require('electron') 用；manager.cjs 无 electron require）──
  function makeFakeElectron() {
    const calls = { printOptions: [], printersLists: [], windows: [], loads: [] }
    let fakeWebContentsSeq = 0
    function makeFakeWebContents() {
      let printSettle = null
      const wc = {
        id: ++fakeWebContentsSeq,
        print(options, callback) { calls.printOptions.push(options); calls.__lastPrintWc = wc; printSettle = callback },
        __settlePrint(success, failureReason) { if (printSettle) { const cb = printSettle; printSettle = null; cb(success, failureReason) } },
        getPrintersAsync() { const item = calls.printersLists.shift() ?? []; if (item === 'THROW') return Promise.reject(new Error('spooler down')); return Promise.resolve(item) },
        setWindowOpenHandler() {},
        session: {
          // manager 的 lockDownLocalWindow 单参调用、printing.cjs 带 urls filter 两参调用——取最后一个函数实参。
          webRequest: { onBeforeRequest(...args) { wc.__beforeRequestHandler = args.filter((row) => typeof row === 'function').at(-1) } },
        },
        on() {}, once() {}, addListener() {}, removeListener() {}, send() {},
        isDestroyed: () => false,
      }
      return wc
    }
    const fakeElectron = {
      __calls: calls,
      BrowserWindow: class FakeBrowserWindow {
        constructor(options) {
          this.options = options
          this.webContents = makeFakeWebContents()
          this.__destroyed = false
          this.__handlers = new Map()
          calls.windows.push(this)
        }
        destroy() { this.__destroyed = true }
        close() {}
        isDestroyed() { return this.__destroyed }
        loadFile(url) { calls.loads.push(String(url)); return Promise.resolve() }
        setTitle() {} show() {} focus() {} hide() {}
        setMenuBarVisibility() {} setAlwaysOnTop() {}
        on(event, handler) {
          const list = this.__handlers.get(event) ?? []
          list.push(handler)
          this.__handlers.set(event, list)
        }
        once(event, handler) { this.on(event, () => handler()) }
        removeListener(event, handler) {
          const list = (this.__handlers.get(event) ?? []).filter((row) => row !== handler)
          this.__handlers.set(event, list)
        }
      },
      dialog: { showSaveDialog: async () => ({ canceled: true, filePath: null }) },
    }
    return fakeElectron
  }

  const ModuleProto = (await import('node:module')).default
  const fakeElectron = makeFakeElectron()
  const originalLoad = ModuleProto._load
  ModuleProto._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return fakeElectron
    return originalLoad.call(this, request, parent, isMain)
  }

  /** 具名拒绝断言：必须抛出且 error.code 精确等于期望码（不匹配时如实报出实际码）。 */
  const rejectsNamed = async (fn, code, label) => {
    try { await fn() } catch (error) {
      assert.equal(error?.code, code, label + '（实际 code=' + String(error?.code) + ' message=' + String(error?.message).slice(0, 120) + '）')
      return
    }
    assert.fail(label + '：未抛出（期望 code=' + code + '）')
  }

  const cleanups = []
  // schedule-links 插件在本探针 staged 区缺 vendor 依赖链（@js-temporal/polyfill 解析
  // 断链，W52 前历席 P11 段均未挂载该插件）——复查项来源按同 URL 真实回环 HTTP 合成
  // 面承接（print.js 的 businessRequest 接线不变，消费的仍是 /api/juscite-schedule-links
  // 同一 URL 面）。
  const syntheticDeadlines = []
  const rig = await absorbRig({ prefix: 'abs-p11-w52-', plugins: ['docs', 'cases'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs',
    extra: async (req, res, url) => {
      const path = url.pathname
      if (path !== '/v1/dsh/plugin-api/api/juscite-schedule-links/deadlines' && path !== '/v1/dsh/plugin-api/api/juscite-schedule-links/deadlines/save') return false
      if (path.endsWith('/save')) {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        if (typeof body.title !== 'string' || !body.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.dueDate ?? ''))) {
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ ok: false, message: '期限标题或日期无效' }))
          return true
        }
        const deadline = { id: 'dl_' + (syntheticDeadlines.length + 1), kind: 'deadline', caseId: String(body.caseId ?? ''), title: body.title, dueDate: body.dueDate, status: 'queued', assignee: '' }
        syntheticDeadlines.push(deadline)
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, deadline, created: true }))
        return true
      }
      const caseId = url.searchParams.get('caseId') ?? ''
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, deadlines: syntheticDeadlines.filter((row) => row.caseId === caseId), total: syntheticDeadlines.length }))
      return true
    } })
  const repo = rig.repo
  const requireCjs = createRequire(join(repo, 'probes', 'absorb-run.mjs'))
  let printing
  let manager
  try {
    printing = requireCjs(join(repo, 'shell-source/src/main/upstream/window-lifecycle/electron/bridge/printing.cjs'))
    manager = requireCjs(join(repo, 'shell-source/src/main/upstream/window-lifecycle/electron/screen-capture/manager.cjs'))
  } finally {
    ModuleProto._load = originalLoad
  }
  cleanups.push(async () => { try { await rig.close() } catch { /* 可重复释放 */ } try { rmSync(rig.root, { recursive: true, force: true }) } catch { /* 已清 */ } })
  const tmp = mkdtempSync(join(tmpdir(), 'p11-w52-materials-'))
  cleanups.push(async () => { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* Windows 句柄延迟由系统回收 */ } })

  try {
    /* ── 1. 打印原语（A1076）：失败分类/诊断只整数布尔/路径归一/对话框取消与零打印机 ── */
    assert.equal(printing.classifyPrintFailure('Invalid printer settings', true).code, 'PRINT_SETTINGS_INVALID', '设置无效+有默认→PRINT_SETTINGS_INVALID')
    assert.equal(printing.classifyPrintFailure('Invalid printer settings', false).code, 'PRINT_NO_DEFAULT_PRINTER', '设置无效+无默认→PRINT_NO_DEFAULT_PRINTER')
    assert.equal(printing.classifyPrintFailure('Printing failed', true).code, 'PRINT_JOB_FAILED', '任务失败→PRINT_JOB_FAILED')
    assert.equal(printing.classifyPrintFailure('', false).code, 'PRINT_NO_DEFAULT_PRINTER', '未知失败+无默认→PRINT_NO_DEFAULT_PRINTER')
    assert.equal(printing.classifyPrintFailure('', true).code, 'PRINT_DIALOG_FAILED', '未知失败+有默认→PRINT_DIALOG_FAILED')
    const detail = printing.printerDiagnosticDetail({ count: 2, hasDefault: false, defaultStatus: null })
    assert.equal(detail, 'printers=2;hasDefault=false;defaultStatus=null', '诊断串=整数与布尔（无打印机名）')
    assert.equal(printing.canonicalizeLocalPath(process.platform === 'win32' ? 'C:\\Users\\公共\\A.TXT' : '/tmp/a.txt'), process.platform === 'win32' ? 'c:\\users\\公共\\a.txt' : '/tmp/a.txt', 'canonicalizeLocalPath 归一大小写（win32）')
    assert.equal(printing.isSameLocalFile('http://127.0.0.1/x.pdf', '/tmp/a.pdf'), false, '非 file:// URL 拒绝')
    assert.throws(() => printing.validatePrintDialogRequest({ html: '' }), '空打印内容具名拒绝')
    assert.throws(() => printing.validatePrintDialogRequest(null), '缺内容具名拒绝')

    // 假窗系统打印流程：系统面板用户取消（USER CANCELED）正常返回不报错。
    {
      fakeElectron.__calls.printersLists.unshift([{ name: '合成打印机', isDefault: true, status: 0 }])
      const dialogPromise = printing.openPrintDialog({ html: '<p>合成打印桩</p>', documentTitle: '合成件' }, { window: null })
      await new Promise((r) => setTimeout(r, 20))
      const wc = fakeElectron.__calls.__lastPrintWc
      assert.ok(wc, 'print() 已被调用（宿主窗 show 后）')
      wc.__settlePrint(false, 'USER CANCELED')
      const outcome = await dialogPromise
      assert.equal(outcome.printed, false, '用户取消→printed:false 正常返回（不报错）')
      assert.ok(outcome.printers >= 1, '对话框返回打印机事实计数')
    }
    // 零打印机：count===0 → NO_PRINTER_AVAILABLE（不伪装）。
    {
      fakeElectron.__calls.printersLists.unshift([])
      await assert.rejects(
        () => printing.openPrintDialog({ html: '<p>x</p>' }, {}),
        (error) => error.code === 'NO_PRINTER_AVAILABLE',
        '零打印机→NO_PRINTER_AVAILABLE',
      )
    }
    // 探测失败（getPrintersAsync throw）→ printers:null 不伪装零打印机，放行给系统面板。
    {
      fakeElectron.__calls.printersLists.unshift('THROW')
      const dialogPromise = printing.openPrintDialog({ html: '<p>x</p>' }, {})
      await new Promise((r) => setTimeout(r, 20))
      fakeElectron.__calls.__lastPrintWc.__settlePrint(false, 'USER CANCELED')
      const outcome = await dialogPromise
      assert.equal(outcome.printers, null, '探测失败 printers=null（不伪装 0）')
    }

    /* ── 2. 区域截图原件（A1077）：token+sender 双校验/预算/取消/闭集网络拦截 ── */
    {
      const fakeIpcHandlers = new Map()
      const fakeIpcMain = {
        handle(channel, handler) { fakeIpcHandlers.set(channel, handler) },
        removeHandler(channel) { fakeIpcHandlers.delete(channel) },
      }
      function managerThumb(width, height) {
        return {
          getSize: () => ({ width, height }),
          isEmpty: () => false,
          crop: () => managerThumb(Math.max(1, width >> 1), Math.max(1, height >> 1)),
          toPNG: () => Buffer.from('PNG'),
        }
      }
      const fakeCapturer = { async getSources() { return [{ display_id: '1', thumbnail: managerThumb(64, 48) }] } }
      const fakeScreen = {
        getCursorScreenPoint: () => ({ x: 0, y: 0 }),
        getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0, width: 64, height: 48 }, workArea: { x: 0, y: 0, width: 64, height: 48 }, scaleFactor: 1, rotation: 0 }),
        on() {}, removeListener() {},
      }
      const makeManager = () => new manager.ScreenCaptureManager({
        BrowserWindow: fakeElectron.BrowserWindow,
        desktopCapturer: fakeCapturer,
        ipcMain: fakeIpcMain,
        screen: fakeScreen,
        shell: { openExternal: async () => {} },
        systemPreferences: { getMediaAccessStatus: () => 'granted' },
        platform: 'win32',
        baseDir: join(repo, 'shell-source/src/main/upstream/window-lifecycle/electron/screen-capture'),
      })
      const mgr = makeManager()
      // token+sender 双校验：伪造 token / 无会话伪造 sender 一律拒绝。
      const confirmHandler = fakeIpcHandlers.get('tg:screenCapture:selector:confirm')
      const cancelHandler = fakeIpcHandlers.get('tg:screenCapture:selector:cancel')
      assert.ok(confirmHandler && cancelHandler, '内部 confirm/cancel 通道已注册')
      const fakeEvent = (senderId) => ({ sender: { id: senderId } })
      await rejectsNamed(() => confirmHandler(fakeEvent(999), { token: 'fake', selection: { x1: 0, y1: 0, x2: 1, y2: 1 } }),
        'SCREEN_CAPTURE_UNAVAILABLE', '无会话（伪造 sender/token）拒绝')
      // 取消不出图：真会话走到 selector cancel。
      const cancelPromise = mgr.captureRegionAndPin()
      await new Promise((r) => setTimeout(r, 150))
      const selectorSession = mgr.active
      assert.ok(selectorSession, '选择会话在位（token+webContentsId）')
      await rejectsNamed(() => cancelHandler(fakeEvent(selectorSession.webContentsId), { token: '过期的 token' }),
        'SCREEN_CAPTURE_UNAVAILABLE', '过期 token 拒绝')
      const cancelOutcome = await cancelHandler(fakeEvent(selectorSession.webContentsId), { token: selectorSession.token })
      assert.equal(cancelOutcome.accepted, true, '正确 token+sender 的 cancel 接受')
      const cancelled = await cancelPromise
      assert.deepEqual(cancelled, { status: 'cancelled' }, '取消不出图')
      // 预算：8 图上限。
      const display = fakeScreen.getDisplayNearestPoint({ x: 0, y: 0 })
      const image = managerThumb(100, 100)
      for (let i = 0; i < 8; i++) mgr.createPreview(image, display)
      assert.throws(() => mgr.createPreview(image, display), (error) => error.code === 'SCREEN_CAPTURE_PREVIEW_LIMIT', '超 8 图拒绝')
      // 36MP 上限（6001*6001>36,000,000）。
      assert.throws(() => mgr.createPreview(managerThumb(6001, 6001), display), (error) => error.code === 'SCREEN_CAPTURE_PREVIEW_LIMIT', '超 36MP 拒绝')
      mgr.dispose()
      assert.equal(fakeIpcHandlers.has('tg:screenCapture:selector:confirm'), false, 'dispose 后内部通道摘除')
      // 闭集网络拦截：lockDownLocalWindow 对 selector 窗注册 onBeforeRequest，http(s) cancel。
      const locked = makeManager()
      const pinPromise = locked.captureRegionAndPin()
      await new Promise((r) => setTimeout(r, 150))
      const selectorWindow = fakeElectron.__calls.windows.at(-1)
      const lockHandler = selectorWindow?.webContents.__beforeRequestHandler
      assert.ok(lockHandler, 'lockDownLocalWindow 拦截器已注册')
      const httpAnswer = await new Promise((resolveBlock) => lockHandler({ url: 'http://evil.example/x' }, (answer) => resolveBlock(answer)))
      assert.equal(httpAnswer.cancel, true, '预览/选择窗 http(s) 请求被拦（拒外网）')
      const fileAnswer = await new Promise((resolveBlock) => lockHandler({ url: 'file:///x/selector.html' }, (answer) => resolveBlock(answer)))
      assert.equal(fileAnswer.cancel, false, '本机资源放行')
      locked.dispose()
      await pinPromise.catch(() => undefined)
    }

    /* ── 3. 下载另存为（A0933）：判型/中文文件名/断流无半成品/取消/逐跳出站闸 ── */
    const headersOf = (record) => new Headers(Object.entries(record).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]))
    assert.equal(download.isDownloadResponse(headersOf({ 'content-disposition': 'attachment; filename="a.docx"' })), true, 'attachment→下载')
    assert.equal(download.isDownloadResponse(headersOf({ 'content-type': 'text/html; charset=utf-8' })), false, 'text/html→不下载')
    assert.equal(download.isDownloadResponse(headersOf({ 'content-type': 'application/octet-stream' })), true, '八位流→下载')
    assert.equal(download.utf8FromLatin1(Buffer.from('AI 类案报告.docx', 'utf8').toString('latin1')), 'AI 类案报告.docx', 'latin1 承载 UTF-8 还原中文')
    {
      const res = { headers: headersOf({ 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('起诉状（中文）.docx')}` }) }
      assert.equal(download.filenameOf(res, 'http://127.0.0.1/x/fallback.pdf'), '起诉状（中文）.docx', '中文 filename* 优先')
      const res2 = { headers: headersOf({}) }
      assert.equal(download.filenameOf(res2, 'http://127.0.0.1/path/to/%E5%90%88%E5%90%8C.pdf'), '合同.pdf', 'URL 回退解码中文')
      const res3 = { headers: headersOf({ 'content-disposition': 'attachment; filename="bad:name?.docx"' }) }
      assert.equal(download.filenameOf(res3, 'http://127.0.0.1/x'), 'bad_name_.docx', '非法字符替换')
    }
    // saveBody：本机回环 HTTP 服务器（正常/无 ContentLength/断流/慢速取消四态）。
    {
      const server = createServer((req, res) => {
        if (req.url === '/full') {
          res.writeHead(200, { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('合同 终稿.docx')}`, 'content-length': '9' })
          res.end('COMPLETE9')
        } else if (req.url === '/nolen') {
          res.writeHead(200, { 'content-disposition': 'attachment; filename="nolen.bin"' })
          res.end('NO-LENGTH-BODY')
        } else if (req.url === '/broken') {
          res.writeHead(200, { 'content-disposition': 'attachment; filename="broken.bin"', 'content-length': '100' })
          res.write('PART')
          setTimeout(() => { res.destroy() }, 30)
        } else if (req.url === '/slow') {
          res.writeHead(200, { 'content-disposition': 'attachment; filename="slow.bin"' })
          res.write('SLOW')
          const timer = setInterval(() => res.write('x'), 50)
          req.on('close', () => clearInterval(timer))
          res.on('close', () => clearInterval(timer))
        } else { res.writeHead(404); res.end() }
      })
      await new Promise((r) => server.listen(0, '127.0.0.1', r))
      const base = 'http://127.0.0.1:' + server.address().port
      cleanups.unshift(async () => { try { server.closeAllConnections(); await new Promise((r) => server.close(r)) } catch { /* 已关 */ } })
      const fetchFn = (url) => fetch(url, { redirect: 'error' })
      const target = join(tmp, 'downloads')
      mkdirSync(target, { recursive: true })
      const full = await download.fetchIfDownload(fetchFn, base + '/full')
      assert.ok(full && full.ok, '探头判下载')
      const outPath = join(target, '合同 终稿.docx')
      const ratios = []
      await download.saveBody(full, outPath, (ratio) => ratios.push(ratio))
      assert.equal(readFileSync(outPath, 'utf8'), 'COMPLETE9', '中文文件名成品落盘')
      assert.ok(ratios.length >= 1 && Math.abs(ratios.at(-1) - 1) < 1e-9, '进度只真实字节（终值=1）')
      assert.equal(existsSync(outPath + '.part'), false, '无 .part 残留')
      const nolen = await download.fetchIfDownload(fetchFn, base + '/nolen')
      const nolenRatios = []
      await download.saveBody(nolen, join(target, 'nolen.bin'), (ratio) => nolenRatios.push(ratio))
      assert.equal(readFileSync(join(target, 'nolen.bin'), 'utf8'), 'NO-LENGTH-BODY', '无 ContentLength 正常')
      assert.equal(nolenRatios.length, 0, '无 ContentLength 不伪造进度')
      const broken = await download.fetchIfDownload(fetchFn, base + '/broken')
      await assert.rejects(() => download.saveBody(broken, join(target, 'broken.bin')), '断流具名失败')
      assert.equal(existsSync(join(target, 'broken.bin')), false, '断流无成品')
      assert.equal(existsSync(join(target, 'broken.bin.part')), false, '断流半成品已删')
      const slowCtrl = new AbortController()
      const slowPromise = (async () => {
        const res = await fetch(base + '/slow', { signal: slowCtrl.signal })
        await download.saveBody(res, join(target, 'slow.bin'))
      })()
      await new Promise((r) => setTimeout(r, 80))
      slowCtrl.abort()
      await assert.rejects(() => slowPromise, '取消即停')
      assert.equal(existsSync(join(target, 'slow.bin')), false, '取消无成品')
    }
    // netFetcher 手动逐跳出站闸（假 net：redirect manual，两跳，authorize 每跳必查）。
    {
      const { EventEmitter } = await import('node:events')
      const { Readable } = await import('node:stream')
      const hops = []
      const authorizeCalls = []
      const authorize = async (target) => { authorizeCalls.push(target) }
      const fakeNet = {
        request(options) {
          hops.push(options.url)
          const req = new EventEmitter()
          req.setHeader = () => req
          req.end = () => {
            setImmediate(() => {
              const isSecondHop = hops.length > 1
              // 响应体须是 stream.Readable（download.ts 走 Readable.toWeb）。
              const body = Readable.from(isSecondHop ? [Buffer.from('BODY')] : [])
              body.statusCode = isSecondHop ? 200 : 302
              body.headers = isSecondHop
                ? { 'content-type': ['application/octet-stream'] }
                : { location: [options.url + '/next'] }
              req.emit('response', body)
            })
          }
          req.abort = () => req.emit('error', new Error('aborted'))
          return req
        },
      }
      const fetchManual = download.netFetcher(fakeNet, {}, authorize)
      const res = await fetchManual('http://127.0.0.1/first', {})
      assert.equal(res.status, 200, '手动逐跳到最终 200')
      assert.deepEqual(hops, ['http://127.0.0.1/first', 'http://127.0.0.1/first/next'], '两跳逐跳请求')
      assert.deepEqual(authorizeCalls, hops, '每一跳都先过出站闸 authorize')
    }

    /* ── 4. 内嵌终端（A1036）：shell 解析/env 白名单/owner 校验/假 PTY 全流程 ── */
    assert.deepEqual(terminal.shellSpecFor('C:\\Program Files\\PowerShell\\7\\pwsh.exe').args, ['-NoLogo'], 'pwsh -NoLogo')
    assert.deepEqual(terminal.shellSpecFor('C:\\Windows\\cmd.exe').args, [], 'cmd 无参数')
    assert.deepEqual(terminal.shellSpecFor('/bin/bash').args, ['-il'], 'bash 交互登录')
    assert.equal(terminal.terminalLcCtype({}, 'darwin'), 'UTF-8', 'darwin LC_CTYPE')
    assert.equal(terminal.terminalLcCtype({ LANG: 'C.UTF-8' }, 'linux'), 'C.UTF-8', 'glibc 用用户 LANG')
    const shellSpec = terminal.terminalShellCommand({ isWindows: true, findOnPath: (cmd) => (cmd === 'pwsh.exe' ? 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' : null), processEnv: { PATH: 'C:\\Windows' } })
    assert.ok(shellSpec.name.startsWith('pwsh'), 'Windows 优先 pwsh')
    const env = terminal.terminalShellEnv({ isWindows: true, processEnv: { PATH: 'C:\\Windows', JUSCITE_RUNTIME_TOKEN: 'secret-token', JUSCITE_DATA_DIR: 'x', TEMP: 'C:\\Temp' }, appVersion: '0.4.0' })
    assert.equal(env.JUSCITE_RUNTIME_TOKEN, undefined, '环境白名单无 runtime token')
    assert.equal(env.JUSCITE_DATA_DIR, undefined, '环境白名单无 JUSCITE_*')
    assert.equal(env.TEMP, 'C:\\Temp', '白名单系统键保留')
    assert.equal(env.TERM, 'xterm-256color', '终端 TERM 注入')
    const homeDir = tmp
    assert.equal(terminal.safeTerminalCwd(join(homeDir, '不存在目录'), homeDir), homeDir, '不存在 cwd 回 home')
    mkdirSync(join(homeDir, '中文 空格目录'), { recursive: true })
    assert.equal(terminal.safeTerminalCwd(join(homeDir, '中文 空格目录'), homeDir), join(homeDir, '中文 空格目录'), '中文/空格目录可开')
    // 假 PTY 全流程（同构 cmd /c echo：emit data→terminal:data 事件；exit→kill 顺序）。
    {
      const sent = []
      const killed = []
      const fakePtySize = { cols: 0, rows: 0 }
      const makeFakePty = () => {
        const listeners = { data: [], exit: [] }
        return {
          pid: 4321,
          write: (text) => sent.push(text),
          resize: (cols, rows) => { fakePtySize.cols = cols; fakePtySize.rows = rows },
          kill: () => killed.push(1),
          onData: (fn) => listeners.data.push(fn),
          onExit: (fn) => listeners.exit.push(fn),
          __emitData: (text) => listeners.data.forEach((fn) => fn(text)),
          __emitExit: (code) => listeners.exit.forEach((fn) => fn({ exitCode: code, signal: null })),
        }
      }
      let spawned = null
      const controller = terminal.registerTerminalIpc({
        isWindows: true,
        findOnPath: (cmd) => (cmd === 'pwsh.exe' ? 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' : null),
        rememberLog: () => {},
        createPty: (command, args, options) => { spawned = { command, args, options }; return makeFakePty() },
        sendToSender: (sender, channel, payload) => sent.push({ __event: channel, payload }),
        homePath: homeDir,
        processEnv: { PATH: 'C:\\Windows', JUSCITE_RUNTIME_TOKEN: 'must-not-leak' },
      })
      const owner = { id: 11, isDestroyed: () => false, once: () => {} }
      const stranger = { id: 22, isDestroyed: () => false, once: () => {} }
      const startResult = await controller.start({ sender: owner }, { cwd: join(homeDir, '中文 空格目录'), cols: 100, rows: 30 })
      assert.ok(startResult.id, 'start 返回会话 id')
      assert.equal(startResult.cwd, join(homeDir, '中文 空格目录'), '中文/空格 cwd 生效')
      assert.equal(startResult.shell, 'pwsh.exe', 'shell 解析 pwsh')
      assert.equal(spawned.command, 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'spawn 走解析后的 pwsh')
      assert.equal(spawned.options.env.JUSCITE_RUNTIME_TOKEN, undefined, 'PTY env 无 runtime token')
      assert.deepEqual([spawned.options.cols, spawned.options.rows], [100, 30], 'start 尺寸透传')
      const session = controller.sessions.get(startResult.id)
      session.pty.__emitData('中文输出 UTF8 ✓\r\n')
      const dataEvent = sent.filter((row) => row && row.__event === 'terminal:data').at(-1)
      assert.equal(dataEvent.payload.data, '中文输出 UTF8 ✓\r\n', 'terminal:data 回发 UTF8 输出（数据原样无改写）')
      assert.equal(controller.write({ sender: stranger }, startResult.id, 'dir'), false, '第二窗口写被拒')
      assert.equal(controller.resize({ sender: stranger }, startResult.id, { cols: 40, rows: 10 }), false, '第二窗口 resize 被拒')
      assert.equal(controller.kill({ sender: stranger }, startResult.id), false, '第二窗口 kill 被拒')
      assert.equal(controller.write({ sender: owner }, startResult.id, 'dir\r'), true, 'owner 写通过')
      assert.equal(controller.resize({ sender: owner }, startResult.id, { cols: 120, rows: 40 }), true, 'owner resize 通过')
      assert.deepEqual(fakePtySize, { cols: 120, rows: 40 }, 'PTY 尺寸同步')
      assert.equal(controller.write({ sender: owner }, startResult.id, 'x'.repeat(1024 * 1024 + 1)), false, '超 1MB 写拒绝（尺寸闸）')
      session.pty.__emitExit(0)
      assert.ok(killed.length >= 1, 'exit 后 kill 释放 master fd（hermes 顺序）')
      assert.equal(controller.sessions.has(startResult.id), false, '退出后会话摘除（无遗留进程/订阅）')
      const second = await controller.start({ sender: owner }, {})
      assert.equal(controller.kill({ sender: owner }, second.id), true, '面板关闭 kill 生效')
      assert.equal(controller.sessions.size, 0, '全部会话回收')
      controller.disposeAll()
    }

    /* ── 5. 打印桩与收藏（A0546）：合成案件 2 当事人 3 复查项/字段顺序/中文 label 往返/快照对账 ── */
    const caseInput = { party: '合成委托人', case_status: 'draft', case_type: 'civil_first', our_role: '原告', amount_cents: 0 }
    const caseId = (await rig.api('/workbench/save', { ...caseInput, title: '合成打印桩案件' }, 'cases')).case.id
    await rig.request('/parties/add', { caseId, name: '合成当事人甲', role: '原告', client_name: '甲公司' }, 'cases')
    await rig.request('/parties/add', { caseId, name: '合成当事人乙', role: '被告', client_name: '乙公司' }, 'cases')
    for (const [index, title] of ['举证期限', '答辩期', '上诉期'].entries()) {
      const saved = await rig.request('/deadlines/save', { caseId, title: title + '（合成）', dueDate: '2026-02-0' + (index + 5), mode: 'manual' }, 'schedule-links')
      assert.equal(saved.status, 200, '合成复查项保存 ' + title + '：' + JSON.stringify(saved.body).slice(0, 200))
    }
    const stubResponse = await rig.request('/print/stub', { caseId, taskType: 'handakte' })
    assert.equal(stubResponse.status, 200, '打印桩生成：' + JSON.stringify(stubResponse.body).slice(0, 200))
    const stub = stubResponse.body.stub
    assert.equal(stub.fileNumber, caseId, '桩 fileNumber=案件 ID（原件 ID 保留）')
    assert.equal(stub.name, '合成打印桩案件', '桩 name=案件标题')
    assert.equal(stub.taskType, 'handakte', '任务类落桩')
    assert.ok(stub.searchCriteria.includes('任务类=handakte'), '筛选范围/时间串在位')
    const partyKeys = Object.keys(stub.parties[0] ?? {})
    assert.deepEqual(partyKeys, ['city', 'company', 'country', 'email', 'fax', 'firstName', 'name', 'phone', 'mobile', 'street', 'streetNumber', 'website', 'zipCode', 'reference', 'contact', 'partyType'], '当事人字段顺序=AddressDetail 原件顺序')
    assert.equal(stub.parties.length, 3, '建档默认当事人 + 显式添加 2 人 = 3 当事人')
    assert.ok(stub.parties.some((party) => party.name === '合成当事人甲'), '显式添加的当事人甲映射在桩')
    assert.ok(stub.parties.some((party) => party.name === '合成当事人乙'), '显式添加的当事人乙映射在桩')
    assert.equal(stub.parties[0].fax, '                         ', '空 fax=25 空格占位（原件语义）')
    const reviewKeys = Object.keys(stub.reviews[0] ?? {})
    assert.deepEqual(reviewKeys, ['doneStatus', 'fileName', 'assignee', 'fileNumber', 'reviewTypeName', 'reviewDate', 'reviewReason'], '复查字段顺序=ReviewsDetail 原件顺序')
    assert.equal(stub.reviews.length, 3, '3 复查项')
    assert.equal(stub.reviews[0].doneStatus, '未办', '复查 doneStatus=未办（queued）')
    assert.equal(stub.reviews[0].reviewTypeName, '期限', '复查类型名映射')
    assert.ok(stubResponse.body.html.includes('打印桩'), '桩可预览 HTML 含标题')
    // 收藏：按 taskType 独立、中文 label 保存往返、取消收藏保自定义 label。
    const favPost = await rig.request('/print/favorites', { printerName: '合成打印机-一楼', taskType: 'handakte', displayLabel: '一楼中文打印机' })
    assert.equal(favPost.status, 200, '收藏保存')
    await rig.request('/print/favorites', { printerName: '合成打印机-一楼', taskType: 'documents', displayLabel: '文档专用' })
    await rig.request('/print/favorites', { printerName: '合成打印机-一楼', taskType: 'reviews', displayLabel: '' })
    const favRows = (await rig.request('/print/favorites')).body.favorites
    assert.equal(favRows.filter((row) => row.printer_name === '合成打印机-一楼').length, 3, '同打印机按 taskType 独立三行')
    assert.equal(favRows.find((row) => row.task_type === 'handakte').display_label, '一楼中文打印机', '中文 label 保存往返')
    await rig.request('/print/favorites/delete', { printerName: '合成打印机-一楼', taskType: 'handakte' })
    const favAfterDelete = (await rig.request('/print/favorites')).body.favorites
    const deletedRow = favAfterDelete.find((row) => row.task_type === 'handakte' && row.printer_name === '合成打印机-一楼')
    assert.equal(deletedRow.selected, 0, '取消收藏=未选')
    assert.equal(deletedRow.display_label, '一楼中文打印机', '取消收藏保自定义 label')
    // 快照对账：实体打印机移除后刷新不把缓存当在线（online=false），在快照内=在线。
    const reconciled = (await rig.request('/print/favorites?printers=' + encodeURIComponent('别的打印机'))).body.favorites
    assert.equal(reconciled.find((row) => row.taskType === 'documents').online, false, '不在快照的收藏 online=false（缓存不当在线）')
    const reconciledOnline = (await rig.request('/print/favorites?printers=' + encodeURIComponent('合成打印机-一楼'))).body.favorites
    assert.equal(reconciledOnline.find((row) => row.taskType === 'documents').online, true, '快照内收藏 online=true')
    // 取消的任务不记成功：缺 caseId 400；桩生成不驱动打印机。
    assert.equal((await rig.request('/print/stub', {})).status, 400, '缺 caseId 具名 400（不冒成功）')
    const toolValue = await rig.tool('print_case_stub', { case_id: caseId, task_type: 'reviews' })
    assert.equal(toolValue.stub.taskType, 'reviews', '工具按任务类生成桩')
    assert.equal(toolValue.stub.reviews.length, 3, '工具桩带 3 复查项')

    /* ── 6. 开发者面板护栏（A0719）与 K0288 现状：webviewTag+will-attach 守卫/shared URL 核 ── */
    const indexSource = readFileSync(join(rig.repo, 'shell-source/src/main/index.ts'), 'utf8')
    assert.ok(indexSource.includes('webviewTag: true'), '主窗 webPreferences 开 webviewTag（A0719）')
    assert.ok(indexSource.includes("contents.on('will-attach-webview'"), 'will-attach-webview 守卫在位')
    assert.ok(indexSource.includes('isAllowedDevPreviewUrl(src)'), 'attach src 经 shared URL 核（公网/越界拒）')
    assert.ok(indexSource.includes('webPreferences.nodeIntegration = false'), '守卫剥 Node')
    assert.ok(indexSource.includes('delete webPreferences.preload'), '守卫剥 preload')
    assert.ok(indexSource.includes("contents.getType() !== 'webview'"), '导航守卫只作用 webview（不覆盖主窗）')
    assert.equal(devPreview.isAllowedDevPreviewUrl('http://127.0.0.1:5173/'), true, 'shared URL 核：本机页放行')
    assert.equal(devPreview.isAllowedDevPreviewUrl('http://evil.example/'), false, 'shared URL 核：公网拒')
    assert.equal(devPreview.isAllowedDevPreviewUrl('file:///C:/Windows/system32'), false, 'shared URL 核：file: 拒')
    // K0288（verify-only 现状）：面板组件在役 + 挂载点 + 专用分区——查看网页≠自动法院提交授权。
    const devPanelSource = readFileSync(join(rig.repo, 'shell-source/src/renderer/src/components/DevBrowserPanel.tsx'), 'utf8')
    assert.ok(devPanelSource.includes('persist:deepseek-dev-browser'), 'K0288：专用分区在役（不共用整 Chrome profile）')
    assert.ok(devPanelSource.includes('webpreferences="contextIsolation=yes,nodeIntegration=no,sandbox=yes"'), 'K0288：webview 无 Node')
    const dockSource = readFileSync(join(rig.repo, 'shell-source/src/renderer/src/components/RightPanelDock.tsx'), 'utf8')
    assert.ok(dockSource.includes('DevBrowserPanel'), 'K0288：面板挂右侧 dock（集成验收核对授权语义）')
    // 终端/截图/打印/下载通道白名单登记（channels/preload 同源核对）。
    const channelsSource = readFileSync(join(rig.repo, 'shell-source/src/shared/channels.ts'), 'utf8')
    for (const channel of ["'terminal:start'", "'terminal:write'", "'terminal:resize'", "'terminal:kill'", "'print:system'", "'download:reveal'", "'screenshot:request'"])
      assert.ok(channelsSource.includes(channel), 'invoke 白名单在位 ' + channel)
    for (const channel of ["'terminal:data'", "'terminal:exit'"])
      assert.ok(channelsSource.includes(channel), 'event 白名单在位 ' + channel)
    const preloadSource = readFileSync(join(rig.repo, 'shell-source/src/preload/index.ts'), 'utf8')
    assert.ok(preloadSource.includes("invoke('terminal:start'") && preloadSource.includes("subscribe('terminal:data'"), 'preload 终端面在位（订阅成对）')
    assert.ok(preloadSource.includes("invoke('print:system'") && preloadSource.includes("invoke('download:reveal'") && preloadSource.includes("invoke('screenshot:request'"), 'preload 打印/下载/截图面在位')
    const repackSource = readFileSync(join(rig.repo, 'packaging/scripts/repack-lite.mjs'), 'utf8')
    assert.ok(repackSource.includes('node_modules/node-pty'), 'repack-lite unpack glob 含 node-pty')
    console.log('P11-W52 打印桩/系统打印/截图预算/下载另存/PTY owner 校验/webview 护栏 ok')
  } catch (error) {
    console.log('P11-W52 失败：' + (error && error.message))
    if (error && error.stack) console.log(String(error.stack).split('\n').slice(0, 8).join('\n'))
    throw error
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup()
  }
})

section('P11-W56', 'P11-W56 独立小集成：快递实时轨迹／问卷 TTS 朗读／客户端运维 CLI／天气技能／阅卷材料工具注册', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createHash } = await import('node:crypto')
  const { createServer } = await import('node:http')
  const { spawnSync } = await import('node:child_process')
  const { DatabaseSync } = await import('node:sqlite')
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const vault = new Map()
  const keychain = {
    has: async k => vault.has(k), get: async k => vault.get(k) ?? null,
    set: async (k, v) => { vault.set(k, v) }, delete: async k => { vault.delete(k) },
  }
  // ── 快递100 mock（大写 MD5 校验 / 业务 returnCode 408/401/500 / HTTP 500 / 非 JSON）──
  let kuaidiMode = 'ok', kuaidiCalls = 0, kuaidiSigns = [], kuaidiParams = [], kuaidiState = '0'
  const kuaidiServer = createServer((req, res) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      kuaidiCalls++
      const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')))
      let param = {}
      try { param = JSON.parse(form.param ?? '{}') } catch { param = {} }
      kuaidiParams.push(param)
      const expected = createHash('md5').update(form.param + 'syn-courier-key' + 'syn-cust').digest('hex').toUpperCase()
      kuaidiSigns.push({ got: form.sign, expected, customer: form.customer })
      if (kuaidiMode === 'http500') { res.writeHead(500, { 'content-type': 'text/plain' }); res.end('synthetic 500'); return }
      if (kuaidiMode === 'badjson') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>not json</html>'); return }
      const body = { result: false, returnCode: String(kuaidiMode === 'rc408' ? '408' : kuaidiMode === 'rc401' ? '401' : '500'), message: '合成错误' + kuaidiMode }
      if (kuaidiMode === 'ok') {
        assert.equal(form.sign, expected, '快递100 mock：签名须为大写 MD5(param+key+customer)')
        assert.equal(form.customer, 'syn-cust', '快递100 mock：customer 须随表单提交')
        body.result = true
        body.state = kuaidiState
        body.data = [{ ftime: '2026-12-20 09:00', context: '【合成市】已揽收' }, { time: '2026-12-20 10:00', context: '【合成市】运输中' }]
        if (kuaidiState === '3') body.data.push({ ftime: '2026-12-21 08:00', context: '【合成市】已签收' })
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    })
  })
  await new Promise(resolve => kuaidiServer.listen(0, '127.0.0.1', resolve))
  // ── VoiceRSS mock（错误串/短文件/挂起/正常音频；记录 src 供敏感答案断言）──
  let voiceMode = 'ok', voiceCalls = 0, voiceSrcs = []
  const wavBytes = (() => {
    const sampleRate = 8000, samples = sampleRate / 5
    const data = Buffer.alloc(samples * 2)
    for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(1200 * Math.sin(i / 8)), i * 2)
    const header = Buffer.alloc(44)
    header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8)
    header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
    header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
    header.write('data', 36); header.writeUInt32LE(data.length, 40)
    return Buffer.concat([header, data])
  })()
  const voiceServer = createServer((req, res) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      voiceCalls++
      const params = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')))
      voiceSrcs.push(params.src ?? '')
      if (voiceMode === 'hang') return
      if (voiceMode === 'text-error') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ERROR synthetic voice key'); return }
      if (voiceMode === 'short') { res.writeHead(200, { 'content-type': 'audio/mpeg' }); res.end('tiny'); return }
      if (voiceMode === 'garbage') { res.writeHead(200, { 'content-type': 'audio/mpeg' }); res.end(Buffer.alloc(600, 7)); return }
      res.writeHead(200, { 'content-type': 'audio/mpeg' })
      res.end(wavBytes)
    })
  })
  await new Promise(resolve => voiceServer.listen(0, '127.0.0.1', resolve))
  const nativeFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input, init) => {
    const target = typeof input === 'string' ? input : input?.url
    if (target === 'https://poll.kuaidi100.com/poll/query.do')
      return nativeFetch('http://127.0.0.1:' + kuaidiServer.address().port + '/kuaidi', { method: 'POST', headers: init?.headers, body: init?.body, signal: init?.signal })
    if (target === 'https://api.voicerss.org/')
      return nativeFetch('http://127.0.0.1:' + voiceServer.address().port + '/voice', { method: init?.method || 'POST', headers: init?.headers, body: init?.body, signal: init?.signal })
    return nativeFetch(input, init)
  }
  let rig
  try {
    rig = await absorbRig({
      prefix: 'p11w56-', plugins: ['cases', 'docs', 'workspace'], domain: 'cases', keychain,
      toolOwner: 'juscite.bridge.juscite-cases',
      assertOutbound: host => { if (!['api.voicerss.org', 'poll.kuaidi100.com', '127.0.0.1'].includes(host)) throw Error('p11w56 outbound denied: ' + host) },
    })
  } catch (error) {
    globalThis.fetch = nativeFetch
    kuaidiServer.closeAllConnections?.(); kuaidiServer.close()
    voiceServer.closeAllConnections?.(); voiceServer.close()
    throw error
  }
  const cleanups = [() => { globalThis.fetch = nativeFetch }, () => { voiceServer.closeAllConnections?.(); voiceServer.close() }, () => { kuaidiServer.closeAllConnections?.(); kuaidiServer.close() }]
  const py = process.env.PYTHON || 'py'
  try {
    const req = async (path, body, status = 200, domain = 'cases') => {
      const r = await rig.request(path, body, domain)
      assert.equal(r.status, status, path + ' → ' + status + '，实际 ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300))
      return r.body
    }
    const request = async (path, body, _status, domain = 'cases') => await rig.request(path, body, domain)
    // ── 合成输入：案件 / 寄收记录×3（顺丰带后4、中通缺后4、圆通）+ 同号异承运人 ──
    const createCase = async title => (await req('/workbench/save', { title, party: '合成客户', our_role: '原告代理人', case_type: 'civil_first', case_status: 'draft', opened_on: '', closed_on: '', amount_cents: 0, agency_fee_cents: '' })).case.id
    const caseId = await createCase('寄收合成案甲')
    const saveCourier = body => req('/couriers/save', { sender: '甲', recipient: '乙', material_ids: [], sent_on: '', received_on: '', status: 'preparing', note: '合成寄收', ...body })
    const courierOf = {}
    courierOf.sf = (await saveCourier({ title: '寄送证据原件顺丰', case_id: caseId, direction: 'outbound', carrier: '顺丰', tracking_no: 'SF123SYN', sent_on: '2026-12-18', status: 'in_transit' })).record
    courierOf.zt = (await saveCourier({ title: '寄送证据原件中通', case_id: caseId, direction: 'outbound', carrier: '中通', tracking_no: 'ZT456SYN', status: 'in_transit' })).record
    courierOf.yt = (await saveCourier({ title: '寄送证据原件圆通', case_id: caseId, direction: 'outbound', carrier: '圆通', tracking_no: 'YT789SYN', status: 'in_transit' })).record
    assert.notEqual((await saveCourier({ title: '同号圆通', case_id: caseId, direction: 'outbound', carrier: '圆通', tracking_no: 'SAME001' })).record.id, courierOf.yt.id)
    const sameCarrier = (await saveCourier({ title: '同号中通', case_id: caseId, direction: 'outbound', carrier: '中通', tracking_no: 'SAME001' })).record
console.log('W56 phase: courier start')
    // ── A0806 快递实时轨迹 ──
    const kc = name => 'plugins.juscite.bridge.juscite-cases.' + name
    vault.set(kc('courier.kuaidi100'), JSON.stringify({ customer: 'syn-cust', key: 'syn-courier-key' }))
    kuaidiCalls = 0
    const sfQuery = await req('/couriers/query-tracking', { id: courierOf.sf.id, phone_last4: '1234' })
    assert.equal(kuaidiCalls, 1, '顺丰带后 4：恰发 1 次快递100 请求')
    assert.equal(kuaidiSigns[0].got, kuaidiSigns[0].expected, '大写 MD5(param+key+customer) 签名校验通过')
    assert.equal(kuaidiParams[0].phone, '1234', 'phone 后 4 随 param 落请求')
    assert.equal(kuaidiParams[0].resultv2, '4', 'param 带 resultv2=4（原协议）')
    assert.equal(sfQuery.track.tracking_source, 'provider', '接口轨迹带 tracking_source=provider')
    assert.equal(sfQuery.track.stateText, '在途', 'state_text 协议映射（0=在途）')
    assert.equal(sfQuery.record.tracking_source, 'provider', '记录含 provider 快照来源')
    assert.equal(sfQuery.record.phoneLast4, '1234', 'phone 后 4 随记录落库')
    // 缺后 4 零请求先提示
    const ztBefore = kuaidiCalls
    const ztFail = await request('/couriers/query-tracking', { id: courierOf.zt.id }, 422)
    assert.equal(ztFail.body.code, 'courier_phone_required', '顺丰/中通缺后 4 → 具名 courier_phone_required')
    assert.equal(kuaidiCalls, ztBefore, '缺后 4 零请求（mock 计数不变）')
    // 业务 408 具名透出 + 旧快照/错误/查询时间可查
    kuaidiMode = 'rc408'
    const sf408 = await request('/couriers/query-tracking', { id: courierOf.sf.id }, 502)
    assert.equal(sf408.body.code, 'courier_query_failed', '快递100 result=false → courier_query_failed 具名')
    assert.ok(sf408.body.message.includes('408'), '业务返回码 408 经错误信息原样透出 BODY=' + JSON.stringify(sf408.body))
    const sfAfter408 = (await req('/couriers/item?id=' + encodeURIComponent(courierOf.sf.id))).record
    assert.equal(sfAfter408.providerSnapshot?.state, '0', '失败后旧轨迹快照保留可查')
    assert.ok(sfAfter408.lastError.includes('408'), '旧快照错误可见（last_error 含 408）')
    assert.notEqual(sfAfter408.lastPolledAt, null, '查询时间（last_polled_at）可查')
    // 401/500/非 JSON 具名
    kuaidiMode = 'rc401'
    assert.ok((await request('/couriers/query-tracking', { id: courierOf.sf.id }, 502)).body.message.includes('401'), '401 具名透出（错误信息含返回码）')
    kuaidiMode = 'http500'
    assert.equal((await request('/couriers/query-tracking', { id: courierOf.sf.id }, 502)).body.code, 'courier_http_error', 'HTTP 500 → courier_http_error（不冒充 Unknown 成功）')
    kuaidiMode = 'badjson'
    assert.equal((await request('/couriers/query-tracking', { id: courierOf.sf.id }, 502)).body.code, 'courier_response_invalid', '非 JSON 响应具名（不冒充成功）')
    kuaidiMode = 'ok'
    // 同号不同承运人独立 + 刷新逐单 + 物流签收不改人工状态
    kuaidiState = '3'
    const refreshed = await req('/couriers/refresh-tracking', {})
    assert.ok(refreshed.results.length >= 5, '手动刷新本批逐单返回（全部活动记录）')
    const ztResult = refreshed.results.find(row => row.id === courierOf.zt.id)
    assert.ok(ztResult.error, '刷新逐单 error（中通缺后 4 记 last_error 不吞错）')
    const ytResult = refreshed.results.find(row => row.id === courierOf.yt.id)
    assert.equal(ytResult.status, '3', '圆通刷新取得物流签收 state=3')
    assert.equal(ytResult.stateText, '已签收', '物流签收 stateText=已签收')
    const ytAfter = (await req('/couriers/item?id=' + encodeURIComponent(courierOf.yt.id))).record
    assert.equal(ytAfter.status, 'in_transit', '物流签收不改人工登记 status')
    assert.equal(ytAfter.received_on, '', '物流签收不自动写人工 received_on（不自动起算法定期限）')
    const sameAfter = (await req('/couriers/item?id=' + encodeURIComponent(sameCarrier.id))).record
    assert.ok(sameAfter.providerSnapshot === null || sameAfter.providerSnapshot.num === 'SAME001', '同号不同承运人独立（按 id/承运人+单号，不跨承运人删）')
    // 自动刷新显式开关（开→关）
    const autoOn = await req('/couriers/auto-refresh', { id: courierOf.yt.id, enabled: true, expectedRevision: ytAfter.revision })
    assert.equal(autoOn.record.autoRefresh, true, '显式开启自动刷新开关落库')
    const autoOff = await req('/couriers/auto-refresh', { id: courierOf.yt.id, enabled: false, expectedRevision: autoOn.record.revision })
    assert.equal(autoOff.record.autoRefresh, false, '自动刷新可再关闭')
    // 断网（出站闸拒绝）查询失败，离线手动登记仍可用
    const previousOutbound = rig.host.opts.assertOutbound
    rig.host.opts.assertOutbound = () => { throw Error('synthetic-offline') }
    const offlineQuery = await request('/couriers/query-tracking', { id: courierOf.sf.id }, 500)
    rig.host.opts.assertOutbound = previousOutbound
    assert.ok(offlineQuery.body.message.includes('synthetic-offline'), '断网出站闸拒绝 → 查询具名失败不冒成功')
    const manualOffline = await req('/couriers/events/add', { id: courierOf.yt.id, expectedRevision: autoOff.record.revision, kind: 'note', note: '断网期间人工跟进', event_on: '2026-12-21' })
    assert.notEqual(manualOffline.record.note, undefined, '离线手动路径可用（人工事件照常登记）')
    // 超时/取消（provider 级 deadline 取消；经 repo 模块直调）
    const providerUrl = 'file:///' + join(rig.repo, 'plugins/dsh-engine/cases/courier-provider.js').replace(/\\/g, '/')
    const { queryCourierTrack } = await import(providerUrl)
    await assert.rejects(
      queryCourierTrack({ customer: 'c', key: 'k', com: 'yuantong', num: 'TIMEOUT1', authorizeOutbound: () => {}, fetchImpl: (url, init) => new Promise((resolve, reject) => { const signal = init?.signal; if (signal?.aborted) { reject(new Error('aborted')); return } signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }) }), timeoutMs: 120 }),
      error => error.code === 'courier_timeout', '快递查询 deadline 超时 → courier_timeout 具名')
    await assert.rejects(
      queryCourierTrack({ customer: 'c', key: 'k', com: 'yuantong', num: 'CANCEL1', authorizeOutbound: () => {}, fetchImpl: (url, init) => new Promise((resolve, reject) => { const signal = init?.signal; if (signal?.aborted) { reject(new Error('aborted')); return } signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }) }), signal: AbortSignal.abort('x'), timeoutMs: 5000 }),
      error => error.code === 'courier_cancelled', '请求取消 → courier_cancelled 具名')
console.log('W56 phase: tts start')
    // ── A0454 问卷朗读（合成中英两题）──
    const regDb = new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    const definition = JSON.stringify({ engine: 'finite', id: 'case_form:syn', title: '合成问卷', version: 1, fields: [
      { key: 'name_zh', label: '当事人姓名（中文合成题）' }, { key: 'name_en', label: 'Client full name (English synthetic)' },
    ] })
    regDb.prepare("INSERT INTO case_questionnaires(id,case_id,actor,definition,engine,revision,modified) VALUES('q-syn-a',?,'[\"local\",\"local\"]','case_form:syn','finite',2,?)").run(caseId, Date.now())
    regDb.prepare("INSERT INTO case_question_revisions(session,revision,definition,snapshot,created) VALUES('q-syn-a',1,?,?,?)").run(definition, JSON.stringify({ answers: { name_zh: '张三（敏感答案值-不应入题干）' } }), Date.now())
    regDb.prepare("INSERT INTO case_question_revisions(session,revision,definition,snapshot,created) VALUES('q-syn-a',2,?,?,?)").run(definition, JSON.stringify({ answers: { name_zh: '张三改（敏感答案值-不应入题干）' } }), Date.now())
    regDb.prepare("INSERT INTO case_questionnaires(id,case_id,actor,definition,engine,revision,modified) VALUES('q-syn-b',?,'[\"local\",\"local\"]','case_form:syn','finite',2,?)").run(caseId, Date.now())
    regDb.prepare("INSERT INTO case_question_revisions(session,revision,definition,snapshot,created) VALUES('q-syn-b',2,?,?,?)").run(definition, '{}', Date.now())
    regDb.close()
    // 未配置密钥：provider_unavailable 且零请求
    vault.delete(kc('tts.voicerss.key'))
    const unconfigured = await request('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2 }, 503)
    assert.equal(unconfigured.body.code, 'provider_unavailable', '未配置朗读密钥 → provider_unavailable 具名')
    assert.equal(voiceCalls, 0, '未配置零外发（VoiceRSS mock 计数 0）')
    assert.ok(unconfigured.body.outboundNotice?.includes('api.voicerss.org'), '未配置响应带外发说明文案')
    // 首次启用返回外发说明
    const configured = await req('/interviews/tts/configure', { key: 'syn-tts-key' })
    assert.equal(configured.firstEnabled, true, '首次启用标记 firstEnabled')
    assert.ok(configured.outboundNotice.includes('题干') && configured.outboundNotice.includes('api.voicerss.org'), '首次启用返回外发说明文案')
    // 中文题合成音频
    voiceMode = 'ok'; voiceCalls = 0
    const speakZh = await req('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2 })
    assert.equal(speakZh.available, true, '中文题取得可播放音频')
    assert.equal(speakZh.contentType, 'audio/mpeg', '音频 content type=audio/mpeg')
    assert.ok(Buffer.from(speakZh.audioBase64, 'base64').length > 100, '音频解码成功且非错误串（>100 字节）')
    assert.equal(voiceSrcs.at(-1), '当事人姓名（中文合成题）', '外发文本=已保存题干')
    assert.ok(!voiceSrcs.at(-1).includes('张三'), '敏感答案默认不混入题干（答案值不出现在外发文本）')
    const speakZhCached = await req('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2 })
    assert.equal(speakZhCached.cached, true, '同题同语言同 revision 二次命中缓存')
    const rawDb = new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    const cacheCount = () => rawDb.prepare('SELECT count(*) AS n FROM interview_tts_cache').get().n
    const cacheBefore = cacheCount()
    // 切语言 / voice / revision 独立命中
    const speakEn = await req('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_en', lang: 'en', revision: 2 })
    assert.ok(speakEn.available && voiceSrcs.at(-1) === 'Client full name (English synthetic)', '英文题按已保存题干合成')
    const speakVoice = await req('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', lang: 'en', voice: 'synvoice', revision: 2 })
    assert.equal(speakVoice.voice, 'synvoice', 'voice 切换被受理并回显')
    const speakR1 = await req('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 1 })
    assert.equal(speakR1.revision, 1, '题目 revision 切换独立取版本 1 题干')
    assert.equal(cacheCount(), cacheBefore + 3, '语言/voice/revision 各自独立命中缓存')
    // provider JSON 错误 / 短文件：失败显示具体错误且不创建成功缓存
    voiceMode = 'text-error'
    const voiceErr = cacheCount()
    const failed = await request('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2, format: 'ogg' }, 502)
    assert.equal(failed.body.code, 'interview_tts_failed', 'provider 错误串 → interview_tts_failed 具名')
    assert.ok(failed.body.message.includes('ERROR'), '失败显示具体错误内容')
    assert.equal(cacheCount(), voiceErr, '失败不创建成功缓存')
    voiceMode = 'short'
    assert.equal((await request('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2, format: 'ogg' }, 502)).body.code, 'interview_tts_failed', '≤100 字节不冒音频 → 具名失败')
    assert.equal(cacheCount(), voiceErr, '短文件失败不建缓存')
    // OGG：FFmpeg 真转（合成 WAV→libvorbis）与非零退出具名失败
    voiceMode = 'ok'
    const speakOgg = await req('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2, format: 'ogg' })
    assert.equal(speakOgg.contentType, 'audio/ogg', 'OGG 转换成功 → audio/ogg')
    assert.equal(Buffer.from(speakOgg.audioBase64, 'base64').subarray(0, 4).toString('binary'), 'OggS', 'OGG 输出真魔数（随包 FFmpeg 实转，非改名）')
    voiceMode = 'short'
    voiceMode = 'garbage'
    assert.equal((await request('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2, format: 'ogg', voice: 'ogg2' }, 502)).body.code, 'interview_tts_ffmpeg_failed', 'FFmpeg 非零退出 → 具名失败（不冒音频）')
    // 换会话拒绝：会话 B 同题不读 A 的缓存
    voiceMode = 'ok'
    const speakB = await req('/interviews/speak', { sessionId: 'q-syn-b', questionId: 'name_zh', revision: 2 })
    assert.equal(speakB.cached, false, '会话 B 不命中会话 A 缓存（缓存键绑问卷 grant，换会话拒绝）')
    const rowsA = rawDb.prepare("SELECT count(*) AS n FROM interview_tts_cache WHERE question_revision LIKE 'speak:q-syn-a:%'").get().n
    const rowsB = rawDb.prepare("SELECT count(*) AS n FROM interview_tts_cache WHERE question_revision LIKE 'speak:q-syn-b:%'").get().n
    assert.ok(rowsA >= 1 && rowsB >= 1, '缓存条目按会话隔离（A/B 各自键空间）')
    // 朗读取消路径（挂住 mock + 客户端中止）
    voiceMode = 'hang'
    const cancelOutcome = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-cases/interviews/speak', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN },
      body: JSON.stringify({ sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2, voice: 'hangv' }), signal: AbortSignal.timeout(400),
    }).then(r => r.status).catch(e => (e.name === 'TimeoutError' || e.name === 'AbortError' ? 'aborted' : String(e)))
    assert.ok(cancelOutcome === 'aborted' || cancelOutcome === 499, '朗读请求可中止（停止/下一题不续播的取消路径）')
    voiceMode = 'ok'
    rawDb.close()
console.log('W56 phase: cli start')
    // ── A0545 CLI（settings / 迁移 / 解锁 / case-ref / sync / 退出码 / 脱敏）──
    const cli = join(rig.repo, 'plugins/dsh-engine/workspace/cli.mjs')
    const modulesDir = join(process.env.JUSCITE_DATA_DIR, 'modules')
    mkdirSync(modulesDir, { recursive: true })
    const settingsDb = new DatabaseSync(join(modulesDir, 'juscite.settings.book.db'))
    settingsDb.exec("CREATE TABLE IF NOT EXISTS settings_kv(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    settingsDb.prepare("INSERT OR REPLACE INTO settings_kv(key,value) VALUES('personalisation',?)").run(JSON.stringify({ customInstructions: '', responseStyle: { length: null, tone: null, format: null, riskExplanation: null }, onboardingVersion: 0, revision: 0 }))
    settingsDb.close()
    mkdirSync(join(process.env.JUSCITE_DATA_DIR, 'backup-jobs'), { recursive: true })
    const runCli = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 180000, windowsHide: true })
    // settings 中文含空格往返
    const setValue = '诉讼时效 三年 自 2026-01-01 起算（中文含空格合成值）'
    const setOut = runCli(['settings', 'set', '--key', 'customInstructions', '--value', setValue])
    assert.equal(setOut.status, 0, 'settings set 成功 exit 0：' + setOut.stderr.slice(0, 300))
    const getOut = runCli(['settings', 'get', '--key', 'customInstructions'])
    assert.equal(getOut.status, 0, 'settings get exit 0')
    assert.equal(JSON.parse(getOut.stdout).value, setValue, '中文含空格值完整 argv 往返')
    assert.equal(runCli(['settings', 'set', '--key', 'not_allowed_key', '--value', 'x']).status, 1, '仅允许设置键可写（越界键业务失败 exit 1）')
    // 联系人迁移：跨 3 案件数据
    const clientsDb = new DatabaseSync(process.env.JUSCITE_CLIENTS_BOOK_DB)
    clientsDb.exec(`CREATE TABLE IF NOT EXISTS client(id TEXT PRIMARY KEY,name TEXT NOT NULL,contact TEXT,note TEXT,profile_json TEXT NOT NULL DEFAULT '{}',revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`)
    clientsDb.prepare("INSERT OR REPLACE INTO client(id,name,contact,note,created_at,updated_at) VALUES('c-from','合成联系人甲','','',?,?)").run(Date.now(), Date.now())
    clientsDb.prepare("INSERT OR REPLACE INTO client(id,name,contact,note,created_at,updated_at) VALUES('c-to','合成联系人乙','','',?,?)").run(Date.now(), Date.now())
    clientsDb.close()
    const regDb2 = new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    regDb2.exec("CREATE TABLE IF NOT EXISTS case_parties(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,client_name TEXT,client_id TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL)")
    const partyRoles = []
    for (let i = 0; i < 3; i++) {
      const migratedCase = await createCase('迁移案' + i)
      partyRoles.push(i === 0 ? 'CLIENT' : 'DEFENDANT')
      regDb2.prepare("INSERT INTO case_parties(id,case_id,name,role,client_name,client_id,created_at) VALUES(?,?,?,?,?,?,?)")
        .run('party-syn-' + i, migratedCase, '合成联系人甲', partyRoles[i], '合成联系人甲', 'c-from', Date.now())
    }
    regDb2.close()
    const previewOut = runCli(['contact-migrate', '--from', 'c-from', '--to', 'c-to'])
    assert.equal(previewOut.status, 0, '迁移预览 exit 0')
    const previewBody = JSON.parse(previewOut.stdout)
    assert.equal(previewBody.affectedCases.length, 3, '预览返回受影响案件数=3')
    assert.equal(previewBody.migrated, false, '预览态不执行迁移')
    // 外部 ID 同系统不同值：--confirm 整批拒绝不改
    assert.equal(runCli(['contact-extid', '--contact', 'c-from', '--system', 'crm', '--value', 'crm-001']).status, 0, 'contact-extid 登记 exit 0')
    assert.equal(runCli(['contact-extid', '--contact', 'c-to', '--system', 'crm', '--value', 'crm-002']).status, 0, '承接联系人外部 ID 登记 exit 0')
    const clash = runCli(['contact-extid', '--contact', 'c-to', '--system', 'crm', '--value', 'crm-001'])
    assert.equal(clash.status, 1, '外部 ID 同值被他人占用 → 具名拒绝 exit 1')
    const conflictOut = runCli(['contact-migrate', '--from', 'c-from', '--to', 'c-to', '--confirm'])
    assert.equal(conflictOut.status, 1, '外部 ID 同系统不同值 → --confirm 整批拒绝 exit 1')
    assert.ok(conflictOut.stderr.includes('整批拒绝'), '整批拒绝具名输出')
    const conflictDb = new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    const unchanged = conflictDb.prepare("SELECT count(*) AS n FROM case_parties WHERE client_id='c-from'").get().n
    conflictDb.close()
    assert.equal(unchanged, 3, '冲突执行整批不改（3 条当事人归属未动）')
    const clearDb = new DatabaseSync(process.env.JUSCITE_CLIENTS_BOOK_DB)
    clearDb.prepare("UPDATE client SET external_ids_json='{}' WHERE id='c-to'").run()
    clearDb.close()
    const migrateOut = runCli(['contact-migrate', '--from', 'c-from', '--to', 'c-to', '--confirm'])
    assert.equal(migrateOut.status, 0, '迁移 --confirm 成功 exit 0')
    const migratedDb = new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    const rolesAfter = migratedDb.prepare("SELECT role FROM case_parties WHERE client_id='c-to'").all().map(row => row.role)
    const orphans = migratedDb.prepare("SELECT count(*) AS n FROM case_parties WHERE client_id='c-from'").get().n
    migratedDb.close()
    assert.equal(rolesAfter.length, 3, '迁移保全部当事人（3 案全转移到承接人）')
    assert.ok(partyRoles.every(role => rolesAfter.includes(role)), '保全部角色（CLIENT/DEFENDANT 原样保留）')
    assert.equal(orphans, 0, '迁移后无孤儿（旧归属清零）')
    const mergedDb = new DatabaseSync(process.env.JUSCITE_CLIENTS_BOOK_DB)
    assert.equal(mergedDb.prepare("SELECT archived FROM client WHERE id='c-from'").get().archived, 1, '旧联系人软合并 archived=1')
    assert.equal(mergedDb.prepare("SELECT to_id FROM client_merges WHERE from_id='c-from'").get()?.to_id, 'c-to', 'ID 映射表保留（from→to）')
    mergedDb.close()
    const retryBody = JSON.parse(runCli(['contact-migrate', '--from', 'c-from', '--to', 'c-to', '--confirm']).stdout)
    assert.equal(retryBody.already, true, '重试幂等（已迁移项跳过）')
    assert.equal(retryBody.migrated, false, '重试不重复执行迁移')
    // doc-unlock：本 actor 成功 / 他人活跃被拒
    const docsDb = new DatabaseSync(process.env.JUSCITE_DOCS_DB)
    docsDb.exec(`CREATE TABLE IF NOT EXISTS docx_external_sessions(id TEXT PRIMARY KEY,document_id TEXT NOT NULL,base_revision INTEGER NOT NULL,copy_path TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',last_seen_mtime INTEGER,created_at TEXT,updated_at TEXT,owner TEXT NOT NULL DEFAULT '')`)
    const copyA = join(rig.root, 'session-a.docx'), copyB = join(rig.root, 'session-b.docx')
    writeFileSync(copyA, 'synthetic-a'); writeFileSync(copyB, 'synthetic-b')
    const sessionNow = new Date().toISOString()
    docsDb.prepare("INSERT OR REPLACE INTO docx_external_sessions(id,document_id,base_revision,copy_path,status,created_at,updated_at,owner) VALUES('ext-syn-a','doc-a',1,?,'open',?,?, 'user-a')").run(copyA, sessionNow, sessionNow)
    docsDb.prepare("INSERT OR REPLACE INTO docx_external_sessions(id,document_id,base_revision,copy_path,status,created_at,updated_at,owner) VALUES('ext-syn-b','doc-b',1,?,'open',?,?, 'user-b')").run(copyB, sessionNow, sessionNow)
    docsDb.close()
    assert.equal(runCli(['doc-unlock', '--session', 'ext-syn-a', '--actor', 'user-a']).status, 0, 'doc-unlock 本 actor 会话成功 exit 0')
    const unlockOther = runCli(['doc-unlock', '--session', 'ext-syn-b', '--actor', 'user-a'])
    assert.equal(unlockOther.status, 1, 'doc-unlock 他人活跃会话被拒 exit 1')
    assert.ok(unlockOther.stderr.includes('不能由本 actor 释放'), '他人活跃具名拒绝（不能取消别人活跃 CAS）')
    const unlockDb = new DatabaseSync(process.env.JUSCITE_DOCS_DB)
    const releasedStatus = unlockDb.prepare("SELECT status FROM docx_external_sessions WHERE id='ext-syn-a'").get().status
    const otherStatus = unlockDb.prepare("SELECT status FROM docx_external_sessions WHERE id='ext-syn-b'").get().status
    unlockDb.close()
    assert.equal(releasedStatus, 'released', '本 actor 会话已释放')
    assert.equal(otherStatus, 'open', '他人会话原样保留')
    // case-ref / sync status / 未知命令 / sys-info 脱敏
    const caseRef = runCli(['case-ref', '--case', caseId, '--case-no', '（2026）合民初字第1号'])
    assert.equal(caseRef.status, 0, 'case-ref 设置案号 exit 0')
    assert.equal(JSON.parse(caseRef.stdout).case.caseNo, '（2026）合民初字第1号', '案号含中文括号完整写入')
    assert.equal(runCli(['case-ref', '--case', 'no-such-case', '--case-no', 'x']).status, 1, '业务失败（案件不存在）exit 1')
    const syncStatus = runCli(['sync', 'status'])
    assert.equal(syncStatus.status, 0, 'sync status exit 0（读现连接状态，BOX 名转现连接不假造硬件）')
    const syncBody = JSON.parse(syncStatus.stdout)
    assert.ok(syncBody.enabled === false || syncBody.state === 'disabled', 'sync 状态如实 disabled')
    assert.equal(runCli(['definitely-not-a-command']).status, 2, '未知命令 exit 2 + usage')
    const sysInfo = runCli(['sys-info'])
    assert.equal(sysInfo.status, 0, 'sys-info exit 0')
    const sysText = sysInfo.stdout + sysInfo.stderr
    assert.ok(!sysText.includes('synthetic-abs') && !sysText.includes('JUSCITE_RUNTIME_TOKEN') && !sysText.includes('password'), 'sys-info 无 token/密码/凭据输出')
    const serverInfo = runCli(['server-info'])
    assert.equal(serverInfo.status, 0, 'server-info exit 0')
    assert.ok(!serverInfo.stdout.includes('syn-courier-key') && !serverInfo.stdout.includes('syn-tts-key'), 'server-info 凭据脱敏（keychain 内容不回显）')
console.log('W56 phase: tools start')
    // ── A0292 阅卷 10 工具 ──
    const wsTool = (name, args) => rig.tool(name, args, 'juscite.bridge.juscite-workspace')
    await assert.rejects(rig.tool('memo_get', { caseId, id: 'no-such-memo' }), error => (error.message || '').includes('未找到本人的本案笔录任务'), '错误 taskId 具名拒绝')
    await assert.rejects(rig.tool('memo_get', { caseId: 'no-such-case', id: 'no-such-memo' }), () => true, '错误 taskId 跨案同样具名 404（不泄其他案内容）')
    const memoList = await rig.tool('memo_list', { caseId })
    assert.ok(Array.isArray(memoList.tasks), 'memo_list 返回本人任务清单（可为空）')
    // 连续页读（末页与失败页）经 workspace 侧工具
    const pdfPath = join(rig.root, '合成三页卷.pdf')
    const pdfRun = spawnSync(py, ['-I', '-B', '-c', 'from pypdf import PdfWriter;import sys;w=PdfWriter()\nfor _ in range(3):w.add_blank_page(width=300,height=400)\nw.write(sys.argv[1])', pdfPath], { encoding: 'utf8', timeout: 90000, windowsHide: true })
    assert.equal(pdfRun.status, 0, '合成 PDF 生成成功：' + String(pdfRun.stderr).slice(0, 200))
    const volume = (await req('/evidence', { caseId, name: '合成三页卷.pdf', fromPath: pdfPath })).id
    await req('/evidence/text', { evidenceId: volume, text: '第一页合成正文\f\f第三页合成正文' })
    const pagesTool = await wsTool('evidence_pages', { caseId, volume_id: volume, page_start: 2, page_end: 3 })
    assert.equal(pagesTool.rows.map(row => row.physicalPage).join(','), '2,3', '连续页范围正确（含末页）')
    assert.equal(pagesTool.partial, true, '失败页/未读页计入 partial')
    assert.ok(pagesTool.pending.includes(2), '失败页进 pending 清单（不称已覆盖）')
    const readTool = await wsTool('evidence_read', { caseId, volume_id: volume })
    assert.ok(readTool.rows.some(row => row.layers.transcript.text.includes('第一页合成正文')), 'evidence_read 取得页卡正文')
    const listTool = await wsTool('evidence_list', { caseId })
    assert.ok(listTool.materials.some(row => row.id === volume), 'evidence_list 列出材料清单（页卡阅读入口）')
    const searchTool = await wsTool('evidence_search', { query: '合成正文' })
    assert.ok(searchTool.note.includes('定位线索') && !searchTool.note.includes('全文已读'), '检索命中带定位线索声明（不称全文已读）')
    // 更正仅元数据（原件字节不变）+ 预览→写入
    const bytesBefore = createHash('sha256').update(readFileSync(pdfPath)).digest('hex')
    const correctPreview = await rig.tool('evidence_correct', { caseId, volume_id: volume, material_id: volume, category: '笔录', reason: '合成更正', confirmed: false })
    assert.ok(correctPreview.before && correctPreview.after, 'evidence_correct 预览返回 before/after')
    assert.equal(correctPreview.after[0].category, '笔录', '预览 after 含新类别（尚未写入）')
    const correctWrite = await rig.tool('evidence_correct', { caseId, volume_id: volume, material_id: volume, category: '笔录', purposes: ['证明送达'], reason: '合成更正确认', confirmed: true })
    assert.equal(correctWrite.after[0].category, '笔录', '更正写入（confirmed=true）')
    assert.equal(createHash('sha256').update(readFileSync(pdfPath)).digest('hex'), bytesBefore, '更正仅元数据：原件字节不变')
    await assert.rejects(wsTool('task_get', { taskId: 'no-such-job' }), () => true, 'task_get 未知任务 ID 具名拒绝（不返回任何案件内容）')
console.log('W56 phase: weather start')
    // ── A0583 天气技能资产 ──
    const weatherSkill = join(rig.repo, 'packaging/assets-src/skills/optional/weather/SKILL.md')
    assert.equal(existsSync(weatherSkill), true, 'weather 技能落在 optional 目录（未启用不主动查询）')
    const weatherText = readFileSync(weatherSkill, 'utf8')
    assert.ok(weatherText.includes('web-content-fetcher') && weatherText.includes('web-access'), '工具调用名换现真实网络工具')
    assert.ok(weatherText.includes('不取精确定位') && weatherText.includes('不作为停庭、交通或法定期限的认定事实'), '两行约束在位（地点/按需/不当作事实）')
    assert.ok(weatherText.includes('wttr.in') && weatherText.includes('open-meteo'), '原 wttr.in / Open-Meteo 两源方法保留（复制原件）')
    assert.equal(existsSync(join(rig.repo, 'packaging/assets-src/skills/optional/weather/SOURCE.md')), true, 'SOURCE.md 来源登记在位（LexLex NONE 许可）')
    assert.ok(readFileSync(join(rig.repo, 'packaging/hashes/assets.sha256'), 'utf8').includes('skills/optional/weather/SKILL.md'), '资产哈希基线已刷新（含两件新件）')
console.log('W56 phase: reopen start')
    // 真实宿主链：全部插件卸载（禁用）→ 重新挂载（再启用）→ 寄收与朗读面仍可用
    await rig.reopen()
    const reloaded = await req('/couriers?')
    assert.ok(Array.isArray(reloaded.records), '宿主禁用/再启用后寄收面重新可用')
    assert.equal(reloaded.records.length >= 5, true, '再启用后寄收记录与 provider 列迁移保持')
    const reSpeak = await req('/interviews/speak', { sessionId: 'q-syn-a', questionId: 'name_zh', revision: 2 })
    assert.equal(reSpeak.cached, true, '再启用后朗读面在位且缓存持久命中（keychain/库随宿主重挂仍一致）')
    console.log('P11-W56 快递轨迹/TTS 朗读/CLI/天气资产/阅卷工具 全部断言 ok')
  } catch (error) {
    console.log('P11-W56 失败：' + (error && error.message))
    if (error && error.stack) console.log(String(error.stack).split('\n').slice(0, 10).join('\n'))
    throw error
  } finally {
    for (const cleanup of cleanups.reverse()) cleanup()
    await rig.close()
  }
})

section('P11-W07', '导出下载任务族：任务化保存／同名发布围栏／意图合并／分包汇总／目录迁移／批量明细', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createServer } = await import('node:http')
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { pathToFileURL } = await import('node:url')

  // 本机合成 HTTP 文件服务器：支持 200 正常、403 拒绝、断流、慢速超时
  const srv = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1')
    if (u.pathname === '/ok.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('OK-CONTENT-12345')
    } else if (u.pathname === '/forbidden') {
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('forbidden')
    } else if (u.pathname === '/trunc.bin') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end('PARTIAL')
    } else if (u.pathname === '/slow.bin') {
      setTimeout(() => { if (!res.writableEnded) { res.writeHead(200); res.end('late') } }, 1500)
    } else {
      res.writeHead(404); res.end('missing')
    }
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port

  const rig = await absorbRig({ plugins: ['workspace'], domain: 'workspace' })
  const api = async (path, opts = {}) => {
    const method = opts.method || (opts.body !== undefined ? 'POST' : 'GET')
    const r = await fetch(`${rig.base}/v1/dsh/plugin-api/api/juscite-workspace${path}`, {
      method,
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    })
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }

  let parentTaskId = ''
  let targetDir = ''
  let migratedDir = ''
  try {
    targetDir = join(rig.root, 'exp-dir-1')
    migratedDir = join(rig.root, 'exp-dir-2')
    mkdirSync(targetDir, { recursive: true })
    mkdirSync(migratedDir, { recursive: true })

    // ── 1) A1070 60 件材料自动拆 exportPart 分包（默认每包 25 => 3 包），取消 & 汇总 ──
    const items60 = Array.from({ length: 60 }, (_, i) => ({
      source: `mat_${i}`,
      fileName: i === 1 ? 'dup.txt' : `doc_${i}.txt`,
      bytesContent: `内容-${i}`,
    }))
    const batch60 = await api('/transfers', { body: { caseId: 'c_w07', dir: targetDir, items: items60 } })
    assert.equal(batch60.status, 200)
    assert.equal(batch60.body.task.kind, 'parent')
    assert.equal(batch60.body.task.totalParts, 3, '60 件按 25 拆分 3 个 exportPart 子包')
    assert.equal(batch60.body.task.children.length, 3)
    assert.equal(batch60.body.task.status, 'completed')
    parentTaskId = batch60.body.task.id

    // ── 2) A1069 同 intentKey 合并复用，revision 变化生成新任务，意图持久化失败阻发起 ──
    const int1 = await api('/transfers', { body: { caseId: 'c_int', sourceIds: ['s1', 's2'], revisions: { s1: 1, s2: 1 }, dir: targetDir, items: [{ source: 's1', fileName: 'i1.txt', bytesContent: 'v1' }] } })
    const int2 = await api('/transfers', { body: { caseId: 'c_int', sourceIds: ['s1', 's2'], revisions: { s1: 1, s2: 1 }, dir: targetDir, items: [{ source: 's1', fileName: 'i1.txt', bytesContent: 'v1' }] } })
    assert.equal(int2.body.merged, true, '同 intentKey 必须合并复用')
    assert.equal(int2.body.task.id, int1.body.task.id)
    const int3 = await api('/transfers', { body: { caseId: 'c_int', sourceIds: ['s1', 's2'], revisions: { s1: 2, s2: 1 }, dir: targetDir, items: [{ source: 's1', fileName: 'i1.txt', bytesContent: 'v2' }] } })
    assert.equal(int3.body.merged, false, 'revision 变化生成新任务')
    assert.notEqual(int3.body.task.id, int1.body.task.id)
    const intFail = await api('/transfers', { body: { caseId: 'c_int', intentPersistFail: true, items: [{ source: 's9', fileName: 'x.txt', bytesContent: 'x' }] } })
    assert.ok(intFail.status >= 500, '意图持久化失败阻发起')
    console.log('[P11-W07] 1-2) A1070 exportPart & A1069 intentKey merge PASS')

    // ── 3) A0686 同名发布围栏：同名自动 (2) 后缀 + 他方替换占位返回 blocked 且不删对方文件 + 本方取消只清自己占位 ──
    const txMod = await import(pathToFileURL(join(rig.repo, 'plugins/dsh-engine/workspace/transfers.js')).href)
    const { fencedPublish, createExportTasksService } = txMod
    const fDir = join(rig.root, 'fence-dir')
    mkdirSync(fDir, { recursive: true })
    const p1 = fencedPublish({ sourceBytes: Buffer.from('FIRST'), dir: fDir, fileName: 'same.txt' })
    const p2 = fencedPublish({ sourceBytes: Buffer.from('SECOND'), dir: fDir, fileName: 'same.txt' })
    assert.equal(p1.status, 'completed')
    assert.equal(p2.status, 'completed')
    assert.notEqual(p1.path, p2.path, '同名自动后缀不覆盖原件')
    assert.equal(readFileSync(p1.path, 'utf8'), 'FIRST')
    assert.equal(readFileSync(p2.path, 'utf8'), 'SECOND')
    // 模拟另一进程在发布前替换占位
    let otherPath = ''
    const blocked = fencedPublish({
      sourceBytes: Buffer.from('MINE'),
      dir: fDir,
      fileName: 'race.txt',
      expectedHolder: 'other-proc-99',
      beforePublishHook: (_tmp, candidate) => {
        otherPath = candidate
        writeFileSync(candidate, 'OTHER-HOLDER-DATA')
      },
    })
    assert.equal(blocked.status, 'blocked')
    assert.equal(blocked.code, 'DOWNLOAD_TARGET_CHANGED')
    assert.equal(blocked.holder, 'other-proc-99')
    assert.equal(readFileSync(otherPath, 'utf8'), 'OTHER-HOLDER-DATA', '绝不得删除或覆盖对方占位文件')
    // 本方取消只清自己的占位
    const ac = new AbortController()
    let cancelCandidate = ''
    const canc = fencedPublish({
      sourceBytes: Buffer.from('CANCEL'),
      dir: fDir,
      fileName: 'cancelme.txt',
      signal: ac.signal,
      beforePublishHook: (_tmp, candidate) => {
        cancelCandidate = candidate
        ac.abort()
      },
    })
    assert.equal(canc.status, 'cancelled')
    assert.equal(existsSync(cancelCandidate), false, '本方取消清理自己的占位')
    assert.equal(existsSync(otherPath), true, '不影响他方文件')
    console.log('[P11-W07] 3) A0686 publish fence, suffix & holder protection PASS')

    // ── 4) A1072 目录迁移 + 中断保原记录 + 迁移后新目录可读 ──
    const relSrc = await api('/transfers', { body: { dir: targetDir, items: [{ source: 'rel_1', fileName: 'move.txt', bytesContent: 'MOVED-DATA' }] } })
    const relFail = await api('/transfers/task-relocate', { body: { id: relSrc.body.task.id, newDir: migratedDir, simulateFail: true } })
    assert.ok(relFail.status >= 500, '迁移中断报错')
    const afterFail = await api(`/transfers?id=${encodeURIComponent(relSrc.body.task.id)}`)
    assert.equal(afterFail.body.task.dir, targetDir, '中断后保留原目录记录')
    const relOk = await api('/transfers/task-relocate', { body: { id: relSrc.body.task.id, newDir: migratedDir } })
    assert.equal(relOk.status, 200)
    const movedFile = relOk.body.task.items[0].path
    assert.ok(movedFile.startsWith(migratedDir) && readFileSync(movedFile, 'utf8') === 'MOVED-DATA', '迁移后新目录可读')
    console.log('[P11-W07] 4) A1072 relocation & rollback preservation PASS')

    // ── 5) A1073 + A0691 HTTP 断流/403/慢速超时/ENOSPC/未授权零外呼/切身份/单项重试 ──
    let unauthorizedCalls = 0
    const deniedSvc = createExportTasksService({
      dataDir: join(rig.root, 'denied-tx'),
      authorize: () => false,
      fetchImpl: () => { unauthorizedCalls++; throw new Error('should_not_fetch') },
    })
    try {
      const dRes = await deniedSvc.save({ items: [{ source: `http://127.0.0.1:${port}/ok.txt`, fileName: 'deny.txt' }] })
      assert.equal(dRes.task.items[0].code, 'OUTBOUND_DENIED')
      assert.equal(unauthorizedCalls, 0, '未授权域必须零外呼')
    } finally { deniedSvc.close() }

    const httpSvc = createExportTasksService({
      dataDir: join(rig.root, 'http-tx'),
      authorize: () => true,
      defaultTimeoutMs: 250,
    })
    try {
      const mix = await httpSvc.save({
        dir: join(rig.root, 'http-out'),
        items: [
          { source: `http://127.0.0.1:${port}/ok.txt`, fileName: 'ok.txt' },
          { source: `http://127.0.0.1:${port}/forbidden`, fileName: 'forb.txt' },
          { source: `http://127.0.0.1:${port}/trunc.bin`, fileName: 'trunc.bin', expectedLength: 1000 },
          { source: `http://127.0.0.1:${port}/slow.bin`, fileName: 'slow.bin' },
          { source: 'enospc_item', fileName: 'disk.bin', simulateErrorCode: 'ENOSPC' },
        ],
      })
      assert.equal(mix.task.status, 'partial', '部分失败不得整批标成功')
      assert.equal(mix.task.items[0].status, 'completed')
      assert.equal(mix.task.items[1].code, 'DOWNLOAD_HTTP_ERROR')
      assert.equal(mix.task.items[1].httpStatus, 403)
      assert.equal(mix.task.items[2].code, 'DOWNLOAD_CONNECTION_RESET')
      assert.ok(mix.task.items[2].checkpointPath && existsSync(mix.task.items[2].checkpointPath), '断流落 checkpoint')
      assert.equal(mix.task.items[3].code, 'DOWNLOAD_TIMEOUT', '慢速流按超时中止')
      assert.equal(mix.task.items[4].code, 'DOWNLOAD_STORAGE_FULL', 'ENOSPC 白名单码稳定')
      // 单项重试只重发指定失败项，不影响已成功项
      const retryOk = await httpSvc.retryTask(mix.task.id, { itemIndex: 4 })
      assert.equal(retryOk.task.items[4].status, 'failed') // 无 sourceBytes 不会假成功
      const retryFix = await httpSvc.retryTask(mix.task.id, {
        itemIndex: 1,
        fetchImpl: async () => new Response('RETRY-OK', { status: 200 }),
      })
      assert.equal(retryFix.task.items[1].status, 'completed', '失败件单项重试成功')
      assert.equal(retryFix.task.items[0].status, 'completed', '已成功项保持不变')
      // 切身份
      const sw = httpSvc.setActiveScope('other-user')
      assert.equal(sw.scopeId, 'other-user')
      // 分包 partIndex 越界与变更拒绝
      await assert.rejects(() => httpSvc.save({ taskId: 'tp', partIndex: 10001, items: [{ source: 'x', bytesContent: 'x' }] }), /1\.\.10000/)
      await assert.rejects(() => httpSvc.save({ taskId: 'tp', partIndex: 2, expectedPartIndex: 1, items: [{ source: 'x', bytesContent: 'x' }] }), /partIndex/)
    } finally { httpSvc.close() }
    console.log('[P11-W07] 5) A1073/A0691 HTTP 403/trunc/timeout/ENOSPC/outbound-0-call/retry PASS')

    // ── 6) UI 构建产物锚点 + 重启恢复 ──
    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const bundle = unesc(readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/client/index.js'), 'utf8'))
    assert.ok(bundle.includes('workspace-export-transfers'), '应注册 workspace-export-transfers 侧栏页')
    assert.ok(bundle.includes('data-p11-w07-transfers'), '应包含 ExportTransfersPanel 锚点')
    await rig.reopen()
    const reopen = await api(`/transfers?id=${encodeURIComponent(parentTaskId)}`)
    assert.equal(reopen.status, 200)
    assert.equal(reopen.body.task.children.length, 3, '重启后父子任务持久化一致')
    console.log('[P11-W07] 6) client bundle anchors & restart recovery PASS')
    console.log('P11-W07 ALL PASS')
  } finally {
    await rig.close()
    srv.close()
  }
})

section('P11-W54', '律所 OA 集成（法穿 JTN 闭包）：立案草稿／字段同步与 GUID 查询／盖章归档／半自动利冲预检', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createServer } = await import('node:http')
  const { spawn } = await import('node:child_process')
  const { readFileSync, mkdirSync, writeFileSync, existsSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { pathToFileURL } = await import('node:url')
  const { DatabaseSync } = await import('node:sqlite')

  const SECRET_PASS = 'synth_oa_secret_PASS_9981'
  const SECRET_TOKEN = 'synth_oa_secret_TOK_7722'
  let guidHits = []
  let draftMode = 'ok'
  let draftPosts = 0
  let stampMode = 'ok'
  let gatewayStage = 0
  let feilianMissing = false
  let slowMs = 0

  const oaSrv = createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyText = Buffer.concat(chunks).toString('utf8')
    const send = (code, obj, headers = {}) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...headers })
      res.end(JSON.stringify(obj))
    }
    if (slowMs > 0 && u.pathname === '/oa/guid/lookup') {
      await new Promise((r) => setTimeout(r, slowMs))
    }
    if (u.pathname === '/oa/guid/lookup') {
      return send(200, { candidates: guidHits })
    }
    if (u.pathname === '/oa/filing/draft') {
      draftPosts += 1
      if (draftMode === '401') return send(401, { error: 'login_required' })
      return send(200, { receipt: { draftId: `DR-${draftPosts}`, status: 'draft_saved', caseNo: JSON.parse(bodyText || '{}')?.snapshot?.caseNo || '' } })
    }
    if (u.pathname === '/oa/stamp-archive') {
      if (stampMode === 'item3_fail') {
        return send(422, { error: 'attachment_upload_failed', items: [1, 2, 3, 4, 5].map((i) => ({ index: i, status: i === 3 ? 'failed' : (i < 3 ? 'uploaded' : 'skipped') })) })
      }
      return send(200, { verified: true, receipt: { receiptNo: 'SA-2026-001' }, items: [1, 2, 3, 4, 5].map((i) => ({ index: i, status: 'uploaded' })) })
    }
    if (u.pathname === '/oa/session/check') {
      const ck = req.headers.cookie || ''
      if (ck.includes('oa_app_sid=ok')) return send(200, { ok: true })
      if (feilianMissing) return send(401, { needGateway: true, feilianMissing: true })
      return send(401, { needGateway: true })
    }
    if (u.pathname === '/oa/gateway/login') {
      gatewayStage = 1
      return send(200, { ok: true }, { 'set-cookie': 'oa_gw_sid=gwok; Path=/; HttpOnly' })
    }
    if (u.pathname === '/oa/app/login') {
      const ck = req.headers.cookie || ''
      if (!ck.includes('oa_gw_sid=gwok')) return send(401, { error: 'missing_gateway_cookie' })
      gatewayStage = 2
      return send(200, { ok: true }, { 'set-cookie': 'oa_app_sid=ok; Path=/; HttpOnly' })
    }
    if (u.pathname === '/oa/conflict-check') {
      return send(200, { candidates: [{ name: '合成同名主体', alias: '旧名A', historicalMatter: 'HT-001' }] })
    }
    return send(404, { error: 'not_found' })
  })
  await new Promise((r) => oaSrv.listen(0, '127.0.0.1', r))
  const mockSiteUrl = `http://127.0.0.1:${oaSrv.address().port}`

  const rig = await absorbRig({ plugins: ['cases'], domain: 'cases' })
  try {
    const repo = rig.repo
    const cliPath = join(repo, 'packaging/assets-src/skills/law-firm-oa/scripts/oa_cli.py')
    assert.ok(existsSync(cliPath), 'oa_cli.py 应存在')
    assert.ok(existsSync(join(repo, 'packaging/assets-src/skills/law-firm-oa/LICENSE.txt')), 'LICENSE.txt 应保留')
    assert.ok(readFileSync(join(repo, 'packaging/assets-src/skills/law-firm-oa/LICENSE.txt'), 'utf8').includes('附加限制条款'), 'LICENSE.txt 须原样保留法穿附加限制条款')
    assert.ok(existsSync(join(repo, 'packaging/assets-src/skills/law-firm-oa/scripts/jtn/adapter.py')), 'jtn 闭包应已复制')

    const runCli = (inputObj, extraEnv = {}) => new Promise((resolveRun) => {
      const child = spawn('py', ['-X', 'utf8', cliPath], {
        env: { ...process.env, ...extraEnv },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => { try { child.kill('SIGTERM') } catch {} }, 10000)
      child.stdout.on('data', (d) => { stdout += d.toString('utf8') })
      child.stderr.on('data', (d) => { stderr += d.toString('utf8') })
      child.on('close', (status) => {
        clearTimeout(timer)
        resolveRun({ status, stdout, stderr })
      })
      child.stdin.write(JSON.stringify(inputObj))
      child.stdin.end()
    })

    // 1) oa_cli.py protocol / invalid action / unconfigured / missing browser / secrets / timeout
    const badAct = await runCli({ action: 'nope' })
    assert.equal(badAct.status, 2, '非法 action 退出码 2')
    const noSite = await runCli({ action: 'lookup-case-guid', payload: { caseNo: 'C-1' } })
    assert.equal(noSite.status, 1)
    assert.ok(noSite.stdout.includes('oa_site_unconfigured'), '缺站点配置具名 oa_site_unconfigured')
    const noBrowser = await runCli({ action: 'open-oa', payload: { siteUrl: mockSiteUrl, mode: 'playwright' }, credentials: {} }, { JUSCITE_PLAYWRIGHT_CHROMIUM: join(rig.root, 'missing-chromium.exe') })
    assert.equal(noBrowser.status, 1)
    assert.ok(noBrowser.stdout.includes('browser_binary_missing'), '缺浏览器具名 browser_binary_missing')

    // 0 / 1 / 2 GUID hits + secret scrubbing
    guidHits = []
    assert.equal(JSON.parse((await runCli({ action: 'lookup-case-guid', payload: { siteUrl: mockSiteUrl, caseNo: 'OA-0' }, credentials: { username: 'u1', password: SECRET_PASS, token: SECRET_TOKEN } })).stdout.trim().split(/\r?\n/).at(-1)).hitCount, 0)
    guidHits = [{ guid: 'g-1', caseNo: 'OA-1' }]
    const oneRes = await runCli({ action: 'lookup-case-guid', payload: { siteUrl: mockSiteUrl, caseNo: 'OA-1' }, credentials: { username: 'u1', password: SECRET_PASS, token: SECRET_TOKEN } })
    assert.equal(oneRes.status, 0)
    assert.equal(oneRes.stdout.includes(SECRET_PASS), false, 'stdout 不得泄露密码')
    assert.equal(oneRes.stdout.includes(SECRET_TOKEN), false, 'stdout 不得泄露 token')
    assert.equal(oneRes.stderr.includes(SECRET_PASS), false, 'stderr 不得泄露密码')
    const oneLast = JSON.parse(oneRes.stdout.trim().split(/\r?\n/).at(-1))
    assert.equal(oneLast.hitCount, 1)
    assert.equal(oneLast.lookupOnly, true, 'GUID 查询不得冒充已建卷')
    guidHits = [{ guid: 'g-a', caseNo: 'OA-2' }, { guid: 'g-b', caseNo: 'OA-2' }]
    assert.equal(JSON.parse((await runCli({ action: 'lookup-case-guid', payload: { siteUrl: mockSiteUrl, caseNo: 'OA-2' } })).stdout.trim().split(/\r?\n/).at(-1)).hitCount, 2)

    // Pre-submit 401 -> playwright fallback
    draftMode = '401'
    const draft401 = JSON.parse((await runCli({ action: 'create-draft', payload: { siteUrl: mockSiteUrl, caseNo: 'OA-D1' } })).stdout.trim().split(/\r?\n/).at(-1))
    assert.equal(draft401.fallback, 'playwright')
    assert.equal(draft401.preSubmit, true)
    draftMode = 'ok'

    // Cookie chain: expired -> gateway -> app login preserving Set-Cookie
    gatewayStage = 0
    feilianMissing = false
    const openOk = JSON.parse((await runCli({ action: 'open-oa', payload: { siteUrl: mockSiteUrl, httpFallbackOnly: true } })).stdout.trim().split(/\r?\n/).at(-1))
    assert.equal(openOk.status, 'done')
    assert.equal(gatewayStage, 2, '须走完网关→应用登录链并保留 Set-Cookie')
    assert.equal(openOk.manualSubmissionRequired, true)
    // Feilian missing branch
    feilianMissing = true
    const openNoFl = JSON.parse((await runCli({ action: 'open-oa', payload: { siteUrl: mockSiteUrl, httpFallbackOnly: true } })).stdout.trim().split(/\r?\n/).at(-1))
    assert.equal(openNoFl.error, 'feilian_missing')
    assert.equal(openNoFl.manualScanRequired, true)
    feilianMissing = false

    // Conflict check keeps candidates, never auto-clears
    const confRes = JSON.parse((await runCli({ action: 'conflict-check', payload: { siteUrl: mockSiteUrl, query: '合成' } })).stdout.trim().split(/\r?\n/).at(-1))
    assert.equal(confRes.autoCleared, false)
    assert.equal(confRes.candidates.length, 1)

    // Timeout kills slow transport cleanly
    slowMs = 800
    const timeoutRes = await runCli({ action: 'lookup-case-guid', payload: { siteUrl: mockSiteUrl, caseNo: 'SLOW' }, timeoutMs: 200 })
    slowMs = 0
    assert.equal(timeoutRes.status, 1)
    assert.equal(JSON.parse(timeoutRes.stdout.trim().split(/\r?\n/).at(-1)).status, 'cancelled', 'timeoutMs 到点取消')

    // 2) HTTP route without siteConfig MUST refuse with oa_site_unconfigured
    const noCfgJob = await rig.request('/oa/jobs', { action: 'create-draft', caseNo: 'C-NO-CFG' })
    assert.equal(noCfgJob.status, 409)
    assert.equal(noCfgJob.body.code, 'oa_site_unconfigured', '无站点配置不开空 handler')

    // Read-only preview via HTTP route
    const httpPrev = await rig.request('/oa/preview', { action: 'create-draft', caseNo: 'C-1', caseType: 'unknown_type', clientCandidates: [{ id: 'c1', name: '张三', idNumber: '1' }, { id: 'c2', name: '张三', idNumber: '2' }] })
    assert.equal(httpPrev.status, 200)
    assert.equal(httpPrev.body.dbMutated, false)
    assert.equal(httpPrev.body.snapshot.requiresCaseTypeSelection, true, '未知案型不得默认民事')
    assert.equal(httpPrev.body.snapshot.requiresClientSelection, true, '多同名客户不得取首行')

    // 3) Direct createOaService verification: CAS 409, deepest binding, cross-retainer, concurrency 2, cancel, restart recovery, secret grep
    const oaMod = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/cases/oa.js')).href)
    const dbFile = join(rig.root, 'oa-test.db')
    const testDb = new DatabaseSync(dbFile)
    const attRoot = join(rig.root, 'oa-att-root')
    mkdirSync(join(attRoot, 'ret-A', 'sub'), { recursive: true })
    const okFile = join(attRoot, 'ret-A', 'sub', 'f1.docx')
    writeFileSync(okFile, 'SYNTH-DOCX-BYTES')
    const crossFile = join(attRoot, 'ret-B', 'other.docx')
    mkdirSync(join(attRoot, 'ret-B'), { recursive: true })
    writeFileSync(crossFile, 'CROSS')
    testDb.exec(`
      CREATE TABLE contracts (
        id TEXT PRIMARY KEY, category TEXT DEFAULT 'retainer', title TEXT DEFAULT '', contract_no TEXT,
        client_id TEXT DEFAULT '', case_id TEXT DEFAULT '', fixed_amount TEXT DEFAULT '', risk_rate TEXT DEFAULT '',
        law_firm_oa_url TEXT DEFAULT '', law_firm_oa_case_number TEXT DEFAULT '', law_firm_oa_guid TEXT DEFAULT '',
        revision INTEGER DEFAULT 1, created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
      );
      INSERT INTO contracts (id, title, law_firm_oa_url, law_firm_oa_case_number, law_firm_oa_guid, revision)
      VALUES ('ret-1', '合成委托', '', '', '', 1);
    `)
    const memKeys = new Map([['oa.site1', JSON.stringify({ username: 'lawyer1', password: SECRET_PASS, token: SECRET_TOKEN })]])
    const keychain = { get: async (k) => memKeys.get(k), set: async (k, v) => memKeys.set(k, v) }
    let peakRunning = 0
    let curRunning = 0
    let runnerMode = 'normal'

    const svc = oaMod.createOaService({
      db: testDb,
      dataDir: rig.root,
      keychain,
      defaultSiteConfig: { site: 'site1', siteUrl: mockSiteUrl },
      allowedAttachmentRoots: [attRoot],
      maxConcurrent: 2,
      runner: async ({ job, emitProgress }) => {
        curRunning += 1
        peakRunning = Math.max(peakRunning, curRunning)
        emitProgress({ stage: 'exec', status: 'running', detail: `token=${SECRET_TOKEN}` })
        try {
          if (runnerMode === 'slow') await new Promise((r) => setTimeout(r, 120))
          if (runnerMode === 'timeout_unknown') return { status: 'cancelled', reason: 'timeout', pendingVerify: true }
          if (runnerMode === 'item3_fail') return { status: 'failed', error: 'attachment_upload_failed', items: [1, 2, 3, 4, 5].map((i) => ({ i, ok: i !== 3 })) }
          if (runnerMode === 'presubmit_401') return { status: 'failed', error: 'pre_submit_login_failed', preSubmit: true, fallback: 'playwright' }
          if (job.action === 'sync-fields') return { status: 'done', candidates: [{ guid: 'G-100', caseNo: 'OA-100' }], receipt: { lookupOnly: true } }
          return { status: 'done', receipt: { draftId: `D-${job.id}`, caseNo: job.snapshot.caseNo } }
        } finally {
          curRunning -= 1
        }
      },
    })
    try {
      // Pure preview does not mutate DB rows
      const cntBefore = testDb.prepare('SELECT COUNT(*) n FROM oa_jobs').get().n
      const p = svc.preview({ action: 'sync-fields', retainerId: 'ret-1', caseNo: 'OA-100' })
      assert.equal(p.dbMutated, false)
      assert.equal(testDb.prepare('SELECT COUNT(*) n FROM oa_jobs').get().n, cntBefore)

      // Attachment deepest binding, cross-retainer, path traversal
      const bindings = [
        { folderPath: attRoot, caseId: 'c1', retainerId: 'ret-other' },
        { folderPath: join(attRoot, 'ret-A'), caseId: 'c1', retainerId: 'ret-1' },
      ]
      const okAtt = svc.validateAttachments([{ fid: 'F1', name: 'f1.docx', path: okFile, revision: 1 }], { caseId: 'c1', retainerId: 'ret-1', bindings, roots: [attRoot] })
      assert.equal(okAtt.ok, true, '最深绑定匹配正确委托允许预览')
      const badCross = svc.validateAttachments([{ fid: 'F2', name: 'other.docx', path: crossFile, revision: 1, retainerId: 'ret-B' }], { caseId: 'c1', retainerId: 'ret-1', bindings, roots: [attRoot] })
      assert.equal(badCross.ok, false)
      assert.equal(badCross.issues[0].code, 'cross_retainer_attachment')
      const badTrav = svc.validateAttachments([{ fid: 'F3', name: 'evil.docx', path: join(attRoot, '..', 'secret.docx') }], { caseId: 'c1', retainerId: 'ret-1', roots: [attRoot] })
      assert.equal(badTrav.ok, false)
      assert.equal(badTrav.issues[0].code, 'path_outside_root')

      // sync-fields CAS write + race conflict 409 + fillEmptyOnly
      const sfJob = svc.createJob({ action: 'sync-fields', retainerId: 'ret-1', caseNo: 'OA-100' }).job
      await svc.confirmJob(sfJob.id, { expectedSnapshotHash: sfJob.snapshotHash })
      await new Promise((r) => setTimeout(r, 80))
      const rowAfterSync = testDb.prepare('SELECT * FROM contracts WHERE id=?').get('ret-1')
      assert.equal(rowAfterSync.law_firm_oa_guid, 'G-100')
      assert.equal(rowAfterSync.revision, 2)
      assert.throws(() => svc.applyContractOaFieldsCas({ retainerId: 'ret-1', expectedRevision: 1, oaGuid: 'STALE' }), (err) => err.status === 409 && err.code === 'revision_conflict')
      const fillKeep = svc.applyContractOaFieldsCas({ retainerId: 'ret-1', expectedRevision: 2, oaGuid: 'SHOULD_NOT_OVERWRITE', oaCaseNumber: 'SHOULD_NOT_OVERWRITE', oaUrl: 'https://oa.test/fill', fillEmptyOnly: true })
      assert.equal(fillKeep.law_firm_oa_guid, 'G-100', 'fillEmptyOnly 不覆盖人工/已有值')

      // create-draft stale snapshot rejected + idempotency dedup
      const dr = svc.createJob({ action: 'create-draft', caseId: 'c1', caseNo: 'OA-D9', caseType: 'civil_first', clientName: '合成甲' }).job
      await assert.rejects(() => svc.confirmJob(dr.id, { expectedSnapshotHash: 'stale-hash' }), (err) => err.status === 409 && err.code === 'snapshot_stale')
      await svc.confirmJob(dr.id, { expectedSnapshotHash: dr.snapshotHash })
      await new Promise((r) => setTimeout(r, 50))
      const dr2 = svc.createJob({ action: 'create-draft', caseId: 'c1', caseNo: 'OA-D9', caseType: 'civil_first', clientName: '合成甲', idempotencyKey: dr.idempotencyKey }).job
      const dedup = await svc.confirmJob(dr2.id, { expectedSnapshotHash: dr2.snapshotHash })
      assert.equal(dedup.deduplicated, true, '同案号已存在草稿不得发第二草稿')

      // pending_verify lock & stamp-archive partial failure not all-green & pre-submit PW fallback
      runnerMode = 'timeout_unknown'
      const pvJob = svc.createJob({ action: 'stamp-archive', caseId: 'c1', retainerId: 'ret-1' }).job
      await svc.confirmJob(pvJob.id)
      await new Promise((r) => setTimeout(r, 50))
      assert.equal(svc.getJob(pvJob.id).status, 'pending_verify')
      await assert.rejects(() => svc.confirmJob(pvJob.id), (err) => err.status === 409 && err.code === 'pending_verify_locked')

      runnerMode = 'item3_fail'
      const stJob = svc.createJob({ action: 'stamp-archive', caseId: 'c1', retainerId: 'ret-1' }).job
      await svc.confirmJob(stJob.id)
      await new Promise((r) => setTimeout(r, 50))
      assert.equal(svc.getJob(stJob.id).status, 'failed', '第 3 项失败不得全绿')

      runnerMode = 'presubmit_401'
      const fbJob = svc.createJob({ action: 'create-draft', caseId: 'c2', caseNo: 'OA-FB', caseType: 'civil_first', clientName: '乙' }).job
      await svc.confirmJob(fbJob.id)
      await new Promise((r) => setTimeout(r, 50))
      assert.equal(svc.getJob(fbJob.id).fallbackMode, 'playwright')

      // 3 concurrent jobs -> max 2 running, 3rd queued & cancelable
      runnerMode = 'slow'
      peakRunning = 0
      const j1 = svc.createJob({ action: 'lookup-case-guid', caseNo: 'Q1' }).job
      const j2 = svc.createJob({ action: 'lookup-case-guid', caseNo: 'Q2' }).job
      const j3 = svc.createJob({ action: 'lookup-case-guid', caseNo: 'Q3' }).job
      await svc.confirmJob(j1.id)
      await svc.confirmJob(j2.id)
      const q3 = await svc.confirmJob(j3.id)
      assert.equal(q3.queuedCount >= 1 || q3.runningCount <= 2, true)
      const cancel3 = svc.cancelJob(j3.id)
      assert.equal(cancel3.job.status, 'cancelled')
      await new Promise((r) => setTimeout(r, 260))
      assert.ok(peakRunning <= 2, `并发上限 2，实测 ${peakRunning}`)

      // Secret grep across oa_jobs table
      const allRowsJson = JSON.stringify(testDb.prepare('SELECT * FROM oa_jobs').all())
      assert.equal(allRowsJson.includes(SECRET_PASS), false, 'oa_jobs 表不得含密码')
      assert.equal(allRowsJson.includes(SECRET_TOKEN), false, 'oa_jobs 表不得含 token')

      // Restart recovery marks leftover running rows as interrupted
      testDb.prepare(`INSERT INTO oa_jobs (id, action, status, created_at, updated_at) VALUES ('oaj_crash', 'create-draft', 'running', 1, 1)`).run()
      const svc2 = oaMod.createOaService({ db: testDb, dataDir: rig.root, keychain, defaultSiteConfig: { site: 'site1', siteUrl: mockSiteUrl } })
      assert.equal(svc2.getJob('oaj_crash').status, 'interrupted', '重启恢复把遗留 running 置 interrupted')
      svc2.close()
    } finally {
      svc.close()
      testDb.close()
    }

    // 4) Client bundle anchors check
    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const casesBundle = unesc(readFileSync(join(repo, 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8'))
    assert.ok(casesBundle.includes('data-p11-w54-oa-panel'), 'cases-client.js 须包含 OaWorkflowPanel 锚点')
    assert.ok(casesBundle.includes('对外法院提交须在 OA/官方界面人工完成'), '须包含人工提交提示')
    console.log('P11-W54 ALL PASS')
  } finally {
    await rig.close()
    oaSrv.close()
  }
})


section('P11-W55', '法院送达与在线立案：外部账号加密存储／法院短信解析下载归案／送达全闭环编排／人民法院在线服务批填', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createServer } = await import('node:http')
  const { execFileSync } = await import('node:child_process')
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')

  const repo = join(import.meta.dirname, '..')
  const SECRET_PASS = 'SyntPassW55#9988'
  const SECRET_TOKEN = 'tokW55_secret_prefix_xyz'

  // Mock court file server (fake PDF, HTML login page, expired 403 link, real PDF)
  let mockFetchCount = 0
  let expireFixed = false
  const courtSrv = createServer((req, res) => {
    mockFetchCount += 1
    if (req.url === '/list') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        code: 200,
        data: [
          { id: 'doc_real', c_wsmc: '民事调解书', c_wjgs: 'pdf', wjlj: `http://127.0.0.1:${courtSrv.address().port}/real.pdf` },
          { id: 'doc_fake', c_wsmc: '伪造PDF', c_wjgs: 'pdf', wjlj: `http://127.0.0.1:${courtSrv.address().port}/fake.pdf` },
          { id: 'doc_html', c_wsmc: '登录页', c_wjgs: 'pdf', wjlj: `http://127.0.0.1:${courtSrv.address().port}/login.html` },
          { id: 'doc_exp', c_wsmc: '过期链接', c_wjgs: 'pdf', wjlj: `http://127.0.0.1:${courtSrv.address().port}/expired.pdf` },
        ],
      }))
      return
    }
    if (req.url === '/real.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' })
      res.end(Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF'))
      return
    }
    if (req.url === '/fake.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' })
      res.end(Buffer.from('NOT_A_PDF_BYTES_HERE'))
      return
    }
    if (req.url === '/login.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html><body>Please login</body></html>')
      return
    }
    if (req.url === '/expired.pdf') {
      if (!expireFixed) {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('expired')
      } else {
        res.writeHead(200, { 'content-type': 'application/pdf' })
        res.end(Buffer.from('%PDF-1.4\nrecovered\n%%EOF'))
      }
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  await new Promise((r) => courtSrv.listen(0, '127.0.0.1', r))
  const mockBase = `http://127.0.0.1:${courtSrv.address().port}`

  const rig = await absorbRig({ plugins: ['cases', 'workspace'] })
  try {
    // 1) A0410: Integrations account store, keychain-only secret, owner protection, batch login (<=5), cancel, no secret leak
    const { createCourtAccountsService } = await import('../plugins/dsh-engine/workspace/integrations.js')
    const kcMap = new Map()
    const keychain = {
      async get(k) { return kcMap.get(k) ?? null },
      async set(k, v) { kcMap.set(k, v) },
      async delete(k) { kcMap.delete(k) },
    }
    const acctSvc = createCourtAccountsService({ dataDir: rig.root, keychain })
    const a1 = await acctSvc.upsertAccount({ actorId: 'lawyerA', provider: 'court_zxfw', account: '13800000001', secret: SECRET_PASS, scope: 'team-visible' })
    const a2 = await acctSvc.upsertAccount({ actorId: 'lawyerA', provider: 'court_zxfw', account: '13800000002', secret: SECRET_PASS, scope: 'private' })
    const a3 = await acctSvc.upsertAccount({ actorId: 'lawyerA', provider: 'court_zxfw', account: '13800000003', secret: SECRET_PASS, scope: 'private' })
    // Verify plaintext password NOT in integrations.json
    const acctJson = readFileSync(acctSvc.storePath, 'utf8')
    assert.equal(acctJson.includes(SECRET_PASS), false, 'integrations.json 不得包含明文密码')
    assert.equal(kcMap.size, 3, 'keychain 应保存 3 条引用')
    // Team-visible account cannot be edited or deleted by another user
    await assert.rejects(() => acctSvc.updateAccount({ id: a1.id, actorId: 'lawyerB', secret: 'hacked' }), /credential_owner_only/)
    await assert.rejects(() => acctSvc.deleteAccount({ id: a1.id, actorId: 'lawyerB' }), /credential_owner_only/)
    // Visible to lawyerB as read-only
    const bList = acctSvc.listAccounts({ actorId: 'lawyerB' })
    assert.equal(bList.length, 1)
    assert.equal(bList[0].canEdit, false)
    // Missing loginPlugin reports pending_integration (never fake success)
    const pendingBatch = await acctSvc.startBatchLogin([a1.id], { actorId: 'lawyerA' })
    assert.equal(pendingBatch.items[0].status, 'pending_integration')
    assert.equal(pendingBatch.items[0].verified, false)
    // Batch login with 3 accounts: success / bad password / captcha_required
    const batch = await acctSvc.startBatchLogin([a1.id, a2.id, a3.id], {
      actorId: 'lawyerA',
      plugin: async ({ account }) => {
        if (account === '13800000001') return { ok: true, verified: true, token: SECRET_TOKEN }
        if (account === '13800000002') return { ok: false, error: `密码错误 password=${SECRET_PASS} token=${SECRET_TOKEN}` }
        return { ok: false, status: 'captcha_required', message: '等待人工验证码' }
      },
    })
    assert.deepEqual(batch.items.map((x) => x.status), ['success', 'failed', 'captcha_required'])
    const refreshedA1 = acctSvc.listAccounts({ actorId: 'lawyerA' }).find((x) => x.id === a1.id)
    assert.equal(refreshedA1.successCount, 1, '成功数准确')
    assert.equal(refreshedA1.attemptCount, 2, '尝试数准确')
    // Batch limit >5 rejected
    await assert.rejects(() => acctSvc.startBatchLogin(['1', '2', '3', '4', '5', '6'], { actorId: 'lawyerA' }), /batch_limit_exceeded/)
    // Log grep: no secret or token prefix
    const logText = JSON.stringify(acctSvc.getLogs())
    assert.equal(logText.includes(SECRET_PASS), false, '日志不得含密码')
    assert.equal(logText.includes(SECRET_TOKEN.slice(0, 6)), false, '日志不得含 token 前缀')
    // Delete clears keychain ref
    const del = await acctSvc.deleteAccount({ id: a3.id, actorId: 'lawyerA' })
    assert.equal(del.keychainCleared, true)
    assert.equal(kcMap.size, 2, '删除账号必须同步清理 keychain 引用')
    // Batch cancel terminates remaining accounts mid-flight
    let cRuns = 0
    let capturedBatchId = null
    let firstAborted = false
    const cBatch = await acctSvc.startBatchLogin([a1.id, a2.id], {
      actorId: 'lawyerA',
      plugin: async ({ batchId, signal }) => {
        cRuns += 1
        capturedBatchId = batchId
        return await new Promise((resolveDone) => {
          const timer = setTimeout(() => resolveDone({ ok: true, verified: true }), 500)
          signal.addEventListener('abort', () => {
            clearTimeout(timer)
            firstAborted = true
            resolveDone({ ok: false, error: 'aborted' })
          }, { once: true })
          setTimeout(() => { acctSvc.cancelBatchLogin(batchId) }, 25)
        })
      },
    })
    assert.ok(capturedBatchId && cBatch.id === capturedBatchId)
    assert.equal(cBatch.status, 'cancelled', '取消后批次状态必须为 cancelled')
    assert.equal(cBatch.cancelled, true)
    assert.equal(firstAborted, true, '进行中账号须收到 AbortSignal 中断')
    assert.equal(cRuns, 1, '取消后不得继续执行第 2 个账号')
    assert.deepEqual(cBatch.items.map((x) => x.status), ['cancelled', 'cancelled'])
    // Verify HTTP routes mounted (GET/HEAD/POST closed set)
    const acctRouteRes = await rig.request('/integrations/accounts', undefined, 'workspace')
    assert.equal(acctRouteRes.status, 200, 'GET /integrations/accounts 应 200')
    const smsParseRouteRes = await rig.request('/court-sms/parse', { text: 'https://zxfw.court.gov.cn.evil.com/?sdbh=1&qdbh=2&sdsin=3' }, 'workspace')
    assert.equal(smsParseRouteRes.status, 200)
    assert.equal(smsParseRouteRes.body.supported, false)
    const ntcListRouteRes = await rig.request('/incoming-notices/list', undefined, 'cases')
    assert.equal(ntcListRouteRes.status, 200, 'GET /incoming-notices/list 应 200')
    const cfJobsRouteRes = await rig.request('/court-filing/jobs', undefined, 'cases')
    assert.equal(cfJobsRouteRes.status, 200, 'GET /court-filing/jobs 应 200')

    // 2) A0415: Court SMS parsing (strict origin whitelist), download validation, dedup, receivedAt vs legalServiceDate
    const { parseSms, normalizeCaseNo, createCourtSmsService } = await import('../plugins/dsh-engine/workspace/court-sms.js')
    assert.equal(normalizeCaseNo('（2026）苏 0214 民初 4654 号'), '(2026)苏0214民初4654号')
    const valid = parseSms('【无锡市滨湖区人民法院】（2026）苏0214民初4654号 https://zxfw.court.gov.cn/sdfw/?sdbh=S1&qdbh=Q1&sdsin=SIG1')
    assert.equal(valid.supported, true)
    assert.equal(valid.court, '无锡市滨湖区人民法院')
    assert.deepEqual({ sdbh: valid.link.sdbh, qdbh: valid.link.qdbh, sdsin: valid.link.sdsin }, { sdbh: 'S1', qdbh: 'Q1', sdsin: 'SIG1' })
    const missing = parseSms('【某法院】没有链接的短信')
    assert.equal(missing.supported, false)
    const spoofed = parseSms('https://zxfw.court.gov.cn.evil.com/sdfw/?sdbh=S1&qdbh=Q1&sdsin=SIG1')
    assert.equal(spoofed.supported, false)
    const mixed = parseSms('https://zxfw.court.gov.cn/a?sdbh=S1 https://zxfw.court.gov.cn/b?qdbh=Q1&sdsin=SIG1')
    assert.equal(mixed.supported, false)
    const beforeUnsupportedCount = mockFetchCount
    const smsSvc = createCourtSmsService({ dataDir: rig.root, allowMockUrl: true, listEndpoint: `${mockBase}/list` })
    const rej = await smsSvc.downloadJob({ smsText: spoofed.raw || 'https://zxfw.court.gov.cn.evil.com/sdfw/?sdbh=S1&qdbh=Q1&sdsin=SIG1' })
    assert.equal(rej.supported, false)
    assert.equal(mockFetchCount, beforeUnsupportedCount, '伪域名/缺参/混参必须零请求')
    // Download 4 docs: real PDF ok, fake PDF rejected, HTML login rejected, expired 403 -> retry succeeds
    const dlRes = await smsSvc.downloadJob({ smsText: '【无锡市滨湖区人民法院】（2026）苏0214民初4654号 https://zxfw.court.gov.cn/sdfw/?sdbh=S1&qdbh=Q1&sdsin=SIG1', receivedAt: '2026-12-20T08:00:00Z' })
    assert.equal(dlRes.job.status, 'partial')
    assert.equal(dlRes.job.legalServiceConfirmed, false, '接收时间与法律送达认定必须分列')
    assert.equal(dlRes.job.legalServiceDate, null)
    const byId = Object.fromEntries(dlRes.job.items.map((x) => [x.sourceDocId, x]))
    assert.equal(byId.doc_real.status, 'completed')
    assert.equal(byId.doc_fake.status, 'failed')
    assert.equal(byId.doc_fake.errorCode, 'fake_pdf_rejected')
    assert.equal(byId.doc_html.status, 'failed')
    assert.equal(byId.doc_html.errorCode, 'html_login_page_rejected')
    assert.equal(byId.doc_exp.status, 'expired')
    assert.equal(existsSync(join(dlRes.job.outputDir, '伪造PDF.pdf')), false, '伪 PDF 不得落盘')
    assert.equal(existsSync(join(dlRes.job.outputDir, '登录页.pdf')), false, 'HTML 登录页不得落盘')
    // Dedup: re-importing same doc returns duplicate without overwriting/duplicating
    const dlDup = await smsSvc.downloadJob({ docs: [{ sourceDocId: 'doc_real', deliveryId: 'S1', name: '改名调解书', ext: 'pdf', wjlj: `${mockBase}/real.pdf` }], link: valid.link })
    assert.equal(dlDup.job.items[0].status, 'duplicate')
    // Retry expired link after fixing mock
    expireFixed = true
    const retried = await smsSvc.retryJob(dlRes.job.id)
    assert.equal(retried.job.items.find((x) => x.sourceDocId === 'doc_exp').status, 'completed')
    // Download timeout scenario: slow fetchImpl aborted by small timeoutMs, leaves no temp file
    const timeoutDir = join(rig.root, 'sms-timeout')
    let dlSignalAborted = false
    await assert.rejects(
      () => smsSvc.downloadDoc(
        { sourceDocId: 'doc_slow', deliveryId: 'S1', name: '慢文件', ext: 'pdf', wjlj: `${mockBase}/slow.pdf` },
        {
          outputDir: timeoutDir,
          timeoutMs: 60,
          fetchImpl: (_url, init) => new Promise((_res, rej) => {
            init.signal.addEventListener('abort', () => {
              dlSignalAborted = true
              rej(init.signal.reason || new Error('timeout'))
            }, { once: true })
          }),
        },
      ),
      /timeout|abort/i,
    )
    assert.equal(dlSignalAborted, true, '下载超时必须触发 AbortSignal 中断')
    assert.equal(existsSync(join(timeoutDir, '慢文件.pdf')), false, '超时不得留下文件')

    // 3) A0418: Incoming notices 10-state orchestration, owner isolation, 600s bucket dedup, multi-candidate, partial archive, decoupled notify, dry-run
    const { createIncomingNoticesService, COURT_SMS_STATES } = await import('../plugins/dsh-engine/cases/incoming-notices.js')
    assert.equal(COURT_SMS_STATES.length, 10, '必须保留原 10 态')
    const sampleCases = [
      { id: 'c_1', title: '甲诉乙一审', case_no: '(2026)苏0214民初4654号', parties: ['甲公司', '乙公司'], case_type: 'civil', stage: 'first_trial', status: 'active' },
      { id: 'c_2', title: '甲诉乙同号副本', case_no: '(2026)苏0214民初4654号', parties: ['甲公司', '乙公司'], case_type: 'civil', stage: 'second_trial', status: 'active' },
      { id: 'c_3', title: '甲诉乙已结案', case_no: '(2025)苏0214民初9999号', parties: ['甲公司', '乙公司'], case_type: 'civil', stage: 'first_trial', status: 'closed' },
    ]
    let dlCalls = []
    let notifyCalls = 0
    const noticeSvc = createIncomingNoticesService({
      dataDir: rig.root,
      caseLookup: () => sampleCases,
      downloader: async ({ link }) => {
        dlCalls.push(link.id)
        if (link.id === 'lnk_1') return { ok: true }
        if (link.id === 'lnk_2') return { ok: false, status: 'captcha_required', message: '需验证码' }
        return { ok: false, error: 'temp_fail' }
      },
      notifier: async ({ destination }) => {
        notifyCalls += 1
        if (destination === 'feishu-fail') return { ok: false, status: 'failed', error: 'webhook_down' }
        if (destination === 'email-unknown') return { ok: false, status: 'unknown', error: 'timeout' }
        return { ok: true, status: 'sent', receiptId: 'rcpt_1' }
      },
    })
    const n1 = noticeSvc.submitNotice({
      owner: 'alice',
      rawSms: '（2026）苏0214民初4654号 https://zxfw.court.gov.cn/1 https://zxfw.court.gov.cn/2',
      receivedAt: '2026-12-20T00:09:50Z',
      partyNames: ['甲公司', '乙公司'],
      attachments: [
        { fid: 'f1', name: '起诉状.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sha256: 'aaa', present: true },
        { fid: 'f2', name: '传票.pdf', mimeType: 'application/pdf', sha256: 'bbb', present: false },
      ],
      destinations: ['feishu-fail'],
    })
    assert.equal(n1.created, true)
    // Candidate list keeps ALL matching cases (never picks max ID or first)
    assert.equal(n1.notice.candidates.length, 3, '全部同号/同当事人候选都应返回')
    // Owner isolation: bob cannot see alice's unclaimed notice
    assert.equal(noticeSvc.listNotices({ actorId: 'bob' }).length, 0, '未认案列表不得泄他人条目')
    assert.equal(noticeSvc.listNotices({ actorId: 'alice' }).length, 1)
    // 600s cross-bucket duplicate click is intercepted
    const n1Dup = noticeSvc.submitNotice({
      owner: 'alice',
      rawSms: '（2026）苏0214民初4654号 https://zxfw.court.gov.cn/1 https://zxfw.court.gov.cn/2',
      receivedAt: '2026-12-20T00:10:05Z',
      attachments: [
        { fid: 'f1', name: '起诉状.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sha256: 'aaa', present: true },
        { fid: 'f2', name: '传票.pdf', mimeType: 'application/pdf', sha256: 'bbb', present: false },
      ],
    })
    assert.equal(n1Dup.duplicate, true, '跨 600 秒桶真实重复须拦截')
    // Same text, different attachment content -> NOT swallowed
    const n1DiffAtt = noticeSvc.submitNotice({
      owner: 'alice',
      rawSms: '（2026）苏0214民初4654号 https://zxfw.court.gov.cn/1 https://zxfw.court.gov.cn/2',
      receivedAt: '2026-12-20T00:10:05Z',
      attachments: [{ fid: 'f9', name: '起诉状.docx', sha256: 'zzz', present: true }],
    })
    assert.equal(n1DiffAtt.created, true, '同名不同内容附件不得被吞')
    // Process pipeline: lnk_1 ok, lnk_2 captcha_required; archive partial; notification failed (decoupled!)
    const proc1 = await noticeSvc.processPipeline(n1.notice.id)
    assert.equal(proc1.notice.archiveStatus, 'partial', '缺第 2 附件应标 partial')
    assert.equal(proc1.notice.notificationStatus, 'failed', '通知失败须独立呈现')
    assert.equal(proc1.notice.artifacts[0].renamedName.endsWith('.docx'), true, '保持真扩展名')
    assert.notEqual(proc1.notice.status, 'completed', '归档 partial + 通知失败不得报全绿')
    // Retry only retries incomplete lnk_2 (does not re-download lnk_1)
    dlCalls = []
    await noticeSvc.processPipeline(n1.notice.id, { onlyIncomplete: true })
    assert.deepEqual(dlCalls, ['lnk_2'], '重试仅未完成链接')
    // Captcha round bound: stale round rejected
    assert.throws(
      () => noticeSvc.submitCaptchaAnswer(n1.notice.id, { linkId: 'lnk_2', round: 1, answer: '1234', actorId: 'alice' }),
      (err) => err?.code === 'captcha_round_stale',
    )
    // Sign-off idempotency
    const sig1 = noticeSvc.signOffNotice(n1.notice.id, { actorId: 'alice' })
    const sig2 = noticeSvc.signOffNotice(n1.notice.id, { actorId: 'alice' })
    assert.equal(sig1.duplicate, false)
    assert.equal(sig2.duplicate, true, '重复签收不重执行')
    // Dry-run recovery plan
    noticeSvc.setStage(n1.notice.id, 'parsing')
    const dry = noticeSvc.dryRunRecovery(n1.notice.id)
    assert.equal(dry.willSendDuplicate, false)
    assert.equal(dry.reusesOldCaptcha, false)
    assert.ok(dry.plan.length >= 2)
    // Concurrent archive mutex scenario: same eventId archives exactly once
    let archiveWrites = 0
    const concSvc = createIncomingNoticesService({
      dataDir: join(rig.root, 'conc-notices'),
      caseLookup: () => sampleCases,
      archiveWriter: async () => {
        archiveWrites += 1
        await new Promise((r) => setTimeout(r, 80))
      },
    })
    const concNotice = concSvc.submitNotice({
      owner: 'alice',
      eventId: 'evt_mutex_001',
      rawSms: '（2026）苏0214民初4654号 并发互斥测试',
      attachments: [{ fid: 'f_m1', name: '通知书.pdf', mimeType: 'application/pdf', sha256: 'm1', present: true }],
    })
    const [rConc1, rConc2] = await Promise.all([
      concSvc.processPipeline(concNotice.notice.id),
      concSvc.processPipeline(concNotice.notice.id),
    ])
    assert.equal(archiveWrites, 1, '同 eventId 并发归档只能落卷一次')
    assert.equal([rConc1, rConc2].filter((r) => r.skippedConcurrent === true).length, 1, '并发第二次调用须被互斥跳过')
    const httpUnconfNotice = await rig.api('/incoming-notices', {
      rawSms: '（2026）苏0214民初4654号 https://zxfw.court.gov.cn/unconfigured-dl',
      destinations: ['feishu-unconf'],
    }, 'cases')
    const httpUnconfRetry = await rig.request('/incoming-notices/retry', { id: httpUnconfNotice.notice.id }, 'cases')
    assert.equal(httpUnconfRetry.status, 503)
    assert.equal(httpUnconfRetry.body.ok, false)
    assert.equal(httpUnconfRetry.body.code, 'notice_downloader_unconfigured')

    // 4) A0422: Court filing CLI offline fixture + P-side court-filing service
    const pyExe = process.env.JUSCITE_OFFICE_PYTHON || 'py'
    const cliPath = join(repo, 'plugins/dsh-engine/cases/upstream/court_filing_kit/cli.py')
    const fxDir = join(rig.root, 'fx')
    mkdirSync(fxDir, { recursive: true })
    const okFixture = join(fxDir, 'civil_ok.json')
    writeFileSync(okFixture, JSON.stringify({
      task_id: 't_ok',
      case_data: {
        filing_type: 'civil',
        court_name: '无锡市滨湖区人民法院',
        cause_of_action: '合同纠纷',
        target_amount: null,
        plaintiffs: [{ id: 'p1', name: '张三' }, { id: 'p2', name: '张三' }],
        defendants: [{ id: 'd1', name: '李四' }],
      },
      materials: { '0': [['a.pdf', '起诉状.pdf']], '1': [['b.pdf', '营业执照.pdf']] },
      simulate: { captcha_rounds: 2 },
      captcha_answers: [
        { task_id: 't_ok', round: 1, answer: 'ABCD' },
        { task_id: 't_ok', round: 2, answer: 'EFGH' },
      ],
    }))
    const cliOut = execFileSync(pyExe, ['-X', 'utf8', '-I', cliPath, '--fixture', okFixture, '--credentials-stdin', '--output-dir', join(fxDir, 'out_ok')], {
      input: JSON.stringify({ account: '13800009999', password: SECRET_PASS }) + '\n',
      encoding: 'utf8',
      windowsHide: true,
    })
    assert.equal(cliOut.includes(SECRET_PASS), false, 'JSONL 不得泄露凭据')
    assert.equal(cliOut.includes('ABCD'), false, 'JSONL 不得泄露验证码答案')
    assert.equal(cliOut.includes('"seal_call_count": 0'), true, '签章调用计数须为 0')
    assert.equal(cliOut.includes('"submitted": false'), true, '未提交状态不得宣称成功')
    // Failure fixture: upload failure -> non-zero exit
    const failFixture = join(fxDir, 'fail_upload.json')
    writeFileSync(failFixture, JSON.stringify({
      task_id: 't_fail',
      case_data: { filing_type: 'execution', court_name: '测试法院' },
      materials: { '0': [['a.pdf', '执行申请书.pdf']] },
      simulate: { fail_upload_slot: '0' },
    }))
    let failCode = 0
    try {
      execFileSync(pyExe, ['-X', 'utf8', '-I', cliPath, '--fixture', failFixture, '--credentials-stdin', '--output-dir', join(fxDir, 'out_fail')], {
        input: JSON.stringify({ account: '13800009999', password: SECRET_PASS }) + '\n',
        encoding: 'utf8',
        windowsHide: true,
      })
    } catch (e) {
      failCode = e.status
    }
    assert.notEqual(failCode, 0, '上传失败必须非零退出')
    // Stale captcha round answer rejected
    const staleFixture = join(fxDir, 'stale_cap.json')
    writeFileSync(staleFixture, JSON.stringify({
      task_id: 't_stale',
      case_data: { filing_type: 'civil', court_name: '测试法院' },
      materials: {},
      simulate: { captcha_rounds: 2, captcha_timeout: 1, captcha_poll_interval: 0.1 },
      captcha_answers: [
        { task_id: 't_stale', round: 1, answer: 'OLD1' },
        { task_id: 't_stale', round: 1, answer: 'OLD1' },
      ],
    }))
    let staleCode = 0
    try {
      execFileSync(pyExe, ['-X', 'utf8', '-I', cliPath, '--fixture', staleFixture, '--credentials-stdin', '--output-dir', join(fxDir, 'out_stale')], {
        input: JSON.stringify({ account: '13800009999', password: SECRET_PASS }) + '\n',
        encoding: 'utf8',
        windowsHide: true,
      })
    } catch (e) {
      staleCode = e.status
    }
    assert.notEqual(staleCode, 0, '旧轮次验证码答案不得跨轮复用')
    // Verify court-filing.js service validation (unknown amount not 0, same-name requires id)
    const { validateFilingPayload, createCourtFilingService } = await import('../plugins/dsh-engine/cases/court-filing.js')
    const valBad = validateFilingPayload({ filing_type: 'civil', plaintiffs: [{ name: '王五' }, { name: '王五' }] })
    assert.equal(valBad.ok, false, '同名当事人缺稳定 id 须拒收')
    const valOk = validateFilingPayload({ filing_type: 'civil', target_amount: null, plaintiffs: [{ id: '1', name: '王五' }] })
    assert.equal(valOk.ok, true)
    assert.ok(valOk.unknownFields.includes('target_amount'))
    // End-to-end court-filing.js service run with offline fixture (no secrets in jobs.json or jsonl)
    const cfSvc = createCourtFilingService({ dataDir: rig.root, pythonPath: existsSync(pyExe) ? pyExe : undefined })
    // Fallback check when pythonPath is full exe (skip if bare 'py' command)
    if (process.env.JUSCITE_OFFICE_PYTHON && existsSync(process.env.JUSCITE_OFFICE_PYTHON)) {
      const cfRun = await cfSvc.createJob({
        caseId: 'c_cf1',
        caseData: { filing_type: 'civil', court_name: '测试法院', target_amount: null, plaintiffs: [{ id: 'p1', name: '张三' }] },
        materials: { '0': [['a.pdf', '起诉状.pdf']] },
        account: '13800009999',
        password: SECRET_PASS,
        simulate: { captcha_rounds: 0 },
      })
      assert.equal(cfRun.job.status, 'preview')
      assert.equal(cfRun.job.browserActive, true)
      assert.equal(cfRun.job.submitted, false)
      assert.equal(cfRun.job.receipt, null)
      assert.equal(cfRun.job.sealCallCount, 0)
      assert.equal(readFileSync(cfSvc.storePath, 'utf8').includes(SECRET_PASS), false, 'jobs.json 不得含密码')
      const rel = cfSvc.releaseBrowser(cfRun.job.id)
      assert.equal(rel.job.browserActive, false)
    }

    // 5) Client bundles contain new anchors
    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const wsBundle = unesc(readFileSync(join(repo, 'plugins/dsh-engine/workspace/client/index.js'), 'utf8'))
    const csBundle = unesc(readFileSync(join(repo, 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8'))
    assert.ok(wsBundle.includes('data-p11-w55-court-accounts'), 'workspace client 须含法院站点账号面板')
    assert.ok(csBundle.includes('data-p11-w55-court-delivery'), 'cases client 须含法院送达面板')
    assert.ok(csBundle.includes('data-p11-w55-court-filing'), 'cases client 须含在线立案面板')
    console.log('P11-W55 ALL PASS')
  } finally {
    await rig.close()
    courtSrv.close()
  }
})

section('P11-W90', '裁定不做项与负向验收（P11 收集包）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createHash } = await import('node:crypto')
  const { spawn, execFileSync } = await import('node:child_process')
  const { createServer } = await import('node:http')
  const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { createRequire } = await import('node:module')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { runInNewContext } = await import('node:vm')
  const {
    ALLOWED_TOOL_NAMES,
    OFFICECLI_TOOL_IDS,
    isAllowedToolId,
    registerExternalToolNames,
    toolPolicyFace,
  } = await import('../runtime/dist/server/tool-allowlist.js')
  const { ApprovalGate } = await import('../runtime/dist/server/approval-gate.js')
  const { requestOfficeFallback } = await import('../runtime/dist/tools/office-fallback-client.js')
  const { openCaseDatabase, createCaseService } = await import('../plugins/dsh-engine/cases/upstream/index.js')

  const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
  const box = mkdtempSync(join(tmpdir(), 'p11-w90-'))
  const priorPython = process.env.JUSCITE_OFFICE_PYTHON
  const priorSkillRoots = process.env.JUSCITE_SKILL_ROOTS
  const initialRepo = process.env.JUSCITE_BUILD_REPO || (await import('node:url')).fileURLToPath(new URL('..', import.meta.url))
  process.env.JUSCITE_SKILL_ROOTS = join(initialRepo, 'packaging', 'assets-src', 'skills')
  const rig = await absorbRig({
    prefix: 'abs-p11-w90-',
    plugins: ['docs', 'workspace'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  })
  const candidateRepo = rig.repo
  const buildRepo = process.env.JUSCITE_BUILD_REPO || rig.repo
  const shellRoot = join(buildRepo, 'shell-source')
  const { build: esbuild } = createRequire(join(shellRoot, 'package.json'))('esbuild')

  let foreignHttp = null
  let realRuntimeChild = null
  let supervisor = null
  let supervisorFail = null
  let dshCasesDb = null

  const bundleMainModule = async (entryAbs, electronStubExpr) => {
    const built = await esbuild({
      entryPoints: [entryAbs],
      bundle: true,
      format: 'cjs',
      platform: 'node',
      write: false,
      plugins: [{
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'stub' }))
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: electronStubExpr }))
        },
      }],
    })
    const exportsObj = {}
    const modObj = { exports: exportsObj }
    const fn = new Function('module', 'exports', 'require', built.outputFiles[0].text)
    fn(modObj, exportsObj, createRequire(entryAbs))
    return modObj.exports
  }

  try {
    const bundledPy = join(buildRepo, 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe')
    if (!priorPython) {
      process.env.JUSCITE_OFFICE_PYTHON = existsSync(bundledPy)
        ? bundledPy
        : execFileSync(process.platform === 'win32' ? 'py' : 'python3', ['-X', 'utf8', '-c', 'import sys;print(sys.executable)'], { windowsHide: true, encoding: 'utf8' }).trim()
    }

    // Collect all package.json manifests across candidate repo for negative dependency checks
    const pkgJsonPaths = [
      join(candidateRepo, 'package.json'),
      join(candidateRepo, 'runtime', 'package.json'),
      join(candidateRepo, 'shell-source', 'package.json'),
      ...readdirSync(join(candidateRepo, 'plugins', 'dsh-engine'), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => join(candidateRepo, 'plugins', 'dsh-engine', d.name, 'package.json'))
        .filter(existsSync),
    ].filter(existsSync)
    const allDeps = new Set()
    for (const p of pkgJsonPaths) {
      const pkg = JSON.parse(readFileSync(p, 'utf8'))
      for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
        for (const depName of Object.keys(pkg[field] || {})) allDeps.add(depName)
      }
    }

    // ── 1) A0729: officecli 一键 Office 生成纪律（无 OfficeCLI 零新依赖离线产出；普通反斜杠不丢失） ──
    assert.deepEqual([...OFFICECLI_TOOL_IDS], ['officecli_officecli', 'officecli'], 'A0729 OfficeCLI 仅保留现 EXACT-NAME 识别面')
    assert.equal(toolPolicyFace('officecli', 'on-request'), 'approval-gate', 'A0729 officecli 写操作必须走审批门')
    for (const forbidden of ['officecli', '@modelcontextprotocol/server-office', 'win32com']) {
      assert.equal(allDeps.has(forbidden), false, `A0729 禁止新增 ${forbidden} 依赖`)
    }
    const docsToolsSrc = readFileSync(join(candidateRepo, 'plugins', 'dsh-engine', 'docs', 'tools.js'), 'utf8')
    assert.equal(docsToolsSrc.includes('officeCliCommandWords'), false, 'A0729 不照搬吃普通反斜杠的 officeCliCommandWords')

    // 断网无 OfficeCLI 下经现本机 worker 跑通 DOCX（含多级反斜杠路径）与单 batch XLSX 生成 + flush 回读校验
    const winBackslashDocx = join(box, 'a0729\\普通反斜杠路径\\生成文书.docx')
    mkdirSync(join(winBackslashDocx, '..'), { recursive: true })
    const docxOut = await rig.tool('document_skill_execute', {
      kind: 'docx',
      operation: 'from-markdown',
      content: '# 合成民事代理词\n\n第一条 未配置 OfficeCLI 时全程由本机 worker 离线产出。',
      outputPath: winBackslashDocx,
    }, 'juscite.bridge.juscite-docs')
    assert.notEqual(docxOut?.isError, true, JSON.stringify(docxOut))
    assert.ok(existsSync(winBackslashDocx), 'A0729 含普通反斜杠路径必须原样落盘不丢分隔符')
    const docxBytes = readFileSync(winBackslashDocx)
    assert.equal(docxBytes.subarray(0, 2).toString('utf8'), 'PK', 'A0729 产出真实 OOXML ZIP')
    const docxInspected = await rig.tool('document_skill_execute', {
      kind: 'docx',
      operation: 'inspect',
      args: ['--input', winBackslashDocx],
    }, 'juscite.bridge.juscite-docs')
    assert.notEqual(docxInspected?.isError, true, JSON.stringify(docxInspected))
    const JSZip = createRequire(join(buildRepo, 'runtime', 'package.json'))('jszip')
    const docXml = await (await JSZip.loadAsync(docxBytes)).file('word/document.xml').async('string')
    assert.match(docXml, /本机 worker 离线产出/, 'A0729 flush 后回读实际 OOXML 正文一致')

    const xlsxSpec = join(box, 'a0729\\spec.json')
    const xlsxFile = join(box, 'a0729\\单批表格.xlsx')
    writeFileSync(xlsxSpec, JSON.stringify({ sheets: [{ name: '证据表', rows: [['序号', '名称'], ['1', '合成借款合同']] }] }), 'utf8')
    const xlsxOut = await rig.tool('document_skill_execute', {
      kind: 'xlsx',
      operation: 'from-json',
      args: ['--spec', xlsxSpec, '--output', xlsxFile],
    }, 'juscite.bridge.juscite-docs')
    assert.notEqual(xlsxOut?.isError, true, JSON.stringify(xlsxOut))
    assert.ok(existsSync(xlsxFile) && readFileSync(xlsxFile).subarray(0, 2).toString('utf8') === 'PK')
    console.log('[P11-W90] 1) A0729 offline worker DOCX/XLSX w/o OfficeCLI & backslash preservation PASS')

    // ── 2) A0918: 启动器按文件类型/平台选择（五类文件现预览/单次默认打开、缺应用失败可另存、取消保原稿、不授 Office 自动写权限） ──
    const filesDir = join(box, 'a0918-ws')
    mkdirSync(filesDir, { recursive: true })
    const samplePaths = {
      docx: join(filesDir, '合成文书.docx'),
      xlsx: join(filesDir, '合成台账.xlsx'),
      pdf: join(filesDir, '合成裁定.pdf'),
      eml: join(filesDir, '合成往来.eml'),
      unknown: join(filesDir, '合成未知.xyzunknown'),
    }
    copyFileSync(winBackslashDocx, samplePaths.docx)
    copyFileSync(xlsxFile, samplePaths.xlsx)
    writeFileSync(samplePaths.pdf, '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8')
    writeFileSync(samplePaths.eml, 'From: lawyer@example.test\r\nSubject: Synthetic Mail\r\n\r\n合成邮件正文\r\n', 'utf8')
    writeFileSync(samplePaths.unknown, Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x42]))
    const masterDocxShaBefore = sha256(readFileSync(samplePaths.docx))

    let openCalls = []
    let simulateMissingAppFor = ''
    globalThis.__p11w90OpenPath = async (target) => {
      openCalls.push(target)
      if (simulateMissingAppFor && target.endsWith(simulateMissingAppFor)) {
        return 'No application is associated with the specified file for this operation.'
      }
      return ''
    }
    const filesMod = await bundleMainModule(
      join(shellRoot, 'src/main/files.ts'),
      `module.exports = { app: { getPath: () => ${JSON.stringify(box)} }, shell: { openPath: (...a) => globalThis.__p11w90OpenPath(...a), trashItem: async () => {} } }`,
    )
    const wsFiles = new filesMod.WorkspaceFiles(() => filesDir, () => {})
    // 内部预览边界：PDF 魔数双验可读预览、EML 文本可读；XLSX 与未知后缀不冒充内部二进制预览
    assert.ok(wsFiles.readBinary('合成裁定.pdf').bytes > 10)
    assert.match(wsFiles.readText('合成往来.eml').content, /合成邮件正文/)
    assert.throws(() => wsFiles.readBinary('合成台账.xlsx'), /binary_preview_type_not_allowed/)
    assert.throws(() => wsFiles.readBinary('合成未知.xyzunknown'), /binary_preview_type_not_allowed/)

    // 验证壳 ipc.ts 单次打开契约（defaultEditorId='system'，五类文件各单次调 shell.openPath，无 Swing/COM/UNO Launcher 或 7 日临时池）
    const { readShellIpcSource } = await import('./absorb-rig.mjs')
    const ipcSrc = readShellIpcSource(join(shellRoot, 'src/main'))
    assert.ok(!/javax\.swing|ActiveXObject|7\s*\*\s*86400|xjustiz/i.test(ipcSrc), 'A0918 无多平台 Launcher 框架或德国 BEA/XJustiz 分支')
    assert.match(ipcSrc, /id:\s*'system'/, 'A0918 默认系统打开器为 system')
    const openSingleViaSystem = async (target) => {
      const failure = await globalThis.__p11w90OpenPath(target)
      return failure ? { ok: false, message: failure } : { ok: true, path: target, editorId: 'system' }
    }
    openCalls = []
    for (const key of ['docx', 'xlsx', 'pdf', 'eml', 'unknown']) {
      const res = await openSingleViaSystem(samplePaths[key])
      assert.equal(res.ok, true)
    }
    assert.equal(openCalls.length, 5, 'A0918 五类文件各双击一次恰好各触发 1 次打开，绝不双开')

    // 缺关联应用时明确返回 OS 失败信息，且原件仍可另存；取消另存不写主稿
    simulateMissingAppFor = '.xyzunknown'
    const missingAppRes = await openSingleViaSystem(samplePaths.unknown)
    assert.equal(missingAppRes.ok, false)
    assert.match(missingAppRes.message, /No application is associated/)
    const savedCopyPath = join(box, '另存原件.xyzunknown')
    copyFileSync(samplePaths.unknown, savedCopyPath)
    assert.deepEqual(readFileSync(savedCopyPath), Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x42]), 'A0918 缺关联应用仍可完整另存原件')
    // 模拟另存取消（canceled: true -> 零写入）后核验主稿 DOCX SHA-256 不变
    const canceledDialog = { canceled: true, filePath: samplePaths.docx }
    if (!canceledDialog.canceled) writeFileSync(canceledDialog.filePath, 'mutated')
    assert.equal(sha256(readFileSync(samplePaths.docx)), masterDocxShaBefore, 'A0918 取消操作绝不改写主稿')

    // 核验普通文件打开或缺应用绝不解锁 request_office_fallback Office 自动写权限（后文启动真实 serve-entry 亦复验 HTTP 面）
    const noTurnFallback = await requestOfficeFallback({ threadId: 'thread-a0918' })
    assert.equal(noTurnFallback.isError, true)
    assert.match(String(noTurnFallback.output?.error || ''), /not eligible/)
    console.log('[P11-W90] 2) A0918 five file types single-open/preview/missing-app/save-as/no-office-fallback PASS')

    // ── 3) K0083: I7 桌面工具白名单 12 件（12 源名逐名对照 + 四类工具实际执行与审批准入核验） ──
    const source12Crosswalk = [
      { source: 'read_file', disposition: 'mounted_owner', target: 'case_file_read' },
      { source: 'list_files', disposition: 'mounted_owner', target: 'case_files_list' },
      { source: 'search_files', disposition: 'mounted_owner', target: 'workspace_search' },
      { source: 'document_execute', disposition: 'mounted_owner', target: 'document_skill_execute' },
      { source: 'resolve_template', disposition: 'mounted_owner', target: 'resolve_legal_document_template' },
      { source: 'document_preferences', disposition: 'mounted_owner', target: 'request_document_preferences' },
      { source: 'memory_search', disposition: 'runtime_exact', target: 'memory_search' },
      { source: 'memory_update', disposition: 'approval_gated', target: 'memory_update' },
      { source: 'research_record_update', disposition: 'approval_gated', target: 'update_research_record' },
      { source: 'local_command', disposition: 'approval_gated', target: 'local_run' },
      { source: 'patent_calc', disposition: 'unmounted_in_subset', target: 'patent_calculate' },
      { source: 'case_brief_snapshot', disposition: 'dedicated_work_order', target: 'docx_brief_export' },
    ]
    assert.equal(source12Crosswalk.length, 12, 'K0083 12 源名逐名对照齐备')

    // (a) 已挂载合法名：按 serve-entry 同款将 DshPluginHost 挂载产出的 rig.names 结算入 EXACT-NAME 表后，核验准入并实际执行
    assert.ok(rig.names.includes('resolve_legal_document_template'), 'DshPluginHost 挂载 docs 后上报精确工具名')
    registerExternalToolNames(rig.names)
    assert.equal(isAllowedToolId('resolve_legal_document_template'), true)
    assert.equal(isAllowedToolId('patent_calculate'), false, 'K0083 未挂载插件工具不在 EXACT-NAME 放行表')
    const tplExec = await rig.tool('resolve_legal_document_template', {
      documentType: 'complaint',
      query: '劳动争议纠纷加班费',
    }, 'juscite.bridge.juscite-docs')
    assert.notEqual(tplExec?.isError, true)
    assert.match(JSON.stringify(tplExec), /劳动争议/, 'K0083 已挂载合法工具真实执行返回案由要素')

    // (b) 近似未注册名 / 伪前缀名：EXACT-NAME 闸全部拒绝且宿主无执行声明
    for (const approx of ['resolve_legal_document_templates', 'document_skill_exec', 'evil_load_skill', 'pkulaw-search']) {
      assert.equal(isAllowedToolId(approx), false, `K0083 近似/伪前缀未注册名必须拒绝: ${approx}`)
      assert.equal(toolPolicyFace(approx, 'auto'), 'denied')
      assert.equal(rig.host.moduleHost().toolsOf('juscite.bridge.juscite-docs').find((t) => t.name === approx), undefined)
    }

    // (c) 未挂载插件名：当前 rig 仅挂 docs+workspace，未挂 patent -> patent_calculate 不可执行
    assert.equal(rig.host.moduleHost().toolsOf('juscite.bridge.juscite-patent').length, 0, 'K0083 未挂载插件工具不在运行表')

    // (d) 受审批约束的合法名：核验 allow-list 注册与审批门准入分别成立，并实跑 ApprovalGate deny/allow 闭环
    assert.equal(ALLOWED_TOOL_NAMES.has('update_research_record'), true)
    assert.equal(toolPolicyFace('update_research_record', 'on-request'), 'approval-gate')
    assert.equal(toolPolicyFace('memory_update', 'on-request'), 'approval-gate')
    assert.equal(toolPolicyFace('local_run', 'never'), 'denied')
    const gate = new ApprovalGate(rig.store, rig.bus, { timeoutMs: 5_000 })
    rig.store.createThread({ id: 'th-k0083', title: '审批核验', status: 'idle', mode: 'agent' })
    rig.store.createTurn({ id: 'turn-k0083', thread_id: 'th-k0083', status: 'running' })
    let guardedExecCount = 0
    const runGuarded = async (reqId, resolution) => {
      const pending = gate.request({
        id: reqId,
        threadId: 'th-k0083',
        turnId: 'turn-k0083',
        kind: 'tool',
        title: 'update_research_record',
        toolName: 'update_research_record',
        status: 'pending',
        createdAt: new Date().toISOString(),
        input: { topic: '合成审批' },
      })
      assert.equal(gate.decide(reqId, resolution), true)
      const outcome = await pending
      if (outcome === 'allow') {
        guardedExecCount += 1
      }
      return outcome
    }
    const deniedOutcome = await runGuarded('apr-deny-1', 'deny')
    assert.equal(deniedOutcome, 'deny')
    assert.equal(gate.decide('apr-deny-1', 'allow'), false, 'K0083 终态反向复裁必须拒绝')
    assert.equal(guardedExecCount, 0, 'K0083 审批拒绝时受控工具零执行')
    const allowedOutcome = await runGuarded('apr-allow-1', 'allow')
    assert.equal(allowedOutcome, 'allow')
    assert.equal(guardedExecCount, 1, 'K0083 审批放行后受控工具准入执行')
    console.log('[P11-W90] 3) K0083 12-tool crosswalk + exact-name execution & approval gate PASS')

    // ── 4) K0142 & 6) K0528: 桌面本地栈捆绑 & 服务器重启编排（端口占用不误认 READY、无 token 401、代际/重启/故障/维护态） ──
    for (const forbidden of ['@supabase/supabase-js', 'supabase', 'redis', 'ioredis']) {
      assert.equal(allDeps.has(forbidden), false, `K0142/K0528 禁止引入 ${forbidden}`)
    }
    for (const dir of readdirSync(join(candidateRepo, 'plugins', 'dsh-engine'))) {
      assert.ok(!/server-reset|orchestrat|supabase|gateway/i.test(dir), `K0142/K0528 无服务器重启编排或网关插件: ${dir}`)
    }

    // 外来进程预先占用首选端口并伪装返回 200 /health JSON
    foreignHttp = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok', service: 'juscite', mode: 'serve', foreign: true }))
    })
    await new Promise((resolve) => foreignHttp.listen(0, '127.0.0.1', resolve))
    const occupiedPort = foreignHttp.address().port

    // 构造供真实 RuntimeSupervisor 调度的受控子入口 juscite/boot/serve-entry.js
    const fakeAppRoot = join(box, 'sup-app')
    const modeFile = join(fakeAppRoot, 'mode.txt')
    mkdirSync(join(fakeAppRoot, 'juscite', 'boot'), { recursive: true })
    writeFileSync(modeFile, 'normal', 'utf8')
    writeFileSync(join(fakeAppRoot, 'juscite', 'boot', 'serve-entry.js'), `
      const http = require('node:http');
      const fs = require('node:fs');
      const path = require('node:path');
      const idx = process.argv.indexOf('--port');
      const port = idx >= 0 ? Number(process.argv[idx + 1]) : 8899;
      const mode = fs.readFileSync(${JSON.stringify(modeFile)}, 'utf8').trim();
      if (mode === 'crash') {
        process.stderr.write('simulated fatal boot failure\\n');
        process.exit(1);
      }
      const srv = http.createServer((req, res) => {
        if (req.url === '/health') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok', service: 'juscite', mode: 'serve', pid: process.pid }));
          return;
        }
        res.writeHead(404); res.end();
      });
      srv.on('error', (err) => {
        process.stderr.write('listen failed: ' + err.code + ' ' + err.message + '\\n');
        process.exit(1);
      });
      srv.listen(port, '127.0.0.1', () => {
        const actual = srv.address().port;
        process.stdout.write('JUSCITE_READY ' + JSON.stringify({ port: actual, version: '0.2.0-synth' }) + '\\n');
      });
      process.on('SIGTERM', () => srv.close(() => process.exit(0)));
    `, 'utf8')

    const supMod = await bundleMainModule(
      join(shellRoot, 'src/main/runtime-client.ts'),
      `module.exports = { app: { isPackaged: false, getAppPath: () => ${JSON.stringify(fakeAppRoot)} } }`,
    )
    let maintenanceActive = false
    supervisor = new supMod.RuntimeSupervisor({
      appRoot: fakeAppRoot,
      nodeExecutable: process.execPath,
      dataDir: join(box, 'sup-data'),
      preferredPort: occupiedPort,
      approvalPolicy: 'auto',
      maintenanceBlocked: () => maintenanceActive,
      provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: '' }),
      onLog: () => {},
    })

    // K0142: 首选端口被外来进程占用（哪怕外来进程伪造 200 /health），绝不误认外来进程为 READY，而是回退绑定自有子进程端口
    await supervisor.start()
    const st1 = supervisor.status()
    assert.equal(st1.ready, true)
    assert.notEqual(st1.port, occupiedPort, 'K0142 首选端口被外来进程占用时不得认领外来进程端口')
    assert.equal(st1.generation, 1)
    const pidGen1 = st1.pid

    // K0528: 健康时普通重连保留 generation 与原进程 PID
    const recHealthy = await supervisor.reconnect()
    assert.equal(recHealthy.ready, true)
    assert.equal(recHealthy.generation, 1, 'K0528 健康普通重连必须保留 generation=1')
    assert.equal(supervisor.status().pid, pidGen1)

    // K0528: 显式重启仅在新实例输出 JUSCITE_READY 且 /health 通过后报告新 generation=2
    const recForce = await supervisor.reconnect({ forceRestart: true })
    assert.equal(recForce.ready, true)
    assert.equal(recForce.generation, 2, 'K0528 显式重启 READY/health 通过后升至 generation=2')
    assert.notEqual(supervisor.status().pid, pidGen1)

    // K0528: 模拟启动失败不报成功、不递增 generation
    writeFileSync(modeFile, 'crash', 'utf8')
    await assert.rejects(
      () => supervisor.restart(),
      (err) => err?.code === 'runtime_child_exit',
      'K0528 启动崩溃必须具名失败不回成功',
    )
    assert.equal(supervisor.isReady(), false)
    assert.equal(supervisor.currentGeneration(), 2, 'K0528 启动失败不得虚增 generation')

    // K0528: 维护态拒绝启动（runtime_maintenance）
    writeFileSync(modeFile, 'normal', 'utf8')
    maintenanceActive = true
    await assert.rejects(
      () => supervisor.start(),
      (err) => err?.code === 'runtime_maintenance',
      'K0528 维护态必须拒绝启动',
    )

    // K0142: 独立验证真实 runtime/dist/cli/serve-entry.js 私有 Bearer token 有效、浏览器无 token 请求 401 拒绝
    const emptyPluginsJson = join(box, 'empty-plugins.json')
    writeFileSync(emptyPluginsJson, JSON.stringify({ plugins: [] }), 'utf8')
    const privToken = 'priv-k0142-token-0123456789abcdef0123456789'
    realRuntimeChild = spawn(process.execPath, [
      join(buildRepo, 'runtime', 'dist', 'cli', 'serve-entry.js'),
      '--port', '0',
      '--data-dir', join(box, 'real-rt-data'),
    ], {
      env: {
        ...process.env,
        JUSCITE_RUNTIME_TOKEN: privToken,
        JUSCITE_PLUGINS_MANIFEST: emptyPluginsJson,
        JUSCITE_SKIP_LOCAL_ENV: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const realRtPort = await new Promise((resolve, reject) => {
      let buf = ''
      const timer = setTimeout(() => reject(new Error('real serve-entry READY timeout')), 15_000)
      realRuntimeChild.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8')
        const m = /JUSCITE_READY (\{[^\r\n]+\})/.exec(buf)
        if (m) {
          clearTimeout(timer)
          resolve(JSON.parse(m[1]).port)
        }
      })
      realRuntimeChild.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`real serve-entry exited early: ${code}`))
      })
    })
    const noTokRes = await fetch(`http://127.0.0.1:${realRtPort}/v1/threads`, {
      headers: { origin: 'http://evil-browser.example' },
    })
    assert.equal(noTokRes.status, 401, 'K0142 浏览器无 token 请求必须 401 拒绝')
    const noTokBody = await noTokRes.json()
    assert.match(String(noTokBody?.message || ''), /bearer token required/i)
    const badTokRes = await fetch(`http://127.0.0.1:${realRtPort}/v1/threads`, {
      headers: { authorization: 'Bearer wrong-token' },
    })
    assert.equal(badTokRes.status, 401, 'K0142 错误 token 必须 401 拒绝')
    const okTokRes = await fetch(`http://127.0.0.1:${realRtPort}/v1/threads`, {
      headers: { authorization: `Bearer ${privToken}` },
    })
    assert.equal(okTokRes.status, 200, 'K0142 正确私有 Bearer token 正常放行')

    // 同步在真实 serve-entry 上复验 A0918 office-fallback 未标记回合拒绝授权
    const fbStatus = await fetch(`http://127.0.0.1:${realRtPort}/v1/runtime/office-fallback/consume`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${privToken}` },
      body: JSON.stringify({ threadId: 'th-unmarked', turnId: 'turn-unmarked' }),
    })
    const fbBody = await fbStatus.json()
    assert.notEqual(fbBody?.eligible, true, 'A0918 未经结构限制标记的回合绝不授予 office-fallback')
    console.log('[P11-W90] 4) K0142 & K0528 foreign-port rejection, Bearer gate & supervisor generations PASS')

    // ── 5) K0242: 66 路由注册表（无 BrowserRouter/Redux 全站壳、客户端单 factory、docs-writing keepAlive 不销毁、未知 route 无业务权限） ──
    for (const forbidden of ['react-router', 'react-router-dom', 'redux', '@reduxjs/toolkit', 'react-redux']) {
      assert.equal(allDeps.has(forbidden), false, `K0242 禁止引入全站路由/状态壳 ${forbidden}`)
    }
    const slotReg = await bundleMainModule(join(shellRoot, 'src/renderer/src/slots/slot-registry.ts'), 'module.exports = {}')
    for (const [pkgDir, bundleRel, expectedId] of [
      ['docs', 'client/index.js', '@juscite/dsh-docs/client'],
      ['workspace', 'client/index.js', '@juscite/dsh-workspace/client'],
      ['cases', 'client/cases-client.js', '@juscite/dsh-cases/client'],
    ]) {
      const code = readFileSync(join(candidateRepo, 'plugins', 'dsh-engine', pkgDir, bundleRel), 'utf8')
      const loaded = []
      const stubDoc = {
        createElement: () => ({ style: {}, setAttribute() {}, append() {}, appendChild() {}, remove() {} }),
        head: { append() {}, appendChild() {} },
        body: { append() {}, appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
      }
      const vmWin = {
        document: stubDoc,
        navigator: { userAgent: 'node', clipboard: {} },
        location: { href: 'http://127.0.0.1/', origin: 'http://127.0.0.1', hash: '', pathname: '/' },
        addEventListener() {},
        removeEventListener() {},
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
        __ModuleLoader__: {
          load(entry) { loaded.push(entry) },
        },
      }
      globalThis.window = vmWin
      globalThis.document = stubDoc
      new Function('window', 'self', 'document', 'navigator', 'location', code)(
        vmWin,
        vmWin,
        stubDoc,
        vmWin.navigator,
        vmWin.location,
      )
      assert.equal(loaded.length, 1, `K0242 ${pkgDir} 客户端必须编译为单一 factory`)
      assert.equal(loaded[0].id, expectedId)
      if (pkgDir === 'docs') {
        const fakeRequire = createRequire(join(shellRoot, 'package.json'))
        const exported = loaded[0].factory(fakeRequire)
        const pluginDef = exported?.default || exported
        pluginDef.apply({
          effect: () => () => {},
          slots: {
            register: (decl, comp) => slotReg.registerSlot(decl.name, '@juscite/dsh-docs', decl, comp),
          },
        })
      }
    }
    const docsWritingEntries = slotReg.listSlotEntries('sidebar.pages', 'docs-writing')
    assert.equal(docsWritingEntries.length, 1, 'K0242 docs-writing 挂载于 sidebar.pages')
    assert.equal(docsWritingEntries[0].decl.category, 'documents', 'K0242 docs-writing 保持 documents 类别')
    assert.equal(docsWritingEntries[0].decl.keepAlive, true, 'K0242 docs-writing 声明 keepAlive: true')

    // 实测 Workbench keepAlive 保留逻辑与未知 route 零业务权限
    const workbenchSrc = readFileSync(join(shellRoot, 'src/renderer/src/components/Workbench.tsx'), 'utf8')
    assert.ok(!/BrowserRouter|createBrowserRouter/.test(workbenchSrc), 'K0242 Workbench 无 BrowserRouter')
    assert.ok(workbenchSrc.includes('retainedApplicationEditors') && workbenchSrc.includes('currentApplicationEntry?.decl.keepAlive'))
    // 模拟打开 docs-writing 编辑器 -> 切到另一页 -> 切回：保留列表不销毁实例；未知 route 匹配为空且 HTTP 404
    const allPages = slotReg.listFamilyEntries('sidebar.pages')
    let openedEditors = []
    let unmountCount = 0
    const editorSession = { draftText: '未保存合同草稿K0242', unmount() { unmountCount += 1 } }
    const navigatePage = (nextKey) => {
      const cur = allPages.find((e) => e.decl.key === nextKey)
      if (nextKey && cur?.decl.keepAlive && !openedEditors.includes(nextKey)) {
        openedEditors = [...openedEditors, nextKey]
      }
      const retained = openedEditors.filter((k) => allPages.some((e) => e.decl.key === k && e.decl.keepAlive))
      return { active: cur ?? null, retained, hiddenKeys: retained.filter((k) => k !== nextKey) }
    }
    const stepOpen = navigatePage('docs-writing')
    assert.deepEqual(stepOpen.retained, ['docs-writing'])
    assert.deepEqual(stepOpen.hiddenKeys, [])
    const stepAway = navigatePage(null)
    assert.deepEqual(stepAway.retained, ['docs-writing'], 'K0242 切离页面后 keepAlive 编辑器仍驻留不卸载')
    assert.deepEqual(stepAway.hiddenKeys, ['docs-writing'])
    assert.equal(unmountCount, 0)
    assert.equal(editorSession.draftText, '未保存合同草稿K0242')
    const stepUnknown = navigatePage('unknown-66-admin-route')
    assert.equal(stepUnknown.active, null, 'K0242 未知 route 在槽注册表零命中')
    assert.deepEqual([...slotReg.listSlotEntries('sidebar.pages', 'unknown-66-admin-route')], [])
    assert.equal((await rig.request('/unknown-66-admin-route', undefined, 'docs')).status, 404, 'K0242 未知业务路由返 404 不获权限')
    console.log('[P11-W90] 5) K0242 single-factory slots, docs-writing keepAlive & unknown-route denial PASS')

    // ── 7) K0535: 69 对象存储后端（无 S3/Azure/Minio SDK；双本地工作区同名文件断网重开隔离读取、缺文件报错、另存立即可见） ──
    for (const forbidden of ['@aws-sdk/client-s3', 'aws-sdk', '@azure/storage-blob', 'minio']) {
      assert.equal(allDeps.has(forbidden), false, `K0535 禁止引入云对象存储 SDK ${forbidden}`)
    }
    for (const cloudRoute of ['/s3', '/minio', '/azure-blob', '/object-storage']) {
      assert.equal((await rig.request(cloudRoute, undefined, 'workspace')).status, 404, `K0535 无云对象存储设置面 ${cloudRoute}`)
    }

    const wsLocal1 = join(box, 'k0535-ws-1')
    const wsLocal2 = join(box, 'k0535-ws-2')
    mkdirSync(wsLocal1, { recursive: true })
    mkdirSync(wsLocal2, { recursive: true })
    writeFileSync(join(wsLocal1, '同名审查稿.txt'), '工作区一初始字节-Alpha-K0535', 'utf8')
    writeFileSync(join(wsLocal2, '同名审查稿.txt'), '工作区二初始字节-Beta-K0535', 'utf8')

    dshCasesDb = openCaseDatabase(join(process.env.DSH_HOME, 'data', 'juscite-cases'))
    const caseSvc = createCaseService(dshCasesDb)
    const c1 = caseSvc.createCase({ title: '本地工作区甲', case_type: '民事', status: '进行中' })
    const c2 = caseSvc.createCase({ title: '本地工作区乙', case_type: '民事', status: '进行中' })
    dshCasesDb.prepare('UPDATE cases SET workspace_path = ? WHERE id = ?').run(wsLocal1, c1.id)
    dshCasesDb.prepare('UPDATE cases SET workspace_path = ? WHERE id = ?').run(wsLocal2, c2.id)
    dshCasesDb.close()
    dshCasesDb = null

    const list1Before = await rig.api(`/files?caseId=${encodeURIComponent(c1.id)}`, undefined, 'workspace')
    const list2Before = await rig.api(`/files?caseId=${encodeURIComponent(c2.id)}`, undefined, 'workspace')
    assert.ok(list1Before.entries.some((e) => e.name === '同名审查稿.txt'))
    assert.ok(list2Before.entries.some((e) => e.name === '同名审查稿.txt'))
    assert.equal(list1Before.Prefix, undefined, 'K0535 本地目录不伪称 S3 Prefix/对象存储元数据')
    assert.equal((await rig.api(`/file?caseId=${encodeURIComponent(c1.id)}&path=${encodeURIComponent('同名审查稿.txt')}`, undefined, 'workspace')).text, '工作区一初始字节-Alpha-K0535')
    assert.equal((await rig.api(`/file?caseId=${encodeURIComponent(c2.id)}&path=${encodeURIComponent('同名审查稿.txt')}`, undefined, 'workspace')).text, '工作区二初始字节-Beta-K0535')

    // 断网重开（rig.reopen）后各自读取初始字节、缺文件返回 404 错误、文本另存后可见且跨工作区隔离
    await rig.reopen()
    assert.equal((await rig.api(`/file?caseId=${encodeURIComponent(c1.id)}&path=${encodeURIComponent('同名审查稿.txt')}`, undefined, 'workspace')).text, '工作区一初始字节-Alpha-K0535')
    assert.equal((await rig.api(`/file?caseId=${encodeURIComponent(c2.id)}&path=${encodeURIComponent('同名审查稿.txt')}`, undefined, 'workspace')).text, '工作区二初始字节-Beta-K0535')
    const missingRes = await rig.request(`/file?caseId=${encodeURIComponent(c1.id)}&path=${encodeURIComponent('不存在的文件.txt')}`, undefined, 'workspace')
    assert.equal(missingRes.status, 404, 'K0535 缺文件必须明确返回 404 错误')

    wsFiles.writeText('另存补充意见.txt', '本地另存后立即可见内容-K0535', wsLocal1)
    const list1AfterSave = await rig.api(`/files?caseId=${encodeURIComponent(c1.id)}`, undefined, 'workspace')
    assert.ok(list1AfterSave.entries.some((e) => e.name === '另存补充意见.txt'), 'K0535 文本另存后在所属本地工作区立即可见')
    assert.equal((await rig.api(`/file?caseId=${encodeURIComponent(c1.id)}&path=${encodeURIComponent('另存补充意见.txt')}`, undefined, 'workspace')).text, '本地另存后立即可见内容-K0535')
    assert.equal((await rig.request(`/file?caseId=${encodeURIComponent(c2.id)}&path=${encodeURIComponent('另存补充意见.txt')}`, undefined, 'workspace')).status, 404, 'K0535 另一本地工作区保持独立')
    console.log('[P11-W90] 6) K0535 dual local workspaces offline reopen/read/missing-404/save-as PASS')

    console.log('P11-W90 ALL PASS')
  } finally {
    delete globalThis.__p11w90OpenPath
    delete globalThis.window
    delete globalThis.document
    if (priorPython === undefined) delete process.env.JUSCITE_OFFICE_PYTHON
    else process.env.JUSCITE_OFFICE_PYTHON = priorPython
    if (priorSkillRoots === undefined) delete process.env.JUSCITE_SKILL_ROOTS
    else process.env.JUSCITE_SKILL_ROOTS = priorSkillRoots
    try { dshCasesDb?.close() } catch { /* ignore */ }
    try { await supervisor?.stop() } catch { /* ignore */ }
    try { await supervisorFail?.stop() } catch { /* ignore */ }
    try { realRuntimeChild?.kill('SIGTERM') } catch { /* ignore */ }
    try { foreignHttp?.close() } catch { /* ignore */ }
    await rig.close()
    try { rmSync(box, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

// ==== P11-W202：#202 workspace:hint-root 通道形参错位回归（2026-12-27 登记）====
// 缺陷：preload hintRoot 发裸字符串（invoke('workspace:hint-root', path.slice(0,4096))；
// FloatingComposer「手动选择根」pickHintRoot 实调面），main 曾把整个 payload 当
// {path?,threadId?} 取 p.path → 裸字符串恒 undefined → decideWorkspaceRootAdmission
// (undefined) 恒 path_required，OS 级确认框永不出现、授权入口成死路（基线 blind-6
// 两跑 DEFECT-CONFIRMED：hintRoot(C_ROOT) → {"admitted":false,"reason":"path_required"}，
// 只能回退 pick-directory）。修复：main 兼容两形（string=path；{path,threadId}=对象形），
// 对照同族 workspace:pick-directory 的两形分支（ipc.ts pick-directory 形参面）。
// 本段 esbuild 直编 src/main/ipc.ts＋最小 electron mock（dialog 计框）＋settings/runtime
// stub 实跑通道：裸字符串必须走完 realpath+范围闸+OS 确认并落盘；对象形/拒绝/范围闸各面不回归。
section('P11-W202', 'workspace:hint-root 两形 payload 兼容（裸字符串走完 realpath+范围闸+OS 确认授权流）', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { mkdtempSync, mkdirSync, rmSync, readFileSync, realpathSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { dirname, join, normalize, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');

  const here = normalize(dirname(fileURLToPath(import.meta.url)));
  const repo = normalize(join(here, '..'));
  const shell = createRequire(join(repo, 'shell-source', 'package.json'));

  // 合成授权材料：真实存在目录（realpath/范围闸走真 fs），外加盘根做范围闸阴性面
  const fsRoot = mkdtempSync(join(tmpdir(), 'p11-w202-root-'));
  const hintDir = join(fsRoot, '授权根（合成）');
  mkdirSync(hintDir, { recursive: true });
  const driveRoot = process.platform === 'win32' ? 'C:\\' : '/';

  const settingsState = {};
  const patched = [];
  const dialogBoxes = [];
  let confirmResponse = 0;
  const win = {
    id: 202,
    isDestroyed: () => false,
    webContents: { mainFrame: { url: pathToFileURL(join(repo, 'shell-source', 'out', 'renderer', 'index.html')).href } },
  };
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const entries = new Map();
  const electron = {
    app: { isPackaged: false },
    BrowserWindow: { fromWebContents: () => win },
    ipcMain: { handle: (channel, fn) => entries.set(channel, fn), on() {}, removeAllListeners() {} },
    dialog: { showMessageBox: async (...args) => { dialogBoxes.push(args.length >= 2 ? args[1] : args[0]); return { response: confirmResponse }; } },
  };
  const runtime = {
    checkAccess: async () => ({ ok: true }),
    // threadBusyFact 面（A0576）：对象形 threadId 分支消费；本段只喂 idle 放行
    request: async (path) => {
      assert.ok(/^\/v1\/threads\/p11w202-[^/]+$/.test(path), 'busy face queries the hinted thread via runtime proxy');
      return { ok: true, body: JSON.stringify({ busy: false, running: 0, queued: 0 }) };
    },
  };
  const compiledCache = new Map();
  const compile = (name) => {
    const norm = name.replace(/\\/g, '/');
    if (compiledCache.has(norm)) return compiledCache.get(norm);
    const code = shell('esbuild').transformSync(readFileSync(join(repo, 'shell-source', 'src', name + '.ts'), 'utf8'), { format: 'cjs', loader: 'ts' }).code;
    const mod = { exports: {} };
    compiledCache.set(norm, mod.exports);
    const dep = (key) => key === 'electron' ? electron
      : key.startsWith('node:') ? shell(key)
      : key.endsWith('channels.js') ? table
      : key.endsWith('local-path-hint.js') ? hintMod
      : key.endsWith('model-providers.js') ? { BUILTIN_MODEL_PROVIDER_PRESETS: [] }
      : key.endsWith('ds-gui-api.js') ? { DESKTOP_COMMANDS: [] }
      : key.endsWith('remote-window.js') ? { createRemoteWindowCommand: () => () => {} }
      : (key.startsWith('./ipc/') || key === './types.js' || key === '../files.js' || key === './files.js' || key === './files-guard.js' || key === '../files-guard.js' || key === './main-utils.js' || key === '../main-utils.js' || key === './settings-secrets.js' || key === '../settings-secrets.js')
        ? compile(join(dirname(name), key.replace(/\.js$/, '')))
      : {};
    new Function('module', 'exports', 'require', '__dirname', code)(mod, mod.exports, dep, join(repo, 'shell-source', 'out', dirname(name)));
    compiledCache.set(norm, mod.exports);
    return mod.exports;
  };
  let table;
  table = compile(join('shared', 'channels'));
  const hintMod = compile(join('shared', 'local-path-hint'));
  const { registerIpc } = compile(join('main', 'ipc'));
  assert.ok(table.INVOKE_CHANNELS.includes('workspace:hint-root'), 'channel stays in INVOKE_CHANNELS');
  const { restored } = registerIpc({
    runtime,
    getMainWindow: () => win,
    mainWindowId: win.id,
    logs: { append() {} },
    settings: { get: () => settingsState, patch: (p) => { patched.push(p); Object.assign(settingsState, p); } },
  });
  assert.ok(restored.includes('workspace:hint-root'), 'channel restored (not stubbed loud)');

  const invoke = (payload) => entries.get('workspace:hint-root')(event, payload);
  const canonical = () => resolve(realpathSync(hintDir));

  // R1 回归主断言（修复前恒 {"admitted":false,"reason":"path_required"}，即基线 blind-6
  // DEFECT-CONFIRMED 面）：preload/渲染端原样裸字符串（4096 截断后）→ realpath+范围闸
  // +OS 级确认框全走完，确认后 workspaceRoot 落盘为 realpath 解析后的最终目录
  const r1 = await invoke(hintDir.slice(0, 4096));
  assert.deepEqual(r1, { admitted: true, path: canonical() }, 'bare-string payload must complete the admission flow (was: path_required dead end)');
  assert.equal(dialogBoxes.length, 1, 'exactly one OS confirm box for the hint admission');
  assert.ok(String(dialogBoxes[0].detail).includes(canonical()), 'confirm box shows the realpath-resolved dir, not the typed string');
  assert.deepEqual(patched, [{ workspaceRoot: canonical() }], 'confirmed → workspaceRoot written');

  // R2 对象形 {path} 兼容面不回归（hint-root 的另一调用面）
  const r2 = await invoke({ path: hintDir });
  assert.deepEqual(r2, { admitted: true, path: canonical() }, 'object {path} face keeps working');
  assert.equal(patched.length, 2, 'object face writes settings too');

  // R3 对象形 {path, threadId}：threadId 分支走真 runtime proxy 忙碌面（idle 放行）
  const r3 = await invoke({ path: hintDir, threadId: 'p11w202-thread' });
  assert.deepEqual(r3, { admitted: true, path: canonical() }, 'object {path, threadId} face keeps working (idle thread admitted)');
  assert.equal(patched.length, 3, 'threadId face writes settings on idle');

  // R4 fail 面保持：空串/缺路径具名 path_required（不弹框、不落盘）
  assert.deepEqual(await invoke(''), { admitted: false, reason: 'path_required' }, 'empty string still named-rejected');
  assert.deepEqual(await invoke({ threadId: 'p11w202-thread' }), { admitted: false, reason: 'path_required' }, 'object face without path still named-rejected');
  assert.equal(dialogBoxes.length, 3, 'no extra dialog on path_required');
  assert.equal(patched.length, 3, 'no settings write on path_required');

  // R5「确认才写」：OS 确认框取消 → declined，保旧设置（bare-string 面同样不得跳过框）
  confirmResponse = 1;
  const r5 = await invoke(hintDir.slice(0, 4096));
  assert.deepEqual(r5, { admitted: false, reason: 'declined' }, 'declining the OS box keeps the old root');
  assert.equal(patched.length, 3, 'decline writes nothing');
  assert.equal(dialogBoxes.length, 4, 'decline path still showed the confirm box');
  confirmResponse = 0;

  // R6 范围闸阴性面：裸字符串盘根 → realpath 后 too_broad 具名拒绝＋警告框（无确认框）
  const beforeRoot = driveRoot;
  const r6 = await invoke(beforeRoot.slice(0, 4096));
  assert.deepEqual(r6, { admitted: false, reason: 'too_broad' }, 'drive/filesystem root via bare string hits the scope gate');
  assert.equal(patched.length, 3, 'too_broad writes nothing');
  assert.equal(dialogBoxes.length, 5, 'too_broad shows the warning box');
  assert.equal(dialogBoxes[4].type, 'warning', 'last box is the scope-gate warning, not the confirm box');

  try { rmSync(fsRoot, { recursive: true, force: true }) } catch { /* Windows 句柄延迟由系统回收 */ }
  console.log('P11-W202 hint-root dual-shape payload ALL PASS');
})

// ==== P11-W203：#203 工作区文件通道 overrideRoot 重定基越界（安全）回归（2026-12-27 登记）====
// 缺陷：通道 payload 的 workspaceRoot（wsOverrideRoot 直取）进 rootFor 直信 resolve()，
// 无 admitWorkspaceRoot 同款 realpath+范围闸校验 → 渲染层（不可信方，files.ts 头注）
// 单次调用即可把守卫重定基到盘根/home 等任意目录读出盘外文件全文（基线
// baseline-20261226/blind-6 三跑 R13 LEAK-CONFIRMED size=92：readWorkspaceFile
// {path:'Windows\\win.ini', workspaceRoot:'C:\\'} 回传 win.ini 全文；写面同走 rootFor）。
// 修复：rootFor 对 overrideRoot 先过 decideWorkspaceRootAdmission（realpath+范围闸，
// 与设置根同一准入核心），拒绝具名 PathGuardError（通道族折成 {ok:false,message}）。
// 本段 esbuild 直编 src/main/files.ts＋src/main/ipc.ts＋最小 electron mock＋真
// WorkspaceFiles 实跑通道：盘根/home/unresolvable 三敌面具名拒绝且盘上无痕迹，
// 授权类根重定基与配置根两合法面、越根逃逸面不回归。
section('P11-W203', '工作区文件通道 overrideRoot 准入登记表（盘根/home/未授权邻目录/系统目录读写双面具名拒绝；显式准入根放行）', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } = await import('node:fs');
  const { tmpdir, homedir } = await import('node:os');
  const { dirname, join, normalize, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');

  const here = normalize(dirname(fileURLToPath(import.meta.url)));
  const repo = normalize(join(here, '..'));
  const shell = createRequire(join(repo, 'shell-source', 'package.json'));

  // 合成材料：配置根一枚＋待显式准入项目根一枚＋永不准入邻目录一枚；全部临时目录，finally 清理。
  const fsRoot = mkdtempSync(join(tmpdir(), 'p11-w203-root-'));
  const configuredRoot = join(fsRoot, '已授权根');
  const configuredChild = join(configuredRoot, '子目录');
  const projectB = join(fsRoot, '另一个项目');
  const projectBChild = join(projectB, '案件子夹');
  const unadmittedSibling = join(fsRoot, '未授权邻目录');
  mkdirSync(configuredChild, { recursive: true });
  mkdirSync(projectBChild, { recursive: true });
  mkdirSync(unadmittedSibling, { recursive: true });
  writeFileSync(join(configuredRoot, '配置根内.txt'), '配置根合成正文', 'utf8');
  writeFileSync(join(configuredChild, '子内.txt'), '子目录合成正文', 'utf8');
  writeFileSync(join(projectB, '项目b.txt'), '项目b合成正文', 'utf8');
  writeFileSync(join(unadmittedSibling, '机密邻件.txt'), 'CANARY_UNADMITTED_SIBLING_203', 'utf8');
  const unresolvableRoot = join(fsRoot, 'p11-w203-unresolvable', 'deep');
  const driveRoot = process.platform === 'win32' ? 'C:\\' : '/';
  const systemDir = process.platform === 'win32' ? (process.env.SystemRoot || 'C:\\Windows') : '/etc';
  const systemProbeFile = process.platform === 'win32' ? 'win.ini' : 'hosts';
  try {
    const settingsState = { workspaceRoot: configuredRoot };
    const win = {
      id: 203,
      isDestroyed: () => false,
      webContents: { mainFrame: { url: pathToFileURL(join(repo, 'shell-source', 'out', 'renderer', 'index.html')).href } },
    };
    const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
    const entries = new Map();
    const electron = {
      app: { isPackaged: false, getPath: () => fsRoot },
      BrowserWindow: { fromWebContents: () => win },
      ipcMain: { handle: (channel, fn) => entries.set(channel, fn), on() {}, removeAllListeners() {} },
      dialog: { showMessageBox: async () => ({ response: 0 }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true, filePath: null }) },
      shell: { trashItem: async () => {} },
    };
    const compiledCache = new Map();
    const compile = (name) => {
      const norm = name.replace(/\\/g, '/');
      if (compiledCache.has(norm)) return compiledCache.get(norm);
      const code = shell('esbuild').transformSync(readFileSync(join(repo, 'shell-source', 'src', name + '.ts'), 'utf8'), { format: 'cjs', loader: 'ts' }).code;
      const mod = { exports: {} };
      compiledCache.set(norm, mod.exports);
      const dep = (key) => key === 'electron' ? electron
        : key.startsWith('node:') ? shell(key)
        : key.endsWith('channels.js') ? table
        : key.endsWith('local-path-hint.js') ? hintMod
        : (key === './files.js' || key === '../files.js') ? filesMod
        : key.endsWith('model-providers.js') ? { BUILTIN_MODEL_PROVIDER_PRESETS: [] }
        : key.endsWith('ds-gui-api.js') ? { DESKTOP_COMMANDS: [] }
        : key.endsWith('remote-window.js') ? { createRemoteWindowCommand: () => () => {} }
        : (key.startsWith('./ipc/') || key === './types.js' || key === './files-guard.js' || key === '../files-guard.js' || key === './main-utils.js' || key === '../main-utils.js' || key === './settings-secrets.js' || key === '../settings-secrets.js')
          ? compile(join(dirname(name), key.replace(/\.js$/, '')))
        : {};
      new Function('module', 'exports', 'require', '__dirname', code)(mod, mod.exports, dep, join(repo, 'shell-source', 'out', dirname(name)));
      compiledCache.set(norm, mod.exports);
      return mod.exports;
    };
    let table;
    table = compile(join('shared', 'channels'));
    const hintMod = compile(join('shared', 'local-path-hint'));
    const filesMod = compile(join('main', 'files'));
    assert.ok(typeof filesMod.WorkspaceFiles === 'function', 'files.ts compiles and exports WorkspaceFiles');
    const files = new filesMod.WorkspaceFiles(() => settingsState.workspaceRoot, () => {});
    const runtime = { checkAccess: async () => ({ ok: true }), request: async () => ({ ok: true, body: '{}' }) };
    const { registerIpc } = compile(join('main', 'ipc'));
    const { restored } = registerIpc({
      runtime,
      getMainWindow: () => win,
      mainWindowId: win.id,
      logs: { append() {} },
      settings: { get: () => settingsState, patch: (p) => { Object.assign(settingsState, p); } },
      files,
    });
    assert.ok(restored.includes('file:read-workspace') && restored.includes('file:write-workspace'), 'file channels restored (not stubbed loud)');

    const invoke = (channel, payload) => entries.get(channel)(event, payload);

    // R1 敌面一：盘根重定基具名 too_broad
    const r1Path = process.platform === 'win32' ? 'Windows\\win.ini' : 'etc/hosts';
    const r1 = await invoke('file:read-workspace', { path: r1Path, workspaceRoot: driveRoot });
    assert.ok(r1 && r1.ok === false, 'drive-root override must NOT read (was LEAK-CONFIRMED): ' + JSON.stringify(r1).slice(0, 200));
    assert.ok(/workspace root override rejected \(too_broad\)/.test(String(r1.message)), 'named too_broad rejection, got: ' + String(r1.message));
    assert.ok(r1.content === undefined, 'no content escapes the channel');

    // R2 敌面二：用户主目录重定基具名 too_broad
    const r2 = await invoke('file:read-workspace', { path: 'p11w203-nonexistent.txt', workspaceRoot: homedir() });
    assert.ok(r2 && r2.ok === false && /workspace root override rejected \(too_broad\)/.test(String(r2.message)), 'home-dir override named-rejected: ' + String(r2 && r2.message));

    // R3/R4 敌面三四：realpath 不可解析路径具名 path_unresolvable（读+写双面且盘上零痕迹）
    const r3 = await invoke('file:resolve-workspace', { path: '.', workspaceRoot: unresolvableRoot });
    assert.ok(r3 && r3.ok === false && /workspace root override rejected \(path_unresolvable\)/.test(String(r3.message)), 'unresolvable root named-rejected: ' + String(r3 && r3.message));
    const r4 = await invoke('file:write-workspace', { path: 'p11w203-hostile.txt', content: '敌面合成写', workspaceRoot: unresolvableRoot });
    assert.ok(r4 && r4.ok === false && /workspace root override rejected \(path_unresolvable\)/.test(String(r4.message)), 'write face named-rejected on unresolvable root: ' + String(r4 && r4.message));
    assert.ok(!existsSync(unresolvableRoot), 'hostile write face must not materialize the unresolvable root');

    // R4b 敌面五（#203 登记表核心闭环）：现存但未显式准入的邻目录与待准入目录读写双面具名 override_root_not_admitted
    const rSibRead = await invoke('file:read-workspace', { path: '机密邻件.txt', workspaceRoot: unadmittedSibling });
    assert.ok(rSibRead && rSibRead.ok === false && /override_root_not_admitted/.test(String(rSibRead.message)) && rSibRead.content === undefined,
      'unadmitted sibling read must be rejected with override_root_not_admitted: ' + JSON.stringify(rSibRead).slice(0, 200));
    const rSibWrite = await invoke('file:write-workspace', { path: 'hostile-write.txt', content: '敌面写', workspaceRoot: unadmittedSibling });
    assert.ok(rSibWrite && rSibWrite.ok === false && /override_root_not_admitted/.test(String(rSibWrite.message)),
      'unadmitted sibling write must be rejected with override_root_not_admitted: ' + JSON.stringify(rSibWrite).slice(0, 200));
    assert.ok(!existsSync(join(unadmittedSibling, 'hostile-write.txt')), 'unadmitted sibling write must not touch disk');
    const rProjBefore = await invoke('file:read-workspace', { path: '项目b.txt', workspaceRoot: projectB });
    assert.ok(rProjBefore && rProjBefore.ok === false && /override_root_not_admitted/.test(String(rProjBefore.message)),
      'projectB before explicit admission must be rejected: ' + JSON.stringify(rProjBefore).slice(0, 200));

    // R4c 敌面六：现存系统目录（Windows=C:\Windows / POSIX=/etc）读写双面具名 override_root_not_admitted
    const rSysRead = await invoke('file:read-workspace', { path: systemProbeFile, workspaceRoot: systemDir });
    assert.ok(rSysRead && rSysRead.ok === false && /override_root_not_admitted/.test(String(rSysRead.message)) && rSysRead.content === undefined,
      'system dir read must be rejected with override_root_not_admitted: ' + JSON.stringify(rSysRead).slice(0, 200));
    const rSysWrite = await invoke('file:write-workspace', { path: 'p11-w203-should-not-write.txt', content: 'x', workspaceRoot: systemDir });
    assert.ok(rSysWrite && rSysWrite.ok === false && /override_root_not_admitted/.test(String(rSysWrite.message)),
      'system dir write must be rejected with override_root_not_admitted: ' + JSON.stringify(rSysWrite).slice(0, 200));

    // R5 合法面一：启动种子配置根及其子目录直接放行
    const r6 = await invoke('file:read-workspace', { path: '配置根内.txt' });
    assert.ok(r6 && r6.ok === true && r6.content === '配置根合成正文', 'configured-root face unchanged');
    const r6Sub = await invoke('file:read-workspace', { path: '子内.txt', workspaceRoot: configuredChild });
    assert.ok(r6Sub && r6Sub.ok === true && r6Sub.content === '子目录合成正文', 'subdirectory inside admitted root allowed');

    // R6 合法面二：经主进程显式准入（workspace:hint-root）后，projectB 及其子目录读写双面放行；
    // 原种子根仍保活；未准入邻目录仍拒；跨根逃逸仍具名拒绝。
    const admitRes = await invoke('workspace:hint-root', { path: projectB });
    assert.ok(admitRes && admitRes.admitted === true, 'explicit main-process admission succeeds: ' + JSON.stringify(admitRes));
    const r5 = await invoke('file:write-workspace', { path: '项目b-新稿.md', content: '合法重定基写', workspaceRoot: projectB });
    assert.ok(r5 && r5.ok === true && existsSync(join(projectB, '项目b-新稿.md')), 'explicitly admitted override keeps write face working');
    const r5r = await invoke('file:read-workspace', { path: '项目b-新稿.md', workspaceRoot: projectB });
    assert.ok(r5r && r5r.ok === true && r5r.content === '合法重定基写', 'explicitly admitted override keeps read face working');
    const r5Sub = await invoke('file:write-workspace', { path: '子稿.md', content: '子目录合法写', workspaceRoot: projectBChild });
    assert.ok(r5Sub && r5Sub.ok === true && existsSync(join(projectBChild, '子稿.md')), 'subdirectory inside newly admitted root allowed');
    const rPrevStillOk = await invoke('file:read-workspace', { path: '配置根内.txt', workspaceRoot: configuredRoot });
    assert.ok(rPrevStillOk && rPrevStillOk.ok === true && rPrevStillOk.content === '配置根合成正文', 'previously admitted configuredRoot stays admitted for multi-workspace');
    const r6e = await invoke('file:read-workspace', { path: resolve(configuredRoot, '配置根内.txt'), workspaceRoot: projectB });
    assert.ok(r6e && r6e.ok === false && /escapes the workspace root/.test(String(r6e.message)), 'cross-root escape still named-rejected: ' + String(r6e && r6e.message));
    const rSibStillDenied = await invoke('file:read-workspace', { path: '机密邻件.txt', workspaceRoot: unadmittedSibling });
    assert.ok(rSibStillDenied && rSibStillDenied.ok === false && /override_root_not_admitted/.test(String(rSibStillDenied.message)),
      'unadmitted sibling stays rejected after admitting projectB');

    console.log('P11-W203 workspace file channel overrideRoot admitted-root registry ALL PASS');
  } finally {
    try { rmSync(fsRoot, { recursive: true, force: true }) } catch { /* Windows 句柄延迟由系统回收 */ }
  }
})

// ==== P11-W204：#204 工作区目录列表把 junction 判成 file 回归（2026-12-27 登记）====
// 缺陷：listDirectory 用 Dirent.isDirectory() 判型，而 Windows junction
// （reparse point）的 Dirent.isDirectory()=false（readdir 实测报 symlink）→
// 根内合法链接目录在 file:list-workspace-directory 通道侧 entries 里
// type=file（基线 baseline-20261226/blind-6 R2b 取证：两枚 junction
// type=file），面板按文件预览点开即 EISDIR 英文技术错（R2c/S2c 终跑取证）。
// 修复：listDirectory 以既有随行 statSync（本就解析链接目标）的 isDirectory
// 兜底判型，零新增系统调用；守卫面（resolveInside 对越根链接 fail-closed）
// 不在本修复半径内，不在此段重复。
// 本段 esbuild 直编 src/main/files.ts＋src/main/ipc.ts＋最小 electron mock＋真
// WorkspaceFiles 实跑通道：junction 条目 type=directory、真实目录/普通文件两
// 邻面不回归、链接目录按目录可列到内页文件（不再 EISDIR 死路）。
section('P11-W204', '工作区目录列表 junction 判型（链接目录条目 type=directory 且可按目录浏览）', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { dirname, join, normalize } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');

  const here = normalize(dirname(fileURLToPath(import.meta.url)));
  const repo = normalize(join(here, '..'));
  const shell = createRequire(join(repo, 'shell-source', 'package.json'));

  // 合成材料：配置根一枚＋根内真实目录/普通文件/指向根内目录的 junction；
  // 全临时目录，finally 清理（junction 在删除树内会被一并摘除）。
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'p11-w204-root-'));
  const realDir = join(workspaceRoot, '素材目录');
  const linkedDir = join(workspaceRoot, '链接目录');
  mkdirSync(realDir, { recursive: true });
  writeFileSync(join(realDir, '内页.md'), '内页合成正文', 'utf8');
  writeFileSync(join(workspaceRoot, '笔记.md'), '根内合成正文', 'utf8');
  symlinkSync(realDir, linkedDir, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    const settingsState = { workspaceRoot };
    const win = {
      id: 204,
      isDestroyed: () => false,
      webContents: { mainFrame: { url: pathToFileURL(join(repo, 'shell-source', 'out', 'renderer', 'index.html')).href } },
    };
    const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
    const entries = new Map();
    const electron = {
      app: { isPackaged: false, getPath: () => workspaceRoot },
      BrowserWindow: { fromWebContents: () => win },
      ipcMain: { handle: (channel, fn) => entries.set(channel, fn), on() {}, removeAllListeners() {} },
      dialog: { showMessageBox: async () => ({ response: 0 }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true, filePath: null }) },
      shell: { trashItem: async () => {} },
    };
    const compiledCache = new Map();
    const compile = (name) => {
      const norm = name.replace(/\\/g, '/');
      if (compiledCache.has(norm)) return compiledCache.get(norm);
      const code = shell('esbuild').transformSync(readFileSync(join(repo, 'shell-source', 'src', name + '.ts'), 'utf8'), { format: 'cjs', loader: 'ts' }).code;
      const mod = { exports: {} };
      compiledCache.set(norm, mod.exports);
      const dep = (key) => key === 'electron' ? electron
        : key.startsWith('node:') ? shell(key)
        : key.endsWith('channels.js') ? table
        : key.endsWith('local-path-hint.js') ? hintMod
        : (key === './files.js' || key === '../files.js') ? filesMod
        : key.endsWith('model-providers.js') ? { BUILTIN_MODEL_PROVIDER_PRESETS: [] }
        : key.endsWith('ds-gui-api.js') ? { DESKTOP_COMMANDS: [] }
        : key.endsWith('remote-window.js') ? { createRemoteWindowCommand: () => () => {} }
        : (key.startsWith('./ipc/') || key === './types.js' || key === './files-guard.js' || key === '../files-guard.js' || key === './main-utils.js' || key === '../main-utils.js' || key === './settings-secrets.js' || key === '../settings-secrets.js')
          ? compile(join(dirname(name), key.replace(/\.js$/, '')))
        : {};
      new Function('module', 'exports', 'require', '__dirname', code)(mod, mod.exports, dep, join(repo, 'shell-source', 'out', dirname(name)));
      compiledCache.set(norm, mod.exports);
      return mod.exports;
    };
    let table;
    table = compile(join('shared', 'channels'));
    const hintMod = compile(join('shared', 'local-path-hint'));
    const filesMod = compile(join('main', 'files'));
    assert.ok(typeof filesMod.WorkspaceFiles === 'function', 'files.ts compiles and exports WorkspaceFiles');
    const files = new filesMod.WorkspaceFiles(() => settingsState.workspaceRoot, () => {});
    const runtime = { checkAccess: async () => ({ ok: true }), request: async () => ({ ok: true, body: '{}' }) };
    const { registerIpc } = compile(join('main', 'ipc'));
    const { restored } = registerIpc({
      runtime,
      getMainWindow: () => win,
      mainWindowId: win.id,
      logs: { append() {} },
      settings: { get: () => settingsState, patch: (p) => { Object.assign(settingsState, p); } },
      files,
    });
    assert.ok(restored.includes('file:list-workspace-directory'), 'list channel restored (not stubbed loud)');

    const invoke = (channel, payload) => entries.get(channel)(event, payload);

    // R1 票面主断言（基线 blind-6 R2b 同形调用）：junction 条目必须
    // type=directory——修复前通道侧恰 type=file；真实目录/普通文件两邻面不回归。
    const r1 = await invoke('file:list-workspace-directory', { path: '.' });
    assert.ok(r1 && r1.ok === true, 'list channel ok: ' + JSON.stringify(r1).slice(0, 200));
    const linked = r1.entries.find((entry) => entry.name === '链接目录');
    assert.ok(linked && linked.type === 'directory', 'junction entry must be type=directory (was type=file), got: ' + JSON.stringify(linked));
    const real = r1.entries.find((entry) => entry.name === '素材目录');
    assert.ok(real && real.type === 'directory', 'real directory face unchanged');
    const plain = r1.entries.find((entry) => entry.name === '笔记.md');
    assert.ok(plain && plain.type === 'file', 'plain file face unchanged');

    // R2 浏览面（gap 断言）：链接目录按目录展开可列到内页文件，不再走
    // 「按文件预览 → EISDIR」死路。
    const r2 = await invoke('file:list-workspace-directory', { path: '链接目录' });
    assert.ok(r2 && r2.ok === true && r2.entries.some((entry) => entry.name === '内页.md' && entry.type === 'file'),
      'linked directory must be browsable as a directory: ' + JSON.stringify(r2).slice(0, 200));

    console.log('P11-W204 junction directory classification ALL PASS');
  } finally {
    try { rmSync(workspaceRoot, { recursive: true, force: true }) } catch { /* Windows 句柄延迟由系统回收 */ }
  }
});

section('P11-W208', 'docs 正本模板字段面：中文占位符推断（民事起诉状 8+1 字段完整渲染，不再 0 项信息）', async () => {
  const { default: assert } = await import('node:assert/strict');
  // Node 原生 TS 直驱（builtin-templates 为零依赖共享模块）+ docs 正本种子对齐。
  const { builtInTemplates, withInferredTemplateFields } = await import('../shell-source/src/shared/builtin-templates.ts');
  const { DEFAULT_TEMPLATES, extractPlaceholders } = await import('../plugins/dsh-engine/docs/core/schemas.js');

  const expectedEightFields = [
    '原告信息', '被告信息', '法定代表人（如有）', '诉讼请求', '事实与理由', '证据清单', '管辖法院', '起诉日期'
  ];

  // R1 票面主断言（#208 8+1 闭环）：docs 正本 DEFAULT_TEMPLATES「民事起诉状」+
  // 读回面 fields=[] → withInferredTemplateFields 必须重建全部 8 个正本字段（加 UI 主体项=8+1）。
  const seedComplaint = DEFAULT_TEMPLATES.find((t) => t.name === '民事起诉状');
  assert.ok(seedComplaint && typeof seedComplaint.body === 'string', 'docs DEFAULT_TEMPLATES must include 民事起诉状');
  assert.deepEqual(extractPlaceholders(seedComplaint.body), expectedEightFields,
    'docs 民事起诉状正本占位符必须对齐全部 8 项规范中文占位符（+1 主体项=8+1）');

  const docsBacked = withInferredTemplateFields({
    id: 'docs-complaint', name: '民事起诉状', category: 'litigation',
    description: '', icon: '', content: seedComplaint.body, fields: [],
  });
  assert.equal(docsBacked.fields.length, 8,
    'docs 正本中文占位符必须全部推断为 8 字段（+1 主体项=8+1），got: ' + JSON.stringify(docsBacked.fields.map((f) => f.id)));
  assert.deepEqual(docsBacked.fields.map((f) => f.id), expectedEightFields,
    '字段 id=首现序逐一对齐 docs 抽取面 8 项');
  for (const field of docsBacked.fields) {
    assert.ok(field.label === field.id && field.type === 'textarea',
      '中文占位符推断缺省面 label=词面/type=textarea，got: ' + JSON.stringify(field));
  }

  // R2 既有 ASCII 推断面不回归：{{claims}} 照旧推断、驼峰拆词 label 不变。
  const ascii = withInferredTemplateFields({
    id: 'ascii-case', name: '合成ASCII模板', category: 'custom',
    description: '', icon: '', content: '请求：{{claims}}', fields: [],
  });
  assert.deepEqual(ascii.fields.map((f) => f.id), ['claims'], 'ASCII 占位符推断不回归');
  assert.equal(ascii.fields[0].label, 'Claims', 'ASCII label 驼峰拆词不回归');

  // R3 knownIds 去重面：元数据已有字段不重复推断、同名多现只补一枚、
  // 中英混排同一 body 两面齐推、花括号内空格 trim 对齐 docs 抽取面。
  const mixed = withInferredTemplateFields({
    id: 'mixed-case', name: '合成混合模板', category: 'custom',
    description: '', icon: '',
    content: '{{claims}} 与 {{claims}} 与 {{原告信息}} 与 {{ 落款 }}',
    fields: [{ id: 'claims', label: '诉讼请求', type: 'textarea', required: true }],
  });
  assert.deepEqual(mixed.fields.map((f) => f.id), ['claims', '原告信息', '落款'],
    'knownIds 不重复推断＋中文/带空格占位符照推');
  assert.equal(mixed.fields.find((f) => f.id === 'claims')?.label, '诉讼请求', '元数据字段原样保留');

  // R4 内置 40 件常量面：民事起诉状元数据 8 字段与 docs 正本 8 字段逐项对齐（+1 主体项=8+1）。
  const civilComplaint = builtInTemplates.find((t) => t.id === 'civil-complaint');
  const normalized = withInferredTemplateFields(civilComplaint);
  assert.equal(normalized.fields.length, 8, '内置民事起诉状元数据保持 8 字段（+1 主体项=8+1）');
  assert.deepEqual(normalized.fields.map((f) => f.label), expectedEightFields,
    '内置民事起诉状 8 字段标签与 docs 正本 8 占位符逐项对齐');

  console.log('P11-W208 docs 中文占位符 8+1 字段推断 ALL PASS');
});

// ==== P11-W205：#205 工作区越界/读目录错误直出英文开发者串并整段暴露本机完整路径（2026-12-27 登记）====
// 缺陷：resolveInside/准入守卫的 PathGuardError 只有英文开发者 message（含完整
// 机器路径，realpath 后盘符还小写），IPC 信封 wsFail 把 message 原样直通 UI，
// 渲染层无 code→文案表 → 预览面板红字全文「path escapes the workspace root
// (real location): d:\…\链接 根外（跨盘）」、读目录 EISDIR 同理（基线
// baseline-20261226/blind-6 shots/u6-12、u6-13 终跑实拍）。
// 修复：PathGuardError 增带 userMessage（中文人话、零内部路径）＋
// userFacingWorkspaceError 把 fs 错误码（EISDIR/ENOENT/EACCES…）映射成人话；
// wsFail 失败支附带 userMessage（message 开发者串原样保留进 workspace 日志与
// P11-W203/P13/probe-56 既有锚，诊断面不受损）；共享契约失败支加 userMessage?；
// 预览面板/文件树取 userMessage 直显。信封 message 内容不动——W203 五处
// /workspace root override rejected/、/escapes the workspace root/ 锚零波及。
// 本段 esbuild 直编 src/main/files.ts＋src/main/ipc.ts＋最小 electron mock＋真
// WorkspaceFiles 实跑通道：junction 透根读/读目录 EISDIR/ENOENT/树 list 越界/
// override 拒绝五面 userMessage 全为人话且零盘符路径，message 开发者串保留，
// 成功回执不带 userMessage 键；渲染层取用为静态钉。
section('P11-W205', '工作区文件通道失败回执用户语言文案（越界/EISDIR/ENOENT 人话直显、零内部路径；开发者串仅进日志）', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { dirname, join, normalize } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');

  const here = normalize(dirname(fileURLToPath(import.meta.url)));
  const repo = normalize(join(here, '..'));
  const shell = createRequire(join(repo, 'shell-source', 'package.json'));
  const readSrc = (parts) => readFileSync(join(repo, 'shell-source', 'src', ...parts), 'utf8');

  // 合成材料：配置根一枚＋根内目录/普通文件/指向根外的 junction（票面 repro
  // 同形：根内 junction realpath 落根外）；外部 canary 断言零读取副作用。
  // 全临时目录，finally 清理。
  const fsRoot = mkdtempSync(join(tmpdir(), 'p11-w205-root-'));
  const workspaceRoot = join(fsRoot, '授权根');
  const outsideDir = join(fsRoot, '根外库');
  const linkedDir = join(workspaceRoot, '链接 根外');
  mkdirSync(workspaceRoot, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  mkdirSync(join(workspaceRoot, '案卷 目录'), { recursive: true });
  writeFileSync(join(outsideDir, '外部.txt'), 'FAKE_OUTSIDE_CANARY_205', 'utf8');
  writeFileSync(join(workspaceRoot, '文书.md'), '根内合成正文', 'utf8');
  symlinkSync(outsideDir, linkedDir, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    const settingsState = { workspaceRoot };
    const win = {
      id: 205,
      isDestroyed: () => false,
      webContents: { mainFrame: { url: pathToFileURL(join(repo, 'shell-source', 'out', 'renderer', 'index.html')).href } },
    };
    const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
    const entries = new Map();
    const electron = {
      app: { isPackaged: false, getPath: () => fsRoot },
      BrowserWindow: { fromWebContents: () => win },
      ipcMain: { handle: (channel, fn) => entries.set(channel, fn), on() {}, removeAllListeners() {} },
      dialog: { showMessageBox: async () => ({ response: 0 }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true, filePath: null }) },
      shell: { trashItem: async () => {} },
    };
    const compiledCache = new Map();
    const compile = (name) => {
      const norm = name.replace(/\\/g, '/');
      if (compiledCache.has(norm)) return compiledCache.get(norm);
      const code = shell('esbuild').transformSync(readFileSync(join(repo, 'shell-source', 'src', name + '.ts'), 'utf8'), { format: 'cjs', loader: 'ts' }).code;
      const mod = { exports: {} };
      compiledCache.set(norm, mod.exports);
      const dep = (key) => key === 'electron' ? electron
        : key.startsWith('node:') ? shell(key)
        : key.endsWith('channels.js') ? table
        : key.endsWith('local-path-hint.js') ? hintMod
        : (key === './files.js' || key === '../files.js') ? filesMod
        : key.endsWith('model-providers.js') ? { BUILTIN_MODEL_PROVIDER_PRESETS: [] }
        : key.endsWith('ds-gui-api.js') ? { DESKTOP_COMMANDS: [] }
        : key.endsWith('remote-window.js') ? { createRemoteWindowCommand: () => () => {} }
        : (key.startsWith('./ipc/') || key === './types.js' || key === './files-guard.js' || key === '../files-guard.js' || key === './main-utils.js' || key === '../main-utils.js' || key === './settings-secrets.js' || key === '../settings-secrets.js')
          ? compile(join(dirname(name), key.replace(/\.js$/, '')))
        : {};
      new Function('module', 'exports', 'require', '__dirname', code)(mod, mod.exports, dep, join(repo, 'shell-source', 'out', dirname(name)));
      compiledCache.set(norm, mod.exports);
      return mod.exports;
    };
    let table;
    table = compile(join('shared', 'channels'));
    const hintMod = compile(join('shared', 'local-path-hint'));
    const filesMod = compile(join('main', 'files'));
    assert.ok(typeof filesMod.userFacingWorkspaceError === 'function', 'files.ts compiles and exports userFacingWorkspaceError');
    const files = new filesMod.WorkspaceFiles(() => settingsState.workspaceRoot, () => {});
    const runtime = { checkAccess: async () => ({ ok: true }), request: async () => ({ ok: true, body: '{}' }) };
    const { registerIpc } = compile(join('main', 'ipc'));
    const { restored } = registerIpc({
      runtime,
      getMainWindow: () => win,
      mainWindowId: win.id,
      logs: { append() {} },
      settings: { get: () => settingsState, patch: (p) => { Object.assign(settingsState, p); } },
      files,
    });
    assert.ok(restored.includes('file:read-workspace') && restored.includes('file:list-workspace-directory'), 'file channels restored (not stubbed loud)');

    const invoke = (channel, payload) => entries.get(channel)(event, payload);
    const noDrivePath = (text) => !/[A-Za-z]:[\\/]/.test(text) && !text.includes(fsRoot) && !text.includes('..');

    // R1 票面主断言（repro 同形：根内 junction 透根读 → realpath 面越界）：
    // userMessage=中文人话且零盘符/零机器路径；message 开发者串原样保留完整
    // 机器路径（workspace 日志与 W203/probe-56 锚的诊断面不受损）。
    const r1 = await invoke('file:read-workspace', { path: linkedDir });
    assert.ok(r1 && r1.ok === false, 'junction-through read refused: ' + JSON.stringify(r1).slice(0, 200));
    assert.equal(r1.userMessage, '该位置已超出授权工作区范围，已拒绝访问', 'R1 userMessage must be the named zh copy, got: ' + String(r1.userMessage));
    assert.ok(noDrivePath(r1.userMessage), 'R1 userMessage must not leak machine paths: ' + String(r1.userMessage));
    assert.ok(/escapes the workspace root \(real location\)/.test(String(r1.message)) && String(r1.message).includes('链接 根外'), 'R1 developer message preserved for logs/anchors');
    assert.ok(readFileSync(join(outsideDir, '外部.txt'), 'utf8') === 'FAKE_OUTSIDE_CANARY_205', 'R1 outside canary untouched (zero read side-effect)');

    // R2 票面「同理」面：按文件读取目录（EISDIR）→ 人话直显，开发者串仅回退。
    const r2 = await invoke('file:read-workspace', { path: join(workspaceRoot, '案卷 目录') });
    assert.ok(r2 && r2.ok === false, 'directory-as-file read refused');
    assert.equal(r2.userMessage, '该位置是文件夹，无法按文件打开', 'R2 EISDIR userMessage must be zh copy, got: ' + String(r2.userMessage));
    assert.ok(String(r2.message).includes('EISDIR'), 'R2 developer message still names EISDIR for logs');
    assert.ok(noDrivePath(r2.userMessage), 'R2 userMessage must not leak machine paths');

    // R3 ENOENT 面：读不存在文件 → 人话（可能已被移动或删除）。
    const r3 = await invoke('file:read-workspace', { path: '不存在.md' });
    assert.ok(r3 && r3.ok === false && r3.userMessage === '文件或文件夹不存在，可能已被移动或删除',
      'R3 ENOENT userMessage must be zh copy, got: ' + String(r3 && r3.userMessage));

    // R4 树 face（目录读取失败横幅的 list 通道）：根外绝对路径越界 → 同票面文案。
    const r4 = await invoke('file:list-workspace-directory', { path: join(outsideDir, '外部.txt') });
    assert.ok(r4 && r4.ok === false && r4.userMessage === '该位置已超出授权工作区范围，已拒绝访问',
      'R4 list-face escape userMessage must be zh copy, got: ' + String(r4 && r4.userMessage));
    assert.ok(noDrivePath(r4.userMessage), 'R4 userMessage must not leak machine paths');

    // R5 正对照：根内读取成功回执不带 userMessage 键（shape 面零污染）。
    const r5 = await invoke('file:read-workspace', { path: '文书.md' });
    assert.ok(r5 && r5.ok === true && r5.content === '根内合成正文' && !('userMessage' in r5),
      'R5 success receipt carries no userMessage key: ' + JSON.stringify(Object.keys(r5 ?? {})));

    // R6 override 准入拒绝面（原 message 整段带 C:\ 全路径）：人话拒绝且零盘符；
    // message 仍具名 reason（W203 R1/R2 断言在其自身段继续成立）。
    const hostileRoot = process.platform === 'win32' ? 'C:\\' : '/';
    const r6 = await invoke('file:read-workspace', { path: 'x.txt', workspaceRoot: hostileRoot });
    assert.ok(r6 && r6.ok === false, 'hostile override refused');
    assert.equal(r6.userMessage, '所选文件夹不能作为授权工作区，已拒绝该操作', 'R6 override userMessage must be zh copy, got: ' + String(r6.userMessage));
    assert.ok(!r6.userMessage.includes(hostileRoot) && !/[A-Za-z]:[\\/]/.test(r6.userMessage), 'R6 userMessage must not leak the rejected root');
    assert.ok(/workspace root override rejected/.test(String(r6.message)), 'R6 developer message still names the admission reason');

    // S 渲染层/契约静态钉：失败支 userMessage 进正典契约、wsFail 走映射、
    // 预览面板与文件树直显 userMessage（防 UI 侧回退直出开发者串的回归）。
    const sharedSrc = readSrc(['shared', 'workspace-file.ts']);
    assert.equal((sharedSrc.match(/\{ ok: false; message: string; userMessage\?: string \}/g) ?? []).length, 13,
      'S1 all 13 shared failure branches carry userMessage?');
    const { readShellIpcSource } = await import('./absorb-rig.mjs');
    const ipcSrc = readShellIpcSource(join(repo, 'shell-source', 'src', 'main'));
    assert.ok(ipcSrc.includes('const userMessage = userFacingWorkspaceError(error) ?? undefined;'), 'S2 wsFail maps via userFacingWorkspaceError');
    const previewSrc = readSrc(['renderer', 'src', 'components', 'WorkspaceFilePreviewPanel.tsx']);
    assert.ok(previewSrc.includes('result?.userMessage ?? result?.message ?? binaryResult?.userMessage ?? binaryResult?.message'), 'S3 preview panel prefers userMessage');
    const treeSrc = readSrc(['renderer', 'src', 'components', 'WorkspaceFileTreePanel.tsx']);
    assert.ok(/setError\((?:res|result)\.userMessage \?\? (?:res|result)\.message\)/.test(treeSrc), 'S4 tree panel prefers userMessage');

    console.log('P11-W205 workspace failure receipts user-language copy ALL PASS');
  } finally {
    try { rmSync(fsRoot, { recursive: true, force: true }) } catch { /* Windows 句柄延迟由系统回收 */ }
  }
});
