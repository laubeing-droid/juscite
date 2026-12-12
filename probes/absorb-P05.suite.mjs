/** P05 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P05。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P05-W61', '法规库阅读页与法源读取（CSV 镜像、facets/效力、排序游标、更新口径）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { writeFileSync, mkdirSync, appendFileSync, mkdtempSync } = await import('node:fs');
  const { join, resolve, dirname } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const { sendJson } = await import('../runtime/dist/server/http-server.js');
  const { Router } = await import('../runtime/dist/server/router.js');
  const { mountLawLibraryModule } = await import('../runtime/dist/modules/law-library.js');
  const { createRequire } = await import('node:module');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

  // ---- 断网纪律：非 127.0.0.1 的 fetch 一律拒绝（probe-144 同款；全程已装镜像离线可用） ----
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => { if (!/^http:\/\/127\.0\.0\.1(?::\d+)?\//.test(String(url))) throw Error('probe blocks external network'); return nativeFetch(url, options) };

  // ---- 合成镜像（同名两版本 / 超 100 命中 / 单法 60 条含 20KB 长文本 / unknown·废止·未生效·已修改·失效 / 非闭集 SXX 码 / 全角字段 / 列缺失损坏行） ----
  const PREFIX = '1.2.156.3005.6-';
  const bodyOf = (gbrq, seq) => '04000000003000' + gbrq + String(seq).padStart(9, '0');
  const WJBS_A = PREFIX + bodyOf('20200101', 1); // 《测试管理条例》2020 版（01 有效）
  const WJBS_B = PREFIX + bodyOf('20250101', 2); // 《测试管理条例》2025 版（03 已修改，同名两版本）
  const SXX_CYCLE = ['01', '04', '02', '03', '05', '01', '04', '02', '03', '05', '', '99'];
  const mkMirror = (dir) => {
    mkdirSync(dir, { recursive: true });
    const docsHeader = 'WJBS,DE_01001,BT,FWZH,ZDJGMC,GBRQ,SXRQ,SHXRQ,SXX,DE_01018,FLFGDZWJFLDM,URL';
    const docs = [docsHeader];
    docs.push(`${WJBS_A},${bodyOf('20200101', 1)},测试管理条例,测试令第1号,国务院,20200101,20200601,,01,01,011,https://example.invalid/law-a`);
    docs.push(`${WJBS_B},${bodyOf('20250101', 2)},测试管理条例,测试令第2号,国务院,20250101,20250601,,03,03,011,`);
    for (let i = 1; i <= 120; i++) {
      const gbrq = String(20270000 - i), sxx = SXX_CYCLE[i % 12], body = bodyOf(gbrq, 100 + i);
      docs.push(`${PREFIX + body},${body},检索关键词法第${i}号,测试发〔${gbrq}〕${i}号,测试机关${i},${gbrq},${gbrq},,${sxx},${sxx},020,`);
    }
    docs.push(`${PREFIX + bodyOf('20260301', 300)},${bodyOf('20260301', 300)},全角字段测试办法,全角令ＴＥＳＴ,国务院（全角ＴＥＳＴ）,20260301,20260901,,01,01,030,`);
    docs.push('BRK,WJBS-BROKEN'); // 损坏行（列缺失）：跳过并计数，不让检索失败
    writeFileSync(join(dir, 'legal_documents.csv'), docs.join('\n') + '\n');
    const contents = ['DE_01001,DE_02001,DE_02002'];
    for (let n = 1; n <= 60; n++) {
      const text = n === 60 ? '长'.repeat(20000) : `第${n}条合成条文内容，用于条文完整性验证。`;
      contents.push(`${bodyOf('20200101', 1)},第${n}条,${text}`);
    }
    contents.push(`${bodyOf('20250101', 2)},第1条,2025 版修订条文。`);
    writeFileSync(join(dir, 'legal_contents.csv'), contents.join('\n') + '\n');
    writeFileSync(join(dir, 'legal_relations.csv'), 'DE_03001,DE_03002,DE_03003,DE_03004\n');
    writeFileSync(join(dir, 'legal_sources.csv'), 'SOURCE_ID,SOURCE_NAME\nsrc-1,合成来源\n');
    writeFileSync(join(dir, 'SHA256SUMS'), Array.from({ length: 5 }, (_, i) => `hash${i}  file${i}\n`).join(''));
  };

  // ---- R 模块挂在本包 extra 面（legal 插件经受限本机请求取可信 root） ----
  const makeExtra = (mirrorDir, lawsDb) => {
    const lawRouter = new Router();
    mountLawLibraryModule(lawRouter, { dbPath: lawsDb, ...(mirrorDir ? { mirrorRoot: mirrorDir } : {}) });
    return async (req, res, url) => {
      if (!url.pathname.startsWith('/v1/juscite.law.library/')) return false;
      const chunks = []; for await (const c of req) chunks.push(c);
      const bodyText = Buffer.concat(chunks).toString('utf8');
      const route = lawRouter.resolve(req.method, url.pathname);
      if (!route || route === 'method_mismatch') return sendJson(res, 404, { message: 'law route missing' }), true;
      try { sendJson(res, 200, await route.handler({}, { params: route.params, query: url.searchParams }, bodyText ? JSON.parse(bodyText) : undefined)) }
      catch (error) { sendJson(res, error.status || 500, { code: error.code, message: error.message }) }
      return true;
    };
  };

  const workRoot = mkdtempSync(join(repo, 'probes/out', 'law61-'));
  const mirrorDir = join(workRoot, 'mirror');
  mkMirror(mirrorDir);
  const rig = await absorbRig({ plugins: ['legal'], extra: makeExtra(mirrorDir, join(workRoot, 'laws.db')), domain: 'legal' });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  try {
    // 真实客户端 lawApi（node 直连源文件，无 react 依赖；打 rig 回环）
    const { createLawApi, citationText } = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/legal/client/law-api.js')).href);
    const runtimeRequest = async (path, method = 'GET', body) => {
      await sleep(0);
      const response = await nativeFetch(rig.base + path, { method, ...(body === undefined ? {} : { body, headers: { 'content-type': 'application/json' } }) });
      return { ok: response.ok, status: response.status, body: await response.text() };
    };
    const lawApi = createLawApi(runtimeRequest);
    const status = await lawApi.status();
    assert.equal(status.available, true, '已装合成镜像：status.available=true（缺镜像态另测）');

    // ① 页面真实渲染（LawLibraryView 经真实 React SSR；law-library.css 经构建器内联）
    const shellRequire = createRequire(join(repo, 'shell-source/package.json'));
    const { build } = shellRequire('esbuild');
    const ssrEntry = join(rig.root, 'law-view-ssr-entry.mjs');
    writeFileSync(ssrEntry, [
      `globalThis.window = { localStorage: { getItem: () => null, setItem: () => {} } }`,
      `import React from 'react'`,
      `import { renderToStaticMarkup } from 'react-dom/server'`,
      `import { LawLibraryView } from ${JSON.stringify(join(repo, 'plugins/dsh-engine/legal/client/law-library-view.js').replaceAll('\\', '/'))}`,
      `globalThis.__lawViewHtml = renderToStaticMarkup(React.createElement(LawLibraryView, { lawApi: {} }))`,
    ].join('\n'));
    await build({ entryPoints: [ssrEntry], outfile: join(rig.root, 'law-view-ssr.cjs'), bundle: true, format: 'cjs', platform: 'node', jsx: 'automatic', nodePaths: [join(repo, 'shell-source/node_modules')], loader: { '.css': 'empty' }, logLevel: 'warning' });
    await import(pathToFileURL(join(rig.root, 'law-view-ssr.cjs')).href);
    const html = globalThis.__lawViewHtml;
    assert.ok(html.includes('juscite-law-library') && html.includes('法律法规') && html.includes('本机法规镜像 · lccc 唯一入口') && html.includes('正在读取法规镜像状态'), '页面真实渲染：LawLibraryView SSR 首屏输出根类/标题/镜像口径/安装态齐全');

    // ② 来源点击只走 http(s)，未知 URI 不执行
    const opens = [];
    globalThis.window = { dsGui: { openExternal: (u) => opens.push(u) } };
    const apiForOpen = createLawApi(async () => ({ ok: true, status: 200, body: '{}' }));
    apiForOpen.openSource({ url: 'javascript:alert(1)' }); apiForOpen.openSource({}); apiForOpen.openSource({ url: 'https://example.invalid/a' });
    assert.ok(opens.length === 1 && opens[0] === 'https://example.invalid/a', '来源点击经现壳允许的 http(s) 打开，未知 URI 不执行');

    // ③ 同名两版本详情不串；引用用具体 WJBS+asOf
    const sameName = await lawApi.search({ q: '测试管理条例', status: 'all' });
    assert.ok(sameName.total === 2 && new Set(sameName.items.map(r => r.id)).size === 2 && sameName.items.every(r => r.title === '测试管理条例'), `同名两版本：检索出 2 条不同 WJBS（got ${sameName.total}）`);
    const [hitA, hitB] = sameName.items;
    const docA = await lawApi.get({ id: WJBS_A });
    const docB = await lawApi.get({ id: WJBS_B });
    assert.ok(docA.documentNumber === '测试令第1号' && docB.documentNumber === '测试令第2号' && docA.status === '01' && docB.status === '03' && docA.id !== docB.id, '同名两版本详情不串：各自文号/效力键');
    const gateA = await lawApi.get({ id: WJBS_A, asOf: '20260101' });
    assert.ok(gateA.citation.decision === 'ALLOWED' && gateA.citation.signs_current === true && citationText(gateA, gateA.citation, '20260101').includes(WJBS_A) && citationText(gateA, gateA.citation, '20260101').includes('20260101'), '闸允许 + 引用单含具体 WJBS 与 asOf');

    // ④ 超 100 命中翻到最后一条 + 过滤总数=真实命中 + 不同 pageSize 拼接一致
    const page1 = await lawApi.search({ q: '检索关键词', status: 'all', pageSize: 50 });
    assert.ok(page1.total === 120 && page1.items.length === 50 && page1.nextCursor, `超 100 命中：过滤后真总数 120、首页 50 条带游标（got total=${page1.total}）`);
    const page2 = await lawApi.search({ q: '检索关键词', status: 'all', pageSize: 50, page: 2 });
    const page3 = await lawApi.search({ q: '检索关键词', status: 'all', pageSize: 50, page: 3 });
    const ids50 = [...page1.items, ...page2.items, ...page3.items].map(r => r.id);
    assert.ok(ids50.length === 120 && new Set(ids50).size === 120 && !page3.nextCursor, `翻到第 101+ 条：三页拼满 120 无重漏、游标在末页穷尽（got ${ids50.length}/${new Set(ids50).size}）`);
    const ids30 = [];
    for (let p = 1; p <= 4; p++) ids30.push(...(await lawApi.search({ q: '检索关键词', status: 'all', pageSize: 30, page: p })).items.map(r => r.id));
    assert.ok(ids30.length === 120 && JSON.stringify(ids30) === JSON.stringify(ids50), '不同 pageSize（30/50）拼接 ID 序列一致无重漏（确定性全序）');

    // ⑤ facets 口径 + unknown 独立组不冒现行 + 未核不转现行
    const facetsAll = await lawApi.facets();
    assert.ok(facetsAll.scope === 'all' && facetsAll.documents === 123 && facetsAll.skipped === 1, `facets 全库口径：documents=123（损坏行跳过计数 skipped=1，got ${facetsAll.documents}/${facetsAll.skipped}）`);
    const facetsUnknown = await lawApi.facets({ status: 'unknown' });
    const searchUnknown = await lawApi.search({ q: '检索关键词', status: 'unknown' });
    assert.ok(facetsUnknown.scope === 'filtered' && facetsUnknown.documents === 20 && facetsUnknown.effectivity.unknown === 20 && searchUnknown.total === facetsUnknown.documents, `筛选联动口径一致：unknown facets=20 且 search total 与之相等（got ${facetsUnknown.documents}/${searchUnknown.total}）`);
    const wjbsUnknown = PREFIX + bodyOf(String(20270000 - 10), 110); // i=10 → SXX=''（未标注组）
    const docUnknown = await lawApi.get({ id: wjbsUnknown });
    assert.ok(docUnknown.status === 'unknown' && docUnknown.citation.decision === 'UNKNOWN' && docUnknown.citation.signs_current === false, 'unknown 行：独立组不显示现行（闸 UNKNOWN fail-closed、signs_current=false）');
    const facetsByCode = await lawApi.facets();
    assert.ok(facetsByCode.categories.length > 0 && facetsByCode.categories.every(c => c.label.includes('未核')), 'SXX/文件类型原码无已核字典：显示原码+未核，不赋义');

    // ⑥ 带 asOf 走效力闸：缺时点/未到施行/已修改各具名，不允许不作现行引文复制
    const noAsOf = await lawApi.get({ id: WJBS_A });
    assert.ok(noAsOf.citation.decision === 'UNKNOWN' && noAsOf.citation.code === 'AS_OF_REQUIRED_FAIL_CLOSED', '缺 asOf：闸 fail-closed UNKNOWN');
    const beforeEffective = await lawApi.get({ id: WJBS_A, asOf: '20190101' });
    assert.ok(beforeEffective.citation.decision === 'BLOCKED' && beforeEffective.citation.code === 'NOT_YET_IN_FORCE_AT_AS_OF', '早于施行日：BLOCKED');
    const superseded = await lawApi.get({ id: WJBS_B, asOf: '20260101' });
    assert.ok(superseded.citation.decision === 'BLOCKED' && superseded.citation.code === 'SUPERSEDED_NOT_CITABLE' && citationText(superseded, superseded.citation, '20260101').includes('不得作为现行引文'), '已修改版本：BLOCKED 且引用单文案明确不作为现行引文');
    const repealedRow = PREFIX + bodyOf(String(20270000 - 1), 101);
    const repealed = await lawApi.get({ id: repealedRow, asOf: '20270101' });
    assert.ok(repealed.citation.decision === 'BLOCKED' && repealed.citation.code === 'ABOLISHED_NOT_CITABLE', '已废止（04）：检索到也不许引');
    const notYet = await lawApi.get({ id: PREFIX + bodyOf(String(20270000 - 2), 102), asOf: '20260101' });
    assert.ok(notYet.citation.decision === 'BLOCKED' && notYet.status === '02', '未生效（02）：BLOCKED');

    // ⑦ 断网可用已装镜像：本段全程 fetch 拦非回环（上述断言即离线证据）；status 完整态显式核验
    assert.ok(status.complete === true && status.shaEntries === 5 && status.dataVersion && status.files.length === 5, `离线读已装镜像：快照完整（files=${status.files.length} shaEntries=${status.shaEntries} 指纹=${status.dataVersion}）`);

    // ⑧ 镜像变化：游标明确过期重查，不混用两版本
    appendFileSync(join(mirrorDir, 'legal_documents.csv'), 'XX');
    await assert.rejects(() => lawApi.search({ q: '检索关键词', status: 'all', pageSize: 50, page: 2 }), (error) => error.code === 'law_mirror_cursor_stale' && /过期/.test(error.message), '镜像变化后旧游标：409 明确过期，不混用两版本');
    const fresh = await lawApi.search({ q: '检索关键词', status: 'all', pageSize: 50 });
    assert.ok(fresh.total === 120 && fresh.page === 1, '过期后重查：page=1 正常（追加残行不命中不计）');

    // ⑨ 超长行/全角字段行：单法 60 条完整读 + 全角机关可筛
    const docALong = await lawApi.get({ id: WJBS_A });
    assert.ok(docALong.articleCount === 60 && docALong.articles.length === 60 && !docALong.capped && docALong.articles[59].content.includes('长'.repeat(100)) && docALong.sourceUrl === 'https://example.invalid/law-a', '单法超 50 条文翻到末尾：60 条完整无截断；URL 列出面给来源');
    const fullwidth = await lawApi.search({ q: '全角字段', authority: '全角ＴＥＳＴ' });
    assert.ok(fullwidth.total === 1 && fullwidth.items[0].issuingAuthority === '国务院（全角ＴＥＳＴ）', '全角字段行：authority 筛选命中');

    // ⑩ 更新只走现有三入口：update 面可读；check 未配 opsBase 具名失败不伪报
    const updateState = await lawApi.updateStatus();
    assert.ok(typeof updateState.phase === 'string', `现有 GET /update 状态面可读（phase=${updateState.phase}）`);
    await assert.rejects(() => lawApi.updateCheck(), (error) => /not configured|未配置/.test(error.message), '未配 opsBase：update/check 具名失败，不伪报 available');

    // ⑪ 重启恢复：插件重挂（游标链清空）后同页请求结果一致
    const beforeReopen = await lawApi.search({ q: '检索关键词', status: 'all', pageSize: 50, page: 2 });
    await rig.reopen();
    const afterReopen = await lawApi.search({ q: '检索关键词', status: 'all', pageSize: 50, page: 2 });
    assert.ok(JSON.stringify(afterReopen.items.map(r => r.id)) === JSON.stringify(beforeReopen.items.map(r => r.id)) && afterReopen.total === 120, '重启恢复：游标链重建后第 2 页 ID 序列与重开前一致');

    // ⑫ 缺镜像：显示真实安装/失败状态，不要求 channel 账号；禁用后请求面卸载
    await rig.close();
    const rig2 = await absorbRig({ plugins: ['legal'], extra: makeExtra(null, join(workRoot, 'laws2.db')), domain: 'legal' });
    try {
      const runtimeRequest2 = async (path, method = 'GET', body) => {
        const response = await nativeFetch(rig2.base + path, { method: method || 'GET', ...(body === undefined ? {} : { body, headers: { 'content-type': 'application/json' } }) });
        return { ok: response.ok, status: response.status, body: await response.text() };
      };
      const lawApi2 = createLawApi(runtimeRequest2);
      const status2 = await lawApi2.status();
      assert.ok(status2.available === false && status2.complete === false && typeof status2.error === 'string' && status2.error.length > 0, `缺镜像：真实失败状态（error=${status2.error.slice(0, 40)}…），无 channel 账号要求`);
      await assert.rejects(() => lawApi2.search({ q: '检索关键词' }), (error) => error.status === 503, '缺镜像检索：503 具名（law_mirror_unavailable）');
      assert.ok(!!rig2.host.connectionFetchResolve('/api/juscite-legal/laws/status'), '禁用前：法律请求面已注册');
      await rig2.host.disposeAllAsync();
      assert.ok(!rig2.host.connectionFetchResolve('/api/juscite-legal/laws/status'), '禁用（dispose）后：页请求面卸载');
    } finally { await rig2.close(); }
  } finally {
    globalThis.fetch = nativeFetch;
    delete globalThis.window;
    delete globalThis.__lawViewHtml;
    try { if (rig.server.listening) { rig.server.closeAllConnections(); await new Promise(r => rig.server.close(r)); } await rig.host.disposeAllAsync(); } catch {}
  }
});

section('P05-W16', '法规深研：单代理/严格编排、研究记录、质量门、就绪门、四开关、一次性回退', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { resolve, dirname, join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { readFileSync } = await import('node:fs');
  const { openStore } = await import('../runtime/dist/store/db.js');
  const { EventBus } = await import('../runtime/dist/server/events.js');
  const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js');
  const { RuntimeApiError } = await import('../runtime/dist/contract/types.js');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const researchClientSource = readFileSync(join(repo, 'plugins/dsh-engine/workspace/client/research-client.js'), 'utf8');

  // ---- fake turn transport：/v1/threads* 全部在探针内合成（不调真实模型） ----
  let threadSeq = 0, turnSeq = 0;
  const capturedTurns = [];   // {threadId,turnId,prompt,toolPolicy}
  const interrupts = [];
  const docsCreates = [];
  let readinessFixture = { ready: false, issue: 'not_installed', title: '未安装案例 MCP', providers: [], guidance: '合成 fixture' };
  let lawStatusFails = false;
  let docsSaveFails = false;
  let scene = 'normal';
  const synthCandidates = JSON.stringify({ query: '测试管理条例', items: [
    { id: 'LAW-001', title: '测试管理条例', document_number: '测试令第1号', rank: 1, match_score: 0.9, status: '01', matched_queries: ['测试管理条例'], article_no: '第一条', source_url: '' },
  ] });
  const synthReads = JSON.stringify({ requests: [
    { law_id: 'LAW-001', title: '测试管理条例', document_number: '测试令第1号', status: '01', content_availability: 'full_text', source_url: '',
      articles: [{ article_no: '第一条', content: '第一条 为了测试法规深研质量门，特制定本条例。合成长文正文用于连续原文核验，效力状态为现行有效。' }] },
  ] });
  const goodReport = '# 法规深研报告\n\n## 一、结论与适用前提\n\n依据《测试管理条例》第一条，合成结论成立。\n\n适用前提：主体为合成主体。';
  const fakeReport99 = '# 法规深研报告\n\n依据 [资料99] 与《不存在条例》作出结论。';
  const sseFrame = (turnId, seq, kind, data) => `data: ${JSON.stringify({ seq, kind, data, threadId: 'thread-synth', turnId })}\n\n`;
  const scenes = {
    normal: (turnId, attempt = 0) => [
      { kind: 'item_created', data: { item: { kind: 'tool_call', callId: 'c1', toolName: 'search_laws_batch', arguments: { queries: ['测试管理条例'] } } } },
      { kind: 'tool_call_finished', data: { toolName: 'search_laws_batch', callId: 'c1', item: { output: synthCandidates, isError: false } } },
      { kind: 'item_created', data: { item: { kind: 'tool_call', callId: 'c2', toolName: 'get_law_articles_batch', arguments: { requests: [{ law_id: 'LAW-001', article_nos: ['第一条'] }] } } } },
      { kind: 'tool_call_finished', data: { toolName: 'get_law_articles_batch', callId: 'c2', item: { output: synthReads, isError: false } } },
      { kind: 'assistant_text_delta', data: { item: { text: goodReport } } },
      { kind: 'usage', data: { model: 'synthetic/main', usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 } } },
      { kind: 'turn_completed', data: {} },
    ],
    fakeCitationThenGood: (turnId, attempt = 0) => attempt === 0
      ? [
        { kind: 'assistant_text_delta', data: { item: { text: fakeReport99 } } },
        { kind: 'usage', data: { model: 'synthetic/main', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } } },
        { kind: 'turn_completed', data: {} },
      ]
      : scenes.normal(turnId, 1),
    searchOnly: (turnId, attempt = 0) => [
      { kind: 'item_created', data: { item: { kind: 'tool_call', callId: 'c1', toolName: 'search_laws_batch', arguments: { queries: ['测试管理条例'] } } } },
      { kind: 'tool_call_finished', data: { toolName: 'search_laws_batch', callId: 'c1', item: { output: synthCandidates, isError: false } } },
      { kind: 'assistant_text_delta', data: { item: { text: goodReport } } },
      { kind: 'usage', data: { model: 'synthetic/main', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } } },
      { kind: 'turn_completed', data: {} },
    ],
    emptyReport: (turnId, attempt = 0) => [
      { kind: 'usage', data: { model: 'synthetic/main', usage: { promptTokens: 1, completionTokens: 0, totalTokens: 1 } } },
      { kind: 'turn_completed', data: {} },
    ],
  };
  scenes.slowNormal = scenes.normal; // 同 normal 帧序，仅帧间隔放慢（streamScenes 按 scene 取 delay）
  const streamScenes = (res, turnId) => {
    const frames = (scenes[scene] ?? scenes.normal)(turnId, 0);
    const delayMs = scene === 'slowNormal' ? 300 : 5; // 慢场景：停止发生在回合进行中（真实 interrupt）
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    let i = 0;
    const step = () => {
      if (i >= frames.length) { res.end(); return }
      res.write(sseFrame(turnId, i + 1, frames[i].kind, frames[i].data));
      i += 1;
      setTimeout(step, delayMs);
    };
    step();
  };
  const collect = async (req) => { const chunks = []; for await (const c of req) chunks.push(c); return Buffer.concat(chunks).toString('utf8') };
  const sendJsonRaw = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) };
  const makeExtra = () => async (req, res, url) => {
    const p = url.pathname;
    if (p === '/v1/juscite.mcp.center/readiness') { sendJsonRaw(res, 200, readinessFixture); return true }
    if (p === '/v1/juscite.law.library/status') { if (lawStatusFails) { sendJsonRaw(res, 500, { message: '合成：法库不可用' }) } else { sendJsonRaw(res, 200, { available: true }) } return true }
    if (p === '/api/juscite-docs/documents/create') {
      const body = JSON.parse((await collect(req)) || '{}');
      if (docsSaveFails) { sendJsonRaw(res, 500, { message: '合成：docs 保存失败' }); return true }
      docsCreates.push(body);
      sendJsonRaw(res, 200, { ok: true, document: { id: 'document-synth-' + docsCreates.length } });
      return true;
    }
    if (p === '/v1/threads' && req.method === 'POST') { await collect(req); threadSeq += 1; sendJsonRaw(res, 200, { id: 'thread-synth-' + threadSeq, title: '法规深研', mode: 'agent' }); return true }
    const turnMatch = /^\/v1\/threads\/([^/]+)\/turns$/.exec(p);
    if (turnMatch && req.method === 'POST') {
      const body = JSON.parse((await collect(req)) || '{}');
      turnSeq += 1;
      const turnId = 'turn-synth-' + turnSeq;
      capturedTurns.push({ threadId: turnMatch[1], turnId, prompt: body.prompt, toolPolicy: body.toolPolicy });
      sendJsonRaw(res, 200, { threadId: turnMatch[1], turnId, status: 'running' });
      return true;
    }
    const eventMatch = /^\/v1\/threads\/([^/]+)\/events$/.exec(p);
    if (eventMatch && req.method === 'GET') {
      const turn = capturedTurns[capturedTurns.length - 1];
      streamScenes(res, turn?.turnId ?? 'turn-synth-0');
      return true;
    }
    const interruptMatch = /^\/v1\/threads\/([^/]+)\/turns\/([^/]+)\/interrupt$/.exec(p);
    if (interruptMatch && req.method === 'POST') { await collect(req); interrupts.push({ threadId: interruptMatch[1], turnId: interruptMatch[2] }); sendJsonRaw(res, 200, { ok: true, discard: false }); return true }
    return false;
  };

  const rig = await absorbRig({ plugins: ['workspace'], extra: makeExtra(), domain: 'workspace' });
  const nativeFetch = globalThis.fetch;
  try {
    const request = async (path, body) => {
      const response = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-workspace' + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    };
    const pollRun = async (runId, timeoutMs = 20000) => {
      const deadline = Date.now() + timeoutMs;
      let run = null;
      while (Date.now() < deadline) {
        const value = await request('/research/run?id=' + encodeURIComponent(runId));
        run = value.body.run;
        if (!['running', 'stopping'].includes(run.status)) return run;
        await new Promise(r => setTimeout(r, 150));
      }
      return run;
    };

    // ---- 动作1（普通模式：首轮→读源→报告成稿）＋预期①同 rrId/原始问题/allow 白名单 ----
    scene = 'normal'; readinessFixture = { ready: false, issue: 'not_installed', title: '未安装案例 MCP', providers: [], guidance: '合成' };
    const started = await request('/research/run', { caseId: '', request: '合成研究问题：测试管理条例第一条的适用前提？', mode: 'normal', scope: { caseMaterials: true, localKnowledge: true, web: false, jurisdiction: '' } });
    assert.equal(started.status, 200, '普通研究发起 200');
    const runId = started.body.run.id;
    const run1 = await pollRun(runId);
    assert.equal(run1.status, 'partial', `普通 run 终态 partial（矩阵级核验只到索引层，如实不标 verified；got ${run1.status}，error=${run1.error ?? ''}）`);
    const firstTurn = capturedTurns[0];
    assert.ok(firstTurn.prompt.includes('合成研究问题') && firstTurn.prompt.includes(run1.rrId), '首轮提示词含原始问题与研究记录 id（同 rrId 同原始问题）');
    assert.ok(Array.isArray(firstTurn.toolPolicy?.allow) && firstTurn.toolPolicy.allow.includes('search_laws_batch') && !firstTurn.toolPolicy.allow.includes('mcp_call'), `toolPolicy allow 白名单形态透传且不含通用 mcp_call（allow=${JSON.stringify(firstTurn.toolPolicy)}）`);
    const events1 = await request('/research/event?runId=' + encodeURIComponent(runId));
    assert.ok(events1.body.items.length >= 2 && events1.body.items.every(e => typeof e.raw === 'string' || typeof e.tool === 'string'), `工具事件完整留存（含 raw 全 JSON；items=${events1.body.items.length} total_chars=${events1.body.total_chars}）`);
    assert.ok(!JSON.stringify(events1.body).includes('[object Object]'), '研究记录序列化无 [object Object]');
    assert.equal(docsCreates.length, 1, '报告经 docs create 只建一次文书');
    assert.ok((run1.quality?.gaps ?? []).length > 0, '质量门缺口逐条返回');
    assert.ok(typeof run1.quality?.diagnostics?.minimumDiscoverySearches === 'number' && run1.quality.status !== 'draft', 'minimumDiscoverySearches 仅诊断不设门槛（只搜一轮不因次数被拒）');

    // ---- 停止（真实后台 turn 终结）＋恢复（同 rrId 不重复首轮查询）----
    // 慢场景发起一个仍在进行中的 run，停止必须真实 interrupt 后台回合。
    scene = 'slowNormal';
    const stoppable = await request('/research/run', { request: '合成：可停止的慢速研究', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const stoppableId = stoppable.body.run.id;
    await new Promise(r => setTimeout(r, 700));
    const stopRes = await request('/research/stop', { runId: stoppableId });
    assert.equal(stopRes.body.ok, true, '停止请求受理');
    const stoppedRun = await pollRun(stoppableId, 8000);
    assert.ok(interrupts.length >= 1, `停止触发真实后台 turn interrupt（interrupts=${interrupts.length}），不是只停 SSE`);
    assert.equal(stoppedRun.status, 'cancelled', `停止后 run 如实 cancelled（got ${stoppedRun.status}）`);
    scene = 'normal';
    const resumed = await request('/research/run', { resumeRunId: stoppableId });
    assert.equal(resumed.status, 200, '恢复受理（同 runId）');
    const run2 = await pollRun(stoppableId);
    assert.equal(run2.rrId, stoppedRun.rrId, '恢复后同一 rrId（同研究记录续做）');
    const resumeTurn = capturedTurns[capturedTurns.length - 1];
    assert.ok(resumeTurn.prompt.includes('继续中断任务') || resumeTurn.prompt.includes('恢复'), '恢复提示词沿中断继续（不重做首轮）');

    // ---- 动作3（就绪门六种 fixture）＋预期③无 Key/401/无结果不凭记忆生成案号 ----
    const fixtures = [
      { ready: false, issue: 'not_installed', title: '未安装案例 MCP', providers: [], guidance: '' },
      { ready: false, issue: 'disabled', title: '案例 MCP 已停用', providers: [{ id: 'yuandian', name: '元典', status: '已停用' }], guidance: '' },
      { ready: false, issue: 'missing_key', title: '案例 MCP 未配置凭据', providers: [{ id: 'yuandian', name: '元典', status: '缺少凭据' }], guidance: '' },
      { ready: false, issue: 'connecting', title: '案例 MCP 尚未连接完成', providers: [{ id: 'yuandian', name: '元典', status: '连接中' }], guidance: '' },
      { ready: false, issue: 'needs_auth', title: '案例 MCP 的 Key 无效或已过期', providers: [{ id: 'yuandian', name: '元典', status: '凭据无效或需要授权' }], guidance: '' },
      { ready: true, title: '案例 MCP 已连接', providers: [{ id: 'yuandian', name: '元典', status: '已连接' }], guidance: '' },
    ];
    for (const fixture of fixtures) {
      readinessFixture = fixture; scene = 'normal';
      const value = await request('/research/run', { request: '合成：判例检索问题（类案）？', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
      const run = await pollRun(value.body.run.id);
      const got = run.caseReadiness?.ready === true ? 'ready' : (run.caseReadiness?.issue ?? 'unknown');
      assert.equal(got, fixture.ready ? 'ready' : fixture.issue, `就绪门六态原样呈现（fixture=${fixture.issue || 'ready'} → run=${got}）`);
      assert.equal(run.status === 'running', false, '就绪门不可用不阻塞研究推进（无母本订阅/无案例 MCP 不卡长研究）');
    }

    // ---- 动作4（伪引用触发一次性 fallback）＋预期④两 turn usage 分账/零替补 ----
    scene = 'fakeCitationThenGood';
    const withFallback = await request('/research/run', { request: '合成：fallback 场景（伪引用拒收）', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' }, fallbackModelId: 'synthetic-fallback-model' });
    const fbRun = await pollRun(withFallback.body.run.id);
    const fbTurns = capturedTurns.filter(t => t.prompt.includes('fallback 场景'));
    assert.equal(fbTurns.length, 2, `伪引用拒收后恰好一次 fallback（2 个真实 turn；got ${fbTurns.length}）`);
    assert.ok(fbRun.turns?.length === 2 && fbRun.turns.every(t => typeof t.usage?.totalTokens === 'number'), `两个 turn 的 usage 分账（turns=${JSON.stringify(fbRun.turns?.map(t => t.usage))}）`);
    assert.equal(fbRun.fallback?.retriedOnce, true, 'fallback 标记 retriedOnce（至多一次）');
    scene = 'fakeCitationThenGood';
    const noFallback = await request('/research/run', { request: '合成：无 fallback 配置场景', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const nfRun = await pollRun(noFallback.body.run.id);
    assert.equal(nfRun.fallback?.retriedOnce, false, '未配置 fallbackModelId：不自动二调（零替补）');
    const nfTurns = capturedTurns.filter(t => t.prompt.includes('无 fallback 配置场景'));
    assert.equal(nfTurns.length, 1, `无 fallback 配置只发一次 turn（got ${nfTurns.length}）`);

    // ---- 动作5（四开关单独与组合）＋预期⑤禁网/禁本地库/法域 unavailable ----
    scene = 'normal';
    const scopeRunA = await request('/research/run', { request: '合成：禁本地库开关', mode: 'normal', scope: { caseMaterials: true, localKnowledge: false, web: false, jurisdiction: '' } });
    const runA = await pollRun(scopeRunA.body.run.id);
    assert.ok(runA.policy === 'none' || (runA.policy.allow ?? []).every(id => !id.includes('search_laws') && !id.includes('get_law')), `禁本地库：allow 不含法库检索工具（不读库；policy=${JSON.stringify(runA.policy)}）`);
    const scopeRunB = await request('/research/run', { request: '合成：禁本案材料开关', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const runB = await pollRun(scopeRunB.body.run.id);
    assert.ok(runB.policy !== 'none' && !(runB.policy.allow ?? []).includes('case_files_list') && (runB.policy.allow ?? []).includes('search_laws_batch'), '禁本案材料：allow 不含案卷工具，本地法库仍可用');
    lawStatusFails = true;
    const scopeRunC = await request('/research/run', { request: '合成：法域过滤', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '不存在的法域' } });
    const runC = await pollRun(scopeRunC.body.run.id);
    assert.equal(runC.scope.jurisdictionStatus, 'unavailable', '法域无库显示 unavailable（不冒充）');
    lawStatusFails = false;

    // ---- 动作6（A0909 replace）：P04 A1229 未就位 → 只按普通增量流运行，不假造 replace ----
    assert.ok(researchClientSource.includes('handleReplaceFrame') && researchClientSource.includes('revision'), 'A0909 replace 处理就绪（清空重流/整体替换 sources/旧 revision 迟到丢弃的代码在位）');
    assert.equal(run1.replacedFrame, undefined, '未就位时不假造 replace 帧（本轮走普通增量流）');

    // ---- 动作7（异常路径）＋预期⑦保存失败/报告为空保 draft 不标 done ----
    scene = 'emptyReport';
    const emptyRun = await request('/research/run', { request: '合成：空报告场景', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const erRun = await pollRun(emptyRun.body.run.id);
    assert.equal(erRun.status, 'draft', `最终报告为空保 draft 不标 done（got ${erRun.status}）`);
    scene = 'normal'; docsSaveFails = true;
    const saveFailRun = await request('/research/run', { request: '合成：保存失败场景', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const sfRun = await pollRun(saveFailRun.body.run.id);
    docsSaveFails = false;
    assert.equal(sfRun.status, 'draft', `保存失败不推进 SUCCEEDED，保 draft（got ${sfRun.status}）`);
    assert.ok((sfRun.error ?? '').includes('保存失败') && typeof sfRun.partialReport === 'string' && sfRun.partialReport.length > 0, '保存失败保错误与 partial 正文');
    scene = 'searchOnly';
    const partialRun = await request('/research/run', { request: '合成：只搜未读场景', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const pRun = await pollRun(partialRun.body.run.id);
    assert.equal(pRun.quality?.status, 'partial', `只搜未读不算已核验完整（status=${pRun.quality?.status}）`);
    assert.ok((pRun.quality?.gaps ?? []).some(g => g.includes('未取得任何可引用正文')), '只搜未读的缺口逐条显示');

    // ---- 动作2（严格模式：多阶段编排与阶段恢复；同 runId 续做）----
    // fake transport 只会给 normal 报告（非 scope JSON），编排器的阶段请求会
    // 如实失败——本组断言对象是「多阶段确实逐阶段发出 + 记录锚回写 + 恢复受理」，
    // 阶段产出的矩阵级完成度属集成验收（真实模型）范围。
    scene = 'normal';
    const strictRun = await request('/research/run', { request: '合成：严格核验场景', mode: 'strict', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const strictId = strictRun.body.run.id;
    await new Promise(r => setTimeout(r, 2500));
    const strictTurns = capturedTurns.filter(t => t.prompt.includes('合成：严格核验场景') || t.prompt.includes('范围'));
    await pollRun(strictId, 30000);
    const strictRunState = (await request('/research/run?id=' + encodeURIComponent(strictId))).body.run;
    assert.ok(strictTurns.length >= 2, `严格模式逐阶段发出多个真实 turn（scope 规划等；got ${strictTurns.length}）`);
    assert.ok(strictRunState.rrId, `严格模式失败路径也回写 rrId（记录锚；rrId=${strictRunState.rrId}）`);
    const strictResume = await request('/research/run', { resumeRunId: strictId });
    assert.equal(strictResume.status, 200, '严格模式恢复受理（同 runId 续做）');
    await pollRun(strictId, 30000);
    const strictAfter = (await request('/research/run?id=' + encodeURIComponent(strictId))).body.run;
    assert.equal(strictAfter.rrId, strictRunState.rrId, '严格模式恢复后同一 rrId（同记录续做不重复建）');

    // ---- 并发互斥（必补场景）：同 run 串行单写者，写冲突被拒并提示 record_changed ----
    scene = 'normal';
    const noteRun = await request('/research/run', { request: '合成：笔记修订场景', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const nRun = await pollRun(noteRun.body.run.id);
    const note1 = await request('/research/note/update', { runId: nRun.id, section: 'findings', content: '合成笔记第一版。', expectedRevision: 0 });
    assert.equal(note1.status, 200, '首次笔记修订提交成功');
    const note2 = await request('/research/note/update', { runId: nRun.id, section: 'findings', content: '合成笔记过期版本。', expectedRevision: 0 });
    assert.equal(note2.body.code, 'record_changed', `同 revision 二次提交被拒并提示 record_changed（got status=${note2.status} code=${note2.body.code}）`);

    // ---- 预期①后半：runtime 真实门——空 allow/非法 allow 拒绝；目录恢复 ----
    const store = openStore(join(rig.root, 'tm.db'));
    const bus = new EventBus(store);
    const capturedDelegateInputs = [];
    const tm = new TurnManager(store, bus, { name: 'probe-stub', async execute(input) { capturedDelegateInputs.push({ toolPolicy: input.toolPolicy }); throw new Error('probe stub stop') }, async abort() {} }, 'never');
    store.createThread({ id: 'tm-thread', title: 't', status: 'idle', mode: 'agent' });
    // startTurn 是同步方法：非法 toolPolicy 在门口同步抛（assert.throws，非 rejects）
    assert.throws(() => tm.startTurn('tm-thread', { prompt: 'p', toolPolicy: { allow: [] } }), (error) => error instanceof RuntimeApiError && error.code === 'validation_error', '空 allow：runtime 门具名拒绝');
    assert.throws(() => tm.startTurn('tm-thread', { prompt: 'p', toolPolicy: { allow: ['has space'] } }), (error) => error instanceof RuntimeApiError && error.code === 'validation_error', '非法 allow（成员含空白）：具名拒绝');
    assert.throws(() => tm.startTurn('tm-thread', { prompt: 'p', toolPolicy: { allow: 'search_laws_batch' } }), (error) => error instanceof RuntimeApiError && error.code === 'validation_error', '非法 allow（非数组）：具名拒绝');
    const okTurn = tm.startTurn('tm-thread', { prompt: 'p1', toolPolicy: { allow: ['search_laws_batch'] } });
    assert.ok(okTurn.turnId, '合法 allow 正常接纳');
    store.createThread({ id: 'tm-thread-2', title: 't2', status: 'idle', mode: 'agent' });
    const plainTurn = tm.startTurn('tm-thread-2', { prompt: 'p2' });
    assert.ok(plainTurn.turnId || plainTurn.queued, '无 toolPolicy 的普通回合路径不受影响');
    await new Promise(r => setTimeout(r, 400));
    assert.deepEqual(capturedDelegateInputs.map(x => x.toolPolicy), [{ allow: ['search_laws_batch'] }, undefined], 'delegate 收到的 toolPolicy 与持久化一致（allow 原样、普通回合 undefined=目录恢复不残留）');

    // ---- M018 负向断言：无 13 分钟凭据预取；长研究不因无母本订阅阻塞 ----
    const researchSource = readFileSync(join(repo, 'plugins/dsh-engine/workspace/research.js'), 'utf8');
    const runnerSource = readFileSync(join(repo, 'plugins/dsh-engine/workspace/research/research-runner.js'), 'utf8');
    // M018 负向：无凭据预取/续期**代码**（来源头注释里的适配说明不算）；匹配调用形状
    assert.ok(!/ensureReady\s*(\?\.|\()/.test(researchSource) && !/ensureReady\s*(\?\.|\()/.test(runnerSource) && !runnerSource.includes('13 * 6e4') && !runnerSource.includes('13 * 60'), 'M018 负向：无 13 分钟凭据预取/母本订阅常驻代码');
    readinessFixture = { ready: false, issue: 'readiness_unavailable', title: '就绪门暂不可达', providers: [], guidance: '' };
    scene = 'normal';
    const timeoutRun = await request('/research/run', { request: '合成：就绪门不可达也照常研究', mode: 'normal', scope: { caseMaterials: false, localKnowledge: true, web: false, jurisdiction: '' } });
    const tRun = await pollRun(timeoutRun.body.run.id);
    assert.ok(tRun.status !== 'running', '长研究不因无母本订阅阻塞（就绪门不可达仍推进到终态）');
  } finally {
    globalThis.fetch = nativeFetch;
    try { if (rig.server.listening) { rig.server.closeAllConnections(); await new Promise(r => rig.server.close(r)); } await rig.host.disposeAllAsync(); } catch {}
  }
});

section('P05-W21', '网络检索：预算/隐私确认/provider 注册限流/provider 原生档位', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createServer } = await import('node:http');
  const { resolve, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { readFileSync } = await import('node:fs');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const wr = await import('../plugins/dsh-engine/workspace/web-research.mjs');
  const ws = await import('../plugins/dsh-engine/workspace/web-search.js');
  const native = await import('../runtime/dist/delegate/provider-native-search.js');
  const piDelegate = await import('../runtime/dist/delegate/pi-delegate.js');
  const nativeFetch = globalThis.fetch;

  // ---- 合成 Brave/Tavily/网页 HTTP 服务（全程 127.0.0.1，无真实外网） ----
  const PAGE_TEXT = '合成段落。'.repeat(7000); // 35000 字（跨两块；分页拼接基准）
  const seen = [];            // 合成服务收到的请求 {path, query, headers, body}
  let pageFetches = 0;        // 同页并发合并断言用
  const synth = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://127.0.0.1');
    seen.push({ path: url.pathname, query: url.searchParams, headers: { ...req.headers }, body });
    if (url.pathname === '/brave') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ web: { results: [
        { title: '合成标题一', url: 'https://example.invalid/doc1', description: '第一条合成摘要 &amp; 转义', page_age: '2026-01-01', meta_url: { hostname: 'example.invalid' }, extra_snippets: ['补充片段'] },
        { title: '合成标题二', url: 'https://example.invalid/doc2', description: '第二条' },
        { title: '非http结果不进列表', url: 'ftp://example.invalid/x', description: '应被过滤' },
      ] } }));
      return;
    }
    if (url.pathname === '/tavily') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: [
        { title: '合成T一', url: 'https://example.invalid/t1', content: 'Tavily 合成正文', published_date: '2026-02-02' },
      ] }));
      return;
    }
    if (url.pathname === '/page') {
      pageFetches += 1;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>合成页面</title></head><body><article>' + PAGE_TEXT + '</article></body></html>');
      return;
    }
    if (url.pathname === '/small') {
      pageFetches += 1;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>小页</title></head><body><article>合成小页正文，用于读面聚合压力。</article></body></html>');
      return;
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => synth.listen(0, '127.0.0.1', r));
  const synthBase = 'http://127.0.0.1:' + synth.address().port;

  // ---- 出站闸注入（fetchExternal）：provider 面=闸+fetch（带 init 发请求）；
  // web-research pageReader 面=纯闸（单参调用，记录不发，由 fetchImpl 实发）；
  // 其余一律拒绝 ----
  const outboundCalls = [];
  const fetchExternal = async (url, init) => {
    const raw = String(url);
    outboundCalls.push(raw);
    if (raw.startsWith(synthBase) || raw.startsWith('https://example.com/')) return undefined;
    const mapped = raw
      .replace('https://api.search.brave.com/res/v1/web/search', synthBase + '/brave')
      .replace('https://api.tavily.com/search', synthBase + '/tavily');
    if (!mapped.startsWith(synthBase)) throw new Error('outbound blocked by probe gate: ' + new URL(raw).hostname);
    return nativeFetch(mapped, init);
  };
  const memKeychainMap = new Map();
  const memKeychain = {
    get: async (name) => memKeychainMap.get(name) ?? null,
    set: async (name, value) => { memKeychainMap.set(name, value) },
    del: async (name) => { memKeychainMap.delete(name) },
  };
  const synthResults = [{ url: 'https://example.invalid/doc1', title: '合成标题一', snippet: '第一条' }];
  // fetchImpl（web-research pageReader 注入缝，mike Deps.fetch 同款）：映射合成
  // 服务地址并剥 dispatcher（探针用 Node 内建 fetch，不配 vendored undici Agent）。
  const synthPageFetch = (url, init) => {
    const raw = String(url);
    const mapped = raw.startsWith(synthBase) ? raw : raw.includes('/read-') ? synthBase + '/small' : synthBase + '/page';
    const { dispatcher, ...rest } = init ?? {};
    return nativeFetch(mapped, rest);
  };
  const makeWebResearch = (confirmOutbound) => wr.createWebResearchTools({
    confirmOutbound, fetchExternal, fetchImpl: synthPageFetch,
    sendSearch: async (query) => synthResults,
  });

  const rig = await absorbRig({ plugins: ['workspace'] });
  try {
    // ═══════════ A0995 预算组 ═══════════
    const webResearch = makeWebResearch(async () => true);
    const newCall = (name, input, i) => ({ name, id: 'call_' + i, input });
    // 成功路径 content 是面向模型的纯文本（mike 原语义）；失败路径才是 JSON。
    const errorCodeOf = (content) => { try { return JSON.parse(content).error_code } catch { return undefined } };
    // A1 主回合第 9 搜索失败（8/12 上限，原语义 stopUsingTool）
    {
      const state = wr.createWebTurnState('');
      const ctx = webResearch.makeContext(state, { write: () => {} });
      let last;
      for (let i = 1; i <= 9; i += 1) last = await webResearch.runWebToolCall(newCall('web_research', { query: '合成公开检索词' + i }, i), ctx);
      const parsed = JSON.parse(last.content);
      assert.equal(parsed.error_code, 'failed', '主回合第 9 搜索具名失败');
      assert.match(parsed.error, /limit for this turn has been reached/, '第 9 搜索是预算上限拒绝（stopUsingTool）');
    }
    // A2 主回合第 13 唯一新读失败（12 上限；先扣新页，缓存分页不另扣）
    {
      const state = wr.createWebTurnState('');
      const ctx = webResearch.makeContext(state, { write: () => {} });
      let last;
      for (let i = 1; i <= 12; i += 1) {
        wr.allowWebPage(state, 'https://example.invalid/r' + i);
        last = await webResearch.runWebToolCall(newCall('read_webpage', { url: 'https://example.invalid/r' + i }, 100 + i), ctx);
      }
      wr.allowWebPage(state, 'https://example.invalid/r13');
      last = await webResearch.runWebToolCall(newCall('read_webpage', { url: 'https://example.invalid/r13' }, 113), ctx);
      assert.match(JSON.parse(last.content).error, /page-reading limit/, '主回合第 13 唯一新读是预算上限拒绝');
    }
    // A3 子代理聚合第 151 失败（父共享账 150 耗尽；父/子账本分离）
    {
      const parent = wr.createWebTurnState('');
      const sendOK = async () => synthResults;
      const shared = wr.createWebResearchTools({ confirmOutbound: async () => true, fetchExternal, sendSearch: sendOK });
      let ok = 0, failed151 = null;
      outer:
      for (let c = 0; c < 16; c += 1) {
        const child = wr.createChildWebTurnState(parent, { searches: 10, reads: 15 });
        const ctx = shared.makeContext(child, { write: () => {} });
        for (let i = 1; i <= 10; i += 1) {
          const r = await shared.runWebToolCall(newCall('web_research', { query: 'q' + c + '_' + i }, 1000 + c * 10 + i), ctx);
          if (errorCodeOf(r.content)) { failed151 = { child: c, i }; break outer; }
          ok += 1;
        }
      }
      assert.equal(ok, 150, '子代理聚合恰好在第 150 次内成功');
      assert.ok(failed151, '第 151 次聚合搜索失败（共享账耗尽）');
      const parentMain = wr.createWebTurnState('');
      const mainCtx = shared.makeContext(parentMain, { write: () => {} });
      const mainFirst = await shared.runWebToolCall(newCall('web_research', { query: '主回合独立账' }, 2000), mainCtx);
      assert.equal(errorCodeOf(mainFirst.content), undefined, '父回合主账与子代理共享账分离（主账不受影响）');
    }
    // A3b 读面聚合到第 251 次失败（子代理共享读页账 250 耗尽；小型合成页实读）
    {
      const parent = wr.createWebTurnState('');
      const readTools = wr.createWebResearchTools({
        confirmOutbound: async () => true, fetchExternal, fetchImpl: synthPageFetch,
        sendSearch: async () => synthResults,
      });
      let ok = 0, failed251 = null;
      outerReads:
      for (let c = 0; c < 20; c += 1) {
        const child = wr.createChildWebTurnState(parent, { searches: 10, reads: 15 });
        const ctx = readTools.makeContext(child, { fetchExternal, fetchImpl: synthPageFetch, write: () => {} });
        for (let i = 1; i <= 15; i += 1) {
          const url = 'https://example.com/read-' + c + '-' + i;
          wr.allowWebPage(child, url);
          const r = await readTools.runWebToolCall(newCall('read_webpage', { url }, 40000 + c * 15 + i), ctx);
          if (errorCodeOf(r.content)) { failed251 = { child: c, i }; break outerReads; }
          ok += 1;
        }
      }
      assert.equal(ok, 250, '子代理读面聚合恰好在第 250 次内成功');
      assert.ok(failed251, '第 251 次聚合读取失败（共享读页账 250 耗尽）');
    }
    // A3c 三 preset 档（单子代理 10/15、25/40、60/100）账本形状
    {
      const parent = wr.createWebTurnState('');
      const shapes = wr.SUBAGENT_WEB_LIMIT_PRESETS.map((p) => {
        const child = wr.createChildWebTurnState(parent, p);
        return { limits: child.budgets[0].limits, shared: child.budgets[1] === parent.subagentBudget };
      });
      assert.deepEqual(shapes.map((s) => s.limits), [
        { searches: 10, reads: 15 }, { searches: 25, reads: 40 }, { searches: 60, reads: 100 },
      ], '三 preset 档与原语义一致');
      assert.ok(shapes.every((s) => s.shared), '各档子账都挂在父共享账上（150/250）');
    }
    // A4 单子代理 preset 耗尽（10/15 档：第 11 搜索失败）
    {
      const parent = wr.createWebTurnState('');
      const child = wr.createChildWebTurnState(parent, wr.SUBAGENT_WEB_LIMIT_PRESETS[0]);
      const ctx = webResearch.makeContext(child, { write: () => {} });
      let last;
      for (let i = 1; i <= 11; i += 1) last = await webResearch.runWebToolCall(newCall('web_research', { query: 'p' + i }, 3000 + i), ctx);
      assert.match(JSON.parse(last.content).error, /limit for this turn has been reached/, '单子代理 10/15 档第 11 搜索失败');
    }
    // A5 同页并发只有一次读（Promise 合并；不另扣读页）。pageReader 真实 fetch
    // 走 fetchImpl 注入缝（mike Deps.fetch 同款；URL 名义 https://example.com，
    // validateWebUrl 真实 DNS 解析到公网 IP 后由 fetchImpl 实发到合成服务）。
    {
      const state = wr.createWebTurnState('');
      const pageUrl = 'https://example.com/concurrent-page';
      wr.allowWebPage(state, pageUrl);
      const ctx = webResearch.makeContext(state, { fetchExternal, fetchImpl: synthPageFetch, write: () => {} });
      pageFetches = 0;
      const readsBefore = wr.webRemaining(state, 'reads');
      const pair = await Promise.all([
        webResearch.runWebToolCall(newCall('read_webpage', { url: pageUrl }, 4001), ctx),
        webResearch.runWebToolCall(newCall('read_webpage', { url: pageUrl }, 4002), ctx),
      ]);
      assert.equal(pageFetches, 1, '同页并发只发一次真实读取（Promise 合并）');
      assert.equal(readsBefore - wr.webRemaining(state, 'reads'), 1, '同页并发只扣一次读页预算');
      assert.ok(pair[0].content.includes('合成段落') && pair[1].content.includes('合成段落'), '并发两次调用拿到同一页内容');
    }
    // A5b 私网地址 URL 面具名拒绝（127.0.0.1 在私网封禁列表——每跳复核的第一道）
    {
      let caught = null;
      try { await wr.validateWebUrl('http://127.0.0.1:9/secret', 'Web page URL', { allowHttp: true }) }
      catch (error) { caught = error }
      assert.ok(caught && caught.name === 'BlockedDestinationError', '私网/回环地址 URL 面具名拒绝（BlockedDestinationError）');
      caught = null;
      try { await wr.validateWebUrl('https://[::1]/x', 'Web page URL', {}) }
      catch (error) { caught = error }
      assert.ok(caught && caught.name === 'BlockedDestinationError', 'IPv6 回环字面量同样具名拒绝');
    }
    // A6 UTF-16 每块 20k、next_offset 无重复遗漏（翻页；35000 字合成页实读）
    {
      const state = wr.createWebTurnState('');
      const pageUrl = 'https://example.com/paged';
      wr.allowWebPage(state, pageUrl);
      const ctx = webResearch.makeContext(state, { fetchExternal, fetchImpl: synthPageFetch, write: () => {} });
      // positionNote 以 \n 开头拼接在 URL 行后——正文从 Characters 注记行之后开始
      const bodyOf = (content) => {
        const m = /\nCharacters [^\n]*\n/.exec(content);
        return m ? content.slice(m.index + m[0].length) : content;
      };
      const first = await webResearch.runWebToolCall(newCall('read_webpage', { url: pageUrl }, 5001), ctx);
      const note = /Characters (\d+)-(\d+) of (\d+)\. next_offset: (\d+)/.exec(first.content);
      assert.ok(note, '首页带 next_offset 位置注记');
      assert.equal(Number(note[4]) - Number(note[1]), 20000, '每块 20000 字符（UTF-16 code unit）');
      const total = Number(note[3]);
      assert.equal(total, 35000, '页面总长如实报告');
      let offset = Number(note[4]);
      let joined = bodyOf(first.content);
      let hops = 1;
      for (;;) {
        const r = await webResearch.runWebToolCall(newCall('read_webpage', { url: pageUrl, offset }, 5100 + hops), ctx);
        joined += bodyOf(r.content);
        if (/the end of the page\./.test(r.content)) break;
        const m = /next_offset: (\d+)/.exec(r.content);
        offset = Number(m[1]);
        hops += 1;
        assert.ok(hops <= 5, '分页翻页数收敛（无死循环）');
      }
      const plain = joined.startsWith('Title: ') ? joined.slice(joined.indexOf('\n\n') + 2) : joined;
      if (plain !== PAGE_TEXT) {
        const at = [...plain].findIndex((ch, i) => ch !== PAGE_TEXT[i]);
        assert.fail(`翻页拼接与页面原文不一致（plain.length=${plain.length} 期望=${PAGE_TEXT.length} 首个差异位=${at}）`);
      }
      assert.equal(plain.length, PAGE_TEXT.length, '翻页拼接长度=页面总长（无重复无遗漏）');
    }

    // ═══════════ 隐私确认组 ═══════════
    // A7 拒绝确认 → 零外发、具名 rejected、不扣预算
    {
      let sent = 0;
      const refused = wr.createWebResearchTools({
        confirmOutbound: async () => false,
        fetchExternal,
        sendSearch: async () => { sent += 1; return synthResults },
      });
      const state = wr.createWebTurnState('');
      const ctx = refused.makeContext(state, { write: () => {} });
      const before = wr.webRemaining(state, 'searches');
      const r = await refused.runWebToolCall(newCall('web_research', { query: '含合成客户名某甲借贷纠纷' }, 6001), ctx);
      const parsed = JSON.parse(r.content);
      assert.equal(parsed.error_code, 'rejected', '拒绝确认后具名 rejected');
      assert.equal(sent, 0, '拒绝后零外发（sendSearch 未被调用）');
      assert.equal(before, wr.webRemaining(state, 'searches'), '拒绝不扣预算');
      assert.equal(outboundCalls.filter((u) => u.includes('brave') || u.includes('tavily')).length, 0, '出站闸记录无搜索外发');
    }
    // A8 批准后仅该词出站（确认与外发同一词、仅一次）
    {
      const sentQueries = [];
      const approved = wr.createWebResearchTools({
        confirmOutbound: async ({ query }) => { sentQueries.push(query); return true },
        fetchExternal,
        sendSearch: async (query) => { sentQueries.push('SENT:' + query); return synthResults },
      });
      const state = wr.createWebTurnState('');
      const ctx = approved.makeContext(state, { write: () => {} });
      await approved.runWebToolCall(newCall('web_research', { query: '公开法律术语检索' }, 6101), ctx);
      assert.deepEqual(sentQueries, ['公开法律术语检索', 'SENT:公开法律术语检索'], '确认与实际外发是同一词、仅一次');
    }
    // A9 结果标不可信 + 私密禁止提示原样保留
    {
      const state = wr.createWebTurnState('');
      const ctx = webResearch.makeContext(state, { write: () => {} });
      const r = await webResearch.runWebToolCall(newCall('web_research', { query: '公开词' }, 6201), ctx);
      assert.ok(r.content.includes('untrusted'), '搜索结果 content 标注不可信');
      assert.ok(wr.WEB_SEARCH_SYSTEM_PROMPT.includes('Never put client names, matter details, personal data'), '私密禁止提示原样保留');
      assert.ok(wr.WEB_SEARCH_SYSTEM_PROMPT.includes('say so and answer without it. Never invent a URL'), '失败/不可用时如实相告、不假称已检索、不编链接（提示词行）');
    }
    // A10 失败面不泄原词与密钥（具名错误消息不含 query/key）
    {
      let caught = null;
      try { await ws.searchViaProvider({ query: '不应出现的合成查询词', provider: 'brave', apiKey: '', fetchExternal }) }
      catch (error) { caught = error }
      assert.equal(caught?.code, 'not_configured', '未配 key 具名 not_configured');
      assert.ok(!String(caught?.message).includes('不应出现的合成查询词'), '错误消息不含原词');
      assert.ok(!String(caught?.message).includes('synth-key'), '错误消息不含密钥');
    }

    // ═══════════ A1247 provider 注册/限流组 ═══════════
    // A11 Brave 请求形状（GET、X-Subscription-Token、q/count/news）
    {
      seen.length = 0;
      await ws.searchViaProvider({ query: '合成公开检索', numResults: 5, searchType: 'news', provider: 'brave', apiKey: 'synth-brave-key', fetchExternal });
      const req = seen.find((s) => s.path === '/brave');
      assert.ok(req, 'Brave 请求到达合成服务');
      assert.equal(req.headers['x-subscription-token'], 'synth-brave-key', 'Brave 用 X-Subscription-Token 头带 key');
      assert.equal(req.query.get('q'), '合成公开检索', 'Brave q=查询词');
      assert.equal(req.query.get('count'), '5', 'Brave count=数量上限');
      assert.equal(req.query.get('news'), 'true', 'Brave news 型请求带 news=true');
      assert.equal(req.headers['accept'], 'application/json', 'Brave Accept 头按原函数');
    }
    // A12 Tavily 请求形状（POST body：api_key/query/max_results/search_depth/include_answer）
    {
      seen.length = 0;
      await ws.searchViaProvider({ query: '合成公开检索', numResults: 5, searchType: 'research', provider: 'tavily', apiKey: 'synth-tavily-key', fetchExternal });
      const req = seen.find((s) => s.path === '/tavily');
      assert.ok(req, 'Tavily 请求到达合成服务');
      const body = JSON.parse(req.body);
      assert.equal(body.api_key, 'synth-tavily-key', 'Tavily key 在 POST body（API 要求）');
      assert.equal(body.query, '合成公开检索', 'Tavily query 字段');
      assert.equal(body.max_results, 5, 'Tavily max_results 字段');
      assert.equal(body.search_depth, 'advanced', 'research 型=Tavily advanced（原语义）');
      assert.equal(body.include_answer, false, 'Tavily include_answer=false 原样');
      assert.equal(req.headers['content-type'], 'application/json', 'Tavily JSON 请求头');
    }
    // A13 三 search_type 分派（news→topic；非法值归 general）
    {
      seen.length = 0;
      await ws.searchViaProvider({ query: 'q', provider: 'tavily', apiKey: 'k', searchType: 'news', fetchExternal });
      assert.equal(JSON.parse(seen.find((s) => s.path === '/tavily').body).topic, 'news', 'news 型=Tavily topic:news');
      seen.length = 0;
      await ws.searchViaProvider({ query: 'q', provider: 'tavily', apiKey: 'k', searchType: 'bogus', fetchExternal });
      const body = JSON.parse(seen.find((s) => s.path === '/tavily').body);
      assert.equal(body.search_depth, 'basic', '非法 search_type 归 general（basic depth）');
      assert.equal(body.topic, undefined, 'general 型无 topic');
    }
    // A14 总字符预算截断（15000 上限注明 omitted）
    {
      const many = Array.from({ length: 40 }, (_, i) => ({ title: '结果' + i, url: 'https://example.invalid/' + i, snippet: '长'.repeat(400), published_date: '', source: 'example.invalid' }));
      const text = ws.formatResults(many, '预算查询', 'brave');
      assert.ok(text.length < 20000, '总字符预算把输出压在预算内');
      assert.match(text, /Results truncated — \d+ additional results omitted/, '超预算截断并注明剩余条数');
      assert.match(text, /不可信/, '格式化输出带不可信标注');
    }
    // A15 provider 切换不串 Key
    {
      seen.length = 0;
      await ws.searchViaProvider({ query: 'q1', provider: 'brave', apiKey: 'synth-brave-key', fetchExternal });
      await ws.searchViaProvider({ query: 'q2', provider: 'tavily', apiKey: 'synth-tavily-key', fetchExternal });
      const brave = seen.find((s) => s.path === '/brave');
      const tavily = seen.find((s) => s.path === '/tavily');
      assert.equal(brave.headers['x-subscription-token'], 'synth-brave-key', 'Brave 用 brave key');
      assert.equal(JSON.parse(tavily.body).api_key, 'synth-tavily-key', 'Tavily 用 tavily key');
      assert.ok(!JSON.stringify(tavily).includes('synth-brave-key'), '切换 provider 不串 Key');
    }
    // A16 限流：窗口内放行至 30/min；连续超限默认进入等待（可取消、非伪装服务
    // 失败）；拒绝档仅在显式 noQueue 参数时触发（原 _RateLimiter 纠错语义）。
    // limiter 是模块级单例（前序断言已占部分窗口）——按 rateStatus 动态填满。
    {
      let caught = null;
      const fill = ws.rateStatus('brave').used;
      for (let i = fill; i < 30; i += 1) await ws.searchViaProvider({ query: 'burst', provider: 'brave', apiKey: 'k', fetchExternal });
      assert.equal(ws.rateStatus('brave').used, 30, '窗口内请求放行至 30/min');
      caught = null;
      try { await ws.searchViaProvider({ query: 'noQueue31', provider: 'brave', apiKey: 'k', fetchExternal, noQueue: true }) }
      catch (error) { caught = error }
      assert.ok(caught && caught.name === 'WebSearchToolError' && caught.code === 'rejected', '显式 noQueue 超额具名拒绝（rejected，仅显式参数触发）');
      const started = Date.now();
      caught = null;
      try { await ws.searchViaProvider({ query: 'waiting31', provider: 'brave', apiKey: 'k', fetchExternal, signal: AbortSignal.timeout(150) }) }
      catch (error) { caught = error }
      const elapsed = Date.now() - started;
      assert.ok(caught && (caught.name === 'AbortError' || caught.name === 'TimeoutError'), '默认档超额进入等待，等待中被取消（AbortError 形状，非服务失败）');
      assert.ok(elapsed < 5000, '等待中取消立即退出（elapsed=' + elapsed + 'ms）');
      const status = ws.rateStatus('brave');
      assert.equal(status.max, 30, 'rateStatus 暴露窗口上限（等待状态展示面）');
    }
    // A17 出站闸：拒绝域零外发、具名 unreadable 可继续；provider 面的每次请求
    // 都经闸（A11–A15 的 fetchExternal 即闸+fetch 封装，其调用记录即过闸证据）。
    {
      const state = wr.createWebTurnState('');
      wr.allowWebPage(state, 'https://blocked.invalid/secret');
      const ctx = webResearch.makeContext(state, { fetchExternal, write: () => {} });
      const before = seen.length;
      const r = await webResearch.runWebToolCall(newCall('read_webpage', { url: 'https://blocked.invalid/secret' }, 7001), ctx);
      assert.equal(JSON.parse(r.content).error_code, 'unreadable', '不可读/不可达地址具名 unreadable（可继续答复不编链接）');
      assert.equal(seen.length, before, '拒绝域零真实外发（合成服务无请求）');
      const gateHits = outboundCalls.filter((u) => u.includes('brave') || u.includes('tavily')).length;
      assert.ok(gateHits >= 30, 'provider 面每次真实请求都过出站闸（过闸记录=' + gateHits + '）');
    }

    // ═══════════ A0625 provider 原生档位组（runtime dist） ═══════════
    // A18 Anthropic patch：web_search_20250305 max_uses=5（五次/请求）
    {
      const search = new native.TurnSearch({ kind: 'anthropic', maxSearches: native.PROVIDER_MAX_SEARCHES, stored: false });
      const patched = search.patch({ model: 'synth', messages: [], tools: [{ type: 'text_extractor' }] }, true);
      const added = patched.tools.filter((t) => t.type === 'web_search_20250305');
      assert.equal(added.length, 1, 'Anthropic patch 注入一个 server 搜索工具');
      assert.equal(added[0].max_uses, 5, 'Anthropic 五次/请求上限（max_uses=5）');
    }
    // A19 两轮 fixture：第二轮保留 server 工具记录（占位换回）且来源事件不重复
    {
      const search = new native.TurnSearch({ kind: 'anthropic', maxSearches: 5, stored: false });
      search.patch({ model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: '问' }] }], tools: [] }, true);
      const step = search.step();
      const raw = [
        { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
        { type: 'content_block_start', index: 1, content_block: { type: 'server_tool_use', id: 'srv1', name: 'web_search', input: {} } },
        { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query":"合成检索词"}' } },
        { type: 'content_block_stop', index: 1 },
        { type: 'content_block_start', index: 2, content_block: { type: 'web_search_tool_result', tool_use_id: 'srv1', content: [{ type: 'web_search_result_location', url: 'https://example.invalid/a', title: '结果A' }] } },
        { type: 'content_block_stop', index: 2 },
      ];
      const kinds1 = [];
      for (const event of raw) if (step.observe(event)) for (const e of step.take(99)) kinds1.push(e.kind);
      const message = { content: [{ type: 'text', text: '答案正文' }] };
      const rest1 = step.finish(message);
      const all1 = [...kinds1, ...rest1.map((e) => e.kind)];
      assert.deepEqual(all1.filter((k) => k === 'search_started'), ['search_started'], 'search_started 恰一次（不重复）');
      assert.deepEqual(all1.filter((k) => k === 'search_finished'), ['search_finished'], 'search_finished 恰一次（不重复）');
      const token = message.content.find((b) => b.type === 'text' && String(b.text).startsWith('juscite-provider-search-item:'));
      assert.equal(message.content.length, 2, '占位与原文本都在（server 工具记录保留为占位）');
      assert.ok(token, '占位 token 已放进消息（下一轮重放载体）');
      const round2Messages = [{ role: 'user', content: [{ type: 'text', text: '问' }] }, { role: 'assistant', content: message.content }];
      const patched2 = search.patch({ model: 'm', messages: round2Messages, tools: [] }, true);
      const flat = JSON.stringify(patched2.messages);
      assert.ok(flat.includes('server_tool_use'), '第二轮 restore 换回 server_tool_use（保留 server 工具记录）');
      assert.ok(flat.includes('web_search_tool_result'), '第二轮 restore 换回 web_search_tool_result（来源记录）');
      assert.ok(!flat.includes('juscite-provider-search-item:'), '第二轮载荷不含占位 token（无重复残留）');
      assert.equal(patched2.tools.filter((t) => t.type === 'web_search_20250305').length, 1, '第二轮工具定义仍只有一个');
    }
    // A20 OpenAI（Responses）不假承诺硬限五次
    {
      const search = new native.TurnSearch({ kind: 'openai', maxSearches: 5, stored: false });
      const patched = search.patch({ input: [], tools: [] }, true);
      const tool = patched.tools.find((t) => t.type === 'web_search');
      assert.ok(tool, 'OpenAI patch 注入 web_search 工具');
      assert.equal(tool.max_uses, undefined, 'OpenAI 工具不带 max_uses（不假承诺提供方硬限五次）');
      assert.ok(Array.isArray(patched.include) && patched.include.includes('web_search_call.action.sources'), 'OpenAI include 请求 sources');
    }
    // A21 mapNativeEvents 转现 turn 工具/来源事件形状
    {
      const frame1 = native.mapNativeEvents({ kind: 'search_started', id: 's1', query: 'q' });
      assert.deepEqual(frame1, { type: 'web_search_start', search_id: 's1', query: 'q' }, 'search_started → web_search_start 帧');
      const frame2 = native.mapNativeEvents({ kind: 'search_finished', id: 's1', query: 'q', results: [{ url: 'https://example.invalid/a' }], failed: false });
      assert.equal(frame2.type, 'web_search', 'search_finished → web_search 帧');
      assert.deepEqual(frame2.results, [{ url: 'https://example.invalid/a' }], '结果（来源）随帧呈现');
      const frame3 = native.mapNativeEvents({ kind: 'unavailable', reason: 'declined' });
      assert.equal(frame3.error_code, 'unavailable', '不可用具名 unavailable 帧');
      assert.equal(native.mapNativeEvents({ kind: 'cited_source', source: { url: 'https://example.invalid/b' } }), null, 'cited_source 不产生重复工具帧（来源不重复）');
    }
    // A22 Off 档：归一化=off、不支持协议映射 undefined、pi-delegate Off 早退分支在案
    {
      assert.equal(piDelegate.normalizeSearchMode(''), 'off', 'Off 缺省归一化');
      assert.equal(piDelegate.normalizeSearchMode('provider-native'), 'provider-native', 'provider-native 档归一化');
      assert.equal(piDelegate.nativeSearchKindFor('chat_completions'), undefined, 'Chat Completions 无原生搜索（不可用）');
      assert.equal(piDelegate.nativeSearchKindFor('messages'), 'anthropic', 'messages→anthropic 映射');
      const src = readFileSync(resolve(repo, 'runtime/src/delegate/pi-delegate.ts'), 'utf8');
      assert.ok(src.includes('if (!nativeKind)'), 'Off 档在 streamFn 早退（完全不加 onPayload）');
    }
    // A23 createProviderNativeSearch：不支持端点只退一次（declined 后 patch 不再注入工具）
    {
      const ns = native.createProviderNativeSearch({ kind: 'anthropic', maxSearches: 5, stored: false });
      const p1 = ns.onPayload({ messages: [], tools: [] });
      assert.equal(p1.tools.filter((t) => t.type === 'web_search_20250305').length, 1, '首次 patch 注入工具');
      ns.markDeclined();
      const p2 = ns.onPayload({ messages: [], tools: [] });
      assert.equal(p2.tools.filter((t) => t.type === 'web_search_20250305').length, 0, 'declined 后 patch 不再注入（只退一次）');
      ns.release();
    }

    // ═══════════ K0524/设置面接线组 ═══════════
    // A24 设置页三档在案 + 沿现保存通道写 searchMode
    {
      const src = readFileSync(resolve(repo, 'shell-source/src/renderer/src/components/settings-section-model.tsx'), 'utf8');
      assert.ok(src.includes('value="off"') && src.includes('value="provider-native"') && src.includes('value="existing-tool"'), '设置页三档 option 齐全');
      assert.ok(src.includes('change({ searchMode: event.target.value })'), '三选沿现 change/save 通道写 searchMode');
      assert.ok(src.includes('按该 API key 计费'), '查询离机与计费说明在案');
    }
    // A25 env 透传在案（provider profile → runtime 快照）
    {
      const rc = readFileSync(resolve(repo, 'shell-source/src/main/runtime-client.ts'), 'utf8');
      assert.ok(rc.includes('JUSCITE_SEARCH_MODE'), 'runtime-client 透传 JUSCITE_SEARCH_MODE');
      const mi = readFileSync(resolve(repo, 'shell-source/src/main/index.ts'), 'utf8');
      assert.ok(mi.includes('searchMode'), 'main provider() 快照带 searchMode');
      assert.equal(piDelegate.normalizeSearchMode(undefined), 'off', 'runtime 侧缺省 Off');
    }
    // A26 缺 key 不可用原因文案在案（workspace-client 状态展示）
    {
      const src = readFileSync(resolve(repo, 'plugins/dsh-engine/workspace/client/workspace-client.js'), 'utf8');
      assert.ok(src.includes('未配置密钥，工具具名不可用'), '缺 key 显示不可用原因');
      assert.ok(src.includes('/api/juscite-workspace/websearch/config'), '设置区块走拟新增配置路由');
      assert.ok(src.includes("type: 'password'"), '密钥输入不回显');
    }
    // A27 rig 真实挂载：三工具注册；未配 key（standalone fail-closed）零外发具名
    {
      const names = rig.host.moduleHost().toolsOf('juscite.bridge.juscite-workspace').map((t) => t.name);
      assert.ok(names.includes('web_search'), 'provider 面 web_search 工具已注册');
      assert.ok(names.includes('web_research') && names.includes('read_webpage'), '预算面 web_research/read_webpage 已注册');
      outboundCalls.length = 0;
      const result = await rig.tool('web_search', { query: '合成未配置场景' }, 'juscite.bridge.juscite-workspace');
      // standalone 探针无壳密文桥（既有 fail-closed 语义）→ 具名 unavailable；真实
      // 壳环境下有桥，未配 key 的具名 not_configured 由模块级断言（A10）覆盖。
      assert.equal(result.error_code, 'unavailable', 'rig 无密文桥下 web_search 具名 unavailable（fail-closed 不落明文）');
      assert.equal(outboundCalls.filter((u) => u.includes('brave') || u.includes('tavily')).length, 0, 'keychain 不可用零外发');
      // A28 配置路由：standalone 无桥 → 具名 503 keychain_unavailable（不落明文）；
      // 读写面形状由模块级内存 keychain 断言补足。
      {
        const memMap = new Map();
        const mem = { get: async (n) => memMap.get(n) ?? null, set: async (n, v) => { memMap.set(n, v) }, del: async (n) => { memMap.delete(n) } };
        const registered = [], routes = [];
        const shimCtx = { keychain: mem, tools: { register: (d) => registered.push(d) }, connection: { fetch: { register: (r) => routes.push(r) } }, effect: (fn) => { try { fn() } catch { /* 探针 shim 无 effect 面 */ } } };
        ws.registerWebSearch(shimCtx, { defineTool: (d) => d, fetchExternal: async () => nativeFetch('http://127.0.0.1:9/x') });
        assert.equal(registered.length, 1, 'registerWebSearch 注册 web_search 工具（模块级内存 keychain）');
        const post = await routes[0].fetch(new Request('http://x/config', { method: 'POST', body: JSON.stringify({ provider: 'tavily', apiKey: 'synth-secret', select: true }) }));
        const postBody = await post.json();
        assert.equal(postBody.provider, 'tavily', 'POST 保存选用 provider（内存 keychain）');
        assert.ok(!JSON.stringify(postBody).includes('synth-secret'), 'POST 响应不回显 key');
        assert.equal(memMap.get('websearch.tavily.api_key'), 'synth-secret', 'key 落 keychain（不落 job/日志）');
        const getResp = await routes[0].fetch(new Request('http://x/config', { method: 'GET' }));
        const cfgBody = await getResp.json();
        assert.equal(cfgBody.provider, 'tavily', 'GET 回读选用 provider');
        assert.ok(!JSON.stringify(cfgBody).includes('synth-secret'), 'GET 只回 configured 布尔，不回显 key 值');
        const cfg = await rig.request('/websearch/config', undefined, 'workspace');
        assert.equal(cfg.status, 503, 'rig 无桥下配置路由具名 503 keychain_unavailable');
        assert.equal(cfg.body.error, 'keychain_unavailable', '具名错误不落 key 值');
      }
    }
  } finally {
    synth.closeAllConnections();
    await new Promise((r) => synth.close(r));
    try { if (rig.server.listening) { rig.server.closeAllConnections(); await new Promise((r) => rig.server.close(r)); } await rig.host.disposeAllAsync(); } catch { /* rig 已释放 */ }
    globalThis.fetch = nativeFetch;
  }
});

