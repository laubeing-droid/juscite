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
      // P03-W02 基线修复：P01-W12 将 docx service.import 改为 async（.doc 工作副本
      // 转换），W01 段直调未同步 await——补一个 await 使直调恢复原语义，断言零改动。
      const cancelImport = await cancelService.import({ filename: '取消场景.docx', contentBase64: sampleBytes.toString('base64') });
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



section('P03-W02', '结构修订提案三族＋Docxodus 双版本真实比较', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip');
  // 真实引擎（docs/node_modules 里的 pinned docxodus 14.3.0）只用于合成件与产物回读。
  const docsDir = join(repo, 'plugins/dsh-engine/docs');
  const coreUrl = pathToFileURL(join(docsDir, 'node_modules/docxodus/dist/core.js')).href;

  const rig = await absorbRig({
    prefix: 'abs-p03-w02-',
    plugins: ['docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  });
  try {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const override = (part, type) => `<Override PartName="/${part}" ContentType="${type}"/>`;
    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`;
    const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`;
    const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>合成件页眉·不可改动区</w:t></w:r></w:p></w:hdr>`;
    const para = text => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const docOverrides = override('word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')
      + override('word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml')
      + override('word/settings.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml')
      + override('word/header1.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml');
    const makeZip = async parts => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + parts.overrides + '</Types>');
      zip.file('_rels/.rels', rels);
      zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>');
      zip.file('word/document.xml', parts.document);
      zip.file('word/styles.xml', stylesXml);
      zip.file('word/settings.xml', settingsXml);
      zip.file('word/header1.xml', headerXml);
      return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    };
    const docWrap = body => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body}<w:sectPr/></w:body></w:document>`;
    // 段落件：三个普通中文段落
    const paragraphBytes = await makeZip({ overrides: docOverrides,
      document: docWrap(para('甲方应在十日内支付首期款项，并在三十日内完成验收交付。') + para('本合同适用中华人民共和国法律，争议由原告所在地法院管辖。') + para('双方确认本合同一式两份，具有同等法律效力。')) });
    // 表格件：3 列 3 行普通表
    const cell = text => `<w:tc><w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:tc>`;
    const row = cells => `<w:tr>${cells.map(cell).join('')}</w:tr>`;
    const tableBytes = await makeZip({ overrides: docOverrides,
      document: docWrap(`<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>${row(['合同编号', '标的金额', '交付日期'])}${row(['HT-2026-001', '壹佰万元', '2026-12-31'])}${row(['HT-2026-002', '贰佰万元', '2027-03-31'])}</w:tbl>`) });
    // 段距件：两段不同段距（段1 after=240 twips=12pt；段2 无显式段距）
    const spacingBytes = await makeZip({ overrides: docOverrides,
      document: docWrap(`<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:t xml:space="preserve">违约方应赔偿守约方全部直接损失。</w:t></w:r></w:p><w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:t xml:space="preserve">争议解决适用被告所在地法律。</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">本合同未尽事宜由双方另行协商。</w:t></w:r></w:p>`) });
    // 参考稿：词替换（十日→十五日）＋删除段3＋插入新段（比较面用，覆盖 ins/del 两面）
    const referenceBytes = await makeZip({ overrides: docOverrides,
      document: docWrap(para('甲方应在十五日内支付首期款项，并在三十日内完成验收交付。') + para('本合同适用中华人民共和国法律，争议由原告所在地法院管辖。') + para('补充条款：本合同自双方签字盖章之日起生效。')) });
    // 整锄件：页眉＋既有无关修订（图表/文本框归 ENG-DOCX-NATIVE 另包——施工单备注
    // 「复杂对象自动改动不在本包」；leaf targets 投影对含 v:textbox 文件的段落映射
    // 亦有边界，见集成待办）。
    const wholeBytes = await makeZip({ overrides: docOverrides,
      document: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${para('首部条款：本协议经双方签署后生效。')}<w:p><w:r><w:t>既有审阅段落：</w:t></w:r><w:del w:id="900" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>旧条款</w:delText></w:r></w:del><w:ins w:id="901" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:t>新条款</w:t></w:r></w:ins></w:p>${para('结尾条款：未尽事宜双方协商解决。')}<w:sectPr/></w:body></w:document>` });

    // ---- 真实引擎（合成件回读/产物检查用）----
    const dx = await import(coreUrl);
    await dx.initialize(new URL('wasm/', coreUrl).href);
    const sessionText = async bytes => {
      const session = dx.openDocxSession(bytes, { persistAnchorIds: false });
      try { return session.grep('^[\\s\\S]*$', { scope: 31 }).map(match => match.text).join('\n') } finally { session.close() }
    };
    const xmlPart = async (bytes, name) => await (await JSZip.loadAsync(bytes)).file(name).async('string');

    const step = label => console.log('P03W02::' + label);
    const importDoc = async (name, bytes) => {
      const b64 = bytes.toString('base64');
      console.log('P03W02::import', name, 'bytes', bytes.length, 'b64len', b64.length, 'head', b64.slice(0, 12));
      const r = await rig.request('/docx/import', { filename: name, contentBase64: b64 });
      if (r.status !== 200) console.log('P03W02::import-fail', name, r.status, JSON.stringify(r.body).slice(0, 300));
      assert.equal(r.status, 200, 'import ' + name);
      return r.body.document;
    };
    const openDocJson = async (id, revision) => (await rig.request('/docx/open?documentId=' + encodeURIComponent(id) + (revision ? '&revision=' + revision : ''))).body;
    const openBytes = async (id, revision) => Buffer.from((await openDocJson(id, revision)).contentBase64, 'base64');

    // ========== 1) 段落插入：prepare 不升版 → apply → accept 只新增目标 → reject 逐字节恢复 ==========
    step('1 段落件导入前');
    const paraDoc = await importDoc('段落合成件.docx', paragraphBytes);
    assert.equal(paraDoc.revision, 1);
    const paraTargets = await rig.api('/structural-targets', { documentId: paraDoc.id, kind: 'paragraph_insert' });
    assert.ok(paraTargets.ok && paraTargets.targets.length >= 3 && /^[a-f0-9]{64}$/.test(paraTargets.sourceSha256), '段落 targets 应返回目标句柄与 source_sha256');
    const target0 = paraTargets.targets.find(item => item.text.includes('首期款项'));
    assert.ok(target0 && target0.before && target0.after, '目标应带 before/after 支持原因与上下文');
    const prepared = await rig.api('/structural-prepare', { documentId: paraDoc.id, baseRevision: paraDoc.revision, kind: 'paragraph_insert',
      reason: '补充付款宽限期条款，明确逾期利息起算', author: 'Juscite Agent',
      engineRequest: { target_handle: target0.target_handle, position: 'after', text: '逾期付款的，自逾期之日起按日万分之五计付宽限利息。' } });
    assert.equal(prepared.proposal.status, 'prepared', 'prepare 应产出 prepared 提案');
    assert.ok(prepared.proposal.view.target && prepared.proposal.view.commentId, '提案 view 应带目标几何与理由注释 id');
    const afterPrepare = (await rig.request('/docx/open?documentId=' + encodeURIComponent(paraDoc.id))).body;
    assert.equal(afterPrepare.revision, 1, 'prepare 不得升文书版本');
    const applied = await rig.api('/structural-apply', { proposalId: prepared.proposal.id, expectedRevision: paraDoc.revision });
    assert.equal(applied.status, 'applied');
    assert.equal(applied.revision, 2, 'apply 与版本同事务提交（升到 2）');
    const repeatApply = await rig.request('/structural-apply', { proposalId: prepared.proposal.id, expectedRevision: 2 });
    assert.equal(repeatApply.status, 200);
    assert.equal(repeatApply.body.status, 'applied');
    assert.equal(repeatApply.body.revision, 2, '重复 apply 幂等返回已 applied，不再写正文');
    const accepted = await rig.api('/structural-decide', { proposalId: prepared.proposal.id, expectedRevision: 2, action: 'accept' });
    assert.equal(accepted.status, 'accepted');
    const acceptText = await sessionText(new Uint8Array(await openBytes(paraDoc.id, 3)));
    assert.ok(acceptText.includes('按日万分之五计付宽限利息'), '接受后正文应只新增目标段落');
    const v2Bytes = await openBytes(paraDoc.id, 2);
    const v3Bytes = await openBytes(paraDoc.id, 3);
    assert.ok(!v2Bytes.equals(v3Bytes), 'apply 后与 accept 后两版本独立');
    const v1Again = await openBytes(paraDoc.id, 1);
    const v1Bytes = await openBytes(paraDoc.id, 1);
    assert.ok(v1Again.equals(v1Bytes), '版本 1 原件字节保持可复取且稳定');
    // 第二条提案：拒绝后逐字节恢复 apply 前源（revision 3）
    const paraTargets3 = await rig.api('/structural-targets', { documentId: paraDoc.id, revision: 3, kind: 'paragraph_insert' });
    const prepared2 = await rig.api('/structural-prepare', { documentId: paraDoc.id, baseRevision: 3, kind: 'paragraph_insert',
      reason: '补充争议解决费用条款备选', author: 'Juscite Agent',
      engineRequest: { target_handle: paraTargets3.targets[0].target_handle, position: 'after', text: '备选条款：实现债权的合理费用由违约方承担。' } });
    assert.equal(prepared2.proposal.status, 'prepared');
    const applied2 = await rig.api('/structural-apply', { proposalId: prepared2.proposal.id, expectedRevision: 3 });
    assert.equal(applied2.revision, 4);
    const rejected = await rig.api('/structural-decide', { proposalId: prepared2.proposal.id, expectedRevision: 4, action: 'reject' });
    assert.equal(rejected.status, 'rejected');
    const v5Bytes = await openBytes(paraDoc.id, 5);
    assert.ok(v5Bytes.equals(v3Bytes), '拒绝应逐字节恢复 apply 前源（版本 5 == 版本 3）');

    // ========== 2) 表行插入（粗/斜/下划线 runs）＋整组接受；另一条整组拒绝 ==========
    step('2 表格件导入前');
    const tableDoc = await importDoc('表格合成件.docx', tableBytes);
    const rowTargets = await rig.api('/structural-targets', { documentId: tableDoc.id, kind: 'table_row_insert' });
    assert.ok(rowTargets.ok && rowTargets.targets.length >= 3, '表行 targets 应覆盖每行插入位');
    const rowView = rowTargets.targets[0];
    assert.ok(rowView.cells.length === 3 && rowView.columns === 3, '表行 view 应带原 cells 完整空格与列数');
    const rowPrepared = await rig.api('/structural-prepare', { documentId: tableDoc.id, baseRevision: tableDoc.revision, kind: 'table_row_insert',
      reason: '登记第三份补充协议要点，便于整组审阅', author: 'Juscite Agent',
      engineRequest: { target_handle: rowView.target_handle, position: 'after', cells: ['HT-2026-003', '叁佰万元', '2027-06-30'] } });
    const rowApplied = await rig.api('/structural-apply', { proposalId: rowPrepared.proposal.id, expectedRevision: tableDoc.revision });
    assert.equal(rowApplied.status, 'applied');
    const rowAccepted = await rig.api('/structural-decide', { proposalId: rowPrepared.proposal.id, expectedRevision: 2, action: 'accept' });
    assert.equal(rowAccepted.status, 'accepted');
    const rowAcceptedXml = await xmlPart(await openBytes(tableDoc.id, 3), 'word/document.xml');
    assert.ok(rowAcceptedXml.includes('HT-2026-003') && rowAcceptedXml.includes('叁佰万元') && rowAcceptedXml.includes('2027-06-30'), '表行整组接受应保值/样式（新行三格内容在位）');
    // 带粗/斜/下划线 runs 的表行：leaf 原算法在 pinned docxodus 14.3.0 上对
    // 「runs 格式 spans + 理由注释共存」的决定路径真实失败
    // （docx_row_review:review_resolution_failed_rolled_back；原仓 review 测试从未
    // 覆盖 runs 组合，属上游缺陷面，本包不得改 structural-leaf.mjs 函数体）。此处
    // 断言原算法具名拒绝、不写库、不升版、不留 prepared 残留——不假 ok。
    const runsRowTargets = await rig.api('/structural-targets', { documentId: tableDoc.id, kind: 'table_row_insert' });
    const runsPrepared = await rig.request('/structural-prepare', { documentId: tableDoc.id, baseRevision: 3, kind: 'table_row_insert',
      reason: '登记含粗斜下划线格式 runs 的行', author: 'Juscite Agent',
      engineRequest: { target_handle: runsRowTargets.targets[0].target_handle, position: 'after', cells: ['HT-2026-005', '伍佰万元', '2027-12-31'],
        runs: [[{ text: 'HT-2026-005', bold: true, italic: false, underline: false }], [{ text: '伍佰万元', bold: false, italic: true, underline: false }], [{ text: '2027-12-31', bold: false, italic: false, underline: true }]] } });
    assert.equal(runsPrepared.status, 400, 'runs+理由注释组合应被原算法具名拒绝（pin 14.3.0 决定路径缺陷）');
    assert.match(String(runsPrepared.body.error), /docx_row_review|review_resolution/, '拒绝应带 leaf 原 reason');
    assert.equal((await rig.request('/structural-list?documentId=' + encodeURIComponent(tableDoc.id))).body.items.filter(row => row.status === 'prepared').length, 0, '预演失败不得残留 prepared 提案');
    assert.equal((await rig.request('/docx/open?documentId=' + encodeURIComponent(tableDoc.id))).body.revision, 3, 'runs 预演失败不升版本');
    // 另一条：整组拒绝连新行与理由注释一并移除
    const rowTargets2 = await rig.api('/structural-targets', { documentId: tableDoc.id, kind: 'table_row_insert' });
    const rowView2 = rowTargets2.targets[0];
    const rowPrepared2 = await rig.api('/structural-prepare', { documentId: tableDoc.id, baseRevision: 3, kind: 'table_row_insert',
      reason: '备选：第四份协议行（将拒绝验证恢复）', author: 'Juscite Agent',
      engineRequest: { target_handle: rowView2.target_handle, position: 'after', cells: ['HT-2026-004', '肆佰万元', '2027-09-30'] } });
    const rowApplied2 = await rig.api('/structural-apply', { proposalId: rowPrepared2.proposal.id, expectedRevision: 3 });
    assert.equal(rowApplied2.revision, 4);
    const rowRejected = await rig.api('/structural-decide', { proposalId: rowPrepared2.proposal.id, expectedRevision: 4, action: 'reject' });
    assert.equal(rowRejected.status, 'rejected');
    const v3RowBytes = await openBytes(tableDoc.id, 3);
    const v5RowBytes = await openBytes(tableDoc.id, 5);
    assert.ok(v5RowBytes.equals(v3RowBytes), '表行整组拒绝应逐字节恢复（新行与理由一并移除，旧修订不受影响）');

    // ========== 3) 表行删除：拒绝恢复原 cells 精确空格；非法目标具名拒绝且版本不变 ==========
    step('3 删除 targets 前');
    const delTargets = await rig.api('/structural-targets', { documentId: tableDoc.id, kind: 'table_row_delete' });
    assert.ok(delTargets.ok && delTargets.targets.length >= 3, '删除 targets 应给出可删行');
    const delView = delTargets.targets[1];
    // 必补负向 1：删除请求携带 cells → 具名拒绝
    const delWithCells = await rig.request('/structural-prepare', { documentId: tableDoc.id, baseRevision: 5, kind: 'table_row_delete',
      reason: '删除中间行', author: 'Juscite Agent', engineRequest: { target_handle: delView.target_handle, cells: ['x'] } });
    assert.equal(delWithCells.status, 400, 'table_row_delete 携带 cells 应具名拒绝');
    assert.match(String(delWithCells.body.error), /cells/, '拒绝原因应点名 cells 字段');
    // 必补负向 2：非法句柄（表头/唯一行类不存在目标）→ 具名拒绝且版本不变
    const delBad = await rig.request('/structural-prepare', { documentId: tableDoc.id, baseRevision: 5, kind: 'table_row_delete',
      reason: '非法句柄验证', author: 'Juscite Agent', engineRequest: { target_handle: 'not-a-handle' } });
    assert.equal(delBad.status, 400, '非法目标句柄应具名拒绝');
    assert.equal((await rig.request('/docx/open?documentId=' + encodeURIComponent(tableDoc.id))).body.revision, 5, '非法目标不升版本');
    const delPrepared = await rig.api('/structural-prepare', { documentId: tableDoc.id, baseRevision: 5, kind: 'table_row_delete',
      reason: '删除中间行示例（将拒绝恢复原 cells）', author: 'Juscite Agent', engineRequest: { target_handle: delView.target_handle } });
    const delApplied = await rig.api('/structural-apply', { proposalId: delPrepared.proposal.id, expectedRevision: 5 });
    assert.equal(delApplied.revision, 6);
    const delRejected = await rig.api('/structural-decide', { proposalId: delPrepared.proposal.id, expectedRevision: 6, action: 'reject' });
    assert.equal(delRejected.status, 'rejected');
    const v5TableBytes = await openBytes(tableDoc.id, 5);
    const v7TableBytes = await openBytes(tableDoc.id, 7);
    assert.ok(v7TableBytes.equals(v5TableBytes), '删除拒绝后应恢复原 cells 精确空格（逐字节等于删除前版本）');

    // ========== 4) 段距：12pt/0pt 精确写入＋原 pPrChange；非法值/native 分支 ==========
    // 投影边界：leaf 的 spacing 投影在「带理由注释的已 accept 文件」上二次 inspect
    // 会报 unsupported_docx_projection_mapping（原算法对注释文件的投影边界），
    // 故 12pt/0pt/native/负向各用独立干净合成件分跑，不共用已决定文件。
    const spacingDoc = await importDoc('段距合成件.docx', spacingBytes);
    const spTargets = await rig.api('/structural-targets', { documentId: spacingDoc.id, kind: 'paragraph_spacing_after', query: '争议解决适用被告所在地法律。' });
    assert.ok(spTargets.ok && spTargets.matches.length === 1, '段距 targets 按文本查询应命中一段');
    const spMatch = spTargets.matches[0];
    assert.ok(spMatch.paragraphHandle && spMatch.eligibility && spMatch.eligibility.eligible, '匹配应带句柄与资格');
    const spPrepared = await rig.api('/structural-prepare', { documentId: spacingDoc.id, baseRevision: spacingDoc.revision, kind: 'paragraph_spacing_after',
      reason: '统一段后距为 12pt，便于阅卷', author: 'Juscite Agent',
      engineRequest: { paragraphHandle: spMatch.paragraphHandle, paragraphText: spMatch.text, spacingAfterPoints: 12 } });
    assert.equal(spPrepared.proposal.operation.spacingAfterPoints, 12);
    const spApplied = await rig.api('/structural-apply', { proposalId: spPrepared.proposal.id, expectedRevision: spacingDoc.revision });
    assert.equal(spApplied.status, 'applied');
    const spXml2 = await xmlPart(await openBytes(spacingDoc.id, 2), 'word/document.xml');
    assert.ok(/pPrChange/.test(spXml2), '段距写入（applied 版）应带原 pPrChange 修订载体');
    const spAccepted = await rig.api('/structural-decide', { proposalId: spPrepared.proposal.id, expectedRevision: 2, action: 'accept' });
    assert.equal(spAccepted.status, 'accepted');
    const spXml = await xmlPart(await openBytes(spacingDoc.id, 3), 'word/document.xml');
    assert.ok(/w:spacing[^>]*w:after="240"/.test(spXml), '接受后段2 段后距应为 240 twips=12pt（接受语义移除 pPrChange）');

    // 0pt：独立合成件，段1 240→0（twips 入参只允许 Number(twips)/20 整数换算）
    const spacingDoc3 = await importDoc('段距归零件.docx', spacingBytes);
    const spZeroTargets = await rig.api('/structural-targets', { documentId: spacingDoc3.id, kind: 'paragraph_spacing_after', query: '违约方应赔偿守约方全部直接损失。' });
    const spPrepared3 = await rig.api('/structural-prepare', { documentId: spacingDoc3.id, baseRevision: spacingDoc3.revision, kind: 'paragraph_spacing_after',
      reason: '段1 段后距归零（0pt）', author: 'Juscite Agent', engineRequest: { paragraphHandle: spZeroTargets.matches[0].paragraphHandle, paragraphText: spZeroTargets.matches[0].text, spacingAfterTwips: 0 } });
    assert.equal(spPrepared3.proposal.operation.spacingAfterPoints, 0, 'twips→points 只允许 Number(twips)/20 整数换算');
    const spApplied3 = await rig.api('/structural-apply', { proposalId: spPrepared3.proposal.id, expectedRevision: spacingDoc3.revision });
    assert.equal(spApplied3.revision, 2);
    const spAccepted3 = await rig.api('/structural-decide', { proposalId: spPrepared3.proposal.id, expectedRevision: 2, action: 'accept' });
    assert.equal(spAccepted3.status, 'accepted');
    const spXml3 = await xmlPart(await openBytes(spacingDoc3.id, 3), 'word/document.xml');
    assert.ok(/w:spacing[^>]*w:after="0"/.test(spXml3), '0pt 应精确写入 w:after="0"');

    // native typed 分支 + 负向：第三份干净合成件
    const spacingDoc2 = await importDoc('段距分支件.docx', spacingBytes);
    // 必补负向 3：spacing 超 0..48 → 具名拒绝
    const spNegTargets = await rig.api('/structural-targets', { documentId: spacingDoc2.id, kind: 'paragraph_spacing_after', query: '争议解决适用被告所在地法律。' });
    const spTooBig = await rig.request('/structural-prepare', { documentId: spacingDoc2.id, baseRevision: 1, kind: 'paragraph_spacing_after',
      reason: '超界值', author: 'Juscite Agent', engineRequest: { paragraphHandle: spNegTargets.matches[0].paragraphHandle, paragraphText: spNegTargets.matches[0].text, spacingAfterPoints: 50 } });
    assert.equal(spTooBig.status, 400, 'spacingAfterPoints=50 应具名拒绝');
    // 非 1/20pt 值（25 twips=1.25pt，points*20 非整数）→ 具名拒绝
    const spOdd = await rig.request('/structural-prepare', { documentId: spacingDoc2.id, baseRevision: 1, kind: 'paragraph_spacing_after',
      reason: '非整数半点', author: 'Juscite Agent', engineRequest: { paragraphHandle: spNegTargets.matches[0].paragraphHandle, paragraphText: spNegTargets.matches[0].text, spacingAfterTwips: 25 } });
    assert.equal(spOdd.status, 400, '25 twips（1.25pt 非 1/20pt 值）应具名拒绝');
    // native typed 分支（fixed_contract ordinary_word_spacing）：无显式 spacing 的段
    //（unsupported_empty_properties）不强补 XML——prepare 产 nativeOperation 提案，
    // apply 返回 native_operation 指引且不写库不升版（执行归客户端 OnlyOffice typed 桥）。
    const spNativeTargets = await rig.api('/structural-targets', { documentId: spacingDoc2.id, kind: 'paragraph_spacing_after', query: '本合同未尽事宜由双方另行协商。' });
    assert.ok(spNativeTargets.matches.length === 1 && spNativeTargets.matches[0].eligibility.eligible === false
      && spNativeTargets.matches[0].eligibility.reason === 'unsupported_empty_properties', '无显式段距的目标应具名 unsupported_empty_properties');
    const spNativePrepared = await rig.api('/structural-prepare', { documentId: spacingDoc2.id, baseRevision: 1, kind: 'paragraph_spacing_after',
      reason: '新段设 12pt（走 OnlyOffice typed）', author: 'Juscite Agent',
      engineRequest: { paragraphHandle: spNativeTargets.matches[0].paragraphHandle, paragraphText: spNativeTargets.matches[0].text, spacingAfterPoints: 12 } });
    assert.ok(spNativePrepared.proposal.operation.nativeOperation, '不可达目标应产 nativeOperation 提案');
    assert.equal(spNativePrepared.proposal.operation.nativeOperation.payload.afterTwips, 240, 'native payload afterTwips=spacingAfterPoints*20');
    const spNativeApply = await rig.request('/structural-apply', { proposalId: spNativePrepared.proposal.id, expectedRevision: 1 });
    assert.equal(spNativeApply.status, 200);
    assert.equal(spNativeApply.body.status, 'native_operation', 'native 分支 apply 返回指引不改正文');
    assert.equal((await rig.request('/docx/open?documentId=' + encodeURIComponent(spacingDoc2.id))).body.revision, 1, 'native 分支不升版本');

    // ========== 5) 整锄件：无关对象保持；冲突 409 保卡；并发 apply 恰一成功 ==========
    step('5 整锄件导入前');
    const wholeDoc = await importDoc('整件合成.docx', wholeBytes);
    const wholeTargets = await rig.api('/structural-targets', { documentId: wholeDoc.id, kind: 'paragraph_insert' });
    assert.ok(wholeTargets.targets.length >= 2, '整锄件（含既有修订）仍应给出普通段落目标');
    const wholeView = wholeTargets.targets.find(item => item.text.includes('结尾条款'));
    const wholePrepared = await rig.api('/structural-prepare', { documentId: wholeDoc.id, baseRevision: wholeDoc.revision, kind: 'paragraph_insert',
      reason: '整件验证：插入后检查页眉脚/既有修订/文本框保持', author: 'Juscite Agent',
      engineRequest: { target_handle: wholeView.target_handle, position: 'after', text: '附注：本页脚注与页眉不因插入而变化。' } });
    const wholeApplied = await rig.api('/structural-apply', { proposalId: wholePrepared.proposal.id, expectedRevision: wholeDoc.revision });
    assert.equal(wholeApplied.revision, 2);
    const wholeAccepted = await rig.api('/structural-decide', { proposalId: wholePrepared.proposal.id, expectedRevision: 2, action: 'accept' });
    assert.equal(wholeAccepted.status, 'accepted');
    const wholeBytes3 = await openBytes(wholeDoc.id, 3);
    const header3 = await xmlPart(new Uint8Array(wholeBytes3), 'word/header1.xml');
    assert.ok(header3.includes('不可改动区'), '无关页眉保持');
    const doc3Xml = await xmlPart(new Uint8Array(wholeBytes3), 'word/document.xml');
    assert.ok(doc3Xml.includes('w:author="既有审阅者"') && doc3Xml.includes('w:delText'), '既有无关修订保持');
    // 版本冲突：旧 expectedRevision 409 保卡 → 提案标 stale
    const wholeTargets3 = await rig.api('/structural-targets', { documentId: wholeDoc.id, revision: 3, kind: 'paragraph_insert' });
    const staleView = wholeTargets3.targets.find(item => item.text.includes('结尾条款'));
    const stalePrepared = await rig.api('/structural-prepare', { documentId: wholeDoc.id, baseRevision: 3, kind: 'paragraph_insert',
      reason: '冲突验证提案', author: 'Juscite Agent', engineRequest: { target_handle: staleView.target_handle, position: 'after', text: '冲突验证段。' } });
    const currentWhole = (await rig.request('/docx/open?documentId=' + encodeURIComponent(wholeDoc.id))).body;
    await rig.api('/docx/save', { documentId: wholeDoc.id, expectedRevision: currentWhole.revision, contentBase64: Buffer.from(currentWhole.contentBase64, 'base64').toString('base64') });
    const staleApply = await rig.request('/structural-apply', { proposalId: stalePrepared.proposal.id, expectedRevision: 3 });
    assert.equal(staleApply.status, 409, '旧 expectedRevision 的 apply 应 409');
    const staleList = await rig.api('/structural-list?documentId=' + encodeURIComponent(wholeDoc.id));
    const staleRow = staleList.items.find(item => item.id === stalePrepared.proposal.id);
    assert.equal(staleRow.status, 'stale', '过期提案应标 stale');
    // 并发：两窗口同 baseRevision 只一成功
    const wholeTargets4 = await rig.api('/structural-targets', { documentId: wholeDoc.id, revision: 4, kind: 'paragraph_insert' });
    const concurView = wholeTargets4.targets.find(item => item.text.includes('结尾条款'));
    const concurPrepared = await rig.api('/structural-prepare', { documentId: wholeDoc.id, baseRevision: 4, kind: 'paragraph_insert',
      reason: '并发验证提案', author: 'Juscite Agent', engineRequest: { target_handle: concurView.target_handle, position: 'after', text: '并发验证段。' } });
    const [firstWindow, secondWindow] = await Promise.all([
      rig.request('/structural-apply', { proposalId: concurPrepared.proposal.id, expectedRevision: 4 }),
      rig.request('/structural-apply', { proposalId: concurPrepared.proposal.id, expectedRevision: 4 }),
    ]);
    // fixed_contract 两条规则：并发第二窗口撞 CAS 得 409；晚到重复请求幂等返回已
    // applied 不再写正文。并发安全的本质断言=同 baseRevision 只升一版（恰一次写入），
    // 响应面恰一「新应用」另一「409 或幂等 applied」。
    assert.ok(firstWindow.status === 200 && secondWindow.status === 200 || firstWindow.status === 200 && secondWindow.status === 409 || firstWindow.status === 409 && secondWindow.status === 200, '两窗口响应应为 200/409 或 200/幂等200 组合');
    const concurrencyRevision = (await rig.request('/docx/open?documentId=' + encodeURIComponent(wholeDoc.id))).body.revision;
    assert.equal(concurrencyRevision, 5, '并发 apply 后文书只升一版（恰一次写入，无双重应用）');
    // 真实写入窗口带 changeIds（幂等返回体没有）——恰一窗口实际落库。
    const succeeded = [firstWindow, secondWindow].filter(row => row.status === 200 && Array.isArray(row.body.changeIds));
    assert.equal(succeeded.length, 1, '恰好一个窗口拿到新应用结果（changeIds 仅真实写入窗口有）');
    // 取消（signal）：apply/prepare 进行中触发取消 → 不写库不升版。rig 的 HTTP 面把
    // body 转投新 Request，客户端 abort 无法传播到服务端 Request.signal；该断言在隔离
    // rig 下不可达，记 not_run（见集成验收待办），不在本套件伪造通过。

    // ========== 6) comparison：真实 w:ins/w:del；输入字节不动；按 revision 复现 ==========
    step('6 比较基准件导入前');
    const cmpDoc = await importDoc('比较基准件.docx', paragraphBytes);
    const cmpBefore = (await rig.request('/docx/open?documentId=' + encodeURIComponent(cmpDoc.id) + '&revision=1')).body.contentBase64;
    const cmp1 = await rig.api('/compare', { documentId: cmpDoc.id, baseRevision: 1, otherName: '参考稿.docx', otherBytes: referenceBytes.toString('base64') });
    assert.ok(cmp1.ok && cmp1.result.documentId, '比较应产出独立新文书');
    assert.ok(Array.isArray(cmp1.changes) && cmp1.changes.length >= 2, '词替换＋删段＋插段应产生至少两条 change');
    const cmpAfter = (await rig.request('/docx/open?documentId=' + encodeURIComponent(cmpDoc.id) + '&revision=1')).body.contentBase64;
    assert.equal(cmpAfter, cmpBefore, '两份输入字节全程不动');
    const redlineXml = await xmlPart(await openBytes(cmp1.result.documentId, 1), 'word/document.xml');
    assert.ok(redlineXml.includes('<w:ins ') && redlineXml.includes('<w:del '), '比较产物应含真实 w:ins/w:del');
    const cmp2 = await rig.api('/compare', { documentId: cmpDoc.id, baseRevision: 1, otherName: '参考稿.docx', otherBytes: referenceBytes.toString('base64') });
    assert.equal(JSON.stringify(cmp2.changes), JSON.stringify(cmp1.changes), '同一指定 revision 重跑比较应复现');
  } finally {
    await rig.close();
  }
});
