/** P03 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P03。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P03-W01', '原 DOCX 完整编辑＋Agent 实时修改侧栏', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip');

  const rig = await absorbRig({
    prefix: 'abs-p03-w01-',
    plugins: ['docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  });
  try {
    // 1. 构造合成合同 DOCX（含页眉、页脚、脚注、表格、图片、文本框、既有审阅者未决修订）
    const zip = new JSZip();
    const headerXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>合成合同页眉·保密</w:t></w:r></w:p></w:hdr>';
    const footerXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>合成合同页脚·第1页</w:t></w:r></w:p></w:ftr>';
    const footnotesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>脚注说明：违约金上限以合同总额为准。</w:t></w:r></w:p></w:footnote></w:footnotes>';
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>甲方应在十日内支付首期款项，并在三十日内完成验收交付。</w:t></w:r></w:p>
    <w:p><w:r><w:t>本合同适用中华人民共和国法律，争议由原告所在地法院管辖。</w:t></w:r></w:p>
    <w:p><w:r><w:t>既有审阅段落：</w:t></w:r><w:del w:id="900" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>旧条款</w:delText></w:r></w:del><w:ins w:id="901" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:t>新条款</w:t></w:r></w:ins></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格条目：标的额壹佰万元</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent><w:p><w:r><w:t>文本框备注</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>
  </w:body>
</w:document>`;
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>');
    zip.file('word/document.xml', documentXml);
    zip.file('word/header1.xml', headerXml);
    zip.file('word/footer1.xml', footerXml);
    zip.file('word/footnotes.xml', footnotesXml);
    zip.file('word/media/image1.png', pngBytes);
    const sampleBytes = await zip.generateAsync({ type: 'nodebuffer' });

    // 预期 1：导入并打开，原件部件完整保全
    const imported = await rig.api('/docx/import', { filename: '合成合同.docx', contentBase64: sampleBytes.toString('base64') });
    assert.equal(imported.revision, 1, '导入应为版本 1');
    const docId = imported.document.id;
    const opened = await rig.api('/docx/open?documentId=' + encodeURIComponent(docId));
    assert.equal(Buffer.from(opened.contentBase64, 'base64').equals(sampleBytes), true, '原件字节应逐字节保全');

    // 预期 2 & 3：Agent 用 docx_edit 改三处（两处在同一句），侧栏事件带作者/前后文字/段落位置/版本，未改动部件逐字节不变
    const editRes = await rig.tool('docx_edit', {
      document_id: docId,
      expected_revision: 1,
      author: 'Juscite Agent',
      edits: [
        { find: '十日内', replace: '十五日内', context_before: '甲方应在', context_after: '支付首期款项' },
        { find: '三十日内', replace: '四十五日内', context_before: '并在', context_after: '完成验收交付' },
        { find: '原告所在地', replace: '被告住所地', context_before: '争议由', context_after: '法院管辖' },
      ],
    });
    assert.equal(editRes.status, 'applied', '三处定向修订应全部应用');
    assert.equal(editRes.revision, 2, '修订后应升至版本 2');
    const changesRes = await rig.api('/docx/changes?documentId=' + encodeURIComponent(docId) + '&after=0');
    const appliedItems = changesRes.items.filter(item => item.status === 'applied');
    assert.equal(appliedItems.length, 3, 'docx_changes 应返回 3 条 applied 记录');
    for (const item of appliedItems) {
      assert.equal(item.author, 'Juscite Agent');
      assert.equal(item.base_revision, 1);
      assert.equal(item.revision, 2);
      assert.equal(typeof item.paragraphIndex, 'number');
      assert.ok((item.before || item.after) && item.changeIds.length > 0, '每条记录应有前后文字与修订编号');
    }
    const r2Open = await rig.api('/docx/open?documentId=' + encodeURIComponent(docId));
    const r2Zip = await JSZip.loadAsync(Buffer.from(r2Open.contentBase64, 'base64'));
    assert.equal(await r2Zip.file('word/header1.xml').async('string'), headerXml, '页眉部件应逐字节不变');
    assert.equal(await r2Zip.file('word/footer1.xml').async('string'), footerXml, '页脚部件应逐字节不变');
    assert.equal(await r2Zip.file('word/footnotes.xml').async('string'), footnotesXml, '脚注部件应逐字节不变');
    assert.equal((await r2Zip.file('word/media/image1.png').async('nodebuffer')).equals(pngBytes), true, '图片部件应逐字节不变');
    const r2DocXml = await r2Zip.file('word/document.xml').async('string');
    assert.ok(r2DocXml.includes('既有审阅者') && r2DocXml.includes('文本框备注') && r2DocXml.includes('表格条目：标的额壹佰万元'), '既有修订、表格与文本框应保留');

    // 预期 3（续）：同句两处修改各自接受与拒绝，不按整句统一处理
    const sameParaItems = appliedItems.filter(item => item.paragraphIndex === 0);
    assert.equal(sameParaItems.length, 2, '第 1 段应有 2 处独立修订');
    const accRes = await rig.api('/docx/decide', { document_id: docId, expected_revision: 2, action: 'accept', change_ids: sameParaItems[0].changeIds });
    assert.equal(accRes.revision, 3, '接受第 1 处应升至版本 3');
    const rejRes = await rig.api('/docx/decide', { document_id: docId, expected_revision: 3, action: 'reject', change_ids: sameParaItems[1].changeIds });
    assert.equal(rejRes.revision, 4, '拒绝第 2 处应升至版本 4');
    const readAfterDecide = await rig.tool('docx_read', { document_id: docId });
    assert.ok(readAfterDecide.paragraphs[0].text.includes('十五日内') && readAfterDecide.paragraphs[0].text.includes('三十日内'), '同句应分别保留已接受与已拒绝结果');

    // 预期 4：停止（exec.signal.aborted）后不写库、不升版、docx_changes 不新增
    const beforeCancelChanges = (await rig.api('/docx/changes?documentId=' + encodeURIComponent(docId) + '&after=0')).items.length;
    // 4a 服务层：docx.js edit() 在 applyTrackedEdits 之后、save 之前检查 exec.signal.aborted
    // （插件 index.js 依赖宿主 dsh-shims，须从挂载后的 staged 副本 import 才能解析；
    // 取其真实 openDocsDatabase/createDocsService/extractDocxParagraphs 驱动真实 createDocxService）
    const { readdirSync } = await import('node:fs');
    const { pathToFileURL } = await import('node:url');
    const stagedRoot = join(rig.root, 'runtime', 'dsh-plugins', 'staged');
    const stagedDir = readdirSync(stagedRoot).filter(name => name.startsWith('juscite-dsh-docs-')).sort().at(-1);
    assert.ok(stagedDir, 'docs 插件 staged 副本应已存在');
    const stagedPlugin = await import(pathToFileURL(join(stagedRoot, stagedDir, 'index.js')).href);
    const { openDocsDatabase, createDocsService, extractDocxParagraphs } = stagedPlugin;
    const { createDocxService } = await import('../plugins/dsh-engine/docs/docx.js');
    const cancelDbPath = join(rig.root, 'docs-cancel.db');
    const cancelDb = openDocsDatabase(cancelDbPath);
    try {
      const cancelService = createDocxService({ db: cancelDb, docs: createDocsService(cancelDb, cancelDbPath), dbPath: cancelDbPath, extractDocxParagraphs });
      const cancelImport = cancelService.import({ filename: '取消场景.docx', contentBase64: sampleBytes.toString('base64') });
      const revisionBefore = cancelImport.revision;
      const abortedController = new AbortController();
      abortedController.abort();
      const cancelled = await cancelService.edit({ document_id: cancelImport.document.id, expected_revision: revisionBefore, edits: [{ find: '十日内', replace: '二十日内', context_before: '甲方应在', context_after: '支付首期款项' }] }, { signal: abortedController.signal });
      assert.equal(cancelled.status, 'cancelled', '已取消应返回 status=cancelled');
      assert.equal(cancelled.revision, revisionBefore, '已取消版本号应保持不变');
      assert.deepEqual(cancelled.changes, [], '已取消不应带修订记录');
      assert.deepEqual(cancelled.errors, [], '已取消不应带错误');
      const afterCancelRead = cancelService.read({ document_id: cancelImport.document.id });
      assert.equal(afterCancelRead.revision, revisionBefore, '取消后文档记录不应升版');
      // 取消不损坏文书：同一文档未取消重改可正常应用升版
      const reapplied = await cancelService.edit({ document_id: cancelImport.document.id, expected_revision: revisionBefore, edits: [{ find: '十日内', replace: '二十日内', context_before: '甲方应在', context_after: '支付首期款项' }] }, {});
      assert.equal(reapplied.status, 'applied', '取消后的同一文档应可正常应用修订');
      assert.equal(reapplied.revision, revisionBefore + 1, '取消后正常修改应升一版');
    } finally { cancelDb.close(); }
    // 4b 宿主边界：回合信号已中止 → 具名取消，文档版本与变更数不变
    const editDecl = rig.host.moduleHost().toolsOf('juscite.bridge.juscite-docs').find(t => t.name === 'docx_edit');
    assert.ok(editDecl, 'docx_edit 工具声明应存在');
    const hostController = new AbortController();
    hostController.abort();
    rig.store.createThread({ id: 't-cancel', title: 't-cancel', status: 'idle', mode: 'agent' });
    rig.store.createTurn({ id: 'turn-cancel', thread_id: 't-cancel', status: 'running' });
    await assert.rejects(
      editDecl.run({ document_id: docId, expected_revision: rejRes.revision, edits: [{ find: '十五日内', replace: '二十日内' }] },
        { threadId: 't-cancel', turnId: 'turn-cancel', callId: 'call-cancel', mode: 'agent', signal: hostController.signal }),
      error => /cancel|取消|abort/i.test(error.message), '回合已取消的工具调用应被具名拒绝',
    );
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docId))).revision, rejRes.revision, '宿主取消后版本号不变');
    const afterCancelChanges = (await rig.api('/docx/changes?documentId=' + encodeURIComponent(docId) + '&after=0')).items.length;
    assert.equal(afterCancelChanges, beforeCancelChanges, '取消后 docx_changes 不应新增');

    // 预期 5：外部已有新版本时不覆盖（409），可另存为独立副本
    const conflictRes = await rig.request('/docx/save', { documentId: docId, expectedRevision: 1, contentBase64: sampleBytes.toString('base64') });
    assert.equal(conflictRes.status, 409, '过期版本保存应返回 409 冲突');
    assert.ok(String(conflictRes.body.error || conflictRes.body.message || '').includes('另存'), '冲突提示应包含另存说明');
    const copyRes = await rig.api('/docx/import', { filename: '合成合同（本地副本）.docx', contentBase64: sampleBytes.toString('base64') });
    assert.notEqual(copyRes.document.id, docId, '另存副本应为独立文书');
    assert.equal(copyRes.revision, 1, '副本应从版本 1 起算');

    // 预期 6：重启恢复后版本与侧栏历史一致
    await rig.reopen();
    const reopened = await rig.api('/docx/open?documentId=' + encodeURIComponent(docId));
    assert.equal(reopened.revision, 4, '重开后版本号应与离开前一致');
    const reopenedChanges = await rig.api('/docx/changes?documentId=' + encodeURIComponent(docId) + '&after=0');
    assert.equal(reopenedChanges.items.length, beforeCancelChanges, '重开后变更历史应与离开前一致');

    // 预期 7：导出 DOCX 再导入回读，内容与页眉页脚一致
    const reimported = await rig.api('/docx/import', { filename: '导出回读.docx', contentBase64: reopened.contentBase64 });
    const reimportedRead = await rig.tool('docx_read', { document_id: reimported.document.id });
    assert.equal(reimportedRead.text, readAfterDecide.text, '导出回读正文应与侧栏同一版本一致');
    const reimportedZip = await JSZip.loadAsync(Buffer.from(reopened.contentBase64, 'base64'));
    assert.equal(await reimportedZip.file('word/header1.xml').async('string'), headerXml, '导出回读页眉应仍在');
    assert.equal(await reimportedZip.file('word/footer1.xml').async('string'), footerXml, '导出回读页脚应仍在');

    // 预期 8（补充 A0056 字节缓存 + 客户端构建产物检查；构建产物中文按 \uXXXX 转义）：
    const builtClient = readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8');
    assert.ok(builtClient.includes('saveAsCopy') && builtClient.includes('\\u53E6\\u5B58\\u4E3A\\u526F\\u672C'), '构建产物应包含冲突「另存为副本」按钮');
    assert.ok(builtClient.includes('cardLocation') && builtClient.includes('\\u57FA\\u4E8E\\u7248\\u672C') && builtClient.includes('data-paragraph-index') && builtClient.includes('data-base-revision'), '构建产物修改卡应显示段落序号与所基于版本');
    assert.ok(builtClient.includes('fetchDocxOpen') && builtClient.includes('invalidateDocxBytesCache') && builtClient.includes('docxBytesInFlight'), '构建产物应并入 A0056 字节缓存');
    // 必补负向：非 DOCX 与超 64MiB 拒绝
    const badExt = await rig.request('/docx/import', { filename: 'notes.txt', contentBase64: Buffer.from('plain').toString('base64') });
    assert.equal(badExt.status, 400, '非 DOCX 扩展名应被拒绝');
    const badZip = await rig.request('/docx/import', { filename: 'fake.docx', contentBase64: Buffer.from('not-a-zip').toString('base64') });
    assert.equal(badZip.status, 400, '非 ZIP 内容的假 DOCX 应被拒绝');
    const tooLarge = await rig.request('/docx/import', { filename: 'huge.docx', contentBase64: 'A'.repeat(Math.ceil((64 * 1024 * 1024) / 3) * 4 + 4) });
    assert.equal(tooLarge.status, 413, '超过 64MiB 的文件应被明确拒绝');
  } finally {
    await rig.close();
  }
});

