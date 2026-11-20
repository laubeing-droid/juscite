#!/usr/bin/env node
/**
 * probe-b5-c2-knowledge - C2 知识库全量固化守卫（2026-11-16，ROADMAP B5）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-2.md §1（第 43-87 行）
 * 『全量目标深度』14 端点形状 + 行为断言 7 条 + 模型工具 14 个（形状对齐
 * 原版 adapters/tool/knowledge-tool-provider.js；考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）。
 *
 * 守卫面：
 *   A. 静态语义：14 工具名具名放行（裸名 + juscite-gui 前缀名）+ policy 面
 *      （全族 auto：asking 不挂门、untrusted 全挂门）；SPEC §11 检索注入
 *      收口件在位（mcp-server 源经 limitRetrievalInjection，预算 2000）。
 *   B. 14 端点全通（spawned runtime + 合成语料库）：行为断言
 *      ①capabilities.knowledge=available ②sync→diagnostics 计数自洽
 *      ③search 中文命中含 layer + retrieve ≤max_chars/≤12 源
 *      ④meta.json 过期/废弃 exclude_expired 滤除 ⑤tree 200（F2 启动 ERROR
 *      "no route /v1/knowledge/tree" 的收敛判据）⑥⑦见 C/D 档；
 *      folder/file×5/move/classify/absolute-path/extract-text（合成 docx）
 *      逐形状；未知 action→501 具名；坏参→400 validation_error；
 *      路径逃逸→400 具名拒绝（受管根零落盘）。
 *   C. 注入红线 + 工具面（in-process face + 真实 mcp-server 子进程）：
 *      ⑥knowledge_auto_retrieve 输出经 limitRetrievalInjection（_injection
 *      tokenEstimate ≤2000、收录 ≤8 源、超源 truncated）+ 法律查询豁免
 *      工程分层（民法典 query 无「主要检索层级」头、工程 query 有）；
 *      tools/list 含 14 knowledge_*；search/write/tree/read 工具往返；
 *      citation_verify 真引用 verified + 编造引用 notFound isError；
 *      writing_style 文书结构。
 *   D. 关面（JUSCITE_KNOWLEDGE=off）：知识库端点全族 503
 *      capability_unavailable + capabilities.knowledge disabled。
 *
 * 运行：node probes/probe-b5-c2-knowledge.mjs（端口冲突等 3 秒重试一次）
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
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b5-c2-probe-'));
const FIXTURE_ROOT = join(TMP, 'knowledge-src');
const KBFIX = '架构原则手册正文标记词甲';
const KBFIX2 = '违约责任条文标记词乙第五百八十四条';
const KBLEG = '民法典第五百八十四条当事人一方不履行合同义务';

const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js 已构建', false, MCP_ENTRY);
  process.exit(finish('probe-b5-c2-knowledge'));
}

// ===========================================================================
// fixture corpus（合成材料，只写在 probes 自建的临时目录）
// ===========================================================================
mkdirSync(join(FIXTURE_ROOT, '诉讼'), { recursive: true });
// L1 命中语料（sync 侧 inferLayerFromMeta 是 \b 有界正则——原版语义：ASCII 词
// 才能命中层推理；中文层词按原版行为不触发，route() 查询侧为 includes 不受限）
writeFileSync(join(FIXTURE_ROOT, 'L1-架构原则手册.md'), `# 架构原则手册\n\n${KBFIX}\n\n不变的设计原则与核心理念（SOLID、KISS、YAGNI）。\n`, 'utf8');
// 层推理语料（\bADR\b/\barchitecture\b 命中 L2 → search hit 带 layer=architecture）
writeFileSync(join(FIXTURE_ROOT, 'ADR-architecture-decision.md'), `# Architecture Decision Record\n\nADR: module boundary decision. 架构标记词戊 ${KBFIX2.slice(0, 6)}。\n`, 'utf8');
// 法律语料（isLegalQuery 命中：法/合同/违约…）
writeFileSync(join(FIXTURE_ROOT, '民法典条文摘录.md'), `# 民法典条文摘录\n\n${KBLEG}\n\n履行合同义务不符合约定的，应当承担继续履行、采取补救措施或者赔偿损失等违约责任。\n`, 'utf8');
writeFileSync(join(FIXTURE_ROOT, '诉讼', '答辩状范文.md'), `# 答辩状范文\n\n答辩人因合同纠纷一案，提出答辩如下：${KBFIX2}。证据目录见附件。\n`, 'utf8');
// 过期/废弃 sidecar 语料（行为断言 4）
writeFileSync(join(FIXTURE_ROOT, '过期法规.md'), '# 过期法规\n\n本文件已明确废弃，不应出现在 exclude_expired=true 的检索结果中。废止标记词丙。\n', 'utf8');
writeFileSync(join(FIXTURE_ROOT, '过期法规.meta.json'), JSON.stringify({ deprecated: true, tags: ['废止'], confidence: 'deprecated' }), 'utf8');
writeFileSync(join(FIXTURE_ROOT, '时效法规.md'), '# 时效法规\n\n本文件已过有效期（expiresAt 为过去时刻）。失效标记词丁。\n', 'utf8');
writeFileSync(join(FIXTURE_ROOT, '时效法规.meta.json'), JSON.stringify({ expiresAt: '2020-01-01T00:00:00.000Z' }), 'utf8');

/** Minimal real DOCX (stored ZIP with word/document.xml) for extract-text. */
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    crc32.table = table;
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function makeDocx(paragraphs) {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
    .map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`)
    .join('')}</w:body></w:document>`;
  const data = Buffer.from(xml, 'utf8');
  const name = Buffer.from('word/document.xml', 'utf8');
  const crc = crc32(data);
  const local = Buffer.alloc(30 + name.length + data.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version
  local.writeUInt16LE(0, 6); // flags
  local.writeUInt16LE(0, 8); // stored
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);
  data.copy(local, 30 + name.length);
  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 10); // stored
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42); // local header offset
  name.copy(central, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, eocd]);
}
writeFileSync(join(TMP, '会议纪要样本.docx'), makeDocx(['会议纪要', '参会人员：张三、李四', '会议时间：2026年11月16日', '议题：知识库抽取用例']), 'utf8');

