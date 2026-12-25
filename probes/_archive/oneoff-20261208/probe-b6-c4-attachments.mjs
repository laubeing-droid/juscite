#!/usr/bin/env node
/**
 * probe-b6-c4-attachments - C4 附件全量固化守卫（2026-11-16，工单 B6-C4）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-2.md §3（第 141-149 行）
 * 『全量目标深度』7 条 + 工单附加面（MCP 工具/审批门/白名单/路径防护）：
 *   1. 端点族按技术储备原型形状（诊断为集合级路径 /v1/attachments/diagnostics）
 *      + 201/403/404 语义逐条断言（POST /v1/attachments、POST from-file、
 *      GET /:id、GET /:id/content、GET diagnostics）；
 *   2. 上传→(同内容)再上传→幂等同 id 且 scope 合并；声明 MIME 与 PNG 内容
 *      不符→400 attachment_validation_failed；
 *   3. PNG 上传后 metadata 含 width/height（魔数解析，非图片库依赖）；
 *   4. scope：A 线程上传绑定 threadId 的附件 → B 线程 content 403；
 *   5. turn 链路：带附件 turn → 模型收到 image parts（视觉模型）或
 *      textFallback + documentMap + OCR 注入块（非视觉，真实内核 prompt
 *      实参捕获面）；线程第二轮不带附件仍继承第一轮附件上下文；
 *   6. capabilities.attachments=available（技术储备原型 RuntimeCapabilityState.attachments
 *      形状）；
 *   7. StartTurnRequest 同时接受 attachments（内联 {path,name}）与
 *      attachmentIds（引用）两通道；attachmentIds 从 FIX-20 的 501 摘除接真。
 * 工单附加面：
 *   - attachment 三工具注册进真实 mcp-server 子进程（tools/list + 往返），
 *     policy 字段接 B2 审批门（auto 全档=whitelist-fallback / untrusted 挂门），
 *     工具名进 delegate 白名单具名放行表（ALLOWED_TOOL_NAMES + AUTO_POLICY）；
 *   - from-file 路径防护走共享守卫 resolveUnderRoot（受管根=附件库根 ∪
 *     线程 workspace ∪ workspace 参数；越界→400 具名拒绝）；
 *   - bogus attachmentIds → 400 attachment_validation_failed（绝不静默丢）；
 *   - 关面（JUSCITE_ATTACHMENTS=off）：路由 503 + diagnostics 全零 200 +
 *     capabilities disabled；GET /v1/attachments（技术储备原型契约没有的 list 面）
 *     保持具名 501 纪律。
 *
 * 运行：node probes/probe-b6-c4-attachments.mjs（端口冲突等 3 秒重试一次）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, req, collectSse, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b6-c4-probe-'));
const WORKSPACE = join(TMP, 'ws-case');

const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js 已构建', false, MCP_ENTRY);
  process.exit(finish('probe-b6-c4-attachments'));
}

/** 合成最小 PNG（IHDR 头部携带 321x97 尺寸——detectImage 读 BE 16/20）。 */
function pngBytes(width, height) {
  const buf = Buffer.alloc(33);
  buf.writeUInt32BE(0x89504e47, 0); // signature
  buf.writeUInt32BE(0x0d0a1a0a, 4);
  buf.writeUInt32BE(13, 8); // IHDR length
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}
const PNG = pngBytes(321, 97);
const PNG_B64 = PNG.toString('base64');
const DOC_TEXT = ['# 起诉状', '', '本院认为', '', '借贷事实清楚，证据确实充分。', '', '## 事实与理由', '被告于 2024 年借款壹万元整。', '', '判决如下', '', '被告偿还本金壹万元整。'].join('\n');
const DOC_B64 = Buffer.from(DOC_TEXT, 'utf8').toString('base64');

async function spawnRtWithRetry({ port, extraEnv, label, dataDir }) {
  let rt = spawnRt({ port, extraEnv, dataDir });
  let ready = await waitReady(rt, 12000);
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b6-c4] runtime ${label} not ready on ${port}, retry in 3s\n`);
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
    process.stderr.write(`[probe-b6-c4] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

