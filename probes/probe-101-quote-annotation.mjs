#!/usr/bin/env node
/**
 * probe-101-quote-annotation — #101 票面验收：会话引用批注（zcode 注释功能：
 * 发消息援引历史片段+逐条评注；composer+消息 schema，壳原生）。
 *
 * 票面 DoD：
 *   ①跨会话引用历史片段+批注→发送→模型回复体现对该引用的理解（探针合成断言：
 *     rig 假内核从捕获到的 kernel prompt 确定性回带批注锚，回复面=对「模型实际
 *     收到的引用块+批注」的函数——回复不含锚即断言红）；
 *   ②引用块渲染折叠+溯源（点开见原会话位置）（壳面=vitest quoted-refs 6 用例
 *     +timeline 卡片/溯源锚 W 段源码钉；seq 定位口径同源）；
 *   ③门禁五件套绿+I-1 不动（零新路由——quoted 只扩既有 POST turns body）。
 *
 * 落点列（票面铁律③）被测面：
 *   ①壳 renderer composer：+ 菜单「引用会话消息」入口→QuotePickerDialog（A05
 *     会话列表跨会话检索+消息选片+片段可删改+行内批注）→composer 引用芯片；
 *   ②消息结构：StartTurnRequest.quoted=[{sourceThread,sourceSeq,text,comment}]，
 *     走既有 POST /v1/threads/:id/turns body 扩展（零新路由），TurnManager 门
 *     validateQuotedRefs 校验（越界=具名 400 fail-closed），user_message item
 *     持久 quoted（SQLite payload JSON 单一真源，不立新库）；
 *   ③模型侧：引用块在会话拼装时注入 kernel prompt（withQuotedInjection，与
 *     plan/skill/memory/attachment 同一注入纪律，两 delegate 同链；无引用回合
 *     prompt 逐字节不变=家族规则），零新通道。
 *
 * 段落：
 *   W  静态接线（HEAD 源码读；壳行为面=vitest 兜底）：
 *      runtime validator 闭集/门校验/item 持久/两 delegate 注入链/HTTP body
 *      透传/POST turns 路由注册仍恰 1（I-1 零增长）；
 *      壳 types/发送链/mapper 回读/composer 锚/picker 锚/timeline 卡片+溯源锚/
 *      quoteTrace 面/i18n zh 逐字（引用会话消息·溯源·批注：）+en 对应键。
 *   P  HTTP 全链（HEAD 临时 tsc 构建 spawn，stub delegate 零模型额度）：
 *      跨会话建 A/B 两会话→A 留锚→B 带 quoted 发回合→user_message item
 *      quoted 持久回读+turn wire 面；负向六连（非数组/缺源/序位 0/空片段/
 *      超长文本/超 10 条）全 400 validation_error；同会话自引用；无引用回合
 *      wire 无 quoted 字段（缺席面）。
 *   K  rig 内核拼装面（同 HEAD 构建 in-process，假内核捕获 kernel prompt）：
 *      跨会话 quoted 回合 kernel prompt 含 <quoted_references>+片段+批注+
 *      来源序位且前缀=prompt 原文（注入不换基）；假内核回带批注锚→助手 item
 *      含锚（DoD① 模型回复体现理解·合成面）；无引用回合 kernel prompt ===
 *      原文逐字节（家族规则）；同会话自引用注入。
 *   R  重启持久：HTTP 面 dataDir kill→重 spawn→quoted 回读保持（SQLite 真源）。
 *
 * 口径：HEAD 临时 tsc 构建（零 dist 依赖）；in-process 段前 ensureAbiCompatible
 * Node（better-sqlite3 ABI）；断言绑定退出码（rig.mjs makeChecks）。
 * 运行：node probes/probe-101-quote-annotation.mjs（全绿 exit 0；破线 exit 1）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { makeChecks, runtimeNode, waitReady, cleanupRt, sleep, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const SHELL = join(REPO_ROOT, 'shell-source');
const RT_TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const PORT = 18999;
const TOKEN = 'probe-token-101';

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) W 静态接线（HEAD 源码读）
// ---------------------------------------------------------------------------
console.log('== 1) W static wiring ==');
{
  const validatorSrc = read(join(RT, 'src', 'shared', 'quoted-ref.ts'));
  check('W1-validator-schema', 'quoted schema 正本：QuotedRef{sourceThread,sourceSeq,text,comment}+validateQuotedRefs+上限常量（票面 schema 钉面）',
    validatorSrc.includes('export interface QuotedRef') &&
    validatorSrc.includes('sourceThread: string') && validatorSrc.includes('sourceSeq: number') &&
    validatorSrc.includes('text: string') && validatorSrc.includes('comment?: string') &&
    validatorSrc.includes('export function validateQuotedRefs') &&
    validatorSrc.includes('MAX_QUOTED_REFS = 10') && validatorSrc.includes('MAX_QUOTED_TEXT_CHARS = 4000'),
    `validator=${validatorSrc.length}B`);

  const tmSrc = read(join(RT, 'src', 'delegate', 'turn-manager.ts'));
  check('W2-door-validation', 'TurnManager 门校验：invalid quoted → 具名 400 validation_error（guiPlan 同款纪律，不静默吞）',
    tmSrc.includes('validateQuotedRefs(params.quoted)') &&
    tmSrc.includes("`invalid quoted: ${verdict.issues.join('; ')}`"),
    `door=${tmSrc.includes('validateQuotedRefs(params.quoted)')}`);

  check('W3-item-persist', 'user_message item 持久 quoted（单一真源，SQLite payload JSON，不立新库）',
    tmSrc.includes('...(quoted ? { quoted } : {})'),
    'persist=...(quoted ? { quoted } : {})');

  const ocSrc = read(join(RT, 'src', 'delegate', 'opencode-delegate.ts'));
  const cdSrc = read(join(RT, 'src', 'delegate', 'codex-delegate.ts'));
  check('W4-injection-chain', '会话拼装注入：withQuotedInjection 两 delegate 同链（opencode kernelPrompt 外层+codex turnText 外层）+无引用逐字节不变',
    ocSrc.includes('export function withQuotedInjection') &&
    ocSrc.includes('<quoted_references>') &&
    ocSrc.includes('withQuotedInjection(') && ocSrc.includes('input.quoted') &&
    cdSrc.includes('withQuotedInjection') && cdSrc.includes('steerText ? undefined : input.quoted'),
    `oc=${ocSrc.includes('withQuotedInjection')} cd=${cdSrc.includes('withQuotedInjection')}`);

  const httpSrc = read(join(RT, 'src', 'server', 'http-server.ts'));
  const turnsPostCount = (httpSrc.match(/router\.post\('\/v1\/threads\/:id\/turns'/g) ?? []).length;
  check('W5-i1-zero-new-routes', 'I-1 不动：POST /v1/threads/:id/turns 路由注册仍恰 1 条（quoted 只扩既有 body；权威面=probe-host-route-table）',
    turnsPostCount === 1 && httpSrc.includes('? { quoted: body.quoted } : {}'),
    `postRoutes=${turnsPostCount}`);

  const typesSrc = read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'types.ts'));
  check('W6-shell-types', '壳 schema 面：QuotedRef 类型+RuntimeDisclosureMetadata.quoted+sendUserMessage options.quoted（wire 闭集同构）',
    typesSrc.includes('export type QuotedRef') && typesSrc.includes('quoted?: QuotedRef[]'),
    `types=${typesSrc.includes('export type QuotedRef')}`);

  const contractSrc = read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'juscite-contract.ts'));
  const rtClientSrc = read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'juscite-runtime.ts'));
  check('W7-shell-send', '壳发送链：CoreTurnItemJson.quoted 回读型+provider body.quoted（quote-less 回合缺席）',
    contractSrc.includes('CoreQuotedRefJson') && rtClientSrc.includes('body.quoted = options.quoted'),
    `contract=${contractSrc.includes('CoreQuotedRefJson')} client=${rtClientSrc.includes('body.quoted = options.quoted')}`);

  const mapperSrc = read(join(SHELL, 'src', 'renderer', 'src', 'agent', 'juscite-mapper.ts'));
  check('W8-shell-mapper', '壳回读面：quotedRefsFromItem 防御规范化→meta.quoted（坏形降级缺席，不渲染垃圾）',
    mapperSrc.includes('quotedRefsFromItem') && mapperSrc.includes('if (quoted) meta.quoted = quoted'),
    `mapper=${mapperSrc.includes('quotedRefsFromItem')}`);

  const storeTypesSrc = read(join(SHELL, 'src', 'renderer', 'src', 'store', 'chat-store-types.ts'));
  const threadActionsSrc = read(join(SHELL, 'src', 'renderer', 'src', 'store', 'chat-store-thread-actions.ts'));
  check('W9-shell-store', '壳 store 透传：SendMessageOverrides/QueuedUserMessage.quoted+sendMessage 三落点（queued/乐观块 meta/sendUserMessage）',
    storeTypesSrc.includes('quoted?: QuotedRef[]') &&
    threadActionsSrc.includes('...(quoted?.length ? { quoted } : {})') &&
    (threadActionsSrc.match(/quoted\??\.length \? \{ quoted/g) ?? []).length >= 3,
    `overrides=${storeTypesSrc.includes('quoted?: QuotedRef[]')} passCount=${(threadActionsSrc.match(/quoted\??\.length \? \{ quoted/g) ?? []).length}`);

  const libSrc = read(join(SHELL, 'src', 'renderer', 'src', 'lib', 'quoted-refs.ts'));
  check('W10-seq-caliber', 'seq 口径正本：messageSeqMap/blockIdAtMessageSeq（user/assistant 1-based，选片与溯源同源）+wireQuotedRefs 剥展示字段',
    libSrc.includes('export function messageSeqMap') && libSrc.includes('export function blockIdAtMessageSeq') &&
    libSrc.includes('export function wireQuotedRefs'),
    `lib=${libSrc.includes('messageSeqMap')}`);

  const composerSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'FloatingComposer.tsx'));
  check('W11-composer-anchors', 'composer 引用面：+菜单入口 data-101-quote-menu-item+引用芯片 data-101-quote-chip+canSend 含纯引用',
    composerSrc.includes('data-101-quote-menu-item') && composerSrc.includes('data-101-quote-chip') &&
    composerSrc.includes('quotedRefs.length > 0'),
    `menu=${composerSrc.includes('data-101-quote-menu-item')} chip=${composerSrc.includes('data-101-quote-chip')}`);

  const pickerSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'QuotePickerDialog.tsx'));
  check('W12-picker-anchors', '选片对话框锚：data-101-quote-picker/thread/message/text/comment/add（跨会话检索+片段可删改+行内批注）',
    pickerSrc.includes('data-101-quote-picker') && pickerSrc.includes('data-101-quote-thread') &&
    pickerSrc.includes('data-101-quote-message') && pickerSrc.includes('data-101-quote-text') &&
    pickerSrc.includes('data-101-quote-comment') && pickerSrc.includes('data-101-quote-add'),
    'picker 六锚齐');

  const bubblesSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'message-timeline-bubbles.tsx'));
  check('W13-timeline-cards', '引用卡片+溯源：data-101-quote-cards/toggle/trace+折叠渲染+data-message-anchor 定位锚',
    bubblesSrc.includes('data-101-quote-cards') && bubblesSrc.includes('data-101-quote-card-toggle') &&
    bubblesSrc.includes('data-101-quote-trace') && bubblesSrc.includes('data-message-anchor={block.id}'),
    `cards=${bubblesSrc.includes('data-101-quote-cards')} anchor=${bubblesSrc.includes('data-message-anchor={block.id}')}`);

  const traceSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'use-quote-trace.ts'));
  const tlSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'MessageTimeline.tsx'));
  check('W14-trace-wiring', '溯源接线：quoteTrace store 面+useQuoteTrace 消费（定位 seq→scrollIntoView+flash+2.5s 上限不假定位）',
    traceSrc.includes('blockIdAtMessageSeq') && traceSrc.includes('ds-quote-trace-flash') &&
    tlSrc.includes('useQuoteTrace({'),
    `hook=${traceSrc.length}B tl=${tlSrc.includes('useQuoteTrace')}`);

  const zhLoc = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'zh', 'common.json'));
  const enLoc = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'en', 'common.json'));
  check('W15-i18n-copy', 'i18n zh/en：zh「引用会话消息/溯源/批注：」逐字+picker 键族+en 对应键',
    zhLoc.includes('quoteMenuItem') && zhLoc.includes('引用会话消息') &&
    zhLoc.includes('quoteTrace') && zhLoc.includes('"溯源"') &&
    zhLoc.includes('quoteCommentPrefix') && zhLoc.includes('批注：') &&
    enLoc.includes('quoteMenuItem') && enLoc.includes('Quote session messages') &&
    enLoc.includes('quoteTrace') && enLoc.includes('quoteCommentPrefix'),
    `zh=${zhLoc.includes('引用会话消息')} en=${enLoc.includes('Quote session messages')}`);

  const workbenchSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'Workbench.tsx'));
  check('W16-workbench-wiring', 'Workbench 接线：composerQuotedRefs 态+wireQuotedRefs 剥字段发送+QuotePickerDialog 挂载+send 清空',
    workbenchSrc.includes('composerQuotedRefs') && workbenchSrc.includes('wireQuotedRefs(composerQuotedRefs)') &&
    workbenchSrc.includes('<QuotePickerDialog') && workbenchSrc.includes('clearComposerQuotedRefs'),
    `wb=${workbenchSrc.includes('QuotePickerDialog')}`);
}

// ---------------------------------------------------------------------------
// 2) HEAD runtime 临时 tsc 构建（quoted 门校验+持久+注入=本票 runtime 改动，必须真构建）
// ---------------------------------------------------------------------------
console.log('== 2) fresh tsc build of HEAD runtime ==');
const RT_BUILD = join(RT, `.probe-build-101-rt-${process.pid}`);
{
  const r = existsSync(RT_TSC)
    ? spawnSync(process.execPath, [RT_TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', RT_BUILD], { cwd: RT, encoding: 'utf8', timeout: 300000 })
    : { status: 1, stderr: 'runtime tsc missing' };
  if (!check('B1-build-fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', r.status === 0, String(r.stderr || '').slice(0, 400))) {
    try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
    process.exit(finish('probe-101-quote-annotation'));
  }
}
process.on('exit', () => {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
});

// ---------------------------------------------------------------------------
// 3) P HTTP 全链（HEAD 构建 spawn，stub delegate）
// ---------------------------------------------------------------------------
console.log('== 3) P full chain over HTTP (stub delegate) ==');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-101-rt-'));
const spawnRt101 = () => {
  const child = spawn(runtimeNode(), [join(RT_BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(PORT), '--data-dir', dataDir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const handle = { child, dataDir, base: `http://127.0.0.1:${PORT}`, token: TOKEN, stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    handle.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) handle.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (handle.stderr += String(d)));
  child.on('exit', () => (handle.dead = true));
  return handle;
};

const req = async (path, { method = 'GET', body } = {}) => {
  const headers = { accept: 'application/json', authorization: `Bearer ${TOKEN}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
};

const waitTurnDone = async (tid, turnId, ms = 20000) => {
  const t0 = Date.now();
  for (;;) {
    const r = await req(`/v1/threads/${tid}/turns/${turnId}`);
    if (r.json?.status && r.json.status !== 'running' && r.json.status !== 'queued') return r.json.status;
    if (Date.now() - t0 > ms) return `timeout:${r.json?.status}`;
    await sleep(150);
  }
};

const itemsOfThread = (detail) => (detail.json?.turns ?? []).flatMap((t) => t.items ?? []);
// seq 口径与壳 lib/quoted-refs.ts 同源：user/assistant 消息 1-based；取锚文本所在序位
const seqOfAnchor = (detail, anchorText) => {
  let seq = 0;
  for (const item of itemsOfThread(detail)) {
    if (item.kind !== 'user_message' && item.kind !== 'assistant_text') continue;
    seq += 1;
    if (item.kind === 'user_message' && item.text === anchorText) return seq;
  }
  return seq;
};

const FRAGMENT_A = '（2026）沪01民初101号判决主文：被告应于判决生效之日起十日内支付货款';
const ANNOTATION = '这一句判决主文的金额基数要再核对';
const QUESTION_B = '结合我标注的那条引用，说明这笔货款的起算口径。';

let rt = spawnRt101();
let threadA = null;
let threadB = null;
try {
  const ready = await waitReady(rt, 90000);
  if (!check('P1-runtime-ready', 'HEAD runtime 起服就绪（JUSCITE_READY，stub delegate）', Boolean(ready), rt.stderr.slice(-200))) {
    cleanupRt(rt);
    process.exit(finish('probe-101-quote-annotation'));
  }

  // 会话 A：历史锚消息（跨会话引用的源）
  const createdA = await req('/v1/threads', { method: 'POST', body: { title: '引用源会话A' } });
  threadA = createdA.json?.id ?? null;
  const turnA = await req(`/v1/threads/${threadA}/turns`, { method: 'POST', body: { prompt: FRAGMENT_A } });
  const doneA = await waitTurnDone(threadA, turnA.json?.turnId);
  check('P2-source-thread', '源会话 A 留锚完成（stub 回合）', createdA.status === 200 && doneA === 'completed', `${createdA.status} ${doneA}`);

  const detailA = await req(`/v1/threads/${threadA}`);
  const seqA = seqOfAnchor(detailA, FRAGMENT_A);
  check('P3-source-seq', '源序位计算：锚消息 user/assistant 序位=1（stub 回复排第 2，seq 口径=时间线 1-based）', seqA === 1, `seq=${seqA}`);

  // 跨会话引用：会话 B 引用 A 的第 1 条+批注
  const createdB = await req('/v1/threads', { method: 'POST', body: { title: '引用批注会话B' } });
  threadB = createdB.json?.id ?? null;
  const turnB = await req(`/v1/threads/${threadB}/turns`, {
    method: 'POST',
    body: {
      prompt: QUESTION_B,
      quoted: [{ sourceThread: threadA, sourceSeq: seqA, text: FRAGMENT_A, comment: ANNOTATION }],
    },
  });
  check('P4-quoted-turn-accepted', '跨会话引用回合受理（POST turns body.quoted → 202/200，零新路由）',
    turnB.status === 200 || turnB.status === 202, `${turnB.status} ${turnB.text.slice(0, 120)}`);
  const doneB = await waitTurnDone(threadB, turnB.json?.turnId);
  check('P5-quoted-turn-done', '引用回合完成（stub 回合）', doneB === 'completed', String(doneB));

  const detailB = await req(`/v1/threads/${threadB}`);
  const userItemB = itemsOfThread(detailB).find((item) => item.kind === 'user_message');
  check('P6-item-persist', 'DoD② schema 持久：user_message item.quoted 回读={sourceThread,sourceSeq,text,comment} 逐字段（SQLite 真源）',
    Array.isArray(userItemB?.quoted) && userItemB.quoted.length === 1 &&
    userItemB.quoted[0]?.sourceThread === threadA && userItemB.quoted[0]?.sourceSeq === seqA &&
    userItemB.quoted[0]?.text === FRAGMENT_A && userItemB.quoted[0]?.comment === ANNOTATION,
    JSON.stringify(userItemB?.quoted ?? null).slice(0, 160));

  const turnWire = await req(`/v1/threads/${threadB}/turns/${turnB.json?.turnId}`);
  const wireUser = (turnWire.json?.items ?? []).find((item) => item.kind === 'user_message');
  check('P7-wire-echo', 'turn wire 面回带 quoted（GET /v1/threads/:id/turns/:turnId 与 item 同源）',
    turnWire.status === 200 && wireUser?.quoted?.[0]?.comment === ANNOTATION,
    `wire=${Boolean(wireUser?.quoted)}`);

  // 负向六连：门校验 fail-closed（具名 400，不静默吞）
  const badCases = [
    ['P8-not-array', 'quoted 非数组', { prompt: 'x', quoted: 'nope' }],
    ['P9-missing-source', '条目缺 sourceThread', { prompt: 'x', quoted: [{ sourceSeq: 1, text: 't' }] }],
    ['P10-bad-seq', 'sourceSeq=0', { prompt: 'x', quoted: [{ sourceThread: threadA, sourceSeq: 0, text: 't' }] }],
    ['P11-empty-text', '空片段', { prompt: 'x', quoted: [{ sourceThread: threadA, sourceSeq: 1, text: '   ' }] }],
    ['P12-overlong-text', '片段超 4000 字', { prompt: 'x', quoted: [{ sourceThread: threadA, sourceSeq: 1, text: '长'.repeat(4001) }] }],
    ['P13-too-many', '超过 10 条', { prompt: 'x', quoted: Array.from({ length: 11 }, () => ({ sourceThread: threadA, sourceSeq: 1, text: 't' })) }],
  ];
  for (const [id, desc, body] of badCases) {
    const r = await req(`/v1/threads/${threadB}/turns`, { method: 'POST', body });
    check(id, `负向：${desc} → 400 validation_error（门校验 fail-closed）`,
      r.status === 400 && r.json?.code === 'validation_error', `${r.status} ${JSON.stringify(r.json).slice(0, 100)}`);
  }

  // 同会话自引用：A 的第 2 回合引用自己的第 1 条（本会话引用面）
  const turnSelf = await req(`/v1/threads/${threadA}/turns`, {
    method: 'POST',
    body: { prompt: '再看我标注的这条', quoted: [{ sourceThread: threadA, sourceSeq: 1, text: FRAGMENT_A, comment: '同会话批注' }] },
  });
  await waitTurnDone(threadA, turnSelf.json?.turnId);
  const detailA2 = await req(`/v1/threads/${threadA}`);
  const selfItems = itemsOfThread(detailA2).filter((item) => item.kind === 'user_message');
  const selfItem = selfItems.at(-1);
  check('P14-same-session-quote', '同会话自引用：user_message item.quoted 持久（sourceThread=A）',
    selfItem?.quoted?.[0]?.sourceThread === threadA && selfItem?.quoted?.[0]?.comment === '同会话批注',
    JSON.stringify(selfItem?.quoted ?? null).slice(0, 120));

  // 无引用回合：wire 无 quoted 字段（缺席面——schema 扩展不污染普通消息）
  const turnPlain = await req(`/v1/threads/${threadB}/turns`, { method: 'POST', body: { prompt: '普通消息无引用' } });
  await waitTurnDone(threadB, turnPlain.json?.turnId);
  const detailB2 = await req(`/v1/threads/${threadB}`);
  const plainItem = itemsOfThread(detailB2).filter((item) => item.kind === 'user_message').at(-1);
  check('P15-plain-absent', '无引用回合：user_message 无 quoted 字段（普通消息 wire 逐字节不污染）',
    plainItem && !('quoted' in plainItem), `hasQuoted=${plainItem ? 'quoted' in plainItem : 'missing'}`);
} finally {
  // 只 kill 不清 dataDir（R 段持久断言要用同一 dataDir；probe-98 同款纪律）；
  // 最终清理在 R 段 finally 的 cleanupRt（temp 目录一次性）。
  try { rt.child.kill('SIGKILL'); } catch { /* already gone */ }
  await sleep(600);
}