// ===========================================================================
// A. static semantics: named allow-list + policy face + guard wiring
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  const guiTools = await imp('server/gui-tools.js');
  const KNOWLEDGE_14 = [...guiTools.KNOWLEDGE_TOOL_NAMES];
  check('A1', 'C2 工具名单口径：KNOWLEDGE_TOOL_NAMES 恰 14 名且与原版 provider 名单逐字一致',
    KNOWLEDGE_14.length === 14
      && JSON.stringify([...KNOWLEDGE_14].sort()) === JSON.stringify([
        'knowledge_auto_retrieve', 'knowledge_citation_verify', 'knowledge_classify', 'knowledge_create_folder',
        'knowledge_delete', 'knowledge_diagnostics', 'knowledge_legal_external_sources', 'knowledge_list_tree',
        'knowledge_move', 'knowledge_read_file', 'knowledge_search', 'knowledge_sync', 'knowledge_write_file',
        'knowledge_writing_style',
      ]),
    JSON.stringify(KNOWLEDGE_14));

  check('A2', '具名放行：14 名裸名 + juscite-gui 前缀名全部放行（LEGAL_11 不膨胀——B3 口径不回退）',
    KNOWLEDGE_14.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true)
      && allow.isAllowedToolId('data_compliance') === true && allow.isAllowedToolId('pkulaw-search') === false,
    `legal=${JSON.stringify(allow.LEGAL_TOOL_NAMES)}`);

  check('A3', 'policy 面接 B2 审批门：全族 auto（on-request/suggest 不挂门=whitelist-fallback，untrusted 全挂门=approval-gate）',
    KNOWLEDGE_14.every((n) => allow.toolPolicyFace(n, 'on-request') === 'whitelist-fallback')
      && KNOWLEDGE_14.every((n) => allow.toolPolicyFace(n, 'suggest') === 'whitelist-fallback')
      && KNOWLEDGE_14.every((n) => allow.toolPolicyFace(n, 'untrusted') === 'approval-gate')
      && KNOWLEDGE_14.every((n) => allow.toolPolicyFace(n, 'auto') === 'whitelist-fallback'),
    JSON.stringify(Object.fromEntries(KNOWLEDGE_14.slice(0, 3).map((n) => [n, allow.toolPolicyFace(n, 'on-request')]))));

  check('A4', '上下文阶梯：14 名全部入 MCP_CONTEXT_TOOL_NAMES（审批归因必需）',
    KNOWLEDGE_14.every((n) => guiTools.mcpContextToolNameOf(`juscite-gui_${n}`) === n && guiTools.mcpContextToolNameOf(n) === n),
    '');

  const guardSrc = (await import('node:fs')).readFileSync(join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js'), 'utf8');
  const { limitRetrievalInjection, RETRIEVAL_TOKEN_BUDGET, RETRIEVAL_TOP_N } = await imp('server/retrieval-limit.js');
  const big = Array.from({ length: 30 }, (_, i) => ({ path: `d${i}.md`, excerpt: '长摘录'.repeat(400) }));
  const limited = limitRetrievalInjection(big);
  check('A5', 'SPEC §11 收口件在位：mcp-server 源接 limitRetrievalInjection，预算 2000/top8，30 长源压入预算',
    guardSrc.includes('limitRetrievalInjection') && RETRIEVAL_TOKEN_BUDGET === 2000 && RETRIEVAL_TOP_N === 8
      && limited.tokenEstimate <= 2000 && limited.includedCount <= 8 && limited.truncated === true,
    `estimate=${limited.tokenEstimate} included=${limited.includedCount}`);
}

// ===========================================================================
// helpers
// ===========================================================================
async function spawnRtWithRetry({ port, extraEnv, label, dataDir }) {
  let rt = spawnRt({ port, extraEnv, dataDir });
  let ready = await waitReady(rt, 12000);
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b5-c2] runtime ${label} not ready on ${port}, retry in 3s\n`);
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
    process.stderr.write(`[probe-b5-c2] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