// ===========================================================================
// A. static semantics: named allow-list + policy face (B2 approval gate)
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  const guiTools = await imp('server/gui-tools.js');
  const ATTACH_3 = [...guiTools.ATTACHMENT_TOOL_NAMES];
  check('A1', 'C4 工具名单口径：ATTACHMENT_TOOL_NAMES 恰 3 名（attachment_get/_read_content/_diagnostics）且全部只读',
    ATTACH_3.length === 3
      && JSON.stringify(ATTACH_3) === JSON.stringify(['attachment_get', 'attachment_read_content', 'attachment_diagnostics']),
    JSON.stringify(ATTACH_3));

  // A2 计数锚 2026-11-25 随附件域判定票归位（既存漂移，HEAD 实跑红复现，非本票
  // 引入）：LEGAL 11→4 = 文书域搬迁三工具出册（11→8）+技能域搬迁四工具出册
  // （8→4，tool-allowlist.ts 头注同款）；KNOWLEDGE 14→2 = #120 知识库清退幸存
  // 二件（knowledge_legal_external_sources/knowledge_writing_style）。断言语义
  // 不变=名单不膨胀不回退+走私前缀恒拒。
  check('A2', '具名放行：3 名裸名 + juscite-gui 前缀名全部放行（LEGAL_4/KNOWLEDGE_2/MEMORY_4 不膨胀不回退）；走私前缀恒拒',
    ATTACH_3.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true)
      && allow.isAllowedToolId('pkulaw-search') === false
      && allow.isAllowedToolId('evil_attachment_get') === false
      && allow.LEGAL_TOOL_NAMES.length === 4
      && guiTools.KNOWLEDGE_TOOL_NAMES.length === 2
      && guiTools.MEMORY_TOOL_NAMES.length === 4,
    `legal=${allow.LEGAL_TOOL_NAMES.length}`);

  // policy 字段接 B2 审批门（全三只读=auto：on-request/suggest 不挂门，
  // untrusted 挂门=approval-gate，auto/never=whitelist-fallback）
  check('A3', 'policy 面接 B2 审批门：全三 auto（on-request/suggest→whitelist-fallback；untrusted→approval-gate；auto→whitelist-fallback）',
    ATTACH_3.every((n) => allow.toolPolicyFace(n, 'on-request') === 'whitelist-fallback')
      && ATTACH_3.every((n) => allow.toolPolicyFace(n, 'suggest') === 'whitelist-fallback')
      && ATTACH_3.every((n) => allow.toolPolicyFace(n, 'untrusted') === 'approval-gate')
      && ATTACH_3.every((n) => allow.toolPolicyFace(n, 'auto') === 'whitelist-fallback')
      && ATTACH_3.every((n) => allow.toolPolicyFace(n, 'never') === 'whitelist-fallback'),
    JSON.stringify(Object.fromEntries(ATTACH_3.map((n) => [n, allow.toolPolicyFace(n, 'untrusted')]))));

  check('A4', '上下文阶梯：3 名全部入 MCP_CONTEXT_TOOL_NAMES（审批归因 + thread/workspace scope 上下文必需）',
    ATTACH_3.every((n) => guiTools.mcpContextToolNameOf(`juscite-gui_${n}`) === n && guiTools.mcpContextToolNameOf(n) === n),
    '');
}

