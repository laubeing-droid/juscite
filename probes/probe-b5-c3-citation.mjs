#!/usr/bin/env node
/**
 * probe-b5-c3-citation - C3 引用规范 GB/T 7714 全量固化守卫（2026-11-16，ROADMAP B5）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-2.md §2（第 88-113 行）
 * 『全量目标深度』4 条：
 *   1. GET /v1/knowledge/retrieve 响应 = KnowledgeRetrievalResult 全 6 字段，
 *      citations 为逐源 GB/T 7714 串（9 模板之一）、bibliography 可直接作
 *      参考文献节注入；
 *   2. agent-sources 返回的 sources[] 记录含 citation/gbt7714Citation/tags
 *      （供壳引用列表 UI）；
 *   3. 模型工具 knowledge_citation_verify 与 knowledge_legal_external_sources
 *      可用（tools/list 具名 + 真实 mcp-server 子进程往返）；
 *   4. 验收断言：构造含 [1] 引用+参考文献节的草稿 → verify 结果与 KB 命中
 *      一致；编造引用被标 unmatched（notFound）；法规条文级 excerpt 离线
 *      确定性面（extractRegulationArticleText 按条号/按关键词抽取）+
 *      sourceType/authority 语义（checkLegalAuthority：NPC=official）。
 *
 * 运行：node probes/probe-b5-c3-citation.mjs（端口冲突等 3 秒重试一次）
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, req, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b5-c3-probe-'));
const FIXTURE_ROOT = join(TMP, 'knowledge-src');

// 引用模板 fixture：四类来源各带 .meta.json（tags 链决定 GB/T 7714 类型标记）
const J_MARK = '期刊文献标记词甲民法典之外';
const C_MARK = '判例文献标记词乙方当事人';
const S_MARK = '法规文献标记词丙现行有效';
const P_MARK = '普通文献标记词丁无标签';
mkdirSync(join(FIXTURE_ROOT, '案例判例'), { recursive: true });
mkdirSync(join(FIXTURE_ROOT, '法规规范'), { recursive: true });
writeFileSync(join(FIXTURE_ROOT, '论文摘录.md'), `# 论文摘录\n\n${J_MARK}\n\n作者：张三，李四\n本文载《法学研究》2023年。doi:10.1234/juscite.2023.0456\n`, 'utf8');
writeFileSync(join(FIXTURE_ROOT, '论文摘录.meta.json'), JSON.stringify({ tags: ['期刊', '法学'], category: '论文', confidence: 'high' }), 'utf8');
writeFileSync(join(FIXTURE_ROOT, '案例判例', '判例摘录.md'), `# 判例摘录\n\n${C_MARK}\n`, 'utf8');
writeFileSync(join(FIXTURE_ROOT, '案例判例', '判例摘录.meta.json'), JSON.stringify({ tags: ['案例'], source: '某市中级人民法院', category: '案例判例' }), 'utf8');
writeFileSync(join(FIXTURE_ROOT, '法规规范', '法规摘录.md'), `# 法规摘录\n\n${S_MARK}\n`, 'utf8');
writeFileSync(join(FIXTURE_ROOT, '法规规范', '法规摘录.meta.json'), JSON.stringify({ tags: ['法规', '法条'], source: '中华人民共和国测试法', category: '法规规范' }), 'utf8');
writeFileSync(join(FIXTURE_ROOT, '普通文献.md'), `# 普通文献\n\n${P_MARK}\n`, 'utf8');

const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js 已构建', false, MCP_ENTRY);
  process.exit(finish('probe-b5-c3-citation'));
}

// ===========================================================================
// A. static semantics: GB/T 7714 engine templates + verifier + authority face
// ===========================================================================
{
  const engine = await imp('knowledge/citation-engine.js');
  const { sourceTypeMarker, formatGbt7714, detectSourceType, buildBibliography } = engine;

  const markers = new Set(
    ['journal_article', 'book', 'legal_statute', 'legal_case', 'conference_paper', 'thesis', 'web_resource', 'legal_interpretation', 'standard', 'other'].map(sourceTypeMarker),
  );
  check('A1', 'GB/T 7714 引擎：9 类文献类型标记（J/M/Z/C/D/EB/OL/S）与格式模板在位（期刊[J]/专著[M]/网络[EB/OL] 三模板抽验）',
    JSON.stringify([...markers].sort()) === JSON.stringify(['C', 'D', 'EB/OL', 'J', 'M', 'S', 'Z'])
      && formatGbt7714({ title: '题名', sourceType: 'journal_article', authors: ['张三'], journalName: '法学研究', year: 2023, issue: '4', pages: '12-20' }, 1) === '[1] 张三. 题名[J]. 法学研究, 2023(4): 12-20.'
      && formatGbt7714({ title: '专著题名', sourceType: 'book', authors: ['李四'], place: '北京', publisher: '出版社', year: 2022 }, 2).includes('专著题名[M]. 北京: 出版社, 2022')
      && formatGbt7714({ title: '网络资源', sourceType: 'web_resource', url: 'https://example.cn/x', accessDate: '2026-11-16' }, 3).includes('[EB/OL]. https://example.cn/x, 2026-11-16.'),
    JSON.stringify([...markers].sort()));

  const verifier = await imp('knowledge/citation-verifier.js');
  const indices = verifier.parseCitationIndices('[2,3]');
  const locs = verifier.extractCitations('正文引用了[1]与[2,3]两处。\n\n## 参考文献\n\n[1] 某文献.\n[2] 另文献.\n');
  check('A2', '引用核验器：parseCitationIndices/extractCitations/extractReferenceEntries/verifyPaperCitations 出口在位（[2,3] 解析、正文 [n] 定位含参考文献节、参考文献条目抽取）',
    JSON.stringify(indices) === '[2,3]' && locs.length >= 2
      && verifier.extractReferenceEntries('## 参考文献\n\n[1] 某文献.\n').length === 1
      && typeof verifier.verifyPaperCitations === 'function',
    `citations=${locs.length}`);

  const { detectSourceType: detect } = { detectSourceType: engine.detectSourceType };
  const { checkLegalAuthority } = await imp('knowledge/legal-external-search.js');
  check('A3', '来源类型探测链（tags→category→扩展名）+ 权威面（checkLegalAuthority：NPC=official、court.gov.cn=judicial、未知不权威）',
    detectSourceType({ tags: ['法规'] }, 'x.md') === 'legal_statute'
      && detectSourceType({ tags: ['案例'] }, 'x.md') === 'legal_case'
      && detectSourceType({ tags: ['期刊'] }, 'x.md') === 'journal_article'
      && detectSourceType({}, 'x.md', '案例判例') === 'legal_case'
      && detectSourceType({}, 'x.md', '法规规范') === 'legal_statute'
      && detectSourceType({}, 'x.pdf') === 'journal_article'
      && checkLegalAuthority('https://flk.npc.gov.cn/detail?id=x').authoritative === true
      && checkLegalAuthority('https://flk.npc.gov.cn/detail?id=x').sourceType === 'official'
      && checkLegalAuthority('https://www.court.gov.cn/a').sourceType === 'judicial'
      && checkLegalAuthority('https://example.org/a').authoritative === false,
    `npc=${JSON.stringify(checkLegalAuthority('https://flk.npc.gov.cn/detail?id=x'))}`);

  check('A4', 'buildBibliography：生成「## 参考文献」编号目录（可直接作参考文献节注入）',
    buildBibliography([{ title: '第一条文献', sourceType: 'other' }, { title: '第二条文献', sourceType: 'other' }])
      .startsWith('## 参考文献')
      && buildBibliography([{ title: '第一条文献', sourceType: 'other' }]).includes('[1] 第一条文献'),
    JSON.stringify(buildBibliography([{ title: '第一条文献', sourceType: 'other' }])));
}

// ===========================================================================
// helpers
// ===========================================================================
async function spawnRtWithRetry({ port, extraEnv, label, dataDir }) {
  let rt = spawnRt({ port, extraEnv, dataDir });
  let ready = await waitReady(rt, 12000);
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b5-c3] runtime ${label} not ready on ${port}, retry in 3s\n`);
    await sleep(3000);
    rt = spawnRt({ port, extraEnv, dataDir });
    ready = await waitReady(rt, 12000);
  }
  if (!ready) throw new Error(`runtime ${label} never became ready on port ${port}`);
  return rt;
}

async function listenWithRetry(server, port, label) {
  const attempt = () =>
    new Promise((resolveAttempt, reject) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolveAttempt();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  try {
    await attempt();
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') throw err;
    process.stderr.write(`[probe-b5-c3] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

// ===========================================================================
// B. retrieve/agent-sources citation fields over a spawned runtime
// ===========================================================================
const rtDataDir = join(TMP, 'rt-data');
const rt = await spawnRtWithRetry({
  port: 18998,
  extraEnv: { JUSCITE_KNOWLEDGE_ROOTS: FIXTURE_ROOT, JUSCITE_DELEGATE: 'stub' },
  dataDir: rtDataDir,
  label: 'c3-endpoints',
});
try {
  const h = { authorization: `Bearer ${rt.token}` };
  const get = (p) => req(rt, p, { headers: h });
  const post = (p, body) => req(rt, p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body });

  const sync = await post('/v1/knowledge/sync', {});
  check('B0', '前置：sync 命中四类引用模板语料（≥4 篇入库）',
    sync.status === 200 && sync.json?.documentCount >= 4,
    `doc=${sync.json?.documentCount}`);

  // 验收底册 ③-1：retrieve = KnowledgeRetrievalResult 全 6 字段 + GB/T 7714 串
  const ret = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent(`${J_MARK} 期刊`)}&max_chars=8000`);
  const rr = ret.json ?? {};
  const journalSource = (rr.sources ?? []).find((s) => s.path?.includes('论文摘录'));
  check('B1', '③-1a：retrieve 全 6 字段（contextText/sources/consultedExternal/latencyMs/bibliography/citations）且 citations 非空',
    ret.status === 200
      && ['contextText', 'sources', 'consultedExternal', 'latencyMs', 'bibliography', 'citations'].every((k) => k in rr)
      && Array.isArray(rr.citations) && rr.citations.length > 0 && rr.citations.every((c) => typeof c === 'string'),
    `citations=${rr.citations?.length} sources=${rr.sources?.length}`);

  check('B2', '③-1b：citations 为逐源 GB/T 7714 串（原版语义：数组序位即 1..N 序号，串本身不带编号）；bibliography=「## 参考文献」节且逐条含 [n]+同串（可直接注入）',
    rr.citations.every((c) => typeof c === 'string' && c.length > 0 && c.trimEnd().endsWith('.'))
      && typeof rr.bibliography === 'string' && rr.bibliography.startsWith('## 参考文献')
      && rr.citations.every((c, i) => rr.bibliography.includes(`[${i + 1}] ${c}`)),
    JSON.stringify(rr.citations.slice(0, 2)));

  check('B3', '③-1c：期刊模板（tags 期刊→[J]）：gbt7714Citation 含 [J]. + 载《》抽取刊名 + 年份；记录级 authors/publicationYear/publicationName/doi 字段随源抽取',
    Boolean(journalSource)
      && /\[J\]\. /.test(String(journalSource?.gbt7714Citation ?? ''))
      && String(journalSource?.gbt7714Citation ?? '').includes('法学研究')
      && (journalSource?.publicationYear === 2023)
      && Array.isArray(journalSource?.authors) && journalSource.authors.includes('张三')
      && String(journalSource?.doi ?? '').startsWith('10.1234/'),
    `cit=${journalSource?.gbt7714Citation} year=${journalSource?.publicationYear} doi=${journalSource?.doi}`);

  // 判例/法规/无标签三类模板逐型验证
  const retCase = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent(C_MARK)}`);
  const caseSource = (retCase.json?.sources ?? []).find((s) => s.path?.includes('判例摘录'));
  const retStatute = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent(S_MARK)}`);
  const statuteSource = (retStatute.json?.sources ?? []).find((s) => s.path?.includes('法规摘录'));
  const retPlain = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent(P_MARK)}`);
  const plainSource = (retPlain.json?.sources ?? []).find((s) => s.path?.includes('普通文献'));
  check('B4', '③-1d：判例（tags 案例→legal_case [Z]. + meta.source 法院）与法规（tags 法规→legal_statute [Z]. + meta.source 法名）模板分型正确',
    /\[Z\]\./.test(String(caseSource?.gbt7714Citation ?? '')) && String(caseSource?.gbt7714Citation ?? '').includes('某市中级人民法院')
      && String(statuteSource?.gbt7714Citation ?? '').startsWith('中华人民共和国测试法[Z].'),
    `case=${caseSource?.gbt7714Citation} statute=${statuteSource?.gbt7714Citation}`);
  check('B5', '③-1e：无标签 md → other 模板兜底（[Z]. 收尾），citation 字段（short 引用）逐源在位',
    /\[Z\]\./.test(String(plainSource?.gbt7714Citation ?? ''))
      && (rr.sources ?? []).every((s) => typeof s.citation === 'string' && s.citation.length > 0),
    `plain=${plainSource?.gbt7714Citation}`);

  // 验收底册 ③-2：agent-sources sources[] 含 citation/gbt7714Citation/tags
  const agentSources = await get(`/v1/knowledge/agent-sources?q=${encodeURIComponent(J_MARK)}&top_k=3`);
  const asSources = agentSources.json?.sources ?? [];
  check('B6', '③-2：agent-sources sources[] 逐源含 citation/gbt7714Citation（GB/T 7714 串）与 tags 数组（壳引用列表 UI 数据面）',
    agentSources.status === 200 && asSources.length > 0
      && asSources.every((s) => typeof s.citation === 'string' && s.citation.length > 0
        && typeof s.gbt7714Citation === 'string' && s.gbt7714Citation.length > 0
        && Array.isArray(s.tags))
      && asSources.some((s) => /\[J\]\./.test(String(s.gbt7714Citation))),
    `sources=${asSources.length} first=${JSON.stringify(asSources[0]?.gbt7714Citation)}`);
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// C. tool face over a REAL mcp-server child (③-3 可用 + ③-4 verify 断言)
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { createHttpServer } = await imp('server/http-server.js');
  const { FileKnowledgeStore } = await imp('knowledge/knowledge-store.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b5-c3-face-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
  const guiTools = new GuiToolContext();
  let kernelHandler = null;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      kernelHandler = h;
      return () => {
        kernelHandler = null;
      };
    },
    sessionCreate: async () => 'ses_b5_c3',
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => ['juscite-gui_knowledge_citation_verify', 'juscite-gui_knowledge_legal_external_sources'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
  const turns = new TurnManager(store, bus, delegate, 'auto');
  const faceServer = createHttpServer({
    config: { host: '127.0.0.1', port: 18999, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    knowledgeStore: new FileKnowledgeStore({ rootDir: join(dataDir, 'knowledge'), sourceRoots: [FIXTURE_ROOT] }),
  });
  await listenWithRetry(faceServer, 18999, 'c3-face');
  const face = { base: 'http://127.0.0.1:18999' };

  store.createThread({ id: 'thread_b5_c3', title: 'c3', status: 'idle', mode: 'agent' });
  turns.startTurn('thread_b5_c3', { prompt: 'b5 c3 probe' });
  await sleep(250);
  let partSeq = 0;
  const pushToolPart = (tool) => {
    kernelHandler?.({
      type: 'message.part.updated',
      properties: {
        sessionID: 'ses_b5_c3',
        part: { id: `part_c3_${++partSeq}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
      },
    });
  };

  const mcp = spawn(process.execPath, [MCP_ENTRY], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_URL: face.base, JUSCITE_RUNTIME_TOKEN: '', JUSCITE_APPROVAL_TIMEOUT_MS: '10000' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  started.push(mcp);
  let buf = '';
  const pending = new Map();
  let nextId = 1;
  mcp.stdout.on('data', (d) => {
    buf += String(d);
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch { /* protocol noise */ }
    }
  });
  const rpc = (method, params) =>
    new Promise((resolveRpc) => {
      const id = nextId++;
      pending.set(id, resolveRpc);
      mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const parseTool = (msg) => {
    let parsed = null;
    try {
      parsed = JSON.parse(msg.result?.content?.[0]?.text);
    } catch {
      /* keep null */
    }
    return { isError: msg.result?.isError === true, parsed };
  };
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b5-c3', version: '0' } });
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

    const listed = await rpc('tools/list', {});
    const names = (listed.result?.tools ?? []).map((t) => t.name);
    check('C1', '③-3：tools/list 具名在位（knowledge_citation_verify + knowledge_legal_external_sources，真实 mcp-server 子进程面）',
      names.includes('knowledge_citation_verify') && names.includes('knowledge_legal_external_sources'),
      `has=${names.filter((n) => n.startsWith('knowledge_')).length} knowledge tools`);

    pushToolPart('knowledge_sync');
    await rpc('tools/call', { name: 'knowledge_sync', arguments: {} });

    // ③-4a：真引用草稿 → verify 与 KB 命中一致（verified + verificationPassed）
    const goodDraft = [
      '# 引用核验用例',
      '',
      `本段引用了一条真实文献[1]，其标记词为 ${P_MARK}。`,
      '',
      '## 参考文献',
      '',
      '[1] 普通文献. 普通文献.',
    ].join('\n');
    pushToolPart('knowledge_citation_verify');
    const verifyGood = await rpc('tools/call', { name: 'knowledge_citation_verify', arguments: { draft: goodDraft } });
    const goodParsed = parseTool(verifyGood);

    // ③-4b：编造引用 → unmatched（notFound ≥1 + isError，防幻觉口径）
    const fakeDraft = [
      '# 引用核验用例（编造）',
      '',
      '本段引用了一条不存在的文献[1]。',
      '',
      '## 参考文献',
      '',
      '[1] 完全不存在的幻觉文献标题示例. 幻觉学报, 2099.',
    ].join('\n');
    pushToolPart('knowledge_citation_verify');
    const verifyFake = await rpc('tools/call', { name: 'knowledge_citation_verify', arguments: { draft: fakeDraft } });
    const fakeParsed = parseTool(verifyFake);
    check('C2', '③-4a/b：真引用 verified（与 KB 命中一致、verificationPassed）；编造引用 notFound（unmatched 口径）且 isError',
      goodParsed.parsed?.documentStats?.verified >= 1 && goodParsed.parsed?.verificationPassed === true
        && fakeParsed.isError === true && fakeParsed.parsed?.documentStats?.notFound >= 1
        && fakeParsed.parsed?.verificationPassed === false,
      `good=${JSON.stringify(goodParsed.parsed?.documentStats)} fake=${JSON.stringify(fakeParsed.parsed?.documentStats)}`);

    // ③-3b：legal_external_sources 工具面（无网 fail-soft：records[] + NPC 指导语，绝不伪造候选）
    pushToolPart('knowledge_legal_external_sources');
    const tExternal = await rpc('tools/call', { name: 'knowledge_legal_external_sources', arguments: { query: '个人信息保护法' } });
    const extParsed = parseTool(tExternal);
    check('C3', '③-3b：knowledge_legal_external_sources 输出 {records[], summary}；NPC 指导语在位（fail-soft 不伪造）',
      !extParsed.isError && Array.isArray(extParsed.parsed?.records)
        && String(extParsed.parsed?.summary ?? '').includes('国家法律法规数据库'),
      `records=${extParsed.parsed?.records?.length}`);
  } finally {
    mcp.kill('SIGKILL');
    await new Promise((r) => faceServer.close(r));
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch { /* disposable */ }
  }
}