section('P05-W09', '材料派生索引与向量工作器（material-index.db、encode 单飞、staging/CAS 发布、rebuild 代次、降级报告）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { join, resolve, dirname } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const { DatabaseSync } = await import('node:sqlite');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const mod = (p) => pathToFileURL(join(repo, p)).href;
  const BGE_DIR = '<local>/1.法律工作区/竞品情报工作区/流程/代码精读-20261206/施工方案-逐条归位/补读源码/BGE-M3真实稀疏原件';

  const rig = await absorbRig({ plugins: ['knowledge'] });
  try {
    // 合成材料（不加载 2GB 模型）：fixture encoder 注入已算 1024 维单位向量；
    // tokenizer 读 BGE 目录 tokenizer.json（真实 513 探测）。
    const fixtureVec = JSON.parse(readFileSync(join(BGE_DIR, 'memory-dense-probe.json'), 'utf8'));
    assert.equal(fixtureVec.dimensions, 1024, 'memory-dense-probe 维度 1024');
    const SPECIALS = new Set([0, 2, 1, 3, 250001]);
    const { createMaterialService } = await import(mod('plugins/dsh-engine/knowledge/materials.mjs'));
    const { buildFtsQuery } = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/knowledge/retrieval/textSearch.shared.js'));
    const { encodeSparseForChunk } = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/indexing/sparseEmbedding.js'));

    const mkEncoder = () => { let k = 0; return async ({ inputIds, kind }) => {
      const dense = new Array(1024).fill(0); dense[(k++) % 1024] = 1;
      const indices = [...new Set(inputIds.map(Number).filter((id) => !SPECIALS.has(id)))].sort((a, b) => a - b);
      const values = indices.map(() => 0.5);
      return kind === 'dense' ? { dense } : kind === 'sparse' ? { indices, values } : { dense, indices, values };
    }; };
    const activeHits = (caseId, word, database) => database.prepare(`
      SELECT f.chunk_id FROM knowledge_chunks_fts_cjk f
      JOIN knowledge_chunks kc ON kc.id = f.chunk_id
      JOIN knowledge_documents kd ON kd.id = kc.document_id
      WHERE kd.case_id = ? AND kd.status = 'indexed' AND kc.index_version = kd.current_index_version
        AND knowledge_chunks_fts_cjk MATCH ?`).all(caseId, buildFtsQuery(word, { cjkSplit: true }));

    // 预期1：material-index.db 五表四索引与 FTS 虚表建立（proposed_ddl 原文执行）
    const svc = createMaterialService({ dataDir: join(rig.root, 'mat-a'), embeddingModelDir: BGE_DIR, encoder: mkEncoder() });
    await svc.status('case-w09-a'); // 触发建库（DDL 全量执行）
    const db = new DatabaseSync(join(rig.root, 'mat-a', 'material-index.db'));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
    for (const t of ['knowledge_documents', 'knowledge_chunks', 'knowledge_chunk_positions', 'material_vector_generations', 'material_active_vectors', 'knowledge_chunks_fts_cjk', 'material_index_state']) {
      assert.ok(tables.includes(t), `五表+FTS+暂停状态表应建立：缺 ${t}`);
    }
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").all().map((r) => r.name);
    for (const idx of ['idx_documents_case_status', 'idx_chunks_document_version', 'idx_chunks_case_id', 'idx_positions_chunk_id']) {
      assert.ok(indexes.includes(idx), `四索引应建立：缺 ${idx}`);
    }
    const docCols = db.prepare('PRAGMA table_info(knowledge_documents)').all().map((c) => c.name);
    assert.ok(docCols.includes('source_document_id') && docCols.includes('source_revision'), 'knowledge_documents 含新增列 source_document_id/source_revision');
    const posCols = db.prepare('PRAGMA table_info(knowledge_chunk_positions)').all().map((c) => c.name);
    for (const c of ['locator_type', 'bbox', 'content_source', 'degradation_reason', 'index_version']) {
      assert.ok(posCols.includes(c), `position 表保 locator/bbox/source/degrade/index_version 字段：缺 ${c}`);
    }

    // 预期2：encode 输入输出 1:1、dense 1024、indices 升序、单飞并发 1
    let inFlight = 0, maxInFlight = 0;
    const svcConc = createMaterialService({ dataDir: join(rig.root, 'mat-conc'), embeddingModelDir: BGE_DIR, encoder: async (p) => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await new Promise((r) => setTimeout(r, 15)); inFlight--; return mkEncoder()(p); } });
    const encTexts = ['借款 10000 元', '解除劳动合同', '证据清单'];
    const enc = await svcConc.encode({ texts: encTexts, kind: 'both' });
    assert.equal(enc.rows.length, encTexts.length, 'encode 行序与输入 1:1');
    assert.equal(enc.dimensions, 1024, 'dimensions 1024');
    for (let i = 0; i < enc.rows.length; i++) {
      assert.equal(enc.rows[i].dense.length, 1024, `第 ${i} 行 dense 1024`);
      assert.ok(enc.rows[i].sparseIndices.every((id, j) => j === 0 || enc.rows[i].sparseIndices[j - 1] < id), `第 ${i} 行 indices 词 ID 升序`);
      assert.equal(enc.rows[i].sparseValues.length, enc.rows[i].sparseIndices.length, `第 ${i} 行 values/indices 成对`);
      assert.ok(enc.rows[i].tokenCount > 0, `第 ${i} 行 tokenCount 记录`);
    }
    assert.equal(maxInFlight, 1, `encode 私有队列单飞并发 1（实测峰值 ${maxInFlight}）`);
    await svcConc.close();

    // 预期3：17 条 texts 与 513 token 长文分别具名拒绝（422）
    await assert.rejects(svc.encode({ texts: Array.from({ length: 17 }, () => 'x') }), (e) => e.code === 'embedding_texts_out_of_range' && e.status === 422, '17 条 texts 具名 422 拒绝');
    const longText = '借款合同纠纷审理过程双方当事人提交证据材料。'.repeat(120);
    await assert.rejects(svc.encode({ texts: [longText] }), (e) => e.code === 'embedding_input_too_long' && e.status === 422, '513+ token 长文具名 422 embedding_input_too_long');

    // 预期4（fixtures『CJK+currentversion』前半）：r1 借款提交 → active 查询命中
    const r1 = await svc.commitIndex({
      documentId: 'docA', caseId: 'case-w09-a', sourceDocumentId: 'srcA', sourceRevision: 'r1',
      indexVersion: 'gen-r1', title: '借款合同', sourceType: 'file',
      chunks: [{ chunkIndex: 0, content: '本案借款 10000 元，有借条为凭。', chunkType: 'legal' }],
      positions: [{ chunkIndex: 0, locatorType: 'text', pageNumber: 2, paragraphIndex: 7, lineStart: 4, lineEnd: 6, bbox: [1, 2, 3, 4] }]
    });
    assert.equal(r1.indexedChunks, 1, 'r1 提交 1 chunk');
    assert.equal(activeHits('case-w09-a', '借款', db).length, 1, 'r1 提交后 active 查询借款命中');

    // 预期5（staging 不可见 + 失败不翻 pointer）：向量链路注入失败 → 抛错，劳动不命中、借款仍命中
    const svcFail = createMaterialService({ dataDir: join(rig.root, 'mat-a'), embeddingModelDir: BGE_DIR, encoder: async () => { throw new Error('simulated vector outage'); } });
    await assert.rejects(svcFail.commitIndex({
      documentId: 'docA', caseId: 'case-w09-a', sourceDocumentId: 'srcA', sourceRevision: 'r2',
      indexVersion: 'gen-r2-fail', title: '劳动争议',
      chunks: [{ chunkIndex: 0, content: '双方解除劳动合同，工资结清。', chunkType: 'legal' }], positions: []
    }), /simulated vector outage/, '向量链路失败向上抛出');
    assert.equal(activeHits('case-w09-a', '劳动', db).length, 0, '失败路径：r2 劳动不命中（staging 不进 active）');
    assert.equal(activeHits('case-w09-a', '借款', db).length, 1, '失败不翻 pointer：旧版本借款仍可检索');
    const staged = db.prepare("SELECT COUNT(*) AS n FROM knowledge_chunks WHERE document_id = 'docA' AND index_version = 'gen-r2-fail'").get().n;
    assert.ok(staged >= 1, `staging 行留存于可重建缓存（实测 ${staged} 行）`);
    await svcFail.close();

    // 预期6：CAS 正常发布 r2 → 劳动命中、借款不再命中旧版
    const r2 = await svc.commitIndex({
      documentId: 'docA', caseId: 'case-w09-a', sourceDocumentId: 'srcA', sourceRevision: 'r2',
      indexVersion: 'gen-r2', title: '劳动争议',
      chunks: [{ chunkIndex: 0, content: '双方解除劳动合同，工资结清。', chunkType: 'legal' }],
      positions: [{ chunkIndex: 0, locatorType: 'text', pageNumber: 1 }]
    });
    assert.equal(r2.indexVersion, 'gen-r2', 'r2 发布');
    assert.equal(activeHits('case-w09-a', '劳动', db).length, 1, 'CAS 后劳动命中 r2');
    assert.equal(activeHits('case-w09-a', '借款', db).length, 0, 'CAS 后借款不再命中旧版（旧版派生行按旧 index_version 定向清理）');

    // 预期7：caseB 全程 0 串入
    await svc.commitIndex({
      documentId: 'docB', caseId: 'case-w09-b', sourceDocumentId: 'srcB', sourceRevision: 'b1',
      indexVersion: 'gen-b1', title: '借款合同乙案',
      chunks: [{ chunkIndex: 0, content: '乙案借款 10000 元约定。', chunkType: 'legal' }], positions: []
    });
    assert.equal(activeHits('case-w09-a', '借款', db).length, 0, 'caseA 借款 0（乙案借款在 caseB 不串入）');
    assert.equal(activeHits('case-w09-b', '借款', db).length, 1, 'caseB 乙案借款命中');

    // 预期8：409 版本冲突不发布
    const svc409 = createMaterialService({
      dataDir: join(rig.root, 'mat-a'), embeddingModelDir: BGE_DIR, encoder: mkEncoder(),
      resolveSourceRevision: () => 'r999'
    });
    await assert.rejects(svc409.commitIndex({
      documentId: 'docA', caseId: 'case-w09-a', sourceDocumentId: 'srcA', sourceRevision: 'r3',
      chunks: [{ chunkIndex: 0, content: '第三次版本内容。', chunkType: 'legal' }]
    }), (e) => e.code === 'material_revision_conflict' && e.status === 409, '来源版本不符 409 不发布');
    assert.equal(activeHits('case-w09-a', '劳动', db).length, 1, '409 后旧版本仍可检索');
    await svc409.close();

    // 预期9：commitIndex 中途 abort(signal) 不提交不翻 pointer
    const aborter = new AbortController(); aborter.abort();
    await assert.rejects(svc.commitIndex({
      documentId: 'docA', caseId: 'case-w09-a', sourceDocumentId: 'srcA', sourceRevision: 'r4',
      chunks: [{ chunkIndex: 0, content: '取消版本内容。', chunkType: 'legal' }]
    }, { signal: aborter.signal }), (e) => e.name === 'AbortError' || /abort/i.test(String(e.message)), '预 abort 的 commitIndex 拒绝');
    assert.equal(activeHits('case-w09-a', '劳动', db).length, 1, '取消后 pointer 不翻、劳动仍命中');

    // 预期10：重复提交同一文档只有一行文档记录（主键幂等）
    await svc.commitIndex({
      documentId: 'docB', caseId: 'case-w09-b', sourceDocumentId: 'srcB', sourceRevision: 'b1',
      title: '借款合同乙案', chunks: [{ chunkIndex: 0, content: '乙案借款 10000 元约定。', chunkType: 'legal' }], positions: []
    });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM knowledge_documents WHERE id = 'docB'").get().n, 1, '同 id 重复提交只有一行文档');

    // 预期11：真空文档发布空版本并撤旧命中
    const rEmpty = await svc.commitIndex({
      documentId: 'docEmpty', caseId: 'case-w09-a', sourceDocumentId: 'srcE', sourceRevision: 'e2',
      indexVersion: 'gen-empty', title: '空文档', chunks: [], positions: []
    });
    assert.equal(rEmpty.indexedChunks, 0, '真空文档发布空版本');
    const e2 = db.prepare("SELECT current_index_version, chunk_count, status FROM knowledge_documents WHERE id = 'docEmpty'").get();
    assert.equal(e2.status, 'indexed', '空版本状态 indexed');
    await svc.commitIndex({
      documentId: 'docEmpty', caseId: 'case-w09-a', sourceDocumentId: 'srcE', sourceRevision: 'e3',
      indexVersion: 'gen-empty2', title: '空文档',
      chunks: [{ chunkIndex: 0, content: '临时内容待撤。', chunkType: 'legal' }], positions: []
    });
    await svc.commitIndex({
      documentId: 'docEmpty', caseId: 'case-w09-a', sourceDocumentId: 'srcE', sourceRevision: 'e4',
      indexVersion: 'gen-empty3', title: '空文档', chunks: [], positions: []
    });
    assert.equal(activeHits('case-w09-a', '临时', db).length, 0, '真空版本撤旧命中');

    // 预期12：rebuildVectors 建新 generation 全量回填后切 material_active_vectors；旧代保留不 DROP
    const rb = await svc.rebuildVectors('case-w09-a');
    const activeGen = db.prepare("SELECT generation FROM material_active_vectors WHERE case_id = 'case-w09-a'").get().generation;
    assert.equal(activeGen, rb.generation, 'material_active_vectors 只指 active 新代');
    const gens = db.prepare("SELECT generation, status FROM material_vector_generations WHERE case_id = 'case-w09-a'").all();
    assert.ok(gens.length >= 2, `多代并存（实测 ${gens.length} 代，旧代保留不 DROP）`);

    // 预期13：同 caseId 两个 generation/root 注入不同 fixture 向量，缓存不串（复合键）
    const { createLanceDBAdapter } = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/vectorStore/lancedb.js'));
    const { generateId } = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/utils/id.js'));
    const root1 = join(rig.root, 'vecroot-1'), root2 = join(rig.root, 'vecroot-2');
    const ad1 = createLanceDBAdapter(); await ad1.initialize('case-x', root1, 'g1');
    const ad2 = createLanceDBAdapter(); await ad2.initialize('case-x', root2, 'g2');
    const id1 = generateId(), id2 = generateId();
    await ad1.batchUpsert([{ chunkId: id1, vector: new Array(1024).fill(0.1), metadata: '{}', sparseVector: null, sparseIndices: null }]);
    await ad2.batchUpsert([{ chunkId: id2, vector: new Array(1024).fill(0.2), metadata: '{}', sparseVector: null, sparseIndices: null }]);
    assert.deepEqual(await ad1.listChunkIds(), [id1], 'root1 只见自己的行');
    assert.deepEqual(await ad2.listChunkIds(), [id2], 'root2 只见自己的行（不同 root/generation 不串缓存）');

    // 预期14：无模型时 unavailablePaths 具名、FTS 照常成功、encode 具名 unavailable 不冒充健康
    const svcNoModel = createMaterialService({ dataDir: join(rig.root, 'mat-nomodel') });
    const stNoModel = await svcNoModel.status('case-w09-a');
    assert.ok(stNoModel.unavailablePaths.includes('materialEmbedding.modelDir'), `unavailablePaths 具名（${JSON.stringify(stNoModel.unavailablePaths)}）`);
    assert.ok(stNoModel.reason, 'status 带具名 reason');
    const rDeg = await svcNoModel.commitIndex({
      documentId: 'docNoModel', caseId: 'case-w09-b', sourceDocumentId: 'srcNM', sourceRevision: 'nm1',
      title: '无模型降级文档',
      chunks: [{ chunkIndex: 0, content: '无模型时全文检索照常可用。', chunkType: 'legal' }], positions: []
    });
    assert.equal(rDeg.vectorsStatus, 'unavailable', '向量缺失明确报告降级');
    const nmDb = new DatabaseSync(join(rig.root, 'mat-nomodel', 'material-index.db'));
    const nmHit = nmDb.prepare(`
      SELECT f.chunk_id FROM knowledge_chunks_fts_cjk f
      JOIN knowledge_chunks kc ON kc.id = f.chunk_id
      JOIN knowledge_documents kd ON kd.id = kc.document_id
      WHERE kd.id = 'docNoModel' AND kc.index_version = kd.current_index_version
        AND knowledge_chunks_fts_cjk MATCH ?`).all(buildFtsQuery('全文检索', { cjkSplit: true }));
    assert.equal(nmHit.length, 1, '无模型时 FTS 提交与查询照常成功');
    await assert.rejects(svcNoModel.encode({ texts: ['测试'] }), (e) => e.code === 'embedding_unavailable', '无模型 encode 抛具名 embedding_unavailable 而非空结果');
    nmDb.close();
    await svcNoModel.close();

    // 预期15：materials.search 未接线时抛 search_unavailable 而非空结果
    await assert.rejects(svc.search({ caseId: 'case-w09-a', query: '借款' }), (e) => String(e.message).includes('search_unavailable') && e.status === 503, 'search 未接线抛 search_unavailable');

    // 预期16：关闭重开后数据保持（重启恢复的库面语义）
    const genBefore = db.prepare("SELECT generation FROM material_active_vectors WHERE case_id = 'case-w09-a'").get().generation;
    await svc.close();
    db.close();
    const svcReopen = createMaterialService({ dataDir: join(rig.root, 'mat-a'), embeddingModelDir: BGE_DIR, encoder: mkEncoder() });
    const stReopen = await svcReopen.status('case-w09-a');
    assert.equal(stReopen.activeGeneration, genBefore, '关闭重开后 activeGeneration 保持');
    assert.ok(stReopen.indexedDocuments >= 2, `重开后 indexedDocuments 保持（实测 ${stReopen.indexedDocuments}）`);
    const db2 = new DatabaseSync(join(rig.root, 'mat-a', 'material-index.db'));
    assert.ok(db2.prepare('SELECT COUNT(*) AS n FROM knowledge_chunks_fts_cjk').get().n > 0, 'FTS 行跨开关保留');

    // 预期17：sparseEmbedding 装配链——存活时可用，close 后具名降级
    const sparseNow = await encodeSparseForChunk('借款凭证', { documentId: 'd', chunkId: 'c' });
    assert.equal(sparseNow.available, true, '装配后 encodeSparseForChunk available');
    assert.ok(sparseNow.sparseIndices.length > 0 && sparseNow.sparseValues.length === sparseNow.sparseIndices.length, '稀疏 indices/values 成对');
    await svcReopen.close();
    const sparseOff = await encodeSparseForChunk('借款凭证', { documentId: 'd', chunkId: 'c' });
    assert.equal(sparseOff.available, false, 'close 后 available:false（明确降级）');
    assert.equal(sparseOff.reason, 'materials_not_wired', '具名 reason=materials_not_wired');

    // 预期18：A1235 retrieval-delta——页 hash、400/50 窗口、32 批、10000 预算页级回退、四元组缓存键
    const delta = await import(mod('plugins/dsh-engine/knowledge/upstream/vendor-registry/retrieval-delta.mjs'));
    const pageHash = delta.computePageHash('某页内容');
    assert.equal(pageHash, delta.computePageHash('某页内容'), '页 hash 稳定');
    assert.notEqual(pageHash, delta.computePageHash('另一页'), '内容变 hash 变');
    const chunks400 = delta.pageChunks('字'.repeat(1000));
    assert.ok(chunks400.length >= 2 && chunks400[0].charStart === 0, '400/50 窗口切分');
    assert.ok(chunks400[1].charStart > 0 && chunks400[1].charStart < 400, '重叠窗口步进 < 400');
    const batches = delta.buildEmbeddingBatches(Array.from({ length: 70 }, (_, i) => i));
    assert.deepEqual(batches.map((b) => b.length), [32, 32, 6], '32 条嵌入批次');
    const manyPages = Array.from({ length: 40 }, (_, i) => ({ pageKey: `p${i}`, sourceId: 's', revision: '1', text: '字'.repeat(400) }));
    assert.equal(delta.subChunkBudgetPlan(manyPages, new Map(), 10000).mode, 'child', '预算内按子块窗口');
    const overPlan = delta.subChunkBudgetPlan(Array.from({ length: 30 }, (_, i) => ({ pageKey: `q${i}`, sourceId: 's', revision: '1', text: '字'.repeat(400) })), new Map(), 10);
    assert.equal(overPlan.mode, 'page', '超预算页级回退');
    assert.equal(delta.shouldRebuildChunk({ pageHash: 'h1', chunkVersion: 'v1', modelIdentity: 'm1', dimensions: 1024, childCount: 1 }, { pageHash: 'h1', chunkVersion: 'v1', modelIdentity: 'm1', dimensions: 1024, maxChildren: 10000 }), false, '四元组一致不重建');
    assert.equal(delta.shouldRebuildChunk({ pageHash: 'h1', chunkVersion: 'v1', modelIdentity: 'm1', dimensions: 1024, childCount: 1 }, { pageHash: 'h2', chunkVersion: 'v1', modelIdentity: 'm1', dimensions: 1024, maxChildren: 10000 }), true, '页 hash 变则重建');
    assert.equal(delta.computeChangeFingerprint('文本').length, 384, 'hashed_embedding 概念：384 维变更指纹');
    assert.equal(typeof delta.buildModelIdentity({ modelId: 'm', dimensions: 1024, pooling: 'cls' }), 'string', '模型签名含 model/dim/pooling');

    // 预期19：indexingPausedState 改存 material-index.db（DB 边界；失败抛错不当未暂停）
    const { persistPausedState, loadPausedStateForCase, setPausedStateDatabase } = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/indexing/indexingPausedState.js'));
    assert.equal(loadPausedStateForCase('case-w09-a', null), false, '库未装配时无持久化记录（未暂停）');
    setPausedStateDatabase(db2);
    persistPausedState('case-w09-a', true, null, 'user');
    assert.equal(loadPausedStateForCase('case-w09-a', null), true, '用户暂停持久化后可恢复');
    persistPausedState('case-w09-a', false, null);
    assert.equal(loadPausedStateForCase('case-w09-a', null), false, '解除暂停后为未暂停');
    setPausedStateDatabase(null);
    assert.throws(() => persistPausedState('c', true, null, 'user'), /未装配/, '库未装配时持久化抛给 UI');

    // 预期20：embeddingBatch 固定 32 条/批（A1235 差量）
    const { EMBEDDING_BATCH_SIZE } = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/indexing/embeddingBatch.shared.js'));
    assert.equal(EMBEDDING_BATCH_SIZE, 32, '批次固定 32');

    // 预期21：vectorStore/index.js 维度 1024；调度/恢复/通知面导出在位（无 window 依赖）
    const vsIndex = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/vectorStore/index.js'));
    assert.equal(vsIndex.getEmbeddingDimensions(), 1024, 'dense 维度固定 1024');
    assert.equal(vsIndex.ULID_REGEX.test(generateId()), true, 'ULID_REGEX 与 generateId 同口径');
    // jobScheduler 与 P12-W19 的模块树耦合（services/drizzle 等），整文件 import 会拉起
    // 跨包依赖——按施工单第 140 行口径做文件级确认：本包要用的导出全部在位。
    const schedSrc = readFileSync(join(repo, 'plugins/dsh-engine/knowledge/upstream/doc-worker/main/indexing/jobScheduler.js'), 'utf8');
    for (const fn of ['startIndexingScheduler', 'cancelCaseIndexing', 'waitForCaseJobsToSettle', 'registerCaseDirectory', 'setParseWorker', 'getIndexingUiSnapshotRevision', 'listDocumentStatusSnapshot']) {
      assert.ok(new RegExp(`export (async )?function ${fn}\\b`).test(schedSrc), `jobScheduler 导出在位：${fn}`);
    }
    assert.ok(!/from 'electron'/.test(schedSrc), 'jobScheduler 无 electron window 依赖');
    assert.ok(/parseWorker\.parse\(absolutePath, latestHash, hashedSize, \{ signal: abort\.signal \}\)/.test(schedSrc), 'parse 阶段接注入 parseWorker 并同传 abort signal');
    assert.ok(/running\.abort\.abort\(\)[\s\S]*waitForCaseJobsToSettle\(caseId\)/.test(schedSrc), 'cancel 先逐作业 abort 再等 settle');
    const recovSrc = readFileSync(join(repo, 'plugins/dsh-engine/knowledge/upstream/doc-worker/main/indexing/jobRecovery.js'), 'utf8');
    assert.ok(/export function recoverInterruptedIndexJobs/.test(recovSrc), 'recoverInterruptedIndexJobs 在位');
    const notifier = await import(mod('plugins/dsh-engine/knowledge/upstream/doc-worker/main/indexing/indexingCompletionNotifier.js'));
    assert.equal(typeof notifier.emitIndexingCompletedNotification, 'function', '完成通知在位（无 window 依赖）');
    notifier.emitIndexingCompletedNotification(); // 无 writer 也绝不抛（纯状态登记）
    db2.close();
  } finally {
    await rig.close();
  }
});