// ===========================================================================
// B. endpoint family over a spawned runtime (serve-entry wiring + real store)
// ===========================================================================
const rtDataDir = join(TMP, 'rt-data');
const rt = await spawnRtWithRetry({
  port: 19010,
  extraEnv: { JUSCITE_DELEGATE: 'stub' },
  dataDir: rtDataDir,
  label: 'c4-endpoints',
});
let uploadedId = '';
let docId = '';
let threadA = '';
let threadB = '';
try {
  const h = { authorization: `Bearer ${rt.token}` };
  const get = (p) => req(rt, p, { headers: h });
  const post = (p, body) => req(rt, p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body });

  // ⑥ capabilities.attachments real face
  const info = await get('/v1/runtime/info');
  const cap = info.json?.capabilities?.attachments;
  check('B1', 'capabilities.attachments 真面（技术储备原型 RuntimeCapabilityState.attachments 形状）：{status:available,enabled:true,available:true,maxImageBytes:5MB,maxImageDimension:4096,allowedMimeTypes,textFallback* 512KiB/1280/webp}',
    info.status === 200 && cap?.status === 'available' && cap?.enabled === true && cap?.available === true
      && cap?.maxImageBytes === 5 * 1024 * 1024 && cap?.maxImageDimension === 4096
      && Array.isArray(cap?.allowedMimeTypes)
      && cap?.textFallbackMaxBase64Bytes === 512 * 1024 && cap?.textFallbackMaxImageDimension === 1280
      && cap?.textFallbackPreferredMimeType === 'image/webp',
    JSON.stringify(cap));

  // ①+③ base64 上传（PNG）→ 201 + AttachmentMetadata strict 全字段 + 魔数宽高
  const up1 = await post('/v1/attachments', { name: '证据一.png', mimeType: 'image/png', dataBase64: PNG_B64, threadId: 'thread_scope_a' });
  const att = up1.json?.attachment ?? {};
  uploadedId = String(att.id ?? '');
  const hashOk = att.hash === createHash('sha256').update(PNG).digest('hex');
  check('B2', '① POST /v1/attachments → 201 {attachment}；AttachmentMetadata strict 全字段（id=att_+24hex 内容寻址/hash=sha256/byteSize/threadIds/workspaces/createdAt/updatedAt）；③ PNG width=321/height=97 魔数解析（非图片库依赖）',
    up1.status === 201 && /^att_[a-f0-9]{24}$/.test(uploadedId) && hashOk
      && att.name === '证据一.png' && att.mimeType === 'image/png' && att.byteSize === PNG.byteLength
      && att.width === 321 && att.height === 97
      && JSON.stringify(att.threadIds) === JSON.stringify(['thread_scope_a']) && Array.isArray(att.workspaces) && att.workspaces.length === 0
      && typeof att.createdAt === 'string' && att.updatedAt === att.createdAt
      && att.textFallback === undefined,
    `status=${up1.status} id=${uploadedId} w=${att.width} h=${att.height}`);

  // ② 声明 MIME 与图片内容不符 → 400 attachment_validation_failed
  const badMime = await post('/v1/attachments', { name: '伪装.png', mimeType: 'text/plain', dataBase64: PNG_B64 });
  const badB64 = await post('/v1/attachments', { dataBase64: PNG_B64 });
  check('B3', '② 声明 MIME 与 PNG 内容不符 → 400 attachment_validation_failed（技术储备原型 ERRORS.attachmentValidation 面）；坏 body（缺 name/dataBase64）→ 400 同码',
    badMime.status === 400 && badMime.json?.code === 'attachment_validation_failed'
      && /declared MIME type does not match image content/.test(String(badMime.json?.message ?? ''))
      && badB64.status === 400 && badB64.json?.code === 'attachment_validation_failed'
      && Array.isArray(badB64.json?.details),
    `mime=${badMime.status}/${badMime.json?.code} body=${badB64.status}/${badB64.json?.code}`);

  // ② 同内容再上传 → 幂等同 id 且 scope 合并（textFallback 更新）
  const up2 = await post('/v1/attachments', {
    name: '证据一.png', mimeType: 'image/png', dataBase64: PNG_B64, threadId: 'thread_scope_b', workspace: WORKSPACE,
    textFallback: { dataBase64: PNG_B64, mimeType: 'image/png', byteSize: PNG.byteLength, width: 321, height: 97 },
  });
  const att2 = up2.json?.attachment ?? {};
  check('B4', '② 同内容再上传 → 同 id 幂等 + scope 合并（threadIds 两线程 + workspaces 一项）+ textFallback 落记录',
    up2.status === 201 && att2.id === uploadedId
      && Array.isArray(att2.threadIds) && att2.threadIds.includes('thread_scope_a') && att2.threadIds.includes('thread_scope_b')
      && Array.isArray(att2.workspaces) && att2.workspaces.length === 1
      && att2.textFallback?.dataBase64 === PNG_B64 && att2.textFallback?.width === 321,
    `id=${att2.id} threadIds=${JSON.stringify(att2.threadIds)}`);

  // 文档附件（documentMap 面 + content 读取）
  const upDoc = await post('/v1/attachments', { name: '判决节选.txt', mimeType: 'text/plain', dataBase64: DOC_B64 });
  docId = String(upDoc.json?.attachment?.id ?? '');
  check('B4b', '文本附件上传 201（hash=sha256，byteSize=字节数）',
    upDoc.status === 201 && /^att_[a-f0-9]{24}$/.test(docId) && upDoc.json?.attachment?.hash === createHash('sha256').update(Buffer.from(DOC_TEXT, 'utf8')).digest('hex'),
    `id=${docId}`);

  // ① GET /:id → {attachment}；未知 → 404 not_found
  const meta = await get(`/v1/attachments/${uploadedId}`);
  const meta404 = await get('/v1/attachments/att_000000000000000000000000');
  check('B5', '① GET /v1/attachments/:id → 200 {attachment}（metadata 全字段）；未知 id → 404 not_found',
    meta.status === 200 && meta.json?.attachment?.id === uploadedId && meta.json?.attachment?.width === 321
      && meta404.status === 404 && meta404.json?.code === 'not_found'
      && /attachment not found/.test(String(meta404.json?.message ?? '')),
    `meta=${meta.status} miss=${meta404.status}/${meta404.json?.code}`);

  // ①+④ content 读取：dataBase64 往返 + scope 越权 403 + 无 scope 全局可读
  const content = await get(`/v1/attachments/${docId}/content?thread_id=any`);
  const content403 = await get(`/v1/attachments/${uploadedId}/content?thread_id=thread_OTHER`);
  const contentOkScope = await get(`/v1/attachments/${uploadedId}/content?thread_id=thread_scope_b&workspace=${encodeURIComponent(WORKSPACE)}`);
  const contentData = Buffer.from(content.json?.dataBase64 ?? '', 'base64');
  check('B6', '① content 读取 → {attachment(无 data), dataBase64} 往返逐字节全等；④ scope 越权 → 403 forbidden /not authorized/；scope 命中（threadId 或 workspace）→ 200',
    content.status === 200 && content.json?.attachment?.data === undefined && content.json?.attachment?.id === docId
      && contentData.equals(Buffer.from(DOC_TEXT, 'utf8'))
      && content403.status === 403 && content403.json?.code === 'forbidden' && /not authorized/i.test(String(content403.json?.message ?? ''))
      && contentOkScope.status === 200 && Buffer.from(contentOkScope.json?.dataBase64 ?? '', 'base64').equals(PNG),
    `content=${content.status} miss=${content403.status}/${content403.json?.code} hit=${contentOkScope.status}`);

  // ① 诊断为集合级路径（不再被 :id 吞参）+ 落盘形状 {id}.bin/{id}.json/files/
  const diag = await get('/v1/attachments/diagnostics');
  const diagByIdSwallow = await get(`/v1/attachments/${uploadedId}/diagnostics`);
  check('B7', '① 诊断为集合级路径 GET /v1/attachments/diagnostics → 200 {enabled,rootDir,count≥2,totalBytes>0}（BH-18 优先级纪律保持，:id/diagnostics 无此路由）；落盘形状 {rootDir}/{id}.bin+{id}.json+files/{id}/',
    diag.status === 200 && diag.json?.enabled === true && typeof diag.json?.rootDir === 'string' && diag.json?.rootDir.includes('attachments')
      && diag.json?.count >= 2 && diag.json?.totalBytes >= PNG.byteLength + Buffer.byteLength(DOC_TEXT)
      && diagByIdSwallow.status === 404
      && existsSync(join(rtDataDir, 'attachments', `${uploadedId}.bin`))
      && existsSync(join(rtDataDir, 'attachments', `${uploadedId}.json`))
      && existsSync(join(rtDataDir, 'attachments', 'files', uploadedId, '证据一.png')),
    `diag=${JSON.stringify(diag.json)} byId=${diagByIdSwallow.status}`);

  // 路径防护（共享守卫 resolveUnderRoot）：受管根内 from-file → 201；越界 → 400
  const storeRoot = String(diag.json?.rootDir ?? '');
  const inbox = join(storeRoot, 'inbox');
  mkdirSync(inbox, { recursive: true });
  const inboxFile = join(inbox, '上传源.txt');
  writeFileSync(inboxFile, '受管根内的上传源文件', 'utf8');
  mkdirSync(WORKSPACE, { recursive: true });
  const wsFile = join(WORKSPACE, 'ws-src.txt');
  writeFileSync(wsFile, '工作区内的上传源文件', 'utf8');
  const fromStoreRoot = await post('/v1/attachments/from-file', { name: '上传源.txt', sourcePath: inboxFile });
  const fromWs = await post('/v1/attachments/from-file', { name: 'ws-src.txt', sourcePath: wsFile, threadId: 'thread_scope_a', workspace: WORKSPACE });
  const escape1 = await post('/v1/attachments/from-file', { name: 'escape.txt', sourcePath: join(TMP, 'outside.txt') });
  const escape2 = await post('/v1/attachments/from-file', { name: 'escape.txt', sourcePath: '../../escape.txt', threadId: 'thread_scope_a' });
  check('B8', '路径防护走共享守卫 resolveUnderRoot：受管根（附件库根/线程 workspace）内 sourcePath → 201；越界（临时目录外部/.. 链）→ 400 attachment_validation_failed 具名拒绝（零落盘零读取）',
    fromStoreRoot.status === 201 && /^att_[a-f0-9]{24}$/.test(String(fromStoreRoot.json?.attachment?.id ?? ''))
      && fromWs.status === 201 && fromWs.json?.attachment?.threadIds?.includes('thread_scope_a')
      && escape1.status === 400 && escape1.json?.code === 'attachment_validation_failed' && /escapes the managed roots/.test(String(escape1.json?.message ?? ''))
      && escape2.status === 400 && /escapes the managed roots/.test(String(escape2.json?.message ?? '')),
    `inbox=${fromStoreRoot.status} ws=${fromWs.status} esc1=${escape1.status}/${escape1.json?.code} esc2=${escape2.status}`);

  // 技术储备原型契约没有的 GET list 面保持具名 501 纪律
  const listFace = await get('/v1/attachments');
  check('B9', 'GET /v1/attachments（技术储备原型 routes/index.js 未契约的 list 面）保持具名 501 not_implemented 纪律（绝不裸 404）',
    listFace.status === 501 && listFace.json?.code === 'not_implemented',
    `${listFace.status}/${listFace.json?.code}`);

  // =========================================================================
  // C. turn integration (stub delegate runtime: FIX-20 501 摘除接真 + 继承)
  // 上传两份线程可读附件（无 scope=全局可读，绕开 B 段 scope 标签线程）
  // =========================================================================
  const thA = await post('/v1/threads', { title: 'c4-A' });
  threadA = thA.json.id;
  // 图片用不同字节（不同内容寻址 id）：同内容会命中 B 段已绑定伪线程 scope 的
  // 同 id 记录（内容寻址幂等合并 scope），导致本线程 scope 越权失败
  const cImgB64 = pngBytes(201, 150).toString('base64');
  const cDoc = (await post('/v1/attachments', { name: '判决节选C.txt', mimeType: 'text/plain', dataBase64: DOC_B64 })).json?.attachment;
  const cImg = (await post('/v1/attachments', { name: '证据C.png', mimeType: 'image/png', dataBase64: cImgB64 })).json?.attachment;
  const cDocId = String(cDoc?.id ?? '');
  const cImgId = String(cImg?.id ?? '');
  const t1 = await post(`/v1/threads/${threadA}/turns`, { prompt: '请看这份判决节选与图片', attachmentIds: [cDocId, cImgId] });
  check('C1', '⑦ 引用通道接真：POST turns 带 attachmentIds → 200 {threadId,turnId,userMessageItemId}（FIX-20 的 501 摘除）；user_message item 落 attachmentIds（继承通道）',
    t1.status === 200 && t1.json?.turnId && t1.json?.userMessageItemId,
    `status=${t1.status} turn=${t1.json?.turnId}`);
  const frames1 = await collectSse(rt, threadA, { sinceSeq: 0 }, (frames) => frames.some((f) => f.kind === 'turn_completed' || f.kind === 'turn_failed'), 12000);
  const preSend1 = frames1.filter((f) => f.kind === 'pipeline_stage' && f.data?.stage === 'pre_send').at(-1)?.data;
  check('C1c', '⑤ 带附件 turn 的内核遥测（pre_send details）：attachmentIds 两 id、textFallbackCount=1（图片走 fallback 非视觉）、imageAttachmentCount=0',
    Boolean(preSend1)
      && Array.isArray(preSend1?.details?.attachmentIds) && preSend1.details.attachmentIds.includes(cDocId) && preSend1.details.attachmentIds.includes(cImgId)
      && preSend1?.details?.textFallbackCount === 1 && preSend1?.details?.imageAttachmentCount === 0,
    JSON.stringify(preSend1?.details)?.slice(0, 200));
  const t1Items = (await get(`/v1/threads/${threadA}/turns/${t1.json.turnId}`)).json;
  const userItem1 = (t1Items.items ?? []).find((i) => i.kind === 'user_message');
  check('C1b', 'turn JSON 的 user_message item 携带 attachmentIds（技术储备原型 attachmentIdsForTurn persisted 面）；第一轮 turn 收敛 completed（附件解析成功）',
    JSON.stringify(userItem1?.attachmentIds) === JSON.stringify([cDocId, cImgId]) && t1Items?.status === 'completed',
    `ids=${JSON.stringify(userItem1?.attachmentIds)} status=${t1Items?.status}`);

  // ⑤ 继承：第二轮不带 attachmentIds 仍继承第一轮附件上下文（stub 管道遥测面，
  // SSE 事件流读取——events 端点是 SSE 流，用专用收集器而非 JSON GET）
  const t2 = await post(`/v1/threads/${threadA}/turns`, { prompt: '第二轮：继续基于附件分析' });
  const frames2 = await collectSse(rt, threadA, { sinceSeq: 0 }, (frames) => frames.filter((f) => f.kind === 'turn_completed' || f.kind === 'turn_failed').length >= 2, 12000);
  // 事件账本是扁平形状（EventBus.emit 把 fields 顶层展开）→ stage/details 在帧 data 顶层
  const preSend2 = frames2.filter((f) => f.kind === 'pipeline_stage' && f.data?.stage === 'pre_send').at(-1)?.data;
  check('C2', '⑤ 线程第二轮不带附件仍继承第一轮附件上下文（pre_send 遥测 attachmentIds 含两 id、textFallbackCount=1 图片走 fallback、imageAttachmentCount=0 非视觉模型）',
    t2.status === 200 && Boolean(preSend2)
      && Array.isArray(preSend2?.details?.attachmentIds) && preSend2.details.attachmentIds.includes(cDocId) && preSend2.details.attachmentIds.includes(cImgId)
      && preSend2?.details?.textFallbackCount === 1 && preSend2?.details?.imageAttachmentCount === 0
      && JSON.stringify(preSend2?.details?.textFallbackMimeTypes) === JSON.stringify(['image/png']),
    JSON.stringify(preSend2?.details)?.slice(0, 200));

  // bogus id → 具名 400（绝不静默丢内容）
  const bogus = await post(`/v1/threads/${threadA}/turns`, { prompt: 'x', attachmentIds: ['att_000000000000000000000000'] });
  check('C3', 'bogus attachmentIds → 400 attachment_validation_failed 具名拒绝（BH-21 红线：绝不静默丢）',
    bogus.status === 400 && bogus.json?.code === 'attachment_validation_failed' && /attachment not found/.test(String(bogus.json?.message ?? '')),
    `${bogus.status}/${bogus.json?.code}`);

  // ⑦ 内联通道（技术储备原型 StartTurnRequest.attachments: [{path,name}]）接真：
  // 工作区内文件经 from-file 面受控入库（路径防护同 B8）
  const thInline = await post('/v1/threads', { title: 'c4-inline', workspace: WORKSPACE });
  const tInline = await post(`/v1/threads/${thInline.json.id}/turns`, {
    prompt: '看这份工作区文件',
    attachments: [{ path: wsFile, name: 'ws-src.txt' }],
  });
  await sleep(1600);
  const inlineItems = (await get(`/v1/threads/${thInline.json.id}/turns/${tInline.json.turnId}`)).json;
  const inlineUser = (inlineItems.items ?? []).find((i) => i.kind === 'user_message');
  check('C4', '⑦ 内联通道 attachments:[{path,name}] 接真：受控入库产生 att_ id 落到 user_message.attachmentIds（与引用通道同一条真相）',
    tInline.status === 200
      && (inlineUser?.attachmentIds ?? []).every((id) => /^att_[a-f0-9]{24}$/.test(id)) && (inlineUser?.attachmentIds ?? []).length === 1,
    `status=${tInline.status} ids=${JSON.stringify(inlineUser?.attachmentIds)}`);
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// D. in-process rig: real delegate + attachment resolver + capturing fake
//    kernel (kernel prompt 实参捕获面 - 附件真实进内核, zero quota)
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { FileAttachmentStore } = await imp('attachments/attachment-store.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b6-c4-rig-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const attStore = new FileAttachmentStore({ rootDir: join(dataDir, 'attachments'), config: { enabled: true, maxImageBytes: 5 * 1024 * 1024, maxImageDimension: 4096, allowedMimeTypes: ['*/*'], textFallbackMaxBase64Bytes: 512 * 1024, textFallbackMaxImageDimension: 1280, textFallbackPreferredMimeType: 'image/webp' } });
  let kernelHandler = null;
  const promptCalls = [];
  const capturingClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      kernelHandler = h;
      return () => {
        kernelHandler = null;
      };
    },
    sessionCreate: async () => 'ses_b6_c4',
    sessionPromptAsync: async (sessionId, text, tools, files) => {
      promptCalls.push({ sessionId, text, tools, files: files ?? [] });
      return { sessionId };
    },
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => [],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, capturingClient, {}, store);
  const turns = new TurnManager(store, bus, delegate, 'auto', undefined, async (input) => {
    const { resolveTurnAttachments } = await imp('attachments/attachment-turn.js');
    return resolveTurnAttachments({ store: attStore, ...input, model: 'glm-5.3-flash' });
  });

  const wsRig = join(TMP, 'ws-rig');
  mkdirSync(wsRig, { recursive: true });
  store.createThread({ id: 'thread_rig_doc', title: 'rig doc', status: 'idle', mode: 'agent', workspace: wsRig });
  store.createThread({ id: 'thread_rig_img', title: 'rig img', status: 'idle', mode: 'agent', workspace: wsRig });
  store.createThread({ id: 'thread_rig_vision', title: 'rig vision', status: 'idle', mode: 'agent', workspace: wsRig });
  store.createThread({ id: 'thread_rig_scope', title: 'rig scope', status: 'idle', mode: 'agent', workspace: wsRig });

  const doc = await attStore.create({ name: '判决书.txt', mimeType: 'text/plain', data: Buffer.from(DOC_TEXT, 'utf8'), threadId: 'thread_rig_doc' });
  const img = await attStore.create({ name: '现场照片.png', mimeType: 'image/png', data: PNG, threadId: 'thread_rig_img' });
  // 视觉轮的线程也要有 scope（同内容再入库合并 threadIds——幂等同 id）
  const imgMerged = await attStore.create({ name: '现场照片.png', mimeType: 'image/png', data: PNG, threadId: 'thread_rig_vision' });
  const scoped = await attStore.create({ name: '他案材料.txt', mimeType: 'text/plain', data: Buffer.from('他案材料内容', 'utf8'), threadId: 'thread_other_scope' });

  // ⑤ 非视觉：documentMap + file access 注入块进内核 prompt（用户 item 不动）。
  // .txt 不在 extractDocumentText 可提取扩展名集（技术储备原型同口径）→ 文档地图条目
  // 以具名「未提取到可读文本」行出现（不静默吞）。
  const tDoc = turns.startTurn('thread_rig_doc', { prompt: '请总结这份判决书', attachmentIds: [doc.id] });
  await sleep(400);
  const docCall = promptCalls.find((c) => c.text.startsWith('请总结这份判决书'));
  const docUserItem = store.listItemsOfTurn(tDoc.turnId).find((i) => i.kind === 'user_message');
  check('D1', '⑤ 非视觉内核链路：kernel prompt 实参含 <attachment_context> + <uploaded_document_map>（.txt 具名「未提取到可读文本」行，不静默）+ Uploaded file access（命名落盘路径 + attachment_read_content 指引）；user_message item 保持原始 prompt（注入只进内核）',
    Boolean(docCall)
      && docCall.text.includes('<attachment_context>') && docCall.text.includes('</attachment_context>')
      && docCall.text.includes('<uploaded_document_map>')
      && docCall.text.includes(`判决书.txt (${doc.id})：未提取到可读文本`)
      && docCall.text.includes('Uploaded file access:')
      && docCall.text.includes(join(dataDir, 'attachments', 'files', doc.id, '判决书.txt'))
      && docCall.text.includes('attachment_read_content')
      && docUserItem?.text === '请总结这份判决书' && !docUserItem?.text?.includes('uploaded_document_map'),
    `prompt=${JSON.stringify(docCall?.text?.slice(0, 220))}… userKeep=${docUserItem?.text === '请总结这份判决书'}`);

  // documentMap 结构锚点（技术储备原型 document-map.js 移植面直测）：超过 head 预算的
  // 文档渲染结构索引（[行号] 标题锚点，判决书关键章节优先保留）；小文档省略
  // 冗余索引（技术储备原型 fullTextIncluded 规则）。
  const { buildDocumentMap, renderDocumentMapText, DEFAULT_MAP_HEAD_CHARS } = await imp('attachments/document-map.js');
  const filler = Array.from({ length: 60 }, (_, i) => `第${i + 1}段填充事实描述，用于把文档撑过头部预览预算。`).join('\n');
  const longDoc = ['# 起诉状', '', '本院认为', '', filler, '', '## 事实与理由', filler, '', '判决如下', '', '被告偿还本金壹万元整。'].join('\n');
  const map = buildDocumentMap(longDoc);
  const rendered = renderDocumentMapText(map, '判决书.txt', longDoc.length);
  const smallMap = buildDocumentMap(DOC_TEXT);
  const smallRendered = renderDocumentMapText(smallMap, '判决书.txt', DOC_TEXT.length);
  check('D1b', 'documentMap 移植面直测：contentStartLine 跳过空行；超预算文档渲染 [行号] 标题结构索引（起诉状/本院认为/判决如下锚点全保留）；headText 预算内；小文档省略冗余索引',
    map.contentStartLine === 1 && map.noHeadings === false
      && map.sections.some((s) => s.heading === '起诉状')
      && map.sections.some((s) => s.heading === '本院认为')
      && map.sections.some((s) => s.heading === '判决如下')
      && map.headText.length <= DEFAULT_MAP_HEAD_CHARS && map.totalLines === longDoc.split('\n').length
      && rendered.includes('正文起点：第 1 行') && rendered.includes('[1]') && rendered.includes('结构索引')
      && smallMap.totalChars <= DEFAULT_MAP_HEAD_CHARS && !smallRendered.includes('结构索引') && smallRendered.includes('全文：'),
    JSON.stringify(map.sections)?.slice(0, 200));

  // ⑤ 非视觉图片 → textFallback 进内核 prompt（[Attached file]+Base64），无 file parts
  const tImg = turns.startTurn('thread_rig_img', { prompt: '这张照片里有什么', attachmentIds: [img.id] });
  await sleep(400);
  const imgCall = promptCalls.find((c) => c.text.startsWith('这张照片里有什么'));
  check('D2', '⑤ 非视觉图片走 textFallback：kernel prompt 含 [Attached file]+Base64 码块；sessionPromptAsync 文件 parts 数组为空（视觉未启用，fail-closed 默认）',
    Boolean(imgCall)
      && imgCall.text.includes('[Attached file]') && imgCall.text.includes(`Name: 现场照片.png`) && imgCall.text.includes('Base64:')
      && imgCall.text.includes('```base64')
      && Array.isArray(imgCall.files) && imgCall.files.length === 0,
    `files=${imgCall?.files?.length} fallback=${imgCall?.text?.includes('[Attached file]')}`);

  // ⑤ 视觉模型（JUSCITE_IMAGE_INPUT=1）：image parts（data URL）进内核 + vision 注记
  process.env.JUSCITE_IMAGE_INPUT = '1';
  const tVision = turns.startTurn('thread_rig_vision', { prompt: '视觉模型：直接看图', attachmentIds: [img.id] });
  await sleep(400);
  delete process.env.JUSCITE_IMAGE_INPUT;
  const visionCall = promptCalls.find((c) => c.text.startsWith('视觉模型：直接看图'));
  check('D3', '⑤ 视觉模型链路：sessionPromptAsync 收到 file parts（mime=image/png + data: URL base64）且 kernel prompt 无 textFallback 码块、含视觉注记（用户发送了图片…直接查看图片内容）',
    Boolean(visionCall)
      && visionCall.files.length === 1 && visionCall.files[0]?.mime === 'image/png'
      && visionCall.files[0]?.url === `data:image/png;base64,${PNG_B64}`
      && !visionCall.text.includes('[Attached file]')
      && visionCall.text.includes('用户发送了图片，你具备图像视觉能力'),
    `files=${JSON.stringify(visionCall?.files)?.slice(0, 120)} vision=${visionCall?.text?.includes('用户发送了图片')}`);

  // ④ scope 越权：他线程附件引用 → turn 具名失败（error 事件 + turn failed）
  const tScope = turns.startTurn('thread_rig_scope', { prompt: '引用他案材料', attachmentIds: [scoped.id] });
  await sleep(400);
  const scopeEvents = store.eventsSince('thread_rig_scope', 0).map((e) => e.kind);
  const scopeTurn = store.getTurn(tScope.turnId);
  check('D4', '④ scope 越权 turn 链路：turn 收敛 failed + error 事件携带 /not authorized/（技术储备原型 loop 语义；绝不静默吞）',
    scopeTurn?.status === 'failed' && scopeEvents.includes('error')
      && JSON.stringify(store.eventsSince('thread_rig_scope', 0).map((e) => e.message ?? '')).match(/not authorized/i) !== null,
    `status=${scopeTurn?.status} events=${JSON.stringify(scopeEvents)}`);

  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch { /* disposable */ }
}