// ---------------------------------------------------------------------------
// 4) K rig 内核拼装面（同 HEAD 构建 in-process，假内核捕获 kernel prompt）
// ---------------------------------------------------------------------------
console.log('== 4) K kernel assembly rig ==');
{
  const imp = (rel) => import(pathToFileURL(join(RT_BUILD, rel)).href);
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');

  const rigDir = mkdtempSync(join(tmpdir(), 'juscite-101-rig-'));
  const store = openStore(rigDir);
  const bus = new EventBus(store);

  const kernelPrompts = [];
  let kernelHandler = null;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => { kernelHandler = h; return () => { kernelHandler = null; }; },
    sessionCreate: async () => `ses_101_${kernelPrompts.length + 1}`,
    sessionPromptAsync: async (sessionId, text) => {
      kernelPrompts.push({ sessionId, text });
      const n = kernelPrompts.length;
      // 回复=f(内核实际收到的 prompt)：从捕获文本确定性提取批注锚+来源序位回带
      // （DoD① 合成面：回复不含锚=引用块没到达会话拼装，断言红）。
      const comment = text.match(/批注: (.*)/)?.[1] ?? '';
      const src = text.match(/来源会话 (\S+) · 第(\d+)条/);
      const reply = comment
        ? `已收到引用批注「${comment}」${src ? `（来自会话 ${src[1]} 第${src[2]}条）` : ''}——结合引用内容作答。`
        : '未收到批注（探针失败面）';
      kernelHandler?.({ type: 'message.part.updated', properties: { part: { id: `part_101_${n}`, type: 'text', text: reply, time: { end: 1 } } } });
      kernelHandler?.({ type: 'message.updated', properties: { info: { role: 'assistant', id: `msg_101_${n}`, finish: 'stop', providerID: 'fake', modelID: 'fake', tokens: { input: 1, output: 1 }, cost: 0 } } });
      kernelHandler?.({ type: 'session.idle', properties: { sessionID: sessionId } });
    },
    sessionAbort: async () => {},
    toolIds: async () => ['bash', 'read'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, {}, store);
  const turns = new TurnManager(store, bus, delegate, 'auto');

  const waitDone = async (turnId, ms = 10000) => {
    const t0 = Date.now();
    for (;;) {
      const t = store.getTurn(turnId);
      if (t && t.status !== 'running' && t.status !== 'queued') return t.status;
      if (Date.now() - t0 > ms) return `timeout:${t?.status}`;
      await sleep(60);
    }
  };
  const messageItemsOf = (threadId) =>
    store.listItemsOfThread(threadId).filter((i) => i.kind === 'user_message' || i.kind === 'assistant_text');

  const rigA = store.createThread({ id: 'thread_101_a', title: 'rig源会话', status: 'idle', mode: 'agent' });
  const rigB = store.createThread({ id: 'thread_101_b', title: 'rig引用会话', status: 'idle', mode: 'agent' });

  const t1 = turns.startTurn(rigA.id, { prompt: FRAGMENT_A });
  check('K1-rig-source-done', 'rig 源回合完成（假内核）', (await waitDone(t1.turnId)) === 'completed');
  const seqRigA = messageItemsOf(rigA.id).filter((i) => i.kind === 'user_message' && i.text === FRAGMENT_A).length === 1
    ? messageItemsOf(rigA.id).findIndex((i) => i.kind === 'user_message' && i.text === FRAGMENT_A) + 1
    : -1;
  check('K2-rig-seq', 'rig 源序位=1（user_message 锚位；stub 假内核回复排其后）', seqRigA === 1, `seq=${seqRigA} messages=${messageItemsOf(rigA.id).length}`);

  // 跨会话引用回合（DoD① 全链）
  const t2 = turns.startTurn(rigB.id, {
    prompt: QUESTION_B,
    quoted: [{ sourceThread: rigA.id, sourceSeq: seqRigA, text: FRAGMENT_A, comment: ANNOTATION }],
  });
  check('K3-rig-quoted-done', 'rig 引用回合完成', (await waitDone(t2.turnId)) === 'completed');

  const kp = kernelPrompts.find((p) => p.text.startsWith(QUESTION_B));
  check('K4-kernel-prompt-injection', 'DoD③ 会话拼装注入：kernel prompt 含 <quoted_references>+片段+批注+来源序位（模型收到=引用块+批注）',
    typeof kp?.text === 'string' &&
    kp.text.includes('<quoted_references>') && kp.text.includes(FRAGMENT_A) &&
    kp.text.includes(`批注: ${ANNOTATION}`) && kp.text.includes(`来源会话 ${rigA.id} · 第${seqRigA}条`),
    `len=${kp?.text?.length}`);
  check('K5-prompt-prefix-kept', '注入不换基：kernel prompt 以原始 prompt 原文为前缀（引用块只追加）',
    typeof kp?.text === 'string' && kp.text.startsWith(QUESTION_B) &&
    kp.text.indexOf(QUESTION_B) < kp.text.indexOf('<quoted_references>'),
    `prefix=${kp?.text?.startsWith(QUESTION_B)}`);

  const rigUserItem = store.listItemsOfThread(rigB.id).find((i) => i.kind === 'user_message');
  const replyItem = store.listItemsOfThread(rigB.id).find((i) => i.kind === 'assistant_text');
  check('K6-reply-reflects-quote', 'DoD① 模型回复体现对该引用的理解：助手回带批注锚+来源序位锚（回复=f(内核收到的引用块+批注)）',
    typeof replyItem?.text === 'string' &&
    replyItem.text.includes(ANNOTATION) && replyItem.text.includes(rigA.id) && replyItem.text.includes(`第${seqRigA}条`),
    JSON.stringify(replyItem?.text ?? '').slice(0, 140));
  check('K7-rig-item-persist', 'rig 面持久同源：user_message item.quoted 逐字段（与 HTTP 面同一持久语义）',
    rigUserItem?.quoted?.[0]?.sourceThread === rigA.id && rigUserItem?.quoted?.[0]?.comment === ANNOTATION,
    `quoted=${Boolean(rigUserItem?.quoted)}`);

  // 无引用回合：kernel prompt 逐字节=原文（家族规则）
  const t3 = turns.startTurn(rigB.id, { prompt: '普通 rig 问题' });
  await waitDone(t3.turnId);
  const kpPlain = kernelPrompts.find((p) => p.text === '普通 rig 问题');
  check('K8-quote-less-byte-identical', '无引用回合 kernel prompt === 原文（逐字节，注入缺席面）',
    kpPlain?.text === '普通 rig 问题', `identical=${kpPlain?.text === '普通 rig 问题'}`);

  // 同会话自引用注入
  const t4 = turns.startTurn(rigA.id, {
    prompt: '再看这条',
    quoted: [{ sourceThread: rigA.id, sourceSeq: 1, text: FRAGMENT_A, comment: '同会话 rig 批注' }],
  });
  await waitDone(t4.turnId);
  const kpSelf = kernelPrompts.find((p) => p.text.startsWith('再看这条'));
  check('K9-same-session-injection', '同会话自引用注入：kernel prompt 含片段+批注（本会话引用同链）',
    typeof kpSelf?.text === 'string' && kpSelf.text.includes(FRAGMENT_A) && kpSelf.text.includes('同会话 rig 批注'),
    `hasBlock=${kpSelf?.text?.includes('<quoted_references>')}`);

  try { rmSync(rigDir, { recursive: true, force: true }); } catch {}
}