section('P05-W01', '法条核验与文书内法规引用核查（版本/时点 fail-closed）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { writeFileSync, mkdirSync, mkdtempSync } = await import('node:fs');
  const { join, resolve, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { sendJson } = await import('../runtime/dist/server/http-server.js');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => { if (!/^http:\/\/127\.0\.0\.1(?::\d+)?\//.test(String(url))) throw Error('probe blocks external network'); return nativeFetch(url, options) };

  // ══════ A：纯函数面（不依赖 rig）——extractor 三扩 / 服务矩阵 / sources / citation-verify ══════
  {
    const extractor = await import('../plugins/dsh-engine/legal/verify/lawReferenceExtractor.shared.js');
    const service = await import('../plugins/dsh-engine/legal/verify/lawVerificationService.shared.js');
    const sources = await import('../plugins/dsh-engine/legal/sources.js');
    const citationVerify = await import('../plugins/dsh-engine/legal/citation-verify.js');

    // ── 预期①（解析层）：全角/阿拉伯/中文/之N/款项各自解析，原文与 claim 分开，裸条号列 unsupported_formats ──
    const TEXT = '依据《甲法》第十二条与《甲法》第12条；全角《甲法》第１２条；子条《甲法》第12条之二第二款；跨法一句《甲法》第12条、《乙法》第1条并列。裸第188条不在书名号内。';
    const plan = extractor.extractLawReferences(TEXT);
    assert.equal(plan.references.length, 6, '六处成对引用全部抽出（中文/阿拉伯/全角/之N款项/跨法并列）');
    assert.ok(plan.references.every((r) => TEXT.slice(r.anchor.start, r.anchor.end) === r.raw), 'span 不串：每条 raw 与原文切片一致（归属正确）');
    assert.ok(plan.references.some((r) => r.articleNo === '第十二条' && r.articleIndex === null), '中文条号解析（第十二条 → articleNo 保留中文形态）');
    assert.ok(plan.references.some((r) => r.raw.includes('第12条') && r.articleIndex === 12 && !r.subArticle), '阿拉伯条号走数字索引路径（第12条 → articleIndex 12）');
    assert.ok(plan.references.some((r) => r.raw.includes('１２') && r.articleIndex === 12), '全角条号解析并与阿拉伯同键（第１２条 → articleIndex 12）');
    const sub = plan.references.find((r) => r.raw.includes('之二'));
    assert.ok(sub && sub.subArticle === true && sub.paragraph === '第二款' && sub.articleNo === '第12条之二', '之N 与款项层级各自解析（第12条之二+第二款，子条不抹）');
    assert.ok(sub.sourceId !== plan.references.find((r) => r.articleIndex === 12 && !r.subArticle).sourceId, '子条 sourceId 与主条不同键（第12条之二 ≠ 第12条）');
    assert.equal(plan.unsupportedFormats.length, 1, '裸条号列 unsupported_formats（1 条，不算已核分母）');
    assert.equal(plan.unsupportedFormats[0].raw, '第188条', '裸条号原文捕获');
    assert.deepEqual(extractor.extractLawReferences('第188条与第12条均无书名号').references, [], '无《》不成对引用不进 references（不当已核）');
    assert.equal(extractor.extractLawReferences(null).references.length, 0, '非字符串输入返回空计划（永不抛错）');

    // ── A0311 矩阵（内存假件直测纯内核）──
    let searchCalls = 0, lookupCalls = 0, exactCalls = 0;
    const mkPorts = (over = {}) => ({
      search: async () => { searchCalls++; return { kind: 'hit', hits: [{ title: '甲法', bbbs: 'W1', effectiveStatusLabel: '有效', promulgationDate: '20200101', effectiveDate: '20200601' }] } },
      getArticle: async () => { lookupCalls++; return { kind: 'hit', fragments: ['第十二条 合成主体应当履行法定义务，并承担相应责任。'] } },
      getByWJBS: async () => { exactCalls++; return { kind: 'not_found' } },
      citationGate: (row, asOf) => sources.normalizeEffectiveStatus(row, asOf),
      readExisting: () => null,
      readCachedArticle: () => null,
      generateId: (() => { let i = 0; return () => `r${++i}` })(),
      now: () => new Date('2026-06-01T00:00:00Z'),
      ...over,
    });
    // EMPTY_DRAFT
    assert.deepEqual(await service.runVerificationTask({ caseId: 'c', generatedResultId: 'g', draftText: '没有任何引用的文本。' }, mkPorts()), [], '空稿：无引用返回空数组（不当全稿无引用全绿）');
    // REFINE：每法 1 次 search、每引用 1 次 lookup
    searchCalls = 0; lookupCalls = 0;
    const refineRows = await service.runVerificationTask(
      { caseId: 'c1', generatedResultId: 'g1', draftText: '依据《甲法》第十二条，合成主体应当履行法定义务。另见《甲法》第12条同义务。' }, mkPorts());
    assert.equal(refineRows.length, 2, '两处引用全量出分母');
    assert.equal(searchCalls, 1, '同法两引用只 search 一次（每法一次预算纪律）');
    assert.equal(lookupCalls, 2, '每引用各 1 次 lookup（计数保留）');
    assert.ok(refineRows.every((r) => r.verificationStatus === 'verified'), '精查命中且关键词同源 → verified');
    // CACHE_HIT：0 外呼；A0311 纠正——cached.verificationStatus 不得赋给 effectiveStatus
    {
      let blocked = 0;
      const cachedPorts = mkPorts({
        search: async () => { blocked++; return { kind: 'unavailable' } },
        readCachedArticle: () => ({ articleContent: '第十二条 合成主体应当履行法定义务，并承担相应责任。', lawTitle: '甲法', verificationStatus: 'verified', effectiveStatus: '已修改', effectiveFrom: '20170601', supersededFrom: '20260601', bbbs: 'W0' }),
      });
      const rows = await service.runVerificationTask({ caseId: 'c1', generatedResultId: 'g2', asOf: '20250101', draftText: '依据《甲法》第十二条，合成主体应当履行法定义务。' }, cachedPorts);
      assert.equal(blocked, 0, '缓存命中 0 法源外呼');
      assert.equal(rows[0].verificationStatus, 'verified', '缓存内容本地比对可 verified');
      assert.notEqual(rows[0].effectiveStatus, 'verified', 'A0311：cached.verificationStatus 不冒充 effectiveStatus');
      assert.equal(rows[0].effectiveStatus, 'historical', 'A0311：效力经注入 citationGate(asOf) 独立判定（历史区间 → historical）；不取 cached.verificationStatus');
      assert.equal(rows[0].effectiveGate.status, 'historical', 'effectiveGate 证据对象随行');
      assert.ok(rows[0].effectiveGate.warning.includes('不得作为现行依据'), '独立判定带历史警告签注');
    }
    // BUDGET_EXCEEDED：30 次用尽 → 超限条 unverified 且具名
    {
      const many = Array.from({ length: 31 }, (_, i) => `《甲法》第${i + 1}条规定合成主体义务。`).join('');
      searchCalls = 0;
      const rows = await service.runVerificationTask({ caseId: 'c1', generatedResultId: 'g3', draftText: many }, mkPorts());
      assert.equal(rows.length, 31, '31 条引用全量出分母');
      assert.equal(searchCalls, 1, '31 条仍只 search 一次');
      assert.ok(rows.slice(29).every((r) => r.verificationStatus === 'unverified' && r.limitationNote.includes('预算')), `第 30/31 条预算超限 unverified 且具名（got ${rows[29].verificationStatus}）`);
      assert.ok(rows.slice(0, 29).every((r) => r.verificationStatus === 'verified'), '预算内 29 条真实核验');
    }
    // REVERIFIED_RESAVE + 真刷新：verified 短路复用；refreshSource=true 不短路
    {
      const existPorts = mkPorts({
        readExisting: () => ({ status: 'verified', officialContentSnapshot: '旧版快照', bbbs: 'OLD', effectiveStatus: '有效', promulgatedOn: '20200101', effectiveFrom: '20200601', source: 'local' }),
        search: async () => { searchCalls++; return { kind: 'unavailable' } },
      });
      searchCalls = 0;
      const short = await service.runVerificationTask({ caseId: 'c1', generatedResultId: 'g4', mode: 'reverify', draftText: '依据《甲法》第十二条，合成主体应当履行法定义务。' }, existPorts);
      assert.equal(short[0].verificationStatus, 'verified', 'reverify：verified 短路复用');
      assert.equal(short[0].source, 'local', '短路复用保既有行来源');
      assert.equal(searchCalls, 0, '短路复用 0 外呼');
      searchCalls = 0;
      const fresh = await service.runVerificationTask({ caseId: 'c1', generatedResultId: 'g5', mode: 'reverify', refreshSource: true, draftText: '依据《甲法》第十二条，合成主体应当履行法定义务。' }, existPorts);
      assert.ok(searchCalls > 0, 'A0311：refreshSource=true 真刷新当前源（verified 不永久短路旧版）');
      assert.equal(fresh[0].verificationStatus, 'unverified', '刷新走精查且源不可用时如实 unverified（不粘滞旧 verified）');
    }
    // CROSS_CASE：任务键随 caseId 区分；asOf/文书版本随行
    {
      const seenCases = [];
      const rows = await service.runVerificationTask(
        { caseId: 'case-A', generatedResultId: 'g6', documentId: 'doc-9', revision: 3, asOf: '20260601', draftText: '依据《甲法》第十二条，合成主体应当履行法定义务。' },
        mkPorts({ readExisting: (caseId) => { seenCases.push(caseId); return null } }));
      assert.deepEqual(seenCases, ['case-A'], 'readExisting 收到本案件 id（跨案隔离键）');
      assert.equal(rows[0].caseId, 'case-A', 'caseId 随结果行');
      assert.equal(rows[0].documentId, 'doc-9', '任务键扩展 documentId 随结果存');
      assert.equal(rows[0].revision, 3, 'revision 随结果存');
      assert.equal(rows[0].asOf, '20260601', 'asOf 随结果存');
    }
    // 幂等队列（IDEMPOTENT_REPEAT）：运行中再次触发同键=合并（串行取最新文本重跑，不并行重复精查）；不同键并存
    {
      const runs = [];
      let inFlight = 0, maxInFlight = 0;
      const queue = new service.VerificationQueue({
        run: async (task) => {
          inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
          runs.push({ caseId: task.caseId, draftText: task.draftText });
          await new Promise((r) => setTimeout(r, 5));
          inFlight--;
          return [];
        },
        onComplete: () => {},
      });
      const task = { caseId: 'c1', generatedResultId: 'g7', documentId: 'd', revision: 1, asOf: '20260601', draftText: '十二' };
      assert.equal(queue.enqueue(task), 'added', '首队 added');
      assert.equal(queue.enqueue({ ...task, draftText: '十二改' }), 'merged', '同键（caseId+generatedResultId+documentId+revision+asOf）运行中再次触发=合并入队');
      assert.equal(queue.enqueue({ ...task, caseId: 'c2' }), 'added', '跨案不同键独立入队');
      await queue.whenIdle();
      assert.deepEqual(runs, [
        { caseId: 'c1', draftText: '十二' },
        { caseId: 'c1', draftText: '十二改' },
        { caseId: 'c2', draftText: '十二' },
      ], '合并语义：运行中触发不并行、完成后按最新底稿文本串行重跑；跨案独立');
      assert.equal(maxInFlight, 1, '任一时刻至多一个任务在跑（不并发放大法源请求）');
      assert.equal(service.normalizeVerificationInput({ caseId: 'c', generatedResultId: 'g', draftText: 'x', asOf: '2026-06-01' }).asOf, '20260601', '入参归一：YYYY-MM-DD 折叠 YYYYMMDD');
      assert.equal(service.normalizeVerificationInput({ caseId: 'c', generatedResultId: 'g', draftText: 'x', asOf: '2026年' }), null, '非法时点 fail-closed（不猜）');
    }
    // 子条反例（A0311）：数字专用端点取不到子条 → 未核实；不拿主条冒充
    {
      exactCalls = 0;
      const rows = await service.runVerificationTask({ caseId: 'c1', generatedResultId: 'g8', draftText: '按《甲法》第188条之一执行处理。' }, mkPorts());
      assert.equal(rows[0].subArticle, true, '子条引用标记为 subArticle');
      assert.equal(rows[0].verificationStatus, 'unverified', '源只返主条（getByWJBS not_found）→ 未核实，不得标 verified');
      assert.ok(rows[0].limitationNote.includes('子条'), `具名子条原因（got ${rows[0].limitationNote.slice(0, 16)}…）`);
      assert.equal(exactCalls, 1, '子条走注入 getByWJBS 精确端点');
    }
    // ── K0399（sources.normalizeEffectiveStatus）──
    assert.equal(sources.normalizeEffectiveStatus({ effectiveFrom: '20200101' }, '20260601'), 'UNKNOWN', '缺状态列 → UNKNOWN（不猜）');
    assert.equal(sources.normalizeEffectiveStatus({ status: '尚未施行', effectiveFrom: '20270101' }, '20260601'), 'not_yet_effective', '未生效且 asOf 在施行前 → not_yet_effective（不作当前依据）');
    const hist = sources.normalizeEffectiveStatus({ status: '已废止', effectiveFrom: '20170601', supersededFrom: '20260601', WJBS: 'W2017' }, '20250101');
    assert.equal(hist.status, 'historical', '废止/修订且 asOf 落历史区间 → historical 保旧正文');
    assert.equal(hist.asOfVersion, 'W2017', '历史签注带 asOfVersion');
    assert.ok(hist.warning.includes('不得作为现行依据'), '历史签注带警告');
    assert.equal(sources.normalizeEffectiveStatus({ status: '已修改', effectiveFrom: '20170601', supersededFrom: '20260601' }, '20260601'), 'UNKNOWN', 'asOf 落替代时点之后 → UNKNOWN（fail-closed，不冒现行）');
    const v1 = sources.normalizeEffectiveStatus({ status: '01', WJBS: 'A' }, '20260601');
    const v2 = sources.normalizeEffectiveStatus({ status: '03', WJBS: 'B', supersededFrom: '20270101' }, '20260601');
    assert.notDeepEqual(v1, v2, '同标题不同版本各自返回不合并');

    // ── G042（citation-verify 三态叶子 + 批量取消保分母）──
    const okRes = await citationVerify.verifyCitation({ lawName: '甲法', articleNo: '第十二条' }, { lookup: async () => ({ status: 'ok', document: { wjbs: 'W1', title: '甲法' }, article: { content: '正文' }, gate: { decision: 'ALLOWED' }, sourceRef: { wjbs: 'W1' } }) });
    assert.equal(okRes.status, 'ok', 'ok=精确命中');
    assert.ok(!!okRes.document && !!okRes.sourceRef && !!okRes.article, 'ok 带正文/版本/源链接');
    assert.equal((await citationVerify.verifyCitation({ lawName: '乙法' }, { lookup: async () => ({ status: 'needs_review', code: 'version_ambiguous', reason: '版本歧义', candidates: [1, 2] }) })).status, 'needs_review', '重名/版本歧义 → needs_review 不就近替代');
    assert.equal((await citationVerify.verifyCitation({ lawName: '丙法' }, { lookup: async () => ({ status: 'not_found', code: 'not_found_in_source' }) })).status, 'not_found', '显式零候选 → not_found');
    assert.equal((await citationVerify.verifyCitation({ lawName: '丁法' }, { lookup: async () => ({ status: 'unavailable', reason: '失联' }) })).status, 'unverified', '失联 → unverified');
    const kw = await citationVerify.verifyCitation({ query: '关键词' }, { search: async () => ({ kind: 'items', items: [{ wjbs: 'W9' }] }) });
    assert.equal(kw.status, 'candidate', '纯关键词搜索只标 candidate（永不 ok/已核）');
    assert.equal(kw.candidate, true, 'candidate 标记在位');
    assert.equal((await citationVerify.verifyCitation({}, {})).status, 'unverified', '无可解析入参 → unverified 具名');
    {
      const controller = new AbortController();
      let n = 0;
      const batch = await citationVerify.verifyBatch(
        Array.from({ length: 5 }, (_, i) => ({ lawName: `法${i}`, articleNo: '第一条' })),
        { lookup: async () => { n++; if (n === 2) controller.abort(); return { status: 'ok' } }, signal: controller.signal });
      assert.equal(batch.cancelled, true, '批核验取消标记 cancelled');
      assert.equal(batch.results.length, 5, '取消后分母保全（5 条全在 results）');
      assert.deepEqual(batch.results.slice(0, 2).map((r) => r.status), ['ok', 'ok'], '取消前 2 条真实结果');
      assert.deepEqual(batch.results.slice(2).map((r) => r.status), ['unverified', 'unverified', 'unverified'], '第 3-5 条 unverified 占位（保已核/未核分母）');
      assert.equal(batch.verifiedCount, 2, '已核计数=2');
      assert.equal(batch.pendingCount, 3, '未核分母 pendingCount=3');
    }
  }

  // ══════ B：真实 DSH 挂载工具面（合成镜像 stub + 外部 MCP stub） ══════
  const PREFIX = '1.2.156.3005.6-';
  const bodyOf = (gbrq, seq) => '04000000003000' + gbrq + String(seq).padStart(9, '0');
  const WJBS_2017 = PREFIX + bodyOf('20170101', 1);
  const WJBS_2026 = PREFIX + bodyOf('20260101', 2);
  const WJBS_LONE = PREFIX + bodyOf('20200101', 9);
  const EXTERNAL_CONTENT = '第十二条 2026年修订合成条文：合成主体应当履行法定义务并如实记录。';
  let stubMode = 'off'; // off | ok | timeout | 401 | broken | notfound | down
  const extCalls = { detail: 0, search: 0, all: 0 };
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const mkMirror = (dir, swap = false) => {
    mkdirSync(dir, { recursive: true });
    const docs = ['WJBS,DE_01001,BT,FWZH,ZDJGMC,GBRQ,SXRQ,SHXRQ,SXX,DE_01018,FLFGDZWJFLDM,URL'];
    const row2017 = `${WJBS_2017},${bodyOf('20170101', 1)},甲法,甲令第1号,测试机关,20170101,20170601,20260601,03,03,011,`;
    const row2026 = `${WJBS_2026},${bodyOf('20260101', 2)},甲法,甲令第2号,测试机关,20260101,20260601,,01,01,011,`;
    const rowLone = `${WJBS_LONE},${bodyOf('20200101', 9)},孤法,孤令第1号,测试机关,20200101,20200601,,01,01,011,`;
    docs.push(...(swap ? [row2026, row2017, rowLone] : [row2017, row2026, rowLone]));
    const contents = ['DE_01001,DE_02001,DE_02002'];
    for (let i = 1; i <= 101; i++) {
      const gbrq = String(20250000 + i);
      const body = bodyOf(gbrq, 400 + i);
      docs.push(`${PREFIX + body},${body},乙法,乙令第${i}号,测试机关,${gbrq},${gbrq},,01,01,020,`);
      if (i === 1) contents.push(`${body},第1条,第一条 乙法合成条文，义务主体照此办理。`);
    }
    writeFileSync(join(dir, 'legal_documents.csv'), docs.join('\n') + '\n');
    contents.push(`${bodyOf('20170101', 1)},第12条,第十二条 2017年合成条文：合成主体应当履行法定义务。`);
    contents.push(`${bodyOf('20170101', 1)},第188条,第一百八十八条 2017年合成主条正文。`);
    contents.push(`${bodyOf('20260101', 2)},第12条,${EXTERNAL_CONTENT}`);
    contents.push(`${bodyOf('20260101', 2)},第188条,第一百八十八条 2026年合成主条正文。`);
    writeFileSync(join(dir, 'legal_contents.csv'), contents.join('\n') + '\n');
    writeFileSync(join(dir, 'legal_relations.csv'), 'DE_03001,DE_03002,DE_03003,DE_03004\n');
    writeFileSync(join(dir, 'legal_sources.csv'), 'SOURCE_ID,SOURCE_NAME\nsrc-1,合成来源\n');
    writeFileSync(join(dir, 'SHA256SUMS'), Array.from({ length: 5 }, (_, i) => `hash${i}  file${i}\n`).join(''));
  };
  const makeExtra = (mirrorDir) => async (req, res, url) => {
    const p = url.pathname;
    if (p === '/v1/juscite.law.library/mirror') {
      sendJson(res, 200, { root: mirrorDir, complete: true, files: ['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS'], shaEntries: 5, shaSelf256: 'synthetic-law01', capturedAt: '2026-06-01T00:00:00Z' });
      return true;
    }
    if (p === '/v1/runtime/mcp/catalog') {
      extCalls.all++; // 目录探测也是外呼（down 模式重试走外呼的计数面）
      if (stubMode === 'down') { sendJson(res, 500, { message: '合成：外部目录不可达' }); return true }
      const tools = stubMode === 'off' ? [] : [
        { serverId: 'yuandian-law', toolName: 'yuandian_get_legal_article_detail', toolId: 'yuandian-law/yuandian_get_legal_article_detail', transport: 'sdk' },
        { serverId: 'yuandian-law', toolName: 'yuandian_search_laws_and_regulations', toolId: 'yuandian-law/yuandian_search_laws_and_regulations', transport: 'sdk' },
      ];
      sendJson(res, 200, { enabled: tools.length > 0, initialized: true, primaryLegalSource: null, servers: [], tools });
      return true;
    }
    if (p === '/v1/runtime/mcp/call' && req.method === 'POST') {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const toolId = String(body.toolId ?? '');
      const isDetail = toolId.endsWith('yuandian_get_legal_article_detail');
      const isSearch = toolId.endsWith('yuandian_search_laws_and_regulations');
      extCalls.all++; if (isDetail) extCalls.detail++; if (isSearch) extCalls.search++;
      const reply = (status, payload) => { try { sendJson(res, status, payload) } catch { /* 客户端已超时断开：真实中断沿 signal，不再补写 */ } };
      if (stubMode === 'down') { reply(503, { message: '合成：外部调用不可达' }); return true }
      if (stubMode === '401') { reply(401, { code: 'unauthorized', message: '合成：凭据无效' }); return true }
      if (stubMode === 'broken') { reply(200, { result: { isError: true, content: [{ type: 'text', text: '合成结构异常' }] }, isError: true }); return true }
      if (stubMode === 'timeout' && isDetail) { await delay(5000); reply(200, { result: { success: true, data: {} } }); return true }
      if (stubMode === 'notfound') { reply(200, { result: { success: true, message: '未查询到相关内容' } }); return true }
      if (isDetail) reply(200, { result: { success: true, data: { regulation_name: '甲法', article_number: '第12条', content: EXTERNAL_CONTENT, publication_date: '20260101', effective_date: '20260601', validity_status: '有效' } } });
      else if (isSearch) reply(200, { result: { success: true, data: [{ regulation_name: '甲法', primary_effect_level: '法律', publication_date: '20260101', effective_date: '20260601', validity_status: '有效' }] } });
      else reply(404, { message: 'synthetic: unknown tool' });
      return true;
    }
    return false;
  };

  process.env.JUSCITE_LAW_LOOKUP_TIMEOUT_MS = '1000'; // 隔离环境短超时（外呼超时路径秒级可测）
  const workRoot = mkdtempSync(join(repo, 'probes/out', 'law01-'));
  const mirrorDir = join(workRoot, 'mirror');
  mkMirror(mirrorDir, false);
  const rig = await absorbRig({ plugins: ['legal'], extra: makeExtra(mirrorDir), domain: 'legal' });
  try {
    assert.ok(['statute_lookup', 'statute_verify', 'statute_check_document', 'citation_verify', 'citation_verify_batch'].every((n) => rig.names.includes(n)), '五个法条核验工具全部注册（statute_lookup/statute_verify/statute_check_document/citation_verify/citation_verify_batch）');
    const tool = (name, args) => rig.tool(name, args, 'juscite.bridge.juscite-legal');
    const DRAFT = '依据《甲法》第12条，合成主体应当履行法定义务。子条另见《甲法》第188条之一。';

    // ═ 预期②（A0304）：双版本未指定日期 needs_review 无正文；指定 asOf 只取该版；旧版仅可回读不签现行 ═
    stubMode = 'off';
    const noAsOf = await tool('statute_lookup', { lawName: '甲法', articleNo: '第12条' });
    assert.equal(noAsOf.status, 'needs_review', '双版本未指定日期 → needs_review');
    assert.equal(noAsOf.code, 'version_ambiguous', 'needs_review 具名版本歧义');
    assert.ok(!noAsOf.article && !noAsOf.articles, 'needs_review 不带任何条文正文（只候选元数据）');
    assert.equal(noAsOf.candidates.length, 2, '两版候选元数据并列呈现（版本冲突分别呈现）');
    assert.ok(noAsOf.candidates.every((c) => c.wjbs && c.promulgatedOn && c.validity), '候选各带 WJBS/公布/施行与效力签注');
    const asOfLookup = await tool('statute_lookup', { lawName: '甲法', articleNo: '第12条', asOf: '20260601' });
    assert.equal(asOfLookup.status, 'ok', '指定 asOf=20260601 → 解析成功');
    assert.equal(asOfLookup.document.wjbs, WJBS_2026, '唯一可引版本（2026）被选中');
    assert.equal(asOfLookup.article.articleNo, '第12条', '唯一版本才读原文（条号随之返回）');
    assert.ok(asOfLookup.article.content.includes('2026年修订'), '条文取自所选版本');
    assert.equal(asOfLookup.citation.decision, 'ALLOWED', '现行签注取 as_of 效力闸（ALLOWED）');
    assert.equal(asOfLookup.document.validity.signsCurrent, true, 'signs_current=true（as_of 效力）');
    // 顺序调换结果不变（镜像行序反转的第二个 rig）
    const rig2mirror = join(workRoot, 'mirror-swapped');
    mkMirror(rig2mirror, true);
    const rig2 = await absorbRig({ plugins: ['legal'], extra: makeExtra(rig2mirror), domain: 'legal' });
    let swapped;
    try {
      swapped = await rig2.tool('statute_lookup', { lawName: '甲法', articleNo: '第12条', asOf: '20260601' }, 'juscite.bridge.juscite-legal');
    } finally { try { await rig2.close(); } catch {} }
    assert.equal(swapped.document.wjbs, WJBS_2026, '候选行序调换后 asOf 选版结果不变（确定性，不取第一）');
    // 旧版显式 WJBS 回读：原文可读，效力签注不因回读伪称现行
    const oldRead = await tool('statute_lookup', { wjbs: WJBS_2017, articleNo: '第12条', asOf: '20260601' });
    assert.equal(oldRead.status, 'ok', '旧版按唯一 WJBS 可回读');
    assert.ok(!!oldRead.article && oldRead.article.content.includes('2017年'), '旧版原文可读（历史材料）');
    assert.equal(oldRead.document.validity.decision, 'BLOCKED', '旧版现行签注仍取 as_of 效力闸（BLOCKED）');
    assert.ok(/SUPERSEDED/.test(oldRead.document.validity.code), '旧版签注具名 SUPERSEDED（不伪称现行）');
    assert.equal(oldRead.document.validity.signsCurrent, false, '旧版回读 signs_current=false');

    // ═ 预期③：候选未穷尽（101 同名）needs_review 不自动选第一；唯一 WJBS ok；零候选 not_found ═
    const crowded = await tool('statute_lookup', { lawName: '乙法', articleNo: '第1条' });
    assert.equal(crowded.status, 'needs_review', '101 条同名候选未穷尽 → needs_review');
    assert.equal(crowded.code, 'candidates_not_exhausted', '具名未穷尽（不拿 top100 假称唯一）');
    assert.ok(!crowded.article, '未穷尽不返条文不自动选第一');
    const byId = await tool('statute_lookup', { wjbs: WJBS_2026, articleNo: '第12条', asOf: '20260601' });
    assert.equal(byId.status, 'ok', '唯一 WJBS 直读 ok');
    assert.equal(byId.document.wjbs, WJBS_2026, 'WJBS 直读取该版');
    const missing = await tool('statute_lookup', { lawName: '丙法' });
    assert.equal(missing.status, 'not_found', '零候选 → not_found（无数据库不编造命中）');
    assert.equal(missing.code, 'not_found_in_source', '本地未收录≠全球虚构（具名 not_found_in_source）');
    const lone = await tool('statute_lookup', { lawName: '孤法', articleNo: '第2条', asOf: '20260601' });
    assert.equal(lone.status, 'ok', '孤法元数据可定位');
    assert.equal(lone.carrierMissing, true, '载体空（仅有元数据行）→ carrier_missing 语义具名，不编造条文');

    // ═ 预期①（工具面）：statute_check_document 逐条 span/状态；裸条号 unsupported 不算已核；载体/缺标题不判虚构 ═
    const DOC_TEXT = '依据《甲法》第12条，合成主体应当履行法定义务。对照《甲法》第12条与全角《甲法》第１２条；子条见《甲法》第十二条之二第二款。跨法一句：《甲法》第12条、《乙法》第1条同段并列。载体缺失见《孤法》第2条。文末裸第188条不在书名号内。';
    stubMode = 'off';
    const docCheck = await tool('statute_check_document', { documentId: 'doc-synth-1', revision: 2, asOf: '20260601', text: DOC_TEXT });
    assert.equal(docCheck.ok, true, 'statute_check_document 发起成功');
    assert.equal(docCheck.total, 7, `七处成对引用全进分母（got ${docCheck.total}）`);
    assert.equal(docCheck.unsupportedFormats.length, 1, '裸条号列 unsupported_formats');
    assert.equal(docCheck.unsupportedFormats[0].raw, '第188条', '裸条号原文（不计入已核 total）');
    const reportId = docCheck.id;
    const docReport = await rig.request(`/statute-checks?id=${encodeURIComponent(reportId)}`);
    assert.equal(docReport.status, 200, '报告读取路由 200');
    const report = docReport.body.report;
    assert.equal(report.documentId, 'doc-synth-1', '报告绑定 documentId');
    assert.equal(report.revision, 2, '报告绑定 revision');
    assert.equal(report.asOf, '20260601', '报告绑定查询时点');
    assert.ok(report.references.every((r) => DOC_TEXT.slice(r.span[0], r.span[1]) === r.raw), '每条 span 切片与 raw 一致（引文归属正确不串）');
    const refOf = (needle) => report.references.find((r) => r.raw.includes(needle));
    assert.equal(refOf('《甲法》第12条').status, 'verified', '现行版本命中条文 → verified');
    assert.equal(refOf('之二').status, 'needs_review', '子条不在真实正文 → needs_review');
    assert.equal(refOf('之二').code, 'article_not_in_source', '显式缺条具名（不冒主条）');
    assert.equal(refOf('第１２条').raw.includes('１２'), true, '全角引用原样保留在条目');
    assert.equal(refOf('《乙法》').status, 'needs_review', '文书核查面同样拒未穷尽候选');
    assert.equal(refOf('《乙法》').code, 'candidates_not_exhausted', '未穷尽具名');
    const loneRef = refOf('《孤法》');
    assert.equal(loneRef.status, 'UNKNOWN', '载体空 → UNKNOWN（A1029 修旧：不判虚构）');
    assert.equal(loneRef.code, 'carrier_missing', 'carrier_missing 具名');
    assert.ok(report.references.filter((r) => r.status === 'verified').every((r) => r.validity.decision === 'ALLOWED' && r.sourceRef?.wjbs === WJBS_2026), 'verified 条目带 as_of 效力签注与可回查 sourceRef');
    assert.ok(docCheck.counts.verified >= 4, `verified 计数真实（got ${docCheck.counts.verified}）`);
    // 零引用文稿：只报未提取不全绿
    const emptyDoc = await tool('statute_check_document', { documentId: 'doc-empty', text: '本文稿没有任何法规引用。' });
    assert.equal(emptyDoc.total, 0, '零引用稿 total=0');
    assert.equal(emptyDoc.unsupportedFormats.length, 0, '零引用稿无未支持形式');
    assert.ok(emptyDoc.note.includes('未提取'), '零引用只报未提取不全绿（note 具名）');

    // ═ 预期⑤（重启恢复）：报告重开逐条定位 ═
    await rig.reopen();
    const reopened = await rig.request(`/statute-checks?id=${encodeURIComponent(reportId)}`);
    assert.equal(reopened.status, 200, '重启后同 id 报告可读（legal dataDir 落盘）');
    const report2 = reopened.body.report;
    assert.equal(report2.total, 7, '重启后报告条目数不变');
    assert.ok(report2.references.every((r, i) => DOC_TEXT.slice(r.span[0], r.span[1]) === r.raw && r.raw === report.references[i].raw), '重启后逐条 span 回原稿原文（逐条定位）');

    // ═ 预期⑥（镜像链 statute_verify）：mirror 模式 verified + 子条未核实 ═
    stubMode = 'off';
    const mv = await tool('statute_verify', { draftText: DRAFT, caseId: 'case-m', documentId: 'doc-m', revision: 1, asOf: '20260601' });
    assert.equal(mv.total, 2, 'statute_verify 两条引用出分母');
    assert.equal(mv.entries[0].status, 'verified', '镜像精查命中 → verified');
    assert.equal(mv.entries[0].effectiveStatus, '有效', '效力签注=镜像行效力标签（as_of 选版唯一可引已由效力闸完成）');
    assert.equal(mv.entries[0].source, 'flk', '镜像现查标记 flk');
    assert.equal(mv.entries[1].status, 'unverified', '子条（第188条之一，镜像只有主条）→ 未核实');

    // ═ 预期④（A0299 外部路由）：每场景用未沉淀条号，避免沉淀缓存短路外部路径 ═
    const draftFor = (no, text) => `依据《甲法》第${no}条，${text}。`;
    stubMode = 'ok';
    extCalls.detail = 0; extCalls.search = 0; extCalls.all = 0;
    const ext1 = await tool('statute_verify', { draftText: draftFor(188, '合成主体应当履行法定义务'), caseId: 'case-x', asOf: '20260601' });
    assert.equal(ext1.total, 1, '外部链单引用出分母');
    assert.equal(ext1.entries[0].status, 'verified', '外部 ok：核验命中外部条文');
    assert.equal(ext1.entries[0].source, 'flk', '外部源调用标记 official');
    assert.equal(extCalls.detail, 1, '首次外部回查 1 次');
    const ext2 = await tool('statute_verify', { draftText: draftFor(188, '合成主体应当履行法定义务'), caseId: 'case-x2', asOf: '20260601' });
    assert.equal(extCalls.detail, 1, 'A0299：成功缓存同键二次零外呼（回查缓存命中）');
    assert.equal(ext2.entries[0].status, 'verified', '缓存命中二次结果一致（本地比对）');
    assert.equal(ext2.entries[0].source, 'local', '二次走沉淀缓存标记 local（源可见，不冒外部现查）');
    // 超时：外部失败 0 本地 fallback（镜像里明明有同条主条）
    stubMode = 'timeout';
    const extTimeout = await tool('statute_verify', { draftText: draftFor(189, '合成主体应当履行法定义务'), caseId: 'case-t', asOf: '20260601' });
    assert.equal(extTimeout.entries[0].status, 'unverified', '外部超时 → unverified（不拿本地结果掩盖）');
    assert.ok((extTimeout.entries[0].limitationNote ?? '').includes('超时'), '超时具名原因（回查超时）');
    // 401：凭据无效 → 外部失败 0 fallback
    stubMode = '401';
    const ext401 = await tool('statute_verify', { draftText: draftFor(190, '合成主体应当履行法定义务'), caseId: 'case-a', asOf: '20260601' });
    assert.equal(ext401.entries[0].status, 'unverified', '外部 401 → unverified（0 本地 fallback）');
    assert.ok((ext401.entries[0].limitationNote ?? '').length > 0, '401 具名原因随行');
    // 结构异常：isError 负载 → 具名失败不回落
    stubMode = 'broken';
    const extBroken = await tool('statute_verify', { draftText: draftFor(191, '合成主体应当履行法定义务'), caseId: 'case-b', asOf: '20260601' });
    assert.equal(extBroken.entries[0].status, 'unverified', '外部结构异常 → unverified');
    // not_found：外部合法未收录 → not_found 返回空（不判虚构不回本地）
    stubMode = 'notfound';
    const extMissing = await tool('statute_verify', { draftText: draftFor(192, '合成主体应当履行法定义务'), caseId: 'case-n', asOf: '20260601' });
    assert.equal(extMissing.entries[0].status, 'not_found', '外部 not_found → 未收录（返回空）');
    // 断开 stub（down）重试走外呼：每次尝试都真出外呼（计数增长），结果具名失败不静默回落
    stubMode = 'down';
    const beforeDown = extCalls.all;
    const extDown1 = await tool('statute_verify', { draftText: draftFor(193, '合成主体应当履行法定义务'), caseId: 'case-d', asOf: '20260601' });
    const afterDown1 = extCalls.all;
    const extDown2 = await tool('statute_verify', { draftText: draftFor(194, '合成主体应当履行法定义务'), caseId: 'case-d2', asOf: '20260601' });
    assert.ok(afterDown1 > beforeDown, '断开后首次重查真实外呼（计数增长）');
    assert.ok(extCalls.all > afterDown1, '失败不缓存：二次重查再次外呼（可重试）');
    assert.equal(extDown1.entries[0].status, 'unverified', '断开后具名 unverified（不静默回落本地）');
    assert.equal(extDown2.entries[0].status, 'unverified', '断开后二次重查同样具名 unverified');
    // 仅全池明确 inactive（catalog 空）才走本地镜像
    stubMode = 'off';
    const offMode = await tool('statute_verify', { draftText: draftFor(195, '合成主体应当履行法定义务'), caseId: 'case-o', asOf: '20260601' });
    assert.equal(offMode.entries[0].source, 'flk', '全池 inactive（未配置外部源）→ 走镜像现查（不阻塞）');
    assert.ok(['verified', 'mismatched'].includes(offMode.entries[0].status), `镜像链如实出四态（got ${offMode.entries[0].status}）`);

    // ═ citation_verify / citation_verify_batch 工具面（G042） ═
    stubMode = 'off';
    const cvOk = await tool('citation_verify', { lawName: '甲法', articleNo: '第12条', asOf: '20260601' });
    assert.equal(cvOk.status, 'ok', 'citation_verify ok=精确命中');
    assert.equal(cvOk.document.wjbs, WJBS_2026, 'citation_verify 带版本（WJBS）');
    const cvKw = await tool('citation_verify', { query: '乙法' });
    assert.equal(cvKw.status, 'candidate', '工具面纯关键词 → candidate 不标已核（K0262：列工具/候选不得标找到）');
    assert.equal(cvKw.candidate, true, 'candidate 标记在位');
    const cvMissing = await tool('citation_verify', { lawName: '丙法' });
    assert.equal(cvMissing.status, 'not_found', '工具面零候选 not_found 不编造');
    const batchTool = await tool('citation_verify_batch', { refs: [
      { lawName: '甲法', articleNo: '第12条', asOf: '20260601' },
      { lawName: '乙法', articleNo: '第1条' },
      { lawName: '丙法' },
    ] });
    assert.equal(batchTool.cancelled, false, '不取消：批核验完整执行');
    assert.equal(batchTool.pendingCount, 0, 'pendingCount=0（无未核分母）');
    assert.deepEqual(batchTool.results.map((r) => r.status), ['ok', 'needs_review', 'not_found'], '批量逐条状态各自如实（增量执行）');
  } finally {
    delete process.env.JUSCITE_LAW_LOOKUP_TIMEOUT_MS;
    globalThis.fetch = nativeFetch;
    try { if (rig.server.listening) { rig.server.closeAllConnections(); await new Promise((r) => rig.server.close(r)); } await rig.host.disposeAllAsync(); } catch {}
  }
});


section('P05-W07', '检索查询确认链、Provider fail-closed、响应字段校验与载荷隐私化（合成响应 fixture＋隐私审查 stub＋worker 直调，无外网）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { join, resolve, dirname } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const { sendJson } = await import('../runtime/dist/server/http-server.js');
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

  // ---- 断网纪律：非 127.0.0.1 的 fetch 一律拒绝 ----
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => { if (!/^http:\/\/127\.0\.0\.1(?::\d+)?\//.test(String(url))) throw Error('probe blocks external network'); return nativeFetch(url, options) };

  // ---- 合成 pkulaw 响应 fixture 三份（结构化正常含部分废止+未知文种 / 多 text 块首段说明+结构化 / 字段类型·日期错误） ----
  const FIX_OK = { structuredContent: [
    { gid: 'PKU-1', title: '劳动合同法', effectiveness: '法律', article: '第八十七条 用人单位违反本法规定解除劳动合同的，应当依照本法第四十七条规定的经济补偿标准的二倍向劳动者支付赔偿金。', issue_department: '全国人大常委会', issue_date: '2012-12-28', implementation_date: '2013-07-01', timeliness: '现行有效', url: 'https://pkulaw.invalid/PKU-1' },
    { gid: 'PKU-2', title: '某合成条例', effectiveness: '部分废止或失效', timeliness: '部分废止或失效' },
    { gid: 'PKU-3', title: '某合成地方规定', effectiveness: '地方政府规章', timeliness: '现行有效' },
  ] };
  const FIX_MULTI = { content: [
    { type: 'text', text: '以下是本轮检索的说明文字，不是 JSON 结构化结果，用于验证首段说明不破坏有结构结果。' },
    { type: 'text', text: JSON.stringify([{ gid: 'PKU-9', title: '民法典', effectiveness: '法律', article: '第一千零一条 合成附则条文。', timeliness: '现行有效' }]) },
  ] };
  const FIX_BAD = { structuredContent: [
    { gid: 123, title: '类型错误合成法', effectiveness: '法律' },
    { gid: 'PKU-7', title: '日期错误合成法', effectiveness: '法律', issue_date: '2024年3月' },
  ] };
  // 重验新版本 fixture（同 gid 不同正文 → 新版本引用）
  const FIX_REVALIDATED = { structuredContent: { gid: 'PKU-1', title: '劳动合同法', effectiveness: '法律', article: '第八十七条（2027 修正后正文）用人单位违反本法规定解除劳动合同的，应当支付二倍赔偿金。', issue_department: '全国人大常委会', issue_date: '2012-12-28', implementation_date: '2013-07-01', timeliness: '已被修改', url: 'https://pkulaw.invalid/PKU-1#2027' } };

  // ---- stub MCP catalog + call 路由（extra 面；modes: ok/empty/401/expired/down/revalidate） ----
  const stub = { catalog: 'on', mode: 'ok', calls: 0 };
  const mcpExtra = async (req, res, url) => {
    if (url.pathname === '/v1/runtime/mcp/catalog') {
      const tools = stub.catalog === 'on'
        ? [{ serverId: 'pkulaw', toolName: 'search_article', toolId: 'pkulaw:search_article', transport: 'synthetic' }]
        : [];
      sendJson(res, 200, { tools }); return true;
    }
    if (url.pathname === '/v1/runtime/mcp/call') {
      const chunks = []; for await (const c of req) chunks.push(c);
      JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      stub.calls += 1;
      if (stub.mode === '401') { sendJson(res, 401, { error: 'pkulaw key 无效' }); return true; }
      if (stub.mode === 'expired') { sendJson(res, 403, { error: 'pkulaw key 已过期' }); return true; }
      if (stub.mode === 'down') { sendJson(res, 503, { error: 'pkulaw 网关不可达' }); return true; }
      if (stub.mode === 'empty') { sendJson(res, 200, { result: { structuredContent: [] } }); return true; }
      sendJson(res, 200, { result: JSON.parse(JSON.stringify(stub.mode === 'revalidate' ? FIX_REVALIDATED : FIX_OK)) });
      return true;
    }
    return false;
  };

  // ---- 隐私审查 stub（哨兵扫描 + 案B文本拒绝；经 registerPrivacyReviewer 注入） ----
  const searchPrivacy = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/legal/search-privacy.js')).href);
  const SENTINELS = ['SENTRY_PERSON_NAME', 'SENTRY_ID_CARD', 'SENTRY_PHONE'];
  const stubReviewer = async (payload) => {
    const texts = [];
    const walk = (v) => { if (typeof v === 'string') texts.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(payload);
    if (texts.some((t) => t.includes('案B未授权'))) return { ok: false, code: 'case_b_text_rejected', findings: ['案B未授权文本混进检索摘要'] };
    const hits = SENTINELS.filter((s) => texts.some((t) => t.includes(s)));
    if (hits.length) return { ok: false, code: 'search_privacy_sentinel', findings: hits.map((s) => `出站载荷含敏感哨兵 ${s}`) };
    return { ok: true, revision: 'stub-review-v1', carriers: [{ field: 'reviewer', note: '本次实际载荷逐字段已审' }] };
  };

  // ═ A 段（worker 直调 + search-privacy 直调，无网络） ═
  const providerMod = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/legal/providers/pkulaw.js')).href);
  const bareProvider = providerMod.createPkulawProvider({});

  // 预期-A1（三份合成响应 validateWithSchemas）：正常 DTO 字段分列未知不猜 + 部分废止与未知文种可回查不转现行、数量保留
  const vOk = await bareProvider.validateWithSchemas(FIX_OK);
  assert.equal(vOk.sources.length, 1, `正常响应映射出 1 条可支持文种来源（got ${vOk.sources.length}）`);
  assert.equal(vOk.unsupported.length, 2, `不支持文种不默丢：数量保留 2（got ${vOk.unsupported.length}）`);
  assert.ok(vOk.unsupported.some((u) => u.document_type_raw === '部分废止或失效' && u.reason === 'document_type_not_supported'), '部分废止列原文种与未映射原因（可回查不转现行）');
  assert.ok(vOk.unsupported.some((u) => u.document_type_raw === '地方政府规章'), '未知文种列原文种（不猜映射）');
  const src = vOk.sources[0];
  assert.equal(src.provider_record_id, 'PKU-1', '原记录 ID 分列（provider_record_id）');
  assert.equal(src.article_number, '第八十七条', '条号分列');
  assert.ok((src.article_text ?? '').startsWith('用人单位违反本法规定'), '原文分列（article_text 连续原文；条号已切进 article_number）');
  assert.equal(src.provider_summary, null, '摘要分列（该契约无摘要字段，未知不猜=不编摘要）');
  assert.equal(src.status, 'effective', '状态原样（不把部分废止转现行）');
  assert.equal(src.document_type, 'LAW', '效力层级映射（法律→LAW）');
  assert.equal(src.raw_response_reference, 'pkulaw:PKU-1', '原始响应引用随行（可回查）');

  // 预期-A2：多 text 块——首段说明文字不破坏有结构结果
  const vMulti = await bareProvider.validateWithSchemas(FIX_MULTI);
  assert.equal(vMulti.sources.length, 1, `多 text 块：首段说明不破坏结构化结果（got ${vMulti.sources.length}）`);
  assert.equal(vMulti.sources[0].title, '民法典', '结构化来源真实映射（第二块 JSON 被采用）');

  // 预期-A3：字段类型/日期错误具名
  await assert.rejects(() => bareProvider.validateWithSchemas(FIX_BAD), (error) => {
    assert.equal(error.code, 'LEGAL_RESEARCH_MCP_INVALID_RESPONSE', `类型/日期错误具名 MCP_INVALID_RESPONSE（got ${error.code}）`);
    return true;
  }, '字段类型/日期错误应具名失败不采用');

  // ═ B 段：载荷白名单隐私化（四载体 + 案B + revision 绑定） ═
  const caseContextA = {
    jurisdiction: 'CN_MAINLAND', case_type: '劳动争议',
    issue_title: '劳动者被违法解除劳动合同的赔偿（已脱敏概括）',
    abstract_facts: ['劳动者主张用人单位到期终止未支付补偿（已脱敏）'],
    confirmed_terms: ['经济补偿', '二倍赔偿金'], max_results: 10,
    summaries: [
      { caseId: 'case-A', text: '案A已授权摘要：劳动合同到期未续签' },
      { caseId: 'case-B', text: '案B未授权摘要：SENTRY_PERSON_NAME 在工地受伤' },
    ],
    authorizedCases: ['case-A'],
    imageOcrText: '诊断证明 SENTRY_PERSON_NAME（图片 OCR 载体）',
    toolResults: '工具结果含 SENTRY_PHONE',
    fullText: '案A整卷全文不应外发 CASE-FULL-BODY-MARK',
  };
  const built = searchPrivacy.buildSearchPayload(caseContextA);
  // 预期-B1：11 字段白名单构造 + 非白名单字段丢弃并计数（处理结果显露）
  assert.ok(built.payload.issue_title && built.payload.abstract_facts.length >= 2, '白名单字段进入载荷（issue_title/摘要含已授权案A摘要合并）');
  assert.equal(built.dropped.some((d) => d.key === 'imageOcrText' && d.reason === 'not_in_whitelist'), true, '图片 OCR 载体丢弃并计数（处理结果显露）');
  assert.equal(built.dropped.some((d) => d.key === 'toolResults' && d.reason === 'not_in_whitelist'), true, '工具结果载体丢弃并计数');
  assert.equal(built.dropped.some((d) => d.key === 'summaries[case-B]' && d.reason === 'case_not_authorized'), true, '案B摘要按未授权具名丢弃（仅授权案A不混案B文本）');
  assert.equal(built.dropped.some((d) => d.key === 'fullText' && d.reason === 'not_in_whitelist'), true, '未选原案全文不顺带发送（整卷载体丢弃并计数）');
  assert.ok(built.droppedCount >= 4, `丢弃计数真实（got ${built.droppedCount}）`);
  assert.ok(built.carriers.every((c) => typeof c.description === 'string' && c.description.length > 0), '逐项带用户可见说明（carriers）');
  assert.equal(JSON.stringify(built.payload).includes('CASE-FULL-BODY-MARK'), false, '真实载荷无整卷全文内容');
  assert.equal(JSON.stringify(built.payload).includes('SENTRY_PERSON_NAME'), false, '案B文本未混进检索摘要（载荷无案B哨兵）');

  // 预期-B2：姓名藏在 issue_title/abstract_facts 时审查否决，出站具名 blocked
  searchPrivacy.registerPrivacyReviewer(stubReviewer);
  const tainted = { ...built.payload, issue_title: '王某（SENTRY_PERSON_NAME）诉某公司' };
  const blocked = await searchPrivacy.reviewOutboundPayload(tainted);
  assert.equal(blocked.status, 'blocked', '姓名藏在 issue_title → 出站 blocked');
  assert.equal(blocked.code, 'search_privacy_sentinel', '否决具名（search_privacy_sentinel）');
  const mixedB = { ...built.payload, abstract_facts: [...built.payload.abstract_facts, '案B未授权摘要文本'] };
  const blockedB = await searchPrivacy.reviewOutboundPayload(mixedB);
  assert.equal(blockedB.status, 'blocked', '案B 文本混进检索摘要 → 出站 blocked');
  assert.equal(blockedB.code, 'case_b_text_rejected', '案B 拒绝具名（case_b_text_rejected）');

  // 预期-B3：reviewer 未注册（P10-W04 未接线）→ 出站具名 blocked 不绕行
  searchPrivacy.registerPrivacyReviewer(null);
  const noReviewer = await searchPrivacy.reviewOutboundPayload(built.payload);
  assert.equal(noReviewer.status, 'blocked', 'reviewer 未就绪 → 出站 blocked 不绕行');
  assert.equal(noReviewer.code, 'search_privacy_reviewer_unavailable', '未就绪具名（search_privacy_reviewer_unavailable）');
  searchPrivacy.registerPrivacyReviewer(stubReviewer);

  // 预期-B4：干净载荷 allowed + revision 绑定；字段变更旧审核不生效
  const allowed = await searchPrivacy.reviewOutboundPayload(built.payload);
  assert.equal(allowed.status, 'allowed', '脱敏后的本次实际载荷过审 allowed');
  assert.equal(typeof allowed.reviewRevision, 'string', 'allowed 绑定审核 revision');
  assert.ok(allowed.reviewRevision.length > 0, '审核 revision 非空');
  assert.equal(searchPrivacy.isReviewCurrent(built.payload, allowed), true, '同载荷：审核现行');
  assert.equal(searchPrivacy.isReviewCurrent({ ...built.payload, max_results: 20 }, allowed), false, '字段变更后旧审核不生效（须重新审核）');

  // ═ C 段（rig 集成：legal+workspace 双插件 + stub MCP 面） ═
  const rig = await absorbRig({ plugins: ['legal', 'workspace'], domain: 'legal', extra: mcpExtra });
  const tool = (name, args) => rig.tool(name, args, 'juscite.bridge.juscite-legal');
  // staged 隔离：legal 插件用自己 staged 拷贝里的 search-privacy 模块实例——
  // stub reviewer 必须注册到同一实例（原文件实例只覆盖 A/B 直调段）。
  const { readdirSync } = await import('node:fs');
  const stagedLegalRoot = join(process.env.JUSCITE_DATA_DIR, 'dsh-plugins', 'staged');
  const legalStage = readdirSync(stagedLegalRoot).find((n) => n.startsWith('juscite-dsh-legal-'));
  assert.ok(legalStage, 'legal staged 副本存在');
  const stagedPrivacy = await import(pathToFileURL(join(stagedLegalRoot, legalStage, 'search-privacy.js')).href);
  stagedPrivacy.registerPrivacyReviewer(stubReviewer);
  try {
    // 预期-C1（action 5 前半）：无配置 Provider 状态页查询 → 未接入
    stub.catalog = 'none';
    const notConfigured = await tool('pkulaw_search', { key: 'q1', case_context: { case_type: '劳动争议', issue_title: '合成争点标题', abstract_facts: ['合成摘要事实'] } });
    assert.equal(notConfigured.provider.configured, false, '无配置 Provider：状态页查询显示未接入');
    assert.equal(notConfigured.provider.reason, 'pkulaw_not_configured', '未接入具名 pkulaw_not_configured（不静默换源）');
    const runId = notConfigured.runId;
    assert.ok(/^[0-9a-f-]{36}$/i.test(runId), '链 run 落同一研究记录主档（runId 形态一致）');

    // 预期-C2：confirm→run→publish 一轮（正常路径；未确认直接 run 先具名拒绝）
    stub.catalog = 'on'; stub.mode = 'ok';
    let notConfirmed = null;
    try { await tool('research_query_run', { run_id: runId, key: 'q1' }); } catch (error) { notConfirmed = error; }
    assert.ok(notConfirmed && notConfirmed.message.includes('尚未人工确认'), `未确认直接 run 具名拒绝（got ${notConfirmed?.message ?? 'no-error'}）`);
    const c1 = await tool('research_query_confirm', { run_id: runId, queries: [{ key: 'q1', revision: notConfigured.revision }] });
    assert.equal(c1.confirmed.length, 1, '人工确认保存确认版');
    const exec1 = await tool('research_query_run', { run_id: runId, key: 'q1' });
    assert.equal(exec1.status, 'executed', '确认后执行成功');
    assert.equal(exec1.sources.length, 1, `执行映射出 1 条来源（got ${exec1.sources.length}）`);
    assert.equal(exec1.unsupported.length, 2, '执行结果同样保留不支持文种披露数量');
    assert.equal(exec1.ranking.execution_mode, 'deterministic', '内置无 LLM 排序标 deterministic');
    assert.equal(exec1.ranking.ordered[0].relevance, 'unassessed', 'relevance=unassessed 不伪装 AI 相关性');
    assert.equal(exec1.ranking.ordered[0].coverage.hasFullText, true, '排序截断展示带 coverage.hasFullText');
    assert.equal(exec1.ranking.ordered[0].coverage.fullTextRef, exec1.sources[0], 'coverage.fullTextRef 可点全文（sourceId 引用）');

    // 批量确认第二个查询（q2，不执行）→ partial 覆盖发布列缺口
    const q2 = await tool('pkulaw_search', { run_id: runId, key: 'q2', case_context: { case_type: '劳动争议', issue_title: '第二个合成争点', abstract_facts: ['第二条合成摘要'] } });
    const c2 = await tool('research_query_confirm', { run_id: runId, queries: [{ key: 'q2', revision: q2.revision }] });
    assert.equal(c2.confirmed.length, 1, '批量确认面可用（已展示的多个查询一并确认）');
    const published = await tool('research_query_publish', { run_id: runId, reason: '合成草稿发布' });
    assert.equal(published.publishedVersion, 1, '发布出版本 v1');
    assert.equal(published.coverage.partial, true, 'partial 覆盖可草稿发布');
    assert.ok(published.coverage.uncovered.some((u) => u.key === 'q2'), '未执行查询列缺口（uncovered）');

    // 预期-C3（action 1 后半）：改词后直接 run（不重新确认）→ 具名 revision_mismatch
    const rev2 = await tool('pkulaw_search', { run_id: runId, key: 'q1', case_context: { case_type: '劳动争议', issue_title: '改词后的合成争点', abstract_facts: ['改词后的合成摘要'] } });
    assert.equal(rev2.revision, 2, '改词产生新修订 revision 2');
    let mismatch = null;
    try { await tool('research_query_run', { run_id: runId, key: 'q1' }); } catch (error) { mismatch = error; }
    assert.ok(mismatch && mismatch.message.includes('revision_mismatch'), `改词后旧确认不能执行（具名 revision_mismatch，got ${mismatch?.message ?? 'no-error'}）`);
    const c3 = await tool('research_query_confirm', { run_id: runId, queries: [{ key: 'q1', revision: 2 }] });
    assert.equal(c3.confirmed[0].revision, 2, '重新确认新版本');

    // 预期-C4（action 5 模拟：401/过期/断网/空结果各一次，具名不静默换源）
    stub.mode = '401';
    let err401 = null;
    try { await tool('research_query_run', { run_id: runId, key: 'q1' }); } catch (error) { err401 = error; }
    assert.ok(err401 && String(err401.code ?? err401.message).includes('LEGAL_RESEARCH_MCP_AUTHENTICATION_FAILED'), `401 具名认证失败（got ${err401?.message ?? 'no-error'}）`);
    stub.mode = 'expired';
    let errExpired = null;
    try { await tool('research_query_run', { run_id: runId, key: 'q1' }); } catch (error) { errExpired = error; }
    assert.ok(errExpired && String(errExpired.code ?? errExpired.message).includes('LEGAL_RESEARCH_MCP_AUTHENTICATION_FAILED'), `Key 过期（403）具名（got ${errExpired?.message ?? 'no-error'}）`);
    stub.mode = 'down';
    let errDown = null;
    try { await tool('research_query_run', { run_id: runId, key: 'q1' }); } catch (error) { errDown = error; }
    assert.ok(errDown && String(errDown.code ?? errDown.message).includes('LEGAL_RESEARCH_MCP_UNAVAILABLE'), `断网具名服务不可用（got ${errDown?.message ?? 'no-error'}）`);
    stub.mode = 'empty';
    let errEmpty = null;
    try { await tool('research_query_run', { run_id: runId, key: 'q1' }); } catch (error) { errEmpty = error; }
    assert.ok(errEmpty && String(errEmpty.code ?? errEmpty.message).includes('LEGAL_RESEARCH_MCP_NO_RESULTS'), `真实空结果具名（got ${errEmpty?.message ?? 'no-error'}）`);
    stub.mode = 'ok';
    // 失败不清空来源：多次具名失败后再 run 成功，来源仍在
    const execAgain = await tool('research_query_run', { run_id: runId, key: 'q1' });
    assert.equal(execAgain.status, 'executed', '具名失败后重新执行成功');
    const chainView = await tool('pkulaw_article', { run_id: runId, source_id: execAgain.sources[0] });
    assert.equal(chainView.ok, true, '来源仍可读（失败不清空来源）');
    assert.ok(String(chainView.snapshot.article_text).includes('用人单位违反本法规定'), '来源原文完好（网络失败期间未被清空/替换）');

    // 预期-C5（action 2）：revalidate 一条来源 → 新版本引用；旧报告回查仍指旧原文
    stub.mode = 'revalidate';
    const revalidated = await tool('research_query_revalidate', { run_id: runId, source_id: execAgain.sources[0] });
    assert.equal(revalidated.changed, true, '重验出 NEW 版本引用');
    assert.equal(revalidated.oldVersion.versionIndex, 0, '旧版本 index 0 仍在');
    assert.equal(revalidated.newVersion.versionIndex, 1, '新版本 index 1 生成（不静默替换）');
    stub.mode = 'ok';
    const oldView = await tool('pkulaw_article', { run_id: runId, source_id: execAgain.sources[0], version_index: 0 });
    assert.ok(String(oldView.snapshot.article_text).includes('第四十七条规定的经济补偿标准'), '旧报告回查仍指旧原文（version 0 原文未变）');
    const newView = await tool('pkulaw_article', { run_id: runId, source_id: execAgain.sources[0], version_index: 1 });
    assert.ok(String(newView.snapshot.article_text).includes('2027 修正后正文'), '新版本可读（新版本引用）');
    // 已发布快照不受同 run 修订影响：v1 快照里来源仍为发布时状态
    const chainMod = await import(pathToFileURL(join(repo, 'plugins/dsh-engine/workspace/research.js')).href);
    const chainReader = chainMod.createResearchQueryChain({ dataDir: process.env.JUSCITE_DATA_DIR });
    const publishedSnapshot = chainReader.readPublished(runId, 1);
    assert.equal(publishedSnapshot.snapshot.sources[0].versions.length, 1, '发布快照不可被同 run 修订改写（v1 快照 sources 仍为发布时状态）');
    assert.ok(String(publishedSnapshot.snapshot.sources[0].versions[0].snapshot.article_text).includes('第四十七条规定的经济补偿标准'), '已发布快照里的来源原文=发布时旧原文');
    // 本地查阅/手工写稿不强制先发布：未发布 run 一样可构造与查阅
    const openLocal = await tool('pkulaw_search', { key: 'q-local', case_context: { case_type: '合成案由', issue_title: '未发布争点', abstract_facts: ['未发布摘要'] } });
    assert.ok(openLocal.ok && openLocal.revision === 1, '未发布 run 一样可构造与查阅（不强制先发布）');

    // 预期-C6（M013）：只读断流 stub 下连续调用同一工具 3 次——P 无重试（现 manager
    // 侧只读重连一次的语义在 runtime provider.ts callToolOnce，P 不加第三次）；零命中一次；取消不重试
    const stubCalls = { count: 0 };
    const m013Provider = providerMod.createPkulawProvider({
      listEndpointTools: async () => [{ name: 'search_article', toolId: 'pkulaw:search_article' }],
      callTool: async () => { stubCalls.count += 1; throw Object.assign(new Error('合成只读断流'), { status: 503 }); },
    });
    const requestPayload = { jurisdiction: 'CN_MAINLAND', case_type: '劳动争议', issue_title: '合成争点', abstract_facts: ['合成摘要'], max_results: 5 };
    for (let i = 0; i < 3; i++) {
      await assert.rejects(() => m013Provider.callPkulawSearch(requestPayload), (error) => String(error.code).includes('MCP_UNAVAILABLE'), `断流第 ${i + 1} 次具名失败`);
    }
    assert.equal(stubCalls.count, 3, `P 无重试：3 次逻辑调用=3 次物理调用，无第三次追加（got ${stubCalls.count}）`);
    const zeroCalls = { count: 0 };
    const zeroProvider = providerMod.createPkulawProvider({
      listEndpointTools: async () => [{ name: 'search_article', toolId: 'pkulaw:search_article' }],
      callTool: async () => { zeroCalls.count += 1; return { structuredContent: [] }; },
    });
    await assert.rejects(() => zeroProvider.callPkulawSearch(requestPayload), (error) => String(error.code).includes('MCP_NO_RESULTS'), '零命中具名');
    assert.equal(zeroCalls.count, 1, `零命中一次（got ${zeroCalls.count}）`);
    const cancelController = new AbortController(); cancelController.abort();
    const cancelCalls = { count: 0 };
    const cancelProvider = providerMod.createPkulawProvider({
      listEndpointTools: async () => [{ name: 'search_article', toolId: 'pkulaw:search_article' }],
      callTool: async () => { cancelCalls.count += 1; return FIX_OK; },
    });
    await assert.rejects(() => cancelProvider.callPkulawSearch(requestPayload, { signal: cancelController.signal }), (error) => String(error.message).includes('已取消'), '已取消不执行');
    assert.equal(cancelCalls.count, 0, `已取消不重试不重发（物理调用 ${cancelCalls.count}）`);

    // 预期-C7（重启恢复）：run 与审核 revision 重开一致
    await rig.reopen();
    const chainAfter = chainMod.createResearchQueryChain({ dataDir: process.env.JUSCITE_DATA_DIR });
    const view = chainAfter.getChain(runId);
    const q1After = view.queries.find((q) => q.key === 'q1');
    assert.equal(q1After.revision, 2, `重启后 q1 revision 保持 2（got ${q1After.revision}）`);
    assert.equal(q1After.confirmedRevision, 2, '重启后确认版保持 2（确认/执行版比对可续）');
    assert.equal(view.published.publishedVersion, 1, '重启后发布版本链仍在');
    const digestAfter = chainAfter.readPublished(runId, 1).digest;
    assert.equal(digestAfter, publishedSnapshot.digest, '重启后发布 digest 一致（run 与审核 revision 重开一致）');
    assert.ok(view.sources.length >= 1 && view.sources[0].versions.length === 2, '重启后来源与版本链一致（含重验新版本）');
  } finally {
    searchPrivacy.registerPrivacyReviewer(null);
    globalThis.fetch = nativeFetch;
    try { if (rig.server.listening) { rig.server.closeAllConnections(); await new Promise((r) => rig.server.close(r)); } await rig.host.disposeAllAsync(); } catch {}
  }
});