// ===========================================================================
// E. attachment trio over a REAL mcp-server child (HTTP-face backed)
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { createHttpServer } = await imp('server/http-server.js');
  const { FileAttachmentStore } = await imp('attachments/attachment-store.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b6-c4-face-'));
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
    sessionCreate: async () => 'ses_b6_c4_face',
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => ['juscite-gui_attachment_get', 'juscite-gui_attachment_read_content'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
  const faceAttStore = new FileAttachmentStore({ rootDir: join(dataDir, 'attachments'), config: { enabled: true, maxImageBytes: 5 * 1024 * 1024, maxImageDimension: 4096, allowedMimeTypes: ['*/*'], textFallbackMaxBase64Bytes: 512 * 1024, textFallbackMaxImageDimension: 1280, textFallbackPreferredMimeType: 'image/webp' } });
  const turns = new TurnManager(store, bus, delegate, 'auto', undefined, async (input) => {
    const { resolveTurnAttachments } = await imp('attachments/attachment-turn.js');
    return resolveTurnAttachments({ store: faceAttStore, ...input, model: 'glm-5.3-flash' });
  });
  const faceServer = createHttpServer({
    config: { host: '127.0.0.1', port: 19013, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    attachmentStore: faceAttStore,
  });
  await listenWithRetry(faceServer, 19013, 'c4-face');
  const face = { base: 'http://127.0.0.1:19013' };

  const threadWs = join(TMP, 'ws-tools');
  store.createThread({ id: 'thread_b6_c4', title: 'c4', status: 'idle', mode: 'agent', workspace: threadWs });
  turns.startTurn('thread_b6_c4', { prompt: 'b6 c4 probe' });
  await sleep(250);
  let partSeq = 0;
  const pushToolPart = (tool) => {
    kernelHandler?.({
      type: 'message.part.updated',
      properties: {
        sessionID: 'ses_b6_c4_face',
        part: { id: `part_c4_${++partSeq}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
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
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b6-c4', version: '0' } });
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

    const listed = await rpc('tools/list', {});
    const names = (listed.result?.tools ?? []).map((t) => t.name);
    check('E1', 'tools/list：3 个 attachment_* 工具全部注册（真实 mcp-server 子进程面）',
      names.includes('attachment_get') && names.includes('attachment_read_content') && names.includes('attachment_diagnostics'),
      `attachment=${names.filter((n) => n.startsWith('attachment_')).length}`);

    // 上传一份给工具往返用
    const up = await faceAttStore.create({ name: '工具往返.txt', mimeType: 'text/plain', data: Buffer.from('# 条款\n本院认为：契约有效。\n判决如下：如数给付。', 'utf8'), threadId: 'thread_b6_c4' });
    const scopedOther = await faceAttStore.create({ name: '越权材料.txt', mimeType: 'text/plain', data: Buffer.from('不可见', 'utf8'), threadId: 'thread_other' });

    pushToolPart('attachment_diagnostics');
    const tDiag = await rpc('tools/call', { name: 'attachment_diagnostics', arguments: {} });
    const diag = parseTool(tDiag);
    check('E2', 'attachment_diagnostics 工具往返：{enabled,rootDir,count≥2,totalBytes>0}',
      !diag.isError && diag.parsed?.enabled === true && diag.parsed?.count >= 2 && diag.parsed?.totalBytes > 0,
      JSON.stringify(diag.parsed)?.slice(0, 120));

    pushToolPart('attachment_get');
    const tGet = await rpc('tools/call', { name: 'attachment_get', arguments: { id: up.id } });
    const got = parseTool(tGet);
    check('E3', 'attachment_get 工具往返：metadata（id/name/mimeType/byteSize/hash）',
      !got.isError && got.parsed?.attachment?.id === up.id && got.parsed?.attachment?.name === '工具往返.txt'
        && got.parsed?.attachment?.hash === up.hash && got.parsed?.attachment?.byteSize === up.byteSize,
      JSON.stringify(got.parsed)?.slice(0, 140));

    pushToolPart('attachment_read_content');
    const tGrep = await rpc('tools/call', { name: 'attachment_read_content', arguments: { id: up.id, mode: 'grep', query: '本院认为' } });
    const grep = parseTool(tGrep);
    check('E4', 'attachment_read_content grep 模式往返：query 命中行号+预览（documentMap 读取纪律的工具面）',
      !grep.isError && grep.parsed?.mode === 'grep' && (grep.parsed?.matches ?? []).some((m) => m.line === 2 && m.preview.includes('本院认为')),
      JSON.stringify(grep.parsed)?.slice(0, 160));

    pushToolPart('attachment_read_content');
    const tText = await rpc('tools/call', { name: 'attachment_read_content', arguments: { id: up.id, mode: 'text', offset: 1, limit: 2 } });
    const text = parseTool(tText);
    check('E5', 'attachment_read_content text 模式往返：offset/limit 行窗 + truncated 注记（[showing lines 1-2 of N]）',
      !text.isError && text.parsed?.start_line === 1 && text.parsed?.end_line === 2
        && String(text.parsed?.content ?? '').includes('# 条款') && text.parsed?.truncated === true
        && /Use offset=3 to continue/.test(String(text.parsed?.note ?? '')),
      JSON.stringify(text.parsed)?.slice(0, 160));

    pushToolPart('attachment_read_content');
    const tScope = await rpc('tools/call', { name: 'attachment_read_content', arguments: { id: scopedOther.id, mode: 'text' } });
    const scopeMiss = parseTool(tScope);
    check('E6', 'attachment_read_content scope 越权 → isError {code:not_authorized}（字节不出库；模型可具名上报）',
      scopeMiss.isError === true && scopeMiss.parsed?.code === 'not_authorized' && /not authorized/i.test(String(scopeMiss.parsed?.error ?? '')),
      JSON.stringify(scopeMiss.parsed));
  } finally {
    mcp.kill('SIGKILL');
    await new Promise((r) => faceServer.close(r));
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch { /* disposable */ }
  }
}

// ===========================================================================
// F. disabled face (JUSCITE_ATTACHMENTS=off): routes 503 + diagnostics zero + cap off
// ===========================================================================
const rtOff = await spawnRtWithRetry({
  port: 19011,
  extraEnv: { JUSCITE_ATTACHMENTS: 'off', JUSCITE_DELEGATE: 'stub' },
  label: 'attachments-off',
});
try {
  const h = { authorization: `Bearer ${rtOff.token}` };
  const get = (p) => req(rtOff, p, { headers: h });
  const post = (p, body) => req(rtOff, p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body });
  const up = await post('/v1/attachments', { name: 'x.txt', dataBase64: 'aGk=' });
  const fromFile = await post('/v1/attachments/from-file', { name: 'x.txt', sourcePath: 'whatever.txt' });
  const meta = await get('/v1/attachments/att_000000000000000000000000');
  const content = await get('/v1/attachments/att_000000000000000000000000/content');
  const diag = await get('/v1/attachments/diagnostics');
  const info = await get('/v1/runtime/info');
  const cap = info.json?.capabilities?.attachments;
  check('F1', '关面（JUSCITE_ATTACHMENTS=off）：upload/from-file/meta/content → 503 capability_unavailable "attachment store is unavailable"（技术储备原型 store-undefined 分支）',
    up.status === 503 && up.json?.code === 'capability_unavailable'
      && fromFile.status === 503 && meta.status === 503 && content.status === 503
      && /attachment store is unavailable/.test(String(up.json?.message ?? '')),
    `up=${up.status} fromFile=${fromFile.status} meta=${meta.status} content=${content.status}`);
  check('F2', '关面：diagnostics 全零形状 200（技术储备原型口径 enabled:false/rootDir:""）+ capabilities.attachments={status:disabled,enabled:false,available:false}',
    diag.status === 200 && diag.json?.enabled === false && diag.json?.rootDir === ''
      && diag.json?.count === 0 && diag.json?.totalBytes === 0
      && cap?.status === 'disabled' && cap?.enabled === false && cap?.available === false,
    `diag=${JSON.stringify(diag.json)} cap=${JSON.stringify(cap)}`);
} finally {
  cleanupRt(rtOff);
}

process.exit(finish('probe-b6-c4-attachments'));
