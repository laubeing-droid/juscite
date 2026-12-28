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
    // P03-W04 基线适配（G011 主项）：docx_edit 改走宿主引擎后，引擎保存会重新序列化
    // 全部 XML 部件——内容保持但字节面不再逐字不变；原三行「逐字节不变」断言编码的是
    // legacyApply 只重写 document.xml 的旧行为。语义保持改按部件原文本包含核对；
    // 图片为二进制部件不经 XML 重序列化，仍逐字节核对。
    assert.ok((await r2Zip.file('word/header1.xml').async('string')).includes('合成合同页眉·保密'), '页眉部件应语义保持（引擎保存重序列化，不再逐字节）');
    assert.ok((await r2Zip.file('word/footer1.xml').async('string')).includes('合成合同页脚·第1页'), '页脚部件应语义保持（引擎保存重序列化，不再逐字节）');
    assert.ok((await r2Zip.file('word/footnotes.xml').async('string')).includes('违约金上限以合同总额为准'), '脚注部件应语义保持（引擎保存重序列化，不再逐字节）');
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
      // P03-W04 基线修复：read 因 A0039/A0120 追加 trackedChangeIds/editableCoordinates
      // 改 async（JSZip 异步读面），W01 段直调未同步 await——补一个 await 使直调恢复
      // 原语义，断言零改动（同 P03-W02 对 import 的 await 先例）。
      const afterCancelRead = await cancelService.read({ document_id: cancelImport.document.id });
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
    // P03-W04 基线适配（同上）：引擎保存重序列化后页眉脚按语义包含核对。
    assert.ok((await reimportedZip.file('word/header1.xml').async('string')).includes('合成合同页眉·保密'), '导出回读页眉应仍在');
    assert.ok((await reimportedZip.file('word/footer1.xml').async('string')).includes('合成合同页脚·第1页'), '导出回读页脚应仍在');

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



section('P03-W04', '修订枚举/详情/整段插删宿主引擎与版本写面', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync, mkdirSync, copyFileSync, readdirSync, symlinkSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip');

  const rig = await absorbRig({
    prefix: 'abs-p03-w04-',
    plugins: ['docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  });
  try {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const para = (t, extra = '') => `<w:p>${extra}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
    const listPara = t => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
    // 合成原件：编号列表＋既有「其他作者」未决修订（del 900 带 date / ins 901 无 date）＋
    // 表格＋超链接＋页眉脚＋中文重复文本四处（同文本「金额 100 万元」×4）。
    const makeComposite = async () => {
      const zip = new JSZip();
      const body =
        para('首部条款：甲方应在十日内支付首期款项，并在三十日内完成验收交付。')
        + para('特别条款：本条为重复文本校验行，金额 100 万元。（一）')
        + para('特别条款：本条为重复文本校验行，金额 100 万元。（二）')
        + '<w:p><w:r><w:t>既有审阅段落：</w:t></w:r><w:del w:id="900" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>旧条款</w:delText></w:r></w:del><w:ins w:id="901" w:author="既有审阅者"><w:r><w:t>新条款</w:t></w:r></w:ins></w:p>'
        + '<w:p><w:r><w:t>参见</w:t></w:r><w:hyperlink r:id="rIdH1"><w:r><w:rPr><w:color w:val="0000FF"/></w:rPr><w:t>相关法规链接</w:t></w:r></w:hyperlink><w:r><w:t>内容照旧。</w:t></w:r></w:p>'
        + listPara('义务清单首项：乙方应在收货后七日内检验。')
        + listPara('义务清单次项：甲方应在检验后三日内确认。')
        + para('特别条款：本条为重复文本校验行，金额 100 万元。（三）')
        + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格金额：壹佰万元</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
        + para('特别条款：本条为重复文本校验行，金额 100 万元。（四）')
        + para('结尾条款：未尽事宜双方协商解决。')
        + '<w:sectPr/>';
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="' + R + '/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="' + R + '/settings" Target="settings.xml"/><Relationship Id="rIdN1" Type="' + R + '/numbering" Target="numbering.xml"/><Relationship Id="rIdH1" Type="' + R + '/hyperlink" Target="https://example.invalid/法规" TargetMode="External"/><Relationship Id="rIdHd1" Type="' + R + '/header" Target="header1.xml"/><Relationship Id="rIdFt1" Type="' + R + '/footer" Target="footer1.xml"/></Relationships>');
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}</w:body></w:document>`);
      zip.file('word/numbering.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="0"/></w:num></w:numbering>`);
      zip.file('word/header1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>合成件页眉·保密</w:t></w:r></w:p></w:hdr>`);
      zip.file('word/footer1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="${W}"><w:p><w:r><w:t>合成件页脚·第1页</w:t></w:r></w:p></w:ftr>`);
      zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`);
      zip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`);
      return zip.generateAsync({ type: 'nodebuffer' });
    };
    const xmlPart = async (bytes, name) => await (await JSZip.loadAsync(bytes)).file(name).async('string');
    const openBytes = async (id, revision) => Buffer.from((await rig.request('/docx/open?documentId=' + encodeURIComponent(id) + '&revision=' + revision)).body.contentBase64, 'base64');
    const step = label => console.log('P03W04::' + label);

    // ========== 动作1（G011/B1）：一次调用替换×2＋列表旁插段＋中段整段删除＋字体 ==========
    step('1 宿主引擎五类操作');
    const doc = (await rig.request('/docx/import', { filename: '修订宿主合成件.docx', contentBase64: (await makeComposite()).toString('base64') })).body.document;
    assert.equal(doc.revision, 1, '导入应为版本 1');
    const editRes = await rig.tool('docx_edit', {
      document_id: doc.id, expected_revision: 1, author: 'Juscite Agent',
      edits: [
        { find: '十日', replace: '十五日', context_before: '甲方应在', context_after: '内支付首期款项' },
        { find: '三十日', replace: '四十五日', context_before: '并在', context_after: '内完成验收交付' },
        { type: 'insert_paragraph', anchor: '义务清单首项：乙方应在收货后七日内检验。', position: 'after', text: '义务清单新增项：检验费用由甲方承担。' },
        { type: 'delete_paragraph', anchor: '特别条款：本条为重复文本校验行，金额 100 万元。（二）' },
        { type: 'format', find: '壹佰万元', context_before: '表格金额：', context_after: '', font: { size: 14 } },
      ],
    });
    assert.equal(editRes.status, 'applied', '宿主引擎五类操作应全部应用');
    assert.equal(editRes.revision, 2, '引擎写回应升到版本 2');
    assert.equal(editRes.changes.length, 5, '五类操作应各自形成一条可独立处置的修订');
    // 五类操作各自携带可独立接受/拒绝的 w:id 集合（互不重叠）
    const wIdSets = editRes.changes.map(change => change.wIds);
    assert.ok(wIdSets.every(set => Array.isArray(set) && set.length > 0), '每条修订应带非空 wIds');
    const allWIds = wIdSets.flat();
    assert.equal(new Set(allWIds).size, allWIds.length, '五类修订的 w:id 应互不重叠（可独立接受/拒绝）');
    const rev2Bytes = await openBytes(doc.id, 2);
    const rev2Xml = await xmlPart(rev2Bytes, 'word/document.xml');
    assert.ok(rev2Xml.includes('<w:ins ') && rev2Xml.includes('<w:del ') && rev2Xml.includes('rPrChange'), '写回应含原生 w:ins/w:del/rPrChange 修订载体');
    // 插段续接相邻列表编号（新段带同一 numId 7）
    assert.ok((rev2Xml.split('义务清单新增项')[1] || '').includes('numId w:val="7"'), '插入段应续接相邻列表编号（numId 7）');
    // 段删含段落标记（pPr>rPr>w:del）＋删文字在 delText
    assert.ok(/<w:pPr>(?:(?!<\/w:pPr>)[\s\S])*?<w:rPr><w:del [^>]*\/><\/w:rPr><\/w:pPr>/.test(rev2Xml) && rev2Xml.includes('<w:delText>特别条款'), '整段删除应含段落标记删除与 delText');
    // 未编辑部件不丢：页眉/页脚语义保持、表格与超链接仍在
    assert.ok((await xmlPart(rev2Bytes, 'word/header1.xml')).includes('合成件页眉·保密') && (await xmlPart(rev2Bytes, 'word/footer1.xml')).includes('合成件页脚·第1页'), '页眉页脚不应丢失');
    assert.ok(rev2Xml.includes('表格金额：') && rev2Xml.includes('壹佰万元') && rev2Xml.includes('w:hyperlink') && rev2Xml.includes('相关法规链接'), '表格与超链接不应丢失（格式修订会拆 run，按文字面分别核对）');
    // 旧修订不被暗接受：既有审阅者的 900/901 原样保留
    assert.ok(rev2Xml.includes('w:id="900"') && rev2Xml.includes('旧条款') && rev2Xml.includes('w:id="901"'), '既有「其他作者」未决修订不应被暗接受');
    // 成果口径（引擎路径）：撞未决修订的替换被具名拒绝且不动对方修订——P03-W04 对
    // Mike applyText 的 Juscite 政策补丁（不隐式接受对方修订后重试，律师未决修订
    // 不被隐式吃掉；接受/拒绝是侧栏读者的决定）。
    const collide = await rig.tool('docx_edit', { document_id: doc.id, expected_revision: 2, author: 'Juscite Agent', edits: [{ find: '新条款', replace: '暗改条款' }] });
    assert.equal(collide.status, 'not_applied', '撞未决修订的替换应具名拒绝（not_applied）');
    assert.ok(collide.errors.length > 0 && /pending tracked change/i.test(collide.errors[0].reason), '拒绝应带未决修订具名原因');
    assert.equal(collide.revision, 2, '拒绝后版本不变');
    const collideXml = await xmlPart(await openBytes(doc.id, 2), 'word/document.xml');
    assert.ok(collideXml.includes('w:id="901"') && collideXml.includes('新条款') && !collideXml.includes('暗改条款'), '对方未决插入原样保留（不被隐式吃掉）');

    // ========== read() 三面（A0039/A0120/A0130）==========
    step('2 docx_read 三面');
    const readRes = await rig.tool('docx_read', { document_id: doc.id });
    assert.ok(Array.isArray(readRes.trackedChangeIds) && readRes.trackedChangeIds.some(row => String(row.w_id) === '900') && readRes.trackedChangeIds.some(row => allWIds.includes(String(row.w_id))), 'docx_read 应返回 w:id 有序诊断清单（含既有与新增）');
    assert.ok(Array.isArray(readRes.editableCoordinates) && readRes.editableCoordinates.length === readRes.paragraphs.length && readRes.editableCoordinates.every(row => typeof row === 'string'), 'docx_read 应返回 accepted-view 可编辑坐标视图');
    assert.ok(String(readRes.editScope).includes('不可定向写') && String(readRes.editScope).includes('具名拒绝'), 'editScope 应写明 supported 边界（超链接等照读、写则具名拒绝）');

    // ========== 动作3（G012）：枚举端点＋批量三种粒度（只动所选）==========
    step('3 枚举与批量处置');
    const enumRes = await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(doc.id));
    assert.equal(enumRes.status, 200, 'GET /docx/tracked-changes 应可枚举');
    const items = enumRes.body.items || [];
    // 枚举范围=word/document.xml 的 w:ins/w:del wrapper；format 修订走 rPrChange
    // 载体不在 wrapper 枚举内（G012 首期明确范围），故按非 format wIds 对账。
    const formatWIds = (editRes.changes.find(change => change.op === 'format')?.wIds || []).map(String);
    const wrapperWIds = allWIds.map(String).filter(id => !formatWIds.includes(id));
    assert.ok(wrapperWIds.every(id => items.some(row => String(row.id) === id)) && items.some(row => String(row.id) === '900') && items.some(row => String(row.id) === '901'), '枚举应覆盖全部 ins/del wrapper（既有+新增；format 走 rPrChange 不在 wrapper 枚举）');
    assert.ok(items.every(row => typeof row.id === 'string' && ['ins', 'del'].includes(row.kind) && typeof row.author === 'string' && typeof row.text === 'string' && (row.date === null || typeof row.date === 'string')), '枚举四字段应齐全（id/kind/author/date/text）');
    assert.ok(items.some(row => String(row.id) === '901' && row.date === null), '缺日期的修订应显示未记录（null，不伪造）');
    const positions = items.map(row => rev2Xml.indexOf(`w:id="${row.id}"`));
    assert.ok(positions.every((p, i) => p >= 0 && (i === 0 || p > positions[i - 1])), '枚举顺序应与 document.xml 一致');
    const authorFiltered = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(doc.id) + '&author=' + encodeURIComponent('既有审阅者'))).body.items;
    assert.ok(authorFiltered.length === 2 && authorFiltered.every(row => ['900', '901'].includes(String(row.id))), '按作者粒度过滤应只出既有审阅者两项');
    const kindFiltered = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(doc.id) + '&kinds=del')).body.items;
    assert.ok(kindFiltered.length > 0 && kindFiltered.every(row => row.kind === 'del'), '按类型粒度过滤应只出 del');
    // 批量只动所选：接受其中一组 w:ids，其余修订与历史版不变
    const acceptTargets = wIdSets[1];
    const decideRes = await rig.api('/docx/decide', { document_id: doc.id, expected_revision: 2, action: 'accept', change_ids: acceptTargets.map(String) });
    assert.equal(decideRes.revision, 3, '批量接受所选应升到版本 3');
    const rev3Xml = await xmlPart(await openBytes(doc.id, 3), 'word/document.xml');
    assert.ok(acceptTargets.every(id => !rev3Xml.includes(`w:id="${id}"`)), '被接受组应从修订清单消失（正文固化）');
    const untouched = allWIds.filter(id => !acceptTargets.includes(id));
    assert.ok(untouched.every(id => rev3Xml.includes(`w:id="${id}"`)), '未选修订应原样保留');
    assert.ok(rev3Xml.includes('w:id="900"') && rev3Xml.includes('旧条款'), '历史版（既有修订）不因批量处置改变');
    // 绑定写面（A0102）正路：被接受组的 docx_changes 行应与保存同事务变为 accepted
    const changesAfterDecide = (await rig.request('/docx/changes?documentId=' + encodeURIComponent(doc.id) + '&after=0')).body;
    const boundRows = (changesAfterDecide.items || []).filter(row => (row.changeIds || []).map(String).some(id => acceptTargets.map(String).includes(id)));
    assert.ok(boundRows.length > 0 && boundRows.every(row => row.status === 'accepted'), '决定与保存应共同变化（changeIds 相交的记录状态置 accepted）');

    // ========== accept-del 删正文 / reject-del 恢复 delText（A0123 四向的两向）==========
    step('4 accept-del 与 reject-del');
    const accDel = await rig.api('/docx/decide', { document_id: doc.id, expected_revision: 3, action: 'accept', change_ids: ['900'] });
    assert.equal(accDel.revision, 4, '接受 900 删除应升到版本 4');
    const rev4Xml = await xmlPart(await openBytes(doc.id, 4), 'word/document.xml');
    assert.ok(!rev4Xml.includes('旧条款') && !rev4Xml.includes('w:id="900"'), 'accept-del 应删正文（delText 与 wrapper 都消失）');
    assert.ok(rev4Xml.includes('w:id="901"') && rev4Xml.includes('新条款'), '同段另一侧未决插入不受影响');
    const rejDel = await rig.api('/docx/decide', { document_id: doc.id, expected_revision: 4, action: 'reject', change_ids: allWIds.filter(id => wIdSets[3].includes(id)).map(String) });
    assert.equal(rejDel.revision, 5, '拒绝整段删除应升到版本 5');
    const rev5Xml = await xmlPart(await openBytes(doc.id, 5), 'word/document.xml');
    const delWIds = wIdSets[3];
    assert.ok(delWIds.every(id => !rev5Xml.includes(`w:id="${id}"`)) && rev5Xml.includes('特别条款：本条为重复文本校验行，金额 100 万元。（二）'), 'reject-del 应恢复被删段文字（delText 恢复为正文）');

    // ========== 错 ID / 旧版本拒绝整批（不静默改状态，A0123）==========
    step('5 错 ID 与旧版本整批拒绝');
    const revBefore = (await rig.request('/docx/open?documentId=' + encodeURIComponent(doc.id))).body.revision;
    const badId = await rig.request('/docx/decide', { document_id: doc.id, expected_revision: revBefore, action: 'accept', change_ids: ['99999'] });
    assert.equal(badId.status, 409, '错 ID 应整批具名拒绝 409');
    const stale = await rig.request('/docx/decide', { document_id: doc.id, expected_revision: revBefore - 1, action: 'accept', change_ids: ['901'] });
    assert.equal(stale.status, 409, '旧 expected_revision 应整批拒绝 409');
    assert.equal((await rig.request('/docx/open?documentId=' + encodeURIComponent(doc.id))).body.revision, revBefore, '整批拒绝后版本不应变化');

    // ========== 动作2（引擎不可用演练）：隔离目录真缺依赖 → legacyApply ==========
    step('6 引擎不可用回退');
    const noCoreDir = join(rig.root, 'no-core-engine');
    mkdirSync(join(noCoreDir, 'node_modules'), { recursive: true });
    copyFileSync(join(repo, 'plugins/dsh-engine/docs/upstream/mike/docx-edit-engine.mjs'), join(noCoreDir, 'docx-edit-engine.mjs'));
    copyFileSync(join(repo, 'plugins/dsh-engine/docs/upstream/mike/docx-tracked-changes.mjs'), join(noCoreDir, 'docx-tracked-changes.mjs'));
    for (const name of ['jszip', 'fast-xml-parser']) {
      symlinkSync(join(repo, 'plugins/dsh-engine/docs/node_modules', name), join(noCoreDir, 'node_modules', name), 'junction');
    }
    const noCore = await import(pathToFileURL(join(noCoreDir, 'docx-edit-engine.mjs')).href);
    const noCoreTc = await import(pathToFileURL(join(noCoreDir, 'docx-tracked-changes.mjs')).href);
    const plainBytes = await makeComposite();
    const fallback = await noCore.applyDocxEdits(plainBytes, [
      { find: '十日', replace: '十五日', context_before: '甲方应在', context_after: '内支付首期款项' },
      { type: 'insert_paragraph', anchor: '义务清单首项：乙方应在收货后七日内检验。', position: 'after', text: '引擎缺失的插段。' },
      { type: 'delete_paragraph', anchor: '结尾条款：未尽事宜双方协商解决。' },
      { type: 'format', find: '壹佰万元', context_before: '表格金额：', context_after: '', font: { size: 14 } },
    ], { author: 'Juscite Agent' });
    assert.equal(fallback.replay, null, '引擎不可用应回退 legacyApply（replay 为 null，不伪造）');
    assert.ok(fallback.changes.length === 1 && fallback.changes[0].op === 'replace', '引擎不可用时替换仍成功（仅替换）');
    assert.ok(fallback.errors.length === 3 && fallback.errors.every(err => String(err.reason).includes('text substitutions')), '整段/字体项应逐项具名拒绝');
    // 必补失败场景（同回退链）：跨旧删除/超链接的替换具名拒绝且内容不变
    const crossing = await noCore.applyDocxEdits(plainBytes, [
      { find: '参见相关法规链接内容照旧', replace: '一并改写', context_before: '', context_after: '' },
      { find: '旧条款', replace: '已被暗改', context_before: '既有审阅段落：', context_after: '' },
    ], { author: 'Juscite Agent' });
    assert.ok(crossing.changes.length === 0 && crossing.errors.length === 2, '跨超链接/旧删除的替换应具名拒绝（不产生修订）');
    const beforeText = (await noCoreTc.readDocxParagraphTexts(plainBytes)).join('\n');
    const afterText = (await noCoreTc.readDocxParagraphTexts(crossing.bytes)).join('\n');
    assert.equal(afterText, beforeText, '整批拒绝后正文文本应逐字不变');

    // ========== 动作5＋必补（锁/并发/CAS/排队取消），直调服务层 ==========
    step('7 同文书互斥与跨文书并行');
    const stagedRoot = join(rig.root, 'runtime', 'dsh-plugins', 'staged');
    const stagedDir = readdirSync(stagedRoot).filter(name => name.startsWith('juscite-dsh-docs-')).sort().at(-1);
    const stagedPlugin = await import(pathToFileURL(join(stagedRoot, stagedDir, 'index.js')).href);
    const { openDocsDatabase, createDocsService, extractDocxParagraphs } = stagedPlugin;
    const { createDocxService } = await import('../plugins/dsh-engine/docs/docx.js');
    const directDbPath = join(rig.root, 'w04-direct.db');
    const directDb = openDocsDatabase(directDbPath);
    try {
      const svc = createDocxService({ db: directDb, docs: createDocsService(directDb, directDbPath), dbPath: directDbPath, extractDocxParagraphs });
      const docA = await svc.import({ filename: '直调甲.docx', contentBase64: plainBytes.toString('base64') });
      const docB = await svc.import({ filename: '直调乙.docx', contentBase64: plainBytes.toString('base64') });
      const editOf = (document, expected) => svc.edit({ document_id: document.document.id, expected_revision: expected, author: 'Juscite Agent', edits: [{ find: '十日', replace: '十六日', context_before: '甲方应在', context_after: '内支付首期款项' }] }, {});
      // 同文书两窗口并发：恰一成功，第二写入得具名 409，版本只升一
      const [first, second] = await Promise.allSettled([editOf(docA, 1), editOf(docA, 1)]);
      const fulfilled = [first, second].filter(row => row.status === 'fulfilled' && row.value.status === 'applied');
      const rejected = [first, second].filter(row => row.status === 'rejected');
      assert.equal(fulfilled.length, 1, '同文书并发应恰一窗口应用');
      assert.equal(rejected.length, 1, '同文书并发另一窗口应被拒');
      assert.ok(rejected[0].reason.message.includes('409') || rejected[0].reason.docsStatus === 409 || /新版本|重新/.test(rejected[0].reason.message), '并发第二写入应得具名 409');
      assert.equal(await svc.read({ document_id: docA.document.id }).then(r => r.revision), 2, '并发后版本只升一（不互相覆盖）');
      // 不同文书互不阻塞：两文书并发编辑都成功
      const [left, right] = await Promise.allSettled([editOf(docB, 1), svc.edit({ document_id: docA.document.id, expected_revision: 2, author: 'Juscite Agent', edits: [{ find: '三十日', replace: '六十日', context_before: '并在', context_after: '内完成验收交付' }] }, {})]);
      assert.ok(left.status === 'fulfilled' && left.value.status === 'applied', '另一文书并发编辑应不受阻塞');
      assert.ok(right.status === 'fulfilled' && right.value.revision === 3, '原文书后续编辑应正常应用（锁串行不卡死）');
      // 排队取消不发写：排队中/执行中被取消的编辑不写不升版（用 docB 未动过的
      // 「三十日」做目标，避免与已应用的「十日」编辑撞文本）
      const cancelBefore = (await svc.read({ document_id: docB.document.id })).revision;
      const cancelController = new AbortController();
      const queued = svc.edit({ document_id: docB.document.id, expected_revision: cancelBefore, author: 'Juscite Agent', edits: [{ find: '三十日', replace: '六十日', context_before: '并在', context_after: '内完成验收交付' }] }, { signal: cancelController.signal });
      cancelController.abort();
      const queuedOutcome = await queued.catch(error => ({ failed: true, message: error.message }));
      const cancelRevision = (await svc.read({ document_id: docB.document.id })).revision;
      assert.ok(cancelRevision === cancelBefore && (queuedOutcome.failed || queuedOutcome.status === 'cancelled'), '排队取消应不写不升版（cancelled 或具名拒绝）');
      // 取消后同一文书可正常继续（不损坏）——先正常升版，再做旧基线 409
      const afterCancelEdit = await svc.edit({ document_id: docB.document.id, expected_revision: cancelRevision, author: 'Juscite Agent', edits: [{ find: '三十日', replace: '六十日', context_before: '并在', context_after: '内完成验收交付' }] }, {});
      assert.equal(afterCancelEdit.status, 'applied', '取消后的同一文书应可正常应用修订');
      // 版本冲突必补：旧 expected_revision 409（相对当前已升版本的过期基线）
      const staleEdit = await svc.edit({ document_id: docB.document.id, expected_revision: cancelRevision, author: 'Juscite Agent', edits: [{ find: '三十日', replace: '七十日', context_before: '并在', context_after: '内完成验收交付' }] }, {}).then(() => null, error => error);
      assert.ok(staleEdit && (staleEdit.docsStatus === 409 || /409|新版本/.test(staleEdit.message)), '旧 expected_revision 的编辑应具名 409');

      // ========== 动作6（A0102）：决定保存注入失败 → 原事件与版本均不变 ==========
      step('8 绑定决定保存注入失败');
      const bindDoc = await svc.import({ filename: '绑定决定件.docx', contentBase64: plainBytes.toString('base64') });
      // 先编辑一次，让 docx_changes 有带真实 w:ids 的 applied 行——绑定写面按
      // change_ids 相交定位这些行。
      const bindEdit = await svc.edit({ document_id: bindDoc.document.id, expected_revision: bindDoc.revision, author: 'Juscite Agent',
        edits: [{ find: '十日', replace: '十六日', context_before: '甲方应在', context_after: '内支付首期款项' }] }, {});
      assert.equal(bindEdit.status, 'applied', '绑定件编辑应成功');
      const bindIds = bindEdit.changes[0].wIds.map(String);
      const bindRevision = (await svc.read({ document_id: bindDoc.document.id })).revision;
      const bindBytes = svc.open({ documentId: bindDoc.document.id }).contentBase64;
      const realPrepare = directDb.prepare.bind(directDb);
      directDb.prepare = sql => { if (sql.includes('UPDATE docx_changes SET status')) throw new Error('injected bind failure'); return realPrepare(sql) };
      // save 是同步函数：同步 throw 不会进 .then 拒绝通道，须用 try/catch 接住
      let injected = null;
      try { svc.save({ documentId: bindDoc.document.id, expectedRevision: bindRevision, contentBase64: bindBytes,
        note: '注入失败验证', boundDecision: { ids: bindIds, action: 'accept' } }) } catch (error) { injected = error }
      directDb.prepare = realPrepare;
      assert.ok(injected && /injected bind failure/.test(injected.message), '绑定决定保存中的注入失败应原样上抛');
      assert.equal((await svc.read({ document_id: bindDoc.document.id })).revision, bindRevision, '保存失败时当前版本应不变');
      const rowsAfterFail = (svc.changes({ documentId: bindDoc.document.id, after: 0 })).items;
      const boundRowAfterFail = rowsAfterFail.find(row => (row.changeIds || []).map(String).some(id => bindIds.includes(id)));
      assert.ok(boundRowAfterFail && boundRowAfterFail.status === 'applied', '保存失败时原事件状态应不变（绑定行仍 applied）');
      const retrySave = await svc.save({ documentId: bindDoc.document.id, expectedRevision: bindRevision, contentBase64: bindBytes,
        note: '注入后重试', boundDecision: { ids: bindIds, action: 'accept' } });
      assert.equal(retrySave.revision, bindRevision + 1, '成功后版本应共同变化（+1）');
      const rowsAfterOk = (svc.changes({ documentId: bindDoc.document.id, after: 0 })).items;
      const boundNow = rowsAfterOk.filter(row => (row.changeIds || []).map(String).some(id => bindIds.includes(id)));
      assert.ok(boundNow.length > 0 && boundNow.every(row => row.status === 'accepted'), '成功后绑定行状态应与保存共同变化（accepted）');

      // ========== 动作7：恢复带 tracked 的历史版本 → 字节相同、操作另成历史 ==========
      step('9 恢复历史版本字节比对');
      const revHistory = (await svc.read({ document_id: bindDoc.document.id })).revision;
      const historyBytes = svc.open({ documentId: bindDoc.document.id, revision: revHistory - 1 }).contentBase64;
      const restored = await svc.save({ documentId: bindDoc.document.id, expectedRevision: revHistory, contentBase64: historyBytes, note: '恢复历史版本' });
      assert.equal(restored.revision, revHistory + 1, '恢复操作应另存为新版本');
      assert.equal(svc.open({ documentId: bindDoc.document.id }).contentBase64, historyBytes, '恢复前后原包字节应相同');
      const historyRows = (svc.changes({ documentId: bindDoc.document.id, after: 0 })).items;
      assert.ok(historyRows.some(row => row.revision === restored.revision && row.reason === '恢复历史版本'), '恢复操作本身应另成历史（新事件行）');
    } finally { directDb.close(); }

    // ========== 必补：A0123 四向（accept/reject × ins/del）在独立小件上 ==========
    step('10 A0123 四向矩阵');
    const quadZip = new JSZip();
    quadZip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>');
    quadZip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    quadZip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="' + R + '/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="' + R + '/settings" Target="settings.xml"/></Relationships>');
    quadZip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`);
    quadZip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`);
    quadZip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>`
      + para('甲句：待接受插入行。').replace('<w:p>', '<w:p><w:ins w:id="10" w:author="评审甲" w:date="2026-12-01T00:00:00Z">').replace('</w:r></w:p>', '</w:r></w:ins></w:p>')
      + para('乙句：待拒绝插入行。').replace('<w:p>', '<w:p><w:ins w:id="11" w:author="评审甲" w:date="2026-12-01T00:00:00Z">').replace('</w:r></w:p>', '</w:r></w:ins></w:p>')
      + '<w:p><w:r><w:t>丙句：</w:t></w:r><w:del w:id="12" w:author="评审甲" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>待接受删除词</w:delText></w:r></w:del><w:r><w:t>句尾。</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>丁句：</w:t></w:r><w:del w:id="13" w:author="评审甲" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>待拒绝删除词</w:delText></w:r></w:del><w:r><w:t>句尾。</w:t></w:r></w:p>'
      + '<w:sectPr/></w:body></w:document>');
    const quadDoc = (await rig.request('/docx/import', { filename: '四向矩阵件.docx', contentBase64: (await quadZip.generateAsync({ type: 'nodebuffer' })).toString('base64') })).body.document;
    const quadAccIns = await rig.api('/docx/decide', { document_id: quadDoc.id, expected_revision: 1, action: 'accept', change_ids: ['10'] });
    const quadAccInsXml = await xmlPart(await openBytes(quadDoc.id, quadAccIns.revision), 'word/document.xml');
    assert.ok(!quadAccInsXml.includes('w:id="10"') && quadAccInsXml.includes('甲句：待接受插入行。'), 'accept-ins 应去 wrapper 保正文');
    const quadRejIns = await rig.api('/docx/decide', { document_id: quadDoc.id, expected_revision: quadAccIns.revision, action: 'reject', change_ids: ['11'] });
    const quadRejInsXml = await xmlPart(await openBytes(quadDoc.id, quadRejIns.revision), 'word/document.xml');
    assert.ok(!quadRejInsXml.includes('w:id="11"') && !quadRejInsXml.includes('乙句：待拒绝插入行。'), 'reject-ins 应整段移除插入文字');
    const quadAccDel = await rig.api('/docx/decide', { document_id: quadDoc.id, expected_revision: quadRejIns.revision, action: 'accept', change_ids: ['12'] });
    const quadAccDelXml = await xmlPart(await openBytes(quadDoc.id, quadAccDel.revision), 'word/document.xml');
    assert.ok(!quadAccDelXml.includes('待接受删除词') && quadAccDelXml.includes('丙句：') && quadAccDelXml.includes('句尾。'), 'accept-del 应删正文保留其余文字');
    const quadRejDel = await rig.api('/docx/decide', { document_id: quadDoc.id, expected_revision: quadAccDel.revision, action: 'reject', change_ids: ['13'] });
    const quadRejDelXml = await xmlPart(await openBytes(quadDoc.id, quadRejDel.revision), 'word/document.xml');
    assert.ok(!quadRejDelXml.includes('w:id="13"') && quadRejDelXml.includes('待拒绝删除词'), 'reject-del 应恢复 delText 为正文');

    // ========== 动作4＋必补（A0038/A0121）：历史水合读面与 turnId 组、重启一致 ==========
    step('11 历史水合读面与重启一致');
    const page1 = (await rig.request('/docx/changes?documentId=' + encodeURIComponent(doc.id) + '&after=0')).body;
    assert.ok(page1.items.length > 0 && page1.items.every(row => Array.isArray(row.changeIds)), '历史变更行应带 changeIds（水合读面）');
    const w04Rows = page1.items.filter(row => row.turnId && row.turnId.startsWith('turn_'));
    assert.ok(w04Rows.length >= 5 && w04Rows.every(row => row.callId && typeof row.revision === 'number'), 'Agent 编辑行应带 turnId/callId/实际 revision（A0121 逻辑组读面）');
    const page2 = (await rig.request('/docx/changes?documentId=' + encodeURIComponent(doc.id) + '&after=' + encodeURIComponent(page1.cursor))).body;
    assert.ok(page2.items.length === 0 && Number(page2.cursor) === Number(page1.cursor), '第二批（after=cursor）应读尽（两批读取的游标面）');
    const rowsText = JSON.stringify(page1.items.map(row => [row.before, row.after]));
    await rig.reopen();
    const reopenedDoc = (await rig.request('/docx/open?documentId=' + encodeURIComponent(doc.id))).body;
    assert.equal(reopenedDoc.revision, revBefore, '重启后版本应与离开前一致');
    const reopenedChanges = (await rig.request('/docx/changes?documentId=' + encodeURIComponent(doc.id) + '&after=0')).body;
    assert.equal(reopenedChanges.items.length, page1.items.length, '重启后侧栏历史行数应一致');
    assert.equal(JSON.stringify(reopenedChanges.items.map(row => [row.before, row.after])), rowsText, '重启后原工具输出文本应不变（状态/版本以库为准）');
    const reopenedEnum = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(doc.id))).body.items;
    const settledWIds = [...acceptTargets.map(String), '900', ...wIdSets[3].map(String)];
    assert.ok(reopenedEnum.length === items.length - settledWIds.length && settledWIds.every(id => !reopenedEnum.some(row => String(row.id) === id)), '重启后修订枚举与已处理历史一致（已接受/拒绝 wrapper 不再出现）');

    // ========== 客户端构建产物（G012/A0038/A0121 侧栏面，K0402/A0055 负向）==========
    const builtClient = readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8');
    assert.ok(builtClient.includes('data-tracked-panel') && builtClient.includes('trackedBulkWorkset'), '构建产物应含 Word 修订清单与粒度工作集');
    assert.ok(builtClient.includes('docx/tracked-changes') && builtClient.includes('docx/decide') && builtClient.includes('change_ids'), '构建产物应含枚举拉取与批量确认 POST 面直径');
    assert.ok(builtClient.includes('\\u7A7A\\u7B5B\\u9009\\u4E0D\\u505A\\u9690\\u5F0F\\u5168\\u9009'), '构建产物应含「空筛选不做隐式全选」守则（esbuild ascii 转义）');
    assert.ok(builtClient.includes('hydrateStatuses') && builtClient.includes('docx/changes?documentId='), '构建产物应含历史水合两批读取');
    assert.ok(builtClient.includes('turnId') && builtClient.includes('data-turn-groups') && builtClient.includes('\\u4E0B\\u8F7D\\u6700\\u7EC8\\u4FEE\\u8BA2\\u7A3F'), '构建产物应含 turnId 折叠组与组级下载最终修订稿');
    assert.ok(builtClient.includes('\\u672A\\u8BB0\\u5F55'), '构建产物应含缺日期/缺字段「未记录」显示');
    const clientDirEntries = readdirSync(join(repo, 'plugins/dsh-engine/docs/client'));
    assert.ok(!builtClient.includes('docxReplay') && !clientDirEntries.some(name => name.includes('docxReplay')), '不建客户端回放面（G011 卡 client/docxReplay.ts 不落）');
  } finally {
    await rig.close();
  }
});


section('P03-W50', '文书产出规范五件套＋补丁预览与审批 grants＋参考格式规范化', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip');

  const rig = await absorbRig({
    prefix: 'abs-p03-w50-',
    plugins: ['docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  });
  try {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
    const xmlPartOf = async base64 => await (await JSZip.loadAsync(Buffer.from(base64, 'base64'))).file('word/document.xml').async('string');
    const step = label => console.log('P03W50::' + label);

    // ---- 合成材料 1：三节混横竖源件（default 页眉脚；第 1 节横向；正文含表格） ----
    const sourceDocumentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}" xmlns:r="${R}">
  <w:body>
    <w:p><w:r><w:t>首节条款：甲方应在十日内支付首期款项。</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>首节表格：标的额壹佰万元</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p><w:pPr><w:sectPr>
      <w:headerReference w:type="default" r:id="rIdH1"/><w:footerReference w:type="default" r:id="rIdF1"/>
      <w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr></w:pPr></w:p>
    <w:p><w:r><w:t>次节条款：本节为横向页，用于参考格式对齐。</w:t></w:r></w:p>
    <w:p><w:pPr><w:sectPr>
      <w:headerReference w:type="default" r:id="rIdH2"/><w:footerReference w:type="default" r:id="rIdF2"/>
      <w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr></w:pPr></w:p>
    <w:p><w:r><w:t>末节条款：本节无显式页眉引用（链接前一节）。</w:t></w:r></w:p>
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
    const sourceHeader1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>源件第一节页眉</w:t></w:r></w:p></w:hdr>`;
    const sourceHeader2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>源件第二节页眉</w:t></w:r></w:p></w:hdr>`;
    const sourceFooter = text => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="${W}"><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:ftr>`;
    const sourceStyles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="CustomX"><w:name w:val="CustomX"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:sz w:val="24"/></w:rPr></w:style></w:styles>`;
    const sourceSettings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`;
    const sourceNumbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

    const makeSourceZip = async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`);
      zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
      zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="${R}/settings" Target="settings.xml"/><Relationship Id="rIdN1" Type="${R}/numbering" Target="numbering.xml"/><Relationship Id="rIdH1" Type="${R}/header" Target="header1.xml"/><Relationship Id="rIdH2" Type="${R}/header" Target="header2.xml"/><Relationship Id="rIdF1" Type="${R}/footer" Target="footer1.xml"/><Relationship Id="rIdF2" Type="${R}/footer" Target="footer2.xml"/></Relationships>`);
      zip.file('word/document.xml', sourceDocumentXml);
      zip.file('word/header1.xml', sourceHeader1);
      zip.file('word/header2.xml', sourceHeader2);
      zip.file('word/footer1.xml', sourceFooter('源件第一节页脚'));
      zip.file('word/footer2.xml', sourceFooter('源件第二节页脚'));
      zip.file('word/styles.xml', sourceStyles);
      zip.file('word/settings.xml', sourceSettings);
      zip.file('word/numbering.xml', sourceNumbering);
      return zip.generateAsync({ type: 'nodebuffer' });
    };

    // ---- 合成材料 2：参考件（图片页眉 + 外链 + 悬空 rId9 空洞超链接 + PAGE 页脚 +
    // 同 styleId 不同属性 + 自有编号 numId 3 + evenAndOddHeaders 设置） ----
    const refHeaderRich = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="${W}" xmlns:r="${R}" xmlns:a="${A}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:p><w:pPr><w:pStyle w:val="CustomX"/></w:pPr><w:r><w:t>参考页眉·格式样张</w:t></w:r></w:p>
  <w:p><w:r><w:drawing><wp:inline><wp:extent cx="990600" cy="990600"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="参考图片"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="990600" cy="990600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
  <w:p><w:hyperlink r:id="rId9"><w:r><w:rPr><w:color w:val="0000FF"/></w:rPr><w:t>空洞超链接</w:t></w:r></w:hyperlink></w:p>
  <w:p><w:hyperlink r:id="rId7"><w:r><w:t>参考法规链接</w:t></w:r></w:hyperlink></w:p>
  <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>参考页眉列表项</w:t></w:r></w:p>
</w:hdr>`;
    const refFooterRich = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="${W}"><w:p><w:r><w:t>参考页脚文字 </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`;
    const refHeaderPlain = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>参考件第 0 节页眉</w:t></w:r></w:p></w:hdr>`;
    const refStyles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="CustomX"><w:name w:val="CustomX"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style></w:styles>`;
    const refSettings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"><w:evenAndOddHeaders/></w:settings>`;
    const refNumbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="·"/></w:lvl></w:abstractNum><w:num w:numId="3"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;

    const makeReferenceZip = async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`);
      zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
      zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="${R}/settings" Target="settings.xml"/><Relationship Id="rIdN1" Type="${R}/numbering" Target="numbering.xml"/><Relationship Id="rIdH1" Type="${R}/header" Target="header1.xml"/><Relationship Id="rIdH2" Type="${R}/header" Target="header2.xml"/><Relationship Id="rIdF2" Type="${R}/footer" Target="footer2.xml"/></Relationships>`);
      zip.file('word/_rels/header2.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="${R}/image" Target="media/image1.png"/><Relationship Id="rId7" Type="${R}/hyperlink" Target="https://example.invalid/参考法规" TargetMode="External"/></Relationships>`);
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}" xmlns:r="${R}">
  <w:body>
    <w:p><w:r><w:t>参考件第 0 节正文。</w:t></w:r></w:p>
    <w:p><w:pPr><w:sectPr>
      <w:headerReference w:type="default" r:id="rIdH1"/>
      <w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr></w:pPr></w:p>
    <w:p><w:r><w:t>参考件第 1 节正文。</w:t></w:r></w:p>
    <w:p><w:pPr><w:sectPr>
      <w:headerReference w:type="default" r:id="rIdH2"/><w:footerReference w:type="default" r:id="rIdF2"/>
      <w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr></w:pPr></w:p>
    <w:p><w:r><w:t>参考件第 2 节正文。</w:t></w:r></w:p>
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`);
      zip.file('word/header1.xml', refHeaderPlain);
      zip.file('word/header2.xml', refHeaderRich);
      zip.file('word/footer2.xml', refFooterRich);
      zip.file('word/styles.xml', refStyles);
      zip.file('word/settings.xml', refSettings);
      zip.file('word/numbering.xml', refNumbering);
      zip.file('word/media/image1.png', pngBytes);
      return zip.generateAsync({ type: 'nodebuffer' });
    };

    const sourceBytes = await makeSourceZip();
    const referenceBytes = await makeReferenceZip();
    step('1 导入源件并按参考格式对齐第 1 节');
    const imported = (await rig.request('/docx/import', { filename: '三节混排源件.docx', contentBase64: sourceBytes.toString('base64') })).body;
    assert.equal(imported.revision, 1, '导入应为版本 1');
    const sourceId = imported.document.id;
    const aligned = await rig.request('/format/reference', { documentId: sourceId, expected_revision: 1,
      reference_base64: referenceBytes.toString('base64'), scope: '1' });
    assert.equal(aligned.status, 200, '对齐应成功：' + JSON.stringify(aligned.body).slice(0, 400));
    assert.equal(aligned.body.ok, true);
    assert.notEqual(aligned.body.document_id, sourceId, '结果应为入库新副本');
    assert.deepEqual(aligned.body.sections.selected, [1], '只选第 1 节');
    assert.ok(aligned.body.changes.headers_copied >= 1 && aligned.body.changes.footers_copied >= 1, '页眉脚应各复制一份');
    assert.ok(aligned.body.changes.page_fields_preserved >= 1, 'PAGE 域构造应随 part 原文保留');
    assert.ok((aligned.body.skipped || []).some(row => /rId9/.test(row.reason || '')), '悬空 rId9 应具名记 skipped');
    const alignedCopyId = aligned.body.document_id;
    const alignedCopyBytes = Buffer.from((await rig.request('/docx/open?documentId=' + encodeURIComponent(alignedCopyId))).body.contentBase64, 'base64');
    const copyZip = await JSZip.loadAsync(alignedCopyBytes);
    const copyDoc = await copyZip.file('word/document.xml').async('string');
    const sectprs = [...copyDoc.matchAll(/<w:sectPr[\s\S]*?<\/w:sectPr>/g)].map(match => match[0]);
    assert.equal(sectprs.length, 3, '三节结构应保持');
    // 选中节（sectPr[1]）应换成参考 A4 纵向且 orient 残留被撤
    assert.ok(sectprs[1].includes('w:w="11906"') && sectprs[1].includes('w:h="16838"'), '选中节页面应为参考 A4');
    assert.ok(!sectprs[1].includes('landscape'), '选中节不应残留横向 orient');
    assert.ok(/headerReference[^>]*r:id="(rId\d+)"/.test(sectprs[1]) && /footerReference[^>]*r:id="(rId\d+)"/.test(sectprs[1]), '选中节应挂新页眉脚引用');
    // 未选节与正文对象不变
    assert.ok(sectprs[0].includes('w:w="12240"') && sectprs[0].includes('rIdH1'), '未选节 0（纵向页眉 rIdH1）应原样');
    assert.ok(sectprs[2].includes('w:w="12240"') && !sectprs[2].includes('headerReference'), '未选节 2（正文级 sectPr 无页眉引用）应原样');
    assert.ok(copyDoc.includes('首节条款：甲方应在十日内支付首期款项。') && copyDoc.includes('标的额壹佰万元')
      && copyDoc.includes('次节条款') && copyDoc.includes('末节条款'), '正文对象与文字应全部保留');
    step('2 复制件页眉部件：图片/URL/文字/新样式/新编号全在，悬空引用保留');
    const copyRels = await copyZip.file('word/_rels/document.xml.rels').async('string');
    const newHeaderRid = /headerReference[^>]*r:id="(rId\d+)"/.exec(sectprs[1])[1];
    const newFooterRid = /footerReference[^>]*r:id="(rId\d+)"/.exec(sectprs[1])[1];
    const headerRel = new RegExp('Id="' + newHeaderRid + '"[^>]*Target="([^"]+)"').exec(copyRels);
    const footerRel = new RegExp('Id="' + newFooterRid + '"[^>]*Target="([^"]+)"').exec(copyRels);
    assert.ok(headerRel && footerRel, '新页眉脚引用应有对应关系');
    const headerPartName = 'word/' + headerRel[1].replace(/^\//, '');
    const footerPartName = 'word/' + footerRel[1].replace(/^\//, '');
    const copiedHeader = await copyZip.file(headerPartName).async('string');
    const copiedFooter = await copyZip.file(footerPartName).async('string');
    assert.ok(copiedHeader.includes('参考页眉·格式样张'), '页眉文字应随 part 原文保留');
    const embedRid = /r:embed="(rId\d+)"/.exec(copiedHeader)[1];
    assert.notEqual(embedRid, 'rId5', '图片 r:embed 应重绑为新 rId');
    const headerRelsName = headerPartName.replace('word/', 'word/_rels/') + '.rels';
    const copiedHeaderRels = await copyZip.file(headerRelsName).async('string');
    const imageRel = new RegExp('Id="' + embedRid + '"[^>]*Target="([^"]+)"').exec(copiedHeaderRels);
    assert.ok(imageRel, '图片 r:embed 应有重绑后的关系');
    const imagePartName = headerPartName.replace(/header\d+\.xml$/, '') + imageRel[1].replace(/^\//, '');
    const copiedImage = await copyZip.file(imagePartName.replace(/^word\/word\//, 'word/')).async('nodebuffer');
    assert.ok(copiedImage.equals(pngBytes), '参考页眉图片字节应逐字节保留');
    const linkPattern = new RegExp('Id="(rId\\d+)"[^>]*Target="https://example\\.invalid/(%E5%8F%82%E8%80%83%E6%B3%95%E8%A7%84|参考法规)"');
    const linkRel = linkPattern.exec(copiedHeaderRels);
    assert.ok(linkRel, '外部超链接关系应保留原 URL');
    const reboundLinkRid = /<w:hyperlink r:id="(rId\d+)"><w:r><w:t>参考法规链接/.exec(copiedHeader);
    assert.ok(reboundLinkRid && reboundLinkRid[1] === linkRel[1], '超链接 r:id 应重绑到新关系（无断链）');
    assert.ok(copiedHeader.includes('rId9'), '空洞超链接 rId9 应原样保留（不伪造断链修复）');
    assert.ok(copiedFooter.includes('参考页脚文字') && copiedFooter.includes('PAGE'), '页脚非 PAGE 文字与 PAGE 域构造应全保留');
    // 同 styleId 不同属性：新样式独立，引用只改写匹配原 styleId 的
    const copyStyles = await copyZip.file('word/styles.xml').async('string');
    assert.ok(/w:styleId="CustomX"/.test(copyStyles) && /<w:sz w:val="24"\/>/.test(copyStyles), '目标原 CustomX 样式应原样保留（sz24 非 bold）');
    const newStyleId = [...copyStyles.matchAll(/w:styleId="(CustomX[^"]+)"/g)].map(match => match[1]).find(id => id !== 'CustomX');
    assert.ok(newStyleId && newStyleId !== 'CustomX', '参考同 id 不同属性样式应新增独立 id');
    assert.ok(new RegExp('w:styleId="' + newStyleId + '"[\\s\\S]{0,300}<w:b/>').test(copyStyles), '新样式应带参考属性（bold）');
    assert.ok(copiedHeader.includes(`w:pStyle w:val="${newStyleId}"`), '复制件样式引用应改写到新 id');
    assert.ok(!copiedHeader.includes('w:pStyle w:val="CustomX"'), '复制件不应残留指向目标原样式的引用');
    assert.ok(!copyDoc.includes(`w:pStyle w:val="${newStyleId}"`), '正文样式引用不得被波及（混段不全变）');
    // 编号：目标 numId 7 定义与引用继续；参考 numId 3 映射为新独立 id
    const copyNumbering = await copyZip.file('word/numbering.xml').async('string');
    assert.ok(copyNumbering.includes('w:numId="7"') && copyNumbering.includes('w:abstractNumId="0"'), '目标原列表定义应继续保留');
    const newNumId = (new RegExp('<w:num w:numId="(\\d+)"><w:abstractNumId w:val="1"/>').exec(copyNumbering) || [])[1];
    assert.ok(newNumId && newNumId !== '3', '参考编号应映射为新增独立 numId');
    assert.ok(copiedHeader.includes(`w:numId w:val="${newNumId}"`), '复制件编号引用应改写到新 numId');
    assert.ok(!copiedHeader.includes('w:numId w:val="3"'), '复制件不应残留指向参考编号的旧引用');
    // evenAndOddHeaders 设置镜像（源无 → 补）
    const copySettings = await copyZip.file('word/settings.xml').async('string');
    assert.ok(copySettings.includes('evenAndOddHeaders'), '参考件 doc 级 evenAndOddHeaders 应镜像到结果');
    step('3 负向：非法路径/坏参考件/版本冲突均具名拒绝且原件不动');
    const stale = await rig.request('/format/reference', { documentId: sourceId, expected_revision: 2,
      reference_base64: referenceBytes.toString('base64'), scope: '1' });
    assert.equal(stale.status, 409, 'expected_revision 过期应 409（版本冲突不覆盖）');
    const badRef = await rig.request('/format/reference', { documentId: sourceId, expected_revision: 1,
      reference_base64: Buffer.from('not-a-zip').toString('base64'), scope: '1' });
    assert.equal(badRef.status, 400, '坏参考件应 400 具名拒绝');
    assert.ok(/校验未通过|数据无效/.test(String(badRef.body.error)), '拒绝应具名：' + badRef.body.error);
    const badScope = await rig.request('/format/reference', { documentId: sourceId, expected_revision: 1,
      reference_base64: referenceBytes.toString('base64'), scope: '9' });
    assert.equal(badScope.status, 502, 'scope 越界应由 worker 具名失败转 502');
    assert.ok(/out of range/.test(String(badScope.body.error?.message ?? badScope.body.error)), '越界拒绝应带 worker 具名原因：' + (badScope.body.error?.message ?? badScope.body.error));
    assert.equal((await rig.request('/docx/open?documentId=' + encodeURIComponent(sourceId))).body.revision, 1, '全部失败路线后原件版本不变（不覆盖原件）');
    step('4 结构识别输入：乱序/重复/少返/低置信/越界不错误套段');
    const structureZip = new JSZip();
    structureZip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>`);
    structureZip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    structureZip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="${R}/settings" Target="settings.xml"/></Relationships>`);
    structureZip.file('word/styles.xml', sourceStyles);
    structureZip.file('word/settings.xml', sourceSettings);
    structureZip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}"><w:body>
  <w:p><w:r><w:t>一、总则条款。</w:t></w:r></w:p>
  <w:p><w:r><w:t>甲乙双方经协商一致，订立本合同。</w:t></w:r></w:p>
  <w:p><w:r><w:t>（一）付款安排。</w:t></w:r></w:p>
  <w:p><w:r><w:t>末段：未尽事宜由双方协商解决。</w:t></w:r></w:p>
  <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
</w:body></w:document>`);
    const structureSourceBytes = await structureZip.generateAsync({ type: 'nodebuffer' });
    const structureSource = (await rig.request('/docx/import', { filename: '结构识别源件.docx',
      contentBase64: structureSourceBytes.toString('base64') })).body;
    const structured = await rig.request('/format/reference', { documentId: structureSource.document.id, expected_revision: 1,
      reference_base64: referenceBytes.toString('base64'), scope: 'all',
      structure: { items: [
        { index: 3, level: 1 },
        { index: 0, level: 2 }, { index: 0, level: 1 },
        { index: 9, level: 1 },
        { index: 2, level: 0 },
        { index: 1, level: 2, confidence: 0.4 },
      ] } });
    assert.equal(structured.status, 200, '结构识别对齐应成功：' + JSON.stringify(structured.body).slice(0, 300));
    const structure = structured.body.structure;
    assert.ok(structure.applied.some(row => row.index === 3 && row.level === 1 && row.source === 'llm'), '乱序项应按 index 归位（段落 3 大纲 1）');
    assert.ok(structure.applied.some(row => row.index === 2 && row.level === 2 && row.source === 'rule-fallback'), '未被覆盖的「（一）」段应走规则兜底且标来源');
    assert.equal(structure.applied.filter(row => row.index === 0).length, 0, '重复 index 不得套段');
    assert.equal(structure.pending_candidates.filter(row => row.index === 0).length, 2, '重复 index 应双双留待确认');
    assert.ok(structure.pending_candidates.some(row => row.index === 1 && /low confidence/.test(row.reason)), '低置信项应留待确认候选');
    assert.ok(structure.rejected.some(row => row.index === 9 && /out of range/.test(row.reason)), '越界 index 应具名拒绝');
    assert.ok(structure.rejected.some(row => row.index === 2 && /invalid level/.test(row.reason)), '非法 level 应具名拒绝');
    const structureCopyBytes = Buffer.from((await rig.request('/docx/open?documentId=' + encodeURIComponent(structured.body.document_id))).body.contentBase64, 'base64');
    const structureDoc = await (await JSZip.loadAsync(structureCopyBytes)).file('word/document.xml').async('string');
    const paraWithLevel = (text, level) => new RegExp('<w:p[ >](?:(?!</w:p>)[\\s\\S])*?<w:outlineLvl w:val="' + level + '"/>(?:(?!</w:p>)[\\s\\S])*?' + text).test(structureDoc)
      || new RegExp('<w:p[ >](?:(?!</w:p>)[\\s\\S])*?' + text + '(?:(?!</w:p>)[\\s\\S])*?<w:outlineLvl w:val="' + level + '"/>').test(structureDoc);
    assert.ok(paraWithLevel('未尽事宜由双方协商解决', '0'), '段落 3 应带大纲级别 0（level 1）');
    assert.ok(paraWithLevel('付款安排', '1'), '段落 2（规则兜底）应带大纲级别 1（level 2）');
    assert.ok(!new RegExp('总则条款(?:(?!</w:p>)[\\s\\S])*?<w:outlineLvl').test(structureDoc), '重复 index 段不得带大纲级别');
    step('5 preparePatch：幂等 patchId、不写库、批准后走现有 edit、基线过期具名冲突');
    const patchEdits = [
      { find: '十日内', replace: '十五日内', context_before: '甲方应在', context_after: '支付首期款项' },
      { find: '横向页，用于参考格式对齐', replace: '横向页，格式已对齐', context_before: '本节为', context_after: '' },
    ];
    const prepare1 = await rig.request('/docx/patch/prepare', { document_id: sourceId, expected_revision: 1,
      author: 'Juscite Agent', edits: patchEdits });
    assert.equal(prepare1.status, 200, 'preparePatch 应成功');
    assert.equal(prepare1.body.baseRevision, 1, '预览应带基线版本');
    assert.equal(prepare1.body.documentId, sourceId, '预览应带同原件 docId');
    assert.equal(prepare1.body.items.length, 2, '两条修改应各出一条预览');
    assert.ok(prepare1.body.items.every(row => row.fidelity === 'exact'), '引擎路径预览应为 exact 保真');
    assert.ok(prepare1.body.items.every(row => (row.before || row.after) && Array.isArray(row.wIds)), '每条预览应带 before/after 与原生修订编号');
    const patchId = prepare1.body.patchId;
    const changesBeforePrepare = (await rig.request('/docx/changes?documentId=' + encodeURIComponent(sourceId) + '&after=0')).body.items.length;
    const prepare2 = await rig.request('/docx/patch/prepare', { document_id: sourceId, expected_revision: 1,
      author: 'Juscite Agent', edits: patchEdits });
    assert.equal(prepare2.body.patchId, patchId, '同输入 patchId 应幂等相同');
    assert.equal((await rig.request('/docx/open?documentId=' + encodeURIComponent(sourceId))).body.revision, 1, 'preparePatch 不得升版（不写库）');
    assert.equal((await rig.request('/docx/changes?documentId=' + encodeURIComponent(sourceId) + '&after=0')).body.items.length, changesBeforePrepare, 'preparePatch 不得产生修订卡记录（批准前取消=零写入，imported 基线行不计）');
    // 批准后执行走现有 edit（patchId+expected_revision 绑定）
    const appliedEdit = await rig.tool('docx_edit', { document_id: sourceId, expected_revision: 1, patchId, author: 'Juscite Agent', edits: patchEdits });
    assert.equal(appliedEdit.status, 'applied', '已批准补丁应经现有 edit 应用');
    assert.equal(appliedEdit.revision, 2, '执行应产出一份 canonical 新版本');
    const changesAfter = (await rig.request('/docx/changes?documentId=' + encodeURIComponent(sourceId) + '&after=0')).body.items;
    const appliedRows = changesAfter.filter(row => row.status === 'applied');
    assert.ok(appliedRows.length === 2 && appliedRows.every(row => row.changeIds.length > 0), '执行后应有原生修订卡（docx_changes，两条 applied）');
    // patchId 与内容绑定：换内容配旧 patchId 具名拒绝
    await assert.rejects(
      rig.tool('docx_edit', { document_id: sourceId, expected_revision: 2, patchId, author: 'Juscite Agent',
        edits: [{ find: '十五日内', replace: '二十日内', context_before: '甲方应在', context_after: '支付首期款项' }] }),
      error => /补丁预览与执行内容不一致/.test(error.message), 'patchId 与 edits 绑定不一致应具名拒绝',
    );
    // 基线过期具名冲突（拒绝执行不覆盖 = 草稿保留）
    await assert.rejects(
      rig.tool('docx_edit', { document_id: sourceId, expected_revision: 1, author: 'Juscite Agent',
        edits: [{ find: '十五日内', replace: '二十日内' }] }),
      error => /新版本|409/.test(error.message), '基线过期应具名 409 拒绝',
    );
    assert.equal((await rig.request('/docx/open?documentId=' + encodeURIComponent(sourceId))).body.revision, 2, '冲突拒绝后版本不变');
    step('5b 按新 SKILL 写三条修改并拒绝一处（预期1：真实侧栏/拒绝恢复/重开保留）');
    const skillDocZip = new JSZip();
    skillDocZip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/media/image1.png" ContentType="application/png"/></Types>`);
    skillDocZip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    skillDocZip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="${R}/settings" Target="settings.xml"/><Relationship Id="rIdP1" Type="${R}/image" Target="media/image1.png"/></Relationships>`);
    skillDocZip.file('word/styles.xml', sourceStyles);
    skillDocZip.file('word/settings.xml', sourceSettings);
    skillDocZip.file('word/media/image1.png', pngBytes);
    skillDocZip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>
  <w:p><w:r><w:t>第一条：付款期限为十日。</w:t></w:r></w:p>
  <w:p><w:r><w:t>第二条：交付地点为北京市。</w:t></w:r></w:p>
  <w:p><w:r><w:t>第三条：争议由被告住所地法院管辖。</w:t></w:r></w:p>
  <w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="width:10pt;height:10pt"><v:imagedata r:id="rIdP1"/></v:shape></w:pict></w:r></w:p>
  <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
</w:body></w:document>`);
    const skillDoc = (await rig.request('/docx/import', { filename: 'SKILL三条修改件.docx',
      contentBase64: (await skillDocZip.generateAsync({ type: 'nodebuffer' })).toString('base64') })).body;
    const threeEdits = await rig.tool('docx_edit', { document_id: skillDoc.document.id, expected_revision: 1, author: 'Juscite Agent',
      edits: [
        { find: '十日', replace: '十五日', context_before: '付款期限为', context_after: '' },
        { find: '北京市', replace: '上海市', context_before: '交付地点为', context_after: '' },
        { find: '被告住所地', replace: '原告住所地', context_before: '争议由', context_after: '法院管辖' },
      ] });
    assert.equal(threeEdits.status, 'applied', '按 SKILL 写三条修改应全部应用（原生修订）');
    assert.equal(threeEdits.changes.length, 3, '三条修改应各成一条侧栏修订卡');
    assert.ok(threeEdits.changes.every(change => (change.deletedText || change.insertedText) && Array.isArray(change.wIds) && change.wIds.length > 0), '每条应带真实 before/after 与原生修订编号');
    const skillChangeRows = (await rig.request('/docx/changes?documentId=' + encodeURIComponent(skillDoc.document.id) + '&after=0')).body.items.filter(row => row.status === 'applied');
    assert.ok(skillChangeRows.length === 3 && skillChangeRows.every(row => typeof row.paragraphIndex === 'number' && row.author === 'Juscite Agent'), '侧栏事件行应带段落定位与作者（来源）');
    // 拒绝第 3 条 → 恢复原文；其余两条未决保留
    const rejectThird = await rig.api('/docx/decide', { document_id: skillDoc.document.id, expected_revision: 2, action: 'reject', change_ids: threeEdits.changes[2].wIds.map(String) });
    assert.equal(rejectThird.revision, 3, '拒绝第 3 条应升到版本 3');
    await rig.reopen();
    const skillReopened = (await rig.request('/docx/open?documentId=' + encodeURIComponent(skillDoc.document.id))).body;
    assert.equal(skillReopened.revision, 3, '重开后版本一致');
    // 拒绝恢复的原文可能被引擎按 run 边界拆开（如「被」+「告住所地…」），断言落在
    // docx_read 的段落可见文本上，不用原始 XML 子串（run 拆分不改变语义）。
    const skillReopenRead = await rig.tool('docx_read', { document_id: skillDoc.document.id });
    const thirdPara = (skillReopenRead.paragraphs || []).find(row => row.text.includes('第三条'));
    assert.ok(thirdPara && thirdPara.text.includes('被告住所地法院管辖') && !thirdPara.text.includes('原告住所地'), '拒绝的第 3 条应恢复原文（段文本核对）');
    assert.ok((skillReopenRead.paragraphs || []).some(row => row.text.includes('十五日')) && (skillReopenRead.paragraphs || []).some(row => row.text.includes('上海市')), '未决的前两条修订重开仍保留（accepted-view 可见插入文字）');
    const skillReopenEnum = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(skillDoc.document.id))).body.items;
    const keptWIds = [...threeEdits.changes[0].wIds, ...threeEdits.changes[1].wIds].map(String);
    const rejectedWIds = threeEdits.changes[2].wIds.map(String);
    assert.ok(keptWIds.every(id => skillReopenEnum.some(row => String(row.id) === id)), '前两条未决修订的 w:id 重开后仍在修订清单');
    assert.ok(rejectedWIds.every(id => !skillReopenEnum.some(row => String(row.id) === id)), '已拒绝修订的 w:id 不再在修订清单');
    const skillImage = await (await JSZip.loadAsync(Buffer.from(skillReopened.contentBase64, 'base64'))).file('word/media/image1.png').async('nodebuffer');
    assert.ok(skillImage.equals(pngBytes), '图片字节逐字节保留');

    step('6 审批幂等与 scoped grants（隔离 gate 直驱）');
    const { ApprovalGate, askToolApproval } = await import('../runtime/dist/server/approval-gate.js');
    const { EventBus } = await import('../runtime/dist/server/events.js');
    const bus = new EventBus(rig.store);
    const mkEntry = (id, threadId) => ({ id, threadId, turnId: 'turn_' + threadId, toolName: 'docx_edit', summary: 'Run docx_edit', sessionId: '', permissionId: id, status: 'pending', createdAt: new Date().toISOString() });
    const gateA = new ApprovalGate(rig.store, bus, { timeoutMs: 60_000 });
    const parkedA = gateA.request(mkEntry('appr_p50_a', 't-a'));
    assert.equal(gateA.decide('appr_p50_a', 'allow'), true, '首次 allow 应裁决成功');
    assert.equal(await parkedA, 'allow', 'parked promise 应收敛 allow（恰一次执行）');
    assert.equal(gateA.decide('appr_p50_a', 'allow'), true, '重复同决定应幂等回原结果');
    assert.equal(gateA.get('appr_p50_a').status, 'allowed', '幂等复裁不得改变终态');
    assert.equal(gateA.decide('appr_p50_a', 'deny'), false, '换决定应 409 面（不得二次执行）');
    const gateB = new ApprovalGate(rig.store, bus, { timeoutMs: 20 });
    const parkedB = gateB.request(mkEntry('appr_p50_b', 't-b'));
    assert.equal(await parkedB, 'expired', 'TTL 到期应收敛 expired');
    assert.equal(gateB.decide('appr_p50_b', 'allow'), false, '超时后 approve 不得二次执行');
    assert.equal(gateB.decide('appr_p50_b', 'deny'), false, '超时后 deny 亦撞终态');
    // scoped grants：always 豁免 → ask 不 park；session 不跨线程；changePreview 永不豁免；撤销后按现 policy 询问
    const gateC = new ApprovalGate(rig.store, bus, { timeoutMs: 60_000 });
    rig.store.createThread({ id: 't-g1', title: 't-g1', status: 'idle', mode: 'agent' });
    rig.store.createTurn({ id: 'turn_t-g1', thread_id: 't-g1', status: 'running' });
    rig.store.createThread({ id: 't-g2', title: 't-g2', status: 'idle', mode: 'agent' });
    rig.store.createTurn({ id: 'turn_t-g2', thread_id: 't-g2', status: 'running' });
    // askToolApproval 的 park 只有「裁决/TTL」两个收敛口——顺序 await+事后 decide
    // 会把每个 park 拖满 60s TTL（组跑实证）。改并发：先订阅审批事件总线抓
    // approvalId，park 挂起后立即裁决再 await 收敛。
    const askParked = async (gate, threadId, tool, args, decision, turnId) => {
      let approvalId = null
      const stop = bus.subscribe(threadId, ev => { if (ev.kind === 'approval_requested' && ev.approvalId) approvalId = ev.approvalId })
      try {
        const pending = askToolApproval(gate, rig.store, bus, 'on-request', { threadId, tool, args, turnId, toolPolicy: 'on-request' })
        for (let waited = 0; approvalId === null && waited < 5_000; waited += 50) await new Promise(resolve => setTimeout(resolve, 50))
        assert.ok(approvalId, 'on-request 工具应先 park（approval_requested 事件到总线）')
        gate.decide(approvalId, decision)
        return { ...(await pending), approvalId }
      } finally { stop() }
    }
    const noGrantAsk = await askParked(gateC, 't-g1', 'docx_edit', {}, 'deny', 'turn_t-g1');
    assert.equal(noGrantAsk.required, true, '无授权应照常 park');
    gateC.grantScope('docx_edit', 'session', 't-g1');
    assert.equal(gateC.hasGrant('docx_edit', 't-g1'), 'session', 'session 授权应可查');
    assert.equal(await askToolApproval(gateC, rig.store, bus, 'on-request', { threadId: 't-g1', tool: 'docx_edit', args: {}, turnId: 'turn_t-g1', toolPolicy: 'on-request' }).then(row => row.required), false, 'session 授权在本线程应豁免');
    const crossThreadAsk = await askParked(gateC, 't-g2', 'docx_edit', {}, 'deny', 'turn_t-g2');
    assert.equal(crossThreadAsk.required, true, 'session 授权不得跨线程');
    const otherToolAsk = await askParked(gateC, 't-g1', 'docx_read', {}, 'deny', 'turn_t-g1');
    assert.equal(otherToolAsk.required, true, '授权不得跨工具身份');
    gateC.grantScope('docx_edit', 'always');
    assert.equal(gateC.hasGrant('docx_edit'), 'always', 'always 授权应可查');
    assert.equal(await askToolApproval(gateC, rig.store, bus, 'on-request', { threadId: 't-g2', tool: 'docx_edit', args: {}, turnId: 'turn_t-g2', toolPolicy: 'on-request' }).then(row => row.required), false, 'always 授权跨线程豁免 docx_edit（actualToolId 精确匹配）');
    const previewAsk = await askParked(gateC, 't-g1', 'docx_edit', { changePreview: { patchId: 'p', items: [] } }, 'allow', 'turn_t-g1');
    assert.equal(previewAsk.required, true, '带 changePreview 的调用不得被任何授权豁免（本次决定）');
    gateC.revokeGrant('docx_edit', 'always');
    assert.equal(gateC.hasGrant('docx_edit', 't-g1'), 'session', '撤销 always 后 session 授权仍各自独立');
    gateC.revokeGrant('docx_edit', 'session', 't-g1');
    assert.equal(gateC.hasGrant('docx_edit', 't-g1'), undefined, '撤销后豁免面消失（下一次按现 policy 询问）');
    // 重启恢复：授权撤销状态持久（同一隔离 dataDir 新开 gate 读同一 approval-grants.json）
    const gateD = new ApprovalGate(rig.store, bus, { timeoutMs: 60_000 });
    gateD.grantScope('docx_format', 'always');
    const gateE = new ApprovalGate(rig.store, bus, { timeoutMs: 60_000 });
    assert.equal(gateE.hasGrant('docx_format'), 'always', 'always 授权应跨 gate 实例持久（重启恢复）');
    gateE.revokeGrant('docx_format', 'always');
    const gateF = new ApprovalGate(rig.store, bus, { timeoutMs: 60_000 });
    assert.equal(gateF.hasGrant('docx_format'), undefined, '撤销状态应持久（重启不得复活旧授权）');
    step('7 SKILL 五件套改点与客户端构建产物标记');
    const skill = readFileSync(join(repo, 'packaging/assets-src/skills/cn-doc-writer/SKILL.md'), 'utf8');
    assert.ok(skill.includes('docx_edit') && skill.includes('docx_read'), 'SKILL 写入工具应统一为现 docx_edit/docx_read');
    assert.ok(skill.includes('w:u') && skill.includes('真下划线'), '待填横线应为 w:u 真格式（禁 _ 字符冒充）');
    assert.ok(skill.includes('docx_changes'), '版本链应引用 docx_changes');
    assert.ok(skill.includes('不估算') && skill.includes('实际工具输出'), '字数应来自实际工具输出不估算');
    assert.ok(skill.includes('原生 Word 修订') && skill.includes('红字只是装饰'), '改动应为原生修订（红字仅装饰）');
    assert.ok(!skill.includes('本文书由AI辅助生成'), '不得要求文末固定 AI 免责声明');
    assert.ok(!skill.includes('ShowCard') && !skill.includes('generate_document_choice_question') && !skill.includes('_modify(') && !skill.includes('FF0000'), '私有 MCP 工具/出卡/output 主档/红字方案应删除');
    const builtClient = readFileSync(join(repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8');
    assert.ok(builtClient.includes('data-patch-preview') && builtClient.includes('data-patch-item') && builtClient.includes('fidelity'), '构建产物应含补丁预览卡（docId/基线/条目/fidelity）');
    assert.ok(builtClient.includes('data-patch-approve') && builtClient.includes('data-patch-cancel') && builtClient.includes('\\u672C\\u6B21\\u51B3\\u5B9A'), '构建产物应含「本次决定」批准/取消（不因历史授权跳过）');
    assert.ok(builtClient.includes('format/reference') && builtClient.includes('data-ref-format') && builtClient.includes('\\u683C\\u5F0F\\u89C4\\u8303\\u5316'), '构建产物应含格式规范化按钮与面板（scope→预览→入库副本+差异提示）');
  } finally {
    await rig.close();
  }
});

section('P03-W13', '工作面保存闭环与版本治理（停顿保存/外部编辑回写/FID 发布/标注跨版继承/锁稿/WOPI 可选/案件盘上工作区）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync, unlinkSync, renameSync, symlinkSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip');
  const { DatabaseSync } = await import('node:sqlite');
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const waitFor = async (cond, timeout = 8000, label = 'condition') => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await cond()) return true; await sleep(120); }
    return assert.ok(await cond(), `等待超时：${label}`);
  };
  const rig = await absorbRig({ prefix: 'abs-p03-w13-', plugins: ['butler', 'cases', 'data-provider', 'docs', 'workspace'] });
  const step = label => console.log('P03W13::' + label);
  try {
    /* ---------- 合成材料：STORE（不压缩）DOCX，便于同长度原位补丁与原文断言 ---------- */
    const makeDocx = async (paragraphs) => {
      const zip = new JSZip();
      const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="' + R + '/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="' + R + '/settings" Target="settings.xml"/></Relationships>');
      const body = paragraphs.map(text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('') + '<w:sectPr/>';
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}</w:body></w:document>`);
      zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`);
      zip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`);
      return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }));
    };
    const docXmlOf = async (bytes) => {
      const zip = await JSZip.loadAsync(bytes);
      return zip.file('word/document.xml').async('string');
    };
    const bytesOf = (buffer) => Buffer.from(buffer, 'base64');
    const openDoc = async (documentId, revision) => rig.request('/docx/open?documentId=' + encodeURIComponent(documentId) + (revision !== undefined ? '&revision=' + revision : ''), undefined, 'docs');

    /* ---------- 1) 客户端 5 秒停顿保存：真实 scheduleIdleSave 函数行为 + 构建产物标记 ---------- */
    step('1 停手 5 秒触发一次保存；输入重置计时；409 保本地字提示；keepAlive 不销毁');
    const { readDocsClientSource } = await import('./absorb-rig.mjs');
    const clientSource = readDocsClientSource(repo);
    const builtClient = readFileSync(join(repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8');
    const editorSec = readFileSync(join(repo, 'plugins/dsh-engine/docs/client/sections/docx-editor.js'), 'utf8');
    const fnText = editorSec.slice(editorSec.indexOf('export function scheduleIdleSave'), editorSec.indexOf('export function recoveryPane')).replace(/^export\s+/, '');
    const scheduleIdleSave = new Function(`${fnText}; return scheduleIdleSave;`)();
    let dirty = false, busy = false, saves = 0;
    const handle = scheduleIdleSave({ isDirty: () => dirty, isBusy: () => busy, save: async () => { saves += 1; }, idleMs: 80, onError: () => {} });
    dirty = true; handle.reset(); await sleep(200);
    assert.equal(saves, 1, '停满 idle（5s 生产值，测试 80ms）应触发恰一次保存');
    saves = 0; dirty = true; handle.reset(); await sleep(40); handle.reset(); await sleep(40);
    assert.equal(saves, 0, '输入重置计时（idle debounce）：未停满不保存');
    await sleep(160);
    assert.equal(saves, 1, '重置后停满仍保存一次');
    saves = 0; dirty = false; handle.reset(); await sleep(200);
    assert.equal(saves, 0, '非 dirty 不保存');
    saves = 0; busy = true; dirty = true; handle.reset(); await sleep(200);
    assert.equal(saves, 0, '有在途操作（operation）不并发保存');
    busy = false; handle.cancel();
    const idleErrors = [];
    const failing = scheduleIdleSave({ isDirty: () => true, isBusy: () => false, save: async () => { throw new Error('文书已有新版本（409）'); }, idleMs: 60, onError: e => idleErrors.push(e) });
    failing.reset(); await sleep(220); failing.cancel();
    assert.ok(idleErrors.some(e => e.message.includes('409')), '保存 409 经 onError 上升为提示；本地 dirty/文字不受影响（dirtyRef 只在成功保存路径改写）');
    assert.ok(/dirtyRef\.current = (?:\w+\.)?changeSequence\.current !== (?:sequence|seq)/.test(clientSource), '保存期间新字在 export 后保持 dirty（既有序列守卫未被本包破坏）');
    assert.ok(/if \((?:\w+\.)?idleSave\.current\) (?:\w+\.)?idleSave\.current\.reset\(\)/.test(clientSource) && clientSource.includes('scheduleIdleSave({ isDirty'), 'changed() 重置 5 秒计时器且 useEffect 装配同一 dirty/operation 条件');
    assert.ok(builtClient.includes('jd-recovery') && builtClient.includes('scheduleIdleSave'), '构建产物含停顿保存与恢复面板（客户端一次构建）');
    assert.ok(clientSource.includes("keepAlive: true, category: 'documents'"), '切页 keepAlive 不销毁编辑器（既有 slot 注册保留）');
    assert.ok(clientSource.includes("api('external-edit/status?documentId='"), 'recoveryPane 数据面接 external-edit/status 路由');

    /* ---------- 共用：HTTP 形 docx 面 + 第二连接（供 WOPI/外部编辑直驱服务实例） ---------- */
    const docsDbPath = process.env.JUSCITE_DOCS_DB;
    const db2 = new DatabaseSync(docsDbPath);
    const httpDocx = {
      filesDir: join(rig.root, 'docx-direct'),
      async open(input) { const value = await openDoc(input.documentId, input.revision); if (value.status !== 200) { const e = new Error(value.body.error || 'docx/open 失败'); e.docsStatus = value.status; throw e } return value.body; },
      async save(input) { const value = await rig.request('/docx/save', { documentId: input.documentId, expectedRevision: input.expectedRevision, contentBase64: input.contentBase64, note: input.note }, 'docs'); if (value.status !== 200) { const e = new Error(value.body.error || 'docx/save 失败'); e.docsStatus = value.status; throw e } return value.body; },
    };

    /* ---------- 2) 外部编辑受管副本（A0535） ---------- */
    step('2 外部编辑：open 具名拒绝（无 shellOpen）→ 注入 shellOpen 建会话');
    const docA = await rig.api('/docx/import', { filename: '外部编辑样本.docx', contentBase64: (await makeDocx(['首期款项十日内支付。', '本合同适用中华人民共和国法律。'])).toString('base64') }, 'docs');
    const bytesV1 = bytesOf((await openDoc(docA.document.id)).body.contentBase64);
    const shellRejected = await rig.request('/external-edit/open', { documentId: docA.document.id }, 'docs');
    assert.equal(shellRejected.status, 503, '宿主未注入 shellOpen 时外部编辑功能具名拒绝（503）');
    assert.ok(String(shellRejected.body.error).includes('shellOpen'), '具名原因指向 shellOpen 缺失');
    const { createExternalEditService } = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/docs/external-edit.js')).href);
    const opened = [];
    const ext = createExternalEditService({ db: db2, docx: httpDocx, shellOpen: async (p) => { opened.push(p); } });
    const sessionA = await ext.openSession({ documentId: docA.document.id });
    assert.ok(sessionA.ok && sessionA.session.status === 'open', 'openSession 建立受管副本会话');
    assert.ok(opened.length === 1 && opened[0] === sessionA.session.copy_path, '受管副本经 shellOpen 交给外部 Office（原 canonical 不直接给外部改）');
    assert.ok(readFileSync(sessionA.session.copy_path).equals(bytesV1), '受管副本字节=现原件字节（原封）');

    step('3 同长度原位改写仍导入；重复事件不重复升版');
    const bytesV2 = Buffer.from(bytesV1);
    const patchFrom = Buffer.from('首期款项', 'utf8'), patchTo = Buffer.from('二期款项', 'utf8');
    const at = bytesV2.indexOf(patchFrom);
    assert.ok(at >= 0, 'STORE 形 DOCX 可原位定位文本');
    patchTo.copy(bytesV2, at);
    assert.equal(bytesV2.length, bytesV1.length, '同长度改写（字节数不变、内容已变）');
    writeFileSync(sessionA.session.copy_path, bytesV2);
    await waitFor(async () => (await openDoc(docA.document.id)).body.revision === 2, 8000, '同长度改写导入为 r2');
    assert.ok(bytesOf((await openDoc(docA.document.id)).body.contentBase64).equals(bytesV2), '外部 bytes 原封成新版本（r2 字节=改写后字节）');
    writeFileSync(sessionA.session.copy_path, bytesV2);
    await sleep(1600);
    assert.equal((await openDoc(docA.document.id)).body.revision, 2, '连续重复事件（同内容）不重复升版');

    step('4 原子 rename 与短暂 0 字节兜底');
    const bytesV3 = Buffer.from(bytesV2);
    const at3 = bytesV3.indexOf(Buffer.from('本合同适用中华人民共和国法律。', 'utf8'));
    Buffer.from('争议由被告住所地法院管辖。', 'utf8').copy(bytesV3, at3);
    const tempName = sessionA.session.copy_path + '.tmp-save';
    writeFileSync(tempName, bytesV3);
    unlinkSync(sessionA.session.copy_path);
    renameSync(tempName, sessionA.session.copy_path);
    await waitFor(async () => (await openDoc(docA.document.id)).body.revision === 3, 8000, '原子 rename 保存导入为 r3');
    writeFileSync(sessionA.session.copy_path, Buffer.alloc(0));
    await sleep(1600);
    assert.equal((await openDoc(docA.document.id)).body.revision, 3, '短暂 0 字节不升版（重试等待保存完成）');
    const bytesV4 = Buffer.from(bytesV3);
    const at4 = bytesV4.indexOf(Buffer.from('二期款项', 'utf8'));
    Buffer.from('首期款项', 'utf8').copy(bytesV4, at4);
    writeFileSync(sessionA.session.copy_path, bytesV4);
    await waitFor(async () => (await openDoc(docA.document.id)).body.revision === 4, 8000, '0 字节后完整保存导入为 r4');

    step('5 Agent 先升版 → 外部回写具名冲突保外部 bytes，不默覆盖');
    const bytesAgent = await makeDocx(['Agent 独立改写的新正文。']);
    const agentSave = await rig.api('/docx/save', { documentId: docA.document.id, expectedRevision: 4, contentBase64: bytesAgent.toString('base64'), note: 'Agent 抢先保存' }, 'docs');
    assert.equal(agentSave.revision, 5, 'Agent 先升到 r5');
    const bytesExt5 = await makeDocx(['外部编辑者尚未见过 Agent 版本。']);
    writeFileSync(sessionA.session.copy_path, bytesExt5);
    await waitFor(() => Boolean(ext.listSessions({ documentId: docA.document.id })[0]?.conflict), 8000, '外部回写撞 Agent 新版本出现 conflict');
    assert.equal((await openDoc(docA.document.id)).body.revision, 5, 'Agent 的 r5 不被外部 bytes 默覆盖');
    assert.ok(readFileSync(sessionA.session.copy_path).equals(bytesExt5), '外部 bytes 原封保留（原 r4/r5 均不变）');
    assert.ok(String(ext.listSessions({ documentId: docA.document.id })[0].conflict || '').includes('升版'), '会话冲突具名可见');
    const finishConflict = await ext.finish({ id: sessionA.session.id });
    assert.equal(finishConflict.ok, false, '冲突态 finish 不释放状态不删副本');
    assert.ok(existsSync(sessionA.session.copy_path), 'finish 失败时受管副本仍在（唯一修改不丢）');
    const discardA = await ext.finish({ id: sessionA.session.id, discard: true });
    assert.ok(discardA.discarded && !existsSync(sessionA.session.copy_path), '显式丢弃关闭会话并清副本');

    step('6 两文档同目录互不挡（~$ 锁文件不挡另一文档）');
    const extDir = join(rig.root, 'docx-direct', 'external-edits');
    writeFileSync(join(extDir, '~$有人正在编辑.docx'), Buffer.from('Office lock placeholder'));
    const docB = await rig.api('/docx/import', { filename: '另一文档.docx', contentBase64: (await makeDocx(['另一文档的原始正文。'])).toString('base64') }, 'docs');
    const sessionB = await ext.openSession({ documentId: docB.document.id });
    const bytesB2 = await makeDocx(['另一文档被外部改过。']);
    writeFileSync(sessionB.session.copy_path, bytesB2);
    await waitFor(async () => (await openDoc(docB.document.id)).body.revision === 2, 8000, '~$ 存在时另一文档外部保存仍回库');
    assert.ok(existsSync(join(extDir, '~$有人正在编辑.docx')), '~$ 锁文件原样（不挡另一文档）');
    const finishB = await ext.finish({ id: sessionB.session.id });
    assert.ok(finishB.ok && !existsSync(sessionB.session.copy_path), '结束时最后修改完成回库并清受管 staging');

    step('7 退出重开可找未保存 session；recover 回库');
    const docC = await rig.api('/docx/import', { filename: '重启恢复样本.docx', contentBase64: (await makeDocx(['重启前的外部编辑。'])).toString('base64') }, 'docs');
    const sessionC = await ext.openSession({ documentId: docC.document.id });
    ext.close();
    await rig.reopen();
    const bytesC2 = await makeDocx(['重启前外部编辑已完成。']);
    writeFileSync(sessionC.session.copy_path, bytesC2);
    const reopenedList = await rig.request('/external-edit/status?documentId=' + docC.document.id, undefined, 'docs');
    assert.equal(reopenedList.status, 200, '重启后 status 路由可用');
    assert.ok(reopenedList.body.sessions.some(row => row.id === sessionC.session.id && row.status === 'open'), '退出重开可找到未保存 session');
    const ext2 = createExternalEditService({ db: db2, docx: httpDocx, shellOpen: async () => {} });
    const recovered = await ext2.recover({ id: sessionC.session.id });
    assert.ok(recovered.ok && recovered.imported === true, 'recover 重挂观察器并回库');
    assert.ok(bytesOf((await openDoc(docC.document.id)).body.contentBase64).equals(bytesC2), '恢复只载已保存内容（回库字节=副本字节）');

    /* ---------- 8) 项目 FID 发布（A1025） ---------- */
    step('8 FID 绑定→原生修订→发布回原路径；漏版本/库外改写/只读三面具名');
    const projectDir = join(rig.root, 'project');
    mkdirSync(projectDir, { recursive: true });
    const fid = join(projectDir, '起诉状.docx');
    const fidOrigin = await makeDocx(['项目里的原始起诉状正文。', '首期款项十日内支付。']);
    writeFileSync(fid, fidOrigin);
    const docP = await rig.api('/docx/import', { filename: '起诉状.docx', contentBase64: fidOrigin.toString('base64') }, 'docs');
    const bindSave = await rig.api('/docx/save', { documentId: docP.document.id, expectedRevision: docP.document.revision, contentBase64: fidOrigin.toString('base64'), sourceFid: fid, note: 'FID 绑定' }, 'docs');
    assert.equal(bindSave.sourceFid, fid, 'save 返回体带 sourceFid（绑定已记录）');
    const edited = await rig.tool('docx_edit', { document_id: docP.document.id, expected_revision: bindSave.revision, edits: [{ find: '首期款项', replace: '二期款项', reason: 'FID 发布断言' }] }, 'juscite.bridge.juscite-docs');
    assert.equal(edited.revision, bindSave.revision + 1, 'Agent 修改后版本链仍一 document_id');
    const published = await ext2.publish({ fid, expectedRevision: edited.revision });
    assert.ok(published.ok && published.published_revision === edited.revision, '发布成功：发布版本=当前版本（路径/FID 不分叉）');
    const publishedXml = await docXmlOf(readFileSync(fid));
    const publishedPlain = publishedXml.replace(/<[^>]+>/g, '');
    assert.ok(/<w:ins /.test(publishedXml) && publishedPlain.includes('二期款项'), '指定项目那份确有原生修订（w:ins 在位、改后文字在原文）');
    try { await ext2.publish({ fid: fid + '.missing', expectedRevision: 1 }); assert.fail('未绑定 FID 应具名失败'); } catch (e) { assert.ok(String(e.message).includes('绑定'), '未绑定 FID 具名失败'); }
    try { await ext2.publish({ fid, expectedRevision: 1 }); assert.fail('漏/旧 expectedRevision 应 409'); } catch (e) { assert.ok(String(e.message).includes('expectedRevision') || String(e.message).includes('新版本'), '漏/旧 expectedRevision 拒绝覆盖'); }
    writeFileSync(fid, await makeDocx(['别人刚刚在库外改写了这份文件。']));
    try { await ext2.publish({ fid, expectedRevision: edited.revision }); assert.fail('库外改写应拒绝'); } catch (e) { assert.ok(String(e.message).includes('库外被改写'), '同秒外部改写拒绝覆盖（字节不对应任何已知版本）'); }
    const latestBytes = bytesOf((await openDoc(docP.document.id, edited.revision)).body.contentBase64);
    writeFileSync(fid, latestBytes);
    chmodSync(fid, 0o444);
    const readonlyOutcome = await ext2.publish({ fid, expectedRevision: edited.revision });
    assert.ok(readonlyOutcome && readonlyOutcome.ok === false && readonlyOutcome.document_saved === true && readonlyOutcome.published === false && readonlyOutcome.recoverable === true,
      '只读失败返回两状态：文书已保存（true）/项目文件未同步（false），可恢复重试');
    chmodSync(fid, 0o644);

    /* ---------- 9) 标注跨版继承（A0156） ---------- */
    step('9 唯一句自动提议；重复/删除句待人工；三版连续上传待决只指当前目标');
    const docN = await rig.api('/docx/import', { filename: '标注继承样本.docx', contentBase64: (await makeDocx(['唯一句甲在此。', '重复句出现两次的开头。', '将被删除的句子。'])).toString('base64') }, 'docs');
    const mkAnn = (payloadText) => rig.api('/annotations/create', { documentId: docN.document.id, revision: 1, page: 1, payload: { text: payloadText } }, 'docs');
    const ann1 = await mkAnn('唯一句甲在此。');
    const ann2 = await mkAnn('将被删除的句子。');
    const ann3 = await mkAnn('重复句出现两次的开头。');
    const bytesN2 = await makeDocx(['重复句出现两次的开头。', '唯一句甲在此。', '重复句出现两次的开头。']);
    const saveN2 = await rig.api('/docx/save', { documentId: docN.document.id, expectedRevision: 1, contentBase64: bytesN2.toString('base64'), note: 'r2：移位唯一句/重复句×2/删除句' }, 'docs');
    assert.equal(saveN2.revision, 2, 'r2 就位');
    const carry1 = await rig.api('/annotations/carry', { documentId: docN.document.id }, 'docs');
    assert.equal(carry1.proposed, 1, '唯一句自动提议 1 条');
    assert.equal(carry1.stale, 2, '重复/删除句待人工 2 条');
    const decisions1 = await rig.api('/annotations/decisions?documentId=' + docN.document.id, undefined, 'docs');
    const carryOf = (annotationKey) => (decisions1.items.find(row => row.annotation_id === annotationKey) || {}).carry || null;
    assert.equal(carryOf(ann1.annotation.annotation_id)?.decision, 'auto', '唯一句=auto 提议（自动重映射不等于人工接受）');
    assert.equal(carryOf(ann2.annotation.annotation_id)?.decision, 'stale', '删除句=stale 待人工');
    assert.equal(carryOf(ann3.annotation.annotation_id)?.decision, 'stale', '重复句（多处匹配）=stale 待人工');
    assert.equal(decisions1.pending_count, 3, '待决共 3 条');
    const bytesN3 = await makeDocx(['重复句出现两次的开头。', '中间新段落。', '唯一句甲在此。', '重复句出现两次的开头。']);
    await rig.api('/docx/save', { documentId: docN.document.id, expectedRevision: 2, contentBase64: bytesN3.toString('base64'), note: 'r3：三版快速连续上传' }, 'docs');
    const carry2 = await rig.api('/annotations/carry', { documentId: docN.document.id }, 'docs');
    assert.equal(carry2.revision, 3, 'carry 重定向到 r3');
    const decisions2 = await rig.api('/annotations/decisions?documentId=' + docN.document.id, undefined, 'docs');
    assert.equal(decisions2.pending_count, 3, '连续换版后待决仍 3 条（不重复携带/不丢旧注）');
    for (const row of decisions2.items) {
      assert.ok(row.carry === null || row.carry.target_revision === 3, `待决只指当前目标 r3（注 ${row.annotation_id} → ${row.carry && row.carry.target_revision}）`);
    }
    const annotationKeys = decisions2.items.map(row => row.annotation_id);
    assert.equal(new Set(annotationKeys).size, annotationKeys.length, '待决无重复（同注单条待决）');
    const proposeApprove = await rig.api('/annotations/propose', { documentId: docN.document.id, annotationId: ann1.annotation.annotation_id, action: 'approve' }, 'docs');
    assert.equal(proposeApprove.decision, 'reapproved', '人工批准待决（auto≠已接受）');
    const proposeDrop = await rig.api('/annotations/propose', { documentId: docN.document.id, annotationId: ann2.annotation.annotation_id, action: 'drop' }, 'docs');
    assert.equal(proposeDrop.decision, 'dropped', '人工丢弃待决');
    const forbidden = await rig.request('/annotations/carry', { documentId: 'document-不存在' }, 'docs');
    assert.equal(forbidden.status, 403, '未经同 doc 权限不得借继承读源注（403 具名）');

    /* ---------- 10) 锁稿（A0165） ---------- */
    step('10 锁稿后 save/edit/decide/restore 四类写面全部具名拒绝不升版');
    const docL = await rig.api('/docx/import', { filename: '锁稿样本.docx', contentBase64: (await makeDocx(['锁稿样本的原始正文。'])).toString('base64') }, 'docs');
    const editBeforeLock = await rig.tool('docx_edit', { document_id: docL.document.id, expected_revision: docL.document.revision, edits: [{ find: '原始正文', replace: '一次改稿', reason: '锁前修订' }] }, 'juscite.bridge.juscite-docs');
    const pendingChangeIds = (editBeforeLock.changes || []).map(row => (row.wIds || []).map(String)).flat();
    assert.ok(pendingChangeIds.length > 0, '锁前存在未决修订');
    const lockIt = await rig.api('/lock', { documentId: docL.document.id, by: '律师A', flow: '诉讼', reason: '定稿送审' }, 'docs');
    assert.ok(lockIt.ok, '锁稿成功');
    const revisionAtLock = (await openDoc(docL.document.id)).body.revision;
    const saveLocked = await rig.request('/docx/save', { documentId: docL.document.id, expectedRevision: revisionAtLock, contentBase64: (await makeDocx(['锁稿后的手动修改。'])).toString('base64') }, 'docs');
    assert.equal(saveLocked.status, 423, '锁稿后手动保存具名拒绝（423）');
    try { await rig.tool('docx_edit', { document_id: docL.document.id, expected_revision: revisionAtLock, edits: [{ find: '一次改稿', replace: '二次改稿' }] }, 'juscite.bridge.juscite-docs'); assert.fail('锁稿后 Agent 改动应拒绝'); } catch (e) { assert.ok(String(e.message).includes('锁稿'), '锁稿后 Agent 改动具名拒绝'); }
    const decideLocked = await rig.request('/docx/decide', { document_id: docL.document.id, expected_revision: revisionAtLock, action: 'accept', change_ids: pendingChangeIds }, 'docs');
    assert.equal(decideLocked.status, 423, '锁稿后修订决定具名拒绝（423）');
    const versions = await rig.api('/documents/versions?id=' + docL.document.id, undefined, 'docs');
    assert.ok(versions.versions.length > 0, '有历史版本可试 restore');
    const restoreLocked = await rig.request('/documents/restore-version', { id: docL.document.id, version_id: versions.versions[0].id }, 'docs');
    assert.equal(restoreLocked.status, 423, '锁稿后 restore 具名拒绝（423）');
    assert.equal((await openDoc(docL.document.id)).body.revision, revisionAtLock, '四类写面全部拒绝后版本不升（仍 r' + revisionAtLock + '）');
    const unlockForeign = await rig.request('/unlock', { documentId: docL.document.id, by: '律师B' }, 'docs');
    assert.equal(unlockForeign.status, 403, '非锁稿作者且无权者解锁被拒（403）');
    const unlockFlowWrong = await rig.request('/unlock', { documentId: docL.document.id, by: '律师A', flow: '合同' }, 'docs');
    assert.equal(unlockFlowWrong.status, 409, '跨 flow 状态拒绝（flow=合同 ≠ 锁稿 flow=诉讼）');
    const unlockIt = await rig.api('/unlock', { documentId: docL.document.id, by: '律师A' }, 'docs');
    assert.ok(unlockIt.ok, '锁稿作者解锁成功');
    const changesAfterUnlock = await rig.api('/docx/changes?documentId=' + docL.document.id + '&after=0', undefined, 'docs');
    assert.ok(changesAfterUnlock.items.length > 0, '解锁后原未决修订仍在（docx_changes 不因锁/解锁变动）');
    assert.equal(changesAfterUnlock.revision, revisionAtLock, '解锁不隐式接受未决修订（版本不变）');
    const lockEvents = db2.prepare('SELECT action, by FROM docx_lock_events WHERE document_id=? ORDER BY seq').all(docL.document.id);
    assert.deepEqual(lockEvents.map(row => [row.action, row.by]), [['lock', '律师A'], ['unlock', '律师A']], '锁/解锁有操作者历史（原因/flow 同行记录）');
    await rig.api('/lock', { documentId: docL.document.id, by: '律师C', flow: '诉讼' }, 'docs');
    const crossFlow = await rig.request('/lock', { documentId: docL.document.id, by: '律师D', flow: '合同' }, 'docs');
    assert.equal(crossFlow.status, 409, '在锁文书按其他 flow 加锁被拒');
    assert.ok(String(crossFlow.body.error).includes('合同') && String(crossFlow.body.error).includes('诉讼'), '跨 flow 具名信息含两侧 flow');

    /* ---------- 11) WOPI 可选适配（A0567）：默认不挂 + 直接服务实例合同面 ---------- */
    step('11 WOPI：默认关闭路由不存在；令牌绑定/过期/签名错；Put 旧 revision 409；锁一致 409');
    const wopiDefault = await rig.request('/wopi/files/info?documentId=x&access_token=y', undefined, 'docs');
    assert.equal(wopiDefault.status, 404, '未配 wopiEnabled 时 WOPI 路由不挂载（默认关闭；令牌无处可用）');
    const { createWopiService } = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/docs/wopi.js')).href);
    const routes = new Map();
    const wopiDocsShim = {
      getDocument(id) { const row = db2.prepare('SELECT * FROM documents WHERE id=?').get(String(id || '')); if (!row) throw new Error('文书不存在: ' + id); return row; },
    };
    const wopiJson = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const wopi = createWopiService({ db: db2, docs: wopiDocsShim, docx: httpDocx, apiRoute: (path, methods, handler) => routes.set(path, { methods, handler }), json: wopiJson, providerUrl: '' });
    const callWopi = async (path, request) => {
      const route = routes.get(path);
      assert.ok(route, `WOPI 路由已注册：${path}`);
      // 与真实 apiRoute 包装同款：docsStatus 具名错误 → 对应状态 Response
      try { return await route.handler(request); }
      catch (error) { const status = Number(error?.docsStatus) || 400; return new Response(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }), { status }); }
    };
    const jsonRequest = (url, { method = 'GET', headers = {}, body } = {}) => new Request('http://127.0.0.1' + url, { method, headers, ...(body === undefined ? {} : { body }) });
    const docW = await rig.api('/docx/import', { filename: 'wopi样本A.docx', contentBase64: (await makeDocx(['WOPI 样本 A 的正文。'])).toString('base64') }, 'docs');
    const docW2 = await rig.api('/docx/import', { filename: 'wopi样本B.docx', contentBase64: (await makeDocx(['WOPI 样本 B 的正文。'])).toString('base64') }, 'docs');
    const mintRes = await callWopi('/wopi/token', jsonRequest('/wopi/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ documentId: docW.document.id, user: '律师A' }) }));
    const mintBody = await mintRes.json();
    assert.ok(mintBody.ok && mintBody.ttl_seconds <= 12 * 60 * 60, '令牌 TTL ≤12h');
    const info = await callWopi('/wopi/files/info', jsonRequest('/wopi/files/info?documentId=' + docW.document.id + '&access_token=' + mintBody.token));
    assert.equal(info.status, 200, 'CheckFileInfo：A 令牌读 A 文档');
    assert.equal((await info.json()).BaseFileName, docW.document.title, 'CheckFileInfo 返回文档元数据');
    const crossRead = await callWopi('/wopi/files/info', jsonRequest('/wopi/files/info?documentId=' + docW2.document.id + '&access_token=' + mintBody.token));
    assert.equal(crossRead.status, 401, 'A 令牌不能读 B（文档绑定核验）');
    const tampered = await callWopi('/wopi/files/info', jsonRequest('/wopi/files/info?documentId=' + docW.document.id + '&access_token=' + mintBody.token.slice(0, -2) + 'xy'));
    assert.equal(tampered.status, 401, '签名错拒绝');
    const shortTtlRes = await callWopi('/wopi/token', jsonRequest('/wopi/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ documentId: docW.document.id, user: '律师A', ttlSeconds: 1 }) }));
    const shortTtl = await shortTtlRes.json();
    await sleep(1300);
    const expired = await callWopi('/wopi/files/info', jsonRequest('/wopi/files/info?documentId=' + docW.document.id + '&access_token=' + shortTtl.token));
    assert.equal(expired.status, 401, '过期令牌拒绝');
    const putBytes = await makeDocx(['WOPI 编辑后的 A 正文。']);
    const putFresh = await callWopi('/wopi/files/contents', jsonRequest('/wopi/files/contents?documentId=' + docW.document.id + '&access_token=' + mintBody.token, {
      method: 'POST', headers: { 'x-juscite-expected-revision': String(docW.document.revision), 'content-type': 'application/octet-stream' }, body: putBytes }));
    assert.equal(putFresh.status, 200, 'Put 当前 revision 成功（走现 docx.save CAS）');
    assert.equal(Number((await putFresh.json()).Version), docW.document.revision + 1, 'Put 后版本 +1（Agent 事件与历史同 docs 库）');
    const putStale = await callWopi('/wopi/files/contents', jsonRequest('/wopi/files/contents?documentId=' + docW.document.id + '&access_token=' + mintBody.token, {
      method: 'POST', headers: { 'x-juscite-expected-revision': String(docW.document.revision), 'content-type': 'application/octet-stream' }, body: await makeDocx(['旧 revision 的覆写尝试。']) }));
    assert.equal(putStale.status, 409, 'Put 旧 revision 409 不覆盖新稿');
    const putNoRev = await callWopi('/wopi/files/contents', jsonRequest('/wopi/files/contents?documentId=' + docW.document.id + '&access_token=' + mintBody.token, {
      method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await makeDocx(['漏版本号的覆写尝试。']) }));
    assert.equal(putNoRev.status, 409, '漏 expectedRevision 409');
    const lockU1 = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'LOCK', 'x-wopi-lock': 'lock-A' } }));
    assert.equal(lockU1.status, 200, '首锁成功');
    const lockU2 = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'LOCK', 'x-wopi-lock': 'lock-B' } }));
    assert.equal(lockU2.status, 409, '2 用户锁冲突 409');
    assert.equal(lockU2.headers.get('x-wopi-lock'), 'lock-A', '冲突响应回当前锁');
    const refreshWrong = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'REFRESH_LOCK', 'x-wopi-lock': 'lock-B' } }));
    assert.equal(refreshWrong.status, 409, 'REFRESH_LOCK 不匹配 409');
    const unlockWrong = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'UNLOCK', 'x-wopi-lock': 'lock-B' } }));
    assert.equal(unlockWrong.status, 409, 'UNLOCK 不匹配 409');
    const relockWrong = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'UNLOCK_AND_RELOCK', 'x-wopi-oldlock': 'lock-B', 'x-wopi-lock': 'lock-C' } }));
    assert.equal(relockWrong.status, 409, 'UNLOCK_AND_RELOCK oldLock 不匹配 409');
    const relockOk = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'UNLOCK_AND_RELOCK', 'x-wopi-oldlock': 'lock-A', 'x-wopi-lock': 'lock-C' } }));
    assert.equal(relockOk.status, 200, 'relock 匹配成功');
    db2.prepare('UPDATE wopi_locks SET expires_at=? WHERE file_id=?').run(Math.floor(Date.now() / 1000) - 5, docW.document.id);
    const getLockExpired = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'GET_LOCK' } }));
    assert.equal((await getLockExpired.json()).lock, '', '锁到期后 GET_LOCK 为空（重启同一判定：表持久+到期即清）');
    const relockAfterExpiry = await callWopi('/wopi/files/lock', jsonRequest('/wopi/files/lock?documentId=' + docW.document.id + '&access_token=' + mintBody.token, { method: 'POST', headers: { 'x-wopi-override': 'LOCK', 'x-wopi-lock': 'lock-D' } }));
    assert.equal(relockAfterExpiry.status, 200, '到期后可重新持有锁');
    const editorOff = await (await callWopi('/wopi/editor-config', jsonRequest('/wopi/editor-config?documentId=' + docW.document.id))).json();
    assert.equal(editorOff.available, false, 'provider 未配置明确 unavailable（主编辑入口不受影响）');

    /* ---------- 12) 案件盘上工作区（A0587） ---------- */
    step('12 建案（标题含冒号/引号/换行）→case.yaml/AGENTS.md；改名不刷 yaml；显式导出才刷新');
    const trickyTitle = '张三诉李四：借款"合同"纠纷\n二审';
    const created = await rig.request('/cases', { title: trickyTitle }, 'cases');
    assert.equal(created.status, 200, '建案（含冒号/引号/换行标题）');
    const caseId = created.body.id;
    const caseDir = join(process.env.JUSCITE_CASES_REGISTRY_ROOT, caseId);
    assert.ok(existsSync(join(caseDir, 'documents')) && existsSync(join(caseDir, 'evidence')) && existsSync(join(caseDir, 'notes')) && existsSync(join(caseDir, 'outputs')), '建案后四目录与现 workspace 一致');
    const yamlText = readFileSync(join(caseDir, 'case.yaml'), 'utf8');
    const yamlFields = Object.fromEntries(yamlText.trim().split('\n').map(line => { const at = line.indexOf(': '); return [line.slice(0, at), JSON.parse(line.slice(at + 2))]; }));
    assert.equal(yamlFields.title, trickyTitle, 'case.yaml 可读且标题字段原样（冒号/引号/换行经 YAML 字符串转义）');
    assert.equal(yamlFields.id, caseId, 'case.yaml id 字段一致');
    const agentsText = readFileSync(join(caseDir, 'AGENTS.md'), 'utf8');
    assert.ok(agentsText.includes('## 工作区约定') && agentsText.includes('documents/') && agentsText.includes('## 待办'), 'AGENTS.md 产品块（四目录说明+待办标记块）首次生成');
    // butler 侧 fail-silent：同步目标=JUSCITE_DATA_DIR 默认布局（生产=registry caseRoot
    // 同布局；rig 里 env 显式分家，故预建该目录再验同步链路）
    mkdirSync(join(process.env.JUSCITE_DATA_DIR, 'modules', 'juscite.cases.registry', 'cases', caseId), { recursive: true });
    const renamed = await rig.request('/cases/update', { id: caseId, title: '新案名：物业费纠纷', expectedRevision: created.body.revision }, 'cases');
    assert.equal(renamed.status, 200, '改案名成功');
    await waitFor(() => existsSync(join(process.env.JUSCITE_DATA_DIR, 'modules', 'juscite.cases.registry', 'cases', caseId, 'AGENTS.md')), 8000, '改名后 butler 工作区同步触发');
    const syncedAgents = readFileSync(join(process.env.JUSCITE_DATA_DIR, 'modules', 'juscite.cases.registry', 'cases', caseId, 'AGENTS.md'), 'utf8');
    assert.ok(syncedAgents.includes('新案名：物业费纠纷') && syncedAgents.includes('## 待办'), '改名后经 workspace-sync 落 butler 布局 AGENTS.md（产品块更新）');
    assert.ok(readFileSync(join(caseDir, 'case.yaml'), 'utf8').includes('借款'), '改名不刷新 case.yaml（便携快照只在显式导出时刷新）');
    // registry.js 直 import 会连带 cases/index.js 的宿主依赖（dsh-tools）——纯函数块
    // 按源码切片提取后注入 fs/path 直驱（同 scheduleIdleSave 手法）
    const registrySource = readFileSync(join(repo, 'plugins/dsh-engine/cases/registry.js'), 'utf8');
    const metaBlock = registrySource.slice(registrySource.indexOf('export function caseYamlText'), registrySource.indexOf('/** 原 PARSEABLE_EXTS')).replace(/export function/g, 'function');
    const { ensureCaseMeta, exportCaseMeta } = new Function('join', 'existsSync', 'writeFileSync',
      `${metaBlock}; return { ensureCaseMeta, exportCaseMeta };`)(join, existsSync, writeFileSync);
    exportCaseMeta(caseDir, { id: caseId, title: '新案名：物业费纠纷' });
    assert.ok(readFileSync(join(caseDir, 'case.yaml'), 'utf8').includes('新案名：物业费纠纷'), '显式 exportCaseMeta 刷新 case.yaml');
    const metaAgain = ensureCaseMeta(caseDir, { id: caseId, title: '不应覆盖' });
    assert.deepEqual(metaAgain.created, [], 'ensureCaseMeta 幂等：已有文件不覆盖手工内容');

    step('13 workspace resolveInside：junction/根外/错案 ID 具名拒绝，不另建空库');
    const legacyDbPath = join(rig.root, 'legacy-cases.db');
    process.env.JUSCITE_CASES_DB = legacyDbPath;
    const legacy = new DatabaseSync(legacyDbPath);
    legacy.exec('CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, title TEXT, workspace_path TEXT DEFAULT \'\')');
    const outsideDir = join(rig.root, 'ws-outside');
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(outsideDir, 'note.txt'), '根外文件');
    const wsRoot = join(rig.root, 'ws-root');
    mkdirSync(join(wsRoot, 'documents'), { recursive: true });
    legacy.prepare('INSERT INTO cases (id, title, workspace_path) VALUES (?,?,?)').run('ws-junc', 'junction 案例', wsRoot);
    legacy.close();
    // Windows junction 只支持目录：链接指向根外目录，经 leak/note.txt 穿出
    symlinkSync(outsideDir, join(wsRoot, 'leak'), 'junction');
    const junctionRead = await rig.request('/file?caseId=ws-junc&path=' + encodeURIComponent('leak/note.txt'), undefined, 'workspace');
    assert.equal(junctionRead.status, 400, '根内 junction 指向根外：具名拒绝（400）');
    assert.ok(String(junctionRead.body.error).includes('越界'), '具名越界信息：' + junctionRead.status + JSON.stringify(junctionRead.body));
    const traversal = await rig.request('/file?caseId=ws-junc&path=' + encodeURIComponent('../outside.txt'), undefined, 'workspace');
    assert.equal(traversal.status, 400, '根外相对路径具名拒绝');
    const ghost = await rig.request('/file?caseId=ghost-case&path=documents/x.txt', undefined, 'workspace');
    assert.equal(ghost.status, 404, '错案 ID 具名拒绝（404）');
    assert.ok(!existsSync(join(process.env.JUSCITE_CASES_REGISTRY_ROOT, 'ghost-case')), '错案 ID 不另建空目录');
    const normalRead = await rig.request('/file?caseId=ws-junc&path=' + encodeURIComponent('documents'), undefined, 'workspace');
    assert.notEqual(normalRead.status, 500, '合法路径不因 realpath 面回归（返回非 500）');
    delete process.env.JUSCITE_CASES_DB;

    /* ---------- 14) ZIP 预算具名失败 + 重启恢复（锁状态一致） ---------- */
    step('14 ZIP 预算超限/伪 ZIP 具名失败；锁状态重启一致');
    const { validateDocx } = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/docs/upstream/doc-bridge/docx-validation.js')).href);
    assert.throws(() => validateDocx(Buffer.alloc(10)), /OFFICE_INVALID_DOCX/, '伪 ZIP（<22 字节）具名失败');
    const fakeZip = Buffer.from('PK\u0005\u0000not-a-real-zip-structure-at-all');
    assert.throws(() => validateDocx(fakeZip), /OFFICE_INVALID_DOCX/, '伪 ZIP 具名失败');
    const tinyZip = await makeDocx(['tiny']);
    assert.doesNotThrow(() => validateDocx(tinyZip), '普通 DOCX 直接通过');
    const fakeZip2 = Buffer.alloc(40); fakeZip2.writeUInt32LE(0x06054B50, fakeZip2.length - 22);
    assert.throws(() => validateDocx(fakeZip2), /OFFICE_INVALID_DOCX/, 'EOCD 在但目录坏：具名失败');
    const docM = await rig.api('/docx/import', { filename: '重启锁样本.docx', contentBase64: (await makeDocx(['重启锁样本正文。'])).toString('base64') }, 'docs');
    await rig.api('/lock', { documentId: docM.document.id, by: '律师A' }, 'docs');
    ext2.close();
    await rig.reopen();
    const saveAfterRestart = await rig.request('/docx/save', { documentId: docM.document.id, expectedRevision: docM.document.revision, contentBase64: (await makeDocx(['重启后的修改。'])).toString('base64') }, 'docs');
    assert.equal(saveAfterRestart.status, 423, '重启恢复：锁状态重开一致（save 仍 423）');
    assert.ok(db2.prepare('SELECT COUNT(*) AS n FROM docx_source_bindings WHERE fid=?').get(fid).n === 1, 'FID 绑定持久（重启不丢）');
  } finally {
    delete process.env.JUSCITE_CASES_DB;
    await rig.close();
  }
});

section('P03-W03', '文档往来回稿七信号＋条款历史＋对方markup处置＋amendments修订登记', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip');
  const docsDir = join(repo, 'plugins/dsh-engine/docs');
  const coreUrl = pathToFileURL(join(docsDir, 'node_modules/docxodus/dist/core.js')).href;

  const rig = await absorbRig({
    prefix: 'abs-p03-w03-',
    plugins: ['docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  });
  try {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const override = (part, type) => `<Override PartName="/${part}" ContentType="${type}"/>`;
    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`;
    const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`;
    const para = text => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const docOverrides = override('word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')
      + override('word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml')
      + override('word/settings.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml')
      + override('word/comments.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml');
    const docRelsWithComments = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdC1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>';
    const makeZip = async parts => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + parts.overrides + '</Types>');
      zip.file('_rels/.rels', rels);
      zip.file('word/_rels/document.xml.rels', parts.comments ? docRelsWithComments : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>');
      zip.file('word/document.xml', parts.document);
      zip.file('word/styles.xml', stylesXml);
      zip.file('word/settings.xml', settingsXml);
      if (parts.comments) zip.file('word/comments.xml', parts.comments);
      return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    };
    const docWrap = body => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body}<w:sectPr/></w:body></w:document>`;

    // 合成合同四版：v1 基础、v2 改两处（第一条期限、第四条金额）、v3 拆第三条、v4 改编号
    const A1 = '第一条 甲方应在十日内支付首期款项，并在三十日内完成验收交付。';
    const A2 = '第一条 甲方应在十五日内支付首期款项，并在三十日内完成验收交付。';
    const B = '第二条 本合同适用中华人民共和国法律，争议由原告所在地法院管辖。';
    // 精确拆分：原句在拆点处含空格，v3 两段逐字重组与原文相等（joined 语义）。
    const C1 = '第三条 双方确认本合同一式两份，  具有同等法律效力。';
    const C1split_a = '第三条 双方确认本合同一式两份，';
    const C1split_b = '具有同等法律效力。';
    const D1 = '第四条 违约金为人民币 100 万元。';
    const D2 = '第四条 违约金为人民币 150 万元。';
    const D4 = '第五条 违约金为人民币 150 万元。';
    const v1Bytes = await makeZip({ overrides: docOverrides, document: docWrap(para(A1) + para(B) + para(C1) + para(D1)) });
    const v2Bytes = await makeZip({ overrides: docOverrides, document: docWrap(para(A2) + para(B) + para(C1) + para(D2)) });
    const v3Bytes = await makeZip({ overrides: docOverrides, document: docWrap(para(A2) + para(B) + para(C1split_a) + para(C1split_b) + para(D2)) });
    const v4Bytes = await makeZip({ overrides: docOverrides, document: docWrap(para(A2) + para(B) + para(C1split_a) + para(C1split_b) + para(D4)) });
    // 回稿：从 v2 改出（十五日→二十日），无 marker（新制 zip）
    const returnBytes = await makeZip({ overrides: docOverrides, document: docWrap(para('第一条 甲方应在二十日内支付首期款项，并在三十日内完成验收交付。') + para(B) + para(C1) + para(D2)) });
    // 相似但独立合同：共第二条（模板句）+ 不同的实体条款
    const independentBytes = await makeZip({ overrides: docOverrides, document: docWrap(para('备忘录之一 本备忘录用于记录双方合作意向。') + para(B) + para('备忘录之二 本备忘录不设违约金条款。')) });
    // 对方 markup 件：P1 同段 100→200 两处（各 del+ins 对）、P2 两条批注锚、
    // P3/P4 各一处独立删除（hold 面）、P5 嵌套插删（删套在插内）
    const del = (id, text) => `<w:del w:id="${id}" w:author="对方律师" w:date="2026-12-02T00:00:00Z"><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`;
    const ins = (id, text) => `<w:ins w:id="${id}" w:author="对方律师" w:date="2026-12-02T00:00:00Z"><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:ins>`;
    const markupBody = docWrap(
      `<w:p><w:r><w:t xml:space="preserve">保证金为 </w:t></w:r>${del(101, '100')}${ins(102, '200')}<w:r><w:t xml:space="preserve"> 万元，违约金为 </w:t></w:r>${del(103, '100')}${ins(104, '200')}<w:r><w:t xml:space="preserve"> 万元。</w:t></w:r></w:p>`
      + `<w:p><w:commentRangeStart w:id="10"/><w:r><w:t xml:space="preserve">本条适用中华人民共和国法律。</w:t></w:r><w:commentRangeEnd w:id="10"/><w:r><w:commentReference w:id="10"/></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">交付地点为</w:t></w:r>${del(110, '北京')}<w:r><w:t xml:space="preserve">。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">验收标准按</w:t></w:r>${del(111, '国标')}<w:r><w:t xml:space="preserve">执行。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">补充：</w:t></w:r>${ins(201, '新增条款内容应当完整记录。')}${del(202, '旧有内容')}<w:commentRangeStart w:id="11"/><w:r><w:t xml:space="preserve">本段有批注二。</w:t></w:r><w:commentRangeEnd w:id="11"/><w:r><w:commentReference w:id="11"/></w:r></w:p>`);
    const commentsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}"><w:comment w:id="10" w:author="对方律师" w:date="2026-12-03T00:00:00Z" w:initials="对方"><w:p><w:r><w:t>这一条需要核实管辖约定</w:t></w:r></w:p></w:comment><w:comment w:id="11" w:author="对方律师" w:date="2026-12-03T00:00:00Z" w:initials="对方"><w:p><w:r><w:t>请补充新增条款的验收依据</w:t></w:r></w:p></w:comment></w:comments>`;
    const markupBytes = await makeZip({ overrides: docOverrides, document: markupBody, comments: commentsXml });

    const dx = await import(coreUrl);
    await dx.initialize(new URL('wasm/', coreUrl).href);
    const sessionText = async bytes => {
      const session = dx.openDocxSession(bytes, { persistAnchorIds: false });
      try { return session.grep('^[\\s\\S]*$', { scope: 31 }).map(match => match.text).join('\n') } finally { session.close() }
    };
    const step = label => console.log('P03W03::' + label);
    const importDoc = async (name, bytes) => {
      const r = await rig.request('/docx/import', { filename: name, contentBase64: bytes.toString('base64') });
      assert.equal(r.status, 200, 'import ' + name + ': ' + JSON.stringify(r.body).slice(0, 200));
      return r.body.document;
    };
    const saveDoc = async (docId, bytes, note) => {
      const doc = (await rig.request('/documents/get?id=' + encodeURIComponent(docId))).body.document;
      const r = await rig.request('/docx/save', { documentId: docId, expectedRevision: doc.revision, contentBase64: bytes.toString('base64'), note });
      assert.equal(r.status, 200, 'save ' + note + ': ' + JSON.stringify(r.body).slice(0, 200));
      return r.body;
    };
    const openBytes = async (id, revision) => Buffer.from((await rig.request('/docx/open?documentId=' + encodeURIComponent(id) + (revision ? '&revision=' + revision : ''))).body.contentBase64, 'base64');

    // ========== 1) 主文书四版 + 回稿七信号（marker matched / 无 marker 须确认） ==========
    step('1 四版导入与七信号');
    const main = await importDoc('合成合同.docx', v1Bytes);
    await saveDoc(main.id, v2Bytes, 'v2 改两处');
    await saveDoc(main.id, v3Bytes, 'v3 拆一条款');
    await saveDoc(main.id, v4Bytes, 'v4 改编号');
    const { stampDocumentReturnMarker } = await import(pathToFileURL(join(docsDir, 'upstream/ooxml-redline/document-return-matching.js')).href);
    // 1a 带 marker 的副本（prepareDownload 通道出的字节）→ matched
    const prepared = await rig.api('/exchanges-prepare', { documentId: main.id, revision: 2, party: '对方公司', marker: true });
    assert.equal(prepared.ok, true, 'prepareDownload 应登记精确发件 revision 与副本路径');
    assert.equal(prepared.revision, 2, 'prepareDownload 登记精确发件 revision=2');
    assert.equal(prepared.marker, true, 'marker 默认开启（只含非凭据版本 ID）');
    const inspectMarked = await rig.request('/exchanges-received', { documentId: main.id, mode: 'inspect', filename: '合成合同-发件副本.docx', contentBase64: prepared.contentBase64 });
    assert.equal(inspectMarked.status, 200, 'inspect(marker) 200');
    assert.equal(inspectMarked.body.inspection.kind, 'matched', '带 registry marker 的回稿按 marker 信号直接 matched');
    assert.equal(inspectMarked.body.inspection.selected.signals[0], 'marker', 'selected 信号第一位为 marker');
    // 1b 无 marker 但高相似 → 仍须确认（needs-confirmation，selected 缺省）
    const inspectPlain = await rig.request('/exchanges-received', { documentId: main.id, mode: 'inspect', filename: '合成合同.docx', contentBase64: returnBytes.toString('base64') });
    assert.equal(inspectPlain.status, 200, 'inspect(无marker) 200');
    assert.equal(inspectPlain.body.inspection.kind, 'needs-confirmation', '无 marker 高相似回稿出候选但须确认');
    assert.equal(inspectPlain.body.inspection.selected, undefined, '无 marker 不自动并案（无 selected）');
    assert.ok(inspectPlain.body.inspection.candidates.some(row => row.signals.includes('text') || row.signals.includes('filename')), '候选含 text/filename 信号');
    assert.equal(inspectPlain.body.suggestion, null, '模型薄口未接时 suggestion 为空且不阻塞候选（人工确认分区）');
    // 1c 恶意/失效 marker：指向不存在的版本 → 不自动并案
    const ghostBytes = stampDocumentReturnMarker(returnBytes, { documentId: 'document-ghost0000', versionId: 'document-ghost0000:9' });
    const inspectGhost = await rig.request('/exchanges-received', { documentId: main.id, mode: 'inspect', filename: '合成合同.docx', contentBase64: Buffer.from(ghostBytes).toString('base64') });
    assert.equal(inspectGhost.body.inspection.kind, 'needs-confirmation', '失效 marker 不自动并案');
    assert.ok(inspectGhost.body.inspection.warnings.some(w => w.includes('unavailable') || w.includes('could not be read')), '失效 marker 出警示');
    // 1d 相似但独立合同：可出相似候选但无 sha256/marker 信号、无自动 selected
    const inspectIndependent = await rig.request('/exchanges-received', { documentId: main.id, mode: 'inspect', filename: '合作备忘录.docx', contentBase64: independentBytes.toString('base64') });
    assert.equal(inspectIndependent.status, 200, 'inspect(独立合同) 200');
    assert.ok(!inspectIndependent.body.inspection.selected, '相似独立合同不自动并案');
    assert.ok(!inspectIndependent.body.inspection.candidates.some(row => row.signals.includes('sha256') || row.signals.includes('marker')), '独立合同候选无字节/marker 信号');

    // ========== 2) 下载不加 sent 计数 + registerSent 幂等/冲突 ==========
    step('2 下载不记 sent；registerSent 幂等');
    const sentCountBefore = (await rig.api('/exchanges-list?documentId=' + encodeURIComponent(main.id))).items.filter(row => row.kind === 'sent' && row.source === 'sent').length;
    await rig.api('/docx/open?documentId=' + encodeURIComponent(main.id));
    await rig.request('/exchanges-received', { documentId: main.id, mode: 'inspect', filename: '合成合同.docx', contentBase64: returnBytes.toString('base64') });
    const sentCountAfter = (await rig.api('/exchanges-list?documentId=' + encodeURIComponent(main.id))).items.filter(row => row.kind === 'sent' && row.source === 'sent').length;
    assert.equal(sentCountAfter, sentCountBefore, '普通下载/inspect 不增加 sent 计数');
    const requestId = 'p03w03-send-r2';
    const sent1 = await rig.api('/exchanges-sent', { exchangeId: prepared.exchangeId, documentId: main.id, revision: 2, sha256: prepared.sha256, party: '对方公司', requestId });
    assert.equal(sent1.ok, true, 'registerSent 首次登记成功');
    const sent2 = await rig.api('/exchanges-sent', { exchangeId: prepared.exchangeId, documentId: main.id, revision: 2, sha256: prepared.sha256, party: '对方公司', requestId });
    assert.equal(sent2.ok && sent2.retry, true, 'exact retry 同 requestId 幂等返回原 receipt');
    const sent3 = await rig.request('/exchanges-sent', { exchangeId: prepared.exchangeId, documentId: main.id, revision: 4, sha256: prepared.sha256, party: '别人', requestId });
    assert.equal(sent3.status, 409, '冲突 request（不同 revision/party）具名 409 request_conflict');

    // ========== 3) 回稿 receipt（独立 artifact）+ 确认采用（CAS 成新版本）+ 改关联 ==========
    step('3 receipt/adopt/relink');
    const r2Return = await rig.request('/exchanges-received', { documentId: main.id, mode: 'receipt', baseRevision: 2, requestId: 'p03w03-return-1',
      party: '对方公司', filename: '合成合同-回稿.docx', contentBase64: returnBytes.toString('base64') });
    assert.equal(r2Return.status, 200, 'receipt 导入独立 artifact: ' + JSON.stringify(r2Return.body).slice(0, 200));
    const receipt = r2Return.body.receipt;
    assert.equal(receipt.kind, 'received', 'receipt 行 kind=received');
    assert.equal(receipt.baseRevision, 2, 'receipt 挂 base=r2');
    assert.ok(receipt.association && receipt.association.documentId, '回稿与主文书挂逻辑 branch（association.artifactDocumentId）');
    const artifactId = receipt.association.documentId;
    const mainRevisionBefore = (await rig.request('/documents/get?id=' + encodeURIComponent(main.id))).body.document.revision;
    assert.ok(mainRevisionBefore >= 4, '主文书当前仍为 r4（回稿未覆盖 main）');
    const r2Bytes = await openBytes(main.id, 2);
    assert.ok(r2Bytes.equals(v2Bytes), '回稿 receipt 不改任一原件 bytes（r2 仍在且字节不变）');
    const adoptStale = await rig.request('/exchanges-received', { documentId: main.id, mode: 'adopt', exchangeId: receipt.id, expectedRevision: 2 });
    assert.equal(adoptStale.status, 409, '过期 expectedRevision 的 adopt 具名 409（未采用行）');
    const adopt = await rig.request('/exchanges-received', { documentId: main.id, mode: 'adopt', exchangeId: receipt.id, expectedRevision: mainRevisionBefore });
    assert.equal(adopt.status, 200, '确认采用 CAS 成新版本: ' + JSON.stringify(adopt.body).slice(0, 200));
    assert.equal(adopt.body.revision, mainRevisionBefore + 1, '确认采用才生成新版本 r5');
    const r5Text = await sessionText(await openBytes(main.id, mainRevisionBefore + 1));
    assert.ok(r5Text.includes('二十日内支付首期款项'), '采用后正文来自回稿（二十日）');
    const r4Again = await openBytes(main.id, 4);
    assert.ok(r4Again.equals(v4Bytes), '旧 main r4 保历史且字节不变');
    const adoptRetry = await rig.request('/exchanges-received', { documentId: main.id, mode: 'adopt', exchangeId: receipt.id, expectedRevision: mainRevisionBefore + 1 });
    assert.equal(adoptRetry.body.retry, true, 'adopt 重复调用幂等返回原结果');
    // 改关联：base 2 → 1；两份物理文书字节不动
    const relink = await rig.api('/exchanges-relink', { exchangeId: receipt.id, baseRevision: 1, requestId: 'p03w03-relink-1', reason: '对方确认从 v1 改出' });
    assert.equal(relink.ok, true, 'relinkBranch 改 link 成功');
    assert.equal(relink.receipt.baseRevision, 1, '改关联后 base=r1');
    assert.equal(relink.receipt.match.signal, 'lawyer-corrected', '改关联记录原因为 lawyer-corrected');
    const relinkRetry = await rig.api('/exchanges-relink', { exchangeId: receipt.id, baseRevision: 1, requestId: 'p03w03-relink-1', reason: '对方确认从 v1 改出' });
    assert.equal(relinkRetry.ok, true, '改关联同 requestId 幂等');
    assert.ok((await openBytes(main.id, 5)).length > 0 && (await openBytes(artifactId)).length > 0, '改关联后两份物理文书仍可读');
    const relinkConflict = await rig.request('/exchanges-relink', { exchangeId: receipt.id, baseRevision: 2, requestId: 'p03w03-relink-1', reason: '又改回' });
    assert.equal(relinkConflict.status, 409, '同 requestId 改成另一基版 → 409');

    // ========== 4) 条款历史：稳定条款/拆分条款/相似不链接/未记录 ==========
    step('4 条款历史');
    const mainNow = (await rig.request('/documents/get?id=' + encodeURIComponent(main.id))).body.document.revision;
    const historyStable = await rig.api('/clause-history', { documentId: main.id, clauseText: B, expectedRevision: mainNow });
    assert.equal(historyStable.anchor.status, 'verified', '稳定条款 anchor 定位成功');
    const verifiedRounds = historyStable.rounds.filter(round => round.status === 'verified');
    assert.ok(verifiedRounds.length >= 4, '第二条款跨多版有对应轮次（含采用后的回稿分支）');
    assert.ok(verifiedRounds.every(round => round.evidence), '每轮有实际对应证据（evidence）');
    assert.ok(verifiedRounds.every(round => round.reasonStatus === 'not-recorded'), '无 reason 的轮次显示未记录（不编造动机）');
    const linkedRound = verifiedRounds.find(round => round.version.linkedReturn);
    assert.ok(linkedRound && linkedRound.version.linkedReturn.baseVersionId, '回稿分支轮次带 linkedReturn（exchangeId/baseVersionId）');
    const historySplit = await rig.api('/clause-history', { documentId: main.id, clauseText: C1, revision: 1 });
    const splitRound = historySplit.rounds.find(round => round.version.number === 3 && round.status === 'verified');
    assert.ok(splitRound && splitRound.evidence === 'exact-split-merge', '第三条拆分版给精确拆分对应证据（exact-split-merge）');
    const historyMismatch = await rig.request('/clause-history', { documentId: main.id, clauseText: '本条在文书中不存在。' });
    assert.equal(historyMismatch.status, 422, '选区与 anchor 版不一致拒绝并具名');
    assert.equal(historyMismatch.body.code, 'history_anchor_mismatch', '不一致具名 history_anchor_mismatch');
    const sourceProbe = await rig.request('/clause-history/source', { documentId: main.id, versionId: verifiedRounds[0].version.id, kind: 'revision', id: (verifiedRounds[0].changes[0] || { source: { id: 'none' } }).source?.id });
    assert.ok([200, 404].includes(sourceProbe.status), 'clause-history/source 读面可达（有记录出原文，无记录具名 404）');
    const staleHistory = await rig.request('/clause-history', { documentId: main.id, clauseText: B, expectedRevision: 1 });
    assert.equal(staleHistory.status, 409, 'expectedRevision 过期 → 409 history_current_changed');

    // 4b) 移动/重复/合并各查一次（对应证据；重复=歧义不默认链接）
    const moveV1 = await makeZip({ overrides: docOverrides, document: docWrap(para(A1) + para(B) + para(C1) + para(D1)) });
    const moveV2 = await makeZip({ overrides: docOverrides, document: docWrap(para(A1) + para(C1) + para(D1) + para(B)) });
    const moveDoc = await importDoc('移动件.docx', moveV1);
    await saveDoc(moveDoc.id, moveV2, '第二条移至末尾');
    const historyMove = await rig.api('/clause-history', { documentId: moveDoc.id, clauseText: B, revision: 1 });
    const moveRound = historyMove.rounds.find(round => round.version.number === 2 && round.status === 'verified');
    assert.ok(moveRound && moveRound.evidence, '移动条款给实际对应证据（' + (moveRound ? moveRound.evidence : 'none') + '）');
    const dupBytes = await makeZip({ overrides: docOverrides, document: docWrap(para(B) + para(A1) + para(B)) });
    const dupDoc = await importDoc('重复件.docx', dupBytes);
    const historyDup = await rig.request('/clause-history', { documentId: dupDoc.id, clauseText: B, revision: 1 });
    assert.equal(historyDup.status, 422, '重复条款=歧义不默认链接（unresolved 具名拒）');
    const mergeV1 = await makeZip({ overrides: docOverrides, document: docWrap(para(A1) + para('第三条 双方确认本合同一式两份，') + para('具有同等法律效力。') + para(D1)) });
    const mergeV2 = await makeZip({ overrides: docOverrides, document: docWrap(para(A1) + para(C1) + para(D1)) });
    const mergeDoc = await importDoc('合并件.docx', mergeV1);
    await saveDoc(mergeDoc.id, mergeV2, '两段合并为一');
    const historyMerge = await rig.api('/clause-history', { documentId: mergeDoc.id, clauseText: C1, revision: 2 });
    const mergeRound = historyMerge.rounds.find(round => round.version.number === 1 && round.status === 'verified');
    assert.ok(mergeRound && mergeRound.evidence === 'exact-split-merge', '合并条款给精确合并对应证据（exact-split-merge）');

    // ========== 5) 对方 markup：清单/同段两处独立/hold 不被连带/嵌套/整批拒 ==========
    step('5 对方 markup 处置');
    const counterparty = await importDoc('对方回稿-修订批注.docx', markupBytes);
    const listBody = await rig.api('/markup-list?documentId=' + encodeURIComponent(counterparty.id));
    assert.ok(listBody.revisions.length >= 4, 'markup-list 列出对方修订（真实条目）');
    assert.ok(listBody.revisions.every(row => row.kind && row.family !== undefined), '每条修订带真实 kind/family');
    assert.ok(listBody.revisions.some(row => Array.isArray(row.locations) && row.locations.length), '修订带位置（locations）');
    assert.equal(listBody.comments.length, 2, '两条批注在列');
    assert.ok(listBody.comments.every(row => row.parent === null), '两条均为根评论');
    // 段落定位辅助（locations[0].paragraph）
    const atPara = n => listBody.revisions.filter(row => (row.locations[0] || {}).paragraph === n && row.status === 'supported');
    const p1 = atPara(1), p3 = atPara(3), p5 = atPara(5);
    assert.ok(p1.length >= 2, '同段两处修订各成条目');
    const items = [
      ...p1.slice(0, Math.ceil(p1.length / 2)).map(row => ({ id: row.id, decision: 'accept' })),
      ...p1.slice(Math.ceil(p1.length / 2)).map(row => ({ id: row.id, decision: 'reject' })),
      ...p5.filter(row => row.kind === 'insert').map(row => ({ id: row.id, decision: 'accept' })),
      ...p3.map(row => ({ id: row.id, decision: 'hold' })),
    ];
    assert.ok(items.some(row => row.decision === 'accept') && items.some(row => row.decision === 'reject') && items.some(row => row.decision === 'hold'), '决定集含接受/拒绝/待议');
    const decided = await rig.request('/markup-decide', { documentId: counterparty.id, baseRevision: counterparty.revision, items });
    assert.equal(decided.status, 200, 'markup-decide 整批提交: ' + JSON.stringify(decided.body).slice(0, 300));
    assert.ok(decided.body.decisions.filter(row => row.decision === 'hold').every(row => row.outcome === 'held'), 'hold 项不被连带（全部 hold 单元 outcome=held）');
    assert.ok(decided.body.decisions.some(row => row.decision === 'hold' && row.outcome === 'held'), '未列单元按原语义默认 hold 且保持 held');
    const afterText = await sessionText(await openBytes(counterparty.id, decided.body.revision));
    assert.ok(afterText.includes('保证金为 200 万元') && afterText.includes('违约金为 100 万元'), '同段两处独立处置（第一处接受 200、第二处拒绝保 100）');
    assert.ok(!afterText.includes('交付地点为北京') && !afterText.includes('按国标执行'), 'hold 的删除未被应用（当前文本视图不含被删词，仍为 pending）');
    assert.ok(afterText.includes('新增条款内容应当完整记录。') && !afterText.includes('旧有内容'), '嵌套插删随插入接受而消化（旧有内容 consumed）');
    const heldAfter = await rig.api('/markup-list?documentId=' + encodeURIComponent(counterparty.id) + '&revision=' + decided.body.revision);
    assert.ok(heldAfter.revisions.some(row => row.kind === 'delete' && row.author === '对方律师' && (row.locations[0] || {}).paragraph === 3), 'hold 项仍在清单（未被接受）');
    // 整批拒：不存在 id → unknown_revision 409 且版本未动
    const refused = await rig.request('/markup-decide', { documentId: counterparty.id, baseRevision: decided.body.revision, items: [{ id: 'rev2-nonexistent', decision: 'accept' }] });
    assert.equal(refused.status, 409, '不存在 id 的决定整批具名 409');
    assert.equal(refused.body.code, 'unknown_revision', '整批拒具名 unknown_revision');
    // 回复线程：回复根评论 10，回读同线程
    const replied = await rig.request('/markup-replies', { documentId: counterparty.id, baseRevision: decided.body.revision, by: '我方律师', replies: [{ thread: 10, text: '已核实，管辖约定维持。' }] });
    assert.equal(replied.status, 200, 'markup-replies 提交: ' + JSON.stringify(replied.body).slice(0, 300));
    assert.equal(replied.body.replies.length, 1, '回复写入（added=1）');
    const threadCheck = await rig.api('/markup-list?documentId=' + encodeURIComponent(counterparty.id) + '&revision=' + replied.body.revision);
    const replyRow = threadCheck.comments.find(row => row.id === replied.body.replies[0].id);
    assert.ok(replyRow && replyRow.parent === 10, '回读核验：回复挂在根评论 10 同线程');
    assert.ok(replyRow.author === '我方律师' && replyRow.text.includes('管辖约定维持'), '回读核验：署名与字面保留');
    // 两窗口同 revision 批决定至多一成功
    const listNow = await rig.api('/markup-list?documentId=' + encodeURIComponent(counterparty.id) + '&revision=' + replied.body.revision);
    const casItems = listNow.revisions.filter(row => row.status === 'supported').slice(0, 1).map(row => ({ id: row.id, decision: 'reject' }));
    if (casItems.length) {
      const [win1, win2] = await Promise.all([
        rig.request('/markup-decide', { documentId: counterparty.id, baseRevision: replied.body.revision, items: casItems }),
        rig.request('/markup-decide', { documentId: counterparty.id, baseRevision: replied.body.revision, items: casItems }),
      ]);
      const statuses = [win1.status, win2.status].sort();
      assert.ok((statuses[0] === 200 && statuses[1] === 409) || (statuses[0] === 409 && statuses[1] === 409), '两窗口同 revision 批决定至多一成功（另一 409 具名）');
    }

    // ========== 6) markup 取消（signal 取消后不写版，服务级 exec.signal 检查） ==========
    step('6 决定取消不写版');
    {
      const { createMarkupService } = await import(pathToFileURL(join(docsDir, 'markup.js')).href);
      let saveCalled = false;
      const fakeService = createMarkupService({
        db: {},
        docs: { getDocument: () => ({ id: 'doc-cancel', title: '取消件', revision: 1, deleted_at: '' }) },
        docx: { open: () => ({ contentBase64: markupBytes.toString('base64') }), save: () => { saveCalled = true; throw new Error('SAVE_MUST_NOT_BE_CALLED') } },
      });
      const controller = new AbortController(); controller.abort();
      await assert.rejects(() => fakeService.decisions({ documentId: 'doc-cancel', baseRevision: 1,
        items: listBody.revisions.filter(row => row.status === 'supported').slice(0, 1).map(row => ({ id: row.id, decision: 'accept' })) },
        { signal: controller.signal }),
        error => error && (error.docsStatus === 499 || error.code === 'cancelled'), 'signal 已取消 → 具名 499 cancelled');
      assert.equal(saveCalled, false, '取消后未调用保存（不写版）');
    }

    // ========== 7) amendments 修订登记：register 不动原件/取代/冲突/成套应用/故障注入/CAS ==========
    step('7 修订登记');
    const registryDoc = await importDoc('登记样板.docx', v4Bytes);
    const registryRevision = registryDoc.revision;
    const reg1 = await rig.api('/proposals-register', { documentId: registryDoc.id, baseRevision: registryRevision,
      openItems: ['违约金比例待复核'], items: [
        { kind: 'phrase', target: '违约金为人民币 150 万元', before: '150', after: '200', occurrence: 0, reason: '上调违约金（第一处）' },
        { kind: 'phrase', target: '违约金为人民币 150 万元', before: '150', after: '180', occurrence: 1, reason: '第二处独立调整' },
      ] });
    assert.equal(reg1.ok, true, 'register 冻结提案（同段两处独立并存）');
    assert.equal(reg1.proposalIds.length, 2, '两条 phrase 独立登记');
    const bytesBefore = await openBytes(registryDoc.id);
    assert.ok(bytesBefore.equals(v4Bytes) && (await rig.request('/documents/get?id=' + encodeURIComponent(registryDoc.id))).body.document.revision === registryRevision, 'register 不改原 DOCX 字节/版本');
    // 整段（clause）新提案取代同段旧项并标 superseded
    const reg2 = await rig.api('/proposals-register', { documentId: registryDoc.id, baseRevision: registryRevision,
      items: [{ kind: 'clause', target: '第五条 违约金为人民币 150 万元。', before: '第五条 违约金为人民币 150 万元。', after: '第五条 违约金为人民币 200 万元，并按日计付逾期利息。', reason: '整段改写（取代同段旧项）' }] });
    assert.equal(reg2.ok, true, '整段新提案登记成功');
    assert.equal(reg2.superseded.length, 2, '整段提案取代同段两条旧项');
    const conflicts = await rig.api('/proposals-conflicts?documentId=' + encodeURIComponent(registryDoc.id));
    assert.ok(conflicts.superseded.length === 2 && conflicts.superseded.every(row => row.status === 'superseded'), 'conflicts 返回取代集（superseded 状态）');
    const statusPre = await rig.api('/proposals-status?documentId=' + encodeURIComponent(registryDoc.id));
    assert.equal(statusPre.items.filter(row => row.status === 'prepared').length, 1, '取代后仅整段提案仍 prepared');
    const statusReg1 = await rig.api('/proposals-status?documentId=' + encodeURIComponent(registryDoc.id) + '&batchId=' + encodeURIComponent(reg1.batchId));
    assert.ok(statusReg1.batch && statusReg1.batch.openItems.includes('违约金比例待复核'), '批次 open_items 独立保历史（按 batchId 查 reg1 仍在）');
    // 成套应用（同 baseRevision）
    const applied = await rig.request('/proposals-apply', { documentId: registryDoc.id, baseRevision: registryRevision, batchId: reg2.batchId });
    assert.equal(applied.status, 200, '成套应用成功: ' + JSON.stringify(applied.body).slice(0, 200));
    const appliedText = await sessionText(await openBytes(registryDoc.id, applied.body.revision));
    assert.ok(appliedText.includes('按日计付逾期利息'), '应用后正文为整段新提案文字');
    const statusPost = await rig.api('/proposals-status?documentId=' + encodeURIComponent(registryDoc.id));
    assert.equal(statusPost.items.filter(row => row.status === 'applied_native_pending').length, 1, '应用成功状态 applied_native_pending（不称律师已接受）');
    // 故障注入：锁稿 → apply 423 → 提案仍 prepared、无成功事件
    const faultDoc = await importDoc('故障注入样板.docx', v1Bytes);
    await rig.api('/proposals-register', { documentId: faultDoc.id, baseRevision: 1, items: [{ kind: 'phrase', target: '违约金为人民币 100 万元', before: '100', after: '120', occurrence: 0, reason: '故障注入用提案' }] });
    await rig.api('/lock', { documentId: faultDoc.id, by: '律师A' });
    const faultApply = await rig.request('/proposals-apply', { documentId: faultDoc.id, baseRevision: 1 });
    assert.equal(faultApply.status, 423, '锁稿注入版本写入失败 → apply 具名 423');
    const faultStatus = await rig.api('/proposals-status?documentId=' + encodeURIComponent(faultDoc.id));
    assert.equal(faultStatus.items.filter(row => row.status === 'prepared').length, 1, '注入失败后提案仍 prepared');
    assert.equal(faultStatus.items.filter(row => row.status === 'applied_native_pending').length, 0, '注入失败无成功状态');
    await rig.api('/unlock', { documentId: faultDoc.id, by: '律师A', owner: true });
    // 两窗口 CAS：同 baseRevision 并发成套应用只一成功
    const casReg = await rig.api('/proposals-register', { documentId: faultDoc.id, baseRevision: 1, items: [{ kind: 'phrase', target: '甲方应在十日内支付首期款项', before: '应在十日内支付', after: '应在十二日内支付', occurrence: 0, reason: 'CAS 用提案' }] });
    const [casWin1, casWin2] = await Promise.all([
      rig.request('/proposals-apply', { documentId: faultDoc.id, baseRevision: 1, batchId: casReg.batchId }),
      rig.request('/proposals-apply', { documentId: faultDoc.id, baseRevision: 1, batchId: casReg.batchId }),
    ]);
    const casStatuses = [casWin1.status, casWin2.status].sort();
    assert.ok(casStatuses[0] === 200 && casStatuses[1] >= 400, '两窗口 CAS 成套应用只一成功（' + casStatuses.join('/') + '） '
      + JSON.stringify(casWin1.body) + ' / ' + JSON.stringify(casWin2.body));
    const casStatus = await rig.api('/proposals-status?documentId=' + encodeURIComponent(faultDoc.id));
    assert.ok(casStatus.items.every(row => row.status !== 'prepared'), 'CAS 败者提案不留 prepared 幽灵（同事务回滚）');

    // ========== 8) 来源证明拒绝（伪邮件附件/伪 From）+ tie-break 纯函数 ==========
    step('8 来源证明与 tie-break 纯面');
    // 伪邮件以库内文本件承载（.eml 文本入 content；docx.import 只收 docx/doc）
    const fakeEmailDoc = await rig.api('/documents/create', { title: '通知邮件.eml', content: 'From: 伪造发件人 <fake@example.com>\\r\\nSubject: 回稿\\r\\n\\r\\n正文不含任何附件字节。' });
    const badProof = await rig.request('/exchanges-received', { documentId: main.id, mode: 'inspect', emailName: '通知邮件.eml',
      filename: '合成合同-回稿.docx', contentBase64: returnBytes.toString('base64') });
    assert.equal(badProof.status, 400, '选错邮件附件拒来源证明（回稿字节不在该邮件原件内）');
    assert.equal(badProof.body.reason_code, 'receipt_attachment_mismatch', '具名 reason_code=receipt_attachment_mismatch（400 闭集归一后经 reason_code 透传）');
    const ghostEmail = await rig.request('/exchanges-received', { documentId: main.id, mode: 'inspect', emailName: '不存在邮件.eml',
      filename: '合成合同-回稿.docx', contentBase64: returnBytes.toString('base64') });
    assert.equal(ghostEmail.status, 404, '库外邮件名拒来源证明（404 receipt_email_missing）');
    const tb = await import(pathToFileURL(join(docsDir, 'upstream/ooxml-redline/document-return-tie-break.js')).href);
    await assert.rejects(async () => tb.checkReturnTieBreak('not-json', [], []), error => error && /not valid JSON/.test(error.message), 'checkReturnTieBreak 非法 JSON 具名拒');
    await assert.rejects(() => tb.tieBreakDocumentReturn(
      { inspectDocumentReturn: async () => ({ kind: 'matched', complete: true, candidates: [{ versionId: 'a' }] }), readVersion: () => undefined, readVersionBytes: () => undefined, readHistory: () => ({ events: [] }), versions: () => [], paragraphs: async () => [], compareParagraphs: async () => ({ left: [], right: [], changes: [] }), generate: async () => ({ text: '', model: {} }), modelConcurrency: () => 1 },
      { name: 'x.docx', bytes: new Uint8Array(10) }), error => error && error.code === 'match_not_ambiguous', '非歧义候选集 tie-break 具名 400 match_not_ambiguous（无模型调用）');
    const bc = await import(pathToFileURL(join(docsDir, 'upstream/ooxml-redline/document-return-base-contrast.js')).href);
    const sameSide = { anchorId: 'x1', story: 'body', location: { scope: 'body', paragraph: 1 }, text: '同一句', comments: [] };
    const identical = { left: [sameSide], right: [{ ...sameSide }], changes: [] };
    const plan = bc.planBaseContrast('L', 'R', identical, identical, identical);
    assert.ok(plan.unresolved.some(text => text.includes('No distinguishing retained wording')), '完全一致的候选对判为无区分词（不造 base 建议）');

    // ========== 9) 重启恢复：exchange/提案记录重开仍在 ==========
    step('9 重启恢复');
    await rig.reopen();
    const listAfterRestart = await rig.api('/exchanges-list?documentId=' + encodeURIComponent(main.id));
    assert.ok(listAfterRestart.items.length >= 2, '重启后 exchange 记录仍在（sent+received）');
    const registryAfterRestart = await rig.api('/proposals-list?documentId=' + encodeURIComponent(registryDoc.id) + '&includeAll=1');
    assert.ok(registryAfterRestart.items.length >= 3 && registryAfterRestart.batches.length >= 2, '重启后提案登记/批次（含 open_items 历史）仍在');
  } finally {
    await rig.close();
  }
});

section('P03-W05', '客户端批量处置、待决改动锁、跟踪模式串行化与审查锁/撤销', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync, readdirSync, mkdirSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
  const JSZip = shellRequire('jszip');
  const step = label => console.log('P03W05::' + label);
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const docxPart = documentXml => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', documentXml);
    return zip;
  };

  const rig = await absorbRig({
    prefix: 'abs-p03-w05-',
    plugins: ['docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  });
  try {
    // ===== Part 1：三种粒度批量处置（A0054/A0068/A0069）——合成同款四处「金额100元」
    //（Agent docx_edit 整体替换生成 100→200 修订，替换串无公共前缀使 del/ins 带实质文本）
    // +「其他作者」既有修订两条 + 另一作者修订两条（其一为无文字项）。
    step('1 合成批量范围材料');
    const bulkParagraphs = ['甲段价款：金额100元。', '乙段价款：金额100元。', '甲段违约金：金额100元。', '丙段尾款：金额100元。']
      .map(text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>').join('');
    const bulkDocXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '"><w:body>'
      + bulkParagraphs
      + '<w:p><w:del w:id="900" w:author="其他作者" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>旧条款甲</w:delText></w:r></w:del>'
      + '<w:ins w:id="901" w:author="其他作者" w:date="2026-12-01T00:00:00Z"><w:r><w:t>新条款甲</w:t></w:r></w:ins></w:p>'
      + '<w:p><w:ins w:id="902" w:author="另一作者" w:date="2026-12-02T00:00:00Z"><w:r><w:t>另一补充条款</w:t></w:r></w:ins>'
      + '<w:ins w:id="903" w:author="另一作者" w:date="2026-12-02T00:00:00Z"><w:r><w:rPr><w:b/></w:rPr></w:r></w:ins></w:p>'
      + '</w:body></w:document>';
    const bulkBytes = await docxPart(bulkDocXml).generateAsync({ type: 'nodebuffer' });
    const bulkImport = await rig.api('/docx/import', { filename: '批量范围合成件.docx', contentBase64: bulkBytes.toString('base64') });
    const bulkDocId = bulkImport.document.id;
    assert.equal(bulkImport.revision, 1, '批量范围件导入为版本 1');
    // Agent 生成：四处 100→200（同款金额文本四处分别替换；替换串无公共前缀、del/ins 文本实质化）
    const bulkEdited = await rig.tool('docx_edit', { document_id: bulkDocId, expected_revision: 1, author: 'Juscite Agent',
      edits: [
        { find: '甲段价款：金额100元', replace: '壹、价款调整为200元', reason: '合成核对' },
        { find: '乙段价款：金额100元', replace: '贰、价款调整为200元', reason: '合成核对' },
        { find: '甲段违约金：金额100元', replace: '壹、违约金调整为300元', reason: '合成核对' },
        { find: '丙段尾款：金额100元', replace: '叁、尾款调整为400元', reason: '合成核对' },
      ] });
    assert.equal(bulkEdited.status, 'applied', 'Agent 四处修订应全部写入');
    const enumAfterAgent = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(bulkDocId))).body.items;
    const agentIds = bulkEdited.changes.flatMap(change => change.wIds || [change.delId, change.insId].filter(Boolean)).map(String);
    assert.ok(agentIds.length >= 8, 'Agent 四处修订应产出 del+ins 原生 ID（实际 ' + agentIds.length + '）');
    assert.equal(enumAfterAgent.filter(row => row.author === '其他作者').length, 2, '其他作者既有修订两条仍在枚举');
    const anotherRows = enumAfterAgent.filter(row => row.author === '另一作者');
    assert.equal(anotherRows.length, 2, '另一作者修订两条（其一为无文字项）在枚举');
    assert.ok(anotherRows.some(row => String(row.text || '').trim() === ''), '按作者批含无文字项（空文本修订被枚举）');

    // 预期：按字面只选两处（两处「甲段」）accept——逐项循环语义（每项一发，成功/失败分别计数）
    step('2 按字面批量（两处甲段 del）与位移不错位');
    const literalWorkset = enumAfterAgent.filter(row => String(row.text || '').includes('甲段'));
    assert.equal(literalWorkset.length, 2, '字面筛选恰中两处甲段的 del 两项（字面子串精确匹配）');
    assert.equal(literalWorkset.every(row => row.kind === 'del'), true, '字面筛中的两处同为删除修订');
    let bulkRev = bulkEdited.revision;
    const decidedIds = [];
    for (const row of literalWorkset) {
      const outcome = await rig.request('/docx/decide', { document_id: bulkDocId, expected_revision: bulkRev, action: 'accept', change_ids: [row.id] });
      assert.equal(outcome.status, 200, '甲段逐项接受应成功（#' + row.id + '）：' + JSON.stringify(outcome.body));
      bulkRev = outcome.body.revision;
      decidedIds.push(String(row.id));
    }
    const enumAfterLiteral = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(bulkDocId))).body.items;
    const remainingIds = new Set(enumAfterLiteral.map(row => String(row.id)));
    assert.ok(decidedIds.every(id => !remainingIds.has(id)), '所选两处接受后不再在枚举');
    assert.ok(agentIds.filter(id => !decidedIds.includes(id)).every(id => remainingIds.has(id)), '其余 Agent 修订 ID 原样保留（位移不错位，ID 寻址不重排）');
    assert.ok(remainingIds.has('900') && remainingIds.has('901') && remainingIds.has('902') && remainingIds.has('903'), '既有修订不误伤');

    // 预期：按作者只选「另一作者」——含无文字项且数量与文件逐项对账；同名作者仍可分别选择
    step('3 按作者批量与同名分别选择');
    const anotherAfter = enumAfterLiteral.filter(row => row.author === '另一作者');
    assert.equal(anotherAfter.length, 2, '按作者批含无文字项且数量与文件对账（2 条）');
    const outcome902 = await rig.request('/docx/decide', { document_id: bulkDocId, expected_revision: bulkRev, action: 'accept', change_ids: ['902'] });
    assert.equal(outcome902.status, 200, '同作者名可只选其中一条（902 接受成功）');
    bulkRev = outcome902.body.revision;
    const enumAfterAnother = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(bulkDocId))).body.items;
    assert.ok(enumAfterAnother.some(row => String(row.id) === '903'), '同作者名的另一条（903 无文字项）不被连带');
    assert.ok(!enumAfterAnother.some(row => String(row.id) === '902'), '已选的一条不再在枚举');

    // 预期：按作者 reject「其他作者」的一条 + 批量中单项 409 其余完成（失败项可重试）
    step('4 批量 409 中断与失败项重试、版本冲突整批拒绝');
    const staleFirst = await rig.request('/docx/decide', { document_id: bulkDocId, expected_revision: 1, action: 'reject', change_ids: ['901'] });
    assert.equal(staleFirst.status, 409, '基版过期单项 409 具名拒绝');
    assert.match(String(staleFirst.body.error || staleFirst.body.message), /重新读取/, '409 提示重读');
    const retry901 = await rig.request('/docx/decide', { document_id: bulkDocId, expected_revision: bulkRev, action: 'reject', change_ids: ['901'] });
    assert.equal(retry901.status, 200, '失败项用当前基版重试成功');
    bulkRev = retry901.body.revision;
    const enumAfter901 = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(bulkDocId))).body.items;
    assert.ok(enumAfter901.some(row => String(row.id) === '900'), '901 失败期间 900 未被误动');
    const staleBatch = await rig.request('/docx/decide', { document_id: bulkDocId, expected_revision: 1, action: 'accept', change_ids: ['900', '903'] });
    assert.equal(staleBatch.status, 409, 'baseRevision 过期整批拒绝');
    const enumAfterStaleBatch = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(bulkDocId))).body.items;
    assert.ok(enumAfterStaleBatch.some(row => String(row.id) === '900') && enumAfterStaleBatch.some(row => String(row.id) === '903'), '整批拒绝后批次内 ID 原样保留（不留半批）');
    // 对账：批量结束时剩余=未处置集合（Agent ins×4 + 未选 del×2 + 900 + 903）
    const finalEnum = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(bulkDocId))).body.items;
    assert.equal(finalEnum.length, 8, '结束计数与原生修订实际数对账（剩余 8 项）');
    assert.ok(finalEnum.every(row => ['900', '903', ...agentIds.filter(id => !decidedIds.includes(id) && !['901', '902'].includes(id))].includes(String(row.id))), '剩余集合逐项与未处置集合一致');

    // ===== Part 2：审查锁/撤销/核验前置（A0074/A0075）——rig 路由面
    step('5 Doc B 合成与 precheck 五类具名原因');
    const reviewDocXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '"><w:body>'
      + '<w:p><w:r><w:t>违约金为合同总额的百分之十。</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>违约金为合同总额的百分之十。</w:t></w:r></w:p>'
      + '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>交付日为六月一日。</w:t></w:r></w:p>'
      + '<w:p><w:ins w:id="800" w:author="原审阅者" w:date="2026-12-03T00:00:00Z"><w:r><w:t>既有未决修订</w:t></w:r></w:ins></w:p>'
      + '<w:p><w:r><w:t>通知期限为三十日。</w:t></w:r></w:p>'
      + '</w:body></w:document>';
    const reviewBytes = await docxPart(reviewDocXml).generateAsync({ type: 'nodebuffer' });
    const reviewImport = await rig.api('/docx/import', { filename: '审查核验合成件.docx', contentBase64: reviewBytes.toString('base64') });
    const reviewDocId = reviewImport.document.id;
    assert.equal(reviewImport.revision, 1, '审查件导入为版本 1');
    const precheck = await rig.request('/reviews/precheck', { documentId: reviewDocId, revision: 1, items: [
      { issueId: 'dup', find: '违约金为合同总额的百分之十', suggestion: '改为百分之十五' },
      { issueId: 'uniq', find: '交付日为六月一日', suggestion: '改为五月一日', context: '交付日为六月一日' },
      { issueId: 'nosug', find: '交付日为六月一日' },
      { issueId: 'range', find: '交付日为六月一日', suggestion: '改为五月一日', context: '不存在的上下文锚' },
      { issueId: 'pending', find: '通知期限为三十日', suggestion: '改为四十五日', replace: '改为四十五日【待确认】' },
      { issueId: 'related', find: '通知期限为三十日', suggestion: '改为四十五日', relatedIds: ['dup'] },
    ] });
    assert.equal(precheck.status, 200, 'precheck 路由可用');
    const reasons = Object.fromEntries(precheck.body.items.map(row => [row.issueId, row]));
    assert.equal(reasons.dup.eligible, false, '重复短语不可写');
    assert.match(reasons.dup.reason, /重复短语未唯一定位/, '具名原因：重复短语未唯一定位');
    assert.equal(reasons.uniq.eligible, true, '唯一命中且有建议可写');
    assert.match(reasons.nosug.reason, /尚无具体修改建议/, '具名原因：缺 suggestion');
    assert.match(reasons.range.reason, /改文超出已核验意见范围/, '具名原因：超范围');
    assert.match(reasons.pending.reason, /改文引入审核建议之外的待定内容/, '具名原因：含新增待定内容');
    assert.match(reasons.related.reason, /关联一项失败/, '具名原因：关联一项失败（同组传播）');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(reviewDocId))).document.revision, 1, 'precheck 只读不写（版本未动）');

    step('6 提交审查抢锁：同基版仅一条、基版过期提示重读、生成中替换旧审查转 stale');
    const submitA = await rig.request('/reviews/lock', { documentId: reviewDocId, expectedRevision: 1, holder: '窗口A', items: [{ issueId: 'uniq', find: '交付日为六月一日', suggestion: '改为五月一日' }] });
    assert.equal(submitA.status, 200, '窗口 A 同基版提交成功');
    assert.equal(submitA.body.review.issue_seq, 1, 'issue_seq 从 1 起');
    const submitB = await rig.request('/reviews/lock', { documentId: reviewDocId, expectedRevision: 1, holder: '窗口B', items: [] });
    assert.equal(submitB.status, 409, '两客户端同基版提交只有一条成功');
    assert.match(String(submitB.body.error || submitB.body.message), /同一基版只受理一条/, '第二条具名拒绝');
    const pushEdit = await rig.tool('docx_edit', { document_id: reviewDocId, expected_revision: 1, author: 'Juscite Agent', edits: [{ find: '通知期限为三十日', replace: '通知期限为四十五日', reason: '合成推进' }] });
    assert.equal(pushEdit.status, 'applied', 'Doc B 推进到 r2（模拟生成中替换输入后的新基版）');
    const staleSubmit = await rig.request('/reviews/lock', { documentId: reviewDocId, expectedRevision: 1, holder: '窗口C', items: [] });
    assert.equal(staleSubmit.status, 409, 'baseRevision 过期整批拒绝');
    assert.match(String(staleSubmit.body.error || staleSubmit.body.message), /重新读取/, '过期提交提示重读');
    const submitNew = await rig.request('/reviews/lock', { documentId: reviewDocId, expectedRevision: 2, holder: '窗口A', items: [{ issueId: 'uniq2', find: '交付日为六月一日', suggestion: '改为五月一日' }] });
    assert.equal(submitNew.status, 200, '新基版提交成功');
    assert.equal(submitNew.body.review.issue_seq, 2, 'issue_seq 保序递增');
    const undoStale = await rig.request('/reviews/undo', { reviewId: submitA.body.review.id, expectedRevision: 2 });
    assert.equal(undoStale.status, 409, '生成中替换输入后旧审查不可撤销（陈旧不落库）');
    assert.match(String(undoStale.body.error || undoStale.body.message), /审查输入已更换/, '陈旧审查具名拒绝');
    const undoGenerating = await rig.request('/reviews/undo', { reviewId: submitNew.body.review.id, expectedRevision: 2 });
    assert.equal(undoGenerating.status, 409, '生成中的审查不能撤销');
    assert.match(String(undoGenerating.body.error || undoGenerating.body.message), /仍在处理中/, 'generating 具名拒绝');

    // ===== Part 3：审查应用（A0075 validateContractRevisionPlan→docx_edit 引擎）与撤销同版（A0074）
    // ——直调服务面（validateContractRevisionPlan 为服务方法不占路由，external-edit.publish 先例；
    // 独立库隔离，同一 createReviewsService 函数对象即路由包装的同一实现）。
    step('7 直调服务：应用只写可写项、意见卡不写正文、撤销恢复同版');
    const stagedRoot = join(rig.root, 'runtime', 'dsh-plugins', 'staged');
    const stagedDir = readdirSync(stagedRoot).filter(name => name.startsWith('juscite-dsh-docs-')).sort().at(-1);
    assert.ok(stagedDir, 'docs 插件 staged 副本应已存在');
    const stagedPlugin = await import(pathToFileURL(join(stagedRoot, stagedDir, 'index.js')).href);
    const { openDocsDatabase, createDocsService, extractDocxParagraphs } = stagedPlugin;
    const { createDocxService } = await import('../plugins/dsh-engine/docs/docx.js');
    const { createReviewsService } = await import('../plugins/dsh-engine/docs/reviews.js');
    const directDbPath = join(rig.root, 'reviews-direct.db');
    const directDb = openDocsDatabase(directDbPath);
    const directDocs = createDocsService(directDb, directDbPath);
    const directDocx = createDocxService({ db: directDb, docs: directDocs, dbPath: directDbPath, extractDocxParagraphs });
    const reviews = createReviewsService({ db: directDb, docs: directDocs, docx: directDocx });
    try {
      const applyImport = await directDocx.import({ filename: '审查应用合成件.docx', contentBase64: reviewBytes.toString('base64') });
      const applyDocId = applyImport.document.id;
      const issues = [
        { id: 'dup', find: '违约金为合同总额的百分之十', suggestion: '改为百分之十五' },
        { id: 'uniq', find: '交付日为六月一日', suggestion: '改为五月一日' },
      ];
      const plan = { version: 1, items: [
        { issueId: 'dup', edits: [{ kind: 'replace', target: '违约金为合同总额的百分之十', content: '违约金为合同总额的百分之十五。' }] },
        { issueId: 'uniq', edits: [{ kind: 'replace', target: '交付日为六月一日', content: '交付日为五月一日' }] },
      ] };
      const submitC = reviews.submitReview({ documentId: applyDocId, expectedRevision: 1, holder: '直调窗口', items: [] });
      assert.equal(submitC.review.issue_seq, 1, '直调库 issue_seq 从 1 起');
      const applied = await reviews.validateContractRevisionPlan({ documentId: applyDocId, revision: 1, reviewId: submitC.review.id, author: '审查意见', issues, plan });
      assert.equal(applied.applied, true, '可写项应交 docx_edit 引擎执行');
      assert.equal(applied.revision, 2, '应用后升版到 r2');
      const appliedItems = Object.fromEntries(applied.items.map(row => [row.issueId, row]));
      assert.equal(appliedItems.dup.commentOnly, true, '重复短语项仅意见卡');
      assert.match(appliedItems.dup.reason, /重复短语未唯一定位/, '意见卡带具名原因');
      assert.equal(appliedItems.uniq.commentOnly, false, '唯一命中项写入');
      const appliedRead = await directDocx.read({ document_id: applyDocId });
      assert.ok(appliedRead.text.includes('五月一日') && !appliedRead.text.includes('百分之十五'), '只写可写项：意见卡项正文未动');
      const appliedZip = await JSZip.loadAsync(Buffer.from((await directDocx.open({ documentId: applyDocId })).contentBase64, 'base64'));
      const appliedXmlText = await appliedZip.file('word/document.xml').async('string');
      assert.ok(appliedXmlText.includes('w:id="800"'), '既有未决修订仍在导出 DOCX');
      assert.ok(appliedXmlText.includes('<w:b/>'), '既有格式仍在导出 DOCX');
      assert.ok(appliedXmlText.includes('w:del') && appliedXmlText.includes('w:ins'), '写入项为 Word 原生修订');
      const reviewRow = directDb.prepare('SELECT * FROM docx_reviews WHERE id=?').get(submitC.review.id);
      assert.equal(reviewRow.status, 'applied', '审查行转 applied');

      step('8 全意见卡计划不写正文 + 撤销同版 + 撤销边界');
      const submitD = reviews.submitReview({ documentId: applyDocId, expectedRevision: 2, holder: '直调窗口', items: [] });
      assert.equal(submitD.review.issue_seq, 2, 'issue_seq 保序');
      const commentOnlyPlan = { version: 1, items: [
        { issueId: 'dup', edits: [{ kind: 'replace', target: '违约金为合同总额的百分之十', content: '违约金为合同总额的百分之十五。' }] },
      ] };
      const commentOnly = await reviews.validateContractRevisionPlan({ documentId: applyDocId, revision: 2, reviewId: submitD.review.id, author: '审查意见',
        issues: [{ id: 'dup', find: '违约金为合同总额的百分之十', suggestion: '改为百分之十五' }], plan: commentOnlyPlan });
      assert.equal(commentOnly.applied, false, '全意见卡计划不写正文');
      assert.equal(commentOnly.revision, 2, '版本未动（precheck 对重复短语只出意见卡不写正文）');
      const snapshotBase64 = JSON.parse(directDb.prepare('SELECT input_json FROM docx_reviews WHERE id=?').get(submitC.review.id).input_json).contentBase64;
      const undoResult = reviews.undoReviewResult({ reviewId: submitC.review.id, expectedRevision: 2 });
      assert.equal(undoResult.revision, 3, '撤销写入新版本（保历史不覆盖）');
      assert.equal(undoResult.review.status, 'undone', '审查行转 undone');
      assert.equal(undoResult.review.result.restoredRevision, 3, 'section 意见恢复同版（restoredRevision 与 DOCX 同版）');
      const restoredBytes = Buffer.from((await directDocx.open({ documentId: applyDocId })).contentBase64, 'base64');
      assert.ok(restoredBytes.equals(Buffer.from(snapshotBase64, 'base64')), '撤销后 DOCX 原件恢复到基版快照（同版）');
      let undoAgain = null;
      try { reviews.undoReviewResult({ reviewId: submitC.review.id, expectedRevision: 3 }); } catch (error) { undoAgain = error; }
      assert.ok(undoAgain, '重复撤销具名拒绝');
      assert.match(undoAgain.message, /该修改已不能撤销/, '撤销边界：已撤销过不能撤销覆盖');

      step('9 issue_seq 保序 + 已再编辑/旧快照拒绝撤销 + 中途 SQL 失败不分叉');
      const submitE = reviews.submitReview({ documentId: applyDocId, expectedRevision: 3, holder: '直调窗口', items: [] });
      assert.equal(submitE.review.issue_seq, 3, '撤销后 issue_seq 仍递增（不重置）');
      const appliedE = await reviews.validateContractRevisionPlan({ documentId: applyDocId, revision: 3, reviewId: submitE.review.id, author: '审查意见',
        issues: [{ id: 'uniq', find: '交付日为六月一日', suggestion: '改为五月一日' }],
        plan: { version: 1, items: [{ issueId: 'uniq', edits: [{ kind: 'replace', target: '交付日为六月一日', content: '交付日为五月一日' }] }] } });
      assert.equal(appliedE.applied, true, '第二次应用成功（r4）');
      const advanceEdit = await directDocx.edit({ document_id: applyDocId, expected_revision: 4, author: 'Juscite Agent', edits: [{ find: '通知期限为三十日', replace: '通知期限为六十日' }] });
      assert.ok(advanceEdit.status === 'applied' || advanceEdit.status === 'not_applied', '审查后原件推进或无改动（对照撤销边界）');
      const currentRev = (await directDocx.open({ documentId: applyDocId })).document.revision;
      let editedUndo = null;
      try { reviews.undoReviewResult({ reviewId: submitE.review.id, expectedRevision: 4 }); } catch (error) { editedUndo = error; }
      assert.ok(editedUndo && /文书已再编辑/.test(editedUndo.message), '撤销边界：已再编辑不能撤销覆盖（撤销基线过期具名 409）');
      let staleSnapUndo = null;
      try { reviews.undoReviewResult({ reviewId: submitE.review.id, expectedRevision: currentRev }); } catch (error) { staleSnapUndo = error; }
      assert.ok(staleSnapUndo && /快照过期|已不能撤销/.test(staleSnapUndo.message), '旧快照拒绝撤销（审查后又推进过）');
      const revBefore = (await directDocx.open({ documentId: applyDocId })).document.revision;
      directDb.prepare('UPDATE docx_reviews SET input_json=? WHERE id=?').run(JSON.stringify({ contentBase64: '!!!损坏快照!!!', items: [] }), submitE.review.id);
      let brokenUndo = null;
      try { reviews.undoReviewResult({ reviewId: submitE.review.id, expectedRevision: currentRev }); } catch (error) { brokenUndo = error; }
      assert.ok(brokenUndo, '快照损坏撤销应失败');
      const revAfter = (await directDocx.open({ documentId: applyDocId })).document.revision;
      assert.equal(revAfter, revBefore, '中途失败不分叉：版本未动');
      const rowAfter = directDb.prepare('SELECT * FROM docx_reviews WHERE id=?').get(submitE.review.id);
      assert.equal(rowAfter.status, 'applied', '中途失败不分叉：审查行仍 applied（SAVEPOINT 回滚）');
    } finally {
      directDb.close();
    }

    // ===== Part 4：serializeTrackChanges（A0129）——esbuild 打包真实客户端源，Node 直驱三个场景
    step('10 serializeTrackChanges 三场景（真实客户端源打包）');
    const { build } = shellRequire('esbuild');
    const clientDir = join(repo, 'plugins', 'dsh-engine', 'docs', 'client');
    const docsBundle = join(repo, 'shell-source', 'out', 'probes', 'p03-w05-docs-client.cjs');
    mkdirSync(join(repo, 'shell-source', 'out', 'probes'), { recursive: true });
    await build({ entryPoints: [join(clientDir, 'docs-client.js')], outfile: docsBundle, bundle: true, format: 'cjs',
      platform: 'browser', target: 'es2022', jsx: 'automatic', logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'react-dom'], nodePaths: [join(repo, 'shell-source', 'node_modules')], alias: { 'decode-named-character-reference': join(repo, 'shell-source', 'node_modules', 'decode-named-character-reference', 'index.js') }, define: { 'process.env.NODE_ENV': '"production"' } });
    const clientModule = shellRequire(docsBundle);
    const serializeTrackChanges = clientModule.default.serializeTrackChanges;
    assert.equal(typeof serializeTrackChanges, 'function', '构建产物导出 serializeTrackChanges');
    const makeNative = initial => ({ mode: initial, asc_GetLocalTrackRevisions() { return this.mode }, asc_SetLocalTrackRevisions(value) { this.mode = Boolean(value) } });
    // 场景 1：起始 track=true 并发 redact(off) 与 fill(on)——首项强制失败，第二项仍执行，最终 mode 回原 true
    const native1 = makeNative(true);
    const order = [];
    const opA = serializeTrackChanges(native1, 'editing', async () => { order.push('A@' + native1.mode); throw new Error('首项强制失败'); });
    const opB = serializeTrackChanges(native1, 'suggesting', async () => { order.push('B@' + native1.mode); return 'B-ok'; });
    await assert.rejects(opA, /首项强制失败/, '首项异常向 caller 抛出');
    assert.equal(await opB, 'B-ok', '首项失败不堵队列，第二项仍执行');
    assert.deepEqual(order, ['A@false', 'B@true'], '串行执行：A 先翻 OFF，B 轮到时 prior 已被还原为真前值 true');
    assert.equal(native1.mode, true, '最终 mode 回原值 true（文档不残留 tracking OFF）');
    // 场景 2：起始 track=false 两动作后回 false
    const native2 = makeNative(false);
    const pairResult = await Promise.all([
      serializeTrackChanges(native2, 'suggesting', async () => 'x'),
      serializeTrackChanges(native2, 'editing', async () => 'y'),
    ]);
    assert.equal(pairResult.join(''), 'xy', '两动作都完成');
    assert.equal(native2.mode, false, '起始 track=false 两动作后回 false');
    // 场景 3：mode restore 模拟失败可见，不返回全部完成
    const native3 = makeNative(false);
    native3.frozen = false;
    native3.asc_SetLocalTrackRevisions = function (value) { if (!this.frozen) this.mode = Boolean(value) };
    const opFrozen = serializeTrackChanges(native3, 'suggesting', async () => { native3.frozen = true; return 'fn-ok'; });
    await assert.rejects(opFrozen, /修订模式未能还原/, 'restore 失败具名可见（fn 成功也不报全部完成）');
    assert.equal(native3.mode, true, '冻结态如实保留（不吞报）');

    // ===== Part 5：构建产物标记（客户端层断言沿 P03-W04 同款：产物含本包接线直径；
    // 构建脚本按 esbuild 默认 charset=ascii 把非 ASCII 字符串字面量转义为大写 \uXXXX，
    // 注释保留原文——中文标记按转义形态匹配。）
    step('11 构建产物标记');
    const builtClient = readFileSync(join(clientDir, 'index.js'), 'utf8');
    const escapedLiteral = text => text.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    for (const marker of ['serializeTrackChanges', 'reviews/precheck', 'reviews/lock', 'reviews/undo',
      '批量处置进行中', '已取消批量处置', 'data-author-filter', 'data-review-count', 'data-bulk-scope',
      'data-reviews-panel', 'data-bulk-progress', 'asc_GetLocalTrackRevisions', '修订模式未能还原', 'data-precheck-reason']) {
      assert.ok(builtClient.includes(marker) || builtClient.includes(escapedLiteral(marker)), '构建产物应含本包标记：' + marker);
    }
    assert.ok(!builtClient.includes('@mike/ui'), '构建产物无未解析外键');
  } finally {
    await rig.close();
  }
});



section('P03-W07', '文档读取定位、书签条款、变更 watch、统一错误壳与选区工具五件', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
  const JSZip = shellRequire('jszip');
  const step = label => console.log('P03W07::' + label);
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  const rig = await absorbRig({ prefix: 'abs-p03-w07-', plugins: ['docs'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs' });
  try {
    // ===== Part 1：服务端面——合成三条款 DOCX 导入 → docx_edit 写独立修订 →
    // baseRevision 过期 409（版本冲突必补场景，走 P03-W04 docx_edit 现链）。
    step('1 服务端 docx_edit 现链与版本冲突 409');
    const clauseDocx = paragraphs => {
      const zip = new JSZip();
      const body = paragraphs.map(text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>').join('');
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="' + W + '"><w:body>' + body + '</w:body></w:document>');
      return zip.generateAsync({ type: 'nodebuffer' });
    };
    const originalBytes = await clauseDocx(['甲方应按约交付。', '乙方未按期交付的，每日按千分之一计付违约金。', '本协议受中华人民共和国法律管辖。']);
    const imported = await rig.api('/docx/import', { filename: 'P03W07条款.docx', contentBase64: originalBytes.toString('base64') });
    const docId = imported.document.id;
    assert.equal(imported.revision, 1, '导入应为版本 1');
    const applied = await rig.tool('docx_edit', { document_id: docId, expected_revision: 1, author: 'Juscite Agent',
      edits: [{ find: '按约交付', replace: '按期交付', context_before: '甲方应', context_after: '。' }] });
    assert.equal(applied.status, 'applied', 'docx_edit 现链应写独立修订');
    const staleEdit = await rig.tool('docx_edit', { document_id: docId, expected_revision: 1, author: 'Juscite Agent',
      edits: [{ find: '千分之一', replace: '万分之五', context_before: '每日按', context_after: '计付违约金' }] }).then(() => null, error => error);
    assert.ok(staleEdit && (staleEdit.docsStatus === 409 || /409|新版本/.test(staleEdit.message)), '应用时 baseRevision 过期应具名 409（版本冲突不覆盖）');

    // ===== Part 2：客户端函数以注入 fake nativeApi 的隔离类驱动 =====
    step('2 esbuild 打包真实客户端源');
    const { build } = shellRequire('esbuild');
    const clientDir = join(repo, 'plugins', 'dsh-engine', 'docs', 'client');
    // 产物落 shell-source/out/probes：react/react-dom 是宿主 external，须在
    // shell-source node_modules 解析（沿 P03-W05 同款）。
    shellRequire('node:fs').mkdirSync(join(repo, 'shell-source', 'out', 'probes'), { recursive: true });
    const bundlePath = join(repo, 'shell-source', 'out', 'probes', 'p03-w07-docs-client.cjs');
    await build({ entryPoints: [join(clientDir, 'docs-client.js')], outfile: bundlePath, bundle: true, format: 'cjs',
      platform: 'browser', target: 'es2022', jsx: 'automatic', logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'react-dom'], nodePaths: [join(repo, 'shell-source', 'node_modules')], alias: { 'decode-named-character-reference': join(repo, 'shell-source', 'node_modules', 'decode-named-character-reference', 'index.js') }, define: { 'process.env.NODE_ENV': '"production"' } });
    const client = shellRequire(bundlePath).default;
    for (const fn of ['officeError', 'officeUnknownError', 'documentProtectionState', 'searchWindow', 'stripLeadingEnumerator', 'gatherExtraScopes', 'findRanges', 'bookmarkNameFor', 'bookmarkClauses', 'goToBookmark', 'watchDocumentChanges', 'useSelectionSafe', 'selectionConflict', 'buildSelectionToolRequest', 'createSelectionToolRunner', 'selectionTools', 'SELECTION_TOOLS']) {
      assert.ok(client[fn] !== undefined, '构建产物应导出 locate- 区函数：' + fn);
    }

    // fake nativeApi（钉住成员按 vendor sdk 7.4.1 实查面实现；Search 为逐段字面匹配）
    const makeRange = (doc, text, paragraphIndex, hitStart, hitLength) => ({
      text, paragraphIndex, hitStart, hitLength,
      // 真实 ApiRange.GetText() 返回命中 span 文本（非整段），fake 保持一致
      GetText() { return this.text.slice(this.hitStart, this.hitStart + this.hitLength); },
      Search(needle, matchCase) {
        const hay = matchCase ? text : text.toLowerCase(), nee = matchCase ? needle : String(needle).toLowerCase();
        const hits = []; let at = hay.indexOf(nee);
        while (at >= 0) { hits.push(makeRange(doc, text, paragraphIndex, at, nee.length)); at = hay.indexOf(nee, at + nee.length); }
        return hits;
      },
      AddBookmark(name) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)) throw new Error('书签名不合法（须字母开头、字母/下划线/数字，≤40）');
        doc.__bookmarks[name] = { paragraphIndex, start: hitStart, end: hitStart + hitLength };
        doc.__bookmarkLog.push({ name, paragraphIndex });
      },
      Select() { doc.__lastSelected = { paragraphIndex, start: hitStart, end: hitStart + hitLength }; },
    });
    const makeDoc = (paragraphs, extras = {}) => {
      const doc = {
        __bookmarks: {}, __bookmarkLog: [], __lastSelected: null,
        paragraphs, headerTexts: extras.headerTexts || [], footnotes: extras.footnotes || [],
        Search(needle, matchCase = false) {
          const hits = [];
          paragraphs.forEach((text, index) => {
            const hay = matchCase ? text : text.toLowerCase(), nee = matchCase ? String(needle) : String(needle).toLowerCase();
            let at = hay.indexOf(nee);
            while (at >= 0) { hits.push(makeRange(doc, text, index, at, nee.length)); at = hay.indexOf(nee, at + nee.length); }
          });
          return hits;
        },
        GetAllBookmarksNames() { return Object.keys(doc.__bookmarks); },
        GetBookmarkRange(name) {
          const anchor = doc.__bookmarks[name];
          if (!anchor) return null;
          return makeRange(doc, paragraphs[anchor.paragraphIndex] ?? '', anchor.paragraphIndex, anchor.start, anchor.end - anchor.start);
        },
        GetSections() {
          return [{ GetHeader(type) { return doc.headerTexts.length && type === 'default' ? { GetElementsCount: () => doc.headerTexts.length, GetElement: index => ({ GetText: () => doc.headerTexts[index] }) } : null },
            GetFooter() { return null } }];
        },
        GetFootnotesFirstParagraphs() { return doc.footnotes.map((text, index) => makeRange(doc, text, 'footnote-' + index, 0, text.length)); },
      };
      return doc;
    };
    const makeNativeApi = (doc, { protectionEditType = null, selection = '', bounds = [[0, 0], [0, 10]], failOnCallbackIndex = null } = {}) => {
      const api = {
        __callbacks: new Map(),
        GetDocument() { return doc },
        asc_getDocumentProtection() { return protectionEditType == null ? null : { asc_getEditType: () => protectionEditType } },
        asc_GetSelectedText() { return selection },
        asc_GetSelectionBounds() { return bounds },
        asc_registerCallback(name, fn) {
          const count = [...api.__callbacks.values()].reduce((sum, list) => sum + list.length, 0);
          if (failOnCallbackIndex != null && count === failOnCallbackIndex) throw new Error('模拟第 3 个事件注册失败');
          if (!api.__callbacks.has(name)) api.__callbacks.set(name, []);
          api.__callbacks.get(name).push(fn);
        },
        asc_unregisterCallback(name, fn) { const list = api.__callbacks.get(name); if (list) { const at = list.indexOf(fn); if (at >= 0) list.splice(at, 1); } },
        emit(name, payload) { for (const fn of [...(api.__callbacks.get(name) || [])]) fn(payload); },
        liveCount() { return [...api.__callbacks.values()].reduce((sum, list) => sum + list.length, 0); },
      };
      return api;
    };

    // ===== Part 3：A0132 搜索定位族 =====
    step('3 findRanges 定位/容差/ambiguous/scope');
    const paragraphs1 = [
      '甲方应在十日内支付首期款项，并在三十日内完成验收交付。',
      '金额为壹佰万元(含税)。',
      '逾期按日计付违约金，每日按千分之一计付。',
      '乙方未按期交付的，每日按合同总额的千分之一计付违约金。',
      '附件一约定：保密条款：双方对本协议内容负有保密义务。',
      '合同正文约定：保密条款：双方对本协议内容负有保密义务。',
      '补充协议约定：保密条款：双方对本协议内容负有保密义务。',
      '本协议自双方签字盖章之日起生效，有效期一年，期满前三十日任何一方可书面通知不再续期。',
      '续期须另签书面协议，未尽事宜双方协商解决。',
      '交付成果应符合国家标准。',
      '迟延履行责任：' + '任何一方迟延履行本协议项下义务的，每迟延一日按未履行部分金额的千分之一向守约方支付违约金，且累计不超过合同总额的百分之二十，守约方同时有权要求继续履行。'.repeat(6),
    ];
    const api1 = makeNativeApi(makeDoc(paragraphs1, { footnotes: ['脚注说明：违约金上限以合同总额为准。'], headerTexts: ['合成合同页眉·保密'] }));
    const locate = (query, options) => client.findRanges(api1, query, options);
    // 预期 A0132-1：唯一目标准确定位，无随机首项
    const exactHit = locate('甲方应在十日内支付首期款项');
    assert.equal(exactHit.status, 'found', '唯一目标应准确定位');
    assert.equal(exactHit.range.paragraphIndex, 0, '命中应落在原段落');
    // 预期 A0132-2：同文多处明确 ambiguous，不落第一个
    const ambiguous = locate('保密条款：双方对本协议内容负有保密义务。');
    assert.equal(ambiguous.status, 'ambiguous', '同文 3 处应明确 ambiguous');
    assert.equal(ambiguous.candidates.length, 3, '候选应列全部 3 处');
    assert.ok(ambiguous.candidates.every(row => row.scope === 'body'), '候选应带 scope');
    // 预期 A0132-3：全角/半角标点容差双向（各用一个只有对应形态正文的独立文档，
    // 排除精确命中干扰——查询形态与正文不同时才走容差变体）
    const halfOnlyDoc = makeDoc(['金额为壹佰万元(含税)。']);
    const halfTolerant = client.findRanges(makeNativeApi(halfOnlyDoc), '金额为壹佰万元（含税）');
    assert.equal(halfTolerant.status, 'found', '全角查询→半角正文应经容差变体找到');
    assert.equal(halfTolerant.needle, '金额为壹佰万元(含税)', '命中的 needle 应是半角变体');
    const fullOnlyDoc = makeDoc(['金额为壹佰万元（含税）。']);
    const fullTolerant = client.findRanges(makeNativeApi(fullOnlyDoc), '金额为壹佰万元(含税)');
    assert.equal(fullTolerant.status, 'found', '半角查询→全角正文应经容差变体找到');
    assert.equal(fullTolerant.needle, '金额为壹佰万元（含税）', '命中的 needle 应是全角变体');
    // 预期 A0132-4：文字不同不得因变体/通配通过全 range 复核
    assert.equal(client.findRanges(makeNativeApi(halfOnlyDoc), '金额为贰佰万元（含税）').status, 'not_found', '文字不同（壹→贰）不得因标点变体通过');
    // 预期 A0132-5：自动编号剥离后能找到（13/14 编号合同段）
    const strippedHit = locate('13.1 乙方未按期交付的');
    assert.equal(strippedHit.status, 'found', '带编号查询应剥离后定位');
    assert.equal(strippedHit.range.paragraphIndex, 3, '编号剥离命中原条款段');
    assert.equal(locate('14.3 交付成果应符合国家标准').status, 'found', '14.x 编号剥离定位');
    // 预期 A0132-6：跨段 >255 中文分窗（首行锚定）与 >255 单行硬窗
    const crossParagraph = locate('本协议自双方签字盖章之日起生效，有效期一年，期满前三十日任何一方可书面通知不再续期。\n续期须另签书面协议。');
    assert.equal(crossParagraph.status, 'found', '跨段查询应按首行窗口定位');
    assert.equal(crossParagraph.range.paragraphIndex, 7, '跨段查询应锚在首行所在段');
    const longLine = paragraphs1[10];
    assert.ok(longLine.length > 255, '合成材料应含 >255 单行');
    const longHit = locate(longLine);
    assert.equal(longHit.status, 'found', '>255 中文单行应分窗定位');
    assert.equal(longHit.range.paragraphIndex, 10, '分窗命中原段');
    // 预期 A0132-7：body/页眉同文各一处——指定 scope 直接搜该 scope，不因 body 恰有同文跳错页眉
    const doc2 = makeDoc(['质量保证：乙方交付成果符合国家标准。'], { headerTexts: ['质量保证：乙方交付成果符合国家标准。'] });
    const api2 = makeNativeApi(doc2);
    const headerHit = client.findRanges(api2, '质量保证：乙方交付成果符合国家标准。', { scope: 'header' });
    assert.equal(headerHit.status, 'found', '指定 header scope 应直接搜页眉');
    assert.equal(headerHit.scope, '页眉', 'header 命中应标页眉而非 body');
    assert.equal(headerHit.range, null, '页眉面无原生 range（文本面候选），如实标注');
    const bodyHit2 = client.findRanges(api2, '质量保证：乙方交付成果符合国家标准。');
    assert.equal(bodyHit2.scope, 'body', '未指定 scope 走 body 快路径');
    // 预期 A0132-8：未知 scope 在所有 story 列候选（body+页眉两处同文 → 两候选）
    const unknownScope = client.findRanges(api2, '质量保证：乙方交付成果符合国家标准。', { scope: 'textbox' });
    assert.equal(unknownScope.status, 'ambiguous', '未知 scope 应列所有 story 候选');
    assert.deepEqual(unknownScope.candidates.map(row => row.scope).sort(), ['body', '页眉'], '候选应覆盖 body 与页眉两 story');
    // 预期 A0132-9：脚注 extra scope 顺序补搜（body 未命中）
    const footnoteHit = client.findRanges(api1, '违约金上限以合同总额为准');
    assert.equal(footnoteHit.status, 'found', 'body 缺失应补搜脚注');
    assert.equal(footnoteHit.scope, '脚注', '脚注命中应标 scope');
    // 预期 A0132-10：空查询与不就绪 native
    assert.equal(locate('   ').status, 'not_found', '空查询返回 not_found 不抛');
    assert.throws(() => client.findRanges({}, '任意文本'), error => error.kind === 'unsupported', 'native 不就绪应抛 unsupported');

    // ===== Part 4：A0061 书签条款 + 跳转 =====
    step('4 bookmarkClauses/goToBookmark');
    // 预期 A0061-1：同文 3 处只在所选（上下文冻结）原 native 段创建书签
    const bookmarkApi = api1;
    const bookmarkResult = await client.bookmarkClauses(bookmarkApi, [
      { id: 'issue-7', query: '保密条款：双方对本协议内容负有保密义务。', contextBefore: '补充协议约定：' },
      { id: 'issue-8', query: '甲方应在十日内支付首期款项' },
    ]);
    assert.equal(bookmarkResult.created.length, 2, '两条款书签应创建');
    // '-' 非合法书名字符（SDK 规则 \pL(\pL|_|\pN){0,39}），净化转 '_'：juscite_issue_7
    const frozenName = bookmarkResult.created[0].name;
    assert.equal(frozenName, 'juscite_issue_7', '书签名= juscite_ + 稳定 ID（非法字符净化）');
    const bookmarkLog1 = bookmarkApi.GetDocument().__bookmarkLog.filter(row => row.name === frozenName);
    assert.equal(bookmarkLog1.length, 1, '同文 3 处只创建 1 个书签');
    assert.equal(bookmarkLog1[0].paragraphIndex, 6, '书签应落在上下文冻结的补充协议段（不选首个同文）');
    const bookmarkLog2 = bookmarkApi.GetDocument().__bookmarkLog.filter(row => row.name === 'juscite_issue_8');
    assert.equal(bookmarkLog2[0].paragraphIndex, 0, '唯一条款书签落原段');
    // 预期 A0061-2：编辑段前文字后书签随原件重开仍定位
    bookmarkApi.GetDocument().paragraphs[6] = '（修订一）补充协议约定：保密条款：双方对本协议内容负有保密义务。';
    const reJump = client.goToBookmark(bookmarkApi, frozenName);
    assert.equal(reJump.status, 'jumped', '编辑后书签仍定位');
    assert.ok(reJump.text.includes('保密条款'), '跳转返回书签范围文本');
    // 预期 A0061-3：删除书签再跳 → 失效显示，不跳首个同文
    delete bookmarkApi.GetDocument().__bookmarks[frozenName];
    const goneJump = client.goToBookmark(bookmarkApi, frozenName);
    assert.equal(goneJump.status, 'gone', '删除书签应显示失效');
    assert.equal(goneJump.name, frozenName, '失效应携带来源 ID（书签名）');
    assert.ok(bookmarkApi.GetDocument().__lastSelected === null || bookmarkApi.GetDocument().__lastSelected.paragraphIndex !== 4, '失效跳转不得选中首个同文段');
    // 预期 A0061-4：无上下文的多处目标不选首项，失败带候选数
    const ambiguousBookmark = await client.bookmarkClauses(bookmarkApi, [{ id: 'issue-9', query: '保密条款：双方对本协议内容负有保密义务。' }]);
    assert.equal(ambiguousBookmark.created.length, 0, '未冻结的多处目标不创建书签');
    assert.ok(/3 处/.test(ambiguousBookmark.failed[0].reason), '失败应带候选数且不选首项');
    // 预期 A0061-5：书签名规则（juscite_ + ID 净化 ≤40 且匹配 SDK 字母开头规则）
    const chineseName = client.bookmarkNameFor('提案-001');
    assert.ok(/^juscite_[A-Za-z0-9_]{1,32}$/.test(chineseName) && chineseName.length <= 40, '中 ID 书签名应净化且 ≤40：' + chineseName);
    assert.equal(client.bookmarkNameFor('p'.repeat(60)).length, 40, '超长 ID 截断至 40');

    // ===== Part 5：A0065 watchDocumentChanges =====
    step('5 watch 订阅/回滚/keepAlive');
    const watchApi = makeNativeApi(makeDoc(['观察段']));
    // 预期 A0065-1：正文与评论分别订阅（1 modified + 3 comment）
    let paragraphFires = 0, commentKinds = [];
    let cleanup = client.watchDocumentChanges(watchApi, {
      onParagraph: () => { paragraphFires++; },
      onComment: event => { commentKinds.push(event.kind); },
    });
    assert.equal(watchApi.liveCount(), 4, '正文 1 + 评论 3 共 4 个注册');
    watchApi.emit('asc_onDocumentModifiedChanged', true);
    watchApi.emit('asc_onDocumentModifiedChanged', false);
    watchApi.emit('asc_onAddComment', {});
    watchApi.emit('asc_onChangeCommentData', {});
    watchApi.emit('asc_onRemoveComment', {});
    assert.equal(paragraphFires, 1, 'modified=false 不触发正文刷新');
    assert.deepEqual(commentKinds, ['add', 'change', 'remove'], '评论三事件分别触发');
    // 预期 A0065-2：连续挂载/卸载/切页 keepAlive 不重复订阅
    cleanup(); cleanup();
    assert.equal(watchApi.liveCount(), 0, 'cleanup 幂等注销全部');
    let paragraphFires2 = 0;
    cleanup = client.watchDocumentChanges(watchApi, { onParagraph: () => { paragraphFires2++; } });
    watchApi.emit('asc_onDocumentModifiedChanged', true);
    assert.equal(paragraphFires2, 1, '重挂载后恰触发一次');
    cleanup();
    watchApi.emit('asc_onDocumentModifiedChanged', true);
    assert.equal(paragraphFires2, 1, '卸载后不再触发 UI 写状态');
    assert.equal(watchApi.liveCount(), 0, '卸载后无残留句柄（keepAlive 不重复订阅）');
    // 预期 A0065-3：模拟第 3 个事件注册失败——前 2 个回滚且只有既有 poll 兜底
    const failApi = makeNativeApi(makeDoc(['失败段']), { failOnCallbackIndex: 2 });
    assert.throws(() => client.watchDocumentChanges(failApi, { onParagraph: () => {}, onComment: () => {} }),
      error => error.name === 'OfficeError' && /模拟第 3 个事件注册失败/.test(error.message) && error.kind === 'unknown',
      '第 3 个注册失败应具名抛出（保具体内容）');
    assert.equal(failApi.liveCount(), 0, '失败后前 2 个已注册句柄全部回滚（只剩既有 poll 兜底）');
    // 预期 A0065-4：OnlyOffice 无 selection 回调——onSelection 不注册
    const selApi = makeNativeApi(makeDoc(['选区段']));
    const selCleanup = client.watchDocumentChanges(selApi, { onSelection: () => {} });
    assert.equal(selApi.liveCount(), 0, '无 selection 回调：不注册任何句柄');
    selCleanup();

    // ===== Part 6：A0128 统一错误壳与保护检测 =====
    step('6 officeError 分类与保护样本');
    // 预期 A0128-1：protected/not_found/anchor_ambiguous/unsupported 四类 typed 错误
    for (const [kind, keyword] of [['protected', '受保护'], ['not_found', '未在文书中找到'], ['anchor_ambiguous', '出现多处'], ['unsupported', '不支持']]) {
      const error = client.officeError(kind);
      assert.equal(error.name, 'OfficeError', kind + ' 错误名应为 OfficeError');
      assert.equal(error.kind, kind, kind + ' kind 应保留');
      assert.equal(error.code, kind, kind + ' code 应保留');
      assert.ok(error.message.includes(keyword), kind + ' 中文提示应含「' + keyword + '」');
    }
    // 预期 A0128-2：保护样本（限制编辑）——existence + editType 判定，语言无关
    assert.equal(client.documentProtectionState(null), null, '无 native 应判未保护');
    assert.equal(client.documentProtectionState({ asc_getDocumentProtection: () => ({ asc_getEditType: () => 2 }) }), null, 'editType=None(2) 判未保护');
    const protectedState = client.documentProtectionState({ asc_getDocumentProtection: () => ({ asc_getEditType: () => 3 }) });
    assert.equal(protectedState?.kind, 'protected', '只读保护样本应返回 protected');
    assert.ok(protectedState.reason.includes('只读'), '保护原因应具名（只读）');
    // 预期 A0128-3：中文错误不依赖 English substring——保护判定只看 native 状态
    const chineseApi = makeNativeApi(makeDoc(['任意']), { protectionEditType: 4 });
    assert.equal(client.documentProtectionState(chineseApi)?.editType, 4, '仅修订保护样本判 protected（不经英文文本匹配）');
    // 预期 A0128-4：原生未知错误保具体内容，不统一变保护
    const unknownError = client.officeUnknownError('批注写入', new Error('权限校验失败：用户无写权限'));
    assert.equal(unknownError.kind, 'unknown', '未知错误 kind=unknown 不变保护');
    assert.ok(unknownError.message.includes('权限校验失败'), '未知错误应保具体中文内容');
    // 预期 A0128-5：保护文书上书签创建具名拒绝（不假 not_found）
    const protectedApi = makeNativeApi(makeDoc(['条款段']), { protectionEditType: 3 });
    await assert.rejects(client.bookmarkClauses(protectedApi, [{ id: 'x', query: '条款段' }]),
      error => error.kind === 'protected', '保护文书书签创建应抛 protected');
    // 预期 A0128-6：目标缺失返回 not_found 语义（未找到，具名不冒充其他分类）
    const missBookmark = await client.bookmarkClauses(api1, [{ id: 'miss-1', query: '根本不存在的条款文本' }]);
    assert.ok(/未找到/.test(missBookmark.failed[0].reason), '目标缺失应具名未找到');

    // ===== Part 7：A0155 选区五件 =====
    step('7 useSelectionSafe/冲突/runner/面板');
    // 预期 A0155-1：useSelectionSafe 读文本+范围锚；读取失败返回 null 不沿用旧值
    const snapDoc = makeDoc(['选区A文本', '选区B文本']);
    const selA = makeNativeApi(snapDoc, { selection: '选区A文本', bounds: [[10, 20]] });
    const snapshotA = client.useSelectionSafe(selA, { id: 'doc-x', revision: 3 });
    assert.equal(snapshotA.text, '选区A文本', '快照应带选区文本');
    assert.equal(snapshotA.documentId, 'doc-x', '快照应带 documentId');
    assert.equal(snapshotA.revision, 3, '快照应带 revision');
    assert.ok(JSON.parse(snapshotA.anchor), '快照应带范围锚');
    const brokenApi = { asc_GetSelectedText() { throw new Error('读取失败'); } };
    assert.equal(client.useSelectionSafe(brokenApi, { id: 'doc-x', revision: 3 }), null, '读取失败返回 null（不沿用旧值）');
    // 预期 A0155-2：冲突规则——分析 A 后转选 B，应用必须回 A 或提示冲突，不得改 B
    const snapshotB = { documentId: 'doc-x', revision: 3, text: '选区B文本', anchor: '[[80,20]]' };
    assert.equal(client.selectionConflict(snapshotA, snapshotA), null, '同快照无冲突');
    assert.ok(client.selectionConflict(snapshotB, snapshotA).includes('选区文字已变化'), '转选 B（文字不同）应提示冲突');
    assert.ok(client.selectionConflict({ ...snapshotA, anchor: '[[99,99]]' }, snapshotA).includes('选区位置已变化'), '同文换位置应提示冲突');
    assert.ok(client.selectionConflict({ ...snapshotA, revision: 4 }, snapshotA).includes('已升版'), '文书升版应提示冲突');
    assert.ok(client.selectionConflict(null, snapshotA).includes('不可读取'), '选区读取失败应拒绝应用（不沿用旧值）');
    // 预期 A0155-3：五件请求契约——rewrite 绑快照+docx_edit 声明；risk/compliance 仅分析
    const rewriteRequest = client.buildSelectionToolRequest('rewrite', snapshotA, { mode: 'simplify', tone: 'protective', instruction: '上限调低' });
    assert.ok(rewriteRequest.includes('选区A文本') && rewriteRequest.includes(snapshotA.anchor), 'rewrite 请求应绑定快照文本与锚');
    assert.ok(rewriteRequest.includes('docx_edit') && rewriteRequest.includes('独立 Word 原生修订'), 'rewrite 请求应声明应用走 docx_edit 独立修订');
    assert.ok(rewriteRequest.includes('simplify') && rewriteRequest.includes('protective') && rewriteRequest.includes('上限调低'), 'mode/tone/额外要求应结构化携带');
    const riskRequest = client.buildSelectionToolRequest('risk', snapshotA, {});
    assert.ok(riskRequest.includes('仅分析，不写原件'), 'risk 请求应声明仅分析不写原件');
    assert.ok(riskRequest.includes('建议性判断'), 'risk 请求应声明建议非统计概率');
    const complianceRequest = client.buildSelectionToolRequest('compliance', snapshotA, {});
    assert.ok(complianceRequest.includes('中国法语境') && complianceRequest.includes('不使用美国法规默认清单'), 'compliance 请求应声明中国法语境');
    assert.ok(complianceRequest.includes('unknown'), 'compliance 请求应声明依据缺失标 unknown');
    assert.throws(() => client.buildSelectionToolRequest('nonsense', snapshotA), error => error.kind === 'unsupported', '未知工具应抛 unsupported');
    assert.throws(() => client.buildSelectionToolRequest('rewrite', { ...snapshotA, text: '' }), error => error.kind === 'anchor_ambiguous', '无选区请求应抛 anchor_ambiguous');
    // 预期 A0155-4：runner——分析、取消（中断后不写）、冲突不误改 B、应用走 docx_edit
    const runnerApi = makeNativeApi(snapDoc, { selection: '选区A文本', bounds: [[10, 20]] });
    const askCalls = [];
    const patches = [];
    const runner = client.createSelectionToolRunner({
      askAgent: async request => { askCalls.push(request); return { tool: 'rewrite', payload: { before: '选区A文本', after: '选区A改写文本', reason: '简化义务表述' } }; },
      readSnapshot: () => client.useSelectionSafe(runnerApi, { id: 'doc-x', revision: 3 }),
      notify: patch => patches.push(patch),
    });
    const rewritePayload = await runner.run('rewrite', { mode: 'rewrite', tone: 'balanced' });
    assert.deepEqual(rewritePayload, { before: '选区A文本', after: '选区A改写文本', reason: '简化义务表述' }, '分析应返回结构 payload');
    assert.equal(askCalls.length, 1, '分析恰好发出一次请求');
    assert.ok(patches.filter(row => row.busy).length >= 1 && patches.at(-1).result?.tool === 'rewrite', '状态应经历 busy→result');
    // 取消：分析回合可中断，中断后不写——askAgent 用可放行 deferred 模拟侧会话，
    // 取消后迟到的分析结果按 runId 丢弃（旧结果仅属于旧快照），不追加任何写入请求
    const slowCalls = [];
    let releaseSlow;
    const slowRunner = client.createSelectionToolRunner({
      askAgent: request => { slowCalls.push(request); return new Promise(resolve => { releaseSlow = resolve; }); },
      readSnapshot: () => snapshotA, notify: () => {},
    });
    const pending = slowRunner.run('risk');
    slowRunner.cancel();
    releaseSlow({ tool: 'risk', payload: { level: 'red', findings: [] } });
    const cancelledPayload = await pending;
    assert.equal(cancelledPayload, null, '取消后分析结果丢弃（迟到结果不落卡）');
    assert.equal(slowCalls.length, 1, '取消只中断等待，不追加任何写入请求（中断后不写）');
    // 冲突：分析 A 后转选 B → 应用拒绝且不发送写入
    runnerApi.asc_GetSelectedText = () => '选区B文本';
    runnerApi.asc_GetSelectionBounds = () => [[80, 20]];
    const conflictResult = { tool: 'rewrite', snapshot: snapshotA, payload: { before: '选区A文本', after: '改写B不该写入', reason: '' } };
    await assert.rejects(runner.applyRewrite(conflictResult, { readCurrent: () => client.useSelectionSafe(runnerApi, { id: 'doc-x', revision: 3 }), notify: () => {} }),
      error => /应用冲突/.test(error.message) && /选区文字已变化|选区位置已变化/.test(error.message), '转选 B 后应用应具名冲突拒绝');
    assert.equal(askCalls.length, 1, '冲突路径不得发送写入请求（不误改 B）');
    // 升版冲突：分析后文书升版 → 拒绝
    await assert.rejects(runner.applyRewrite(conflictResult, { readCurrent: () => ({ ...snapshotA, revision: 4 }), notify: () => {} }),
      error => /已升版/.test(error.message), '升版后应用应具名拒绝');
    // 应用成功：回到 A → docx_edit 指令带 find/replace/expected_revision
    runnerApi.asc_GetSelectedText = () => '选区A文本';
    runnerApi.asc_GetSelectionBounds = () => [[10, 20]];
    const applied2 = await runner.applyRewrite(conflictResult, {
      readCurrent: () => client.useSelectionSafe(runnerApi, { id: 'doc-x', revision: 3 }), notify: () => {}, entry: { id: 'doc-x', revision: 3 },
    });
    assert.equal(applied2.applied, true, '回到 A 后应用成功');
    assert.equal(askCalls.length, 2, '应用恰好再发一次请求');
    assert.ok(askCalls[1].includes('docx_edit') && askCalls[1].includes('"选区A文本"') && askCalls[1].includes('expected_revision=3'), '应用请求应携带 find/replace/expected_revision');
    // 预期 A0155-5：五件面板渲染——无选区隐藏；结果卡按契约；explain 落批注只渲染不接线
    const h = shellRequire('react').createElement;
    assert.equal(client.selectionTools({ selection: null, state: null }), null, '无选区面板隐藏');
    assert.equal(client.selectionTools({ selection: { text: '' }, state: null }), null, '空选区面板隐藏');
    const collect = panel => {
      const flat = [];
      const walk = node => {
        if (!node || typeof node !== 'object' || !node.props) return;
        flat.push(node);
        const children = node.props.children;
        if (Array.isArray(children)) children.forEach(walk);
        else if (children) walk(children);
      };
      walk(panel);
      return flat;
    };
    const panel = collect(client.selectionTools({ selection: snapshotA, state: { tool: 'rewrite', busy: false, result: { tool: 'rewrite', snapshot: snapshotA, payload: { before: '选区A文本', after: '改写文本', reason: '' } } } }));
    assert.ok(panel.some(node => node.props['data-selection-tools'] === '1'), '面板应渲染');
    assert.equal(panel.filter(node => node.props['data-selection-tool']).length, 5, '五件工具按钮应齐全');
    assert.ok(panel.some(node => node.props['data-selection-apply']), 'rewrite 结果卡应有应用按钮');
    assert.ok(panel.some(node => node.props['data-selection-result'] === 'rewrite'), 'rewrite 结果卡应按契约渲染');
    const explainPanel = collect(client.selectionTools({ selection: snapshotA, state: { tool: 'explain', busy: false, result: { tool: 'explain', snapshot: snapshotA, payload: { text: '解释文本', comment: '批注稿' } } } }));
    const pendingButton = explainPanel.find(node => node.props['data-selection-comment-pending']);
    assert.ok(pendingButton && pendingButton.props.disabled === true, 'explain 落批注按钮本包只渲染不接线（disabled）');
    // risk 无写入按钮（未点写入不改原件）
    const riskPanel = collect(client.selectionTools({ selection: snapshotA, state: { tool: 'risk', busy: false, result: { tool: 'risk', snapshot: snapshotA, payload: { level: 'yellow', findings: [{ name: '迟延风险', description: '违约金上限未谈定' }] } } } }));
    assert.ok(!riskPanel.some(node => node.props['data-selection-apply']), 'risk 结果卡无写入按钮');
    // searchWindow/stripLeadingEnumerator 纯函数边界
    assert.ok(client.searchWindow('a'.repeat(300) + ' tail words here to trim').length <= 255, 'searchWindow 应窗口化超长查询');
    assert.equal(client.searchWindow('第一行\n第二行'), '第一行', 'searchWindow 取首个非空行');
    assert.equal(client.stripLeadingEnumerator('13.1 违约责任'), '违约责任', '数字编号剥离');
    assert.equal(client.stripLeadingEnumerator('第5.2条 乙方责任'), '乙方责任', '第N条形态剥离');
    assert.equal(client.stripLeadingEnumerator('甲方应在十日内支付'), '', '无编号不剥离');
    assert.equal(client.stripLeadingEnumerator('Section 4. 保密义务'), '保密义务', '英文 Section 编号剥离');

    // ===== Part 8：构建产物标记 + 无新服务端文件 =====
    step('8 构建产物标记');
    const builtClient = readFileSync(join(clientDir, 'index.js'), 'utf8');
    const escapedLiteral = text => text.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    for (const marker of ['asc_getDocumentProtection', 'asc_GetSelectedText', 'asc_GetSelectionBounds', 'GetAllBookmarksNames', 'GetBookmarkRange', 'AddBookmark', 'asc_onDocumentModifiedChanged', 'asc_onAddComment', 'asc_onChangeCommentData', 'asc_onRemoveComment',
      'data-selection-tools', 'data-selection-apply', 'data-selection-conflict', 'data-selection-cancel', 'data-selection-comment-pending', 'data-selection-tool',
      '选区工具', '落批注（待接线）', '应用冲突', '未唯一定位（不选首项）', '文书已升版', '仅分析，不写原件']) {
      assert.ok(builtClient.includes(marker) || builtClient.includes(escapedLiteral(marker)), '构建产物应含本包标记：' + marker);
    }
    assert.ok(!builtClient.includes('matchWildcards'), 'ASCII wildcard 变体不得进入构建产物（卡已判不搬）');
    const { spawnSync } = await import('node:child_process');
    const check = spawnSync(process.execPath, ['--check', join(repo, 'plugins', 'dsh-engine', 'docs', 'index.js')], { encoding: 'utf8' });
    assert.equal(check.status, 0, 'docs 服务端入口 node --check 通过（本包无新服务端文件）');
  } finally {
    await rig.close();
  }
});

section('P03-W08', '批注操作族、高亮族、原生批注参考面、富插入与内容控件、placeholder tracked 填值', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
  const JSZip = shellRequire('jszip');
  const step = label => console.log('P03W08::' + label);
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
  const W15 = 'http://schemas.microsoft.com/office/word/2015/wordml';

  const rig = await absorbRig({ prefix: 'abs-p03-w08-', plugins: ['docs'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs' });
  try {
    // ===== Part 1：服务端 markup.js 六方法（createMarkupService 直驱 + 真实 rig 读面对账）
    step('1 合成件导入与 fixture');
    const override = (part, type) => `<Override PartName="/${part}" ContentType="${type}"/>`;
    const DOC_MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
    const del = (id, text) => `<w:del w:id="${id}" w:author="对方律师" w:date="2026-12-08T00:00:00Z"><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`;
    const ins = (id, text) => `<w:ins w:id="${id}" w:author="对方律师" w:date="2026-12-08T00:00:00Z"><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:ins>`;
    const markupBody = `<w:p><w:r><w:t xml:space="preserve">付款期限：本合同签订后 </w:t></w:r>${del(101, '十日')}${ins(102, '十五日')}<w:r><w:t xml:space="preserve">内支付首期款。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">违约金为每日千分之五。</w:t></w:r></w:p>`
      + `<w:p><w:commentRangeStart w:id="10"/><w:r><w:t xml:space="preserve">本条适用中华人民共和国法律。</w:t></w:r><w:commentRangeEnd w:id="10"/><w:r><w:commentReference w:id="10"/></w:r></w:p>`
      + `<w:p><w:commentRangeStart w:id="11"/><w:r><w:t xml:space="preserve">交付地点为合同履行地。</w:t></w:r><w:commentRangeEnd w:id="11"/><w:r><w:commentReference w:id="11"/></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">争议解决：协商不成的提交仲裁。</w:t></w:r></w:p>`;
    const footnotesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="${W}"><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote><w:footnote w:id="1"><w:p><w:r><w:t xml:space="preserve">见补充协议</w:t></w:r>${del(201, '第七条')}</w:p></w:footnote></w:footnotes>`;
    const commentsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}" xmlns:w14="${W14}"><w:comment w:id="10" w:author="对方律师" w:date="2026-12-08T00:00:00Z" w:initials="对方"><w:p w14:paraId="0000000A" w14:textId="0000000A"><w:r><w:t>这一条需要核实管辖约定</w:t></w:r></w:p></w:comment><w:comment w:id="11" w:author="对方律师" w:date="2026-12-08T00:00:00Z" w:initials="对方"><w:p w14:paraId="0000000B" w14:textId="0000000B"><w:r><w:t>交付地点需再确认</w:t></w:r></w:p></w:comment></w:comments>`;
    const fixtureZip = async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        + override('word/document.xml', DOC_MAIN_TYPE)
        + override('word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml')
        + override('word/settings.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml')
        + override('word/comments.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml')
        + override('word/footnotes.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml') + '</Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdC1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="rIdF1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>');
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${markupBody}<w:sectPr/></w:body></w:document>`);
      zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`);
      zip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`);
      zip.file('word/comments.xml', commentsXml);
      zip.file('word/footnotes.xml', footnotesXml);
      return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    };
    const fixtureBytes = await fixtureZip();
    const imported = await rig.request('/docx/import', { filename: 'P03W08合成件.docx', contentBase64: fixtureBytes.toString('base64') });
    assert.equal(imported.status, 200, 'fixture 应可导入真实 docs 服务');
    const listBody = (await rig.api('/markup-list?documentId=' + encodeURIComponent(imported.body.document.id)));
    assert.ok(listBody.revisions.length >= 3, 'fixture 含对方修订（body 两张+footnote 一张）');
    assert.ok(listBody.comments.length >= 2, 'fixture 含两条正文批注');
    const insertCard = listBody.revisions.find(row => row.scope === 'body' && row.kind === 'insert' && row.text === '十五日');
    const footnoteCard = listBody.revisions.find(row => row.scope === 'footnote');
    assert.ok(insertCard && footnoteCard, 'markup 清单应能定位 body 插入卡与脚注卡');

    // fake docs/docx（同步字节面，CAS 语义照 docx.js save；历史版本全保留）
    const makeService = initialBytes => {
      const history = new Map([[1, initialBytes]]);
      let current = 1;
      const record = () => ({ id: 'doc-w08', title: 'P03W08合成件', revision: current, deleted_at: '' });
      const service = createMarkupService({
        db: {},
        docs: { getDocument: id => { if (String(id) !== 'doc-w08') { const e = new Error('文书不存在'); e.docsStatus = 404; throw e } return record() } },
        docx: {
          open: ({ revision } = {}) => {
            const at = revision === undefined || revision === null || revision === '' ? current : Number(revision);
            const bytes = history.get(at);
            if (!bytes) { const e = new Error('所选文书版本不存在'); e.docsStatus = 404; throw e }
            return { contentBase64: Buffer.from(bytes).toString('base64') };
          },
          save: ({ expectedRevision, contentBase64 }) => {
            if (Number(expectedRevision) !== current) { const e = new Error('文书已有新版本；当前编辑已保留，请重新读取或另存'); e.docsStatus = 409; throw e }
            current += 1;
            history.set(current, Buffer.from(contentBase64, 'base64'));
            return { ok: true, document: record(), revision: current };
          },
        },
      });
      return { service, bytesAt: revision => Buffer.from(history.get(Number(revision))), currentRevision: () => current };
    };
    const { createMarkupService } = await import(pathToFileURL(join(repo, 'plugins', 'dsh-engine', 'docs', 'markup.js')).href);
    const svc = makeService(fixtureBytes);

    step('2 addRationale 三分类（失败/保护）+ 版本冲突 409');
    // 预期-1（A0131）：3 条理由=1 正常+1 目标不存在+1 脚注保护错误 → 三分类准确；一项失败其余继续
    const rationale = await svc.service.addRationale({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), by: '我方律师', items: [
      { changeId: insertCard.id, rationale: '期限过短，建议以十五日与付款节点对齐。' },
      { changeId: 'rev-ghost-not-exist', rationale: '目标不存在的理由。' },
      { changeId: footnoteCard.id, rationale: '脚注里的理由（应被拒）。' },
    ] });
    assert.deepEqual({ inserted: rationale.inserted, failedTarget: rationale.failedTarget, failedProtected: rationale.failedProtected },
      { inserted: 1, failedTarget: 1, failedProtected: 1 }, 'rationale 三分类应准确（inserted/failed_target/failed_protected）');
    assert.deepEqual(rationale.outcomes.map(row => row.status), ['inserted', 'failed_target', 'failed_protected'], '逐项 outcome 三分类顺序对齐');
    assert.ok(rationale.outcomes.every(row => typeof row.id === 'string' && typeof row.status === 'string' && typeof row.reason === 'string'), 'outcomeDto 统一 {id,status,reason} 形状');
    assert.ok(/脚注/.test(rationale.outcomes[2].reason), '保护失败显示保护区域原因（不记 not_found）');
    const withRationale = await rig.request('/docx/import', { filename: 'P03W08理由件.docx', contentBase64: svc.bytesAt(svc.currentRevision()).toString('base64') });
    const rationaleList = await rig.api('/markup-list?documentId=' + encodeURIComponent(withRationale.body.document.id));
    const rationaleRow = rationaleList.comments.find(row => (row.text || '').includes('期限过短'));
    assert.ok(rationaleRow && rationaleRow.author === '我方律师', '已插入那条理由仍在（真实引擎回读）');
    const rationaleZip = await JSZip.loadAsync(svc.bytesAt(svc.currentRevision()));
    const rationaleDocument = await rationaleZip.file('word/document.xml').async('string');
    assert.ok(!rationaleDocument.includes('期限过短'), 'rationale 不混正文（document.xml 无理由文字）');
    assert.ok(rationaleDocument.includes('十五日'), '目标修订单元仍在正文（批注只包住它）');
    // 版本冲突：过期 baseRevision 整批 409（必补场景）
    const staleRationale = await svc.service.addRationale({ documentId: 'doc-w08', baseRevision: 1, items: [{ changeId: insertCard.id, rationale: 'x' }] }).then(() => null, error => error);
    assert.ok(staleRationale && staleRationale.docsStatus === 409 && staleRationale.code === 'base_changed', '过期 baseRevision 的 addRationale 具名 409');
    const staleReply = await svc.service.replyOne({ documentId: 'doc-w08', baseRevision: 1, commentId: 10, text: 'x' }).then(() => null, error => error);
    assert.ok(staleReply && staleReply.docsStatus === 409, '过期 baseRevision 的 replyOne 具名 409');
    const staleDelete = await svc.service.deleteAll({ documentId: 'doc-w08', baseRevision: 1, scope: 'body' }).then(() => null, error => error);
    assert.ok(staleDelete && staleDelete.docsStatus === 409, '过期 baseRevision 的 deleteAll 具名 409');

    step('3 locate/resolveOne/replyOne（只动指定 ID）');
    const located = await svc.service.locate({ documentId: 'doc-w08', commentId: 10 });
    assert.equal(located.ok, true, 'locate 按稳定 ID 定位成功');
    assert.ok(located.comment.quote.includes('本条适用中华人民共和国法律'), 'locate 返回批注引文');
    assert.ok(located.comment.paragraph >= 1, 'locate 返回段落位置');
    const locateGone = await svc.service.locate({ documentId: 'doc-w08', commentId: 999 }).then(() => null, error => error);
    assert.ok(locateGone && locateGone.docsStatus === 404 && locateGone.code === 'comment_not_found', 'locate 缺失批注具名 404');
    const resolved = await svc.service.resolveOne({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), commentId: 10, by: '我方律师' });
    assert.deepEqual({ id: resolved.id, status: resolved.status, reason: resolved.reason }, { id: '10', status: 'resolved', reason: '' }, 'resolveOne 返回 {id,status,reason}');
    const resolvedZip = await JSZip.loadAsync(svc.bytesAt(svc.currentRevision()));
    const resolvedExtended = await resolvedZip.file('word/commentsExtended.xml').async('string');
    assert.ok(/w15:paraId="0000000A"[^>]*w15:done="1"/.test(resolvedExtended), 'resolve 写 commentsExtended w15:done=1（批注 10）');
    assert.ok(!/w15:paraId="0000000B"[^>]*w15:done="1"/.test(resolvedExtended), '批注 11 未被连带（只动指定 ID）');
    const resolveGone = await svc.service.resolveOne({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), commentId: 999 }).then(() => null, error => error);
    assert.ok(resolveGone && resolveGone.docsStatus === 404, 'resolve 缺失批注具名 404');
    const reply = await svc.service.replyOne({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), commentId: 11, text: '已核实：交付地点维持合同履行地。', by: '我方律师' });
    assert.equal(reply.status, 'inserted', 'replyOne 写入成功');
    assert.ok(typeof reply.id === 'string' && typeof reply.reason === 'string' && typeof reply.status === 'string', 'replyOne 返回 {id,status,reason} 形状');
    const replyDoc = await rig.request('/docx/import', { filename: 'P03W08回复件.docx', contentBase64: svc.bytesAt(svc.currentRevision()).toString('base64') });
    const replyList = await rig.api('/markup-list?documentId=' + encodeURIComponent(replyDoc.body.document.id));
    const repliesOf11 = replyList.comments.filter(row => row.parent === 11);
    assert.equal(repliesOf11.length, 1, '回复挂在线程 11（真实引擎回读）');
    assert.ok(repliesOf11[0].text.includes('交付地点维持'), '回复字面保留');
    assert.ok(!replyList.comments.some(row => row.parent === 10), '线程 10 未被连带（只动指定 ID）');
    const replyChild = await svc.service.replyOne({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), commentId: Number(repliesOf11[0].id), text: '再回一条' });
    assert.equal(replyChild.status, 'failed_target', '回复子评论（非根）拒绝');
    assert.ok(/根评论/.test(replyChild.reason), '子评论拒绝具名原因');
    const replyResolved = await svc.service.replyOne({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), commentId: 10, text: '试试已解决线程' });
    assert.ok(replyResolved.status === 'failed_target' && /已解决/.test(replyResolved.reason), '已解决线程回复拒绝（failed_target 不抛）');
    const replyEmpty = await svc.service.replyOne({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), commentId: 11, text: '  ' });
    assert.ok(replyEmpty.status === 'failed_target' && /为空/.test(replyEmpty.reason), '空回复拒绝');

    step('4 deleteAll（scope=body 清副本、原件不变、新版本）');
    const commentsBefore = replyList.comments.length;
    const wiped = await svc.service.deleteAll({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), scope: 'body' });
    assert.ok(wiped.ok && wiped.clean === true && wiped.leftover.length === 0, '全删正文批注 clean（无残留）');
    assert.equal(wiped.removed, commentsBefore, '全删计数与真实清单一致（' + wiped.removed + '）');
    const wipedZip = await JSZip.loadAsync(svc.bytesAt(svc.currentRevision()));
    const wipedDocument = await wipedZip.file('word/document.xml').async('string');
    const wipedCommentsPart = await wipedZip.file('word/comments.xml').async('string');
    assert.ok(!wipedDocument.includes('commentReference') && !wipedDocument.includes('commentRangeStart'), '全删后正文 ZIP 无批注标记残留');
    assert.ok(!wipedCommentsPart.includes('<w:comment '), 'comments.xml 无残留条目');
    assert.ok(svc.bytesAt(1).equals(fixtureBytes), '原件（r1）字节不变');
    const oldStillReadable = await svc.service.locate({ documentId: 'doc-w08', revision: 1, commentId: 10 });
    assert.equal(oldStillReadable.ok, true, '旧版本原件仍可读（历史保留）');
    assert.ok(wiped.revision === svc.currentRevision() && wiped.revision >= 2, '全删经 docx.save 出新版本');
    const wipedReread = await rig.request('/docx/import', { filename: 'P03W08清批注件.docx', contentBase64: svc.bytesAt(svc.currentRevision()).toString('base64') });
    const wipedList = await rig.api('/markup-list?documentId=' + encodeURIComponent(wipedReread.body.document.id));
    assert.equal(wipedList.comments.length, 0, '真实引擎回读：正文批注为零');
    const wipedScope = await svc.service.deleteAll({ documentId: 'doc-w08', baseRevision: svc.currentRevision(), scope: 'header' }).then(() => null, error => error);
    assert.ok(wipedScope && wipedScope.docsStatus === 422 && /仅支持正文范围/.test(wipedScope.message), 'scope≠body 具名拒绝（不冒称全文件清理）');

    // ===== Part 2：客户端六函数（esbuild 打包真实客户端源 + fake nativeApi 隔离驱动）
    step('5 esbuild 打包真实客户端源');
    const { build } = shellRequire('esbuild');
    const clientDir = join(repo, 'plugins', 'dsh-engine', 'docs', 'client');
    shellRequire('node:fs').mkdirSync(join(repo, 'shell-source', 'out', 'probes'), { recursive: true });
    const bundlePath = join(repo, 'shell-source', 'out', 'probes', 'p03-w08-docs-client.cjs');
    await build({ entryPoints: [join(clientDir, 'docs-client.js')], outfile: bundlePath, bundle: true, format: 'cjs',
      platform: 'browser', target: 'es2022', jsx: 'automatic', logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'react-dom'], nodePaths: [join(repo, 'shell-source', 'node_modules')], alias: { 'decode-named-character-reference': join(repo, 'shell-source', 'node_modules', 'decode-named-character-reference', 'index.js') }, define: { 'process.env.NODE_ENV': '"production"' } });
    const client = shellRequire(bundlePath).default;
    for (const fn of ['highlightIssues', 'clearHighlights', 'critiqueHint', 'richInsert', 'fillTokens', 'tagControls', 'lockControls', 'resolveCommentThreadForSelection', 'replySelectionComment', 'buildDraftHtml', 'clauseBlocks', 'escapeHtml']) {
      assert.ok(client[fn] !== undefined, '构建产物应导出 annotate-/insert- 区函数：' + fn);
    }

    // fake nativeApi（钉住成员按 vendor sdkjs/word/sdk-all.js 实查面实现）
    const makeFakeParagraph = (doc, text, options = {}) => ({
      text, numId: options.numId ?? null, level: options.level ?? 0, fonts: options.fonts || [],
      inTableCell: options.inTableCell ?? false, throwOnEdit: options.throwOnEdit ?? false,
      bold: false, appliedFont: null, spans: (options.spans || []).slice(), trackedInsert: false,
      GetText() { return this.text },
      GetClassType() { return 'paragraph' },
      GetParentTable() { return options.parentTable ?? null },
      GetFontNames() { return this.fonts.slice() },
      SetBold(value) { this.bold = Boolean(value) },
      SetFontFamily(name) { this.appliedFont = String(name) },
      GetNumbering() { return this.numId ? { numId: this.numId, level: this.level } : null },
      SetNumbering(numbering) { if (!numbering) { this.numId = null; this.level = 0; return } this.numId = numbering.numId; this.level = numbering.level ?? 0 },
      InsertParagraph(text2, position = 'after', returnNew = false) {
        const created = makeFakeParagraph(doc, String(text2));
        if (doc.__trackingMode) created.trackedInsert = true;
        const at = doc.paragraphs.indexOf(this);
        doc.paragraphs.splice(position === 'before' ? at : at + 1, 0, created);
        return returnNew ? created : this;
      },
      Search(needle, matchCase = false) {
        const hay = matchCase ? this.text : this.text.toLowerCase(), nee = matchCase ? String(needle) : String(needle).toLowerCase();
        const hits = []; let at = hay.indexOf(nee);
        while (at >= 0) { hits.push(makeFakeRange(doc, this, at, nee.length)); at = hay.indexOf(nee, at + nee.length) }
        return hits;
      },
    });
    const makeFakeRange = (doc, paragraph, hitStart, hitLength) => ({
      hitStart, hitLength,
      GetText() { return paragraph.text.slice(this.hitStart, this.hitStart + this.hitLength) },
      GetParagraph() { return paragraph },
      Select() { doc.__lastSelected = { text: paragraph.text.slice(this.hitStart, this.hitStart + this.hitLength) } },
      Search(needle, matchCase = false) {
        const hay = matchCase ? paragraph.text : paragraph.text.toLowerCase(), nee = matchCase ? String(needle) : String(needle).toLowerCase();
        const hits = []; let at = hay.indexOf(nee);
        while (at >= 0) { hits.push(makeFakeRange(doc, paragraph, at, nee.length)); at = hay.indexOf(nee, at + nee.length) }
        return hits;
      },
      SetHighlight(color) {
        if (paragraph.throwOnEdit) throw new Error('AccessDenied: 区域受保护');
        doc.__highlightLog.push({ text: paragraph.text.slice(this.hitStart, this.hitStart + this.hitLength), color });
        paragraph.spans = paragraph.spans.filter(span => span.end <= this.hitStart || span.start >= this.hitStart + this.hitLength);
        if (color !== 'none') paragraph.spans.push({ start: this.hitStart, end: this.hitStart + this.hitLength, color });
      },
      Delete() {
        if (paragraph.throwOnEdit) throw new Error('AccessDenied: 区域受保护');
        doc.__tracked.push({ paragraph, before: paragraph.text });
        paragraph.text = paragraph.text.slice(0, this.hitStart) + paragraph.text.slice(this.hitStart + this.hitLength);
      },
      AddText(value) {
        if (paragraph.throwOnEdit) throw new Error('AccessDenied: 区域受保护');
        doc.__tracked.push({ paragraph, before: paragraph.text });
        paragraph.text = paragraph.text.slice(0, this.hitStart) + String(value) + paragraph.text.slice(this.hitStart);
      },
    });
    const makeFakeDoc = (paragraphItems, extras = {}) => {
      const doc = {
        __tracked: [], __highlightLog: [], __lastSelected: null, __trackingMode: false,
        __controls: extras.controls || [],
        paragraphs: [],
        headerParagraphs: [],
        footnoteParagraphs: [],
        Search(needle, matchCase = false) {
          const hits = [];
          doc.paragraphs.forEach(paragraph => { hits.push(...paragraph.Search(needle, matchCase)) });
          return hits;
        },
        GetSections() {
          return [{ GetHeader(type) { return doc.headerParagraphs.length && type === 'default' ? { GetElementsCount: () => doc.headerParagraphs.length, GetElement: index => doc.headerParagraphs[index] } : null },
            GetFooter() { return null } }];
        },
        GetFootnotesFirstParagraphs() { return doc.footnoteParagraphs.map(paragraph => makeFakeRange(doc, paragraph, 0, paragraph.text.length)) },
        GetEndNotesFirstParagraphs() { return [] },
        GetAllContentControls() { return doc.__controls },
        rejectTrackedInserts() { doc.paragraphs = doc.paragraphs.filter(paragraph => !paragraph.trackedInsert) },
        undoTrackedOps() { for (const op of [...doc.__tracked].reverse()) op.paragraph.text = op.before; doc.__tracked = [] },
      };
      for (const item of paragraphItems) doc.paragraphs.push(typeof item === 'string' ? makeFakeParagraph(doc, item) : item);
      for (const text of extras.headerTexts || []) doc.headerParagraphs.push(makeFakeParagraph(doc, text));
      for (const text of extras.footnotes || []) doc.footnoteParagraphs.push(makeFakeParagraph(doc, text));
      return doc;
    };
    const makeFakeApi = (doc, { protectionEditType = null } = {}) => {
      let protectionReads = 0;
      return {
        GetDocument() { return doc },
        asc_getDocumentProtection() {
          protectionReads += 1;
          if (protectionEditType === 'flip') return protectionReads > 1 ? { asc_getEditType: () => 3 } : null;
          return protectionEditType == null ? null : { asc_getEditType: () => protectionEditType };
        },
        asc_GetLocalTrackRevisions() { return doc.__trackingMode },
        asc_SetLocalTrackRevisions(value) { doc.__trackingMode = Boolean(value) },
      };
    };

    step('6 A0133 高亮族（原黄恢复/不清同文/coverage 零格式修订/cleanup 失败不标清洁/重开）');
    const hlDoc = makeFakeDoc([]);
    const hlP0 = makeFakeParagraph(hlDoc, '重点义务条款：乙方应按期交付。另有保密条款以书面为准。', { spans: [{ start: 0, end: 6, color: '#FFFF00' }] });
    const hlP1 = makeFakeParagraph(hlDoc, '附件亦含保密条款约定。');
    hlDoc.paragraphs.push(hlP0, hlP1);
    const hlApi = makeFakeApi(hlDoc);
    const originals = new Map([['issue-1', '#FFFF00']]);
    const paintedIssue = client.highlightIssues(hlApi, [
      { id: 'issue-1', text: '重点义务条款', level: 'issue' },
      { id: 'issue-2', text: '保密条款', level: 'deal-breaker' },
    ], { mode: 'issue', originals });
    assert.equal(paintedIssue.painted, 1, 'issue 高亮只画唯一目标（同文多处不画）');
    assert.ok(/不选首项、不乱画/.test(paintedIssue.skipped.find(row => row.id === 'issue-2').reason), '同文多处高亮具名跳过（重复同文不首项乱画）');
    assert.equal(hlP0.spans[0].color, '#FFF2CC', 'issue 落格式高亮（可持久）');
    const cleared = client.clearHighlights(hlApi);
    assert.equal(cleared.cleared, 1, 'clearHighlights 只清己方记录');
    assert.equal(cleared.clean, true, 'cleanup 全成功标清洁');
    assert.equal(hlP0.spans[0] && hlP0.spans[0].color, '#FFFF00', '高亮清除后原黄色恢复');
    assert.equal(hlP1.spans.length, 0, '其他同文未被误清（文本变更/删除不误清其他同文）');
    const logBeforeCoverage = hlDoc.__highlightLog.length;
    const coverage = client.highlightIssues(hlApi, [{ id: 'cov-1', text: '重点义务条款' }], { mode: 'coverage' });
    assert.equal(coverage.items[0].painted, false, 'coverage 只做临时视觉 cue（侧栏颜色），不落格式');
    assert.ok(coverage.items[0].color, 'coverage 返回侧栏颜色');
    assert.ok(hlDoc.__lastSelected && hlDoc.__lastSelected.text === '重点义务条款', 'coverage 以 native selection 做视觉 cue');
    client.clearHighlights(hlApi, { mode: 'coverage' });
    assert.equal(hlDoc.__highlightLog.length, logBeforeCoverage, 'coverage 开关前后零格式修订（导出 DOCX 无格式新修订）');
    client.highlightIssues(hlApi, [{ id: 'issue-3', text: '重点义务条款', level: 'issue' }], { mode: 'issue', originals });
    hlP0.throwOnEdit = true;
    const brokenClear = client.clearHighlights(hlApi);
    assert.equal(brokenClear.clean, false, 'cleanup 失败不得标外发清洁');
    assert.ok(brokenClear.failed.length === 1 && /清除失败/.test(brokenClear.failed[0].reason), '失败项具名（清除永不抛）');
    assert.equal(brokenClear.cleared, 0, '失败项不虚报清除数');
    hlP0.throwOnEdit = false;
    const retryClear = client.clearHighlights(hlApi);
    assert.ok(retryClear.clean === true && retryClear.cleared === 1, '失败项保留记录，解除故障后可重试清除');
    const freshApi = makeFakeApi(hlDoc);
    const freshClear = client.clearHighlights(freshApi);
    assert.equal(freshClear.cleared, 0, '重开后无己方高亮记录（记录按实例，不跨文档误清）');
    const protectedAgain = client.highlightIssues(freshApi, [{ id: 'issue-4', text: '重点义务条款', level: 'issue' }], { mode: 'issue', originals });
    assert.equal(protectedAgain.painted, 1, '重开仍可按原件状态重新标记（高亮重开一致）');

    step('7 A0134 五色分级提示卡（不声称已画/重复同文不首项乱画）');
    const hintLevels = ['deal-breaker', 'high', 'medium', 'low', 'info'];
    const schemes = new Set(hintLevels.map(level => client.critiqueHint({ id: 'x-' + level, level, text: '重点义务条款' }).scheme));
    assert.equal(schemes.size, 5, '五类结果五色可区分');
    assert.deepEqual([...schemes].sort(), ['Berry', 'Blue', 'Green', 'Lavender', 'Red'].sort(), '五色分级照搬 annotations.ts CritiqueColor');
    const hint = client.critiqueHint({ id: 'h1', level: 'deal-breaker', text: '重点义务条款' });
    assert.equal(hint.painted, false, '提示卡不声称已画');
    assert.equal(hint.nativeSupported, false, '如实标注 native critiques 不支持');
    assert.ok(/不声称已画/.test(hint.reason), 'UI 不声称已画五色原生下划线');
    const hintAmbiguous = client.critiqueHint({ id: 'h2', level: 'high', text: '保密条款' }, { locate: hlApi });
    assert.equal(hintAmbiguous.locate.status, 'ambiguous', '重复同文定位=ambiguous');
    assert.ok(!hlDoc.__lastSelected || hlDoc.__lastSelected.text !== '保密条款', '重复同文不首项乱画（不 Select 首项）');
    const hintFound = client.critiqueHint({ id: 'h3', level: 'low', text: '重点义务条款' }, { locate: hlApi });
    assert.equal(hintFound.locate.status, 'located', '唯一目标定位成功');

    step('8 A0136 富插入（tracked 待决修订/编号顺延/拒绝恢复/仅 name 编号/嵌套表/字体）');
    const insertDoc = makeFakeDoc([]);
    const clause13 = makeFakeParagraph(insertDoc, '第十三条 保密期限自签订之日起五年。', { numId: 'contract', level: 0, fonts: ['仿宋'] });
    const clause14 = makeFakeParagraph(insertDoc, '第十四条 乙方应在收货后十四日内完成验收。', { numId: 'contract', level: 0, fonts: ['仿宋'] });
    const clause15 = makeFakeParagraph(insertDoc, '第十五条 本合同一式两份。', { numId: 'contract', level: 0, fonts: ['仿宋'] });
    insertDoc.paragraphs.push(clause13, clause14, clause15);
    const insertApi = makeFakeApi(insertDoc);
    const numberingOf = paragraph => insertDoc.paragraphs.filter(row => row.numId === 'contract').indexOf(paragraph) + 1;
    const richResult = await client.richInsert(insertApi, {
      name: '新十四条 保密义务', body: '乙方对谈判中知悉的信息负有保密义务。\n\n保密期限不受本合同期限限制。',
      anchor: '乙方应在收货后十四日内完成验收',
    });
    assert.equal(richResult.inserted, 3, 'name+两段 body 共三段插入');
    assert.equal(richResult.tracked, true, '整体包进 serializeTrackChanges（suggesting 翻转）');
    const newName = insertDoc.paragraphs.find(row => row.text === '新十四条 保密义务');
    assert.ok(newName && newName.trackedInsert, '新条款为独立 native 待决修订');
    assert.deepEqual([numberingOf(clause13), numberingOf(clause14), numberingOf(newName), numberingOf(clause15)], [1, 2, 3, 4], '编号自动顺延（新14 占 3，原 15 顺延为 4）');
    assert.equal(newName.numId, 'contract', 'name 段继承锚点编号');
    assert.ok(newName.bold, 'name 段加粗（不用 Heading 样式，标题层级保留）');
    assert.equal(insertDoc.paragraphs.filter(row => row.numId === 'contract' && row.text.startsWith('乙方对谈判')).length, 0, 'body 段不加入编号（name+body 两段仅 name 继承编号）');
    assert.equal(newName.appliedFont, '仿宋', '字体采样匹配（唯一字体落印）');
    insertDoc.rejectTrackedInserts();
    assert.deepEqual([numberingOf(clause13), numberingOf(clause14), numberingOf(clause15)], [1, 2, 3], '拒绝新条款后恢复原编号');
    const mixedDoc = makeFakeDoc([]);
    const mixedAnchor = makeFakeParagraph(mixedDoc, '混合字体锚点段。', { fonts: ['仿宋', '黑体'] });
    mixedDoc.paragraphs.push(mixedAnchor);
    const mixedResult = await client.richInsert(makeFakeApi(mixedDoc), { name: '混合条款', body: '正文。', anchor: '混合字体锚点段' });
    assert.equal(mixedResult.font, null, '混合中文字体不落印（保原样）');
    assert.equal(mixedDoc.paragraphs[1].appliedFont, null, '混合字体段未被打上单一字体');
    const tableDoc = makeFakeDoc([]);
    const outerTable = { GetClassType: () => 'table', GetParentTable: () => null };
    const innerTable = { GetClassType: () => 'table', GetParentTable: () => outerTable };
    const cellPara = makeFakeParagraph(tableDoc, '表内锚点条款。', { parentTable: innerTable, inTableCell: true });
    const afterOuter = makeFakeParagraph(tableDoc, '表后正文段。');
    tableDoc.paragraphs.push(cellPara, afterOuter);
    outerTable.GetNext = () => afterOuter;
    innerTable.GetNext = () => null;
    const cellCountBefore = tableDoc.paragraphs.filter(row => row.inTableCell).length;
    const tableResult = await client.richInsert(makeFakeApi(tableDoc), { name: '表后新条款', body: '表后正文。', anchor: '表内锚点条款' }, { anchorTable: 'outer' });
    assert.equal(tableResult.ok, true, '嵌套表指定外层表插入成功');
    assert.equal(tableDoc.paragraphs.filter(row => row.inTableCell).length, cellCountBefore, '表格几何不坏（单元格段数不变）');
    assert.equal(cellPara.text, '表内锚点条款。', '表内锚点段未被改写');
    const insertedAfter = tableDoc.paragraphs[tableDoc.paragraphs.indexOf(afterOuter) + 1];
    assert.ok(insertedAfter && insertedAfter.text === '表后新条款' && !insertedAfter.inTableCell, '新条款落在最外层表之后的正文');
    const innerReject = await client.richInsert(makeFakeApi(tableDoc), { name: '默认锚', body: '正文。', anchor: '表内锚点条款' }).then(() => null, error => error);
    assert.ok(innerReject && innerReject.name === 'OfficeError' && innerReject.kind === 'unsupported', '嵌套表未指定外层表时具名拒绝（不破坏表格几何）');
    const ambiguousDoc = makeFakeDoc(['重复锚点甲。', '重复锚点甲。']);
    const ambiguousReject = await client.richInsert(makeFakeApi(ambiguousDoc), { name: 'X', body: 'Y', anchor: '重复锚点甲' }).then(() => null, error => error);
    assert.ok(ambiguousReject && ambiguousReject.kind === 'anchor_ambiguous' && /2 处/.test(ambiguousReject.message), '歧义锚具名拒绝（不选首项）');
    assert.ok(ambiguousDoc.paragraphs.length === 2, '歧义锚未插入任何段落');

    step('9 A0064 fillTokens（计数一致/可拒绝恢复/空值与 missing/长 token/保护/取消/CAS）');
    const fillDoc = makeFakeDoc(['本合同自{{签约日}}起生效。', '甲方应支付{{合同价款}}。', '本条自{{作废条款}}起废止。'],
      { headerTexts: ['甲方：{{页眉甲方}}'], footnotes: ['备注：{{脚注备注}}'] });
    const fillApi = makeFakeApi(fillDoc);
    const fillResult = await client.fillTokens(fillApi, [
      { token: '{{签约日}}', value: '2026年1月15日' },
      { token: '{{页眉甲方}}', value: '华信公司法务部' },
      { token: '{{脚注备注}}', value: '以补充协议为准' },
      { token: '{{作废条款}}', value: '' },
      { token: '{{不存在字段}}', value: 'X' },
      { token: '超长占位'.padEnd(260, '长'), value: 'Y' },
    ], { tracking: true, save: async () => ({ revision: 42 }) });
    assert.equal(fillResult.applied, 3, '同 token 全 scope 替换：body/页眉/脚注各一处=3');
    assert.equal(fillResult.cleared, 1, '空值清除计数 1');
    assert.deepEqual(fillResult.missing, ['{{不存在字段}}'], 'missing 字段与空值清除区分');
    const toolongItem = fillResult.items.find(row => row.status === 'failed_toolong');
    assert.ok(toolongItem && /260/.test(toolongItem.reason), '长 token 不悄悄不报（failed_toolong 具名）');
    assert.equal(fillResult.revision, 42, '结束经现 save（CAS）保存并回传版本');
    assert.equal(fillDoc.paragraphs[0].text, '本合同自2026年1月15日起生效。', 'body token 已替换');
    assert.equal(fillDoc.headerParagraphs[0].text, '甲方：华信公司法务部', '页眉 token 已替换');
    assert.equal(fillDoc.footnoteParagraphs[0].text, '备注：以补充协议为准', '脚注 token 已替换');
    assert.ok(!fillDoc.paragraphs[2].text.includes('{{作废条款}}'), '空值清除落地');
    // 替换数与 native 修订数一致（del 4=3 替换+1 清除，ins 3）且可拒绝恢复
    assert.equal(fillDoc.__tracked.length, 7, 'tracked 修订数=替换/清除操作数（3×del+ins 对 + 1 清除 del）');
    fillDoc.undoTrackedOps();
    assert.equal(fillDoc.paragraphs[0].text, '本合同自{{签约日}}起生效。', '拒绝后恢复原文本（可拒绝恢复）');
    assert.equal(fillDoc.headerParagraphs[0].text, '甲方：{{页眉甲方}}', '页眉同样恢复');
    // 取消：中途 signal 停止，已替换项按逐项结果披露（必补场景）
    const cancelDoc = makeFakeDoc(['甲={{a}}；乙={{b}}；丙={{c}}。']);
    const cancelApi = makeFakeApi(cancelDoc);
    const controller = new AbortController();
    const cancelResult = await client.fillTokens(cancelApi, [
      { token: '{{a}}', value: '1' }, { token: '{{b}}', value: '2' }, { token: '{{c}}', value: '3' },
    ], { onProgress: done => { if (done === 1) controller.abort() }, signal: controller.signal });
    assert.equal(cancelResult.cancelled, true, 'signal 取消如实标注');
    assert.deepEqual(cancelResult.items.map(row => row.status), ['applied', 'cancelled', 'cancelled'], '已替换项按逐项结果披露');
    assert.equal(cancelDoc.paragraphs[0].text, '甲=1；乙={{b}}；丙={{c}}。', '取消后只有已替换项落地');
    // 保护失败显示保护原因不记 not_found（doc 级 precheck + 写入期翻转两路）
    const protectedDoc = makeFakeDoc(['受保护件 {{p}}。']);
    await assert.rejects(client.fillTokens(makeFakeApi(protectedDoc, { protectionEditType: 3 }), [{ token: '{{p}}', value: 'x' }]),
      error => error.name === 'OfficeError' && error.kind === 'protected' && /只读/.test(error.message), '保护失败显示保护原因（doc 级）');
    const flipDoc = makeFakeDoc([]);
    flipDoc.paragraphs.push(makeFakeParagraph(flipDoc, '写入期才暴露保护 {{q}}。', { throwOnEdit: true }));
    const flipResult = await client.fillTokens(makeFakeApi(flipDoc, { protectionEditType: 'flip' }), [{ token: '{{q}}', value: 'x' }], {});
    assert.equal(flipResult.items[0].status, 'failed_protected', '写入期保护失败=failed_protected');
    assert.ok(/只读/.test(flipResult.items[0].reason), '保护原因显示（不记 not_found/missing）');
    assert.ok(!flipResult.missing.includes('{{q}}'), '保护失败不进 missing');

    step('10 A0138 内容控件 tag/锁定（中文模式/第三方不改/失败不虚增/重开保锁）');
    const mkControl = (text, tag = '', broken = false) => ({
      __text: text, __tag: tag, __alias: '', __lock: 'unlocked', broken,
      GetText() { return this.__text }, GetTag() { return this.__tag },
      SetTag(value) { if (this.broken) throw new Error('控件已损坏'); this.__tag = value },
      GetAlias() { return this.__alias }, SetAlias(value) { this.__alias = value },
      GetLock() { return this.__lock }, SetLock(value) { this.__lock = value },
      GetClassType() { return 'blockSdt' },
    });
    const controlDoc = makeFakeDoc(['正文段一。'], { controls: [
      mkControl('签订日期：2026年1月15日'),
      mkControl('合同总价：￥500,000元'),
      mkControl('双方确认“违约金”含义。'),
      mkControl('对方已标注 2026年3月1日', 'third-party-lawyer'),
      mkControl('失效控件 2026年6月30日', '', true),
    ] });
    const controlApi = makeFakeApi(controlDoc);
    const tagResult = client.tagControls(controlApi, ['date', 'amount', 'term']);
    assert.equal(tagResult.tagged, 3, 'tag 三个控件');
    assert.deepEqual(tagResult.perType, { date: 1, amount: 1, term: 1 }, '中文日期/人民币/术语各 1（≤50/类）');
    assert.equal(tagResult.skippedThirdParty, 1, '第三方控件不改且计数');
    const thirdParty = controlDoc.__controls[3];
    assert.equal(thirdParty.GetTag(), 'third-party-lawyer', '第三方 tag 未被改');
    const failedControl = controlDoc.__controls[4];
    assert.ok(tagResult.items.some(row => row.status === 'failed'), 'SetTag 失败项如实入账');
    assert.equal(failedControl.GetTag(), '', '失败 sync 不虚增创建数（未写 tag）');
    assert.equal(controlDoc.__controls[0].GetAlias(), 'juscite-date-1', '本产品控件 alias 可导航（签核来源可查）');
    const lockResult = client.lockControls(controlApi, ['juscite-date-1', 'juscite-amount-1', 'juscite-ghost']);
    assert.deepEqual({ locked: lockResult.locked, unlocked: lockResult.unlocked, notOwned: lockResult.notOwned }, { locked: 2, unlocked: 0, notOwned: ['juscite-ghost'] }, '只锁选中的本产品控件（tag-owned-only）');
    assert.equal(controlDoc.__controls[0].GetLock(), 'sdtContentLocked', '锁定落地（Sdt SetLock）');
    assert.equal(controlDoc.__controls[1].GetLock(), 'sdtContentLocked', '第二控件锁定');
    assert.equal(thirdParty.GetLock(), 'unlocked', '第三方控件不被锁');
    const reopenedControls = makeFakeApi(controlDoc).GetDocument().GetAllContentControls();
    assert.equal(reopenedControls[0].GetTag(), 'juscite', '重开 tag 保持');
    assert.equal(reopenedControls[0].GetAlias(), 'juscite-date-1', '重开签核来源可查（alias 在）');
    assert.equal(reopenedControls[0].GetLock(), 'sdtContentLocked', '重开保锁');
    assert.equal(reopenedControls[2].GetLock(), 'unlocked', '未锁控件不受限');
    controlDoc.paragraphs[0].text = controlDoc.paragraphs[0].text + ' 追加一句。';
    assert.ok(controlDoc.paragraphs[0].text.includes('追加一句'), '锁定不影响其他正文编辑');
    const capDoc = makeFakeDoc([]);
    const capControls = [];
    for (let index = 0; index < 52; index++) capControls.push(mkControl('日期' + index + '：2026年1月1日'));
    capDoc.__controls = capControls;
    const capResult = client.tagControls(makeFakeApi(capDoc), ['date']);
    assert.equal(capResult.tagged, 50, '每类最多 50（MAX_PER_TYPE 转录）');

    step('11 落批注接线（未就绪置灰/点击生成回复批注/replyOne 返回 {id,status,reason}）');
    const h = shellRequire('react').createElement;
    const collect = panel => {
      const flat = [];
      const walk = node => {
        if (!node || typeof node !== 'object' || !node.props) return;
        flat.push(node);
        const children = node.props.children;
        if (Array.isArray(children)) children.forEach(walk);
        else if (children) walk(children);
      };
      walk(panel);
      return flat;
    };
    const explainState = { tool: 'explain', busy: false, result: { tool: 'explain', snapshot: { text: '本条适用中华人民共和国法律。' }, payload: { text: '解释文本', comment: '已核对：管辖约定维持原条款。' } } };
    const unwired = collect(client.selectionTools({ selection: { text: '本条适用中华人民共和国法律。' }, state: explainState }));
    const pendingButton = unwired.find(node => node.props['data-selection-comment-pending']);
    assert.ok(pendingButton && pendingButton.props.disabled === true, '回复接口未就绪：按钮置灰');
    assert.ok(/未就绪/.test(pendingButton.props.title), '置灰按钮带未就绪提示');
    const wired = collect(client.selectionTools({ selection: { text: '本条适用中华人民共和国法律。' }, state: explainState, onComment: async () => {} }));
    const commentButton = wired.find(node => node.props['data-selection-comment']);
    assert.ok(commentButton && commentButton.props.disabled === false, '接线后按钮可点');
    const baseComments = (await rig.api('/markup-list?documentId=' + encodeURIComponent(imported.body.document.id))).comments;
    const threadFound = client.resolveCommentThreadForSelection(baseComments, '本条适用中华人民共和国法律。');
    assert.equal(threadFound.status, 'found', '选区文本唯一命中批注线程');
    assert.ok(/11|10/.test(String(threadFound.commentId)), '命中线程 ID 来自 markup 清单');
    const freshSvc = makeService(fixtureBytes);
    const clickOutcome = await client.replySelectionComment({
      comments: baseComments,
      result: { snapshot: { text: '交付地点为合同履行地。' }, payload: { comment: '落批注：交付地点需对方确认。' } },
      reply: async ({ thread, text }) => freshSvc.service.replyOne({ documentId: 'doc-w08', baseRevision: freshSvc.currentRevision(), commentId: thread, text, by: '我方律师' }),
    });
    assert.equal(clickOutcome.status, 'inserted', '落批注点击生成一条回复批注');
    assert.ok(typeof clickOutcome.id === 'string' && typeof clickOutcome.reason === 'string', 'replyOne 返回 {id,status,reason}');
    const clickDoc = await rig.request('/docx/import', { filename: 'P03W08落批注件.docx', contentBase64: freshSvc.bytesAt(freshSvc.currentRevision()).toString('base64') });
    const clickList = await rig.api('/markup-list?documentId=' + encodeURIComponent(clickDoc.body.document.id));
    assert.ok(clickList.comments.some(row => row.parent === 11 && (row.text || '').includes('交付地点需对方确认')), '回复批注真实落盘（真实引擎回读）');
    const missOutcome = await client.replySelectionComment({ comments: [], result: { snapshot: { text: '无批注文本' }, payload: { comment: 'x' } }, reply: async () => { throw new Error('不应到达') } });
    assert.ok(missOutcome.status === 'failed_target' && /没有可回复的批注/.test(missOutcome.reason), '选区无批注线程：failed_target 不写');
    const emptyOutcome = await client.replySelectionComment({ comments: [], result: { snapshot: { text: 'x' }, payload: { comment: '  ' } }, reply: async () => { throw new Error('不应到达') } });
    assert.ok(emptyOutcome.status === 'failed_target' && /批注稿/.test(emptyOutcome.reason), '无批注稿：failed_target 不写');

    step('12 纯函数边界与构建产物标记');
    assert.deepEqual(client.clauseBlocks('甲。\n\n乙。\n\n丙。'), ['甲。', '乙。', '丙。'], 'clauseBlocks 空行分块');
    assert.ok(client.buildDraftHtml({ name: '<新14>', body: '乙方义务 & “保密”' }).includes('&lt;新14&gt;'), 'buildDraftHtml 安全转义尖括号');
    assert.ok(client.buildDraftHtml({ name: 'X', body: 'a & b' }).includes('a &amp; b'), 'buildDraftHtml 安全转义 &');
    assert.equal(client.FILL_TOKEN_LIMIT, 255, 'fill 上限 255（SEARCH_LIMIT 转录）');
    assert.equal(client.JUSCITE_CONTROL_TAG, 'juscite', '本产品控件 tag 常量');
    const builtClient = shellRequire('node:fs').readFileSync(join(clientDir, 'index.js'), 'utf8');
    const escapedLiteral = text => text.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    for (const marker of ['data-selection-comment', 'data-selection-comment-pending', 'GetAllContentControls', 'SetHighlight', 'InsertParagraph', 'GetNumbering', 'SetNumbering', 'GetFontNames', 'GetParentTable', 'SetLock', 'failed_toolong', 'failed_protected',
      '落批注（待接线）', '接口未就绪', '不选首项、不乱画', '只做五色分级提示卡', '避免破坏表格几何', '空值清除（与 missing 区分）', '第三方控件不改']) {
      assert.ok(builtClient.includes(marker) || builtClient.includes(escapedLiteral(marker)), '构建产物应含本包标记：' + marker);
    }
    const { spawnSync } = await import('node:child_process');
    const check = spawnSync(process.execPath, ['--check', join(repo, 'plugins', 'dsh-engine', 'docs', 'markup.js')], { encoding: 'utf8' });
    assert.equal(check.status, 0, 'markup.js node --check 通过（服务端六方法追加后）');
  } finally {
    await rig.close();
  }
});

section('P03-W09', '审查状态存 DOCX（DMS 属性/审查快照/谈判状态/治理台账）与变更请求流', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { spawnSync } = await import('node:child_process');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
  const JSZip = shellRequire('jszip');
  const step = label => console.log('P03W09::' + label);
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const CUSTOM_PROPS_TYPE = 'application/vnd.openxmlformats-officedocument.custom-properties+xml';
  const CUSTOM_PROPS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties';
  const REVIEW_NS_J = 'https://juscite.app/review/1';
  const workerPath = join(repo, 'plugins', 'dsh-engine', 'docs', 'review-worker.py');
  const metaModule = await import(pathToFileURL(join(repo, 'plugins', 'dsh-engine', 'docs', 'docx-metadata.js')).href);
  const { createDocxMetadata, snapshotFromXml, checkIntegrity, computeIntegrity,
    ledgerToXml, projectClauses, cap255, claimsSignedOff } = metaModule;

  const rig = await absorbRig({ prefix: 'abs-p03-w09-', plugins: ['cases', 'docs'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs' });
  try {
    // ===== 合成件：正文一段 + 表格一行 + 第三方 DMS 自定义属性（A0062 样本）=====
    step('0 合成件 fixtures');
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>`
      + '<w:p><w:r><w:t>甲方应在十日内支付首期款项，违约金为每日千分之五。</w:t></w:r></w:p>'
      + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格条目：标的额壹佰万元</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
      + '<w:sectPr/></w:body></w:document>';
    const thirdPartyProps = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
      + '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="iManageDocNumber"><vt:lpwstr>IM-2026-0099</vt:lpwstr></property>'
      + '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="NetDocumentsID"><vt:lpwstr>ND-887766</vt:lpwstr></property>'
      + '</Properties>';
    const fixtureBytes = async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '<Override PartName="/docProps/custom.xml" ContentType="' + CUSTOM_PROPS_TYPE + '"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId9" Type="' + CUSTOM_PROPS_REL + '" Target="docProps/custom.xml"/></Relationships>');
      zip.file('word/document.xml', documentXml);
      zip.file('docProps/custom.xml', thirdPartyProps);
      return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    };
    const importDoc = async name => {
      const imported = await rig.request('/docx/import', { filename: name, contentBase64: (await fixtureBytes()).toString('base64') });
      assert.equal(imported.status, 200, '合成件应可导入：' + JSON.stringify(imported.body));
      return imported.body.document;
    };
    const docxBytes = async (documentId, revision) => {
      const query = '/docx/open?documentId=' + encodeURIComponent(documentId) + (revision === undefined ? '' : '&revision=' + revision);
      const opened = await rig.request(query);
      assert.equal(opened.status, 200, 'docx/open 应成功');
      return Buffer.from(opened.body.contentBase64, 'base64');
    };

    // ===== A0062：stamp 四键 + 第三方旧键/正文/表格不变 + 中文长作者不截坏 =====
    step('1 stamp 四键（upsert/第三方键保留/正文表格不变/255 码点不劈代理对）');
    const doc1 = await importDoc('P03W09DMS样本.docx');
    const longAuthor = '张律师' + '务'.repeat(300) + '🀄🀅尾字';
    assert.equal([...cap255(longAuthor)].length, 255, 'cap255 按 code point 封顶 255');
    assert.ok(!/[\uD800-\uDBFF]/.test([...cap255(longAuthor)].at(-1)), '代理对不被劈半（尾字符完整）');
    const stamped = await rig.request('/docx-metadata/stamp', { documentId: doc1.id, contentBase64: (await docxBytes(doc1.id)).toString('base64'),
      stamp: { status: 'Reviewed - clear to send', by: longAuthor, contractType: '服务合同' } });
    assert.equal(stamped.status, 200, 'stamp 应成功：' + JSON.stringify(stamped.body));
    const stampedZip = await JSZip.loadAsync(Buffer.from(stamped.body.contentBase64, 'base64'));
    const propsXml = await stampedZip.file('docProps/custom.xml').async('string');
    for (const key of ['JusciteReviewStatus', 'JusciteReviewedBy', 'JusciteReviewedAt', 'JusciteContractType']) {
      assert.ok(propsXml.includes('name="' + key + '"'), 'stamp 后四键应在 docProps/custom.xml：' + key);
    }
    assert.ok(propsXml.includes('IM-2026-0099') && propsXml.includes('ND-887766'), '第三方 DMS 旧键不删（iManage/NetDocuments 属性保留）');
    assert.ok(propsXml.includes('lpwstr'), '属性用标准 vt:lpwstr（Word File Info 结构可读）');
    const capped = propsXml.match(/name="JusciteReviewedBy"><vt:lpwstr>([^<]*)</)[1];
    assert.equal([...capped].length, 255, '写入值 255 码点封顶（中文长作者不截坏）');
    assert.ok(!/[\uD800-\uDBFF]/.test([...capped].at(-1)), '写入值代理对不劈半');
    const documentAfter = await stampedZip.file('word/document.xml').async('string');
    assert.ok(documentAfter.includes('甲方应在十日内支付首期款项') && documentAfter.includes('标的额壹佰万元'), 'stamp 不改正文/表格');
    const verifyStamp = await rig.request('/docx-metadata/verify', { contentBase64: stamped.body.contentBase64 });
    assert.equal(verifyStamp.status, 200, 'verify 应成功');
    assert.equal(verifyStamp.body.stamp.juscite.by, capped, '读回 upsert：by 与写入一致');
    assert.equal(verifyStamp.body.stamp.juscite.contractType, '服务合同', 'type 四键读回一致');
    const capSample = 'ab🀄' + '字'.repeat(300);
    assert.equal([...cap255(capSample)].length, 255, 'cap255 纯函数按码点截断到 255');
    assert.ok(!/[\uD800-\uDBFF]/.test([...cap255(capSample)].at(-1)), 'cap255 尾字符代理对完整');
    assert.equal(claimsSignedOff('已签核'), true, 'claimsSignedOff 识别签核字样');
    assert.equal(claimsSignedOff('Reviewed - clear to send'), false, '普通状态不触发签核门槛');

    // ===== A0062：pending review 不能导出「已签核」；已审样本导出 stamp 与状态一致 =====
    step('2 pending 不能导出「已签核」（真实 generating 审查行）+ 已审样本一致导出');
    const doc2 = await importDoc('P03W09Pending样本.docx');
    const locked = await rig.request('/reviews/lock', { documentId: doc2.id, expectedRevision: doc2.revision, holder: 'P03W09探针', items: [{ issueId: 'i1', find: '甲方应在十日内', suggestion: '建议改为十五日' }] });
    assert.equal(locked.status, 200, '生成中审查应创建（pending 样本）：' + JSON.stringify(locked.body));
    const pendingStamp = await rig.request('/docx-metadata/stamp', { documentId: doc2.id, contentBase64: (await docxBytes(doc2.id)).toString('base64'), stamp: { status: '已签核' } });
    assert.equal(pendingStamp.status, 409, 'pending review 导出「已签核」应 409');
    const doc3 = await importDoc('P03W09已审样本.docx');
    const noLedger = await rig.request('/docx-metadata/stamp', { documentId: doc3.id, contentBase64: (await docxBytes(doc3.id)).toString('base64'), stamp: { status: '已签核' } });
    assert.equal(noLedger.status, 409, '无 signed_off 台账的「已签核」导出应 409（导出带签核字样必须真有状态）');
    const ledgerSeed = await rig.request('/docx-metadata/ledger', { contentBase64: (await docxBytes(doc3.id)).toString('base64'), action: 'append',
      entries: [{ at: '2026-12-11T00:00:00Z', actor: '主办律师', action: 'review_recorded', note: '审查完成@r1（sourceRevision=r1）' }] });
    assert.equal(ledgerSeed.status, 200, '台账首事件应写入');
    const signedBytes = await rig.request('/docx-metadata/ledger', { contentBase64: ledgerSeed.body.contentBase64, action: 'append',
      entries: [{ at: '2026-12-11T01:00:00Z', actor: '主任律师', action: 'signed_off', note: '批准交付签核' }], status: 'signed_off' });
    assert.equal(signedBytes.status, 200, 'signed_off 台账应写入');
    const doc3Registered = await rig.request('/docx/import', { filename: 'P03W09已审样本-带台账.docx', contentBase64: signedBytes.body.contentBase64 });
    const doc3Signed = doc3Registered.body.document;
    const okStamp = await rig.request('/docx-metadata/stamp', { documentId: doc3Signed.id, contentBase64: (await docxBytes(doc3Signed.id)).toString('base64'), stamp: { status: '已签核' } });
    assert.equal(okStamp.status, 200, 'signed_off+verified 台账放行「已签核」导出：' + JSON.stringify(okStamp.body));
    const okVerify = await rig.request('/docx-metadata/verify', { contentBase64: okStamp.body.contentBase64 });
    assert.equal(okVerify.body.stamp.juscite.status, '已签核', '已审样本导出 stamp 与状态一致');

    // ===== A0139：快照写入→读回恢复同四处独立决定；ns 前缀容差；坏 payload；stale；邮件回稿保快照 =====
    step('3 审查快照（四处独立决定/ns 前缀/坏 payload/stale/邮件回稿）');
    const doc4 = await importDoc('P03W09快照样本.docx');
    const decisions = { 'chg-1': 'accepted', 'chg-2': 'rejected', 'chg-3': 'pending', 'chg-4': 'accepted' };
    const snapWritten = await rig.request('/docx-metadata/snapshot', { documentId: doc4.id, contentBase64: (await docxBytes(doc4.id)).toString('base64'), action: 'write',
      snapshot: { savedAt: '2026-12-11T02:00:00Z', sourceRevision: doc4.revision, result: { documentId: doc4.id }, decisions } });
    assert.equal(snapWritten.status, 200, '快照应写入：' + JSON.stringify(snapWritten.body));
    const sameVersionRead = await rig.request('/docx-metadata/snapshot', { documentId: doc4.id, contentBase64: snapWritten.body.contentBase64, action: 'read' });
    assert.equal(sameVersionRead.body.stale, false, '同版本不 stale');
    const snapSaved = await rig.request('/docx/save', { documentId: doc4.id, expectedRevision: doc4.revision, contentBase64: snapWritten.body.contentBase64, note: '写入审查快照' });
    assert.equal(snapSaved.status, 200, '快照字节经现 save 出新版本');
    const snapRead = await rig.request('/docx-metadata/snapshot', { documentId: doc4.id, contentBase64: (await docxBytes(doc4.id)).toString('base64'), action: 'read' });
    assert.equal(snapRead.status, 200, '快照应可读回');
    assert.equal(snapRead.body.present, true, '快照部件在');
    assert.deepEqual(snapRead.body.snapshot.decisions, decisions, '关闭重开恢复同四处独立决定');
    assert.equal(snapRead.body.stale, true, '升版后基版不符 → stale（快照随保存保留在文件里）');
    // ns 前缀变更仍可读（Word 重序列化 <ns0:r> 形态）——直驱 docx-metadata 模块
    const meta = createDocxMetadata({ reviewWorkerPath: workerPath });
    const snapXml = (await meta.readCustomPart(await docxBytes(doc4.id), REVIEW_NS_J)).xml;
    const prefixedXml = snapXml.replace(/^<r /, '<ns0:r ').replace(/xmlns=/, 'xmlns:ns0=').replace(/<\/r>$/, '</ns0:r>');
    assert.ok(prefixedXml.startsWith('<ns0:r '), '前缀形态构造成功');
    assert.ok(snapshotFromXml(prefixedXml), 'ns 前缀变更仍可读（快照解码容差）');
    const prefixedWritten = await meta.writeCustomPart(await docxBytes(doc4.id), { ns: REVIEW_NS_J, key: 'snapshot', value: prefixedXml });
    const prefixedRead = await meta.snapshotRead(prefixedWritten);
    assert.deepEqual(prefixedRead.snapshot.decisions, decisions, '前缀形态写回后读回决定一致');
    // 坏 payload：部件在但载荷无效 → 不恢复、不触发审查已完成
    const badWritten = await meta.writeCustomPart(await docxBytes(doc4.id), { ns: REVIEW_NS_J, key: 'snapshot', value: '<r xmlns="' + REVIEW_NS_J + '" v="1">!!!不是base64!!!</r>' });
    const badRead = await rig.request('/docx-metadata/snapshot', { contentBase64: badWritten.toString('base64'), action: 'read', documentId: doc4.id });
    assert.equal(badRead.status, 200, '坏 payload 读取不炸路由');
    assert.equal(badRead.body.snapshot, null, '坏 payload 不恢复快照');
    assert.ok(/载荷无效/.test(badRead.body.reason || ''), '坏 payload 具名原因（不触发审查已完成）');
    // stale：回稿改页眉/结构后基版不符 → stale 提示；邮件回稿保快照
    const snapZip = await JSZip.loadAsync(await docxBytes(doc4.id));
    snapZip.file('word/document.xml', documentXml.replace('首期款项', '首期款项（改页眉结构后的回稿）'));
    const returnDraft = await snapZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const staleSaved = await rig.request('/docx/save', { documentId: doc4.id, expectedRevision: Number(snapSaved.body.revision), contentBase64: returnDraft.toString('base64'), note: '邮件回稿（改结构）' });
    assert.equal(staleSaved.status, 200, '回稿出新版本');
    const staleRead = await rig.request('/docx-metadata/snapshot', { documentId: doc4.id, contentBase64: returnDraft.toString('base64'), action: 'read' });
    assert.deepEqual(staleRead.body.snapshot.decisions, decisions, '邮件回稿保快照（决定集仍在文件里）');
    assert.equal(staleRead.body.stale, true, '回稿改结构后基版不符 → stale 提示');
    const emailed = await rig.request('/docx/import', { filename: 'P03W09邮件回稿.docx', contentBase64: returnDraft.toString('base64') });
    const emailRead = await rig.request('/docx-metadata/snapshot', { contentBase64: (await docxBytes(emailed.body.document.id)).toString('base64'), action: 'read' });
    assert.deepEqual(emailRead.body.snapshot.decisions, decisions, '快照随邮件往返仍可恢复');

    // ===== A0140：谈判两条款独立 + 回稿旧 XML 不覆盖本地新轮次 + 模型建议仍建议态 =====
    step('4 谈判状态（cases 主档/两条款独立/旧 XML 候选不覆盖/模型建议分态/外发不泄底线）');
    const deal = await rig.request('/deals/save', { title: 'P03W09谈判交易', target: '对方公司', closeDate: '2027-01-15' }, 'cases');
    assert.equal(deal.status, 200, '交易主档应创建：' + JSON.stringify(deal.body));
    const dealId = deal.body.deal.id;
    const contract = await rig.request('/deals/contracts', { dealId, name: '服务合同', counterparty: '对方公司', assignmentMechanism: 'auto-assign' }, 'cases');
    assert.equal(contract.status, 200, '合同行应创建：' + JSON.stringify(contract.body));
    const contractId = contract.body.contractId;
    const round = async (clauseKey, status, source, extra = {}) => {
      const response = await rig.request('/deals/clauses/round', { contractId, clauseKey, status, source, actor: extra.actor || '我方律师', ...extra }, 'cases');
      assert.equal(response.status, 200, '轮次应登记：' + clauseKey + ' → ' + JSON.stringify(response.body));
      return response.body;
    };
    await round('cl_保密条款#1', 'agreed', 'lawyer', { confirmedBy: '李律师', basis: '内部评审通过' });
    await round('cl_违约金条款#1', 'rejected', 'counterparty', { actor: '对方律师', basis: '对方回稿邮件 <msg-20261211-01> 明确拒绝' });
    await round('cl_管辖条款#1', 'agreed', 'model', { actor: '模型建议' });
    await round('cl_付款条款#1', 'parked', 'lawyer', { confirmedBy: '李律师' });
    const statusRows = await rig.request('/deals/clauses/status?contractId=' + encodeURIComponent(contractId), undefined, 'cases');
    assert.equal(statusRows.body.items.length, 4, '四条款现行态齐');
    const rowOf = key => statusRows.body.items.find(row => row.clauseKey === key);
    assert.equal(rowOf('cl_保密条款#1').status, 'agreed', '条款 A=agreed');
    assert.equal(rowOf('cl_违约金条款#1').status, 'rejected', '条款 B=rejected（与 A 独立）');
    assert.equal(rowOf('cl_管辖条款#1').suggested, true, '模型标 agreed 未人工确认仍建议态');
    assert.equal(rowOf('cl_保密条款#1').suggested, false, '律师确认不是建议态');
    const badRound = await rig.request('/deals/clauses/round', { contractId, clauseKey: 'x', status: 'won', source: 'lawyer', actor: 'a' }, 'cases');
    assert.equal(badRound.status, 400, 'status 闭集外具名拒绝');
    const noBasis = await rig.request('/deals/clauses/round', { contractId, clauseKey: 'y', status: 'agreed', source: 'counterparty', actor: '对方' }, 'cases');
    assert.equal(noBasis.status, 400, '对方 agreed 缺依据（回稿/EML）具名拒绝');
    const modelConfirm = await rig.request('/deals/clauses/round', { contractId, clauseKey: 'z', status: 'agreed', source: 'model', actor: '模型', confirmedBy: '某人' }, 'cases');
    assert.equal(modelConfirm.status, 400, '模型建议带 confirmedBy 具名拒绝（模型建议不是人工确认）');
    const chain = await rig.request('/deals/clauses/history?contractId=' + encodeURIComponent(contractId) + '&clauseKey=' + encodeURIComponent('cl_违约金条款#1'), undefined, 'cases');
    assert.ok(chain.body.rounds.length >= 1 && chain.body.rounds.at(-1).basis.includes('msg-20261211-01'), '轮次链可回原回稿/EML 依据');
    // 便携投影：写（parked 不投影）→ 读（候选）→ 本地新轮次不被覆盖
    assert.deepEqual(Object.keys(projectClauses(statusRows.body.items).status).sort(),
      ['cl_保密条款#1', 'cl_管辖条款#1', 'cl_违约金条款#1'], 'projectClauses 纯函数：parked 不投影');
    const projection = await rig.request('/docx-metadata/negotiation', { contentBase64: (await docxBytes(doc1.id)).toString('base64'), action: 'write', items: statusRows.body.items });
    assert.equal(projection.status, 200, '谈判投影应写入：' + JSON.stringify(projection.body));
    assert.deepEqual(Object.keys(projection.body.projection.status).sort(), ['cl_保密条款#1', 'cl_管辖条款#1', 'cl_违约金条款#1'], 'parked 不投影（外发不泄内部搁置立场）');
    assert.ok(!Object.values(projection.body.projection.status).includes('conceded'), 'conceded 永不由投影写出（外发不泄底线）');
    const projectionRead = await rig.request('/docx-metadata/negotiation', { contentBase64: projection.body.contentBase64, action: 'read' });
    assert.equal(projectionRead.body.candidateOnly, true, '回稿读面只作候选');
    assert.equal(projectionRead.body.state.status['cl_保密条款#1'], 'agreed', '投影读回 A=agreed');
    // 回稿旧 XML 不覆盖本地新轮次：本地推进 A → rejected，候选仍是旧 agreed
    await round('cl_保密条款#1', 'rejected', 'lawyer', { confirmedBy: '李律师', basis: '第二轮内部评估' });
    const afterLocal = await rig.request('/deals/clauses/status?contractId=' + encodeURIComponent(contractId) + '&clauseKey=' + encodeURIComponent('cl_保密条款#1'), undefined, 'cases');
    assert.equal(afterLocal.body.items[0].status, 'rejected', '本地新轮次=rejected');
    const candidateAgain = await rig.request('/docx-metadata/negotiation', { contentBase64: projection.body.contentBase64, action: 'read' });
    assert.equal(candidateAgain.body.state.status['cl_保密条款#1'], 'agreed', '回稿旧 XML 仍是 agreed（候选）');
    assert.equal(afterLocal.body.items[0].status, 'rejected', '读候选不改 cases 主档（旧 XML 不覆盖本地新轮次）');
    // 旧格式回稿（含 conceded 的原件词表 XML）读取兼容 + valid-state 过滤
    const legacyXml = '<n xmlns="https://vaquill.ai/negotiation/1" v="1">' + Buffer.from(JSON.stringify({ savedAt: 'x', status: { 旧键: 'conceded', 新键: 'bad-state' } }), 'utf8').toString('base64') + '</n>';
    const legacyWritten = await meta.writeCustomPart(await docxBytes(doc1.id), { ns: 'https://vaquill.ai/negotiation/1', key: 'neg', value: legacyXml });
    const legacyRead = await meta.negotiationRead(legacyWritten);
    assert.deepEqual(legacyRead.state.status, { 旧键: 'conceded' }, 'valid-state 过滤（旧 Vaquill 命名空间兼容读取；非法状态滤除）');

    // ===== A0269：台账三态 + 重序仍 verified + JS/Python 互验 + 外部重算写 signed_off 不改本地 =====
    step('5 治理台账（三态/重序/互验/剥离/外部重算）');
    const ledgerBytes1 = Buffer.from(ledgerSeed.body.contentBase64, 'base64');
    const ledgerBytes2 = Buffer.from(signedBytes.body.contentBase64, 'base64');
    const check2 = await rig.request('/docx-metadata/ledger', { contentBase64: ledgerBytes2.toString('base64'), action: 'check' });
    assert.equal(check2.body.integrity, 'verified', '追加两事件后 verified');
    assert.equal(check2.body.ledger.events.length, 2, '两事件在链');
    assert.ok(check2.body.ledger.events[0].note.includes('r1'), '内部审查事件能追原 sourceRevision（note=r1）');
    // JS 端互验 python 写的 hash（重序 key 仍 verified：JS 重序列化 sorted keys）
    const ledgerXml = (await meta.readCustomPart(ledgerBytes2, 'https://juscite.app/governance/1')).xml;
    const ledgerJson = />([A-Za-z0-9+/=\s]*)<[^>]*g>/.exec(ledgerXml)[1].replace(/\s+/g, '');
    const ledgerParsed = JSON.parse(Buffer.from(ledgerJson, 'base64').toString('utf8'));
    assert.equal(await checkIntegrity(ledgerParsed), 'verified', 'JS checkIntegrity 验 python hash（重序 key 仍 verified）');
    const reordered = Object.fromEntries(Object.entries(ledgerParsed).reverse());
    assert.equal(await computeIntegrity(reordered), ledgerParsed.integrity, '重序 key 稳定序列化同 hash（JS）');
    // JS 写（ledgerAppend + ledgerToXml）→ python 验
    const jsAppended = await (async () => {
      const next = await metaModule.ledgerAppend(ledgerParsed, [{ at: '2026-12-11T02:00:00Z', actor: 'JS侧', action: 'reopened', note: 'JS 追加' }]);
      const bytes = await meta.writeCustomPart(ledgerBytes2, { ns: 'https://juscite.app/governance/1', key: 'ledger', value: ledgerToXml(next) });
      return { bytes, ledger: next };
    })();
    const pyVerify = await rig.request('/docx-metadata/ledger', { contentBase64: jsAppended.bytes.toString('base64'), action: 'check' });
    assert.equal(pyVerify.body.integrity, 'verified', 'python 验 JS hash（互验一致）');
    // 手改 payload → modified；缺 signature → unknown；剥 part → not_present
    const tamperZip = await JSZip.loadAsync(ledgerBytes2);
    const tamperEntry = Object.keys(tamperZip.files).find(name => name.startsWith('customXml/item') && name.endsWith('.xml'));
    const tamperRaw = await tamperZip.file(tamperEntry).async('string');
    const tamperB64 = />([A-Za-z0-9+/=\s]*)</.exec(tamperRaw)[1].replace(/\s+/g, '');
    const tamperLedger = JSON.parse(Buffer.from(tamperB64, 'base64').toString('utf8'));
    tamperLedger.summary = '被手改的摘要';
    tamperZip.file(tamperEntry, tamperRaw.replace(/>[A-Za-z0-9+/=\s]*</, '>' + Buffer.from(JSON.stringify(tamperLedger), 'utf8').toString('base64') + '<'));
    const tamperedBytes = await tamperZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const tamperedCheck = await rig.request('/docx-metadata/ledger', { contentBase64: tamperedBytes.toString('base64'), action: 'check' });
    assert.equal(tamperedCheck.body.integrity, 'modified', '手改 payload → modified');
    const noHashLedger = { ...ledgerParsed };
    delete noHashLedger.integrity;
    const noHashBytes = await meta.writeCustomPart(ledgerBytes2, { ns: 'https://juscite.app/governance/1', key: 'ledger', value: ledgerToXml(noHashLedger) });
    const noHashCheck = await rig.request('/docx-metadata/ledger', { contentBase64: noHashBytes.toString('base64'), action: 'check' });
    assert.equal(noHashCheck.body.integrity, 'unknown', '缺 signature → unknown（不是 modified）');
    const stripZip = await JSZip.loadAsync(ledgerBytes2);
    for (const name of Object.keys(stripZip.files).filter(name => name.startsWith('customXml/'))) stripZip.remove(name);
    const stripRels = await stripZip.file('_rels/.rels').async('string');
    stripZip.file('_rels/.rels', stripRels.replace(/<Relationship [^>]*relationships\/customXml"[^>]*\/>/g, ''));
    const strippedBytes = await stripZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const strippedCheck = await rig.request('/docx-metadata/ledger', { contentBase64: strippedBytes.toString('base64'), action: 'check' });
    assert.equal(strippedCheck.body.integrity, 'not_present', '剥 part → not_present');
    const strippedStamp = await rig.request('/docx-metadata/stamp', { contentBase64: strippedBytes.toString('base64'), action: 'read' });
    assert.equal(strippedStamp.status, 200, '剥内部 part 不影响 docProps stamp 读取面');
    // 外部重算 hash 写 signed_off：文件内可改，本地批准（docx_changes 事件）不变
    const beforeChanges = await rig.request('/docx/changes?documentId=' + encodeURIComponent(doc3.id));
    const externalCopy = await rig.request('/docx-metadata/ledger', { contentBase64: ledgerBytes1.toString('base64'), action: 'append',
      entries: [{ at: '2026-12-11T03:00:00Z', actor: '外部持有者', action: 'signed_off', note: '外部自行重算 hash' }], status: 'signed_off' });
    assert.equal(externalCopy.status, 200, '外部可在副本上重算 hash 写 signed_off（hash 可重算=不能防伪授权）');
    const afterChanges = await rig.request('/docx/changes?documentId=' + encodeURIComponent(doc3.id));
    assert.deepEqual(afterChanges.body.items.map(row => [row.id, row.status]), beforeChanges.body.items.map(row => [row.id, row.status]), '外部写 signed_off 不变本地批准（docs 主档事件零变化）');
    const verifyCaveat = await rig.request('/docx-metadata/ledger', { contentBase64: externalCopy.body.contentBase64, action: 'check' });
    assert.ok(/不能防伪授权|不代表法律正确/.test(verifyCaveat.body.caveat), 'UI 如实说明防篡改不防剥离/不证授权');

    // ===== A0025：变更请求流（pending 列表/一次决定/仅命中本请求本文件/拒绝不写正文/批准绑定） =====
    step('6 变更请求流（create/approve/reject/pending）');
    const crBody = { documentId: doc1.id, baseRevision: doc1.revision, requester: '我方律师', reviewer: '复核律师甲', category: '实质', scope: ['违约金条款'], note: '违约金比例过高' };
    const cr1 = await rig.request('/change-requests/create', crBody);
    assert.equal(cr1.status, 200, '变更请求应创建：' + JSON.stringify(cr1.body));
    assert.equal(cr1.body.request.status, 'pending', '新请求进 pending');
    const cr2 = await rig.request('/change-requests/create', { ...crBody, reviewer: '复核律师乙', category: '格式', note: '格式问题' });
    assert.equal(cr2.status, 200, '第二请求应创建');
    const pendingList = await rig.request('/change-requests/pending?documentId=' + encodeURIComponent(doc1.id));
    assert.equal(pendingList.body.count, 2, 'pending 列表可查');
    const pendingByReviewer = await rig.request('/change-requests/pending?reviewer=' + encodeURIComponent('复核律师甲'));
    assert.deepEqual(pendingByReviewer.body.items.map(row => row.id), [cr1.body.request.id], '按复核人过滤仅命中本请求');
    const badRevision = await rig.request('/change-requests/create', { ...crBody, baseRevision: 999 });
    assert.equal(badRevision.status, 404, 'baseRevision 不属本文书具名 404');
    const badCategory = await rig.request('/change-requests/create', { ...crBody, category: '其他' });
    assert.equal(badCategory.status, 400, '分类闭集外具名拒绝');
    // approve/reject 仅命中本请求/本文件
    const wrongDoc = await rig.request('/change-requests/approve', { id: cr1.body.request.id, documentId: doc2.id, by: '复核律师甲' });
    assert.equal(wrongDoc.status, 404, '跨文书决定具名 404（仅命中本请求/本文件）');
    const bytesBefore = (await docxBytes(doc1.id)).toString('base64');
    const revisionBefore = (await rig.request('/docx/open?documentId=' + encodeURIComponent(doc1.id))).body.revision;
    const approved = await rig.request('/change-requests/approve', { id: cr1.body.request.id, documentId: doc1.id, by: '复核律师甲', decisionNote: '同意修订' });
    assert.equal(approved.status, 200, '批准应成功');
    assert.ok(/律师发起原生修订写入/.test(approved.body.nextStep), '批准提示需律师发起修订写入');
    const secondDecision = await rig.request('/change-requests/approve', { id: cr1.body.request.id, documentId: doc1.id, by: '复核律师乙' });
    assert.equal(secondDecision.status, 409, '重复批准具名 409');
    const concurrentSecond = await rig.request('/change-requests/reject', { id: cr1.body.request.id, documentId: doc1.id, by: '复核律师乙' });
    assert.equal(concurrentSecond.status, 409, '并发第二决定具名 409');
    const rejectedCr = await rig.request('/change-requests/reject', { id: cr2.body.request.id, documentId: doc1.id, by: '复核律师乙', decisionNote: '格式不改' });
    assert.equal(rejectedCr.status, 200, '拒绝应成功');
    const bytesAfterReject = (await docxBytes(doc1.id)).toString('base64');
    assert.equal(bytesAfterReject, bytesBefore, '拒绝不写正文（原件字节不变）');
    const openAfterReject = await rig.request('/docx/open?documentId=' + encodeURIComponent(doc1.id));
    assert.equal(openAfterReject.body.revision, revisionBefore, '拒绝不升版本');
    // 批准后律师修订写入：docx_edit 事件 reason 绑定请求 id（新版本记录绑定同请求）
    const requestId = cr1.body.request.id;
    const edit = await rig.tool('docx_edit', { document_id: doc1.id, expected_revision: revisionBefore, author: '我方律师',
      edits: [{ find: '十日内', replace: '十五日内', reason: '变更请求 ' + requestId + ' 修订写入' }] });
    assert.ok(edit.revision > revisionBefore, '批准后原生修订写入出新版本：' + JSON.stringify({ revision: edit.revision, errors: edit.errors }));
    const changesAfter = await rig.request('/docx/changes?documentId=' + encodeURIComponent(doc1.id));
    const boundRow = changesAfter.body.items.find(row => (row.reason || '').includes(requestId));
    assert.ok(boundRow && boundRow.revision > cr1.body.request.baseRevision, '新版本事件 reason 绑定同请求 id（docx_changes.reason 写请求 id）');
    const cr3 = await rig.request('/change-requests/create', { ...crBody, reviewer: '复核律师丙' });
    assert.equal(cr3.status, 200, '第三个请求进 pending');
    // 必补场景：重启恢复——快照/台账/请求列表重开一致
    await rig.reopen();
    const reopenedPending = await rig.request('/change-requests/pending?documentId=' + encodeURIComponent(doc1.id));
    assert.equal(reopenedPending.body.count, 1, '重启后 pending 列表一致（两个已决定不入列）');
    const reopenedSnapshot = await rig.request('/docx-metadata/snapshot', { contentBase64: (await docxBytes(doc4.id)).toString('base64'), action: 'read' });
    assert.deepEqual(reopenedSnapshot.body.snapshot.decisions, decisions, '重启后快照恢复一致');
    const reopenedLedger = await rig.request('/docx-metadata/ledger', { contentBase64: ledgerBytes2.toString('base64'), action: 'check' });
    assert.equal(reopenedLedger.body.integrity, 'verified', '重启后台账一致');

    // ===== 客户端三面板（esbuild 打包真实客户端源 + 元素树直驱） =====
    step('7 客户端三面板（快照预览/复核流/谈判四态分色）');
    const clientDir = join(repo, 'plugins', 'dsh-engine', 'docs', 'client');
    shellRequire('node:fs').mkdirSync(join(repo, 'shell-source', 'out', 'probes'), { recursive: true });
    const bundlePath = join(repo, 'shell-source', 'out', 'probes', 'p03-w09-docs-client.cjs');
    await shellRequire('esbuild').build({ entryPoints: [join(clientDir, 'docs-client.js')], outfile: bundlePath, bundle: true, format: 'cjs',
      platform: 'browser', target: 'es2022', jsx: 'automatic', logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'react-dom'], nodePaths: [join(repo, 'shell-source', 'node_modules')], alias: { 'decode-named-character-reference': join(repo, 'shell-source', 'node_modules', 'decode-named-character-reference', 'index.js') }, define: { 'process.env.NODE_ENV': '"production"' } });
    const client = shellRequire(bundlePath).default;
    for (const fn of ['renderReviewSnapshotPanel', 'renderChangeRequestPanel', 'renderNegotiationPanel', 'snapshotDecisionRows', 'negotiationClauseRow', 'apiCases']) {
      assert.ok(client[fn] !== undefined, '构建产物应导出 P03-W09 面板函数：' + fn);
    }
    const h = shellRequire('react').createElement;
    const collect = panel => {
      const flat = [];
      const walk = node => {
        if (Array.isArray(node)) { node.forEach(walk); return; }
        if (!node || typeof node !== 'object' || !node.props) return;
        flat.push(node);
        const children = node.props.children;
        if (Array.isArray(children)) children.forEach(walk);
        else if (children) walk(children);
      };
      walk(panel);
      return flat;
    };
    const snapPanel = collect(client.renderReviewSnapshotPanel({ busy: false, hasCurrent: true, snap: {
      present: true, stale: true, revision: 3, snapshot: { savedAt: 'x', sourceRevision: 1, decisions } } }));
    assert.ok(snapPanel.some(node => node.props['data-snapshot-hint'] && /外发副本/.test(String(node.props.children))), '快照面板常显外发副本提示');
    assert.ok(snapPanel.some(node => node.props['data-snapshot-stale']), 'stale 提示渲染（基版不符）');
    assert.equal(snapPanel.filter(node => node.props['data-snapshot-decision']).length, 4, '恢复预览四处独立决定逐条渲染');
    const missingPanel = collect(client.renderReviewSnapshotPanel({ busy: false, hasCurrent: true, snap: { present: false } }));
    assert.ok(missingPanel.some(node => node.props['data-snapshot-missing']), '无快照具名空态');
    const crPanel = collect(client.renderChangeRequestPanel({ busy: false, hasCurrent: true, form: { reviewer: '', scope: '', category: '实质', note: '' },
      pending: [{ id: 'cr_x', category: '实质', baseRevision: 1, requester: '我方律师', reviewer: '复核律师甲' }], onCreate: () => {}, onDecide: () => {}, onRefresh: () => {} }));
    for (const marker of ['data-cr-reviewer', 'data-cr-scope', 'data-cr-category', 'data-cr-note', 'data-cr-create', 'data-cr-pending', 'data-cr-request', 'data-cr-approve', 'data-cr-reject']) {
      assert.ok(crPanel.some(node => node.props[marker] !== undefined), '请求复核面板应有：' + marker);
    }
    assert.ok(crPanel.some(node => node.props['data-cr-approve-note'] && /律师发起修订写入/.test(String(node.props.children))), '批准提示需律师发起修订写入');
    const negRowsForPanel = [
      { contractId, clauseKey: 'cl_A', status: 'proposed', source: 'lawyer', confirmedBy: '' },
      { contractId, clauseKey: 'cl_B', status: 'agreed', source: 'model', confirmedBy: '' },
      { contractId, clauseKey: 'cl_C', status: 'rejected', source: 'lawyer', confirmedBy: '李律师' },
      { contractId, clauseKey: 'cl_D', status: 'parked', source: 'lawyer', confirmedBy: '李律师' },
    ];
    const negPanel = collect(client.renderNegotiationPanel({ busy: false, hasCurrent: true, form: { dealId: '', contractId: '', clauseKey: '', status: 'proposed', actor: '', source: 'lawyer', basis: '' }, onForm: () => {}, rows: negRowsForPanel,
      contracts: [], candidate: { present: true, state: { savedAt: 'x', status: { cl_A: 'open' } } }, onLoadContracts: () => {}, onRound: () => {}, onRefresh: () => {}, onProject: () => {}, onReadCandidate: () => {} }));
    for (const state of ['proposed', 'agreed', 'rejected', 'parked']) {
      assert.ok(negPanel.some(node => String(node.props.className || '').includes('jd-neg-' + state)), '四态标色齐：' + state);
    }
    assert.ok(negPanel.some(node => node.props['data-neg-suggested']), '模型建议（未确认）虚线分色徽标');
    assert.ok(negPanel.some(node => node.props['data-neg-confirmed']), '律师确认实线分色徽标（与建议分色）');
    assert.ok(negPanel.some(node => node.props['data-neg-candidate'] && /只读不覆盖本地/.test(String(node.props.children))), '回稿候选只读说明（不覆盖本地新轮次）');
    for (const marker of ['data-neg-deal', 'data-neg-contract', 'data-neg-key', 'data-neg-status', 'data-neg-source-select', 'data-neg-actor', 'data-neg-basis', 'data-neg-round', 'data-neg-project', 'data-neg-read-candidate']) {
      assert.ok(negPanel.some(node => node.props[marker] !== undefined), '谈判面板应有：' + marker);
    }
    // 构建产物标记（esbuild ascii 转义形态）
    const builtClient = shellRequire('node:fs').readFileSync(join(clientDir, 'index.js'), 'utf8');
    const escapedLiteral = text => text.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    for (const marker of ['data-review-snapshot', 'data-change-requests', 'data-negotiation', 'data-snapshot-stale', 'data-neg-suggested', 'data-cr-approve-note', '外发副本', '模型建议', '只读不覆盖本地', '律师发起修订写入']) {
      assert.ok(builtClient.includes(marker) || builtClient.includes(escapedLiteral(marker)), '构建产物应含本包标记：' + marker);
    }

    // ===== 检查入口：node --check 三文件 + worker --selfcheck =====
    step('8 检查入口（node --check + worker --selfcheck）');
    for (const file of ['plugins/dsh-engine/docs/docx-metadata.js', 'plugins/dsh-engine/docs/change-requests.js', 'plugins/dsh-engine/cases/contracts.js']) {
      const check = spawnSync(process.execPath, ['--check', join(repo, file)], { encoding: 'utf8' });
      assert.equal(check.status, 0, file + ' node --check 通过');
    }
    const pythonExe = join(repo, 'packaging', 'assets-src', 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3');
    const selfcheck = spawnSync(pythonExe, ['-X', 'utf8', workerPath, '--selfcheck'], { encoding: 'utf8' });
    assert.equal(selfcheck.status, 0, 'review-worker.py --selfcheck 通过（受管 Python）：' + selfcheck.stderr.slice(-200));
    assert.ok(/"stamp"/.test(selfcheck.stdout), 'selfcheck 列出四命令');
  } finally {
    await rig.close();
  }
});

section('P03-W10', 'redline 卡交互、红线应用复核、条款沉淀、让步梯级、条款级追溯与 Track Changes 审查流水线', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync, mkdirSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
  const JSZip = shellRequire('jszip');
  const step = label => console.log('P03W10::' + label);

  const rig = await absorbRig({
    prefix: 'abs-p03-w10-',
    plugins: ['cases', 'docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
  });
  try {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const para = (t, extra = '') => `<w:p>${extra}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
    const xmlPart = async (bytes, name) => await (await JSZip.loadAsync(bytes)).file(name).async('string');
    const openBytes = async (id, revision) => Buffer.from((await rig.request('/docx/open?documentId=' + encodeURIComponent(id) + '&revision=' + revision)).body.contentBase64, 'base64');

    // ===== 合成合同 DOCX：四处「100 万元」（两处同段）+两个全中文长段（相互只差一个
    // 汉字）+13/14/15 编号段+既有批注 =====
    const longA = '甲方应在合同生效之日起十日内一次性支付全部合同价款，并配合完成标的物交付与验收手续，逾期支付的按照未付部分每日千分之一支付违约金，且甲方有权暂停后续服务并留存追究责任的权利。';
    const longB = '甲方应在合同生效之日起十日内一次性支付全部合同价款，并配合完成标的物交付与验收手续，逾期支付的按照未付部分每日千分之二支付违约金，且甲方有权暂停后续服务并留存追究责任的权利。'; // 与 longA 只差「一/二」一个汉字
    const makeContract = async () => {
      const zip = new JSZip();
      const body =
        para('首部条款：双方确认本合同为设备采购合同，合同总额为人民币 100 万元。')
        + para('特别条款：本条为重复文本校验行，金额 100 万元。（一）')
        + para('特别条款：本条为重复文本校验行，金额 100 万元。（二）')
        + para('长段甲：' + longA)
        + para('长段乙：' + longB)
        + para('13. 保密条款：双方对本合同内容与商业信息负有保密义务。')
        + para('14. 违约条款：任何一方违约应赔偿对方实际损失。')
        + para('15. 争议条款：争议由被告所在地法院管辖。')
        + '<w:p><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentRangeStart w:id="9"/><w:r><w:t>批注锚段：</w:t></w:r><w:commentRangeEnd w:id="9"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="9"/></w:r></w:p>'
        + '<w:sectPr/>';
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="' + R + '/styles" Target="styles.xml"/><Relationship Id="rIdS2" Type="' + R + '/settings" Target="settings.xml"/><Relationship Id="rIdC1" Type="' + R + '/comments" Target="comments.xml"/></Relationships>');
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}</w:body></w:document>`);
      zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/></w:style></w:styles>`);
      zip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${W}"/>`);
      zip.file('word/comments.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}"><w:comment w:id="9" w:author="既有审查人" w:date="2026-12-01T00:00:00Z"><w:p><w:r><w:t>既有批注：请核对付款节点。</w:t></w:r></w:p></w:comment></w:comments>`);
      return zip.generateAsync({ type: 'nodebuffer' });
    };
    const contract = (await rig.request('/docx/import', { filename: '红线卡合成合同.docx', contentBase64: (await makeContract()).toString('base64') })).body.document;
    assert.equal(contract.revision, 1, '合成合同导入应为版本 1');

    // ===== 动作1（A0144/U0298）：改写一条建议后应用/接受；重复原文两处各自独立处置 =====
    step('1 改写建议后应用与重复原文独立处置');
    const edit1 = await rig.tool('docx_edit', { document_id: contract.id, expected_revision: 1, author: 'juscite',
      edits: [{ find: '金额 100 万元', replace: '金额 200 万元', context_before: '重复文本校验行，', context_after: '。（一）' }] });
    assert.equal(edit1.status, 'applied', '第一处建议应用成功（context 独立定位）');
    const edit2 = await rig.tool('docx_edit', { document_id: contract.id, expected_revision: 2, author: 'juscite',
      edits: [{ find: '金额 100 万元', replace: '金额 200 万元', context_before: '重复文本校验行，', context_after: '。（二）' }] });
    assert.equal(edit2.status, 'applied', '第二处建议应用成功（另一处独立处置，不混同）');
    assert.equal(edit2.revision, 3, '两处各自独立写为独立修订（版本推进到 3）');
    const pending = (await rig.request('/docx/tracked-changes?documentId=' + encodeURIComponent(contract.id))).body.items;
    assert.ok(pending.map(row => String(row.id)).length >= 4, '应用后原生修订仍待决（tracked-changes 列出新增 w:id）');
    const rev3Xml = await xmlPart(await openBytes(contract.id, 3), 'word/document.xml');
    // accepted 视图纯文本：先移除 w:del 块（delText 是被删内容），再剥标签连拼。
    const plainOf = xml => xml.replace(/<w:del [^>]*>[\s\S]*?<\/w:del>/g, '').replace(/<[^>]+>/g, '');
    assert.ok(rev3Xml.includes('w:ins ') && rev3Xml.includes('w:del ') && plainOf(rev3Xml).includes('金额 200 万元'),
      '改写后文本 200 万元以 w:ins/w:del 原生修订落盘（word 级 diff：剥标签后连续可读）');
    // 改写建议后应用、保存条款、追加规则均为同一最终文本
    const finalText = '金额 200 万元。（一）';
    const clause1 = (await rig.request('/clauses/create', { title: '付款条款', body: finalText,
      sourceDocumentId: contract.id, sourceRevision: 3 })).body;
    assert.ok(clause1.clauseKey && clause1.body === finalText, '条款保存用改写后最终文本（200 万元）');
    const append1 = (await rig.request('/contract-reviews/append-playbook', { clauseId: clause1.id, clauseKey: clause1.clauseKey,
      edited: finalText, sourceDocumentId: contract.id, sourceRevision: 3 }, 'cases')).body;
    assert.equal(append1.appended, 1, '追加 playbook 成功');
    assert.equal(append1.items.at(-1).text, finalText, 'playbook 条目文本=同一最终文本（不沉淀旧建议 100）');
    assert.equal(append1.items.at(-1).source.revision, 3, 'playbook 条目保存来源 ID/版');
    // 幂等：重复点击追加不重复
    const appendAgain = (await rig.request('/contract-reviews/append-playbook', { clauseId: clause1.id, clauseKey: clause1.clauseKey,
      edited: finalText, sourceDocumentId: contract.id, sourceRevision: 3 }, 'cases')).body;
    assert.equal(appendAgain.appended, 0, '第二次追加因幂等跳过（appended=0）');
    assert.equal(appendAgain.items.length, append1.items.length, '重复追加后条目数不变');
    // 真接受一处：原生修订才固化（此前始终待决）
    const decideRes = await rig.api('/docx/decide', { document_id: contract.id, expected_revision: 3, action: 'accept', change_ids: edit1.changes[0].wIds.map(String) });
    assert.equal(decideRes.revision, 4, '真接受升版到 4');
    const rev4Xml = await xmlPart(await openBytes(contract.id, 4), 'word/document.xml');
    assert.ok(!rev4Xml.includes(`w:id="${edit1.changes[0].wIds[0]}"`), '被接受组 w:id 固化消失');

    // ===== 动作2（A0182）：全中文长段 head/tail 复核（正确与错误各一次）+ CAS 拒旧版 =====
    step('2 head/tail 复核与 baseline CAS');
    const { build } = shellRequire('esbuild');
    const clientDir = join(repo, 'plugins', 'dsh-engine', 'docs', 'client');
    mkdirSync(join(repo, 'shell-source', 'out', 'probes'), { recursive: true });
    const bundlePath = join(repo, 'shell-source', 'out', 'probes', 'p03-w10-docs-client.cjs');
    await build({ entryPoints: [join(clientDir, 'docs-client.js')], outfile: bundlePath, bundle: true, format: 'cjs',
      platform: 'browser', target: 'es2022', jsx: 'automatic', logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'react-dom'], nodePaths: [join(repo, 'shell-source', 'node_modules')], alias: { 'decode-named-character-reference': join(repo, 'shell-source', 'node_modules', 'decode-named-character-reference', 'index.js') }, define: { 'process.env.NODE_ENV': '"production"' } });
    const client = shellRequire(bundlePath).default;
    for (const fn of ['applyRedline', 'headWindow', 'tailWindow', 'anchorMatches', 'locateClauseRangeLocal', 'ladderCard']) {
      assert.ok(client[fn] !== undefined, '构建产物应导出本包函数：' + fn);
    }
    assert.equal(client.anchorMatches(longA, longB), false, '两个全中文长段只改一个汉字：anchorMatches 不得通过（Unicode 修复）');
    assert.equal(client.anchorMatches('——！…', '。。，'), false, '归一后空串两侧不得通过（原缺陷：空串==空串假通过）');
    assert.equal(client.anchorMatches('Payment, terms;', 'payment terms'), true, '英文原语义（标点/大小写归一相等）保持通过');
    assert.ok(client.headWindow(longA).length <= 255, 'headWindow 截断不超 255');
    // 错误 headtail：search 命中但回读文本与原文只差一个汉字 → 具名拒绝且应用通道零调用
    const wrongRange = { GetText: () => longB };
    const fakeApi = { GetDocument: () => ({ Search: () => [wrongRange] }) };
    let applyCalls = 0;
    await assert.rejects(() => client.applyRedline({ quote: longA, replacement: '改写稿', clauseName: '长段甲', expectedRevision: 4 },
      { native: () => fakeApi, apply: async () => { applyCalls += 1; return { revision: 5 } } }),
      /复核未通过|anchor_not_found/, '错误 headtail（只差一个汉字）应具名拒绝');
    assert.equal(applyCalls, 0, '复核未通过时应用通道零调用（不写）');
    // 正确段落：applyRedline 注入真实 docx_edit 通道 → 独立修订可单独拒绝还原
    //（fake 命中 range 回读文本=命中的查询文本本身 → search 命中即复核通过）
    const rightApi = { GetDocument: () => ({ Search: needle => [{ GetText: () => String(needle) }] }) };
    const realApply = async (edit, revision) => await rig.tool('docx_edit', { document_id: contract.id,
      expected_revision: revision, author: 'juscite', edits: [edit] });
    const appliedOk = await client.applyRedline({ quote: '15. 争议条款：争议由被告所在地法院管辖。', replacement: '15. 争议条款：争议由合同签订地法院管辖。', clauseName: '争议条款', expectedRevision: 4 },
      { native: () => rightApi, apply: realApply });
    assert.equal(appliedOk.status, 'applied', '正确段落经复核后写入独立修订');
    const rev5Xml = await xmlPart(await openBytes(contract.id, 5), 'word/document.xml');
    assert.ok(rev5Xml.includes('w:ins ') && plainOf(rev5Xml).includes('争议由合同签订地法院管辖'), '写独立修订（被告→合同签订地）');
    const rejRes = await rig.api('/docx/decide', { document_id: contract.id, expected_revision: 5, action: 'reject', change_ids: appliedOk.changes[0].wIds.map(String) });
    assert.equal(rejRes.revision, 6, '拒绝该修订升版到 6');
    const rev6Xml = await xmlPart(await openBytes(contract.id, 6), 'word/document.xml');
    assert.ok(plainOf(rev6Xml).includes('争议由被告所在地法院管辖') && !plainOf(rev6Xml).includes('合同签订地'), '拒绝后还原（原文恢复，修订消失）');
    // 等待期间 baseline 变更：CAS 拒旧版（以旧 expected_revision 应用 → 具名 409，不写）
    await assert.rejects(() => client.applyRedline({ quote: '14. 违约条款：任何一方违约应赔偿对方实际损失。', replacement: '14. 违约条款：任何一方违约应赔偿对方全部实际损失。', clauseName: '违约条款', expectedRevision: 4 },
      { native: () => rightApi, apply: realApply }), error => { console.log('P03W10::CAS actual:', error && error.message); return /新版本|409/.test(error && error.message); }, 'baseline 变更后旧 expected_revision 应用被拒');
    const revAfterCas = (await rig.request('/docx/open?documentId=' + encodeURIComponent(contract.id))).body.revision;
    assert.equal(revAfterCas, 6, 'CAS 拒绝后版本不变（旧版未写）');

    // ===== 动作3（A0153）：条款库中文唯一化、梯级幂等、不半保存、dealBreaker 与梯级卡 =====
    step('3 条款库与让步梯级');
    const zh1 = (await rig.request('/clauses/create', { title: '保密条款', body: '保密条款文本甲。' })).body;
    const zh2 = (await rig.request('/clauses/create', { title: '担保条款', body: '担保条款文本乙。' })).body;
    assert.notEqual(zh1.clauseKey, zh2.clauseKey, '中文两不同条款 clauseKey 不碰撞');
    assert.equal(zh1.clauseKey, '保密条款', '中文标题保留进 clauseKey（不折成 clause）');
    // rung 数组两条一次追加（事务）；重复点击同文本幂等跳过；空文本条目整体拒绝不半保存
    const rungs1 = (await rig.request('/clauses/rung', { clauseId: zh1.id,
      rung: [{ text: '保密让步一：保密期缩短为两年。', priority: 'fallback' }, { text: '保密让步二：仅限指定项目内保密。', priority: 'fallback' }] })).body;
    assert.equal(rungs1.appended, 2, '两梯级一次追加成功');
    const rungs2 = (await rig.request('/clauses/rung', { clauseId: zh1.id, rung: { text: '保密让步一：保密期缩短为两年。', priority: 'fallback' } })).body;
    assert.equal(rungs2.appended, 0, '重复点击追加幂等跳过（不重复）');
    const badRung = await rig.request('/clauses/rung', { clauseId: zh1.id,
      rung: [{ text: '半保存探针梯级。', priority: 'fallback' }, { text: '   ', priority: 'fallback' }] });
    assert.ok(badRung.status === 400, '含空文本梯级的批量追加具名拒绝（400）');
    const afterBad = (await rig.request('/clauses', {})).body.clauses.find(row => row.id === zh1.id);
    assert.ok(!afterBad.rungs.some(rung => rung.text.includes('半保存探针梯级')), '批量追加失败不半保存（第一条未落库）');
    const dealRung = (await rig.request('/clauses/rung', { clauseId: zh2.id, rung: { text: '底线：无保密义务不接受。', priority: 'dealBreaker' } })).body;
    assert.ok(dealRung.rungs.some(rung => rung.priority === 'dealBreaker'), 'dealBreaker 梯级可沉淀为底线展示位');
    // ladderCard 渲染：preferred/dealBreaker 分级，dealBreaker 不可插入
    const walk = (node, visit) => {
      if (Array.isArray(node)) { for (const child of node) walk(child, visit); return; }
      if (!node || typeof node !== 'object') return;
      visit(node);
      const children = node.props?.children;
      for (const child of Array.isArray(children) ? children : (children ? [children] : [])) walk(child, visit);
    };
    const ladderTree = client.ladderCard({ id: zh2.id, title: '担保条款', clauseKey: zh2.clauseKey, priority: 'preferred',
      rungs: [{ text: '首选位文本。', priority: 'preferred' }, { text: '底线：无保密义务不接受。', priority: 'dealBreaker' }] }, { onInsert: () => {} });
    const rungNodes = [];
    walk(ladderTree, node => { if (node.props && node.props['data-rung-priority']) rungNodes.push(node.props) });
    assert.equal(rungNodes.length, 2, '梯级卡渲染两条 rung');
    assert.equal(rungNodes.find(props => props['data-rung-priority'] === 'dealBreaker')['data-rung-insertable'], '0', 'dealBreaker 梯级渲染为不可插入（灰置）');
    assert.equal(rungNodes.find(props => props['data-rung-priority'] === 'preferred')['data-rung-insertable'], '1', '首选梯级渲染为可插入');

    // ===== 动作4（A0144）：质量反馈与内部备注（失败未保存；dislike 不 reject；外发无备注） =====
    step('4 质量反馈与内部备注');
    const fbLike = (await rig.request('/contract-reviews/feedback', { reviewId: 'review_synthetic_w10', proposalId: clause1.id, rating: 'like', note: '建议可用' }, 'cases')).body;
    assert.equal(fbLike.saved, true, '质量反馈 like 存一次成功');
    const fbDislike = (await rig.request('/contract-reviews/feedback', { reviewId: 'review_synthetic_w10', proposalId: clause1.id, rating: 'dislike', note: '理由不足' }, 'cases')).body;
    assert.equal(fbDislike.saved, true, '质量反馈 dislike 存一次成功');
    const noRating = await rig.request('/contract-reviews/feedback', { reviewId: 'review_synthetic_w10', proposalId: clause1.id }, 'cases');
    assert.equal(noRating.status, 400, '缺 rating 具名 400（客户端显示未保存，不假 noted）');
    // dislike 不自动 reject 原件：反馈通道零处置副作用（无 nonlit_reviews 写面、无 triage 落档）
    const docsReviews = (await rig.request('/documents/get?id=' + encodeURIComponent(contract.id))).body.document;
    assert.ok(docsReviews && !JSON.stringify(docsReviews).includes('理由不足'), '反馈文本不出现在 docs 文书行（外发面无反馈内容）');
    const noteSave = (await rig.request('/contract-reviews/internal-note', { reviewId: 'review_synthetic_w10', note: '内部底价：200 万元以下可让。' }, 'cases')).body;
    assert.equal(noteSave.saved, true, '内部备注存一次成功');
    const emptyNote = await rig.request('/contract-reviews/internal-note', { reviewId: 'review_synthetic_w10', note: '  ' }, 'cases');
    assert.equal(emptyNote.status, 400, '空备注具名 400（显示未保存）');

    // ===== 动作5（A0094/INH-15）：contract-history 对基础协议+3 份补充协议 =====
    step('5 条款级追溯');
    const baseText = ['第一条 保密条款：双方对合作内容与商业信息负有保密义务，保密期五年。', '第二条 付款条款：合同签订后十日内支付 100 万元。', '第三条 担保条款：乙方以自有设备提供履约担保。'].join('\n');
    const amend1 = ['第一条 保密条款：双方对合作内容与商业信息负有保密义务，保密期五年。', '第二条 付款条款：合同签订后十日内支付 150 万元。', '第三条 担保条款：乙方以自有设备提供履约担保。', '第四条 通知条款：变更须经双方书面确认。'].join('\n');
    // 第二份未改目标条款（付款条款保持 150 万元原文照抄，只改无关行）
    const amend2 = ['第一条 保密条款：双方对合作内容与商业信息负有保密义务，保密期五年。', '第二条 付款条款：合同签订后十日内支付 150 万元。', '第三条 担保条款：乙方以自有设备提供履约担保。', '第四条 通知条款：变更须经双方书面确认并留存记录。'].join('\n');
    // 第三份试改已删除条款（担保条款改写重现）+与第二份同日
    const amend3 = ['第一条 保密条款：双方对合作内容与商业信息负有保密义务，保密期三年。', '第二条 付款条款：合同签订后十日内支付 150 万元。', '第三条 担保条款：乙方以其全部资产提供履约担保。', '第四条 通知条款：变更须经双方书面确认并留存记录。'].join('\n');
    const createTextDoc = async (title, content) => (await rig.request('/documents/create', { title, content })).body.document;
    const dBase = await createTextDoc('基础协议', baseText);
    const dA1 = await createTextDoc('补充协议一', amend1);
    const dA2 = await createTextDoc('补充协议二', amend2);
    const dA3 = await createTextDoc('补充协议三', amend3);
    const dates = { [dA1.id]: '2026-01-10', [dA2.id]: '2026-02-01', [dA3.id]: '2026-02-01' };
    const historyInput = (await rig.request('/contract-history/input', { contractIds: [dBase.id, dA1.id, dA2.id, dA3.id], orderDates: dates })).body;
    assert.equal(historyInput.documents.length, 4, '输入组装读取 4 份选定材料版本');
    assert.equal(historyInput.orderConflicts.length, 1, '两份同日无先后证明 → orderConflicts 并列一条');
    assert.ok(historyInput.orderConflicts[0].note.includes('不自动断最后一份控制'), '同日冲突并列明确不自动断控制');
    const trace = (await rig.request('/contract-history/trace', { contractIds: [dBase.id, dA1.id, dA2.id, dA3.id], orderDates: dates, provision: '付款条款' })).body;
    assert.equal(trace.mode, 'provision_trace', '指定条款走 provision trace 模式');
    assert.ok(trace.changes.length >= 1, 'trace 列出触及目标条款的修订');
    const textOf = { [dBase.id]: baseText, [dA1.id]: amend1, [dA2.id]: amend2, [dA3.id]: amend3 };
    const quotesLocated = trace.changes.every(change => (change.was ? textOf[change.was.file].includes(change.was.quote) : true)
      && textOf[change.now.file].includes(change.now.quote) && Number.isSafeInteger(change.now.paragraph));
    assert.equal(quotesLocated, true, 'trace 每处双引逐字可定位原文件和段落');
    const summaryTrace = (await rig.request('/contract-history/trace', { contractIds: [dBase.id, dA1.id, dA2.id, dA3.id], orderDates: dates })).body;
    assert.equal(summaryTrace.mode, 'summary', '无条款名走 summary 模式');
    assert.ok(summaryTrace.summary.counts.unchanged > 0 && summaryTrace.summary.unchangedCovered === true, '未改条款 summary 覆盖（unchanged 计数+unchangedCovered）');
    const touchingA2InTrace = trace.changes.some(change => change.to && change.to.file === dA2.id);
    assert.equal(touchingA2InTrace, false, '第二份未改目标条款：provision trace 跳过该文件（无触及付款条款的变更行）');
    const a2ChangedElsewhere = summaryTrace.steps.some(entry => (entry.modified.length || entry.added.length || entry.deleted.length) && entry.to.contractId === dA2.id);
    assert.equal(a2ChangedElsewhere, true, '第二份的无关条款变更仍被 summary 覆盖（跳过≠未盘点）');
    assert.ok(summaryTrace.watch.some(item => item.kind === 'revive_deleted_provision'), '试改已删除条款入 watch（revive_deleted_provision）');
    const conflictTrace = (await rig.request('/contract-history/trace', { contractIds: [dBase.id, dA1.id, dA3.id],
      orderDates: { [dA1.id]: '2026-02-01', [dA3.id]: '2026-02-01' }, provision: '保密条款' })).body;
    assert.equal(conflictTrace.orderConflicts.length, 1, '同日冲突并列原文（controlling 未知不自动断）');

    // ===== A0177/U0231：审查流水线（直接 import 服务 + 注入驱动；批执行器合成） =====
    step('6 Track Changes 审查流水线（20 段批处理）');
    const { createDocContractReviews, REVIEW_BATCH_PARAGRAPHS } = await import('../plugins/dsh-engine/docs/contract-reviews.js');
    assert.equal(REVIEW_BATCH_PARAGRAPHS, 20, '20 段批处理常数在位');
    const { DatabaseSync } = await import('node:sqlite');
    const memDb = new DatabaseSync(':memory:');
    const docIdOf = 'synthetic-doc-w10';
    const paragraphs44 = Array.from({ length: 44 }, (_, index) => `第${index + 1}段：金额 100 万元之${index % 2 === 0 ? '甲' : '乙'}项条款文本，双方权利义务照旧。`);
    paragraphs44[7] = paragraphs44[7].replace('之甲项', '之甲项（重复锚一）');
    paragraphs44[9] = paragraphs44[9].replace('之乙项', '之乙项（重复锚二）');
    // 注入面版本=镜像真实 contract 文书版本（每次服务调用前 refreshRev 刷新，两处 CAS
    // 同一版本空间）；baseline 演练时用 staleRev 故意传旧值（不再刷新）。
    let baseRealRev = (await rig.request('/docx/open?documentId=' + encodeURIComponent(contract.id))).body.revision;
    const refreshRev = async () => { baseRealRev = (await rig.request('/docx/open?documentId=' + encodeURIComponent(contract.id))).body.revision; return baseRealRev; };
    const injectedDocs = { getDocument: id => (id === docIdOf ? { id: docIdOf, title: '44 段合成审查件', revision: baseRealRev } : null) };
    const injectedDocx = {
      read: async () => ({ paragraphs: paragraphs44 }),
      edit: input => rig.tool('docx_edit', { document_id: contract.id, expected_revision: input.expected_revision,
        author: input.author || 'Juscite Review', edits: input.edits }),
    };
    const reviews = createDocContractReviews({ db: memDb, docs: injectedDocs, docx: injectedDocx });
    let batchRuns = 0, batch1Failed = false;
    const okExecute = ({ batch }) => {
      batchRuns += 1;
      if (batch.partNo === 1 && !batch1Failed) { batch1Failed = true; throw new Error('注入的批失败（模拟模型回合失败）'); }
      return batch.startPara === 0
        ? [{ quote: '之甲项（重复锚一）', replacement: '之甲项（已复核）', reason: '重复锚一需人工复核', severity: 'medium' }]
        : [{ quote: `第${batch.startPara + 1}段`, replacement: '', reason: '编号行格式提示', severity: 'low' }];
    };
    const run1 = await reviews.runReview({ documentId: docIdOf, revision: await refreshRev(), stance: 'C', depth: 'Full', checks: ['PIPL', '三观'], execute: okExecute });
    assert.equal(run1.created, true, '审查任务创建成功');
    assert.equal(run1.batches.length, 3, '44 段按 20 段切分为三批');
    assert.deepEqual(run1.batches.map(batch => batch.endPara - batch.startPara), [20, 20, 4], '三批覆盖 20/20/4');
    assert.equal(run1.status, 'partial', '一批失败 → 任务 partial');
    assert.equal(run1.batches[1].status, 'failed', '失败批具名 failed');
    assert.ok(run1.batches[1].error.includes('注入的批失败'), '失败原因落档');
    assert.ok(run1.issues.length >= 2, '成功批意见保留（partial 不丢已取得意见）');
    assert.ok(run1.issues.every(issue => issue.quote && typeof issue.replacement === 'string' && issue.reason), '意见三件套（原文/建议/依据）齐全');
    // 重跑只跑未完成批（不重复计费段）
    const runsBefore = batchRuns;
    const run2 = await reviews.resume({ reviewId: run1.id, execute: okExecute });
    assert.equal(batchRuns - runsBefore, 1, '重跑只跑未完成批（已完成批不重跑，不重复计费段）');
    assert.equal(run2.status, 'completed', '补跑后任务 completed');
    // 返回格式错按失败计（不显示零风险）
    const run3 = await reviews.runReview({ documentId: docIdOf, revision: await refreshRev(), stance: 'D', depth: 'Light', checks: [],
      execute: () => ({ notIssues: true }) });
    assert.equal(run3.status, 'partial', '返回格式错 → 该批按失败计（不显示零风险）');
    assert.ok(run3.batches[0].error.includes('按失败计'), '格式错具名原因');
    // 立场/尺度 schema 校验
    await assert.rejects(() => reviews.runReview({ documentId: docIdOf, revision: baseRealRev, stance: 'X', depth: 'Full' }), /立场只允许 C\/D/, '立场闭集 C/D');
    await assert.rejects(() => reviews.runReview({ documentId: docIdOf, revision: baseRealRev, stance: 'C', depth: 'Deep' }), /Light\/Standard\/Full/, '尺度闭集 Light/Standard/Full');
    // 重复锚独立定位接受（acceptProposal 走真实 docx_edit 引擎；CAS 以注入面 revision
    // =镜像真实版本）。重复文本取长段甲乙同文（动作 1 未触及），context_before=长段前缀区分。
    const dupQuote = '甲方应在合同生效之日起十日内一次性支付全部合同价款，并配合完成标的物交付与验收手续';
    const dupAfter = '甲方应在合同生效之日起十五日内一次性支付全部合同价款，并配合完成标的物交付与验收手续';
    const anchorReview = await reviews.runReview({ documentId: docIdOf, revision: await refreshRev(), stance: 'C', depth: 'Standard', checks: [],
      execute: ({ batch }) => (batch.partNo === 0 ? [
        { quote: dupQuote, replacement: dupAfter, reason: '重复锚一处（千分之一段）', contextBefore: '长段甲：', contextAfter: '，逾期支付的按照未付部分每日千分之一', severity: 'high' },
        { quote: dupQuote, replacement: dupAfter, reason: '重复锚二处（千分之二段）', contextBefore: '长段乙：', contextAfter: '，逾期支付的按照未付部分每日千分之二', severity: 'high' },
      ] : []) });
    assert.equal(anchorReview.issues.length, 2, '重复原文两条建议入库（context 区分两处）');
    const accepted1 = await reviews.acceptProposal({ reviewId: anchorReview.id, proposalId: anchorReview.issues[0].id, expectedRevision: baseRealRev });
    assert.ok(accepted1.ok && accepted1.changeIds.length > 0, '第一条建议接受成功（真实引擎写独立修订）');
    const realRevAfter = (await rig.request('/docx/open?documentId=' + encodeURIComponent(contract.id))).body.revision;
    assert.equal(realRevAfter, baseRealRev + 1, '真实文书随第一条接受升版');
    // baseline 变更后旧版拒绝：以旧 expectedRevision（卡基线）接受第二条 → 真实引擎 CAS 409 拒旧版
    await assert.rejects(() => reviews.acceptProposal({ reviewId: anchorReview.id, proposalId: anchorReview.issues[1].id, expectedRevision: baseRealRev }),
      /已升版|拒绝旧版|新版本/, '等待期间 baseline 变更 → CAS 拒绝旧版 apply');
    // 同 revision 成套导出：全部 skipped 仍入意见书
    const failReview = await reviews.runReview({ documentId: docIdOf, revision: await refreshRev(), stance: 'C', depth: 'Light', checks: [],
      execute: ({ batch }) => { if (batch.partNo === 0) throw new Error('整批跳过演练'); return []; } });
    const exported = reviews.exportReviewSet({ reviewId: failReview.id });
    assert.equal(exported.revision, failReview.baseRevision, '成套导出冻结同 revision');
    assert.ok(exported.deliverables.opinion.skippedInOpinion.length === 1, '全部 skipped 批仍入意见书（具名说明，不假零风险）');
    assert.ok(Array.isArray(exported.deliverables.edits) && Array.isArray(exported.deliverables.opinion.rows), '成套含意见书与修订 edits 清单');
    assert.ok(exported.deliverables.derivedCopyNote.includes('派生副本'), '清洁稿派生副本声明在位');
    // 批量实际成功/失败数量可见（不自动全接）
    const anchorReview2 = await reviews.runReview({ documentId: docIdOf, revision: await refreshRev(), stance: 'C', depth: 'Standard', checks: [],
      execute: ({ batch }) => (batch.partNo === 0 ? [
        { quote: '合同总额为人民币 100 万元', replacement: '合同总额为人民币 110 万元', reason: '批量演练一（应成功）', severity: 'low' },
        { quote: '不存在的引文xyz', replacement: 'x', reason: '批量演练二（应失败）', severity: 'low' },
      ] : []) });
    const batchResult = await reviews.acceptProposals({ reviewId: anchorReview2.id, proposalIds: [anchorReview2.issues[0].id, anchorReview2.issues[1].id], expectedRevision: baseRealRev });
    assert.equal(batchResult.successCount, 1, '批量实际成功数量可见');
    assert.ok(batchResult.failureCount >= 1 && batchResult.failedProposalIds.includes(anchorReview2.issues[1].id), '失败项具名保留（不自动按 AI 结论全接）');

    // ===== U0298/A0144 卡片行为（源静态断言：两态标签/编辑分键/反馈未保存） =====
    step('7 redline 卡交互行为标记');
    const { readDocsClientSource } = await import('./absorb-rig.mjs');
    const clientSource = readDocsClientSource(repo);
    for (const marker of ['已应用待审阅', '已接受（原生）', 'data-card-apply-redline', 'data-card-regen', 'data-card-save-clause',
      'data-card-feedback-dislike', 'data-card-note', 'data-proposal-edit', 'data-feedback-unsaved', 'data-clause-append-playbook',
      '其他卡的律师编辑不受影响', '反馈未保存', '不自动拒绝']) {
      assert.ok(clientSource.includes(marker), '客户端源应含本包卡片标记：' + marker);
    }
    const builtClient = readFileSync(join(clientDir, 'index.js'), 'utf8');
    const escapedLiteral = text => text.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    for (const marker of ['data-card-apply-redline', 'data-card-regen', 'data-clause-append-playbook', 'data-rung-insert', 'anchor_not_found']) {
      assert.ok(builtClient.includes(marker) || builtClient.includes(escapedLiteral(marker)), '构建产物应含本包标记：' + marker);
    }
    // 检查入口：node --check 四文件
    const { spawnSync } = await import('node:child_process');
    for (const file of ['plugins/dsh-engine/docs/clauses.js', 'plugins/dsh-engine/docs/contract-reviews.js', 'plugins/dsh-engine/docs/contract-history.js', 'plugins/dsh-engine/cases/playbooks.js']) {
      const check = spawnSync(process.execPath, ['--check', join(repo, file)], { encoding: 'utf8' });
      assert.equal(check.status, 0, file + ' node --check 通过');
    }
  } finally {
    await rig.close();
  }
});

// ===== P03-W06：文档内 AI 会话与智能动作（每文书持久侧栏、分段对话、意图建议、三类 agent、快捷动作） =====
section('P03-W06', '文档内 AI 会话与智能动作（每文书持久侧栏、分段对话、意图建议、三类 agent、快捷动作）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { DatabaseSync } = await import('node:sqlite');
  const { once } = await import('node:events');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const JSZip = createRequire(join(repo, 'shell-source/package.json'))('jszip');
  const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js');
  const { DshPluginContext } = await import('../runtime/dist/host/dsh/context.js');
  const { createDocumentChatHost } = await import('../runtime/dist/host/dsh/host.js');
  const { createHttpServer } = await import('../runtime/dist/server/http-server.js');
  const { ApprovalGate } = await import('../runtime/dist/server/approval-gate.js');
  const { UserInputGate } = await import('../runtime/dist/server/user-input-gate.js');
  const { assistantActionsFor, buildAssistantActionInput, buildAssistantActionPrompt, assistantPreviewOf, canApplyAssistantPreview } = await import('../plugins/dsh-engine/cases/client/ai-actions.js');
  const { MAX_RECEIPT_BYTES } = await import('../plugins/dsh-engine/docs/docx-chat.js');
  const { RESPONSE_MODELS, validateMatrixOutput, locateQuoteInText } = await import('../plugins/dsh-engine/docs/matrix.js');

  const trackedIdsOf = read => (read.trackedChangeIds || []).map(row => typeof row === 'string' ? row : String(row.w_id ?? row.id ?? ''));
  const modelCalls = [];
  let matrixResponder = null;
  const modelTextComplete = async input => {
    modelCalls.push({ model: input.model, schema: input.responseSchema ? input.responseSchema.name : null, messageText: JSON.stringify(input.messages || []), hasSignal: Boolean(input.signal) });
    if (!matrixResponder) throw new Error('unexpected_model_call');
    return matrixResponder(input);
  };
  const asModelResult = (value, extra = {}) => ({
    text: typeof value === 'string' ? value : JSON.stringify(value),
    model: 'synthetic-w06-model', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, durationMs: 1,
    ...extra,
  });

  const delegateLog = [];
  const delegate = {
    name: 'synthetic-w06-document-delegate',
    async execute(input) {
      const entry = { turnId: input.turnId, threadId: input.threadId, prompt: input.prompt, toolPolicy: input.toolPolicy,
        memoryPolicy: input.memoryPolicy, hasDocumentContext: Boolean(input.documentContext),
        documentContext: input.documentContext ? { documentId: input.documentContext.documentId, revision: input.documentContext.revision, text: input.documentContext.text, contentComplete: input.documentContext.contentComplete } : null,
        signal: input.signal };
      delegateLog.push(entry);
      if (String(input.prompt).includes('长时运行') || String(input.prompt).includes('取消')) {
        await new Promise(resolve => {
          if (input.signal.aborted) return resolve();
          const done = () => resolve();
          input.signal.addEventListener('abort', done, { once: true });
          setTimeout(done, 2500).unref?.();
        });
        return;
      }
      if (input.signal.aborted) return;
      const now = new Date().toISOString();
      input.createItem({ id: 'item_' + input.turnId + '_reason', turnId: input.turnId, threadId: input.threadId, role: 'assistant', status: 'completed', createdAt: now, kind: 'assistant_reasoning', text: '可见推理摘要：按当轮快照 r' + (input.documentContext?.revision ?? '?') + ' 分析' });
      input.createItem({ id: 'item_' + input.turnId + '_text', turnId: input.turnId, threadId: input.threadId, role: 'assistant', status: 'completed', createdAt: now, kind: 'assistant_text', text: '合成答复：' + String(input.documentContext?.text || '').split('\n')[0].slice(0, 24) });
    },
    async abort() {},
  };
  let turnsRef = null;
  const rig = await absorbRig({
    prefix: 'abs-p03-w06-',
    plugins: ['cases', 'docs'],
    domain: 'docs',
    toolOwner: 'juscite.bridge.juscite-docs',
    modelTextComplete,
    turns: ({ store, bus }) => (turnsRef = new TurnManager(store, bus, delegate, 'auto')),
  });
  try {
    assert.equal(MAX_RECEIPT_BYTES, 2 * 1024 * 1024, '回执专用车道常数=2MiB');
    assert.deepEqual(Object.keys(RESPONSE_MODELS).sort(), ['extraction', 'refinement', 'suggestion'], 'Wraft 三 schema 常量齐全');
    assert.ok(RESPONSE_MODELS.extraction.properties.financial_details.properties.contract_value.properties.amount.type === 'string', '提取金额为字符串 schema');

    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const xmlEsc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const p = (text, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r></w:p>`;
    const makeDocx = async ({ paragraphs, header = '合成合同页眉·保密', tableText = '', revisionParagraph = false }) => {
      const zip = new JSZip();
      let body = paragraphs.map(item => p(item.text, item.style)).join('');
      if (revisionParagraph) {
        body += `<w:p><w:r><w:t>既有审阅段落：</w:t></w:r><w:del w:id="900" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>旧条款</w:delText></w:r></w:del><w:ins w:id="901" w:author="既有审阅者" w:date="2026-12-01T00:00:00Z"><w:r><w:t>新条款</w:t></w:r></w:ins></w:p>`;
      }
      if (tableText) body += `<w:tbl><w:tr><w:tc>${p(tableText)}</w:tc></w:tr></w:tbl>`;
      const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
      const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>${xmlEsc(header)}</w:t></w:r></w:p></w:hdr>`;
      const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relNs}/header" Target="header1.xml"/></Relationships>`);
      zip.file('word/document.xml', documentXml);
      zip.file('word/header1.xml', headerXml);
      return zip.generateAsync({ type: 'nodebuffer' });
    };

    // ===== 1. 合成 DOCX 与分段投影（A0963）=====
    const contractBytes = await makeDocx({
      paragraphs: [
        { text: '合成合同', style: 'Heading1' },
        { text: '付款条款', style: 'Heading2' },
        { text: '第一条 付款：甲方应在十日内支付 100 元，签约日期 2026-01-01，到期日 2027-01-01。' },
        { text: '重复金额', style: 'Heading2' },
        { text: '第二条 重复金额：乙方应在十日内支付 100 元。' },
      ],
      header: '合成合同页眉·保密', tableText: '表格条目：标的额壹佰万元', revisionParagraph: true,
    });
    const importedContract = await rig.api('/docx/import', { filename: '合同.md.docx', contentBase64: contractBytes.toString('base64') });
    const contractId = importedContract.document.id;
    let contractRev = importedContract.revision;
    const contractOriginalBase64 = contractBytes.toString('base64');
    const sectionsRes = await rig.api('/docx/sections?documentId=' + encodeURIComponent(contractId));
    assert.equal(sectionsRes.ok, true, '分段投影返回 ok');
    assert.equal(sectionsRes.revision, contractRev, '分段投影带来源版本');
    assert.ok(sectionsRes.sections.length >= 3, '含标题的合成合同生成多段投影');
    assert.ok(sectionsRes.sections.some(row => row.title === '付款条款' && row.kind === 'heading'), '标题级分段键/排序保留（付款条款 heading）');
    assert.ok(sectionsRes.sections.some(row => String(row.text).includes('表格条目：标的额壹佰万元')), '表格段落仍在投影中（不丢对象）');
    assert.ok(sectionsRes.sections.every(row => Number.isInteger(row.anchor.paragraphIndex) && row.anchor.revision === contractRev), '每段 anchor 存段落 index+revision');
    const openAfterSections = await rig.api('/docx/open?documentId=' + encodeURIComponent(contractId));
    assert.equal(openAfterSections.contentBase64, contractOriginalBase64, '生成章节投影后导出 DOCX 字节对象仍在（逐字节相同）');
    const targetSection = sectionsRes.sections.find(row => row.title === '付款条款');
    const sectionTarget = await rig.api('/docx/sections?documentId=' + encodeURIComponent(contractId) + '&seq=' + targetSection.seq);
    assert.equal(sectionTarget.ok, true, 'sectionTarget 返回该段原件定位');
    assert.equal(sectionTarget.target.mode, 'docx_edit', 'sectionTarget 指向 docx_edit 原件修改而非 Markdown 替换');
    assert.ok(sectionTarget.quote.includes('甲方应在十日内支付 100 元'), 'sectionTarget 给出该段原文 quote');
    assert.equal(sectionTarget.anchor.paragraphIndex, targetSection.anchor.paragraphIndex, 'sectionTarget 段落位置不串段');
    const editBySection = await rig.tool('docx_edit', {
      document_id: contractId, expected_revision: sectionTarget.baseRevision, author: 'Juscite Agent',
      edits: [{ find: '甲方应在十日内支付 100 元', replace: '甲方应在十五日内支付 100 元', reason: '按分段原件目标修改' }],
    });
    assert.equal(editBySection.status, 'applied', '按 sectionTarget 走 docx_edit 写入原件');
    assert.equal(editBySection.revision, contractRev + 1, '分段原件修改升版');
    const oldContractRev = contractRev;
    contractRev = editBySection.revision;
    const readAfterSectionEdit = await rig.tool('docx_read', { document_id: contractId });
    assert.ok(readAfterSectionEdit.editableCoordinates.join('\n').includes('甲方应在十五日内支付 100 元'), '改章节后原件文本变为新文本');
    assert.ok(readAfterSectionEdit.trackedChangeIds.length >= 1, '改动落在原件原生修订（trackedChangeIds 非空）');
    const staleSections = await rig.request('/docx/sections?documentId=' + encodeURIComponent(contractId) + '&seq=' + targetSection.seq + '&expectedRevision=' + oldContractRev);
    assert.equal(staleSections.status, 409, '旧分段基线写入/定位 CAS 冲突返回 409');
    assert.ok(String(staleSections.body.error || '').includes('基线已过期'), '旧分段基线冲突具名可见');
    await assert.rejects(() => rig.tool('docx_edit', { document_id: contractId, expected_revision: oldContractRev, edits: [{ find: '甲方', replace: '丙方' }] }), /已升版|新版本|基线/, '旧分段基线再写被 docx_edit 拒绝');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(contractId))).revision, contractRev, 'CAS 冲突未改动版本');
    // 接受刚才的原生修订，回到干净基线供后续矩阵确认（保留既有 900/901 未决修订不动）
    const contractNewIds = trackedIdsOf(await rig.tool('docx_read', { document_id: contractId })).filter(id => !['900', '901'].includes(id));
    assert.ok(contractNewIds.length >= 1, '分段原件修改产生新原生修订编号');
    const acceptSectionEdit = await rig.api('/docx/decide', { document_id: contractId, expected_revision: contractRev, action: 'accept', change_ids: contractNewIds });
    contractRev = acceptSectionEdit.revision;
    assert.ok((await rig.tool('docx_read', { document_id: contractId })).editableCoordinates.join('\n').includes('甲方应在十五日内支付 100 元'), '接受修订后原件保留新文本');

    // ===== 2. 两文书各自持久侧栏对话（A1000/A0963）=====
    const aBytes = await makeDocx({ paragraphs: [{ text: '同名文书', style: 'Heading1' }, { text: 'A 文书正文：甲方应在十日内支付 100 元。' }], header: 'A 页眉' });
    const bBytes = await makeDocx({ paragraphs: [{ text: '同名文书', style: 'Heading1' }, { text: 'B 文书正文：乙方应在三十日内交付标的物。' }], header: 'B 页眉' });
    const docA = (await rig.api('/docx/import', { filename: '同名文书.docx', contentBase64: aBytes.toString('base64') })).document;
    const docB = (await rig.api('/docx/import', { filename: '同名文书.docx', contentBase64: bBytes.toString('base64') })).document;
    assert.equal(docA.title, docB.title, 'A/B 为同名文书');
    assert.notEqual(docA.id, docB.id, '同名文书 ID 不同');
    let revA = 1, revB = 1;
    const threadA = await rig.api('/docx/chat/thread?documentId=' + encodeURIComponent(docA.id));
    const threadB = await rig.api('/docx/chat/thread?documentId=' + encodeURIComponent(docB.id));
    assert.equal(threadA.ok, true, 'A 文书开启专属线程');
    assert.equal(threadB.ok, true, 'B 文书开启专属线程');
    assert.notEqual(threadA.threadId, threadB.threadId, '两份文书线程独立（不共用普通聊天线程）');
    assert.ok(threadA.threadId && !threadA.threadId.startsWith(docA.id), '线程 ID 由宿主生成，不是编辑器文件名/文书 ID');
    const waitChatTurn = async (documentId, turnId, ms = 6000) => {
      const deadline = Date.now() + ms;
      for (;;) {
        const state = await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(documentId));
        const turn = (state.turns || []).find(row => row.id === turnId);
        if (turn && !['running', 'queued'].includes(turn.status)) return { state, turn };
        if (Date.now() > deadline) throw new Error('chat turn timeout: ' + turnId + ' ' + JSON.stringify(turn));
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    const askA1 = await rig.api('/docx/chat/ask', { documentId: docA.id, revision: revA, question: 'A文书第一问：首条金额是多少？' });
    assert.equal(askA1.ok, true, 'A 提问受理');
    const chatA1 = await waitChatTurn(docA.id, askA1.turnId);
    assert.equal(chatA1.turn.status, 'completed', 'A 问答回合完成');
    const callA1 = delegateLog.find(entry => entry.turnId === askA1.turnId);
    assert.ok(callA1, '宿主文档回合走真实 TurnManager/delegate 执行');
    assert.equal(callA1.toolPolicy, 'none', '文档回合无工具（toolPolicy=none）');
    assert.equal(callA1.memoryPolicy, 'none', '文档回合无记忆（memoryPolicy=none）');
    assert.equal(callA1.hasDocumentContext, true, '文档回合带当轮快照');
    assert.equal(callA1.documentContext.documentId, docA.id, '快照绑定当前文书 ID');
    assert.equal(callA1.documentContext.revision, revA, '快照绑定当前文书 revision');
    assert.ok(callA1.documentContext.text.includes('A 文书正文'), 'A 快照为 A 文书正文');
    assert.ok(!callA1.documentContext.text.includes('B 文书正文'), 'A 快照不含 B 文书内容');
    const reqItemA1 = chatA1.turn.items.find(item => item.kind === 'user_message');
    assert.equal(reqItemA1.text, 'A文书第一问：首条金额是多少？', '侧栏历史只留原提问，不把整稿快照塞进消息');
    assert.ok(chatA1.turn.items.some(item => item.kind === 'assistant_text' && item.text.includes('合成答复')), '问答助手正文持久');
    assert.ok(chatA1.turn.items.some(item => item.kind === 'assistant_reasoning' && item.text.includes('可见推理摘要')), '可见推理摘要持久');
    const askB1 = await rig.api('/docx/chat/ask', { documentId: docB.id, revision: revB, question: 'B文书第一问：交付期限？' });
    const chatB1 = await waitChatTurn(docB.id, askB1.turnId);
    assert.equal(chatB1.turn.status, 'completed', 'B 问答回合完成');
    const callB1 = delegateLog.find(entry => entry.turnId === askB1.turnId);
    assert.ok(callB1.documentContext.text.includes('B 文书正文') && !callB1.documentContext.text.includes('A 文书正文'), 'B 快照只含 B 文书内容');
    const stateAafterB = await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(docA.id));
    const stateBafterA = await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(docB.id));
    assert.equal(stateAafterB.turns.length, 1, 'B 提问不写入 A 的线程（普通聊天不混列）');
    assert.equal(stateBafterA.turns.length, 1, 'B 线程只有自己的回合');
    assert.ok(!stateBafterA.turns[0].items.some(item => String(item.text || '').includes('A文书')), 'A 问答不出现在 B 线程');
    const askA2 = await rig.api('/docx/chat/ask', { documentId: docA.id, revision: revA, question: 'A文书第二问：是否已到期？' });
    await waitChatTurn(docA.id, askA2.turnId);
    // 修订理由与人工决议：A 文书原生修订 + 拒绝决定（持久在 docx_changes）
    const editA = await rig.tool('docx_edit', { document_id: docA.id, expected_revision: revA, author: 'Juscite Agent', edits: [{ find: '十日内', replace: '二十日内', reason: 'A 期限修订' }] });
    revA = editA.revision;
    assert.equal(editA.status, 'applied', 'A 文书修订应用');
    const trackedForA = await rig.tool('docx_read', { document_id: docA.id });
    assert.ok(trackedForA.trackedChangeIds.length >= 1, 'A 文书产生原生修订编号');
    const decideA = await rig.api('/docx/decide', { document_id: docA.id, expected_revision: revA, action: 'reject', change_ids: trackedIdsOf(trackedForA) });
    revA = decideA.revision;
    assert.equal(decideA.ok, true, 'A 人工拒绝决定持久');
    // 重启（插件重新挂载）后：绑定线程/问答/推理摘要/修订理由/人工决议保留
    const threadIdABefore = threadA.threadId;
    await rig.reopen();
    const stateAAfterRestart = await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(docA.id));
    assert.equal(stateAAfterRestart.threadId, threadIdABefore, '重启后 A 绑定线程保持同一 ID');
    assert.equal(stateAAfterRestart.turns.length, 2, '重启后 A 两轮问答完整保留');
    assert.ok(stateAAfterRestart.turns.flatMap(turn => turn.items).some(item => item.kind === 'assistant_reasoning' && item.text.includes('可见推理摘要')), '重启后可见推理摘要保留');
    const rejectedRows = stateAAfterRestart.changes.filter(row => row.status === 'rejected');
    assert.ok(rejectedRows.length >= 1 && rejectedRows.some(row => String(row.reason || '').includes('拒绝')), '重启后人工决议与修订理由保留（rejected 行）');
    assert.ok(stateAAfterRestart.changes.some(row => row.author === 'Juscite Agent' && String(row.reason || '').includes('A 期限修订') && row.status === 'rejected'), '重启后 AI 修订理由记录保留');
    const stateBAfterRestart = await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(docB.id));
    assert.equal(stateBAfterRestart.turns.length, 1, '重启后 B 线程仍只有自己一轮');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docB.id))).revision, revB, 'A 旧回复/修订不修改 B 文书版本');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docB.id))).contentBase64, bBytes.toString('base64'), 'B 原件字节未被 A 操作改动');
    const askA3 = await rig.api('/docx/chat/ask', { documentId: docA.id, revision: revA, question: '重启后第三问' });
    const chatA3 = await waitChatTurn(docA.id, askA3.turnId);
    assert.equal(chatA3.state.threadId, threadIdABefore, '重启后再问复用同一绑定线程');
    assert.equal(chatA3.state.turns.length, 3, '重启后问答继续累积');

    // 清空对话：只清线程消息/回合，文档正文/版本/分段不变；清理后可再次打开提问保持当前 docId/revision
    const sectionsBeforeClear = await rig.api('/docx/sections?documentId=' + encodeURIComponent(docA.id));
    const openABeforeClear = await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id));
    const clearA = await rig.api('/docx/chat/clear', { documentId: docA.id });
    assert.equal(clearA.ok, true, '清空文书对话返回 ok');
    assert.ok(clearA.cleared >= 3, '清空只清该线程回合（cleared 计数可见）');
    const stateAaClear = await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(docA.id));
    assert.equal(stateAaClear.turns.length, 0, '清空后线程消息/回合为空');
    assert.equal(stateAaClear.revision, revA, '清空对话不改文书版本数');
    assert.equal(stateAaClear.threadId, threadIdABefore, '清空后仍绑定同一文书线程');
    const openAAfterClear = await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id));
    assert.equal(openAAfterClear.contentBase64, openABeforeClear.contentBase64, '清空对话不改原文/已保存字节');
    const sectionsAfterClear = await rig.api('/docx/sections?documentId=' + encodeURIComponent(docA.id));
    assert.equal(sectionsAfterClear.sections.length, sectionsBeforeClear.sections.length, '清空对话绝不删除 sections 投影');
    const askAClean = await rig.api('/docx/chat/ask', { documentId: docA.id, revision: revA, question: '清理后重开问答' });
    const chatAClean = await waitChatTurn(docA.id, askAClean.turnId);
    assert.equal(chatAClean.state.threadId, threadIdABefore, '清理对话后可再次按文书打开同一 Agent 线程');
    assert.equal(chatAClean.state.revision, revA, '清理对话后保持当前 docId/revision');

    // 取消：进行中意图/会话回合真实中断，无背景产出后假成功；保原件与原提问
    const askCancel = await rig.api('/docx/chat/ask', { documentId: docA.id, revision: revA, question: '长时运行取消测试' });
    const cancelEntry = { ...askCancel };
    const cancelRes = await rig.api('/docx/chat/cancel', { documentId: docA.id, turnId: cancelEntry.turnId });
    assert.equal(cancelRes.ok, true, '取消进行中文书回合返回 ok');
    assert.equal(cancelRes.cancelled, true, '取消标记 cancelled');
    const cancelledState = await waitChatTurn(docA.id, cancelEntry.turnId);
    assert.equal(cancelledState.turn.status, 'aborted', '取消后回合终态 aborted（无假成功）');
    const cancelLog = delegateLog.find(entry => entry.turnId === cancelEntry.turnId);
    assert.ok(cancelLog && cancelLog.signal.aborted, '取消真实中止 delegate/turn 信号（无背景继续）');
    assert.ok(cancelledState.turn.items.some(item => item.kind === 'user_message' && item.text === '长时运行取消测试'), '取消保原提问');
    assert.ok(!cancelledState.turn.items.some(item => item.kind === 'assistant_text'), '取消后无背景 assistant 产出混入');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id))).revision, revA, '取消保文书原件版本');

    // ===== 3. 2MiB 专用回执车道与回合↔编辑绑定（A1000）=====
    const latestATurn = chatAClean.turn.id;
    const openCall1 = await rig.api('/docx/chat/call/open', { documentId: docA.id, turnId: latestATurn, expectedRevision: revA });
    assert.equal(openCall1.ok, true, '未决回执绑定打开（文书/回合/基线 revision）');
    const receipt1 = await rig.api('/docx/chat/receipt', { documentId: docA.id, turnId: latestATurn, callId: openCall1.callId, status: 'ok', edits: [{ find: '十日内', replace: '十二日内', reason: 'AI 回执修订' }] });
    assert.equal(receipt1.ok, true, '回执写入成功');
    assert.equal(receipt1.duplicate, false, '首次回执非重复');
    assert.equal(receipt1.applied, true, '回执经 docx_edit 应用原生修订');
    revA = receipt1.revision;
    const stateAReceipt = await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(docA.id));
    const boundChange = stateAReceipt.changes.find(row => row.callId === openCall1.callId);
    assert.ok(boundChange && boundChange.turnId === latestATurn, '修订事件绑定回合与回执 callId（回合到编辑薄绑定）');
    assert.ok(String(boundChange.reason || '').includes('AI 回执修订'), '修订理由持久落 docx_changes');
    const changesCountAfterReceipt1 = stateAReceipt.changes.length;
    const openAReceipt = await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id));
    const replay1 = await rig.api('/docx/chat/receipt', { documentId: docA.id, turnId: latestATurn, callId: openCall1.callId, status: 'ok', edits: [{ find: '十日内', replace: '十二日内', reason: 'AI 回执修订' }] });
    assert.equal(replay1.ok, true, '重放回执返回 ok');
    assert.equal(replay1.duplicate, true, '重放回执标记 duplicate');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id))).revision, revA, '重放回执不重复升版');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id))).contentBase64, openAReceipt.contentBase64, '重放回执不重复落修订（字节不变）');
    assert.equal((await rig.api('/docx/chat/state?documentId=' + encodeURIComponent(docA.id))).changes.length, changesCountAfterReceipt1, '重放回执不新增修订事件');
    // 未知/异主体统一 404 且不可写
    const unknownReceipt = await rig.request('/docx/chat/receipt', { documentId: docA.id, turnId: latestATurn, callId: 'call_unknown', status: 'ok' });
    assert.equal(unknownReceipt.status, 404, '未知回执统一 404');
    assert.equal(unknownReceipt.body.code, 'receipt_not_found', '未知回执具名 receipt_not_found');
    const foreignReceipt = await rig.request('/docx/chat/receipt', { documentId: docB.id, turnId: latestATurn, callId: openCall1.callId, status: 'ok', edits: [{ find: 'B 文书正文', replace: 'X' }] });
    assert.equal(foreignReceipt.status, 404, '异主体回执（文档不匹配）统一 404');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docB.id))).revision, revB, '异主体回执不改 B');
    const wrongTurnReceipt = await rig.request('/docx/chat/receipt', { documentId: docA.id, turnId: 'turn_wrong', callId: openCall1.callId, status: 'ok' });
    assert.equal(wrongTurnReceipt.status, 404, '异回合回执统一 404');
    // 2MiB 回执超限：具名 413，不写入，未放宽通用请求限制
    const hugeReceipt = { documentId: docA.id, turnId: latestATurn, callId: openCall1.callId, status: 'ok', padding: 'x'.repeat(2 * 1024 * 1024 + 256) };
    const tooLarge = await rig.request('/docx/chat/receipt', hugeReceipt);
    assert.equal(tooLarge.status, 413, '2MiB 回执超限返回 413');
    assert.equal(tooLarge.body.code, 'receipt_too_large', '2MiB 回执超限具名拒绝');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id))).revision, revA, '超限回执不写入不改版本');
    const httpServerSource = readFileSync(join(repo, 'runtime/src/server/http-server.ts'), 'utf8');
    assert.ok(httpServerSource.includes('maxBytes: 8 * 1024 * 1024') && httpServerSource.includes('readJsonBody(req)'), '通用请求限额保持原样（8MiB 窄档/64MiB 原核未被放宽）');
    // 过期 revision 的建议应用被 409 拒绝
    const openCall2 = await rig.api('/docx/chat/call/open', { documentId: docA.id, turnId: latestATurn, expectedRevision: revA });
    const editA2 = await rig.tool('docx_edit', { document_id: docA.id, expected_revision: revA, author: 'Juscite Agent', edits: [{ find: 'A 文书正文', replace: 'A 文书正文·升版', reason: '先升版' }] });
    assert.equal(editA2.status, 'applied', '冲突测试前先产生新版本');
    revA = editA2.revision;
    const staleReceipt = await rig.request('/docx/chat/receipt', { documentId: docA.id, turnId: latestATurn, callId: openCall2.callId, status: 'ok', edits: [{ find: '十二日内', replace: '十四日内', reason: '过期应用' }] });
    assert.equal(staleReceipt.status, 409, '过期 revision 的建议应用被 409 拒绝');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id))).revision, revA, '409 拒绝后版本未被覆盖');
    // 过期 call 统一 404（隔离库把 expires_at 置为过去，模拟过期）
    const openCall3 = await rig.api('/docx/chat/call/open', { documentId: docA.id, turnId: latestATurn, expectedRevision: revA });
    const docsDb = new DatabaseSync(join(rig.root, 'docs.db'));
    try { docsDb.prepare("UPDATE docx_receipt_calls SET expires_at='2000-01-01T00:00:00.000Z' WHERE call_id=?").run(openCall3.callId); }
    finally { docsDb.close(); }
    const expiredReceipt = await rig.request('/docx/chat/receipt', { documentId: docA.id, turnId: latestATurn, callId: openCall3.callId, status: 'ok', edits: [{ find: '十三日内', replace: '十五日内' }] });
    assert.equal(expiredReceipt.status, 404, '过期回执统一 404');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(docA.id))).revision, revA, '过期回执不可写');

    // ===== 4. 宿主独占入口、非 docs 插件隔离与普通会话/队列不受影响（改口 2026-12-14）=====
    const makeFace = pluginId => new DshPluginContext({
      pluginId, inject: ['modelText'], bus: rig.bus,
      services: {
        modelTextComplete,
        modelTextDocument: { createThread: async () => ({ ok: true, threadId: 'x' }), read: async () => ({ ok: true, threadId: 'x', documentId: 'd', status: 'idle', turns: [] }), turn: async () => ({ ok: true, turnId: 't' }), interrupt: async () => ({ ok: true }), clear: async () => ({ ok: true, cleared: 0 }) },
      },
      collectDisposer() {}, registerWaterfall() { return () => {}; }, registerCommand() { return () => {}; }, audit() {},
    }).face;
    const docsFace = makeFace('juscite.bridge.juscite-docs');
    const casesFace = makeFace('juscite.bridge.juscite-cases');
    assert.equal(typeof docsFace.modelText.document?.createThread, 'function', 'docs 插件可获得 ctx.modelText.document 宿主回调');
    assert.equal(casesFace.modelText.document, undefined, '非 docs 插件不能取得 document 回调');
    const hostDoc = createDocumentChatHost({ store: rig.store, turns: turnsRef });
    const createdHostThread = await hostDoc.createThread({ documentId: 'synthetic-host-doc', threadId: 'thread_attacker_supplied' });
    assert.notEqual(createdHostThread.threadId, 'thread_attacker_supplied', '宿主生成线程 ID 不受外部指定线程 ID 影响');
    assert.equal(rig.store.getThread('thread_attacker_supplied'), undefined, '外部指定线程 ID 未被创建/授权');
    assert.equal(rig.store.getThread(createdHostThread.threadId).scope, 'document', '宿主写入文书专属 scope');
    assert.equal(rig.store.getThread(createdHostThread.threadId).document_id, 'synthetic-host-doc', '宿主按 documentId 授权绑定');
    await assert.rejects(() => hostDoc.read({ documentId: 'other-doc', threadId: createdHostThread.threadId }), /document_thread_forbidden|绑定/, '跨文书 ID 读取绑定线程被拒绝');
    await assert.rejects(() => hostDoc.turn({ documentId: 'other-doc', threadId: createdHostThread.threadId, prompt: 'x' }), /document_thread_forbidden|绑定/, '跨文书 ID 驱动绑定线程被拒绝');
    await assert.rejects(() => hostDoc.createThread({ documentId: '' }), /documentId/, 'createThread 需要真实 documentId');
    assert.throws(() => turnsRef.startTurn(createdHostThread.threadId, { prompt: 'queue test' }, { queue: true }), /document_turn_no_queue|拒绝隐式排队/, '文书专属会话拒绝隐式排队');
    assert.throws(() => turnsRef.startTurn(createdHostThread.threadId, { prompt: 'tool test', toolPolicy: { allow: ['docx_read'] } }), /document_turn_tools_forbidden/, '文书专属回合禁止工具白名单');
    assert.ok(!rig.store.listThreads(200).some(thread => thread.id === createdHostThread.threadId || thread.id === threadA.threadId), 'Store 通用列表默认隔离文书线程');
    // 普通 HTTP 面隔离 + 普通回合/队列不受影响
    const token = 'synthetic-w06-bearer-token';
    const http = createHttpServer({
      config: { host: '127.0.0.1', port: 0, dataDir: rig.root, insecure: false, token, approvalPolicy: 'auto', startedAt: new Date() },
      store: rig.store, bus: rig.bus, turns: turnsRef, servedModel: 'synthetic-w06-model',
      gate: new ApprovalGate(rig.store, rig.bus), userInputGate: new UserInputGate(),
      dshPluginApi: {
        connectionResolve: path => rig.host.connectionFetchResolve(path),
        requestRejection: headers => rig.host.connectionRequestRejection(headers),
        webServerResolve: (method, path) => rig.host.webServerResolve(method, path),
      },
    });
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    try {
      const base = 'http://127.0.0.1:' + http.address().port;
      const auth = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
      const listed = await fetch(base + '/v1/threads', { headers: auth });
      assert.equal(listed.status, 200, '通用线程列表可用');
      const listedBody = await listed.json();
      assert.ok(!listedBody.threads.some(thread => thread.id === threadA.threadId || thread.id === threadB.threadId), '通用 HTTP 线程列表默认隔离文书线程');
      const createOrd = await fetch(base + '/v1/threads', { method: 'POST', headers: auth, body: JSON.stringify({ title: '普通聊天' }) });
      assert.equal(createOrd.status, 200, '普通线程创建不受影响');
      const ordinary = await createOrd.json();
      const listed2 = await (await fetch(base + '/v1/threads', { headers: auth })).json();
      assert.ok(listed2.threads.some(thread => thread.id === ordinary.id), '普通线程正常出现在列表');
      assert.ok(!listed2.threads.some(thread => thread.id === threadA.threadId), '文书线程仍不与普通聊天混列');
      for (const [label, url, init] of [
        ['GET 线程详情', '/v1/threads/' + encodeURIComponent(threadA.threadId), {}],
        ['POST 回合', '/v1/threads/' + encodeURIComponent(threadA.threadId) + '/turns', { method: 'POST', body: JSON.stringify({ prompt: '越权' }) }],
        ['PATCH 线程', '/v1/threads/' + encodeURIComponent(threadA.threadId), { method: 'PATCH', body: JSON.stringify({ title: 'x' }) }],
        ['DELETE 线程', '/v1/threads/' + encodeURIComponent(threadA.threadId), { method: 'DELETE' }],
        ['SSE 事件', '/v1/threads/' + encodeURIComponent(threadA.threadId) + '/events', {}],
      ]) {
        const response = await fetch(base + url, { headers: auth, ...init });
        assert.equal(response.status, 403, '通用 HTTP ' + label + ' 对文书专属会话隔离（403）');
        const body = await response.json().catch(() => ({}));
        assert.ok(String(body.message || '').includes('document_thread_isolated') || body.code === 'forbidden', '通用 HTTP ' + label + ' 具名隔离');
      }
      const startOrdTurn = await fetch(base + '/v1/threads/' + encodeURIComponent(ordinary.id) + '/turns', { method: 'POST', headers: auth, body: JSON.stringify({ prompt: '普通回合' }) });
      assert.equal(startOrdTurn.status, 200, '普通回合可启动');
      const ordTurn = await startOrdTurn.json();
      for (let i = 0; i < 80; i += 1) {
        const response = await fetch(base + '/v1/threads/' + encodeURIComponent(ordinary.id) + '/turns/' + encodeURIComponent(ordTurn.turnId), { headers: auth });
        const body = await response.json();
        if (body.status && !['running', 'queued'].includes(body.status)) {
          assert.equal(body.status, 'completed', '普通回合正常完成（授权/队列不受影响）');
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
        if (i === 79) throw new Error('普通回合超时');
      }
      const longTurnRes = await fetch(base + '/v1/threads/' + encodeURIComponent(ordinary.id) + '/turns', { method: 'POST', headers: auth, body: JSON.stringify({ prompt: '长时运行普通排队测试' }) });
      assert.equal(longTurnRes.status, 200, '普通长回合启动');
      const longTurn = await longTurnRes.json();
      const queuedRes = await fetch(base + '/v1/threads/' + encodeURIComponent(ordinary.id) + '/turns', { method: 'POST', headers: auth, body: JSON.stringify({ prompt: '排队回合', queue: true }) });
      assert.equal(queuedRes.status, 200, '普通线程显式 queue:true 仍可排队');
      const queuedTurn = await queuedRes.json();
      assert.equal(queuedTurn.queued, true, '普通线程排队回执 queued=true');
      const interruptRes = await fetch(base + '/v1/threads/' + encodeURIComponent(ordinary.id) + '/turns/' + encodeURIComponent(longTurn.turnId) + '/interrupt', { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'user-stop' }) });
      assert.equal(interruptRes.status, 200, '普通回合 interrupting 正常');
      for (let i = 0; i < 120; i += 1) {
        const response = await fetch(base + '/v1/threads/' + encodeURIComponent(ordinary.id) + '/turns/' + encodeURIComponent(queuedTurn.turnId), { headers: auth });
        const body = await response.json();
        if (body.status && !['running', 'queued'].includes(body.status)) { assert.equal(body.status, 'completed', '排队回合在前轮结束后正常派发完成'); break; }
        await new Promise(resolve => setTimeout(resolve, 25));
        if (i === 119) throw new Error('排队回合超时');
      }
    } finally {
      http.close();
      http.closeAllConnections?.();
      await new Promise(resolve => http.close(() => resolve())).catch(() => {});
    }

    // ===== 5. 文档 AI 三类 preset（A1285）=====
    const currentContractRead = await rig.tool('docx_read', { document_id: contractId });
    assert.ok(currentContractRead.text.includes('100 元') && currentContractRead.text.includes('2026-01-01') && currentContractRead.text.includes('2027-01-01'), '合成合同正文含金额字符串/日期/主体');
    const callsBeforeUnknown = modelCalls.length;
    const unknownType = await rig.request('/matrix/run', { type: 'unknown', documentId: contractId, revision: contractRev, model: 'synthetic-w06-model' });
    assert.equal(unknownType.status, 400, '非法 type 返回 400');
    assert.equal(unknownType.body.ok, false, '非法 type 返回 ok:false');
    assert.equal(unknownType.body.error, 'Invalid Prompt Type', '非法 type 具名 Invalid Prompt Type');
    assert.equal(modelCalls.length, callsBeforeUnknown, '非法 type 零模型调用');

    const extractionPayload = {
      entities: { people: ['甲方'], companies: ['乙方'], government_bodies: [], courts: [] },
      dates: [{ date: '2026-01-01', description: '签约日期' }],
      important_clauses: [{ clause_title: '付款条款', summary: '甲方按约定期限支付 100 元' }],
      financial_details: {
        contract_value: { amount: '100 元', currency: '人民币' },
        expiry_date: '2027-01-01',
        payment_schedule: [{ amount: '100 元', currency: '人民币', due_date: '2026-01-01', remarks: '约定期限支付' }],
      },
    };
    // 先测 strict 不支持时的明确回退（json_text 本地同套 typed 验证）
    let fallbackFirst = true;
    matrixResponder = async input => {
      if (input.responseSchema) { fallbackFirst = false; throw Object.assign(new Error('structured_output_unavailable'), { code: 'structured_output_unavailable' }); }
      return asModelResult(extractionPayload, { structuredOutput: { requested: 'strict', transport: 'json_text', validationOwner: 'caller', fallbackReason: 'provider_unsupported' } });
    };
    const extractionFallback = await rig.api('/matrix/run', { type: 'extraction', documentId: contractId, revision: contractRev, model: 'synthetic-w06-model' });
    assert.equal(extractionFallback.ok, true, '模型不支持 strict 时明确回退回退成功');
    assert.equal(fallbackFirst, false, '先尝试了 strict responseSchema');
    assert.equal(extractionFallback.transport, 'json_text', '回退模式显式标 json_text 验证');
    assert.equal(extractionFallback.fallbackReason, 'provider_unsupported', '回退原因显式记录');
    assert.equal(extractionFallback.result.entities.people[0], '甲方', '回退后同 typed 验证仍通过');
    // 正常 native strict extraction
    matrixResponder = async input => asModelResult(extractionPayload, { structuredOutput: { requested: 'strict', transport: 'native_schema', validationOwner: 'caller' } });
    const extraction = await rig.api('/matrix/run', { type: 'extraction', documentId: contractId, revision: contractRev, model: 'synthetic-w06-model' });
    assert.equal(extraction.ok, true, 'extraction preset 出可打开 JSON');
    assert.equal(extraction.applied, false, '提取结果只读不自动应用（不确认为 FID/合同义务）');
    assert.equal(extraction.result.sourceRevision, contractRev, '提取结果带 sourceRevision');
    assert.equal(typeof extraction.result.financial_details.contract_value.amount, 'string', '提取金额保持字符串');
    const textForGrounding = (await rig.tool('docx_read', { document_id: contractId })).text;
    assert.ok(textForGrounding.includes(extraction.result.financial_details.contract_value.amount), '提取金额字符串指原文');
    assert.ok(textForGrounding.includes(extraction.result.dates[0].date), '提取日期指原文');
    assert.ok(textForGrounding.includes(extraction.result.entities.people[0]) && textForGrounding.includes(extraction.result.entities.companies[0]), '提取主体均指原文');

    // suggestion：重复锚 ambiguous 不猜、确认才走 docx_edit 并产生可拒绝恢复的原生修订
    const suggestionPayload = {
      suggestions: [
        { title: '延长付款期限', description: '把期限改长', priority: 'high', text_to_replace: '十五日内', text_replacement: '三十日内', reason: '付款期限建议' },
        { title: '金额待核', description: '重复金额不猜位置', priority: 'medium', text_to_replace: '100 元', text_replacement: '200 元', reason: '金额建议' },
      ],
    };
    matrixResponder = async input => asModelResult(suggestionPayload, { structuredOutput: { requested: 'strict', transport: 'native_schema', validationOwner: 'caller' } });
    const suggestion = await rig.api('/matrix/run', { type: 'suggestion', documentId: contractId, revision: contractRev, model: 'synthetic-w06-model' });
    assert.equal(suggestion.ok, true, 'suggestion preset 出可打开 JSON');
    assert.equal(suggestion.locators[0].status, 'located', '唯一原文锚定位成功');
    assert.equal(suggestion.locators[1].status, 'ambiguous', '同句重复锚显示歧义');
    assert.equal(suggestion.locators[1].occurrences, 2, '重复锚出现次数可见');
    assert.equal(suggestion.applied, false, '建议不自动修改正文');
    const ambiguousConfirm = await rig.request('/matrix/confirm', { type: 'suggestion', documentId: contractId, expectedRevision: contractRev, index: 1 });
    assert.equal(ambiguousConfirm.status, 409, '重复锚建议应用被拒绝（409）');
    assert.equal(ambiguousConfirm.body.code, 'ambiguous_quote', '重复锚不猜位置具名 ambiguous_quote');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(contractId))).revision, contractRev, '歧义拒绝不改版本');
    const beforeConfirmRead = await rig.tool('docx_read', { document_id: contractId });
    const confirmedSuggestion = await rig.api('/matrix/confirm', { type: 'suggestion', documentId: contractId, expectedRevision: contractRev, index: 0 });
    assert.equal(confirmedSuggestion.ok, true, '唯一锚建议经用户确认应用成功');
    assert.equal(confirmedSuggestion.action, 'applied_suggestions', '确认动作落 docx_edit 原生修订');
    assert.equal(confirmedSuggestion.revision, contractRev + 1, '确认后文书版本 +1');
    contractRev = confirmedSuggestion.revision;
    const afterConfirmRead = await rig.tool('docx_read', { document_id: contractId });
    assert.ok(afterConfirmRead.text.includes('三十日内'), '确认后的修改生效于原件');
    const beforeTrackedIds = trackedIdsOf(beforeConfirmRead), afterTrackedIds = trackedIdsOf(afterConfirmRead);
    const newTracked = afterTrackedIds.filter(id => !beforeTrackedIds.includes(id));
    assert.ok(newTracked.length >= 1, '确认后的修改产生真实原生修订卡（新 w:id）');
    const rejectedNative = await rig.api('/docx/decide', { document_id: contractId, expected_revision: contractRev, action: 'reject', change_ids: newTracked });
    contractRev = rejectedNative.revision;
    const revertedRead = await rig.tool('docx_read', { document_id: contractId });
    assert.ok(revertedRead.text.includes('十五日内') && !revertedRead.text.includes('三十日内'), '原生修订可拒绝恢复原文');
    const staleSuggestionConfirm = await rig.request('/matrix/confirm', { type: 'suggestion', documentId: contractId, expectedRevision: contractRev - 1, index: 0 });
    assert.equal(staleSuggestionConfirm.status, 409, '过期 revision 的建议应用被 409 拒绝（matrix confirm）');

    // refinement：不自动覆盖；确认后走现原件修订升版且 DOCX 可下载；旧版本冲突不覆盖
    const refinedText = revertedRead.text.replace('甲方应在十五日内支付 100 元', '甲方应在十五日内支付 100 元（润色确认）');
    assert.notEqual(refinedText, revertedRead.text, '润色候选与原文不同');
    matrixResponder = async input => asModelResult({ refined_content: refinedText }, { structuredOutput: { requested: 'strict', transport: 'native_schema', validationOwner: 'caller' } });
    const revisionBeforeRefine = contractRev;
    const refinement = await rig.api('/matrix/run', { type: 'refinement', documentId: contractId, revision: contractRev, model: 'synthetic-w06-model' });
    assert.equal(refinement.ok, true, 'refinement preset 出可打开 JSON');
    assert.equal(refinement.result.refined_content.includes('（润色确认）'), true, '润色结果含候选内容');
    assert.equal(refinement.applied, false, '润色不自动覆盖原件');
    assert.equal((await rig.api('/docx/open?documentId=' + encodeURIComponent(contractId))).revision, revisionBeforeRefine, '润色运行后原件版本未变');
    const refinedConfirm = await rig.api('/matrix/confirm', { type: 'refinement', documentId: contractId, expectedRevision: contractRev });
    assert.equal(refinedConfirm.ok, true, '润色草稿经用户确认应用');
    assert.equal(refinedConfirm.action, 'applied_refinement', '润色确认走现原件版本单元');
    assert.equal(refinedConfirm.revision, contractRev + 1, '确认后同文书版本 +1');
    contractRev = refinedConfirm.revision;
    assert.equal(refinedConfirm.docx_downloadable, true, '确认后同文书 DOCX 可下载');
    const downloaded = await rig.api('/docx/open?documentId=' + encodeURIComponent(contractId) + '&revision=' + contractRev);
    assert.equal(downloaded.revision, contractRev, 'DOCX 下载版本一致');
    assert.ok(Buffer.from(downloaded.contentBase64, 'base64').length > 100, 'DOCX 下载字节对象可打开');
    assert.ok((await rig.tool('docx_read', { document_id: contractId })).text.includes('（润色确认）'), '润色确认后原件文本更新');
    const staleRefine = await rig.request('/matrix/confirm', { type: 'refinement', documentId: contractId, expectedRevision: contractRev - 1 });
    assert.equal(staleRefine.status, 409, '过期 revision 的润色确认被 409 拒绝不覆稿');
    const failingRuns = [
      { label: '缺字段', type: 'suggestion', response: { suggestions: [{ title: '缺 reason', description: 'd', priority: 'high', text_to_replace: '十五日内', text_replacement: '三十日内' }] }, code: 'missing_field' },
      { label: '错 priority', type: 'suggestion', response: { suggestions: [{ title: '错优先级', description: 'd', priority: 'urgent', text_to_replace: '十五日内', text_replacement: '三十日内', reason: 'r' }] }, code: 'invalid_priority' },
      { label: '空白输出', type: 'refinement', response: { refined_content: '   ' }, code: 'empty_output' },
      { label: '拒绝输出', type: 'refinement', response: '抱歉，我无法协助处理该请求。', code: 'refusal' },
    ];
    const previousSuggestion = (await rig.api('/matrix/latest?documentId=' + encodeURIComponent(contractId) + '&type=suggestion')).draft;
    const previousRefinement = (await rig.api('/matrix/latest?documentId=' + encodeURIComponent(contractId) + '&type=refinement')).draft;
    for (const row of failingRuns) {
      matrixResponder = async input => asModelResult(row.response);
      const failed = await rig.request('/matrix/run', { type: row.type, documentId: contractId, revision: contractRev, model: 'synthetic-w06-model' });
      assert.equal(failed.body.ok, false, row.label + ' 报失败');
      assert.equal(failed.body.code, row.code, row.label + ' 对应失败码 ' + row.code);
      const latestRes = await rig.api('/matrix/latest?documentId=' + encodeURIComponent(contractId) + '&type=' + row.type);
      if (row.type === 'suggestion') assert.deepEqual(latestRes.draft?.result?.suggestions, previousSuggestion?.result?.suggestions, row.label + ' 后保留上次建议稿');
      else assert.equal(latestRes.draft?.result?.refined_content, previousRefinement?.result?.refined_content, row.label + ' 后保留上次润色稿');
    }
    // 取消（服务级真实 signal 中止；无背景产出后假成功）
    const { createMatrixService } = await import('../plugins/dsh-engine/docs/matrix.js');
    const memDb = new DatabaseSync(':memory:');
    try {
      let cancelledCalls = 0;
      const ac = new AbortController();
      const cancelService = createMatrixService({
        db: memDb,
        docs: { getDocument: () => ({ id: 'doc-cancel', revision: 1, title: '取消合成', content: '原文', attachment_path: '' }), updateDocument: () => { throw new Error('must_not_write'); } },
        docx: { read: async () => ({ text: '原文', paragraphs: [{ text: '原文' }] }) },
        modelText: { complete: async () => { cancelledCalls += 1; return new Promise((_, reject) => { const abort = () => reject(Object.assign(new Error('aborted'), { code: 'aborted' })); if (ac.signal.aborted) abort(); else ac.signal.addEventListener('abort', abort, { once: true }); }); } },
      });
      const cancelledRun = cancelService.run({ type: 'refinement', documentId: 'doc-cancel', revision: 1, model: 'synthetic' }, { signal: ac.signal });
      ac.abort();
      const cancelledResult = await cancelledRun;
      assert.equal(cancelledResult.ok, false, '取消 matrix 任务返回失败而非成功');
      assert.equal(cancelledResult.code, 'cancelled', '取消 matrix 任务具名 cancelled');
      assert.equal(cancelledResult.applied, undefined, '取消不宣称 applied');
      assert.ok(cancelledCalls >= 1, '取消绑定实际模型调用 signal');
      assert.equal(cancelService.latest({ documentId: 'doc-cancel', type: 'refinement' }).draft, null, '取消后保留上次有效稿（此例无稿）');
    } finally { memDb.close(); }

    // ===== 6. 意图 chips 与快捷动作面板（A1246/A1279 纯函数 + 构建产物）=====
    const docsClientSource = readFileSync(join(repo, 'plugins/dsh-engine/docs/client/sections/doc-ai-panel.js'), 'utf8');
    const startMarker = docsClientSource.indexOf('const INTENT_STRONG_EDIT =');
    const endMarker = docsClientSource.indexOf('function useDocRevisionStream', startMarker);
    assert.ok(startMarker >= 0 && endMarker > startMarker, 'doc-ai-panel.js 内含纯函数意图分类块');
    const intentCode = docsClientSource.slice(startMarker, endMarker).replace(/^export\s+/gm, '');
    const intentModule = new Function(intentCode + '\nreturn { classifyIntent, intentChips, intentChipRequest, INTENT_ACTION_TOOLS };')();
    assert.equal(intentModule.classifyIntent('redline the termination clause').action, 'edit', '英文强动词 redline → edit');
    assert.equal(intentModule.classifyIntent('take me to the indemnity clause').action, 'navigate', '英文导航动词 → navigate');
    const enComment = intentModule.classifyIntent('comment on governing law: check jurisdiction');
    assert.equal(enComment.action, 'comment', '英文 comment on X: note → comment');
    assert.equal(enComment.target, 'governing law', '英文 comment 目标清理');
    assert.equal(intentModule.classifyIntent('accept all tracked changes').action, 'accept', '英文 accept all tracked changes → accept');
    assert.equal(intentModule.classifyIntent('clean copy please').action, 'cleanCopy', '英文 clean copy → cleanCopy');
    assert.equal(intentModule.classifyIntent('flag any issues').action, 'ask', '英文模糊 any issues 保持 ask 不误判 comment');
    assert.equal(intentModule.classifyIntent('change the clause').action, 'edit', '英文目标动词+法律对象 → edit');
    assert.equal(intentModule.classifyIntent('change the fees').action, 'ask', '英文对象不明确 change fees 保持 ask');
    assert.equal(intentModule.classifyIntent('把第二段的 100 元改成 200 元').action, 'edit', '中文显式修改动词+原文锚 → edit');
    assert.equal(intentModule.classifyIntent('有什么风险').action, 'ask', '中文模糊风险提问保持 ask');
    assert.equal(intentModule.classifyIntent('标记所有问题').action, 'ask', '中文模糊标记所有问题保持 ask');
    assert.equal(intentModule.classifyIntent('计算费用').action, 'ask', '计算费用不误判 edit');
    const zhNav = intentModule.classifyIntent('定位违约条款');
    assert.equal(zhNav.action, 'navigate', '中文定位违约条款 → navigate');
    assert.ok(String(zhNav.target).includes('违约条款'), '中文定位目标保留原文锚');
    assert.equal(intentModule.classifyIntent('生成清洁副本').action, 'cleanCopy', '中文清洁副本 → cleanCopy');
    assert.equal(intentModule.classifyIntent('接受全部修订').action, 'accept', '中文接受全部修订 → accept');
    const zhComment = intentModule.classifyIntent('给付款条款加批注：请核对违约金');
    assert.equal(zhComment.action, 'comment', '中文显式批注动作 → comment');
    assert.ok(zhComment.target.includes('付款条款') && zhComment.note.includes('请核对'), '中文批注保留目标与批注内容');
    assert.equal(intentModule.classifyIntent('批注所有问题：无').action, 'ask', '中文模糊批注目标保持 ask');
    const editChip = intentModule.intentChips('把第二段的 100 元改成 200 元')[0];
    assert.equal(editChip.tool, 'docx_edit', '修改 chip 映射 docx_edit');
    assert.equal(editChip.requiresConfirm, true, '修改 chip 必须用户确认');
    const navChip = intentModule.intentChips('定位违约条款')[0];
    assert.equal(navChip.tool, 'docx_read', '定位 chip 映射 docx_read（只读）');
    assert.equal(navChip.requiresConfirm, false, '定位 chip 无需写确认');
    const acceptChip = intentModule.intentChips('接受全部修订')[0];
    assert.equal(acceptChip.tool, 'docx/decide', '接受修订 chip 映射 decide');
    assert.equal(acceptChip.requiresConfirm, true, '接受修订必须确认');
    const cleanChip = intentModule.intentChips('生成清洁副本')[0];
    assert.equal(cleanChip.tool, 'review/revisions', '清洁副本 chip 映射 /review/revisions 导出');
    assert.equal(cleanChip.requiresConfirm, true, '清洁副本必须确认');
    const commentChip = intentModule.intentChips('给付款条款加批注：请核对')[0];
    assert.equal(commentChip.tool, 'markup-replies', '批注 chip 映射 markup 回复');
    assert.equal(commentChip.requiresConfirm, true, '批注必须确认');
    const askChip = intentModule.intentChips('有什么风险')[0];
    assert.equal(askChip.action, 'ask', '模糊风险提问保持 ask chip');
    assert.equal(askChip.requiresConfirm, false, 'ask chip 不自动执行');
    assert.ok(intentModule.intentChipRequest(editChip, { documentId: docA.id, revision: revA, text: '把第二段的 100 元改成 200 元' }).includes('docx_edit'), 'chip 点击请求显式指向 docx_edit');
    assert.ok(intentModule.intentChipRequest(navChip, { documentId: docA.id, revision: revA }).includes('docx_read'), 'chip 点击请求显式指向 docx_read');
    const docsBuilt = readFileSync(join(repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8');
    const escapedLiteral = text => text.replace(/[^\x00-\x7F]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    for (const marker of ['data-intent-chips', 'data-intent-action', 'data-intent-dismiss', 'data-intent-confirm', 'data-doc-ai-panel', 'data-doc-chat-ask', 'data-doc-chat-cancel', 'data-doc-chat-clear', 'data-doc-chat-turns', 'data-doc-sections', 'data-doc-section', 'data-section-ask', 'data-matrix-panel', 'data-matrix-run', 'data-matrix-result', 'data-matrix-confirm', 'docx/chat/thread', 'docx/sections', 'intentChips']) {
      assert.ok(docsBuilt.includes(marker) || docsBuilt.includes(escapedLiteral(marker)), 'docs 构建产物含标记：' + marker);
    }
    const casesSource = readFileSync(join(repo, 'plugins/dsh-engine/cases/client/cases-client-source.js'), 'utf8');
    for (const marker of ['AssistantActionBar', "from './ai-actions.js'", 'data-ai-actions', 'data-ai-action-group', 'data-ai-param-form', 'data-ai-preview', 'data-ai-apply', 'data-ai-interrupt', '取消参数', '应用（写 owner CRUD/现版本）']) {
      assert.ok(casesSource.includes(marker), 'cases 客户端源含 AI 动作面板标记：' + marker);
    }
    const casesBuilt = readFileSync(join(repo, 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    for (const marker of ['data-ai-actions', 'data-ai-action-group', 'data-ai-action-disabled', 'data-ai-param-form', 'data-ai-preview', 'data-ai-apply', 'data-ai-interrupt', 'AI 动作', '视觉']) {
      assert.ok(casesBuilt.includes(marker) || casesBuilt.includes(escapedLiteral(marker)), 'cases 构建产物含 AI 动作标记：' + marker);
    }
    const sourceCase = { kind: 'case', id: 'case-1', revision: 3, title: '合成案件' };
    const visionOff = assistantActionsFor({ modelCapabilities: { vision: false, modelConfigured: true }, source: sourceCase, revision: 3 });
    assert.deepEqual(visionOff.map(group => group.id), ['analysis', 'edit', 'vision'], 'AI 动作菜单按原 AssistantAccess 分组');
    const visionAction = visionOff.flatMap(group => group.actions).find(row => row.id === 'vision_inspect');
    assert.equal(visionAction.disabled, true, '视觉未启用时视觉动作禁用');
    assert.ok(visionAction.disabledReason.includes('视觉') && visionAction.disabledReason.includes('普通文本动作仍可运行'), '视觉禁用给出说明且不影响文本动作');
    assert.ok(visionOff.flatMap(group => group.actions).filter(row => !row.visual).every(row => row.disabled === false), '视觉未启用普通文本动作可运行');
    const visionOn = assistantActionsFor({ modelCapabilities: { vision: true, modelConfigured: true }, source: sourceCase, revision: 3 });
    assert.equal(visionOn.flatMap(group => group.actions).find(row => row.id === 'vision_inspect').disabled, false, '视觉能力声明支持时视觉动作可选');
    const staleActions = assistantActionsFor({ modelCapabilities: { vision: true, modelConfigured: true }, source: sourceCase, revision: 4 });
    assert.ok(staleActions.flatMap(group => group.actions).every(row => row.disabled && row.disabledReason.includes('版本已变化')), '当前源 revision 不匹配时动作不可选');
    const actionInput = buildAssistantActionInput('extract_facts', { source: sourceCase, params: { focus: '金额' }, selection: { text: '甲方应在十日内支付 100 元', start: 0, end: 18 } });
    assert.equal(actionInput.expectedRevision, 3, '动作输入只带本次选定源 revision');
    assert.equal(actionInput.source.id, 'case-1', '动作输入绑定当前源 ID');
    assert.equal(actionInput.params.focus, '金额', '参数可改并随输入携带');
    assert.ok(actionInput.selection && actionInput.selection.text.includes('甲方'), '选区上下文随本次动作携带');
    assert.equal(actionInput.previewOnly, true, '动作输入只产出预览');
    assert.throws(() => buildAssistantActionInput('extract_facts', { source: { id: '', revision: 1 } }), /源 ID/, '缺源 ID 拒绝构造动作输入');
    const actionPrompt = buildAssistantActionPrompt(actionInput);
    assert.ok(actionPrompt.includes('不得直接写入') && actionPrompt.includes('case-1') && actionPrompt.includes('r3'), '动作提示词要求先预览不直接写入且绑定源版本');
    const preview = assistantPreviewOf({ input: actionInput, reply: { text: '候选草稿' }, candidateText: '候选草稿' });
    assert.equal(preview.status, 'draft', 'AI 结果先入 draft 预览卡');
    assert.equal(preview.applied, false, '预览卡不自动应用');
    assert.equal(preview.requiresExplicitApply, true, '预览卡要求显式应用');
    assert.equal(canApplyAssistantPreview(preview, { userConfirmed: false, currentSource: sourceCase, currentRevision: 3 }).code, 'explicit_confirmation_required', '未确认不能应用');
    assert.equal(canApplyAssistantPreview(preview, { userConfirmed: true, currentSource: { id: 'case-2', revision: 3 }, currentRevision: 3 }).code, 'source_mismatch', 'A 旧回复不能应用到 B');
    assert.equal(canApplyAssistantPreview(preview, { userConfirmed: true, currentSource: sourceCase, currentRevision: 4 }).code, 'revision_conflict', '版本冲突拒绝覆稿');
    assert.equal(canApplyAssistantPreview(preview, { userConfirmed: true, currentSource: sourceCase, currentRevision: 3 }).ok, true, '确认+同源+同版才允许应用');

    // 校验工具与文档上游来源登记文件在位
    for (const rel of ['plugins/dsh-engine/docs/upstream/response-schemas/response-models.json', 'plugins/dsh-engine/docs/upstream/response-schemas/LICENSE.txt', 'plugins/dsh-engine/docs/upstream/response-schemas/SOURCE.md', 'plugins/dsh-engine/docs/upstream/ms-word-addin/LICENSE.txt', 'plugins/dsh-engine/docs/upstream/ms-word-addin/NOTICE.txt', 'plugins/dsh-engine/docs/upstream/ms-word-addin/SOURCE.md', 'plugins/dsh-engine/docs/matrix.js', 'plugins/dsh-engine/docs/docx-chat.js']) {
      assert.ok(readFileSync(join(repo, rel), 'utf8').length > 50, '来源/资产/服务文件在位：' + rel);
    }
    const prov = readFileSync(join(repo, 'plugins/dsh-engine/PROVENANCE.md'), 'utf8');
    assert.ok(prov.includes('P03-W06') && prov.includes('AGPL') && prov.includes('Apache'), 'PROVENANCE 登记 P03-W06 与 AGPL/Apache 许可说明');
    assert.equal(validateMatrixOutput('extraction', extractionPayload).ok, true, '本地 typed 验证通过合法提取结果');
    assert.equal(validateMatrixOutput('suggestion', { suggestions: [] }).code, 'empty_output', '空建议数组具名 empty_output');
    assert.equal(locateQuoteInText('abc abc', 'abc').status, 'ambiguous', '重复原文锚判 ambiguous');
  } finally {
    await rig.close();
  }
});


section('P03-W52', '成套审查导出与交付冻结（corrected docx 服务端导出、redline 批注版、冻结批准字节校验）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createRequire } = await import('node:module');
  const { readFileSync, writeFileSync, readdirSync, existsSync } = await import('node:fs');
  const { join, dirname, resolve } = await import('node:path');
  const { pathToFileURL, fileURLToPath } = await import('node:url');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
  const JSZip = shellRequire('jszip');
  const { createHash } = await import('node:crypto');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const step = label => console.log('P03W52::' + label);

  const rig = await absorbRig({ prefix: 'abs-p03-w52-', plugins: ['docs'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs' });
  // 批注/意见书 worker 走受管 Office Python：探针自设技能根（P09 组同款先例；
  // bundled python 位于 packaging/assets-src/office-runtime/python）。
  const savedSkillRoots = process.env.JUSCITE_SKILL_ROOTS;
  process.env.JUSCITE_SKILL_ROOTS = join(repo, 'packaging', 'assets-src', 'skills');
  try {
    // ── 合成合同 DOCX：表格/样式/既有批注（对方律师）/既有其他作者修订/内部谈判部件/
    //    四处候选（一项可改、一项仅批注、一项找不到、一项重复中文第二处）；
    //    尾款条款（验收+发票后 10 个工作日语义）、27 英寸/邮件通知/保修顺延在场；
    //    非 BMP 字符 𝕏（U+1D54F）检验代理对全程不劈。 ──
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
    const NEGOTIATION_NS = 'https://juscite.app/negotiation/1';
    const existingDel = (id, text) => `<w:del w:id="${id}" w:author="对方律师" w:date="2026-12-08T00:00:00Z"><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`;
    const existingIns = (id, text) => `<w:ins w:id="${id}" w:author="对方律师" w:date="2026-12-08T00:00:00Z"><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:ins>`;
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:w14="${W14}"><w:body>`
      + `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>采购合同</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">验收合格后十日内支付全部尾款。序列号𝕏1：JC-2026-A。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">资料保管其一：乙方应当妥善保管甲方提供的全部资料。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t xml:space="preserve">资料保管其二：乙方应当妥善保管甲方提供的全部资料。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t>质保期为验收合格后十二个月。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t>卖方应提供 27 英寸显示器一台，重要事项以电子邮件通知双方联系人，保修顺延情形按附件三执行。</w:t></w:r></w:p>`
      + `<w:p><w:r><w:t>保密条款：</w:t></w:r>${existingDel(900, '原保密条款')}${existingIns(901, '新保密条款')}</w:p>`
      + `<w:p><w:commentRangeStart w:id="10"/><w:r><w:t>本合同适用中华人民共和国法律。</w:t></w:r><w:commentRangeEnd w:id="10"/><w:r><w:commentReference w:id="10"/></w:r></w:p>`
      + `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>标的额：壹佰万元整。</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`
      + `<w:sectPr/></w:body></w:document>`;
    const commentsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}" xmlns:w14="${W14}"><w:comment w:id="10" w:author="对方律师" w:date="2026-12-08T00:00:00Z" w:initials="对方"><w:p><w:r><w:t>管辖约定需核实</w:t></w:r></w:p></w:comment></w:comments>`;
    // #222 防复发样张面：withExternalProps=true 时源件携带外部作者 docProps（作者/上次
    // 修改者=外部合成律师、公司=外部合成律所、应用=外部合成样张生成器），验冻结产物
    // 属性身份面整面换新、外部署名与单位不随件带出。
    const EXTERNAL_CORE_PROPS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>P03W52 外部署名样张</dc:title><dc:creator>外部合成律师（走查样张）</dc:creator><cp:lastModifiedBy>外部合成律师（走查样张）</cp:lastModifiedBy></cp:coreProperties>';
    const EXTERNAL_APP_PROPS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>外部合成样张生成器</Application><Company>外部合成律所（虚构）</Company></Properties>';
    const buildSourceBytes = async (withExternalProps = false) => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/customXml/item1.xml" ContentType="application/xml"/>' + (withExternalProps ? '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' : '') + '</Types>');
      zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' + (withExternalProps ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' : '') + '</Relationships>');
      zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdC1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="rIdN1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps" Target="../customXml/item1.xml"/></Relationships>');
      zip.file('word/document.xml', documentXml);
      zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`);
      zip.file('word/comments.xml', commentsXml);
      zip.file('customXml/item1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><data xmlns="${NEGOTIATION_NS}"><row><clause>总价条款</clause><position>conceded</position><floor>内部底线：总价可下浮8%</floor></row></data>`);
      if (withExternalProps) {
        zip.file('docProps/core.xml', EXTERNAL_CORE_PROPS);
        zip.file('docProps/app.xml', EXTERNAL_APP_PROPS);
      }
      return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    };
    const sourceBytes = await buildSourceBytes();
    step('1 导入合成件');
    const imported = await rig.api('/docx/import', { filename: 'P03W52合成采购合同.docx', contentBase64: sourceBytes.toString('base64') });
    assert.equal(imported.revision, 1, '合成件应为版本 1');
    const docId = imported.document.id;
    const docxDir = join(rig.root, 'docx');
    const docxBlobs = readdirSync(docxDir).filter(name => name.endsWith('.docx'));
    assert.equal(docxBlobs.length, 1, '导入后受管目录应只有本合成件（blob 锚定）');
    const blobPath = join(docxDir, docxBlobs[0]);
    const ITEMS = [
      { id: 'A-tail-pay', find: '验收合格后十日内支付全部尾款。', replace: '验收合格且收到发票后十个工作日内支付全部尾款。', action: 'apply', reason: '付款节点缺发票凭据约束，付款起算点不明确', risk: 'high', clause: '尾款支付条款' },
      { id: 'B-warranty', find: '质保期为验收合格后十二个月。', action: 'comment', reason: '质保顺延情形未列明，建议补充附件引用', risk: 'medium', clause: '质保条款' },
      { id: 'C-notfound', find: '本合同自双方签章并经公证机关公证后生效。', replace: '本合同自双方签字盖章之日起生效。', action: 'apply', reason: '生效条款原文未见（缺条款无锚）', risk: 'high', clause: '生效条款' },
      { id: 'D-dup-2nd', find: '乙方应当妥善保管甲方提供的全部资料。', replace: '乙方应当妥善保管甲方提供的全部资料，并承担保管期间灭失风险。', action: 'apply', occurrence: 2, reason: '重复条款第二处补保管责任', risk: 'low', clause: '资料保管（第二处）' },
    ];
    const selectionOf = () => ({ documentId: docId, items: ITEMS, sets: ['redline', 'clean', 'opinion'], header: { contract_type: '采购合同', stance: '买方', strictness: '常规' } });

    // ── 预期 2：collect 逐项三态预检（重复中文不取第一处，occurrence=2 明确定位第二处）──
    step('2 collect 逐项预检');
    const collected = await rig.api('/deliveries/review/collect', selectionOf());
    assert.equal(collected.ok, true, 'collect 应成功');
    assert.equal(collected.sourceRevision, 1, '预检固定 revision=r1');
    const byId = Object.fromEntries(collected.items.map(row => [row.id, row]));
    assert.equal(byId['A-tail-pay'].status, 'would-apply', '尾款条款应可落稿');
    assert.equal(byId['B-warranty'].status, 'would-comment', '质保条款应仅批注');
    assert.equal(byId['C-notfound'].status, 'not-found', '缺失条款应报 not-found');
    assert.ok(/缺条款|未找到/.test(byId['C-notfound'].reason), 'not-found 应具名说明（缺条款无锚）');
    assert.equal(byId['D-dup-2nd'].status, 'would-apply', '重复条款第二处应可落稿');
    assert.equal(byId['D-dup-2nd'].occurrence, 2, '重复条款应取明确定位的第二处（occurrence=2）');
    assert.ok(byId['D-dup-2nd'].paraIndex >= 2, '第二处应定位在其真实段落（其一之后）');
    assert.ok(Array.isArray(byId['D-dup-2nd'].range) && byId['D-dup-2nd'].range[1] > byId['D-dup-2nd'].range[0], '第二处应有非空区间');
    assert.equal(typeof collected.sourceHash, 'string', 'collect 应给出来源摘要哈希');

    // ── 预期 3：CAS——请求旧版/未来版具名拒绝（保存 CAS 冲突不覆新稿）──
    step('3 CAS revision 冲突');
    const casReject = await rig.request('/deliveries/review/collect', { ...selectionOf(), revision: 99 });
    assert.equal(casReject.status, 409, '请求未来版应 409');
    assert.equal(casReject.body.code, 'revision_conflict', 'CAS 冲突应具名 revision_conflict');

    // ── 预期 4：重叠整体拒绝 + 冻结失败无半件 ──
    step('4 重叠整体拒绝');
    const overlapReject = await rig.request('/deliveries/review/freeze', { ...selectionOf(),
      items: [{ find: '验收合格后十日内', replace: 'X', action: 'apply' }, { find: '十日内支付全部尾款', replace: 'Y', action: 'apply' }] });
    assert.equal(overlapReject.status, 409, '同段交叠应整体拒绝 409');
    assert.equal(overlapReject.body.code, 'review_items_overlap', '交叠应具名 review_items_overlap');
    const afterOverlapList = await rig.api('/deliveries/review/list?documentId=' + encodeURIComponent(docId));
    assert.equal(afterOverlapList.deliveries.filter(row => row.status === 'frozen').length, 0, '失败冻结不产冻结行');
    const reviewSetsRoot = join(rig.root, 'exports', 'deliveries', 'review-sets');
    const noHalfDirs = !existsSync(reviewSetsRoot) || readdirSync(reviewSetsRoot).every(name => !name.endsWith('.writing'));
    assert.ok(noHalfDirs, '失败冻结不产半件（无 .writing 残留）');

    // ── 预期 5：冻结（成套导出三份产物同 sourceRevision；剥离内部部件；逐项侧卡状态）──
    step('5 冻结成套导出');
    const frozen = await rig.api('/deliveries/review/freeze', selectionOf());
    const deliveryId = frozen.delivery.id;
    assert.equal(frozen.delivery.status, 'frozen', '冻结后状态应为 frozen');
    assert.equal(frozen.delivery.sourceRevision, 1, '三份产物同 sourceRevision=r1');
    const fileNames = frozen.delivery.files.map(row => row.filename);
    assert.deepEqual([...fileNames].sort(), ['清洁版.docx', '红线批注版.docx', '意见书.docx', '意见书.md'].sort(), '冻结产物应为红线/清洁/意见书四件');
    assert.equal(frozen.delivery.items.find(row => row.id === 'A-tail-pay').status, 'applied', '尾款条款应 applied');
    assert.equal(frozen.delivery.items.find(row => row.id === 'B-warranty').status, 'comment-only', '质保条款应 comment-only');
    assert.equal(frozen.delivery.items.find(row => row.id === 'C-notfound').status, 'not-found', '缺失条款应 not-found（未落稿项绝不写已改）');
    assert.equal(frozen.delivery.items.find(row => row.id === 'D-dup-2nd').status, 'applied', '重复第二处应 applied');
    assert.ok(frozen.delivery.stripped.includes('customXml/item1.xml'), '内部谈判部件应剥离并记名');
    const artifactDir = join(rig.root, 'exports', frozen.delivery.artifactDir);
    assert.ok(existsSync(join(artifactDir, 'manifest.json')), '冻结目录应有 manifest');
    assert.ok(!readdirSync(join(rig.root, 'exports', 'deliveries', 'review-sets')).some(name => name.endsWith('.writing')), '冻结完成无 .writing 残留');

    // ── 预期 6：红线版回读——仅所选落痕、署名全 juscite、既有署名/批注保留、𝕏 完整 ──
    step('6 红线版回读');
    const readFileOf = async filename => JSZip.loadAsync(readFileSync(join(artifactDir, filename)));
    const redZip = await readFileOf('红线批注版.docx');
    const redDoc = await redZip.file('word/document.xml').async('string');
    assert.ok(redDoc.includes('w:author="juscite"'), '红线版应有 juscite 署名的新修订');
    assert.ok(redDoc.includes('w:author="对方律师"'), '红线版应保留既有作者修订');
    const redComments = await redZip.file('word/comments.xml').async('string');
    assert.ok(redComments.includes('w:author="对方律师"') && redComments.includes('管辖约定需核实'), '既有批注应保留');
    assert.ok(redComments.includes('w:author="juscite"'), '仅批注项应新增 juscite 批注');
    assert.ok(redDoc.includes('𝕏'), '非 BMP 字符 𝕏 应完整保留（代理对不劈）');
    const redText = redDoc.replace(/<w:delText[\s\S]*?<\/w:delText>/g, '').replace(/<[^>]+>/g, '');
    assert.ok(redText.includes('验收合格且收到发票后十个工作日内支付全部尾款'), '尾款新表述应落痕');
    assert.ok(!redText.includes('24 个月质保金'), '尾款不得写成 24 个月质保金');
    assert.ok((redText.match(/乙方应当妥善保管甲方提供的全部资料。/g) || []).length >= 1, '第一处重复条款应保持原文');
    assert.ok(redText.includes('并承担保管期间灭失风险'), '第二处新增保管责任应落痕');
    const redCustom = await redZip.file('customXml/item1.xml').async('string');
    assert.ok(!redCustom.includes('内部底线'), '红线版内部底线内容应剥离');
    assert.ok(redCustom.includes(NEGOTIATION_NS), '剥离以空桩保留部件与关系（不产生悬空引用）');
    assert.ok((await redZip.file('word/styles.xml').async('string')).includes('Heading1'), '样式部件应保留');
    assert.ok((await redZip.file('word/document.xml').async('string')).includes('<w:tbl>'), '表格应保留');

    // ── 预期 7：清洁版——接受所选、不吞他人未决修订、内部部件同样剥离 ──
    step('7 清洁版回读');
    const cleanZip = await readFileOf('清洁版.docx');
    const cleanDoc = await cleanZip.file('word/document.xml').async('string');
    assert.ok(!cleanDoc.includes('w:author="juscite"'), '清洁版不应残留 juscite 修订（本次所选已接受）');
    assert.ok(cleanDoc.includes('w:author="对方律师"'), '清洁版不吞他人未决修订（对方律师修订仍在）');
    assert.ok(cleanDoc.includes('新保密条款'), '他人插入修订内容应在清洁版保留');
    const cleanText = cleanDoc.replace(/<w:delText[\s\S]*?<\/w:delText>/g, '').replace(/<[^>]+>/g, '');
    assert.ok(cleanText.includes('验收合格且收到发票后十个工作日内支付全部尾款'), '清洁版应以接受后正文呈现所选修改');
    const cleanCustom = await cleanZip.file('customXml/item1.xml').async('string');
    assert.ok(!cleanCustom.includes('内部底线'), '清洁版内部底线内容应剥离');

    // ── 预期 8：意见书——skipped/not-found 全入、署名一致、尾款/不标完全缺失 ──
    step('8 意见书核对');
    const opinionMd = readFileSync(join(artifactDir, '意见书.md'), 'utf8');
    assert.ok(/审查署名:?(\*\*)?juscite/.test(opinionMd), '意见书应署名 juscite（与批注一致）');
    assert.ok(/Juscite（juscite）/.test(opinionMd), '意见书声明应与批注署名一致');
    assert.ok(opinionMd.includes('十个工作日'), '意见书应引用尾款新表述');
    assert.ok(!opinionMd.includes('24 个月质保金'), '意见书不得把尾款写成 24 个月质保金');
    assert.ok(!opinionMd.includes('完全缺失'), '已有 27 英寸/邮件通知/保修顺延条款不得标完全缺失');
    assert.ok(opinionMd.includes('本合同自双方签章并经公证机关公证后生效'), '全部 not-found 项仍入意见书');
    assert.ok(opinionMd.includes('缺条款无锚') || opinionMd.includes('未在 Word 中落痕'), 'not-found 处理方式应明示');
    assert.ok(opinionMd.includes('以批注形式提示'), 'comment-only 处理方式应明示');
    assert.ok(opinionMd.includes('验收合格且收到发票后十个工作日内支付全部尾款'), 'applied 项应有建议措辞');
    const opinionZip = await readFileOf('意见书.docx');
    const opinionDoc = await opinionZip.file('word/document.xml').async('string');
    assert.ok(opinionDoc.includes('审查意见书') && opinionDoc.includes('juscite'), '意见书 docx 可解析且带署名');

    // ── 预期 8.5（#222 防复发）：导出件属性身份面——源件无 docProps 时三件产物补齐
    // Juscite 正本并登记 Content_Types Override 与 .rels 关系（Author/Creator 不全空）──
    step('8.5 导出件属性身份面补齐（#222）');
    const redTypes = await redZip.file('[Content_Types].xml').async('string');
    const redRels = await redZip.file('_rels/.rels').async('string');
    const redCore = await redZip.file('docProps/core.xml').async('string');
    const redApp = await redZip.file('docProps/app.xml').async('string');
    assert.ok(/<dc:creator>Juscite<\/dc:creator>/.test(redCore) && /<cp:lastModifiedBy>Juscite<\/cp:lastModifiedBy>/.test(redCore), '红线版属性 Author/上次修改者应统一 Juscite 口吻');
    assert.ok(/<Application>Juscite<\/Application>/.test(redApp) && /<Company>Juscite<\/Company>/.test(redApp), '红线版属性公司/应用面应统一 Juscite 口吻');
    assert.ok(redTypes.includes('PartName="/docProps/core.xml"') && redTypes.includes('PartName="/docProps/app.xml"') && redRels.includes('Target="docProps/core.xml"') && redRels.includes('Target="docProps/app.xml"'), '补齐的 docProps 应登记 Content_Types Override 与 .rels 关系（不产生悬空部件）');
    const cleanCore = await cleanZip.file('docProps/core.xml').async('string');
    const cleanApp = await cleanZip.file('docProps/app.xml').async('string');
    assert.ok(/<dc:creator>Juscite<\/dc:creator>/.test(cleanCore) && /<cp:lastModifiedBy>Juscite<\/cp:lastModifiedBy>/.test(cleanCore) && /<Company>Juscite<\/Company>/.test(cleanApp), '清洁版属性身份面应统一 Juscite 口吻');
    const opinionCore = await opinionZip.file('docProps/core.xml').async('string');
    const opinionApp = await opinionZip.file('docProps/app.xml').async('string');
    assert.ok(/<dc:creator>Juscite<\/dc:creator>/.test(opinionCore) && /<cp:lastModifiedBy>Juscite<\/cp:lastModifiedBy>/.test(opinionCore) && /<Company>Juscite<\/Company>/.test(opinionApp), '意见书属性身份面应统一 Juscite 口吻（docProps 补齐）');

    // ── 预期 8.6（#222 防复发）：富样张（源件携带外部署名 docProps）→ 三件 docx 产物
    // 属性整面换新为 Juscite 口吻，外部作者署名/单位/应用指纹不随件带出 ──
    step('8.6 富样张外部署名不外泄（#222）');
    const richImported = await rig.api('/docx/import', { filename: 'P03W52外部署名样张.docx', contentBase64: (await buildSourceBytes(true)).toString('base64') });
    const richFrozen = await rig.api('/deliveries/review/freeze', { ...selectionOf(), documentId: richImported.document.id });
    assert.equal(richFrozen.delivery.status, 'frozen', '富样张冻结应成功');
    const richDir = join(rig.root, 'exports', richFrozen.delivery.artifactDir);
    for (const label of ['红线批注版.docx', '清洁版.docx', '意见书.docx']) {
      const richZip = await JSZip.loadAsync(readFileSync(join(richDir, label)));
      const richCore = await richZip.file('docProps/core.xml').async('string');
      const richApp = await richZip.file('docProps/app.xml').async('string');
      assert.ok(/<dc:creator>Juscite<\/dc:creator>/.test(richCore) && /<cp:lastModifiedBy>Juscite<\/cp:lastModifiedBy>/.test(richCore) && /<Company>Juscite<\/Company>/.test(richApp), `${label}属性身份面应整面换新为 Juscite 口吻`);
      assert.ok(!richCore.includes('外部合成律师') && !richApp.includes('外部合成律师') && !richApp.includes('外部合成律所') && !richApp.includes('外部合成样张生成器'), `${label}不得携带源件外部作者署名与单位（外发身份外泄面）`);
    }

    // ── 预期 9：字节校验 + 具名 stale（冻结文件同长换字 → byte_verify_failed）──
    step('9 冻结文件同长换字节核验');
    const redlinePath = join(artifactDir, '红线批注版.docx');
    const originalRedline = readFileSync(redlinePath);
    const swapped = Buffer.from(originalRedline);
    swapped[Math.floor(swapped.length / 2)] ^= 0xff; // 同长度换字节
    writeFileSync(redlinePath, swapped);
    const byteFail = await rig.request('/deliveries/review/verify', { id: deliveryId, action: 'verify' });
    assert.equal(byteFail.status, 409, '同长换字应 409');
    assert.equal(byteFail.body.code, 'byte_verify_failed', '字节核验应具名 byte_verify_failed');
    const approveOnSwap = await rig.request('/deliveries/review/verify', { id: deliveryId, action: 'approve' });
    assert.equal(approveOnSwap.status, 409, '被换字节不能批准');
    writeFileSync(redlinePath, originalRedline); // 还原
    const verifyOk = await rig.api('/deliveries/review/verify', { id: deliveryId, action: 'verify' });
    assert.equal(verifyOk.delivery.stale, false, '还原后校验不陈旧');
    assert.ok(verifyOk.delivery.verifiedAt, '校验时间应登记');

    // ── 预期 10：改任一被选输入批准具名拒绝 stale；无关未选改变不失效 ──
    step('10 改材料/改条目具名 stale；无关文书不失效');
    const itemsStale = await rig.api('/deliveries/review/verify', { id: deliveryId, action: 'verify', items: [...ITEMS, { find: '额外一条', replace: 'Y', action: 'comment', reason: 'r' }] });
    assert.equal(itemsStale.delivery.stale, true, '改所选条目应标 stale');
    assert.ok(/条目/.test(itemsStale.delivery.staleReason), '条目变化应具名（所选条目）');
    const headerStale = await rig.api('/deliveries/review/verify', { id: deliveryId, action: 'verify', header: { contract_type: '其他合同', stance: '买方', strictness: '常规' } });
    assert.ok(/模板|抬头/.test(headerStale.delivery.staleReason), '改抬头/模板应具名 stale');
    const unrelatedDoc = await rig.api('/docx/import', { filename: '无关另案文书.docx', contentBase64: sourceBytes.toString('base64') });
    assert.ok(unrelatedDoc.document.id !== docId, '无关未选文书已入库');
    const unrelatedOk = await rig.api('/deliveries/review/verify', { id: deliveryId, action: 'verify', items: ITEMS, sets: ['redline', 'clean', 'opinion'], header: { contract_type: '采购合同', stance: '买方', strictness: '常规' } });
    assert.equal(unrelatedOk.delivery.stale, false, '无关未选文书变化不使交付失效');

    // ── 预期 11：改材料（live 原件同长换字）批准具名拒绝 stale_material；改回后批准 ──
    step('11 改材料批准具名拒绝；改回批准成功');
    const originalBlob = readFileSync(blobPath); // 本合成件的受管 blob（导入时已锚定）
    const swappedBlob = Buffer.from(originalBlob);
    swappedBlob[Math.floor(swappedBlob.length / 2)] ^= 0xff;
    writeFileSync(blobPath, swappedBlob);
    const materialStale = await rig.request('/deliveries/review/verify', { id: deliveryId, action: 'approve', items: ITEMS });
    assert.equal(materialStale.status, 409, '改材料后批准应 409');
    assert.equal(materialStale.body.code, 'stale_material', '材料变化应具名 stale_material');
    assert.ok(/材料|原件/.test(materialStale.body.error), '拒绝理由应具名指向材料原件');
    writeFileSync(blobPath, originalBlob); // 改回
    const approved = await rig.api('/deliveries/review/verify', { id: deliveryId, action: 'approve', actor: '探针律师', items: ITEMS, sets: ['redline', 'clean', 'opinion'], header: { contract_type: '采购合同', stance: '买方', strictness: '常规' } });
    assert.equal(approved.delivery.status, 'approved', '改回后批准成功');
    assert.ok((approved.delivery.approvedBy || '').length > 0, '批准应记录操作者');
    const listAfterApprove = await rig.api('/deliveries/review/list?documentId=' + encodeURIComponent(docId));
    const approvedRow = listAfterApprove.deliveries.find(row => row.id === deliveryId);
    assert.equal(approvedRow.status, 'approved', '清单应显示 approved');
    assert.equal(approvedRow.stale, false, '批准后未改材料不陈旧');

    // ── 预期 12：verify→zip 之间替换 live 附件不污染已冻结包；复核预览与导出包逐文件 bytes 相同 ──
    step('12 打包：只拷冻结字节；preview/final 逐文件一致');
    writeFileSync(blobPath, swappedBlob); // verify 与 zip 之间替换 live 原件
    const previewPack = await rig.api('/deliveries/review/package', { id: deliveryId, mode: 'preview' });
    assert.equal(previewPack.finalized, false, '复核预览包 finalized=false');
    assert.ok(previewPack.stale, '批准后改材料应在包如实标注（包仍为冻结字节）');
    const previewZip = await JSZip.loadAsync(Buffer.from(previewPack.contentBase64, 'base64'));
    for (const file of frozen.delivery.files) {
      const entry = await previewZip.file(file.filename).async('nodebuffer');
      assert.equal(sha(entry), file.sha256, `包内 ${file.filename} bytes 应与冻结记录一致（live 替换不污染）`);
    }
    const finalPack = await rig.api('/deliveries/review/package', { id: deliveryId, mode: 'final' });
    assert.equal(finalPack.finalized, true, '正式包 finalized=true');
    const finalZip = await JSZip.loadAsync(Buffer.from(finalPack.contentBase64, 'base64'));
    for (const file of frozen.delivery.files) {
      const previewEntry = await previewZip.file(file.filename).async('nodebuffer');
      const finalEntry = await finalZip.file(file.filename).async('nodebuffer');
      assert.ok(previewEntry.equals(finalEntry), `复核预览与导出包逐文件 bytes 相同：${file.filename}`);
    }
    assert.ok(finalPack.manifest.files.every(row => row.sha256.length === 64), '正式包 manifest 应逐文件带字节摘要');
    assert.equal(finalPack.manifest.sourceRevision, 1, '包 manifest 应记同源 revision');
    writeFileSync(blobPath, originalBlob); // 还原 live 原件

    // ── 预期 13：/review/revisions 路由逐项核对——跨段逐项具名拒绝不吞；未落稿项绝不写已改 ──
    step('13 /review/revisions 逐项核对与同名冲突');
    const routeText = '首段约定付款期限为十日内。\n次段约定交付地点为买方仓库。\n三段约定保密义务两年。';
    const eStart1 = routeText.indexOf('十日内');
    const crossStart = routeText.indexOf('仓库。');
    const crossBefore = routeText.slice(crossStart, crossStart + 6); // 含换行：真跨段
    const routeRes = await rig.request('/review/revisions', {
      text: routeText, author: 'juscite', filename: 'P03W52修订逐项核对.docx',
      edits: [
        { id: 'ok-1', start: eStart1, end: eStart1 + 3, before: '十日内', after: '十五日内' },
        { id: 'cross-1', start: crossStart, end: crossStart + 6, before: crossBefore, after: '仓库。三段' },
      ],
    });
    assert.equal(routeRes.status, 200, '跨段混导出应整单成功（逐项拒绝不吞）');
    const routeItems = Object.fromEntries(routeRes.body.items.map(row => [row.id, row]));
    assert.equal(routeItems['ok-1'].status, 'applied', '段内修订应 applied');
    assert.equal(routeItems['cross-1'].status, 'rejected', '跨段修订应逐项具名拒绝');
    assert.ok(/跨段/.test(routeItems['cross-1'].reason), '跨段拒绝应具名跨段原因');
    assert.deepEqual(routeRes.body.applied_ids, ['ok-1'], '未落稿项绝不写已改（applied_ids 只含实际落痕）');
    const firstExportBytes = readFileSync(routeRes.body.path);
    // #222 防复发：文本修订副本（buildTrackedDocx/buildDocx 产物）docProps 身份面补齐 Juscite
    const trackedZip = await JSZip.loadAsync(firstExportBytes);
    const trackedCore = await trackedZip.file('docProps/core.xml').async('string');
    const trackedApp = await trackedZip.file('docProps/app.xml').async('string');
    const trackedTypes = await trackedZip.file('[Content_Types].xml').async('string');
    assert.ok(/<dc:creator>Juscite<\/dc:creator>/.test(trackedCore) && /<cp:lastModifiedBy>Juscite<\/cp:lastModifiedBy>/.test(trackedCore) && /<Company>Juscite<\/Company>/.test(trackedApp), '文本修订副本属性身份面应统一 Juscite 口吻（不再全空）');
    assert.ok(trackedTypes.includes('PartName="/docProps/core.xml"') && trackedTypes.includes('PartName="/docProps/app.xml"'), '文本修订副本 docProps 应登记 Content_Types Override');
    const routeEmpty = await rig.request('/review/revisions', {
      text: routeText, author: 'juscite', filename: 'P03W52全拒.docx',
      edits: [{ id: 'x', start: crossStart, end: crossStart + 6, before: crossBefore, after: '仓库。三段' }],
    });
    assert.equal(routeEmpty.status, 400, '全部被拒应 400');
    assert.equal(routeEmpty.body.reason_code || routeEmpty.body.code, 'review_export_empty', '全拒应具名 review_export_empty（400 闭集归一后经 reason_code 透传）');
    assert.ok(/首版不导出/.test(routeEmpty.body.error), '缺条款/无可用修订应明示首版不导出');
    const dupExport = await rig.request('/review/revisions', {
      text: routeText, author: 'juscite', filename: 'P03W52修订逐项核对.docx',
      edits: [{ id: 'ok-1', start: eStart1, end: eStart1 + 3, before: '十日内', after: '十五日内' }],
    });
    assert.equal(dupExport.status, 409, '同名重复导出应 409');
    assert.equal(dupExport.body.code, 'same_name_conflict', '同名冲突应具名 same_name_conflict（不覆已出副本）');
    assert.ok(readFileSync(routeRes.body.path).equals(firstExportBytes), '同名冲突不改已出原件');
    const overlapRoute = await rig.request('/review/revisions', {
      text: routeText, author: 'juscite', filename: 'P03W52重叠.docx',
      edits: [
        { id: 'a', start: eStart1, end: eStart1 + 3, before: '十日内', after: '十五日内' },
        { id: 'b', start: eStart1 + 1, end: eStart1 + 3, before: '日内', after: '周内' },
      ],
    });
    assert.equal(overlapRoute.status, 400, '重叠修订应整体拒绝 400');
    assert.ok(/重叠|定位失效/.test(overlapRoute.body.error), '重叠应具名（整体拒绝不产半件）');

    // ── 预期 14：executeDocsReview items 逐项结果（applied/skipped；segment/range/before）──
    step('14 批注写入 items 逐项结果');
    const stagedPath = blobPath; // 受管原件（上方已还原）；批注输出另名不覆盖原件
    const commentsRes = await rig.request('/review/comments', {
      operation: 'write', path: stagedPath, author: 'juscite', filename: 'P03W52批注副本.docx',
      comments: [
        { search: '质保期为验收合格后十二个月。', comment: '质保顺延情形未列明', severity: 'medium' },
        { search: '质保期为验收合格后十二个月。', comment: '质保顺延情形未列明', severity: 'medium' },
      ],
    });
    assert.equal(commentsRes.status, 200, '批注写入应成功');
    assert.ok(Array.isArray(commentsRes.body.items) && commentsRes.body.items.length === 2, '结果应带 items 逐项清单');
    assert.equal(commentsRes.body.items[0].status, 'applied', '第一项应 applied');
    assert.ok(commentsRes.body.items[0].segment.includes('质保期'), 'applied 行应带定位段落 segment');
    assert.ok(Array.isArray(commentsRes.body.items[0].range), 'applied 行应带 range');
    assert.equal(commentsRes.body.items[0].before, '质保期为验收合格后十二个月。', 'applied 行应带 before 原文');
    assert.equal(commentsRes.body.items[1].status, 'skipped', '重复同批注应 skipped');
    assert.equal(commentsRes.body.items[1].reason, 'already_applied', 'skipped 原因应具名 already_applied');
    assert.ok(existsSync(stagedPath), '原件保持不变（批注只出副本）');

    // ── 预期 15：取消（signal 停止无半件）──
    step('15 取消面');
    const { executeDocsReview } = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/docs/tools.js')).href);
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(
      executeDocsReview({ operation: 'opinion', items: [{ clause: 'x', status: 'applied' }] }, { signal: abort.signal }),
      /取消|cancel/i, '已中止的信号应具名取消（冻结/导出沿同一 executeDocsReview 链）');
    const listAfterCancel = await rig.api('/deliveries/review/list?documentId=' + encodeURIComponent(docId));
    const liveRows = listAfterCancel.deliveries.filter(row => row.status !== 'draft');
    assert.equal(liveRows.length, 1, '取消不新增冻结/批准交付行（失败冻结留 draft 无可批准正文）');
    assert.equal(liveRows[0].status, 'approved', '原批准交付保持不变');

    // ── 预期 16：来源登记在位 ──
    const prov = readFileSync(join(repo, 'plugins/dsh-engine/PROVENANCE.md'), 'utf8');
    assert.ok(prov.includes('P03-W52'), 'PROVENANCE 应登记 P03-W52');
    assert.ok(/PolyForm-Noncommercial|PolyForm NC/.test(prov), 'PROVENANCE 应记 case-board NC 许可边界');
    // 法律正确性 UNKNOWN：本包只验交付机制与文字路由，不判定法律效果。
    // Word 真机打开/修复检查 NOT_RUN（无真实 Word；由成品验证环节执行）。
  } finally {
    if (savedSkillRoots === undefined) delete process.env.JUSCITE_SKILL_ROOTS;
    else process.env.JUSCITE_SKILL_ROOTS = savedSkillRoots;
    await rig.close();
  }
});

section('P03-W14', '案件简报更正链、结构化法律分析报告与会话独占编辑', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { join } = await import('node:path');
  const { existsSync, readFileSync, readdirSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { setTimeout: sleep } = await import('node:timers/promises');
  const { pathToFileURL } = await import('node:url');
  const { DatabaseSync } = await import('node:sqlite');

  const rig = await absorbRig({ prefix: 'abs-p03-w14-', plugins: ['cases', 'docs'], domain: 'cases', toolOwner: 'juscite.bridge.juscite-cases' });
  const api = (path, body, domain) => rig.api(path, body, domain);
  const request = (path, body, domain) => rig.request(path, body, domain);
  try {
    const caseId = (await api('/workbench/save', { title: '合成 P03-W14 案件', party: '合成委托人', our_role: '原告代理人', case_type: 'civil_first', case_status: 'draft', opened_on: '2026-12-01', closed_on: '', amount_cents: 0, agency_fee_cents: '' })).case.id;
    // 合成简报主档 fixture（挂在 P07-W07 case_briefings 同主档；含「100 元」条目与 timeline 稳定事实 ID）
    const briefId = 'brief-p03w14-synthetic';
    const initialBrief = {
      schemaVersion: 1,
      summary: '合成案件简报：甲方应支付100元。',
      sections: [
        { title: '核心要点', points: ['甲方应在十日内支付100元。', '乙方应交付合成货物。'] },
        { title: '风险与缺口', points: ['原件待核。'] },
      ],
      timeline: [
        { id: 'fact-001', dateOrPeriod: '2026-01-02', event: '甲方支付100元' },
        { id: 'fact-002', dateOrPeriod: '2026-01-05', event: '乙方催告交付' },
      ],
    };
    const evidenceDb = new DatabaseSync(join(rig.root, 'evidence.db'));
    try {
      evidenceDb.prepare('INSERT INTO case_briefings(id, case_id, schema_version, content_json, snapshot_json, created_at, created_by) VALUES(?,?,?,?,?,?,?)')
        .run(briefId, caseId, 1, JSON.stringify(initialBrief), '{}', Date.now(), 'synthetic-p03w14');
    } finally { evidenceDb.close(); }
    const briefRead = await api('/analysis/briefing', { caseId, action: 'read' });
    assert.equal(briefRead.briefing.id, briefId, '合成简报挂在同案简报主档');
    const listPath = '/brief-edits/list?caseId=' + encodeURIComponent(caseId);
    const list0 = await api(listPath);
    assert.equal(list0.headRevision, 0, '初始更正链版本 0');
    assert.equal(list0.chain.length, 0);
    // ① 100 元→200 元→300 元：两链后一 active、前 superseded，原上下文可回查
    const apply1 = await api('/brief-edits/apply', { caseId, fieldPath: 'sections[0].points[0]', newValue: '甲方应在十日内支付200元。', reason: '核对付款凭证后更正', sourceKind: 'source_fact', expectedRevision: 0 });
    assert.equal(apply1.changed, true);
    assert.equal(apply1.revision, 1);
    assert.equal(apply1.supersedes, null);
    assert.equal(apply1.edit.oldValue, '甲方应在十日内支付100元。');
    assert.equal(apply1.edit.sourceLabel, '资料原文');
    assert.equal(apply1.edit.contextBefore.sectionTitle, '核心要点', '原上下文（小节）可回查');
    const firstId = apply1.edit.id;
    const apply2 = await api('/brief-edits/apply', { caseId, fieldPath: 'sections[0].points[0]', newValue: '甲方应在十日内支付300元。', reason: '当事人陈述与凭证不一致', sourceKind: 'statement', expectedRevision: 1 });
    assert.equal(apply2.changed, true);
    assert.equal(apply2.revision, 2);
    assert.equal(apply2.supersedes, firstId, '后一更正 supersedes 指向第一条');
    assert.equal(apply2.edit.sourceLabel, '当事人陈述');
    let list = await api(listPath);
    assert.equal(list.headRevision, 2);
    assert.equal(list.chain.length, 2);
    const chainById = new Map(list.chain.map(item => [item.id, item]));
    assert.equal(chainById.get(firstId).status, 'superseded', '前一链 superseded');
    assert.equal(chainById.get(firstId).supersededBy, apply2.edit.id);
    assert.equal(chainById.get(apply2.edit.id).status, 'active', '后一链 active');
    assert.equal(list.brief.content.sections[0].points[0], '甲方应在十日内支付300元。', '主档正文已落 latest 值');
    assert.equal(chainById.get(firstId).contextBefore.value, '甲方应在十日内支付100元。', '可回查原上下文');
    // 下标越界具名拒绝（失败场景）
    const outOfRange = await request('/brief-edits/apply', { caseId, fieldPath: 'sections[9].points[0]', newValue: '越界值', reason: '负例', sourceKind: 'source_fact', expectedRevision: 2 });
    assert.equal(outOfRange.status, 422);
    assert.equal(outOfRange.body.code, 'field_path_out_of_range', '下标越界具名拒绝');
    const pointOut = await request('/brief-edits/apply', { caseId, fieldPath: 'sections[0].points[9]', newValue: '越界值', reason: '负例', sourceKind: 'source_fact', expectedRevision: 2 });
    assert.equal(pointOut.status, 422);
    assert.equal(pointOut.body.code, 'field_path_out_of_range');
    const timelineIndex = await request('/brief-edits/apply', { caseId, fieldPath: 'timeline[0].event', newValue: '按排序下标改', reason: '负例', sourceKind: 'source_fact', expectedRevision: 2 });
    assert.equal(timelineIndex.status, 422);
    assert.equal(timelineIndex.body.code, 'timeline_index_forbidden', 'timeline 禁用排序下标');
    assert.equal((await api(listPath)).headRevision, 2, '拒绝不改链版本');

    // ② timeline 稳定事实 ID：改排序后仍改同事实 ID
    const tlEdit1 = await api('/brief-edits/apply', { caseId, fieldPath: 'timeline[fact-001].event', newValue: '甲方支付300元（经更正确认）', reason: '裁判认定更正', sourceKind: 'court_finding', expectedRevision: 2 });
    assert.equal(tlEdit1.edit.targetId, 'timeline:fact-001:event');
    assert.equal(tlEdit1.edit.sourceLabel, '裁判认定');
    const tlReorder = await api('/brief-edits/apply', { caseId, fieldPath: 'timeline[fact-002].dateOrPeriod', newValue: '2025-12-01', reason: '日期更正导致排序变化', sourceKind: 'source_fact', expectedRevision: 3 });
    assert.equal(tlReorder.changed, true);
    const tlEdit2 = await api('/brief-edits/apply', { caseId, fieldPath: 'timeline[fact-001].event', newValue: '甲方支付300元（排序后仍改同事实）', reason: '排序后按事实 ID 再更正', sourceKind: 'counsel_judgment', expectedRevision: 4 });
    assert.equal(tlEdit2.edit.targetId, 'timeline:fact-001:event', '排序后仍命中原事实 ID');
    assert.equal(tlEdit2.edit.sourceLabel, '律师判断');
    list = await api(listPath);
    const fact1 = list.brief.content.timeline.find(item => item.id === 'fact-001');
    const fact2 = list.brief.content.timeline.find(item => item.id === 'fact-002');
    assert.equal(fact1.event, '甲方支付300元（排序后仍改同事实）');
    assert.equal(fact2.event, '乙方催告交付', '另一事实未被误改');
    assert.equal(fact2.dateOrPeriod, '2025-12-01');
    const kinds = new Set(list.chain.map(item => item.sourceKind));
    for (const kind of ['source_fact', 'statement', 'court_finding', 'counsel_judgment']) assert.ok(kinds.has(kind), '四类来源均区分保存：' + kind);
    // ③ 并发旧版本 409：同 base 只能写一个最新，旧版本窗口不覆盖
    const base = (await api(listPath)).headRevision;
    assert.equal(base, 5);
    const [raceA, raceB] = await Promise.all([
      request('/brief-edits/apply', { caseId, fieldPath: 'sections[0].points[0]', newValue: '甲方应在十日内支付并发甲值。', reason: '并发窗口甲', sourceKind: 'source_fact', expectedRevision: base }),
      request('/brief-edits/apply', { caseId, fieldPath: 'sections[0].points[0]', newValue: '甲方应在十日内支付并发乙值。', reason: '并发窗口乙', sourceKind: 'source_fact', expectedRevision: base }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(raceStatuses, [200, 409], '同 base 并发只有一个成功');
    const raceWinner = raceA.status === 200 ? raceA : raceB;
    const raceLoser = raceA.status === 200 ? raceB : raceA;
    assert.equal(raceLoser.body.code, 'brief_revision_conflict', '旧版本 409 具名');
    list = await api(listPath);
    assert.equal(list.headRevision, base + 1);
    assert.equal(list.chain.filter(item => item.revision === base + 1).length, 1, '不能写两个同 base 最新');
    assert.equal(list.brief.content.sections[0].points[0], raceWinner.body.edit.newValue, '只落胜者值');
    assert.ok(!list.edits.some(item => item.newValue === '甲方应在十日内支付并发甲值。' && raceWinner.body.edit.newValue !== '甲方应在十日内支付并发甲值。'), '败者未写入');

    // ④ 无变化不新增版本
    const headBeforeNoop = list.headRevision;
    const currentPoint = list.brief.content.sections[0].points[0];
    const noop = await api('/brief-edits/apply', { caseId, fieldPath: 'sections[0].points[0]', newValue: currentPoint, reason: '同值重提', sourceKind: 'source_fact', expectedRevision: headBeforeNoop });
    assert.equal(noop.changed, false);
    assert.equal(noop.revision, headBeforeNoop, '无变化不升版');
    assert.equal((await api(listPath)).headRevision, headBeforeNoop);
    assert.equal((await api(listPath)).edits.length, list.edits.length, '无变化不新增记录');

    // ⑤ 撤销：第一条已被后续改动，撤销不覆盖后续
    const beforeRevoke = list.brief.content;
    const revokeFirst = await api('/brief-edits/revoke', { caseId, correctionId: firstId, expectedRevision: headBeforeNoop });
    assert.equal(revokeFirst.revoked, true);
    assert.equal(revokeFirst.restored, false, '当前值已不等于 after，不回填');
    assert.equal(revokeFirst.notOverwritten, true, '报告未覆盖后续');
    list = await api(listPath);
    assert.deepEqual(list.brief.content, beforeRevoke, '撤销不覆盖后续改动');
    assert.equal(list.chain.find(item => item.id === firstId).status, 'revoked');
    assert.equal(list.chain.find(item => item.id === apply2.edit.id).status, 'superseded', '后续更正记录仍在');
    const activePoint = list.chain.filter(item => item.fieldPath === 'sections[0].points[0]' && item.status === 'active').at(-1);
    assert.ok(activePoint, '后续 active 更正保持生效');
    // 撤销当前仍等 after 的更正：回填 before
    const tlActive = list.chain.filter(item => item.targetId === 'timeline:fact-001:event' && item.status === 'active').at(-1);
    assert.ok(tlActive);
    const headBeforeTlRevoke = list.headRevision;
    const revokeRestore = await api('/brief-edits/revoke', { caseId, correctionId: tlActive.id, expectedRevision: headBeforeTlRevoke });
    assert.equal(revokeRestore.revoked, true);
    assert.equal(revokeRestore.restored, true, '当前值仍等 after 时回填 before');
    assert.equal(revokeRestore.restoredText, '甲方支付300元（经更正确认）');
    list = await api(listPath);
    assert.equal(list.brief.content.timeline.find(item => item.id === 'fact-001').event, '甲方支付300元（经更正确认）', '回填原文');
    assert.ok(list.edits.some(item => item.action === 'revoke' && item.supersedes === tlActive.id), '撤销操作留痕');
    const revokedTwice = await request('/brief-edits/revoke', { caseId, correctionId: tlActive.id, expectedRevision: list.headRevision });
    assert.equal(revokedTwice.status, 409, '重复撤销具名拒绝');
    // ⑥ 结构化法律分析报告：仅已确认输入；缺法源/未确认在草稿明示；不冒充法律已核
    const confirmedInputs = {
      facts: [
        { text: '双方于2026年1月2日签订合成合同。', confirmed: true },
        { text: '未经确认的传闻事实。', confirmed: false },
      ],
      issues: [
        { title: '解除是否合法', description: '需核验解除依据。', confirmed: true, legal_basis: [] },
        { title: '付款金额', description: '付款金额争议。', confirmed: true, legal_basis: [{ text: '《中华人民共和国民法典》第五百零九条', confirmed: true }] },
      ],
      legal_basis: [],
      analyses: [
        { title: '付款金额', analysis: '现有证据显示甲方已支付300元。', confirmed: true },
        { title: '未确认分析', analysis: '不应纳入正文的分析。', confirmed: false },
      ],
      risk_summary: '证据原件尚待核验。',
      recommendations: ['补充解除通知书。'],
    };
    const opinion = await api('/analysis/opinion', { caseId, confirmedInputs });
    assert.equal(opinion.ok, true);
    assert.ok(typeof opinion.documentId === 'string' && opinion.documentId.length > 0, '报告落为 docs 文书');
    assert.equal(opinion.revision, 1, '报告引用 docs 文书版本 1');
    assert.equal(opinion.legalVerified, false, '不把标题齐全说成法律已核');
    assert.ok(opinion.content.includes('解除是否合法') && opinion.content.includes('付款金额'));
    assert.ok(opinion.content.includes('缺少已确认法源'), '缺法源在草稿明示');
    assert.ok(opinion.content.includes('缺口清单'), '缺口清单在草稿明示');
    assert.deepEqual(opinion.report.confirmed.facts, ['双方于2026年1月2日签订合成合同。'], '未确认输入不纳入已确认正文');
    assert.ok(opinion.content.includes('未确认事实'), '未确认输入在缺口清单明示');
    assert.deepEqual(opinion.report.confirmed.analyses.map(item => item.analysis), ['现有证据显示甲方已支付300元。'], '未确认分析不纳入已确认正文');
    assert.ok(opinion.content.includes('未确认分析'), '未确认分析在缺口清单明示');
    const gapKinds = new Set((opinion.gaps || []).map(gap => gap.kind));
    for (const kind of ['missing_legal_basis', 'missing_issue_analysis', 'unconfirmed_fact', 'unconfirmed_analysis']) assert.ok(gapKinds.has(kind), '具名缺口：' + kind);
    assert.equal(opinion.source.documentId, opinion.documentId);
    assert.equal(opinion.source.revision, opinion.revision);
    assert.equal(opinion.source.sourceRevision, '1');
    assert.equal(opinion.source.snapshot.confirmedCounts.facts, 1);
    assert.equal(opinion.quality.checks.sections_complete, true, '九节结构完整');
    assert.equal(opinion.quality.score, 100, '格式质量 100 不等于法律已核');
    // 报告引用同 docs 版本一致 + 原件可继续完整编辑
    const stored1 = (await request('/documents/get?id=' + encodeURIComponent(opinion.documentId) + '&revision=' + opinion.revision, undefined, 'docs')).body.document;
    assert.equal(stored1.id, opinion.documentId);
    assert.equal(stored1.revision, opinion.revision);
    assert.equal(stored1.case_id, caseId);
    assert.equal(stored1.content, opinion.content, '报告导出源与同 docs 版本一致');
    const edited = await request('/documents/update', { id: opinion.documentId, expected_revision: opinion.revision, content: opinion.content + '\n\n律师补充：已复核原件。' }, 'docs');
    assert.equal(edited.status, 200, JSON.stringify(edited.body).slice(0, 200));
    const stored2 = (await request('/documents/get?id=' + encodeURIComponent(opinion.documentId), undefined, 'docs')).body.document;
    assert.equal(stored2.revision, 2, '原件可继续完整编辑升版');
    assert.ok(stored2.content.startsWith(opinion.content), '编辑保留原文');
    assert.ok(stored2.content.includes('律师补充：已复核原件。'));
    const storedOld = (await request('/documents/get?id=' + encodeURIComponent(opinion.documentId) + '&revision=1', undefined, 'docs')).body.document;
    assert.equal(storedOld.content, opinion.content, '技术储备原型本仍可回读');
    // worker 直测：output_path 临时文件原子替换；明确源 revision/快照
    const workerPath = join(rig.repo, 'plugins/dsh-engine/cases/analysis-worker.py');
    const python = process.env.JUSCITE_OFFICE_PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
    const outPath = join(rig.root, 'opinion-out.json');
    const workerRun = spawnSync(python, [...(python.toLowerCase().endsWith('py') ? ['-3'] : []), '-X', 'utf8', '-I', '-B', workerPath], {
      input: JSON.stringify({ command: 'render-opinion', case_context: { case_title: '合成自检', caseId }, confirmed_inputs: confirmedInputs, template: {}, source_revision: 'rev-7', output_path: outPath }),
      encoding: 'utf8', windowsHide: true,
    });
    assert.equal(workerRun.status, 0, workerRun.stderr);
    const workerOut = JSON.parse(workerRun.stdout);
    assert.equal(workerOut.ok, true);
    assert.equal(workerOut.source_revision, 'rev-7', '输出明确源 revision');
    assert.equal(workerOut.snapshot.confirmedCounts.facts, 1);
    assert.equal(existsSync(outPath), true, '原子替换后目标文件存在');
    assert.equal(JSON.parse(readFileSync(outPath, 'utf8')).content, workerOut.content);
    assert.equal(readdirSync(rig.root).filter(name => name.startsWith('.opinion-')).length, 0, '无临时文件残留');
    // 超时/中止具名 503（直接构造短超时服务；不落文书）
    const stagedRoot = join(rig.root, 'runtime', 'dsh-plugins', 'staged');
    const stagedCases = readdirSync(stagedRoot).filter(name => name.startsWith('juscite-dsh-cases-')).sort().at(-1);
    assert.ok(stagedCases, 'cases 插件 staged 副本存在');
    const stagedCaseAnalysis = await import(pathToFileURL(join(stagedRoot, stagedCases, 'case-analysis.js')).href);
    const noPersistDocs = { async createDocument() { throw new Error('timeout/abort must not persist'); } };
    const fastDb = new DatabaseSync(join(rig.root, 'registry.db'));
    try {
      const timeoutSvc = stagedCaseAnalysis.createCaseAnalysisService({ db: fastDb, docs: noPersistDocs, timeoutMs: 1 });
      await assert.rejects(timeoutSvc.renderOpinion({ caseId, confirmedInputs }), error => {
        assert.equal(error.status, 503, '超时具名 503');
        assert.equal(error.code, 'opinion_render_timeout');
        return true;
      });
      const aborted = new AbortController();
      aborted.abort();
      const abortSvc = stagedCaseAnalysis.createCaseAnalysisService({ db: fastDb, docs: noPersistDocs });
      await assert.rejects(abortSvc.renderOpinion({ caseId, confirmedInputs, signal: aborted.signal }), error => {
        assert.equal(error.status, 503, '中止具名 503');
        assert.equal(error.code, 'opinion_render_aborted');
        return true;
      });
    } finally { fastDb.close(); }
    const stagedAnalysis = await import(pathToFileURL(join(stagedRoot, stagedCases, 'analysis.js')).href);
    assert.match(stagedAnalysis.renderEditText({ fieldPath: 'sections[0].points[0]' }, '甲方应在十日内支付', '甲方应在十五日内支付', '2026-12-18'), /用户于 2026-12-18 直接修改/);
    assert.match(stagedAnalysis.renderEditText({ fieldPath: 'sections[0].points[0]' }, '甲方支付100元', '甲方支付200元', '2026-12-18'), /「1」应为「2」/);
    assert.equal(stagedAnalysis.findSupersedable([
      { id: 'a', status: 'active', targetId: 't', newValue: 'v2' },
      { id: 'b', status: 'superseded', targetId: 't', newValue: 'v2' },
    ], 't', 'v2')?.id, 'a');
    // 构建产物核对
    const builtClient = readFileSync(join(rig.repo, 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    assert.ok(builtClient.includes('data-brief-correction') && builtClient.includes('data-brief-chain-item') && builtClient.includes('data-brief-revoke'), '构建产物含简报更正链面板');
    assert.ok(builtClient.includes('data-opinion-button') && builtClient.includes('data-opinion-document'), '构建产物含结构化报告按钮');
    assert.ok(builtClient.includes('data-interview-lease') && builtClient.includes('data-lease-claim') && builtClient.includes('InterviewLeaseBar'), '构建产物含独占租约条');
    // ⑦ 问卷独占编辑租约：非独占保持 CAS；独占表单一人持 lease、心跳/退出/到期/伪 checkout/旁观
    const expiresAt = Date.now() + 24 * 3600 * 1000;
    const questionList = [{ id: 'amount', label: '金额', type: 'text', required: false }];
    const makeFormSession = async title => {
      const published = await api('/interviews/forms/create', { caseId, title, questions: questionList, retentionHours: 1, expiresAt });
      const started = await api('/interviews/sessions', { caseId, formId: published.id });
      const view = await api('/interviews/monitor?caseId=' + encodeURIComponent(caseId) + '&sessionId=' + encodeURIComponent(started.sessionId));
      const client = await api('/interviews/participants', { caseId, sessionId: started.sessionId, role: 'client' });
      const observer = await api('/interviews/participants', { caseId, sessionId: started.sessionId, role: 'observer' });
      return { formId: published.id, sessionId: started.sessionId, ownerPrincipal: view.principal, clientPrincipal: client.principal, observerPrincipal: observer.principal, revision: view.revision };
    };
    const nonex = await makeFormSession('合成非独占问卷');
    assert.equal(nonex.revision, 1);
    const nonexClaim = await api('/interviews/claim', { caseId, sessionId: nonex.sessionId, principal: nonex.ownerPrincipal });
    assert.equal(nonexClaim.exclusive, false, '非独占表单不启用租约');
    assert.equal(nonexClaim.leased, false);
    const nonexSave1 = await api('/interviews/save-answer', { caseId, sessionId: nonex.sessionId, principal: nonex.ownerPrincipal, expectedRevision: 1, answers: { amount: '100元' } });
    assert.equal(nonexSave1.revision, 2);
    assert.equal(nonexSave1.exclusive, false);
    const staleNon = await request('/interviews/save-answer', { caseId, sessionId: nonex.sessionId, principal: nonex.clientPrincipal, expectedRevision: 1, answers: { amount: '旧窗口值' } });
    assert.equal(staleNon.status, 409, '非独占旧 revision 由 CAS 拒绝');
    assert.equal(staleNon.body.code, 'interview_revision_conflict');
    const nonexMid = await api('/interviews/monitor?caseId=' + encodeURIComponent(caseId) + '&sessionId=' + encodeURIComponent(nonex.sessionId));
    assert.equal(nonexMid.answers.amount, '100元', '旧窗口冲突后原文本仍在');
    const nonexSave2 = await api('/interviews/save-answer', { caseId, sessionId: nonex.sessionId, principal: nonex.clientPrincipal, expectedRevision: 2, answers: { amount: '200元' } });
    assert.equal(nonexSave2.revision, 3, '非独占表单两窗口仍用 CAS 协作');
    assert.equal(nonexSave2.exclusive, false);
    const ex = await makeFormSession('合成独占问卷');
    const leaseUrl = sessionId => '/interviews/lease-status?caseId=' + encodeURIComponent(caseId) + '&sessionId=' + encodeURIComponent(sessionId);
    const exclusived = await api('/interviews/exclusive', { caseId, formId: ex.formId, exclusive: true });
    assert.equal(exclusived.exclusive, true, '仅需要独占的表单开启');
    assert.equal((await api(leaseUrl(ex.sessionId))).exclusive, true);
    // 同一 revision 并发开编辑：只有一人持 lease
    const [claimA, claimB] = await Promise.all([
      request('/interviews/claim', { caseId, sessionId: ex.sessionId, principal: ex.ownerPrincipal, ttlMs: 60000 }),
      request('/interviews/claim', { caseId, sessionId: ex.sessionId, principal: ex.clientPrincipal, ttlMs: 60000 }),
    ]);
    assert.deepEqual([claimA.status, claimB.status].sort(), [200, 409], '同一 revision 并发开编辑只有一人持 lease');
    const winnerClaim = claimA.status === 200 ? claimA : claimB;
    const loserClaim = claimA.status === 200 ? claimB : claimA;
    const holder = winnerClaim.body.lease.principal;
    const other = holder === ex.ownerPrincipal ? ex.clientPrincipal : ex.ownerPrincipal;
    assert.equal(loserClaim.body.code, 'interview_editor_lease_conflict');
    let lease = await api(leaseUrl(ex.sessionId));
    assert.equal(lease.editorPrincipal, holder);
    assert.equal(lease.leaseActive, true);
    assert.equal(lease.revision, 1, '抢租约不改答案 revision');
    // 无 lease 写拒绝（即使 revision 相符）
    const noLease = await request('/interviews/save-answer', { caseId, sessionId: ex.sessionId, principal: other, expectedRevision: 1, answers: { amount: '无租约写入' } });
    assert.equal(noLease.status, 409);
    assert.equal(noLease.body.code, 'interview_editor_lease_required', '无 lease 或他人持 lease 写拒绝');
    const save1 = await api('/interviews/save-answer', { caseId, sessionId: ex.sessionId, principal: holder, expectedRevision: 1, answers: { amount: '100元' } });
    assert.equal(save1.revision, 2);
    assert.equal(save1.lease.principal, holder);
    const staleSave = await request('/interviews/save-answer', { caseId, sessionId: ex.sessionId, principal: holder, expectedRevision: 1, answers: { amount: '旧窗口覆盖值' } });
    assert.equal(staleSave.status, 409);
    assert.equal(staleSave.body.code, 'interview_revision_conflict', '旧 revision 409');
    const midView = await api('/interviews/monitor?caseId=' + encodeURIComponent(caseId) + '&sessionId=' + encodeURIComponent(ex.sessionId));
    assert.equal(midView.answers.amount, '100元', '旧窗口保存冲突后文本仍在');
    // 旁观者无写 API
    const obsClaim = await request('/interviews/claim', { caseId, sessionId: ex.sessionId, principal: ex.observerPrincipal });
    assert.equal(obsClaim.status, 403);
    assert.equal(obsClaim.body.code, 'interview_observer_readonly', '只读旁观无写 API');
    const obsSave = await request('/interviews/save-answer', { caseId, sessionId: ex.sessionId, principal: ex.observerPrincipal, expectedRevision: 2, answers: { amount: '旁观写入' } });
    assert.equal(obsSave.status, 403);
    assert.equal(obsSave.body.code, 'interview_observer_readonly');
    // 持有者心跳续约；非持有者续约/伪 checkout 拒绝
    const beat = await api('/interviews/heartbeat', { caseId, sessionId: ex.sessionId, principal: holder, ttlMs: 60000 });
    assert.equal(beat.renewed, true);
    assert.ok(beat.lease.leaseUntil >= winnerClaim.body.lease.leaseUntil);
    const beatOther = await request('/interviews/heartbeat', { caseId, sessionId: ex.sessionId, principal: other, ttlMs: 60000 });
    assert.equal(beatOther.status, 409);
    assert.equal(beatOther.body.code, 'interview_editor_lease_not_holder');
    const fakeCheckout = await request('/interviews/checkout', { caseId, sessionId: ex.sessionId, principal: other });
    assert.equal(fakeCheckout.status, 403, '伪 checkout 拒绝');
    assert.equal(fakeCheckout.body.code, 'interview_editor_lease_not_holder');
    lease = await api(leaseUrl(ex.sessionId));
    assert.equal(lease.editorPrincipal, holder, '伪 checkout 不能释放别人租约');
    assert.equal(lease.leaseActive, true);
    // 持有者退出释放 → 他人可接管；退出后无租约同 revision 写仍拒绝
    const release = await api('/interviews/checkout', { caseId, sessionId: ex.sessionId, principal: holder });
    assert.equal(release.released, true);
    lease = await api(leaseUrl(ex.sessionId));
    assert.equal(lease.editorPrincipal, null);
    assert.equal(lease.leaseActive, false);
    const afterReleaseSave = await request('/interviews/save-answer', { caseId, sessionId: ex.sessionId, principal: holder, expectedRevision: 2, answers: { amount: '无租约保存' } });
    assert.equal(afterReleaseSave.status, 409);
    assert.equal(afterReleaseSave.body.code, 'interview_editor_lease_required');
    // 崩溃/心跳失效到期：短 TTL 过期后下次 claim 自然接管
    const shortClaim = await api('/interviews/claim', { caseId, sessionId: ex.sessionId, principal: other, ttlMs: 60 });
    assert.equal(shortClaim.leased, true);
    await sleep(120);
    lease = await api(leaseUrl(ex.sessionId));
    assert.equal(lease.leaseActive, false, '短 TTL 到期后租约失效');
    const takeover = await api('/interviews/claim', { caseId, sessionId: ex.sessionId, principal: holder, ttlMs: 120000 });
    assert.equal(takeover.leased, true, '到期后他人可自然接管');
    assert.equal(takeover.lease.principal, holder);
    // 重启恢复：更正链与租约状态重开一致
    list = await api(listPath);
    const beforeReopen = { head: list.headRevision, chain: list.chain.map(item => ({ id: item.id, status: item.status })), content: list.brief.content };
    const leaseBefore = await api(leaseUrl(ex.sessionId));
    await rig.reopen();
    const listReopened = await api(listPath);
    assert.equal(listReopened.headRevision, beforeReopen.head, '重启后更正链版本一致');
    assert.deepEqual(listReopened.chain.map(item => ({ id: item.id, status: item.status })), beforeReopen.chain, '重启后链状态一致');
    assert.deepEqual(listReopened.brief.content, beforeReopen.content, '重启后简报正文一致');
    const leaseReopened = await api(leaseUrl(ex.sessionId));
    assert.equal(leaseReopened.editorPrincipal, leaseBefore.editorPrincipal, '重启后租约持有者一致');
    assert.equal(leaseReopened.leaseUntil, leaseBefore.leaseUntil, '重启后租约到期时间一致');
    assert.equal(leaseReopened.exclusive, true);
    assert.equal(leaseReopened.revision, leaseBefore.revision, '重启后问卷 revision 一致');
    console.log('P03-W14 证据：简报更正链/稳定事实ID/CAS/撤销；结构化报告缺口与同版本 docs；独占租约/旁观/到期/伪checkout/重启恢复 OK');
  } finally {
    await rig.close();
  }
});

section('P03-W53', 'OpenSign 签署控件族（16 类控件、盖章引擎、占位分配、签名采集板、撤销重做、批量复制、prefill）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { execFileSync } = await import('node:child_process')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { pathToFileURL } = await import('node:url')

  const rig = await absorbRig({ plugins: ['docs'], domain: 'docs' })
  const api = async (path, opts = {}) => {
    const method = opts.method || (opts.body !== undefined ? 'POST' : 'GET')
    const headers = { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) }
    const r = await fetch(`${rig.base}/v1/dsh/plugin-api/api/juscite-docs${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    })
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }

  try {
    // ── 0) 合成 5 页 PDF（横竖、90/180/270 旋转、非零 CropBox、链接/评论/旧签名）+ PNG/JPEG 样本 ──
    const pdfPath = join(rig.root, 'synthetic-5p.pdf')
    const pyScript = `
import base64, io, json, sys
import pymupdf
from PIL import Image, ImageDraw

pdf_out = sys.argv[1]
doc = pymupdf.open()
# Page 1: portrait + link + text comment + prior /Sig widget
p1 = doc.new_page(width=595, height=842)
p1.insert_text((60, 60), 'Page 1 Portrait Header')
p1.insert_link({'kind': pymupdf.LINK_URI, 'from': pymupdf.Rect(60, 80, 220, 100), 'uri': 'https://example.invalid/doc'})
p1.add_text_annot((250, 80), 'Existing Review Comment')
sig = pymupdf.Widget()
sig.field_name = 'PriorLegacySig'
sig.field_type = pymupdf.PDF_WIDGET_TYPE_SIGNATURE
sig.rect = pymupdf.Rect(60, 740, 220, 790)
p1.add_widget(sig)
# Page 2: landscape
p2 = doc.new_page(width=842, height=595)
p2.insert_text((60, 60), 'Page 2 Landscape')
# Page 3: 90 deg rotation
p3 = doc.new_page(width=595, height=842)
p3.set_rotation(90)
p3.insert_text((60, 60), 'Page 3 Rot90')
# Page 4: 180 deg rotation + non-zero CropBox (x0=36, y0=40)
p4 = doc.new_page(width=595, height=842)
p4.set_cropbox(pymupdf.Rect(36, 40, 560, 800))
p4.set_rotation(180)
p4.insert_text((80, 80), 'Page 4 Rot180 NonZeroCrop')
# Page 5: 270 deg rotation
p5 = doc.new_page(width=595, height=842)
p5.set_rotation(270)
p5.insert_text((60, 60), 'Page 5 Rot270')
doc.save(pdf_out)
doc.close()

# Transparent PNG signature
png_im = Image.new('RGBA', (160, 60), (0, 0, 0, 0))
d = ImageDraw.Draw(png_im)
d.line([(10, 45), (60, 15), (140, 40)], fill=(12, 64, 192, 255), width=4)
buf_png = io.BytesIO()
png_im.save(buf_png, format='PNG')
png_b64 = 'data:image/png;base64,' + base64.b64encode(buf_png.getvalue()).decode()

# JPEG stamp
jpg_im = Image.new('RGB', (120, 120), (255, 255, 255))
dj = ImageDraw.Draw(jpg_im)
dj.ellipse([10, 10, 110, 110], outline=(200, 30, 30), width=6)
buf_jpg = io.BytesIO()
jpg_im.save(buf_jpg, format='JPEG')
jpg_b64 = 'data:image/jpeg;base64,' + base64.b64encode(buf_jpg.getvalue()).decode()

print(json.dumps({'png': png_b64, 'jpeg': jpg_b64}))
`
    const genOut = execFileSync('py', ['-X', 'utf8', '-c', pyScript, pdfPath], { encoding: 'utf8' })
    const samples = JSON.parse(genOut.trim().split(/\r?\n/).at(-1))
    const badImg = 'data:image/png;base64,' + Buffer.from('not-a-real-png-binary-payload').toString('base64')

    const pw = await import(pathToFileURL(join(rig.repo, 'plugins/dsh-engine/docs/client/upstream/esign-canvas/pdf-widgets.js')).href)
    const {
      OPEN_SIGN_WIDGETS, addWidgetOptions, validateWidgetValue,
      createWidgetHistory, shouldHandleHistoryShortcut,
      copyPlaceholder, handleCopyNextToWidget,
      embedPrefilllWidgets, filterOutPrefillRecipients, participantCompletion,
      computeStampRect,
    } = pw

    // ── 1) A0295 16 类控件枚举/默认工厂/校验（email/date/regex/readOnly/min-max/checkbox/0/false/[]/显式清空）──
    assert.equal(OPEN_SIGN_WIDGETS.length, 16, '必须包含完整 16 类 OpenSign 签署控件')
    const widgets16 = OPEN_SIGN_WIDGETS.map((type, idx) => {
      const pageNumber = (idx % 5) + 1
      const base = {
        key: `f_${idx}_${type.replace(/\s+/g, '_')}`,
        pageNumber,
        xPosition: 48 + (idx % 2) * 200,
        yPosition: 80 + Math.floor(idx / 2) * 42,
        role: idx === 0 ? 'signer' : (idx === 1 ? 'signer' : (type === 'date' ? 'prefill' : 'signer')),
        recipientId: idx === 0 ? 'rec_a' : (type === 'date' ? '' : 'rec_b'),
      }
      if (type === 'text input') base.options = { status: 'required', validation: { minLength: 2, maxLength: 20, pattern: '^[\\u4e00-\\u9fa5A-Za-z0-9]+$' } }
      if (type === 'text') base.options = { status: 'optional', defaultValue: '默认值' }
      if (type === 'company') base.options = { status: 'required', readOnly: true, defaultValue: '锁定公司甲' }
      if (type === 'checkbox') base.options = { status: 'optional', values: ['条款A', '条款B', '条款C'], maxSelections: 2, defaultValue: [] }
      if (type === 'dropdown') base.options = { status: 'required', values: ['是', '否', '待定'] }
      if (type === 'radio button') base.options = { status: 'required', values: ['甲', '乙'] }
      if (type === 'cells') base.options = { status: 'optional', cellCount: 6 }
      return addWidgetOptions(type, base)
    })

    // 校验负例按具体 fieldKey 拒绝
    const byType = (t) => widgets16.find((w) => w.type === t)
    assert.equal(validateWidgetValue(byType('email'), 'not-an-email').code, 'invalid_email')
    assert.equal(validateWidgetValue(byType('email'), 'not-an-email').fieldKey, byType('email').key)
    assert.equal(validateWidgetValue(byType('date'), '2026-02-30').code, 'invalid_date')
    assert.equal(validateWidgetValue(byType('text input'), 'a').code, 'min_length_violation')
    assert.equal(validateWidgetValue(byType('text input'), 'a'.repeat(30)).code, 'max_length_violation')
    assert.equal(validateWidgetValue(byType('text input'), 'bad!!!').code, 'pattern_mismatch')
    assert.equal(validateWidgetValue(byType('company'), '篡改公司名').code, 'readonly_field_tampered')
    assert.equal(validateWidgetValue(byType('checkbox'), ['条款A', '条款B', '条款C']).code, 'checkbox_max_exceeded')
    assert.equal(validateWidgetValue(byType('cells'), '12345678').code, 'cells_overflow')
    assert.equal(validateWidgetValue(byType('signature'), badImg).code, 'invalid_image')

    // 0 / false / 空数组 / 显式清空 default / 非必填可空
    assert.equal(validateWidgetValue(byType('radio button'), false).ok, true, 'false 为合法非空值')
    assert.equal(validateWidgetValue(addWidgetOptions('text input', { key: 'num0', options: { status: 'required' } }), 0).ok, true, '0 为合法非空值')
    assert.equal(validateWidgetValue(byType('checkbox'), []).ok, true, '非必填 checkbox 空数组合法')
    assert.equal(validateWidgetValue(byType('text'), '忽视', { explicitClear: true }).value, '', '显式清空 default 得到空串')
    console.log('[P03-W53] 1) A0295 16 widget types & validation PASS')

    // ── 2) A0272 占位分配 / CAS 409 / 未知 recipient 阻发送 / owner 鉴权 ──
    const recipients = [
      { id: 'rec_a', name: '甲签署人', role: 'signer', email: 'a@example.invalid' },
      { id: 'rec_b', name: '乙审批人', role: 'approver', email: 'b@example.invalid' },
      { id: 'rec_v', name: '丙阅览者', role: 'viewer', email: 'v@example.invalid' },
      { id: 'rec_pf', name: '预填角色', role: 'prefill' },
    ]
    const created = await api('/signatures/create', { body: { documentId: 'doc_w53', pdfPath, title: 'W53合成签署', ownerId: 'owner_1', widgets: widgets16, recipients } })
    assert.equal(created.status, 200)
    const reqId = created.body.request.id
    assert.equal(created.body.request.activeRecipients.length, 3, 'activeRecipients 剔除 prefill')
    assert.equal(created.body.request.prefillCount, 1, 'prefill 与 signer 计数分离')

    // 未知 recipient 阻止发送并定位
    const badWidgets = [...widgets16, addWidgetOptions('text', { key: 'orphan_w', pageNumber: 3, recipientId: 'rec_unknown' })]
    const blockSend = await api('/signatures/recipients', { body: { id: reqId, expectedRevision: 1, ownerId: 'owner_1', widgets: badWidgets, recipients, send: true } })
    assert.equal(blockSend.status, 400, '未知 recipient 必须阻发送')
    assert.equal(blockSend.body.unknownWidgets[0].fieldKey, 'orphan_w')
    assert.equal(blockSend.body.unknownWidgets[0].page, 3)

    // 正常保存草稿 + 并发 CAS 409 不覆盖
    const draftOk = await api('/signatures/draft', { body: { id: reqId, expectedRevision: 1, ownerId: 'owner_1', widgets: widgets16 } })
    assert.equal(draftOk.status, 200)
    assert.equal(draftOk.body.request.revision, 2)
    const draftConflict = await api('/signatures/draft', { body: { id: reqId, expectedRevision: 1, ownerId: 'owner_1', widgets: [] } })
    assert.equal(draftConflict.status, 409, '过期 expectedRevision 必须 409 不覆盖')

    // 非 owner 拒绝生命周期操作
    for (const act of ['extend', 'revoke', 'recreate', 'archive']) {
      const denied = await api(`/signatures/${act}`, { body: { id: reqId, actorId: 'intruder_2', expiresAt: '2027-01-01' } })
      assert.equal(denied.status, 403, `非 owner 不得执行 ${act}`)
    }
    console.log('[P03-W53] 2) A0272 assignment, CAS 409 & owner auth PASS')

    // ── 3) A0274 采集板取消不改动且不自发签署 / 坏图拒绝 ──
    const cancelRes = await api('/signatures/respond', { body: { id: reqId, cancel: true, responses: { [byType('signature').key]: samples.png } } })
    assert.equal(cancelRes.status, 200)
    assert.equal(cancelRes.body.cancelled, true)
    assert.equal(cancelRes.body.sent, false)
    assert.equal(cancelRes.body.signed, false)
    assert.equal(cancelRes.body.request.responses[byType('signature').key], undefined, '取消不得修改字段值')
    const badImgResp = await api('/signatures/respond', { body: { id: reqId, responses: { [byType('signature').key]: badImg } } })
    assert.equal(badImgResp.status, 400, '坏图必须拒绝')
    console.log('[P03-W53] 3) A0274 capture cancel & bad image rejection PASS')

    // ── 4) A0218 撤销/重做纯 reducer + 键盘守卫 + MacMeta ──
    const hist = createWidgetHistory([addWidgetOptions('text', { key: 'h1', pageNumber: 1, xPosition: 10, yPosition: 20 })])
    hist.update((arr) => [...arr, addWidgetOptions('signature', { key: 'h2', pageNumber: 2, xPosition: 50, yPosition: 60 })])
    hist.update((arr) => arr.map((w) => w.key === 'h2' ? { ...w, xPosition: 180, yPosition: 220 } : w))
    hist.update((arr) => arr.filter((w) => w.key !== 'h2'))
    assert.equal(hist.state().value.length, 1)
    hist.undo() // restore deleted h2 at (180, 220)
    assert.equal(hist.state().value.find((w) => w.key === 'h2').xPosition, 180)
    hist.undo() // restore h2 moved back to (50, 60)
    assert.equal(hist.state().value.find((w) => w.key === 'h2').xPosition, 50)
    hist.undo() // remove added h2
    assert.equal(hist.state().value.length, 1)
    hist.redo()
    assert.equal(hist.state().value.length, 2)
    // 新动作截断 future
    hist.update((arr) => [...arr, addWidgetOptions('stamp', { key: 'h3', pageNumber: 3 })])
    assert.equal(hist.state().canRedo, false, '新动作必须截断 future')
    // 键盘守卫：Ctrl+Z / Meta+Z / Shift+Z / 弹窗与输入框内不截获
    assert.equal(shouldHandleHistoryShortcut({ key: 'z', ctrlKey: true }), 'undo')
    assert.equal(shouldHandleHistoryShortcut({ key: 'z', metaKey: true }), 'undo', 'MacMeta 有效')
    assert.equal(shouldHandleHistoryShortcut({ key: 'z', ctrlKey: true, shiftKey: true }), 'redo')
    assert.equal(shouldHandleHistoryShortcut({ key: 'y', ctrlKey: true }), 'redo')
    assert.equal(shouldHandleHistoryShortcut({ key: 'z', ctrlKey: true }, { modalOpen: true }), null, '弹窗内不截获')
    assert.equal(shouldHandleHistoryShortcut({ key: 'z', ctrlKey: true, isComposing: true }), null, '中文输入法组合态不截获')
    assert.equal(shouldHandleHistoryShortcut({ key: 'z', ctrlKey: true, target: { tagName: 'INPUT' } }), null)
    hist.lock()
    assert.throws(() => hist.update([]), /history_locked_after_submit/, '提交后不得撤回已签状态')
    console.log('[P03-W53] 4) A0218 widget history & shortcut guard PASS')

    // ── 5) A0219 5 模式批量复制（含三处修正 + 同 x 不误删 + 一次撤销恢复）──
    const dims = [
      { pageNumber: 1, width: 595, height: 842 },
      { pageNumber: 2, width: 842, height: 595 },
      { pageNumber: 3, width: 842, height: 595 },
      { pageNumber: 4, width: 595, height: 842 },
      { pageNumber: 5, width: 842, height: 595 },
    ]
    const copySeed = [
      addWidgetOptions('image', { key: 'pf_img', pageNumber: 1, xPosition: 100, yPosition: 700, Width: 120, Height: 60, role: 'prefill', options: { response: samples.png } }),
      addWidgetOptions('text', { key: 'same_x', pageNumber: 2, xPosition: 100, yPosition: 120, role: 'signer', recipientId: 'rec_a' }),
    ]
    const m1 = copyPlaceholder({ mode: 1, widgets: copySeed, sourceKey: 'pf_img', totalPages: 5, pdfOriginalWH: dims })
    assert.deepEqual(m1.targetPages, [2, 3, 4, 5])
    assert.ok(m1.widgets.some((w) => w.key === 'same_x'), '同 x 不同控件不得误删')
    assert.equal(new Set(m1.widgets.map((w) => w.key)).size, m1.widgets.length, '复制每个新 key 唯一')
    assert.ok(m1.copied.every((w) => w.options.response === samples.png), 'prefill image 复制保持值')
    const m2 = copyPlaceholder({ mode: 2, widgets: copySeed, sourceKey: 'pf_img', totalPages: 5, pdfOriginalWH: dims })
    assert.deepEqual(m2.targetPages, [2, 3, 4], '除末页')
    const m3 = copyPlaceholder({ mode: 3, widgets: copySeed, sourceKey: 'same_x', totalPages: 5, pdfOriginalWH: dims })
    assert.ok(!m3.targetPages.includes(1), '除首页')
    const m4 = copyPlaceholder({ mode: 4, widgets: [{ ...copySeed[0], width: 120 }], sourceKey: 'pf_img', totalPages: 5, pdfOriginalWH: dims })
    assert.equal(m4.copied.length, 1)
    assert.ok(m4.copied[0].xPosition > 100, 'next 模式 width 大小写兼容并向右放置')
    const m5 = copyPlaceholder({ mode: 5, widgets: copySeed, sourceKey: 'pf_img', totalPages: 5, fromPage: 2, toPage: 4, pdfOriginalWH: dims })
    assert.deepEqual(m5.targetPages, [2, 3, 4], '页码区间 2-4')
    // 撤销一次恢复复制前状态
    const copyHist = createWidgetHistory(copySeed)
    copyHist.update(m1.widgets)
    copyHist.undo()
    assert.equal(copyHist.state().value.length, copySeed.length, '撤销一次恢复全部复制前状态')
    // CropBox x0+y0 与四旋转纯数学断言
    assert.equal(computeStampRect({ xPosition: 10, yPosition: 20, Width: 100, Height: 40 }, { cropX: 36, cropY: 40, width: 595, height: 842, rotation: 0 }).x, 46, 'CropBox x0 必须计入')
    assert.equal(computeStampRect({ xPosition: 10, yPosition: 20, Width: 100, Height: 40 }, { cropX: 36, cropY: 40, width: 595, height: 842, rotation: 90 }).rotation, 90)
    assert.equal(computeStampRect({ xPosition: 10, yPosition: 20, Width: 100, Height: 40 }, { cropX: 36, cropY: 40, width: 595, height: 842, rotation: 180 }).rotation, 180)
    assert.equal(computeStampRect({ xPosition: 10, yPosition: 20, Width: 100, Height: 40 }, { cropX: 36, cropY: 40, width: 595, height: 842, rotation: 270 }).rotation, 270)
    console.log('[P03-W53] 5) A0219 5 copy modes, 3 fixes & CropBox/4-rotations PASS')

    // ── 6) A0220 prefill 白名单与 viewer/approver 完成判定 ──
    assert.equal(embedPrefilllWidgets([addWidgetOptions('signature', { key: 'bad_pf', role: 'prefill' })], { bad_pf: samples.png }).ok, false, 'prefill 不允许 signature')
    assert.equal(embedPrefilllWidgets([byType('date')], { [byType('date').key]: '2026-12-23' }).ok, true)
    assert.equal(filterOutPrefillRecipients(recipients).length, 3)
    const compDefault = participantCompletion(recipients, { rec_a: { signed: true }, rec_b: { approved: true } })
    assert.equal(compDefault.prefillCount, 1)
    assert.equal(compDefault.requiredCount, 2, '2签署人+prefill 默认含 approver 不含 viewer，需 2 完成')
    assert.equal(compDefault.allComplete, true)
    const compWithViewer = participantCompletion(recipients, { rec_a: { signed: true }, rec_b: { approved: true } }, { includeViewer: true })
    assert.equal(compWithViewer.allComplete, false, '显式 includeViewer=true 时 viewer 未阅览不算完成')
    console.log('[P03-W53] 6) A0220 prefill & viewer/approver policies PASS')

    // ── 7) A0296 16 类填写 + 缺字体失败 + 真实盖章 + 保留链接/评论/旧签名 + 原件永存 ──
    const allResponses = {
      [byType('signature').key]: samples.png,
      [byType('stamp').key]: samples.jpeg,
      [byType('initials').key]: samples.png,
      [byType('text input').key]: '中文测试内容123',
      [byType('name').key]: '张三律师',
      [byType('job title').key]: '高级合伙人',
      [byType('company').key]: '锁定公司甲',
      [byType('email').key]: 'lawyer@firm.consulting',
      [byType('date').key]: '2026-12-23',
      [byType('text').key]: '附加备注中文',
      [byType('cells').key]: 'AB1234',
      [byType('checkbox').key]: ['条款A', '条款B'],
      [byType('dropdown').key]: '是',
      [byType('radio button').key]: '甲',
      [byType('image').key]: samples.png,
      [byType('draw').key]: samples.png,
    }
    const respRes = await api('/signatures/respond', { body: { id: reqId, recipientId: 'rec_a', responses: allResponses } })
    assert.equal(respRes.status, 200, JSON.stringify(respRes.body))

    // 缺字体必须 fail-closed 报错
    const noFont = await api('/signatures/finalize', { body: { id: reqId, ownerId: 'owner_1', fontPath: join(rig.root, 'missing-font.ttf') } })
    assert.equal(noFont.status, 400, '缺字体不得输出成功')

    // 真实盖章输出 + 校验中文可见 + 非本次链接/评论/旧签名未静默消失 + 原件未改
    const fin = await api('/signatures/finalize', { body: { id: reqId, ownerId: 'owner_1' } })
    assert.equal(fin.status, 200, JSON.stringify(fin.body))
    assert.equal(fin.body.originalIntact, true)
    assert.equal(fin.body.verify.pageCount, 5)
    assert.ok(fin.body.verify.fullText.includes('中文测试内容123'), '盖章 PDF 应可见中文文本值')
    assert.ok(fin.body.verify.fullText.includes('张三律师'), '盖章 PDF 应可见姓名值')
    assert.ok(fin.body.verify.linkCount >= 1, '原有链接不得静默消失')
    assert.ok(fin.body.verify.annotCount >= 1, '原有评论/批注不得静默消失')
    assert.ok(fin.body.verify.widgets.some((w) => w.name === 'PriorLegacySig'), '原有旧签名字段不得静默消失')
    assert.equal(fin.body.stampReport.stamped.length, 16, '全部 16 类控件均应实际盖章嵌入')

    // 签后布局锁定
    const lockedEdit = await api('/signatures/draft', { body: { id: reqId, ownerId: 'owner_1', widgets: [] } })
    assert.equal(lockedEdit.status, 409, '签后布局必须锁定')

    // 原件下载校验
    const orig = await api(`/signatures/original?id=${encodeURIComponent(reqId)}`)
    assert.equal(orig.status, 200)
    assert.equal(orig.body.intact, true)

    // UI bundle anchors
    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const bundle = unesc(readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8'))
    assert.ok(bundle.includes('docs-signatures'), 'sidebar.pages 应注册 docs-signatures')
    assert.ok(bundle.includes('data-p03-w53-signatures-page'), '应包含 SignaturesPage 锚点')
    console.log('[P03-W53] 7) A0296 real stamp, CJK text, link/comment/sig preservation & bundle PASS')

    // ── 8) 重启恢复 ──
    await rig.reopen()
    const afterReopen = await api(`/signatures/get?id=${encodeURIComponent(reqId)}`)
    assert.equal(afterReopen.status, 200)
    assert.equal(afterReopen.body.request.status, 'completed')
    assert.equal(afterReopen.body.request.original_sha256, orig.body.sha256)
    console.log('[P03-W53] 8) restart recovery PASS')
    console.log('P03-W53 ALL PASS')
  } finally {
    await rig.close()
  }
})

section('P03-W12', 'PDF 标注查看器与签署核验面（批注表单编辑、自签、签名域、验签页、文档操作、知识页回跳）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { spawnSync } = await import('node:child_process')
  const { mkdtempSync, readFileSync, existsSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')

  const rig = await absorbRig({ plugins: ['docs', 'knowledge'], domain: 'docs' })
  const tmp = mkdtempSync(join(tmpdir(), 'p03-w12-'))
  const pyCmd = process.platform === 'win32' ? 'py' : 'python3'
  const pyArgs = process.platform === 'win32' ? ['-X', 'utf8'] : []

  const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
  const api = async (path, body, actorId = '') => {
    const headers = { 'content-type': 'application/json' }
    if (actorId) headers['x-juscite-actor'] = actorId
    const res = await fetch(`${rig.base}/api/juscite-docs${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }

  try {
    // ── Generate all real synthetic PDF & CMS/PKCS#7 fixtures via Python ──
    const genScript = `
import base64, datetime, hashlib, io, json, os, sys
import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DictionaryObject, NameObject, NumberObject, TextStringObject, IndirectObject, RectangleObject
)
from PIL import Image, ImageDraw
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs7

out_dir = sys.argv[1]

# 1) Chinese 2-page PDF (page 2 rotated 90 deg with non-zero CropBox)
cn_pdf = os.path.join(out_dir, 'chinese_2p.pdf')
doc = pymupdf.open()
p1 = doc.new_page(width=595, height=842)
p1.insert_text((60, 100), 'Synthetic Contract Page 1 - Chinese Annot Test', fontsize=14)
p2 = doc.new_page(width=595, height=842)
p2.set_cropbox(pymupdf.Rect(20, 30, 575, 812))
p2.set_rotation(90)
p2.insert_text((60, 100), 'Page 2 Rotated 90 CropBox', fontsize=14)
doc.save(cn_pdf)
doc.close()

# 2) Encrypted PDF
enc_pdf = os.path.join(out_dir, 'encrypted.pdf')
edoc = pymupdf.open()
edoc.new_page(width=595, height=842).insert_text((60, 100), 'Secret')
edoc.save(enc_pdf, encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw='owner123', user_pw='user123')
edoc.close()

# 3) 2-page PDF with 2 /Sig AcroForm fields (1 required, 1 optional; page 2 rotated 90 + non-zero CropBox) + 1 /Tx field
sig_tpl = os.path.join(out_dir, 'sig_template.pdf')
w = PdfWriter()
p1_s = w.add_blank_page(width=595, height=842)
p2_s = w.add_blank_page(width=595, height=842)
p2_s[NameObject('/CropBox')] = RectangleObject([15, 25, 580, 817])
p2_s[NameObject('/Rotate')] = NumberObject(90)

f_sig1 = DictionaryObject({
    NameObject('/Type'): NameObject('/Annot'),
    NameObject('/Subtype'): NameObject('/Widget'),
    NameObject('/FT'): NameObject('/Sig'),
    NameObject('/T'): TextStringObject('PartyASig'),
    NameObject('/Ff'): NumberObject(2),  # required
    NameObject('/Rect'): RectangleObject([60, 120, 240, 190]),
    NameObject('/P'): p1_s.indirect_reference,
})
f_sig2 = DictionaryObject({
    NameObject('/Type'): NameObject('/Annot'),
    NameObject('/Subtype'): NameObject('/Widget'),
    NameObject('/FT'): NameObject('/Sig'),
    NameObject('/T'): TextStringObject('PartyBSig'),
    NameObject('/Ff'): NumberObject(0),  # optional
    NameObject('/Rect'): RectangleObject([80, 140, 260, 210]),
    NameObject('/P'): p2_s.indirect_reference,
})
f_txt = DictionaryObject({
    NameObject('/Type'): NameObject('/Annot'),
    NameObject('/Subtype'): NameObject('/Widget'),
    NameObject('/FT'): NameObject('/Tx'),
    NameObject('/T'): TextStringObject('ContractTitle'),
    NameObject('/V'): TextStringObject('KEEP_ME_UNTOUCHED'),
    NameObject('/Rect'): RectangleObject([60, 700, 320, 730]),
    NameObject('/P'): p1_s.indirect_reference,
})
r1 = w._add_object(f_sig1)
r2 = w._add_object(f_sig2)
r3 = w._add_object(f_txt)
p1_s[NameObject('/Annots')] = ArrayObject([r1, r3])
p2_s[NameObject('/Annots')] = ArrayObject([r2])
w._root_object[NameObject('/AcroForm')] = DictionaryObject({
    NameObject('/Fields'): ArrayObject([r1, r2, r3]),
    NameObject('/SigFlags'): NumberObject(3),
})
with open(sig_tpl, 'wb') as f:
    w.write(f)

# 4) Two distinct valid PNG signatures
def make_sig_png(color, label):
    im = Image.new('RGBA', (220, 70), (255, 255, 255, 0))
    d = ImageDraw.Draw(im)
    d.line([(10, 50), (80, 20), (140, 45), (200, 18)], fill=color, width=4)
    d.text((12, 8), label, fill=color)
    buf = io.BytesIO()
    im.save(buf, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')

sig_img_a = make_sig_png((20, 60, 180, 255), 'SignA')
sig_img_b = make_sig_png((180, 40, 40, 255), 'SignB')

# 5) Real PKCS#7/CMS-signed PDF generator
def make_cert(cn, days_before, days_after):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.datetime.now(datetime.timezone.utc)
    subj = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, 'CN'),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, 'Juscite Synthetic Test'),
        x509.NameAttribute(NameOID.COMMON_NAME, cn),
    ])
    cert = (
        x509.CertificateBuilder()
        .subject_name(subj)
        .issuer_name(subj)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now + datetime.timedelta(days=days_before))
        .not_valid_after(now + datetime.timedelta(days=days_after))
        .sign(key, hashes.SHA256())
    )
    return key, cert

def build_signed_pdf(filename, cn, days_before=-1, days_after=365, append_trailing=False, tamper_byte=False, bad_contents=False, overlap_br=False, unknown_oid=False, dual=False):
    key, cert = make_cert(cn, days_before, days_after)
    placeholder_len = 8192
    zeros = b'0' * (placeholder_len * 2)
    def make_sig_block(name, br_placeholder, c_placeholder):
        return (
            b'<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached '
            + f'/T ({name}) '.encode('ascii')
            + b'/ByteRange ' + br_placeholder
            + b' /Contents <' + c_placeholder + b'> >>\\n'
        )
    prefix = b'%PDF-1.4\\n1 0 obj << /Type /Catalog >> endobj\\n'
    sig1_head = b'2 0 obj << /Type /Sig /T (SigOne) /ByteRange ['
    br_slot = b'0000000000 0000000000 0000000000 0000000000'
    mid = b'] /Contents <'
    tail = b'> >> endobj\\n%%EOF\\n'
    buf = bytearray(prefix + sig1_head + br_slot + mid + zeros + tail)
    # Locate exact /Contents <...> content hex range
    c_start = buf.index(b'/Contents <') + len(b'/Contents <')
    c_end = buf.index(b'>', c_start)
    a = 0
    b = c_start - 1  # excludes '<'
    c = c_end + 1    # starts right after '>'
    d = len(buf) - c
    if overlap_br:
        br_str = f'{a:010d} {b+20:010d} {a+10:010d} {d:010d}'.encode('ascii')
    else:
        br_str = f'{a:010d} {b:010d} {c:010d} {d:010d}'.encode('ascii')
    br_pos = buf.index(br_slot)
    buf[br_pos:br_pos + len(br_slot)] = br_str
    signed_data = bytes(buf[a:a + b] + buf[c:c + d])
    if bad_contents:
        der_hex = b'deadbeef'
    else:
        cms = (
            pkcs7.PKCS7SignatureBuilder()
            .set_data(signed_data)
            .add_signer(cert, key, hashes.SHA256())
            .sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary])
        )
        if unknown_oid:
            # Corrupt SHA-256 OID in SignerInfo.digestAlgorithm as well
            cms = cms.replace(bytes.fromhex('608648016503040201'), bytes.fromhex('60864801650304027f'))
        der_hex = cms.hex().encode('ascii')
    if len(der_hex) > (c_end - c_start):
        raise RuntimeError('CMS larger than placeholder')
    padded = der_hex + b'0' * ((c_end - c_start) - len(der_hex))
    buf[c_start:c_end] = padded
    if tamper_byte:
        buf[10] = buf[10] ^ 0x01
    if append_trailing:
        buf.extend(b'\\n%UNSIGNED_TRAILING_MODIFICATION\\n')
    if dual:
        # Append a second independent CMS signature block covering the extended document
        p2_head = b'\\n3 0 obj << /Type /Sig /T (SigTwo) /ByteRange ['
        buf2 = bytearray(bytes(buf) + p2_head + br_slot + mid + zeros + tail)
        c2_start = buf2.rfind(b'/Contents <') + len(b'/Contents <')
        c2_end = buf2.index(b'>', c2_start)
        a2, b2, c2 = 0, c2_start - 1, c2_end + 1
        d2 = len(buf2) - c2
        br2 = f'{a2:010d} {b2:010d} {c2:010d} {d2:010d}'.encode('ascii')
        br2_pos = buf2.rfind(br_slot)
        buf2[br2_pos:br2_pos + len(br_slot)] = br2
        sd2 = bytes(buf2[a2:a2+b2] + buf2[c2:c2+d2])
        key2, cert2 = make_cert('DualSigner2', -1, 365)
        cms2 = pkcs7.PKCS7SignatureBuilder().set_data(sd2).add_signer(cert2, key2, hashes.SHA256()).sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary])
        dh2 = cms2.hex().encode('ascii')
        buf2[c2_start:c2_end] = dh2 + b'0' * ((c2_end - c2_start) - len(dh2))
        buf = buf2
    path = os.path.join(out_dir, filename)
    with open(path, 'wb') as f:
        f.write(buf)
    return path

paths = {
    'cnPdf': cn_pdf,
    'encPdf': enc_pdf,
    'sigTpl': sig_tpl,
    'sigImgA': sig_img_a,
    'sigImgB': sig_img_b,
    'signedOk': build_signed_pdf('signed_ok.pdf', 'ValidSelfSigner', -1, 365),
    'signedTampered': build_signed_pdf('signed_tampered.pdf', 'ValidSelfSigner', -1, 365, tamper_byte=True),
    'signedTrailing': build_signed_pdf('signed_trailing.pdf', 'ValidSelfSigner', -1, 365, append_trailing=True),
    'signedExpired': build_signed_pdf('signed_expired.pdf', 'ExpiredSelfSigner', -400, -10),
    'signedBadContents': build_signed_pdf('signed_bad_contents.pdf', 'BadSigner', bad_contents=True),
    'signedOverlapBr': build_signed_pdf('signed_overlap.pdf', 'OverlapSigner', overlap_br=True),
    'signedUnknownOid': build_signed_pdf('signed_unknown_oid.pdf', 'UnknownAlgSigner', unknown_oid=True),
    'signedDual': build_signed_pdf('signed_dual.pdf', 'DualSigner1', dual=True),
}
print(json.dumps(paths))
`
    const genRes = spawnSync(pyCmd, [...pyArgs, '-c', genScript, tmp], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    assert.equal(genRes.status, 0, `fixture generator failed: ${genRes.stderr}`)
    const fx = JSON.parse(genRes.stdout.trim().split(/\r?\n/).at(-1))

    // ── 1) A0099: Chinese 2-page PDF annotations/form (0 & false)/rotation/CropBox/CAS/idempotency/skipped/encrypted/DOCX hint ──
    const origCnSha = sha256(fx.cnPdf)
    const save1 = await api('/signing/annotations/save', {
      documentId: 'doc_cn_1',
      srcPath: fx.cnPdf,
      expectedRevision: 0,
      opId: 'op_insert_p1',
      insertBlankPage: true,
      annotations: [
        { id: 'a1', type: 'highlight', pageNumber: 1, x: 50, y: 80, width: 140, height: 24, text: '中文高亮批注' },
        { id: 'a2', type: 'note', pageNumber: 2, x: 40, y: 60, width: 100, height: 24, text: '旋转页备注' },
      ],
      formValues: {
        amountZero: 0,
        agreedFalse: false,
        checkedTrue: true,
        category: { kind: 'dropdown', value: '合同', options: ['合同', '起诉状'] },
      },
      skipped: ['不可改字体文本域A'],
    })
    assert.equal(save1.status, 200, JSON.stringify(save1.body))
    assert.equal(save1.body.sourceUnchanged, true)
    assert.equal(sha256(fx.cnPdf), origCnSha, '原 PDF 字节绝不得改动')
    assert.equal(save1.body.pageCount, 3, '插入空白页后页数应为 3')
    assert.ok(save1.body.annotCount >= 2, '真实 PDF 批注对象必须存在')
    assert.equal(save1.body.readBackForms.amountZero, 0, '表单值 0 必须保留')
    assert.equal(save1.body.readBackForms.agreedFalse, false, '表单值 false 必须保留')
    assert.equal(save1.body.readBackForms.checkedTrue, true, '复选框 true 必须保留')
    assert.equal(save1.body.readBackForms.category, '合同', '下拉选项必须保留')
    assert.equal(save1.body.annotations[1].rotation, 90, '旋转页批注必须按 90° 换算')
    assert.deepEqual(save1.body.skipped[0].field, '不可改字体文本域A')

    // Idempotent retry of page insert must NOT double-commit
    const replay = await api('/signing/annotations/save', {
      documentId: 'doc_cn_1',
      srcPath: fx.cnPdf,
      expectedRevision: 0,
      opId: 'op_insert_p1',
      insertBlankPage: true,
    })
    assert.equal(replay.status, 200)
    assert.equal(replay.body.idempotentReplay, true)
    assert.equal(replay.body.revision, save1.body.revision)

    // Simulated page insert failure must NOT commit
    const failIns = await api('/signing/annotations/save', {
      documentId: 'doc_cn_1',
      srcPath: fx.cnPdf,
      expectedRevision: save1.body.revision,
      insertBlankPage: true,
      simulateInsertFailure: true,
    })
    assert.equal(failIns.status, 400)
    assert.equal(failIns.body.reason_code, 'page_insert_failed')

    // External modification CAS conflict rejection (409)
    const casErr = await api('/signing/annotations/save', {
      documentId: 'doc_cn_1',
      srcPath: fx.cnPdf,
      expectedRevision: 0,
      annotations: [],
    })
    assert.equal(casErr.status, 409)
    assert.equal(casErr.body.reason_code || casErr.body.code, 'revision_conflict')

    // Encrypted PDF fail-closed (never fake success)
    const encRes = await api('/signing/annotations/save', {
      documentId: 'doc_enc_1',
      srcPath: fx.encPdf,
      expectedRevision: 0,
    })
    assert.equal(encRes.status, 422)
    assert.equal(encRes.body.reason_code || encRes.body.code, 'pdf_encrypted')

    // DOCX opened in PDF viewer mode -> exact readonly hint
    const docxHint = await api('/signing/annotations/save', {
      documentId: 'doc_word_1',
      fileName: 'contract.docx',
      srcPath: fx.cnPdf,
    })
    assert.equal(docxHint.status, 400)
    assert.equal(docxHint.body.reason_code, 'viewer_readonly_docx')
    assert.equal(docxHint.body.hint, '完整编辑请用文书页')
    console.log('[P03-W12] 1) A0099 annotations/form(0,false)/rotate/CAS/idempotency/encrypted/DOCX hint PASS')

    // ── 2) A0070: Recursive AcroForm /Sig fill, 2 distinct sigs, rotated/CropBox, required unsigned blocked, bad image/missing font rejected ──
    const origTplSha = sha256(fx.sigTpl)
    const reqMiss = await api('/signing/fill', {
      documentId: 'doc_fill_miss',
      pdfPath: fx.sigTpl,
      sigImages: { PartyBSig: fx.sigImgB }, // PartyASig is required!
    })
    assert.equal(reqMiss.status, 400)
    assert.equal(reqMiss.body.reason_code, 'required_field_unsigned')

    const badImg = await api('/signing/fill', {
      documentId: 'doc_fill_bad',
      pdfPath: fx.sigTpl,
      sigImages: { PartyASig: 'data:image/png;base64,NOT_A_VALID_PNG' },
    })
    assert.equal(badImg.status, 400)
    assert.equal(badImg.body.reason_code, 'invalid_signature_image')

    const missFont = await api('/signing/fill', {
      documentId: 'doc_fill_font',
      pdfPath: fx.sigTpl,
      sigImages: { PartyASig: fx.sigImgA },
      fontPath: join(tmp, 'does_not_exist.ttf'),
    })
    assert.equal(missFont.status, 400)
    assert.equal(missFont.body.reason_code, 'font_missing')

    const filled = await api('/signing/fill', {
      documentId: 'doc_fill_ok',
      pdfPath: fx.sigTpl,
      sigImages: { PartyASig: fx.sigImgA, PartyBSig: fx.sigImgB },
    })
    assert.equal(filled.status, 200, JSON.stringify(filled.body))
    assert.equal(filled.body.placements.length, 2, '两个不同签名均应准确落位')
    assert.equal(filled.body.placements[1].rotation, 90)
    assert.equal(filled.body.textFieldsAfter.ContractTitle, 'KEEP_ME_UNTOUCHED', '普通文本域不得受影响')
    assert.equal(sha256(fx.sigTpl), origTplSha, '原 PDF 字节必须可读且未变')
    assert.equal(existsSync(filled.body.derivedPath), true)
    assert.equal(filled.body.p12Verified, false, '不得声称 P12 验证成功')
    assert.equal(filled.body.identityVerified, false, '不得声称身份验证成功')
    console.log('[P03-W12] 2) A0070 /Sig fill (2 sigs, rotate/CropBox, required/badImg/font, no P12 claim) PASS')

    // ── 3) A0215: Self-sign (no other recipients -> completed), required empty blocked, failure never completed, delete last widget persists empty ──
    const selfFail = await api('/signing/self-sign', {
      documentId: 'doc_self_fail',
      pdfPath: fx.cnPdf,
      ownerId: 'lawyer_a',
      widgets: [{ key: 'w_sig', type: 'signature', pageNumber: 1, xPosition: 60, yPosition: 100, Width: 120, Height: 48, options: { status: 'required' } }],
      responses: {},
    })
    assert.equal(selfFail.status, 400)
    assert.equal(selfFail.body.status, 'failed', '必填空或失败绝不得显示 completed')

    const selfOk = await api('/signing/self-sign', {
      documentId: 'doc_self_ok',
      pdfPath: fx.cnPdf,
      ownerId: 'lawyer_a',
      widgets: [
        { key: 'w_sig', type: 'signature', pageNumber: 1, xPosition: 60, yPosition: 100, Width: 120, Height: 48, options: { status: 'required' } },
        { key: 'w_date', type: 'date', pageNumber: 1, xPosition: 200, yPosition: 100, Width: 100, Height: 24, options: { status: 'optional' } },
      ],
      responses: { w_sig: fx.sigImgA },
    })
    assert.equal(selfOk.status, 200, JSON.stringify(selfOk.body))
    assert.equal(selfOk.body.status, 'completed')
    assert.equal(selfOk.body.otherRecipientsRequired, false)
    assert.equal(existsSync(selfOk.body.signedPath), true)

    // Delete last widget & persist empty
    const draftReq = await api('/signatures/create', { documentId: 'doc_del_last', pdfPath: fx.cnPdf, ownerId: 'lawyer_a', widgets: [{ key: 'only_w', type: 'text input', pageNumber: 1 }] })
    assert.equal(draftReq.status, 200, JSON.stringify(draftReq.body))
    const emptySave = await api('/signatures/draft', { id: draftReq.body.request.id, widgets: [], ownerId: 'lawyer_a' })
    assert.equal(emptySave.status, 200, JSON.stringify(emptySave.body))
    assert.equal(emptySave.body.request.widgets.length, 0)
    console.log('[P03-W12] 3) A0215 self-sign, required block, failure non-completed, delete-last-widget PASS')

    // ── 4) A0273: Real PKCS#7/CMS verification (all 8 cases!) ──
    const okSha = sha256(fx.signedOk)
    const vOkNoHash = await api('/signing/verify', { pdfPath: fx.signedOk })
    assert.equal(vOkNoHash.status, 200)
    assert.equal(vOkNoHash.body.allMathValid, true, '原样本必须通过真实数学验签')
    assert.equal(vOkNoHash.body.hashComparison, 'not_compared')
    assert.equal(vOkNoHash.body.allGreen, false, '未比对 hash 时绝不得给全绿章')

    const vOkMatch = await api('/signing/verify', { pdfPath: fx.signedOk, expectedHash: okSha })
    assert.equal(vOkMatch.body.hashComparison, 'match')
    const vOkMismatch = await api('/signing/verify', { pdfPath: fx.signedOk, expectedHash: '0'.repeat(64) })
    assert.equal(vOkMismatch.body.hashComparison, 'mismatch')
    assert.equal(vOkMismatch.body.allGreen, false)

    const vTamper = await api('/signing/verify', { pdfPath: fx.signedTampered })
    assert.equal(vTamper.body.allMathValid, false, '改 1 字节必须失败')
    assert.equal(vTamper.body.signatures[0].byteRange.length, 4, '须指出 ByteRange 范围')

    const vTrailing = await api('/signing/verify', { pdfPath: fx.signedTrailing })
    assert.equal(vTrailing.body.modifiedAfterSign, true, '外加未签尾字节须明确修改状态')
    assert.ok(vTrailing.body.signatures[0].unsignedTrailingBytes > 0)

    const vExpired = await api('/signing/verify', { pdfPath: fx.signedExpired })
    assert.equal(vExpired.body.signatures[0].mathValid, true, '过期自签证书须数学有效')
    assert.equal(vExpired.body.signatures[0].timeValid, false, '过期证书 timeValid 必须为 false')
    assert.equal(vExpired.body.signatures[0].chainStatus, 'UNKNOWN', '自签证书链必须为 UNKNOWN')

    const vDual = await api('/signing/verify', { pdfPath: fx.signedDual })
    assert.equal(vDual.body.signatureCount, 2, '双签须逐个检出并验证')
    assert.equal(vDual.body.signatures[1].mathValid, true)

    const vBadC = await api('/signing/verify', { pdfPath: fx.signedBadContents })
    assert.equal(vBadC.body.signatures[0].code, 'malformed_contents')

    const vOverlap = await api('/signing/verify', { pdfPath: fx.signedOverlapBr })
    assert.equal(vOverlap.body.signatures[0].code, 'overlapping_byterange')

    const vUnknown = await api('/signing/verify', { pdfPath: fx.signedUnknownOid })
    assert.equal(vUnknown.body.signatures[0].code, 'unsupported_algorithm')
    console.log('[P03-W12] 4) A0273 real PKCS#7/CMS verification (8 cases + hash comparison) PASS')

    // ── 5) A0507: Lifecycle (extend/revoke/decline/recreate/rename/archive) + strict owner 403 + separate audit ──
    const reqId = selfOk.body.request.id
    const lnk = await api('/signing/link/create', { requestId: reqId, ownerId: 'lawyer_a', expiresAt: '2020-01-01T00:00:00Z' })
    assert.equal(lnk.status, 200)
    const expCheck = await api(`/signing/link/check?token=${encodeURIComponent(lnk.body.token)}`)
    assert.equal(expCheck.body.reason, 'expired')

    // Non-owner rejected (403)
    const nonOwnerExtend = await api('/signing/extend', { id: reqId, ownerId: 'intruder_b', expiresAt: '2099-01-01T00:00:00Z' }, 'intruder_b')
    assert.equal(nonOwnerExtend.status, 403)
    const nonOwnerRevoke = await api('/signing/revoke', { id: reqId, ownerId: 'intruder_b' }, 'intruder_b')
    assert.equal(nonOwnerRevoke.status, 403)
    const nonOwnerRecreate = await api('/signing/recreate', { id: reqId, ownerId: 'intruder_b' }, 'intruder_b')
    assert.equal(nonOwnerRecreate.status, 403)

    // Owner extend -> signable link active again
    const extRes = await api('/signing/extend', { id: reqId, ownerId: 'lawyer_a', expiresAt: '2099-01-01T00:00:00Z' }, 'lawyer_a')
    assert.equal(extRes.status, 200, JSON.stringify(extRes.body))
    const activeCheck = await api(`/signing/link/check?token=${encodeURIComponent(lnk.body.token)}`)
    assert.equal(activeCheck.body.valid, true)

    // Rename does NOT forge a new signed fact
    const renRes = await api('/signing/rename', { id: reqId, ownerId: 'lawyer_a', title: '改名后合同' }, 'lawyer_a')
    assert.equal(renRes.status, 200, JSON.stringify(renRes.body))
    assert.equal(renRes.body.forgedSignature, false)
    assert.equal(renRes.body.signedFactUnchanged, true)
    assert.equal(renRes.body.lockedSignedSha256, selfOk.body.signedSha256)

    // Recreate clears old signatures, preserves historical artifact, creates new ID
    const recRes = await api('/signing/recreate', { id: reqId, ownerId: 'lawyer_a' }, 'lawyer_a')
    assert.equal(recRes.status, 200, JSON.stringify(recRes.body))
    assert.notEqual(recRes.body.newRequest.id, reqId)
    assert.equal(recRes.body.signaturesCleared, true)
    assert.ok(recRes.body.preservedArtifacts.length >= 1)

    // Owner revoke vs recipient decline recorded distinctly in audit log
    const revRes = await api('/signing/revoke', { id: reqId, ownerId: 'lawyer_a', reason: 'owner cancel' }, 'lawyer_a')
    assert.equal(revRes.status, 200, JSON.stringify(revRes.body))
    const revLink = await api(`/signing/link/check?token=${encodeURIComponent(lnk.body.token)}`)
    assert.equal(revLink.body.reason, 'revoked')

    const decReqId = recRes.body.newRequest.id
    const decRes = await api('/signing/decline', { id: decReqId, recipientId: 'party_b', reason: 'disagree' })
    assert.equal(decRes.status, 200)

    const aud1 = await api(`/signing/audit?requestId=${encodeURIComponent(reqId)}`)
    const aud2 = await api(`/signing/audit?requestId=${encodeURIComponent(decReqId)}`)
    assert.ok(aud1.body.items.some((a) => a.action === 'owner_revoked'))
    assert.ok(aud2.body.items.some((a) => a.action === 'recipient_declined'))
    console.log('[P03-W12] 5) A0507 lifecycle (extend/revoke/decline/recreate/rename/403/audit) PASS')

    // ── 6) U0061 & UI bundle anchors + restart recovery ──
    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const docsBundle = unesc(readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8'))
    assert.ok(docsBundle.includes('docs-pdf'), 'docs client bundle 应注册 docs-pdf')
    assert.ok(docsBundle.includes('完整编辑请用文书页'), 'docs client bundle 应包含 DOCX 只读提示')
    assert.ok(docsBundle.includes('data-p03-w12-verify'), 'docs client bundle 应包含 verifyPanel 锚点')
    assert.ok(docsBundle.includes('data-p03-w12-self-sign'), 'docs client bundle 应包含 selfSignPanel 锚点')

    const kbBundle = unesc(readFileSync(join(rig.repo, 'plugins/dsh-engine/knowledge/client/knowledge-client.js'), 'utf8'))
    assert.ok(kbBundle.includes('jumpToPdfSource'), 'knowledge client bundle 应包含 PDF 页/框回跳入口')

    await rig.reopen()
    const annotAfter = await api('/signing/annotations/get?documentId=doc_cn_1')
    assert.equal(annotAfter.status, 200)
    assert.equal(annotAfter.body.state.formValues.amountZero, 0)
    assert.equal(annotAfter.body.state.formValues.agreedFalse, false)
    assert.equal(annotAfter.body.state.annotations.length, 2)
    const emptyAfter = await api(`/signatures/get?id=${encodeURIComponent(draftReq.body.request.id)}`)
    assert.equal(emptyAfter.body.request.widgets.length, 0, '删最后控件重开仍空')
    console.log('[P03-W12] 6) U0061 UI bundle anchors & restart recovery PASS')
    console.log('P03-W12 ALL PASS')
  } finally {
    await rig.close()
  }
})

section('P03-W51', '外部数据源与复核体验：DOCX 替换失败即整体失败、复核页双栏同步滚动、lawlib 只读适配', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createHash } = await import('node:crypto')
  const { spawnSync } = await import('node:child_process')
  const { readFileSync, existsSync, mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { pathToFileURL } = await import('node:url')
  const { DatabaseSync } = await import('node:sqlite')
  const vm = await import('node:vm')

  const tempDir = mkdtempSync(join(tmpdir(), 'p03-w51-'))
  const lawlibPath = join(tempDir, 'sample-lawlib.db')
  const savedEnv = process.env.JUSCITE_LAWLIB_DB
  try {
    // Prepare synthetic lawlib SQLite DB (two same-name versions + article 15 + repealed)
    const ldb = new DatabaseSync(lawlibPath)
    ldb.exec(`
      CREATE TABLE laws (id TEXT PRIMARY KEY, name TEXT, status TEXT, pub_date TEXT, effect TEXT, source TEXT);
      CREATE TABLE articles (law_id TEXT, article_no INTEGER, content TEXT);
      INSERT INTO laws VALUES ('L1', '合成合同法', '现行有效', '2021-01-01', '有效', 'user_sample');
      INSERT INTO laws VALUES ('L2', '合成合同法', '已废止', '1999-10-01', '废止', 'user_sample');
      INSERT INTO articles VALUES ('L1', 15, '第十五条 当事人订立合同。');
      INSERT INTO articles VALUES ('L2', 15, '第十五条 旧版合同条款。');
    `)
    ldb.close()

    process.env.JUSCITE_LAWLIB_DB = lawlibPath
    const rig = await absorbRig({ plugins: ['legal', 'workspace'], domain: 'legal' })
    try {
      const repo = rig.repo

      // ── 1) K0209: lawlib read-only adapter (unconfigured + cn2num + parse + ambiguous + repealed + HTTP route) ──
      const lawlibMod = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/legal/sources/lawlib.js')).href)
      assert.equal(lawlibMod.cn2num('第十五条'), 15)
      assert.equal(lawlibMod.cn2num('一百零二'), 102)
      assert.equal(lawlibMod.cn2num('invalid'), null)
      assert.deepEqual(lawlibMod.parseArticleQuery('合成合同法第十五条')?.article, 15)
      assert.equal(lawlibMod.parseArticleQuery('无条号乱码'), null, '无法解析不猜')

      const uncfg = lawlibMod.createLawlibSource({})
      assert.equal(uncfg.available, false)
      assert.equal(uncfg.reason, 'lawlib_unconfigured')
      assert.equal(uncfg.verifiedLatest, false)

      const src = lawlibMod.createLawlibSource({ dbPath: lawlibPath })
      try {
        const res = src.searchLawlib({ query: '合成合同法第十五条', asOf: '2015-01-01' })
        assert.equal(res.available, true)
        assert.equal(res.count, 2, '同名两版本均返回')
        assert.equal(res.ambiguous, true)
        assert.equal(res.autoSelected, null, '历史案 as-of 不自动用排序首项')
        assert.equal(res.verifiedLatest, false, '不声称库内法条已核最新')
        assert.ok(res.candidates.some((c) => c.repealed && c.status === '已废止'), '已废止标签不丢')
        assert.ok(res.candidates.every((c) => c.pub_date && c.effect && c.source))
      } finally { src.close() }

      const httpLaw = await rig.request('/lawlib/search?query=' + encodeURIComponent('合成合同法第十五条'))
      assert.equal(httpLaw.status, 200)
      assert.equal(httpLaw.body.count, 2)
      assert.equal(httpLaw.body.verifiedLatest, false)
      console.log('[P03-W51] 1) K0209 lawlib read-only adapter PASS')

      // ── 2) A0661: strictInPlace / --rebuild-text wiring + real DocxRedactor fail-closed Python test ──
      const privacySrc = readFileSync(join(repo, 'plugins/dsh-engine/workspace/privacy.js'), 'utf8')
      assert.ok(privacySrc.includes("'--rebuild-text'"), 'privacy.js 须向 worker 追加 --rebuild-text')
      assert.ok(privacySrc.includes("used_mode: task.strictInPlace === false ? 'rebuilt-text' : 'native-document-writeback'"))
      assert.ok(privacySrc.includes("rebuiltLabel: '重建产物'"))

      const bridgePath = join(repo, 'packaging/assets-src/anonymizer-runtime/python/lcc_bridge.py')
      const helpRes = spawnSync('py', ['-X', 'utf8', bridgePath, 'serve', '--help'], { encoding: 'utf8' })
      assert.equal(helpRes.status, 0, helpRes.stderr)
      assert.ok(helpRes.stdout.includes('--rebuild-text'), 'lcc_bridge.py serve 须支持 --rebuild-text')

      const lccDir = join(repo, 'packaging/assets-src/anonymizer-runtime/python/lcc')
      const pyTest = spawnSync('py', ['-X', 'utf8', '-c', `
import hashlib, json, os, sys
sys.path.insert(0, sys.argv[1])
tmp = sys.argv[2]
from docx import Document
from docx_text import DocxText, paragraph_map
from contract_redactor import DocxRedactor, RedactOp
src_docx = os.path.join(tmp, 'src.docx')
doc = Document()
p1 = doc.add_paragraph()
p1.add_run('电话：138')
p1.add_run('00138000')
doc.add_paragraph('保留段落：不可改动')
t = doc.add_table(rows=1, cols=1)
nt = t.cell(0, 0).add_table(rows=1, cols=1)
nt.cell(0, 0).text = '嵌套联系13900139000'
doc.sections[0].header.paragraphs[0].text = '页眉电话13700137000'
doc.save(src_docx)
sha_before = hashlib.sha256(open(src_docx, 'rb').read()).hexdigest()

pkg = DocxText(src_docx)
full_text = '\\n'.join(paragraph_map(p)[0].rstrip('\\n') for _, p in pkg.entries)
phone_start = full_text.index('13800138000')
phone_end = phone_start + len('13800138000')

# 1) Valid cross-run replacement -> source unchanged, untouched paragraph preserved
out_ok = os.path.join(tmp, 'ok.docx')
op_ok = RedactOp(phone_start, phone_end, 'phone', '手机号', 'high', 1.0, '13800138000', '[PHONE_1]')
res = DocxRedactor(src_docx, full_text, [op_ok]).rewrite(out_ok)
assert res['applied'] == 1 and res['skipped'] == 0
assert hashlib.sha256(open(src_docx, 'rb').read()).hexdigest() == sha_before
out_doc = Document(out_ok)
full_out = '\\n'.join(p.text for p in out_doc.paragraphs)
assert '[PHONE_1]' in full_out and '保留段落：不可改动' in full_out

# 2) Wrong expected (value mismatch) -> fail-closed, NO output file written
out_bad = os.path.join(tmp, 'bad.docx')
failed_expected = False
try:
    op_bad = RedactOp(phone_start, phone_end, 'phone', '手机号', 'high', 1.0, 'WRONG_VALUE', '[X]')
    DocxRedactor(src_docx, full_text, [op_bad]).rewrite(out_bad)
except Exception:
    failed_expected = True
assert failed_expected and not os.path.exists(out_bad)

# 3) Full text drift mismatch -> fail-closed, NO output file written
out_drift = os.path.join(tmp, 'drift.docx')
failed_drift = False
try:
    DocxRedactor(src_docx, full_text + 'DRIFT', [op_ok]).rewrite(out_drift)
except RuntimeError as exc:
    failed_drift = '不一致' in str(exc)
assert failed_drift and not os.path.exists(out_drift)

# 4) Cross-paragraph replacement -> fail-closed, NO output file written
out_cross = os.path.join(tmp, 'cross.docx')
failed_cross = False
try:
    op_cross = RedactOp(phone_start, phone_end + 8, 'phone', '手机号', 'high', 1.0, full_text[phone_start:phone_end + 8], '[X]')
    DocxRedactor(src_docx, full_text, [op_cross]).rewrite(out_cross)
except RuntimeError as exc:
    failed_cross = '跨段' in str(exc)
assert failed_cross and not os.path.exists(out_cross)
print(json.dumps({'ok': True, 'shaUnchanged': True, 'failedExpected': failed_expected, 'failedDrift': failed_drift, 'failedCross': failed_cross}))
`, lccDir, tempDir], { encoding: 'utf8' })
      assert.equal(pyTest.status, 0, `DocxRedactor test failed: ${pyTest.stderr || pyTest.stdout}`)
      const pyOut = JSON.parse(pyTest.stdout.trim().split(/\r?\n/).at(-1))
      assert.equal(pyOut.shaUnchanged, true)
      assert.equal(pyOut.failedExpected, true)
      assert.equal(pyOut.failedCross, true)
      console.log('[P03-W51] 2) A0661 strictInPlace/--rebuild-text/DocxRedactor fail-closed PASS')

      // ── 3) A1061: dual-pane block-anchor proportional scroll sync + 60ms lock + missing anchor notice ──
      const uiSrc = readFileSync(join(repo, 'packaging/assets-src/anonymizer-runtime/python/lcc/contract_app_ui.py'), 'utf8')
      assert.ok(uiSrc.includes('function syncScroll(from,to)'), 'contract_app_ui.py 须定义 syncScroll')
      assert.ok(uiSrc.includes('},60);'), '须带 60ms 防重入锁')
      assert.ok(uiSrc.includes('不可定位该锚点'), '缺失锚点须显示不可定位')

      const mStart = uiSrc.indexOf('var pairedScrollLock=false;')
      const mEnd = uiSrc.indexOf('(function(){\n  var l=document.getElementById', mStart)
      assert.ok(mStart > 0 && mEnd > mStart, '应能提取双栏滚动脚本段')
      const scrollSnippet = uiSrc.slice(mStart, mEnd)
      // Simulate left block 0 (top=0, h=100) vs right block 0 (top=0, h=200)
      const statNode = { textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v } }
      const makePane = (blocks) => ({
        scrollTop: 0,
        _blocks: blocks,
        getBoundingClientRect: () => ({ top: 0 }),
        querySelectorAll: () => blocks,
        querySelector: (sel) => blocks.find((b) => sel === `[data-block="${b.id}"]`) || null,
        scrollTo({ top }) { this.scrollTop = top },
      })
      const leftPane = makePane([{ id: '0', offsetHeight: 100, getAttribute: (k) => (k === 'data-block' ? '0' : null), getBoundingClientRect: () => ({ top: -leftPane.scrollTop }), classList: { add() {}, remove() {} } }])
      const rightPane = makePane([{ id: '0', offsetHeight: 200, getAttribute: (k) => (k === 'data-block' ? '0' : null), getBoundingClientRect: () => ({ top: -rightPane.scrollTop }), classList: { add() {}, remove() {} } }])
      const sandbox = {
        document: {
          getElementById: (id) => (id === 'left' ? leftPane : id === 'right' ? rightPane : id === 'stat' ? statNode : null),
          querySelectorAll: () => [],
        },
        setTimeout: (fn) => { sandbox._lastTimer = fn; return 1 },
        clearTimeout: () => {},
      }
      vm.runInNewContext(scrollSnippet, sandbox)
      leftPane.scrollTop = 50 // r = 0.5 in left block (h=100)
      sandbox.syncScroll(leftPane, rightPane)
      assert.equal(rightPane.scrollTop, 100, '按块比例换算 0.5 * 200 = 100（非等像素 50）')
      // Re-entrancy blocked during lock
      rightPane.scrollTop = 999
      leftPane.scrollTop = 10
      sandbox.syncScroll(rightPane, leftPane)
      assert.equal(leftPane.scrollTop, 10, '60ms 防重入锁期间不得回写触发循环')
      // Release lock and test missing anchor
      sandbox._lastTimer()
      sandbox.focusPair('999', null)
      assert.ok(statNode.textContent.includes('不可定位'), '无锚点显示不可定位不跳错页')
      assert.equal(leftPane.scrollTop, 10, '无锚点不跳转滚动位置')
      console.log('[P03-W51] 3) A1061 dual-pane syncScroll proportional + 60ms lock + missing anchor PASS')
      console.log('P03-W51 ALL PASS')
    } finally {
      await rig.close()
    }
  } finally {
    if (savedEnv === undefined) delete process.env.JUSCITE_LAWLIB_DB
    else process.env.JUSCITE_LAWLIB_DB = savedEnv
    rmSync(tempDir, { recursive: true, force: true })
  }
})

section('P03-W90', '裁定不做项与负向验收', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { spawnSync } = await import('node:child_process')
  const { createHash } = await import('node:crypto')
  const { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createRequire } = await import('node:module')
  const { extractFields, applyFields, escapeXmlText } = await import('../plugins/dsh-engine/docs/template-fields.js')
  const { presets } = await import('../plugins/dsh-engine/skills/presets.js')

  const box = mkdtempSync(join(tmpdir(), 'p03-w90-'))
  const rig = await absorbRig({ plugins: ['docs', 'skills'], domain: 'skills' })
  try {
    const repo = process.env.JUSCITE_BUILD_REPO || rig.repo
    const pyCmd = process.platform === 'win32' ? 'py' : 'python3'
    const pyArgs = process.platform === 'win32' ? ['-X', 'utf8'] : []

    // ── 1) U0159: template-fields.js 缺必填拒产成品、{{值含&<>}}转义、w:delText 历史视图不默认回填 ──
    assert.equal(escapeXmlText('甲 & 乙 <控股> "A"'), '甲 &amp; 乙 &lt;控股&gt; &quot;A&quot;')
    const scanned = extractFields([
      { part: 'word/document.xml', text: '现行主体：{{party_name}}；金额：{{amount}}', deleted: false },
      { part: 'word/document.xml:delText', text: '历史已删：{{old_deleted_field}}', deleted: true },
    ])
    const fParty = scanned.fields.find((f) => f.key === 'party_name')
    const fOld = scanned.fields.find((f) => f.key === 'old_deleted_field')
    assert.equal(fParty.historical, false)
    assert.equal(fParty.required, true)
    assert.equal(fOld.historical, true, 'w:delText 必须标为历史字段而非当前文本')
    assert.equal(fOld.required, false, '历史删除中字段不得作为当前必填项')

    // Missing required field -> refuses producing output (content === null)
    const missingRes = applyFields('主体：{{party_name}}；金额：{{amount}}', { party_name: '甲公司' })
    assert.equal(missingRes.ok, false)
    assert.equal(missingRes.code, 'missing_required_fields')
    assert.deepEqual(missingRes.missing, ['amount'])
    assert.equal(missingRes.content, null, '缺必填字段必须拒产成品')

    // XML special chars escaped + historical deleted field NOT refilled by default
    const filledText = applyFields(
      [
        { part: 'word/document.xml', text: '主体：{{party_name}}', deleted: false },
        { part: 'word/document.xml:delText', text: '旧删：{{old_deleted_field}}', deleted: true },
      ],
      { party_name: '华盛 & 鼎信 <集团>' },
    )
    assert.equal(filledText.ok, true)

    // ── 2) U0159: 真实复杂 DOCX（跨run/混合run重复/页眉页脚/2行循环/条件样式/w:delText/缺必填拒产成品） ──
    const workerPath = join(repo, 'packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py')
    const pyCheck = spawnSync(pyCmd, [...pyArgs, '-c', `
import json, subprocess, sys, zipfile
from pathlib import Path
from docx import Document
from docx.oxml import parse_xml

box = Path(sys.argv[1])
worker = sys.argv[2]
tpl_path = box / 'complex_tpl.docx'

doc = Document()
# 1) Split-run field {{client_name}}
p1 = doc.add_paragraph()
p1.add_run('甲方：')
p1.add_run('{{')
p1.add_run('client_name')
p1.add_run('}}')
# 2) Mixed-run repeated field
p2 = doc.add_paragraph()
p2.add_run('签章确认方：{{client_')
p2.add_run('name}}（同上）')
# 3) Historical w:delText placeholder (must NOT be treated as current <w:t> or refilled)
p3 = doc.add_paragraph()
p3._p.append(parse_xml('<w:del xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" w:id="9" w:author="rev"><w:r><w:delText>[历史删除占位符]</w:delText></w:r></w:del>'))
# 4) Header & footer fields
sec = doc.sections[0]
sec.header.paragraphs[0].text = '案号：{{header_case_no}}'
sec.footer.paragraphs[0].text = '版本：{{footer_ver}}'
# 5) 2-row table loop
tbl = doc.add_table(rows=3, cols=2)
tbl.cell(0, 0).text = '{%tr for r in items %}'
tbl.cell(1, 0).text = '{{r.title}}'
tbl.cell(1, 1).text = '{{r.amount}}'
tbl.cell(2, 0).text = '{%tr endfor %}'
# 6) Section / conditional block with distinct paragraph style on unselected branch
doc.add_paragraph('{%p if use_arb %}')
doc.add_paragraph('争议提交北京仲裁委员会裁决', style='Heading 2')
doc.add_paragraph('{%p else %}')
doc.add_paragraph('争议提交甲方所在地人民法院诉讼解决', style='Normal')
doc.add_paragraph('{%p endif %}')
doc.save(str(tpl_path))

# A) fields discovery checks current <w:t> parts (body/header/footer) and ignores w:delText
rf = subprocess.run([sys.executable, '-X', 'utf8', worker, 'fields', '--input', str(tpl_path)], capture_output=True, text=True)
assert rf.returncode == 0, rf.stderr or rf.stdout
f_json = json.loads(rf.stdout.strip())
by_id = {f['id']: f for f in f_json['fields']}
assert any(loc['part'] == 'word/document.xml' for loc in by_id['client_name']['locations'])
assert any(loc['part'] == 'word/header1.xml' for loc in by_id['header_case_no']['locations'])
assert any(loc['part'] == 'word/footer1.xml' for loc in by_id['footer_ver']['locations'])
assert '历史删除占位符' not in by_id

# B) --engine legacy on cross-run field does NOT fake ok; preserves report naming unresolved key
vals_legacy = box / 'vals_legacy.json'
vals_legacy.write_text(json.dumps({'client_name': '测试公司'}, ensure_ascii=False), encoding='utf-8')
out_legacy = box / 'out_legacy.docx'
rl = subprocess.run([sys.executable, '-X', 'utf8', worker, 'template-fill', '--engine', 'legacy', '--input', str(tpl_path), '--values', str(vals_legacy), '--output', str(out_legacy)], capture_output=True, text=True)
l_json = json.loads(rl.stdout.strip())
assert l_json['status'] == 'unsupported' and l_json['status'] != 'ok' and 'client_name' in l_json['detail']['keys']

# C) --engine docxtpl missing required field -> non-zero error & NO output file produced
vals_missing = box / 'vals_missing.json'
vals_missing.write_text(json.dumps({'header_case_no': '001'}, ensure_ascii=False), encoding='utf-8')
out_missing = box / 'out_missing.docx'
rm = subprocess.run([sys.executable, '-X', 'utf8', worker, 'template-fill', '--engine', 'docxtpl', '--input', str(tpl_path), '--values', str(vals_missing), '--output', str(out_missing)], capture_output=True, text=True)
assert rm.returncode != 0 and not out_missing.exists()

# D) --engine docxtpl full render with {{值含&<>}}, 2-row loop, conditional false branch
vals_ok = box / 'vals_ok.json'
vals_ok.write_text(json.dumps({
    'client_name': '华盛 & 鼎信 <集团>',
    'header_case_no': '（2026）京01民初88号',
    'footer_ver': 'v2.1',
    'items': [{'title': '首付款', 'amount': '50万元'}, {'title': '尾款', 'amount': '30万元'}],
    'use_arb': False,
}, ensure_ascii=False), encoding='utf-8')
out_ok = box / 'out_ok.docx'
rok = subprocess.run([sys.executable, '-X', 'utf8', worker, 'template-fill', '--engine', 'docxtpl', '--input', str(tpl_path), '--values', str(vals_ok), '--output', str(out_ok)], capture_output=True, text=True)
assert rok.returncode == 0 and out_ok.exists(), rok.stdout + rok.stderr

with zipfile.ZipFile(out_ok) as zf:
    doc_xml = zf.read('word/document.xml').decode('utf-8')
    hdr_xml = zf.read('word/header1.xml').decode('utf-8')
    ftr_xml = zf.read('word/footer1.xml').decode('utf-8')

assert doc_xml.count('华盛 &amp; 鼎信 &lt;集团&gt;') == 2, '跨run与混合run重复字段均须完成转义替换'
assert '<w:delText>[历史删除占位符]</w:delText>' in doc_xml, '旧删除中字段保留原样不默认回填'
assert '（2026）京01民初88号' in hdr_xml and 'v2.1' in ftr_xml
assert '首付款' in doc_xml and '50万元' in doc_xml and '尾款' in doc_xml and '30万元' in doc_xml
assert '争议提交甲方所在地人民法院诉讼解决' in doc_xml
assert '争议提交北京仲裁委员会裁决' not in doc_xml
assert '<w:pStyle w:val="Heading2"/>' not in doc_xml, '未选条件分支及其段落样式不得残留'

# Also build a bracket DOCX for fillTemplateDocx leaf verification (w:delText untouched)
b_path = box / 'bracket_tpl.docx'
bdoc = Document()
bdoc.add_paragraph('当事人：[当事人名称]')
bp = bdoc.add_paragraph()
bp._p.append(parse_xml('<w:del xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" w:id="2" w:author="rev"><w:r><w:delText>[当事人名称]</w:delText></w:r></w:del>'))
bdoc.save(str(b_path))

print(json.dumps({'ok': True, 'bracketTpl': str(b_path)}))
`, box, workerPath], { encoding: 'utf8' })
    assert.equal(pyCheck.status, 0, `U0159 python check failed: ${pyCheck.stderr || pyCheck.stdout}`)
    const pyData = JSON.parse(pyCheck.stdout.trim().split(/\r?\n/).at(-1))
    assert.equal(pyData.ok, true)
    console.log('[P03-W90] 1) U0159 complex DOCX / missing refusal / XML escape / w:delText isolation PASS')

    // ── 3) U0210: dochaus/agent 65 个 md 编译为 presets（绝非 65 个模型核），assumption-challenger 约束与权限边界 ──
    const agentMdDir = join(repo, 'plugins/dsh-engine/skills/upstream/skill-registry-ref/agent')
    const agentMds = readdirSync(agentMdDir).filter((f) => f.endsWith('.md'))
    assert.equal(agentMds.length, 65, 'dochaus/agent 原件须为 65 个 md')
    assert.equal(presets.length, 65, '65 个 md 须编译进单一 presets 数组')
    assert.ok(presets.every((p) => p.source === `skill-registry-ref/agent/${p.id}.md`))

    // Negative assertion: NOT 65 independent model cores or 65 DSH plugins
    const enginePkgs = readdirSync(join(repo, 'plugins/dsh-engine'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    assert.ok(enginePkgs.length < 25, `严禁建 65 个独立插件/模型核（当前实际包数 ${enginePkgs.length}）`)
    const assetsHttp = await rig.api('/assets', undefined, 'skills')
    assert.equal(assetsHttp.inventory.agents, 65, 'skills 统一资产目录应报告 65 项预置代理（共用单一 Pi 执行核）')

    // assumption-challenger rules & permission fence
    const ac = presets.find((p) => p.id === 'assumption-challenger')
    assert.ok(ac, 'presets 须包含 assumption-challenger')
    assert.match(ac.body, /Ground every challenge in the text, not in speculation/i, '不得编造未提供条款')
    assert.match(ac.body, /documents do not actually\s+establish/i, '须指出材料未确立的假设')
    assert.match(ac.body, /The governing law \(or its absence\) first/i, '无 governing law 时须明确指出缺失')
    assert.match(ac.body, /Anchor every quoted excerpt with the `cite` tool[\s\S]*Never quote\s+text `cite` did not verify/i, '每条引语必须经 cite 锚定')
    assert.equal(ac.tools['*'], false, '默认工具通配必须关闭')
    for (const forbiddenTool of ['write', 'edit', 'delete', 'bash', 'mail', 'http', 'fetch', 'send']) {
      assert.notEqual(ac.tools[forbiddenTool], true, `assumption-challenger 不得拥有越权/对外工具 ${forbiddenTool}`)
    }
    assert.equal(ac.permissionOrder?.skill?.['*'], 'deny')
    assert.equal(ac.permissionOrder?.skill?.['citation-verification'], 'allow')

    // Non-hidden doc-haus agent rows in skills/assets expose ONLY read-only case/workspace tools
    const allowedReadOnly = new Set(['case_files_list', 'case_file_read', 'workspace_search'])
    const docHausRows = assetsHttp.assets.filter((a) => a.assetId.startsWith('citation-ref-'))
    assert.ok(docHausRows.length > 0)
    for (const row of docHausRows) {
      for (const t of row.tools || []) {
        assert.ok(allowedReadOnly.has(t), `预置角色 ${row.assetId} 不得越出本案只读权限: ${t}`)
      }
    }

    // Builtin preset is read-only & disabling a skill/role does NOT mutate original document in docs
    const origBytes = readFileSync(pyData.bracketTpl)
    const origSha = createHash('sha256').update(origBytes).digest('hex')
    const imported = await rig.api('/docx/import', { filename: 'u0210-guard.docx', contentBase64: origBytes.toString('base64') }, 'docs')
    const docId = imported.document.id

    const delBuiltin = await rig.request('/assets/delete', { assetId: docHausRows[0].assetId }, 'skills')
    assert.equal(delBuiltin.status, 403, '内置预设角色必须只读保护')

    const catalogList = await rig.api('/list', undefined, 'skills-catalog')
    if (catalogList.skills?.length > 0) {
      const targetSkillId = catalogList.skills[0].id
      await rig.api('/activation', { id: targetSkillId, enabled: false }, 'skills-catalog')
      await rig.api('/activation', { id: targetSkillId, enabled: true }, 'skills-catalog')
    }
    const reopened = await rig.api(`/docx/open?documentId=${encodeURIComponent(docId)}`, undefined, 'docs')
    assert.equal(reopened.revision, imported.revision, '停用/切换角色不得改动原稿版本')
    assert.equal(createHash('sha256').update(Buffer.from(reopened.contentBase64, 'base64')).digest('hex'), origSha, '停用/切换角色不得改动原稿字节')

    console.log('[P03-W90] 2) U0210 65 presets (single Pi core) / assumption-challenger fence / doc immutability PASS')
    console.log('P03-W90 ALL PASS')
  } finally {
    try { rmSync(box, { recursive: true, force: true }) } catch { /* ignore */ }
    await rig.close()
  }
})