// ===========================================================================
// B. 14 endpoints over a spawned runtime (serve-entry wiring + real store)
// ===========================================================================
const rtDataDir = join(TMP, 'rt-data');
const rt = await spawnRtWithRetry({
  port: 18995,
  extraEnv: { JUSCITE_KNOWLEDGE_ROOTS: FIXTURE_ROOT, JUSCITE_DELEGATE: 'stub' },
  dataDir: rtDataDir,
  label: 'c2-endpoints',
});
try {
  const h = { authorization: `Bearer ${rt.token}` };
  const get = (p) => req(rt, p, { headers: h });
  const post = (p, body) => req(rt, p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body });

  // 行为断言 ①：14 端点全通 + capabilities.knowledge=available
  const info = await get('/v1/runtime/info');
  const cap = info.json?.capabilities?.knowledge;
  check('B1', '行为断言①：capabilities.knowledge={status:available,enabled:true,available:true}（decision-#9 unavailable 档退役）',
    info.status === 200 && cap?.status === 'available' && cap?.enabled === true && cap?.available === true,
    JSON.stringify(cap));

  const diag0 = await get('/v1/knowledge/diagnostics');
  check('B2a', 'GET /v1/knowledge/diagnostics 实面：200 {knowledge:{enabled:true,rootDir,documentCount:0,…11字段}}（501 档退役）',
    diag0.status === 200 && diag0.json?.knowledge?.enabled === true && diag0.json?.knowledge?.documentCount === 0
      && ['rootDir', 'sourceRoots', 'chunkCount', 'candidateFileCount', 'attemptedFileCount', 'failedFileCount', 'truncatedFileCount', 'truncated', 'lastSelectedIds']
        .every((k) => k in diag0.json.knowledge),
    JSON.stringify(diag0.json?.knowledge)?.slice(0, 200));

  const tree0 = await get('/v1/knowledge/tree');
  check('B2b', '行为断言⑤（F2 收敛判据）：GET /v1/knowledge/tree → 200 {nodes:[]}（启动 ERROR "no route /v1/knowledge/tree" 收敛）',
    tree0.status === 200 && Array.isArray(tree0.json?.nodes),
    `status=${tree0.status}`);

  // 行为断言 ②：sync → diagnostics 计数自洽（默认 roots=env 根+受管根；仓库
  // docs 目录同在祖先扫描面——断言取结构事实与增量，不钉绝对数）
  const sync = await post('/v1/knowledge/sync', {});
  const syncBody = sync.json ?? {};
  check('B3a', '行为断言②：POST /v1/knowledge/sync → KnowledgeSyncResult 10 字段；fixture 语料入库（含 4 篇）且 skipped 计入 2 篇 meta 过滤文档；truncated=false',
    sync.status === 200
      && ['syncedAt', 'roots', 'documentCount', 'chunkCount', 'skippedCount', 'candidateFileCount', 'attemptedFileCount', 'failedFileCount', 'truncatedFileCount', 'truncated']
        .every((k) => k in syncBody)
      && syncBody.documentCount >= 4 && syncBody.chunkCount >= syncBody.documentCount && syncBody.truncated === false
      && syncBody.skippedCount >= 2
      && Array.isArray(syncBody.roots) && syncBody.roots.some((r) => resolve(r) === resolve(FIXTURE_ROOT)),
    `doc=${syncBody.documentCount} chunk=${syncBody.chunkCount} skipped=${syncBody.skippedCount}`);

  const diag1 = await get('/v1/knowledge/diagnostics');
  check('B3b', '行为断言②：sync 后 diagnostics 计数自洽（documentCount/chunkCount 与 sync 结果相等、syncedAt 在位）',
    diag1.status === 200 && diag1.json?.knowledge?.documentCount === syncBody.documentCount
      && diag1.json?.knowledge?.chunkCount === syncBody.chunkCount
      && typeof diag1.json?.knowledge?.syncedAt === 'string',
    `doc=${diag1.json?.knowledge?.documentCount}/${syncBody.documentCount} chunk=${diag1.json?.knowledge?.chunkCount}/${syncBody.chunkCount}`);

  // 行为断言 ③：search 中文命中含 layer；retrieve ≤max_chars 且 ≤12 源
  const search = await get(`/v1/knowledge/search?q=${encodeURIComponent(KBFIX)}&top_k=5&include_content=true`);
  const adrSearch = await get(`/v1/knowledge/search?q=${encodeURIComponent('ADR architecture 决策')}&top_k=5&include_content=true`);
  const hitWithLayer = (adrSearch.json?.hits ?? []).find((x) => x.layer === 'architecture');
  check('B4a', '行为断言③a：search 中文 query（URL 编码）命中，hit 形状逐字段（documentId/chunkId/title/path/relativePath/score/rankReason/snippet/content/layer）且 L1-L5 分层入库（ADR 语料 layer=architecture）',
    search.status === 200 && search.json?.query === KBFIX && (search.json?.hits ?? []).length > 0
      && (search.json?.hits ?? []).every((x) => typeof x.documentId === 'string' && typeof x.chunkId === 'string' && typeof x.title === 'string'
        && typeof x.path === 'string' && typeof x.relativePath === 'string' && typeof x.score === 'number' && typeof x.snippet === 'string')
      && Boolean(hitWithLayer) && hitWithLayer?.layer === 'architecture',
    `hits=${(search.json?.hits ?? []).length} adrLayer=${hitWithLayer?.layer ?? 'NONE'}`);

  const retrieve = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent('合同违约责任怎么处理')}&max_chars=2000`);
  const rr = retrieve.json ?? {};
  check('B4b', '行为断言③b：retrieve → KnowledgeRetrievalResult 全 6 字段；contextText ≤ max_chars=2000；sources ≤12 且逐字段（citation/gbt7714Citation/tags/sourceKind=local）',
    retrieve.status === 200
      && ['contextText', 'sources', 'consultedExternal', 'latencyMs', 'bibliography', 'citations'].every((k) => k in rr)
      && typeof rr.contextText === 'string' && rr.contextText.length <= 2000
      && Array.isArray(rr.sources) && rr.sources.length <= 12 && rr.sources.length > 0
      && rr.sources.every((s) => typeof s.citation === 'string' && typeof s.excerpt === 'string' && Array.isArray(s.tags) && s.sourceKind === 'local'
        && (s.gbt7714Citation === undefined || typeof s.gbt7714Citation === 'string'))
      && rr.citations.every((c) => typeof c === 'string'),
    `ctx=${rr.contextText?.length} sources=${rr.sources?.length}`);

  // 行为断言 ④：过期/废弃 meta.json 的文档在 exclude_expired=true 时被滤除
  const retExpired = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent('废止标记词丙 失效标记词丁')}&exclude_expired=true`);
  const retKeep = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent('废止标记词丙 失效标记词丁')}&exclude_expired=false`);
  const expiredFiltered = !JSON.stringify(retExpired.json ?? {}).includes('标记词丙') && !JSON.stringify(retExpired.json ?? {}).includes('标记词丁');
  const keepVisible = JSON.stringify(retKeep.json ?? {}).includes('标记词丙') || JSON.stringify(retKeep.json ?? {}).includes('标记词丁');
  check('B5', '行为断言④：.meta.json deprecated/expiresAt 文档在 exclude_expired=true 被滤除、=false 可见（sidecar 双向验证）',
    retExpired.status === 200 && retKeep.status === 200 && expiredFiltered && keepVisible,
    `filtered=${expiredFiltered} keep=${keepVisible}`);

  // 行为断言 ⑦：法律查询不走工程分层自动路由（民法典 query 无「主要检索层级」头）
  const retLegal = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent('民法典诉讼合同条文检索')}`);
  const retEng = await get(`/v1/knowledge/retrieve?q=${encodeURIComponent('代码架构设计原则是什么 概览')}`);
  check('B6', '行为断言⑦：法律查询豁免自动分层（contextText 无「主要检索层级」头）；工程查询命中 L1 规则（有头）',
    retLegal.status === 200 && retEng.status === 200
      && !String(retLegal.json?.contextText ?? '').includes('主要检索层级')
      && String(retEng.json?.contextText ?? '').includes('主要检索层级'),
    `legal=${String(retLegal.json?.contextText ?? '').slice(0, 40)}… eng=${String(retEng.json?.contextText ?? '').slice(0, 40)}…`);

  // folder / file 家族（受管根内真实读写删移 + base64 + extract-text + absolute-path）
  const folder = await post('/v1/knowledge/folder', { path: '合同审查' });
  const writeUtf8 = await post('/v1/knowledge/file', { path: '合同审查/供应商合同.md', content: `# 供应商合同\n\n违约责任条款：${KBFIX2}。`, encoding: 'utf8' });
  const writeB64 = await post('/v1/knowledge/file', { path: '会议纪要样本.docx', content: (await import('node:fs')).readFileSync(join(TMP, '会议纪要样本.docx')).toString('base64'), encoding: 'base64' });
  check('B7', 'POST folder/file：folder {path}、write utf8 {path,sizeBytes>0}、write base64（真实 docx 落盘）',
    folder.status === 200 && folder.json?.path === '合同审查'
      && writeUtf8.status === 200 && writeUtf8.json?.path === '合同审查/供应商合同.md' && writeUtf8.json?.sizeBytes > 0
      && writeB64.status === 200 && writeB64.json?.sizeBytes === (await import('node:fs')).statSync(join(TMP, '会议纪要样本.docx')).size,
    `folder=${folder.status} u8=${writeUtf8.json?.sizeBytes} b64=${writeB64.json?.sizeBytes}`);

  const readUtf8 = await get(`/v1/knowledge/file?path=${encodeURIComponent('合同审查/供应商合同.md')}`);
  const readB64 = await get(`/v1/knowledge/file?path=${encodeURIComponent('会议纪要样本.docx')}&encoding=base64`);
  check('B8', 'GET file：utf8 读回逐字；base64 读回与源字节全等 {path,content,encoding}',
    readUtf8.status === 200 && readUtf8.json?.encoding === 'utf8' && readUtf8.json?.content?.includes(KBFIX2) === true
      && readB64.status === 200 && readB64.json?.encoding === 'base64'
      && Buffer.from(readB64.json?.content ?? '', 'base64').equals((await import('node:fs')).readFileSync(join(TMP, '会议纪要样本.docx'))),
    `u8=${readUtf8.status} b64=${readB64.status}`);

  const extract = await get(`/v1/knowledge/file/extract-text?path=${encodeURIComponent('会议纪要样本.docx')}`);
  check('B9', 'GET file/extract-text（4 段路径）：合成 docx 抽出正文段落 {path,text,extension}',
    extract.status === 200 && extract.json?.path === '会议纪要样本.docx' && extract.json?.extension === '.docx'
      && String(extract.json?.text ?? '').includes('参会人员') && String(extract.json?.text ?? '').includes('知识库抽取用例'),
    `text=${String(extract.json?.text ?? '').slice(0, 60)}`);

  const abs = await get(`/v1/knowledge/file/absolute-path?path=${encodeURIComponent('合同审查/供应商合同.md')}`);
  check('B10', 'GET file/absolute-path：{path, absolute} 在受管根内',
    abs.status === 200 && abs.json?.path === '合同审查/供应商合同.md' && String(abs.json?.absolute ?? '').includes('files') && String(abs.json?.absolute).startsWith(resolve(rtDataDir)),
    JSON.stringify(abs.json));

  const move = await post('/v1/knowledge/move', { sourcePath: '合同审查/供应商合同.md', destPath: '合同审查/归档/供应商合同-2026.md' });
  const movedRead = await get(`/v1/knowledge/file?path=${encodeURIComponent('合同审查/归档/供应商合同-2026.md')}`);
  const oldGone = await get(`/v1/knowledge/file?path=${encodeURIComponent('合同审查/供应商合同.md')}`);
  check('B11', 'POST move（跨级移动）：新路径可读、旧路径具名拒绝（400 非 500）',
    move.status === 200 && move.json?.destPath === '合同审查/归档/供应商合同-2026.md'
      && movedRead.status === 200 && oldGone.status >= 400 && oldGone.status < 500,
    `move=${move.status} new=${movedRead.status} old=${oldGone.status}`);

  const tree1 = await get('/v1/knowledge/tree');
  const folderNode = (tree1.json?.nodes ?? []).find((n) => n.name === '合同审查' && n.kind === 'folder');
  const docxNode = (tree1.json?.nodes ?? []).find((n) => n.name === '会议纪要样本.docx' && n.kind === 'file');
  check('B12', 'GET tree?prefix=：TreeNode 形状逐字段（folder 含 children、file 含 extension/sizeBytes/updatedAt）',
    tree1.status === 200 && Boolean(folderNode) && Array.isArray(folderNode?.children)
      && docxNode?.extension === '.docx' && docxNode?.sizeBytes > 0 && typeof docxNode?.updatedAt === 'string',
    `nodes=${(tree1.json?.nodes ?? []).length}`);

  const treePrefix = await get(`/v1/knowledge/tree?prefix=${encodeURIComponent('合同审查/归档')}`);
  check('B13', 'GET tree?prefix 子目录列目录',
    treePrefix.status === 200 && (treePrefix.json?.nodes ?? []).some((n) => n.name === '供应商合同-2026.md'),
    JSON.stringify(treePrefix.json)?.slice(0, 120));

  // classify：dryRun 计划不落盘 → 正式分类落盘（规则分类器：合同线索 → 合同协议）。
  // classify 只在受管根内工作（原版口径），所以待分类文件走 file 端点入库。
  await post('/v1/knowledge/file', { path: '待分类/购销合同草案.md', content: '# 购销合同草案\n\n甲方乙方就货物购销达成如下协议：违约责任、履行期限、付款条款如下。\n', encoding: 'utf8' });
  const sync2 = await post('/v1/knowledge/sync', {});
  check('B14a', '重同步（受管根新增文件后 documentCount 增长）',
    sync2.status === 200 && sync2.json?.documentCount >= syncBody.documentCount + 1,
    `doc=${sync2.json?.documentCount} prev=${syncBody.documentCount}`);
  const classifyDry = await post('/v1/knowledge/classify', { paths: ['待分类/购销合同草案.md'], dryRun: true });
  check('B14b', 'POST classify dryRun：moved[{sourcePath,destPath,category,reason}] 计划（category=合同协议）、文件原位不动、skipped/dryRun 字段在',
    classifyDry.status === 200 && classifyDry.json?.dryRun === true
      && (classifyDry.json?.moved ?? []).length === 1 && classifyDry.json.moved[0]?.category === '合同协议'
      && String(classifyDry.json.moved[0]?.reason ?? '').length > 0
      && existsSync(join(rtDataDir, 'knowledge', 'files', '待分类', '购销合同草案.md')),
    JSON.stringify(classifyDry.json)?.slice(0, 200));
  const classifyRun = await post('/v1/knowledge/classify', { paths: ['待分类/购销合同草案.md'] });
  check('B14c', 'POST classify 正式：文件移入 合同协议/ 目录（受管根内真实落盘）',
    classifyRun.status === 200 && classifyRun.json?.dryRun === false && (classifyRun.json?.moved ?? []).length === 1
      && existsSync(join(rtDataDir, 'knowledge', 'files', '合同协议', '购销合同草案.md')),
    JSON.stringify(classifyRun.json)?.slice(0, 160));

  const del = await req(rt, `/v1/knowledge/file?path=${encodeURIComponent('合同审查/归档/供应商合同-2026.md')}`, { method: 'DELETE', headers: h });
  const delGone = await get(`/v1/knowledge/file?path=${encodeURIComponent('合同审查/归档/供应商合同-2026.md')}`);
  check('B15', 'DELETE file：删除后读取具名拒绝（非 500/非静默）',
    del.status === 200 && del.json?.path === '合同审查/归档/供应商合同-2026.md' && delGone.status >= 400 && delGone.status < 500,
    `del=${del.status} after=${delGone.status}`);

  // agent-sources：{query, sources[]}，content 恒带
  const agentSources = await get(`/v1/knowledge/agent-sources?q=${encodeURIComponent('合同违约责任')}&top_k=3`);
  check('B16', 'GET agent-sources：{query, sources[]}，top_k≤6 收口，每源含 content（include_content 恒 true）',
    agentSources.status === 200 && agentSources.json?.query === '合同违约责任'
      && Array.isArray(agentSources.json?.sources) && agentSources.json.sources.length > 0 && agentSources.json.sources.length <= 6
      && agentSources.json.sources.every((s) => typeof s.content === 'string' && s.content.length > 0),
    `sources=${agentSources.json?.sources?.length}`);

  // 反例语义：未知 action → 501 具名；坏参 → 400 validation_error；路径逃逸 → 400
  const unknownAction = await req(rt, '/v1/knowledge/definitely-not-an-action', { headers: h });
  const badSearch = await get('/v1/knowledge/search');
  const badTopK = await get(`/v1/knowledge/search?q=${encodeURIComponent('x')}&top_k=99`);
  const badSync = await post('/v1/knowledge/sync', { maxFiles: 99999999 });
  const escapeWrite = await post('/v1/knowledge/file', { path: '../../escape.md', content: 'x' });
  const escapeAfter = !existsSync(join(rtDataDir, 'escape.md')) && !existsSync(join(TMP, 'escape.md'));
  check('B17', '错误语义（原版口径）：未知 action→501 not_implemented；缺 q→400 validation_error；top_k 超限→400；maxFiles 超上限→400；路径逃逸→400 具名拒绝且零落盘',
    unknownAction.status === 501 && unknownAction.json?.code === 'not_implemented'
      && badSearch.status === 400 && badSearch.json?.code === 'validation_error'
      && badTopK.status === 400
      && badSync.status === 400
      && escapeWrite.status === 400 && /escapes|Invalid knowledge path/.test(String(escapeWrite.json?.message ?? ''))
      && escapeAfter,
    `unknown=${unknownAction.status} badQ=${badSearch.status} topK=${badTopK.status} maxFiles=${badSync.status} escape=${escapeWrite.status}/${escapeWrite.json?.code}`);

  // sync 带显式 roots 参数（KnowledgeSyncRequest.roots ≤20）
  const syncRoots = await post('/v1/knowledge/sync', { roots: [FIXTURE_ROOT], maxFiles: 100 });
  check('B18', 'POST sync 显式 roots+maxFiles：KnowledgeSyncRequest 收口语义（roots 回显）',
    syncRoots.status === 200 && Array.isArray(syncRoots.json?.roots) && syncRoots.json.roots.some((r) => resolve(r) === resolve(FIXTURE_ROOT)),
    JSON.stringify(syncRoots.json?.roots));
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// C. injection red line + tool face (in-process face + REAL mcp-server child)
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

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b5-c2-face-'));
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
    sessionCreate: async () => 'ses_b5_c2',
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => ['juscite-gui_knowledge_auto_retrieve', 'juscite-gui_knowledge_search'],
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
    config: { host: '127.0.0.1', port: 18996, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    knowledgeStore: new FileKnowledgeStore({ rootDir: join(dataDir, 'knowledge'), sourceRoots: [FIXTURE_ROOT] }),
  });
  await listenWithRetry(faceServer, 18996, 'c2-face');
  const face = { base: 'http://127.0.0.1:18996' };

  store.createThread({ id: 'thread_b5_c2', title: 'c2', status: 'idle', mode: 'agent' });
  turns.startTurn('thread_b5_c2', { prompt: 'b5 c2 probe' });
  await sleep(250);
  let partSeq = 0;
  const pushToolPart = (tool) => {
    kernelHandler?.({
      type: 'message.part.updated',
      properties: {
        sessionID: 'ses_b5_c2',
        part: { id: `part_c2_${++partSeq}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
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
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b5-c2', version: '0' } });
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

    const listed = await rpc('tools/list', {});
    const names = (listed.result?.tools ?? []).map((t) => t.name).filter((n) => n.startsWith('knowledge_'));
    check('C1', 'tools/list：14 个 knowledge_* 工具全部注册（B2-1 在位的 juscite-gui server 面）',
      listed.result?.tools?.length >= 14
        && [...(await imp('server/gui-tools.js')).KNOWLEDGE_TOOL_NAMES].every((n) => names.includes(n)),
      `knowledge=${names.length}`);

    // 行为断言 ⑥：注入红线（spec §9 ≤2000 token / top-N 精要）端到端
    pushToolPart('knowledge_auto_retrieve');
    const auto = await rpc('tools/call', { name: 'knowledge_auto_retrieve', arguments: { query: `请结合知识库分析这个案件：${KBFIX} 违约责任如何认定`, excludeExpired: true } });
    const autoParsed = parseTool(auto);
    const inj = autoParsed.parsed?._injection;
    check('C2', '行为断言⑥：knowledge_auto_retrieve 输出经 limitRetrievalInjection 收口（tokenEstimate ≤2000、收录 ≤8 源、contextText 引用化）',
      !autoParsed.isError && autoParsed.parsed?.contextText?.length > 0
        && inj?.tokenEstimate <= 2000 && inj?.budgetTokens === 2000 && inj?.includedCount <= 8 && inj?.totalSources >= inj?.includedCount
        && typeof inj?.truncated === 'boolean' && inj?.reestimated === inj?.tokenEstimate,
      JSON.stringify(inj));

    pushToolPart('knowledge_search');
    const tSearch = await rpc('tools/call', { name: 'knowledge_search', arguments: { query: KBFIX, limit: 3 } });
    const tSearchParsed = parseTool(tSearch);
    check('C3', 'knowledge_search 工具：compacted 输出（sources ≤5、_meta.serializedChars 有界、snippet 载体）',
      !tSearchParsed.isError && (tSearchParsed.parsed?.sources ?? []).length > 0 && (tSearchParsed.parsed?.sources ?? []).length <= 5
        && typeof tSearchParsed.parsed?._meta?.serializedChars === 'number' && tSearchParsed.parsed?._meta?.serializedChars <= 8000
        && tSearchParsed.parsed?.query === KBFIX,
      JSON.stringify(tSearchParsed.parsed?._meta));

    pushToolPart('knowledge_write_file');
    const tWrite = await rpc('tools/call', { name: 'knowledge_write_file', arguments: { path: 'memos/工具往返.md', content: '# 工具往返\n\n模型写入知识库的备忘。' } });
    pushToolPart('knowledge_list_tree');
    const tTree = await rpc('tools/call', { name: 'knowledge_list_tree', arguments: { prefix: 'memos' } });
    pushToolPart('knowledge_read_file');
    const tRead = await rpc('tools/call', { name: 'knowledge_read_file', arguments: { path: 'memos/工具往返.md' } });
    const tReadParsed = parseTool(tRead);
    check('C4', 'write_file/list_tree/read_file 工具往返：模型写入 → 分页树（childCount）→ 分行读回（start/end/total_line）',
      parseTool(tWrite).parsed?.sizeBytes > 0
        && (parseTool(tTree).parsed?.nodes ?? []).some((n) => n.name === '工具往返.md' && n.kind === 'file')
        && tReadParsed.parsed?.content?.includes('模型写入知识库的备忘') && tReadParsed.parsed?.start_line === 1
        && tReadParsed.parsed?.total_lines >= 1 && tReadParsed.parsed?.truncated === false,
      JSON.stringify({ tree: parseTool(tTree).parsed?.nodes, read: tReadParsed.parsed })?.slice(0, 220));

    // citation_verify：真引用 verified；编造引用 notFound + isError
    pushToolPart('knowledge_sync');
    await rpc('tools/call', { name: 'knowledge_sync', arguments: {} });
    const goodDraft = [
      '# 引用核验用例',
      '',
      '本段引用了一条真实文献[1]。',
      '',
      '## 参考文献',
      '',
      '[1] L1-架构原则手册. 架构原则手册.',
    ].join('\n');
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
    const verifyGood = await rpc('tools/call', { name: 'knowledge_citation_verify', arguments: { draft: goodDraft } });
    const verifyGoodParsed = parseTool(verifyGood);
    pushToolPart('knowledge_citation_verify');
    const verifyFake = await rpc('tools/call', { name: 'knowledge_citation_verify', arguments: { draft: fakeDraft } });
    const verifyFakeParsed = parseTool(verifyFake);
    check('C5', 'knowledge_citation_verify：真引用 matched+verificationPassed；编造引用 notFound_in_kb 且 isError（防幻觉口径）',
      verifyGoodParsed.parsed?.documentStats?.verified >= 1 && verifyGoodParsed.parsed?.verificationPassed === true
        && verifyFakeParsed.isError === true && verifyFakeParsed.parsed?.documentStats?.notFound >= 1
        && verifyFakeParsed.parsed?.verificationPassed === false,
      `good=${JSON.stringify(verifyGoodParsed.parsed?.documentStats)} fake=${JSON.stringify(verifyFakeParsed.parsed?.documentStats)}`);

    pushToolPart('knowledge_writing_style');
    const tStyle = await rpc('tools/call', { name: 'knowledge_writing_style', arguments: { documentType: 'complaint' } });
    const tStyleParsed = parseTool(tStyle);
    check('C6', 'knowledge_writing_style：三原则 + complaint 文书结构（民事起诉状/诉讼请求/事实与理由）',
      !tStyleParsed.isError && (tStyleParsed.parsed?.principles ?? []).length === 3
        && String(tStyleParsed.parsed?.instruction ?? '').includes('法律三段论') && String(tStyleParsed.parsed?.instruction ?? '').includes('民事起诉状')
        && tStyleParsed.parsed?.documentType === 'complaint',
      String(tStyleParsed.parsed?.instruction ?? '').slice(0, 80));

    // legal_external_sources：无网环境 fail-soft（records=[]/或命中 + guidance summary），绝不 fabricated
    pushToolPart('knowledge_legal_external_sources');
    const tExternal = await rpc('tools/call', { name: 'knowledge_legal_external_sources', arguments: { query: '个人信息保护法' } });
    const tExternalParsed = parseTool(tExternal);
    check('C7', 'knowledge_legal_external_sources：{records[], summary} 形状 + NPC 指导语在位（无网 fail-soft、不伪造候选）',
      !tExternalParsed.isError && Array.isArray(tExternalParsed.parsed?.records)
        && String(tExternalParsed.parsed?.summary ?? '').includes('国家法律法规数据库') && String(tExternalParsed.parsed?.summary ?? '').includes('flk.npc.gov.cn/detail?id='),
      `records=${tExternalParsed.parsed?.records?.length} summary=${String(tExternalParsed.parsed?.summary ?? '').slice(0, 60)}…`);

    // C3 层过滤经 HTTP 面：layer=experience 只收无标签/同层 chunk（工具链口径）
    pushToolPart('knowledge_search');
    const tLayer = await rpc('tools/call', { name: 'knowledge_search', arguments: { query: KBFIX, limit: 20, layer: 'experience' } });
    const tLayerParsed = parseTool(tLayer);
    check('C8', 'layer 过滤链路：tool layer=experience → HTTP face → store（无标签 chunk 保留为全层候选——原版语义不回退）',
      !tLayerParsed.isError && Array.isArray(tLayerParsed.parsed?.sources)
        && tLayerParsed.parsed.sources.every((s) => s.layer === undefined || s.layer === 'experience'),
      `sources=${tLayerParsed.parsed?.sources?.length} layers=${JSON.stringify((tLayerParsed.parsed?.sources ?? []).map((s) => s.layer))}`);
  } finally {
    mcp.kill('SIGKILL');
    await new Promise((r) => faceServer.close(r));
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch { /* disposable */ }
  }
}

// ===========================================================================
// D. disabled face (JUSCITE_KNOWLEDGE=off): whole family 503 + capability off
// ===========================================================================
const rtOff = await spawnRtWithRetry({
  port: 18997,
  extraEnv: { JUSCITE_KNOWLEDGE: 'off', JUSCITE_KNOWLEDGE_ROOTS: FIXTURE_ROOT },
  label: 'knowledge-off',
});
try {
  const h = { authorization: `Bearer ${rtOff.token}` };
  const diag = await req(rtOff, '/v1/knowledge/diagnostics', { headers: h });
  const tree = await req(rtOff, '/v1/knowledge/tree', { headers: h });
  const syncOff = await req(rtOff, '/v1/knowledge/sync', { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: '{}' });
  const searchOff = await req(rtOff, `/v1/knowledge/search?q=${encodeURIComponent('x')}`, { headers: h });
  const fileOff = await req(rtOff, '/v1/knowledge/file?path=x.md', { headers: h });
  const info = await req(rtOff, '/v1/runtime/info', { headers: h });
  const cap = info.json?.capabilities?.knowledge;
  check('D1', '关面（JUSCITE_KNOWLEDGE=off）：全族 503 capability_unavailable（原版 store-undefined 分支）',
    diag.status === 503 && diag.json?.code === 'capability_unavailable' && /knowledge store is unavailable/.test(String(diag.json?.message ?? ''))
      && tree.status === 503 && syncOff.status === 503 && searchOff.status === 503 && fileOff.status === 503,
    `diag=${diag.status} tree=${tree.status} sync=${syncOff.status} search=${searchOff.status} file=${fileOff.status}`);
  check('D2', '关面 capabilities.knowledge={status:disabled,enabled:false,available:false}',
    cap?.status === 'disabled' && cap?.enabled === false && cap?.available === false,
    JSON.stringify(cap));
} finally {
  cleanupRt(rtOff);
}

process.exit(finish('probe-b5-c2-knowledge'));
