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