// ---------------------------------------------------------------------------
// 5) R 重启持久（HTTP 面 dataDir：kill→重 spawn→quoted 回读保持）
// ---------------------------------------------------------------------------
console.log('== 5) R restart persistence ==');
rt = spawnRt101();
try {
  const ready = await waitReady(rt, 90000);
  if (check('R1-restart-ready', '同 dataDir 重 spawn 就绪', Boolean(ready), rt.stderr.slice(-160))) {
    const detailB = await req(`/v1/threads/${threadB}`);
    const userItemB = itemsOfThread(detailB).find((item) => item.kind === 'user_message');
    check('R2-quoted-persisted', '重启持久：quoted 回读保持（sourceThread/sourceSeq/text/comment 不漂移）',
      userItemB?.quoted?.[0]?.sourceThread === threadA && userItemB?.quoted?.[0]?.comment === ANNOTATION &&
      userItemB?.quoted?.[0]?.text === FRAGMENT_A,
      JSON.stringify(userItemB?.quoted ?? null).slice(0, 140));
    const detailA = await req(`/v1/threads/${threadA}`);
    const selfItems = itemsOfThread(detailA).filter((item) => item.kind === 'user_message');
    check('R3-self-quote-persisted', '重启持久：同会话自引用 quoted 同保持',
      selfItems.at(-1)?.quoted?.[0]?.comment === '同会话批注',
      JSON.stringify(selfItems.at(-1)?.quoted ?? null).slice(0, 120));
  }
} finally {
  cleanupRt(rt);
}

process.exit(finish('probe-101-quote-annotation'));
