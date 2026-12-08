/** P01 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P01。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P01-W11', 'LibreOffice 检测下载引导与模板 stage 准入通道', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { DatabaseSync } = await import('node:sqlite');
  const { spawn } = await import('node:child_process');
  const { crc32 } = await import('node:zlib');
  const { existsSync, mkdirSync, mkdtempSync, writeFileSync } = await import('node:fs');
  const { delimiter, dirname, join, resolve } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { fileURLToPath } = await import('node:url');
  const { mountTemplateStaging } = await import('../plugins/dsh-engine/docs/template-staging.js');

  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const WORKER = join(repo, 'packaging', 'assets-src', 'skills', 'legal_document_formatting', 'scripts', 'legacy_office_worker.py');
  const sleep = (ms) => new Promise((resolveResult) => setTimeout(resolveResult, ms));
  const readJson = (stdout) => {
    const lines = String(stdout).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try { const value = JSON.parse(lines[index]); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch { /* 向前扫 */ }
    }
    return undefined;
  };
  const spawnJson = (args, env, timeoutMs = 90_000) => new Promise((resolveResult) => {
    const child = spawn('py', ['-X', 'utf8', ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('error', () => { clearTimeout(timer); resolveResult(out); });
    child.on('close', () => { clearTimeout(timer); resolveResult(out); });
  });
  // 合成 DOCX（STORE 条目手写 ZIP；zipFindEntry 支持 method 0）：
  const buildDocx = (paragraphs) => {
    const escapeXml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const entries = [
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
      ['word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + paragraphs.map((text) => `<w:p><w:r><w:t>${escapeXml(text)}</w:t></w:r></w:p>`).join('')
        + '<w:sectPr/></w:body></w:document>'],
    ];
    const u16 = (value) => Buffer.from([value & 0xff, (value >> 8) & 0xff]);
    const u32 = (value) => { const buffer = Buffer.alloc(4); buffer.writeUInt32LE(value >>> 0); return buffer; };
    const chunks = [], central = [];
    let offset = 0;
    for (const [name, content] of entries) {
      const data = Buffer.from(content, 'utf8'), nameBuf = Buffer.from(name, 'utf8'), crc = crc32(data);
      const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(nameBuf.length), u16(0), nameBuf, data]);
      central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(nameBuf.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), nameBuf]));
      chunks.push(local);
      offset += local.length;
    }
    const centralBuf = Buffer.concat(central);
    return Buffer.concat([...chunks, centralBuf, u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(centralBuf.length), u32(offset), u16(0)]);
  };

  const rig = await absorbRig({ plugins: ['docs'] });
  const logs = [];
  try {
    const request = (path, body) => rig.request(path, body, 'docs');
    const fixtureRoot = mkdtempSync(join(rig.root, 'w11-'));
    const writeText = (name, content) => { const path = join(fixtureRoot, name); writeFileSync(path, content); return path; };

    /* 预期 1-3：候选枚举/版本分态（合成注入，全走 worker 真 CLI） */
    const okCmd = writeText('soffice-ok.cmd', '@echo LibreOffice 25.2.1.2\r\n');
    const hangCmd = writeText('soffice-hang.cmd', '@ping -n 31 127.0.0.1 >nul 2>&1\r\n');
    const ooCmd = writeText('soffice-oo.cmd', '@echo OpenOffice 4.1.14\r\n');
    const [okReport, hangReport, ooReport] = (await Promise.all([
      spawnJson([WORKER, 'candidates'], { JUSCITE_SOFFICE: okCmd }, 120_000),
      spawnJson([WORKER, 'candidates'], { JUSCITE_SOFFICE: hangCmd }, 120_000),
      spawnJson([WORKER, 'candidates'], { JUSCITE_SOFFICE: ooCmd }, 120_000),
    ])).map(readJson);
    logs.push('注入候选报告 counts：ok=' + JSON.stringify(okReport?.counts) + ' hang=' + JSON.stringify(hangReport?.counts) + ' oo=' + JSON.stringify(ooReport?.counts));
    console.log('[P01-W11] 注入候选 counts：ok=' + JSON.stringify(okReport?.counts) + ' hang=' + JSON.stringify(hangReport?.counts) + ' oo=' + JSON.stringify(ooReport?.counts));
    assert.ok(okReport && hangReport && ooReport, 'worker candidates 三次注入运行都产出 JSON 报告');
    const injected = (report, path) => report.candidates.find((row) => row.path.toLowerCase() === path.toLowerCase());
    // 断言①：真实 --version 串（可用候选带真实版本，不假报）
    const okRow = injected(okReport, okCmd);
    assert.equal(okRow.status, 'available');
    assert.ok(/LibreOffice 25\.2/.test(okRow.version), '可用候选带真实 --version 串: ' + okRow.version);
    // 断言②：挂起候选 10 秒标 available_unverified 且不假报版本
    const hangRow = injected(hangReport, hangCmd);
    assert.equal(hangRow.status, 'available_unverified');
    assert.equal(hangRow.version, '', '挂起候选不假报版本');
    assert.ok(hangRow.elapsed_ms >= 9000, '挂起候选耗时≈10s: ' + hangRow.elapsed_ms + 'ms');
    // 断言③：OpenOffice 具名 incompatible
    const ooRow = injected(ooReport, ooCmd);
    assert.equal(ooRow.status, 'incompatible');
    assert.ok(/OpenOffice/.test(ooRow.version));

    // 断言④：注册表/PATH/非 C 盘枚举（合成注册表+合成 Q: 盘+真实 PATH 注入，白盒直调枚举函数；
    // 直调返回 (path, source) 元组数组；PATH 注入目录放纯 ASCII 临时目录——worker 的 where
    // 输出按 UTF-8 解码（doc-heuristics原件同款），非 ASCII 路径会 U+FFFD 化，不属本包修复面）
    const fakePathDir = mkdtempSync(join(tmpdir(), 'w11-path-inject-'));
    writeFileSync(join(fakePathDir, 'soffice.com'), '');
    writeFileSync(join(fakePathDir, 'soffice.exe'), '');
    const scriptsDir = dirname(WORKER);
    const injectScript = writeText('inject-probe.py', [
      'import json, os, sys',
      'sys.path.insert(0, ' + JSON.stringify(scriptsDir) + ')',
      'import legacy_office_worker as w',
      'report = {}',
      'real_probe_stdout = w._probe_stdout',
      'w._probe_stdout = lambda command: "HKEY_LOCAL_MACHINE\\\\SOFTWARE\\\\LibreOffice\\\\UNO\\\\InstallPath\\r\\n    (默认)    REG_SZ    Q:\\\\Program Files\\\\LibreOffice 25.2\\\\program"',
      'report["registry"] = w._collect_from_registry()',
      'w._probe_stdout = real_probe_stdout',
      'report["path"] = w._collect_from_path()',
      '_real_exists, _real_listdir = os.path.exists, os.listdir',
      'os.path.exists = lambda p: True if str(p).upper().startswith("Q:") else _real_exists(p)',
      'os.listdir = lambda p: ["LibreOffice 25.2"] if str(p).upper().replace("/", "\\\\") == "Q:\\\\PROGRAM FILES" else _real_listdir(p)',
      'report["drivescan"] = w._collect_from_drive_scan()',
      'print(json.dumps(report, ensure_ascii=False))',
    ].join('\n'));
    const injectedReport = readJson(await spawnJson([injectScript], { PATH: fakePathDir + delimiter + process.env.PATH }, 90_000));
    console.log('[P01-W11] 注入枚举：registry=' + JSON.stringify(injectedReport?.registry) + ' path=' + JSON.stringify(injectedReport?.path) + ' drivescan=' + JSON.stringify(injectedReport?.drivescan));
    assert.ok(injectedReport, '合成注册表/PATH/非 C 盘注入脚本产出 JSON');
    assert.ok(injectedReport.registry.some((row) => row[1] === 'registry' && /LibreOffice 25\.2\\program\\soffice\.com$/.test(row[0])), '注册表注入：UNO InstallPath → program\\soffice.com 候选');
    assert.ok(injectedReport.registry.some((row) => row[1] === 'registry' && /LibreOffice 25\.2\\program\\soffice\.exe$/.test(row[0])), '注册表注入：程序目录 soffice.exe 候选');
    assert.deepStrictEqual(injectedReport.path, [[join(fakePathDir, 'soffice.com'), 'path'], [join(fakePathDir, 'soffice.exe'), 'path']], 'PATH 注入：where 命中注入目录两候选');
    assert.ok(injectedReport.drivescan.some((row) => row[1] === 'scan' && row[0].toUpperCase().startsWith('Q:') && /LibreOffice 25\.2/.test(row[0])), '非 C 盘扫描：Q:\\Program Files\\LibreOffice 25.2 命中');

    /* 预期：libreoffice 状态路由透传 worker candidates 结果 + 官方下载 URL */
    const office = await request('/templates/libreoffice');
    assert.equal(office.status, 200);
    assert.equal(office.body.status, 'ok', '透传 worker 报告 status=ok');
    assert.ok(Array.isArray(office.body.candidates), '状态路由透传候选数组');
    assert.equal(office.body.counts.available + office.body.counts.available_unverified + office.body.counts.incompatible, office.body.candidates.length, 'counts 与候选数一致');
    assert.equal(office.body.download_url, 'https://www.libreoffice.org/', '固定官方下载页 URL（不沿 vendor 地址冒官网）');
    assert.equal(typeof office.body.reason, 'string');
    logs.push('状态路由：counts=' + JSON.stringify(office.body.counts) + ' reason=' + JSON.stringify(office.body.reason));
    console.log('[P01-W11] 状态路由：counts=' + JSON.stringify(office.body.counts) + ' reason=' + JSON.stringify(office.body.reason));

    /* 断言：构建产物含官方下载按钮/openExternal/固定 URL（缺件引导接线；esbuild 默认
     * charset=ascii，中文以 \uXXXX 转义在产物里，比对前先解转义） */
    const bundleRaw = await import('node:fs').then((fs) => fs.readFileSync(join(repo, 'plugins', 'dsh-engine', 'docs', 'client', 'index.js'), 'utf8'));
    const bundle = bundleRaw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    assert.ok(bundle.includes('打开官方下载页') && bundle.includes('https://www.libreoffice.org/') && bundle.includes('openExternal'), '客户端产物含缺件引导按钮与 shell openExternal 接线');
    assert.ok(!/https?:\/\/[^"']*(vendor|oss)[^"']*libreoffice/i.test(bundle), '不沿 vendor OSS 地址冒官网');
    assert.ok(bundle.includes('采纳为模板') && bundle.includes('templates/stage'), '客户端产物含 stage 上传/采纳 UI');

    /* 预期：① stage→ready→commit→正式模板列表带来源版本；get 不公开正文 */
    const goodDocx = buildDocx(['民事起诉状', '原告：张三', '被告：李四', '诉讼请求：判令被告支付欠款', '事实与理由：双方存在买卖合同关系']);
    const goodB64 = goodDocx.toString('base64');
    const firstUpload = await request('/templates/stage', { session_id: 'docs-panel', filename: '起诉状模板一.docx', contentBase64: goodB64 });
    assert.equal(firstUpload.body.ok, true);
    assert.equal(firstUpload.body.staged.status, 'staged', 'stage 路由即时返回（解析异步，聊天/上传不被阻塞）');
    const waitFor = async (id, want, timeoutMs = 20_000) => {
      const deadline = Date.now() + timeoutMs;
      let row;
      for (;;) {
        const listing = await request('/templates/stage?session_id=docs-panel');
        row = (listing.body.items || []).find((item) => item.id === id);
        if (row && (row.status === want || row.status === 'error')) return row;
        if (Date.now() > deadline) return row;
        await sleep(300);
      }
    };
    const readyRow = await waitFor(firstUpload.body.staged.id, 'ready');
    assert.equal(readyRow.status, 'ready', '①上传→ready');
    const listing = await request('/templates/stage?session_id=docs-panel');
    const listingText = JSON.stringify(listing.body);
    assert.ok(!listingText.includes('张三') && !listingText.includes('file_path'), 'stage/get 只公开文件名/状态/限制，不含正文与路径');
    assert.ok(listing.body.items.every((item) => typeof item.limits === 'string' && item.limits.includes('.docx')), '限制字段公开');
    const committed = await request('/templates/stage/commit', { id: readyRow.id });
    assert.equal(committed.body.ok, true, '①commit 采纳');
    assert.ok(committed.body.template && /^template-/.test(committed.body.template.id), 'commit 产出正式模板');
    assert.ok(Number.isSafeInteger(committed.body.source_revision) && committed.body.source_revision >= 1, 'commit 带来源版本 material_revision=' + committed.body.source_revision);
    const state = await request('/state');
    assert.ok((state.body.templates || []).some((row) => row.name === '起诉状模板一'), '①采纳后出现在正式模板列表');
    const afterCommit = await request('/templates/stage?session_id=docs-panel');
    assert.equal((afterCommit.body.items || []).find((item) => item.id === readyRow.id).status, 'committed', '采纳项 stage 行=committed 带来源版本');
    assert.ok(afterCommit.body.items.find((item) => item.id === readyRow.id).material_revision >= 1, '采纳项显示来源版本字段');

    /* 预期：② 坏 DOCX → error 可重试可移除 */
    const badB64 = Buffer.from('这不是有效的 docx 字节').toString('base64');
    const badUpload = await request('/templates/stage', { session_id: 'docs-panel', filename: '坏件模板.docx', contentBase64: badB64 });
    assert.equal(badUpload.body.ok, true);
    const badRow = await waitFor(badUpload.body.staged.id, 'error');
    assert.equal(badRow.status, 'error', '②坏件→error');
    assert.ok(/PARSE_FAILED/.test(badRow.error_code), 'error 带 error_code: ' + badRow.error_code);
    const retried = await request('/templates/stage/retry', { id: badRow.id });
    assert.equal(retried.body.ok, true, '②retry 可重试');
    assert.equal(retried.body.staged.generation, badRow.generation + 1, 'retry 同 id 换代次 generation+1');
    const retriedRow = await waitFor(badRow.id, 'error');
    assert.equal(retriedRow.status, 'error', '坏件重试后仍 error（如实不假成功）');
    const removed = await request('/templates/stage/remove', { id: badRow.id });
    assert.equal(removed.body.ok, true, '②remove 可移除');
    const afterRemove = await request('/templates/stage?session_id=docs-panel');
    assert.ok(!(afterRemove.body.items || []).some((item) => item.id === badRow.id), '移除后行消失');

    /* 预期：③ 快速替换 + 未采纳不进正式模板列表（rig 层） */
    const replaceFirst = await request('/templates/stage', { session_id: 'replace-sess', filename: '替换甲.docx', contentBase64: goodB64 });
    const replaceSecond = await request('/templates/stage', { session_id: 'replace-sess', filename: '替换乙.docx', contentBase64: goodDocx.toString('base64') });
    assert.equal(replaceSecond.body.ok, true);
    const replaceList = await request('/templates/stage?session_id=replace-sess');
    const rows = replaceList.body.items || [];
    assert.equal(rows.find((item) => item.id === replaceFirst.body.staged.id).status, 'discarded', '③被替换行=discarded');
    assert.equal(rows.find((item) => item.id === replaceSecond.body.staged.id).status, 'ready', '③新 slot 行=ready');
    await assert.rejects(() => (async () => {
      const response = await request('/templates/stage/commit', { id: replaceFirst.body.staged.id });
      if (response.body.ok === false) throw new Error(response.body.error);
    })(), /替换/, '被替换行 commit 具名拒绝');
    const replaceState = await request('/state');
    assert.ok(!(replaceState.body.templates || []).some((row) => row.name === '替换甲' || row.name === '替换乙'), '③未采纳项不在正式模板列表');

    /* 预期：重启后 stage 列表与状态一致；未采纳项重开仍不在正式模板列表 */
    await rig.reopen();
    const reopened = await request('/templates/stage?session_id=docs-panel');
    const reopenedCommitted = (reopened.body.items || []).find((item) => item.id === readyRow.id);
    assert.ok(reopenedCommitted && reopenedCommitted.status === 'committed', '重启后 committed 行仍在（列表与状态重开一致）');
    const reopenedState = await request('/state');
    assert.ok((reopenedState.body.templates || []).some((row) => row.name === '起诉状模板一'), '重启后正式模板列表一致');
    assert.ok(!(reopenedState.body.templates || []).some((row) => row.name === '替换甲' || row.name === '替换乙'), '重启后未采纳项仍不在正式模板列表');

    /* 预期：DB 写失败返回具名错误而非 staged 假成功（最后做：破坏表） */
    const external = new DatabaseSync(process.env.JUSCITE_DOCS_DB);
    external.exec('DROP TABLE template_stagings');
    external.close();
    const broken = await request('/templates/stage', { session_id: 'dbfail', filename: '模板己.docx', contentBase64: goodB64 });
    console.log('[P01-W11] DB 破坏后响应：status=' + broken.status + ' body=' + JSON.stringify(broken.body));
    // 平台 G2 层把插件错误响应统一翻译为 502 {message, error:{message}}（既有惯例），
    // 具名错误原文经连接层透传；断言=非 2xx + 具名错误原文 + 不给 staged 假成功。
    assert.ok(broken.status >= 400, 'DB 写失败返回错误状态: ' + broken.status);
    assert.ok(/模板暂存数据库写入失败/.test(String(broken.body.message ?? '') + String(broken.body.error?.message ?? '')), '具名错误透传: ' + JSON.stringify(broken.body));
    assert.notEqual(broken.body.ok, true, '不返回 staged 假成功');

    /* 直驱状态机：受控解析延迟复现「第一个解析完成前替换」（generation 晚回过滤）+ 中断自愈 */
    const unitDir = join(rig.root, 'unit');
    mkdirSync(unitDir, { recursive: true });
    const unitDb = new DatabaseSync(join(unitDir, 'stage.db'));
    const routes = {};
    let parseDelayMs = 0;
    let learnedNames = [];
    const unitDocs = {
      exportRoot: () => join(unitDir, 'exports'),
      learnFromDocx: (path, meta) => { learnedNames.push(meta.name); return { template: { id: 'template-unit-' + learnedNames.length, name: meta.name, kind: meta.kind || '其他' }, source_path: path } },
    };
    const buildMount = () => mountTemplateStaging({ effect() {} }, {
      db: unitDb,
      apiRoute: (path, methods, handler) => { routes[path] = handler },
      json: (body) => body,
      docs: unitDocs,
      extractDocxParagraphs: async () => { if (parseDelayMs) await sleep(parseDelayMs); return [{ type: 'field', key: '原告' }] },
    });
    buildMount();
    const unitPost = (path, body) => routes[path]({ method: 'POST', json: async () => body, url: 'http://unit/' });
    const unitList = async (sessionId) => routes['/templates/stage']({ method: 'GET', url: 'http://unit/?session_id=' + encodeURIComponent(sessionId) });
    const stageA = await unitPost('/templates/stage', { session_id: 'unit-sess', filename: '模板甲.docx', contentBase64: goodB64 });
    await sleep(30); // 甲的解析正卡在受控延迟中（未完成）
    parseDelayMs = 0;
    const stageB = await unitPost('/templates/stage', { session_id: 'unit-sess', filename: '模板乙.docx', contentBase64: goodB64 });
    assert.equal(stageA.staged.generation, 1);
    assert.equal(stageB.staged.generation, 2, '同会话上传 generation 自增');
    await sleep(400); // 甲的解析晚回
    const unitRows = (await unitList('unit-sess')).items;
    const rowA = unitRows.find((item) => item.id === stageA.staged.id), rowB = unitRows.find((item) => item.id === stageB.staged.id);
    assert.equal(rowA.status, 'discarded', '晚回过滤：被替换行不被旧任务回写');
    assert.equal(rowB.status, 'ready', '新 slot 行不受旧任务污染');
    await assert.rejects(() => unitPost('/templates/stage/commit', { id: rowA.id }), /替换/, '被替换行 commit 具名拒绝（直驱）');
    const unitCommitted = await unitPost('/templates/stage/commit', { id: rowB.id });
    assert.equal(unitCommitted.ok, true);
    assert.deepEqual(learnedNames, ['模板乙'], 'commit 才写正式模板（仅乙被采纳）');
    assert.equal(unitCommitted.source_revision, 2, '来源版本=采纳时 material_revision');
    // 中断自愈（重启/取消语义）：无主 staged 行标 error 可重试
    const stamp = new Date().toISOString();
    unitDb.prepare(`INSERT INTO template_stagings (id, session_id, material_revision, generation, status, error_code, file_path, file_name, created_at, updated_at)
      VALUES ('stage-stale', 'unit-sess', 3, 3, 'staged', '', 'D:/nowhere/模板丙.docx', '模板丙.docx', ?, ?)`).run(stamp, stamp);
    buildMount(); // 新实例=重启后任务失忆
    const healed = (await unitList('unit-sess')).items.find((item) => item.id === 'stage-stale');
    assert.equal(healed.status, 'error');
    assert.ok(/PARSE_INTERRUPTED/.test(healed.error_code), '重启后无主 staged 行标中断可重试: ' + healed.error_code);
    const healedRetry = await unitPost('/templates/stage/retry', { id: 'stage-stale' });
    assert.equal(healedRetry.ok, true);
    assert.equal(healedRetry.staged.generation, 4, 'retry 换代次');
    let healedRow;
    for (let deadline = Date.now() + 5_000; ; await sleep(100)) {
      healedRow = (await unitList('unit-sess')).items.find((item) => item.id === 'stage-stale');
      if (healedRow.status !== 'staged' || Date.now() > deadline) break; // 等补跑的解析任务落账
    }
    assert.equal(healedRow.status, 'error', '缺件文件重试如实 error（不假 ready）');

    /* 检查入口：convert 真实链路不回归（合成 .doc） */
    const sampleDoc = join(fixtureRoot, 'legacy-sample.doc');
    writeFileSync(sampleDoc, Buffer.from('legacy synthetic doc bytes', 'utf8'));
    const convertOut = readJson(await spawnJson([WORKER, 'convert', '--input', sampleDoc], {}, 120_000));
    logs.push('convert 输出 status=' + convertOut?.status + ' converter=' + convertOut?.converter);
    console.log('[P01-W11] convert 输出 status=' + convertOut?.status + ' converter=' + convertOut?.converter);
    assert.ok(convertOut && (convertOut.status === 'ok' || convertOut.status === 'unsupported'), 'convert 产出诚实 JSON');
    if (convertOut.status === 'ok') assert.ok(existsSync(convertOut.output), 'convert 产物真实落盘');
    else assert.equal(convertOut.marker, 'JUSCITE_DOCUMENT_UNSUPPORTED', 'convert 无可用转换器时带 marker');

    console.log('P01-W11 证据：\n' + logs.join('\n'));
  } finally {
    await rig.close();
  }
});