// ===========================================================================
// D. ③-4c: regulation article-level excerpt (offline deterministic face)
// ===========================================================================
{
  const { extractRegulationArticleText, checkLegalAuthority } = await imp('knowledge/legal-external-search.js');
  const regulationText = [
    '中华人民共和国测试合同法',
    '（2020年5月28日通过）',
    '第一条 为了保护合同当事人的合法权益，制定本法。',
    '第二条 本法所称合同是民事主体之间设立、变更、终止民事法律关系的协议。',
    '第五百八十四条 当事人一方不履行合同义务或者履行合同义务不符合约定，造成对方损失的，损失赔偿额应当相当于因违约所造成的损失。',
    '第五百八十五条 当事人可以约定一方违约时应当根据违约情况向对方支付一定数额的违约金。',
  ].join('\n');

  const byNumber = extractRegulationArticleText(regulationText, '测试合同法第五百八十四条违约责任', '中华人民共和国测试合同法', '第五百八十四条');
  const byKeyword = extractRegulationArticleText(regulationText, '测试合同法 违约金 约定', '中华人民共和国测试合同法');
  const noHit = extractRegulationArticleText(regulationText, '完全无关的查询词', '中华人民共和国测试合同法');
  const authority = checkLegalAuthority('https://flk.npc.gov.cn/detail?id=bbbs-sample');
  check('D1', '③-4c：法规条文级 excerpt（按条号抽取第五百八十四条全文、按关键词抽取违约金条、无命中不伪造）+ NPC 官方权威面（sourceType=official）',
    byNumber.articleTextSource === 'article-number'
      && String(byNumber.articleText ?? '').startsWith('第五百八十四条')
      && String(byNumber.articleText ?? '').includes('损失赔偿额应当相当于因违约所造成的损失')
      && byKeyword.articleTextSource === 'keyword'
      && String(byKeyword.articleText ?? '').startsWith('第五百八十五条')
      && String(byKeyword.articleText ?? '').includes('违约金')
      && !byNumber.articleText?.includes('第五百八十五条')
      && typeof noHit.articleExtractError === 'string'
      && authority.authoritative === true && authority.sourceType === 'official',
    `byNumber=${String(byNumber.articleText ?? '').slice(0, 30)}… byKeyword=${String(byKeyword.articleText ?? '').slice(0, 20)}… authority=${JSON.stringify(authority)}`);
}

process.exit(finish('probe-b5-c3-citation'));
