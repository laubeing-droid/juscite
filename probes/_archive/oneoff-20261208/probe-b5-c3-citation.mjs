#!/usr/bin/env node
/**
 * probe-b5-c3-citation - C3 引用规范 GB/T 7714 固化守卫（2026-11-16，ROADMAP B5；
 * 2026-11-24 #120 知识库清退后裁为幸存面：引擎/核验器/外部法源单元 + 工具面）。
 *
 * 原全量四条中的 B 段（retrieve/agent-sources 引用字段）与 C2 段
 * （knowledge_citation_verify 对 KB 核验）随知识库（/v1/knowledge/*、
 * FileKnowledgeStore、citation_verify 工具）整体退役；本探针继续守卫：
 *   1. GB/T 7714 引擎 9 类文献标记与三模板抽验（citation-engine.ts，零依赖）；
 *   2. 引用核验器出口在位（citation-verifier.ts，批7-07 F70 底料，#106 重建面）；
 *   3. 来源类型探测链 + 权威面（legal-external-search.ts checkLegalAuthority）；
 *   4. buildBibliography 参考文献节；
 *   5. knowledge_legal_external_sources 工具面（真实 mcp-server 子进程往返，
 *      fail-soft 不伪造）；
 *   6. 法规条文级 excerpt 离线确定性面 + NPC 官方权威语义。
 *
 * 运行：node probes/probe-b5-c3-citation.mjs（端口冲突等 3 秒重试一次）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b5-c3-probe-'));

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
// C. tool face over a REAL mcp-server child (③-3b 幸存面)
// [原 B 段与 C2 段随知识库清退退役（#120，2026-11-24）。]
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { createHttpServer } = await imp('server/http-server.js');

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
    toolIds: async () => ['juscite-gui_knowledge_legal_external_sources'],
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
    check('C1', '③-3：tools/list 具名在位（knowledge_legal_external_sources 幸存者；knowledge_citation_verify 已随知识库清退 #120，真实 mcp-server 子进程面）',
      names.includes('knowledge_legal_external_sources') && !names.includes('knowledge_citation_verify'),
      `has=${names.filter((n) => n.startsWith('knowledge_')).length} knowledge tools`);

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
