#!/usr/bin/env node
/**
 * probe-regress-event-shape - 事件/条目载荷形状契约（防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15「本轮最大缺陷」+ FIX-02/BH-02 增量语义翻转）：
 *   - 判别字段 kind、时间戳 ISO 字符串、字段 camelCase 平铺（无 data 包装）
 *   - delta 携带完整合同 item 对象（id/kind/role/status/createdAt），item.text 为增量
 *     （FIX-02/BH-02：消费链三方——渲染端追加/壳代理拼接/技术储备原型 runtime——均按增量设计）
 *   - 收尾以 delta 形式补发剩余增量（渲染端只认 delta 画气泡；增量拼接==落库全文）
 *   - 心跳 = 完整事件帧（event: heartbeat + seq），非注释行
 *   - events.created_at 库内整型毫秒（线材仍 ISO）
 *   - 线程 REST 响应 camelCase（createdAt 非 created_at）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { join } from 'node:path';
import { spawnRt, waitReady, req, cleanupRt, collectSse, Database, makeChecks, makeRig, sleep } from './rig.mjs';

const { check, finish } = makeChecks();
const PORT = 18926;
const rt = spawnRt({ port: PORT, model: 'probe-model' });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready: ' + rt.stderr.slice(-300));

  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  const snakeAtTop = (obj) => Object.keys(obj).filter((k) => /^[a-z]+_[a-z]+$/.test(k));

  // --- thread REST camelCase ---
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'shape' } });
  check('rest-1', 'POST /v1/threads 响应 camelCase + ISO 时间戳', ISO.test(th.json.createdAt ?? '') && th.json.id?.startsWith('thread_'), JSON.stringify(th.json).slice(0, 120));

  // --- full stub turn over SSE ---
  const turn = await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hello-shape' } });
  const frames = await collectSse(rt, th.json.id, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'turn_completed'), 12000);
  check('sse-1', 'SSE 帧可完整解析（id/event/data 三元组）', frames.length >= 6, `frames=${frames.length}`);

  // every frame: kind + ISO timestamp + camelCase flat fields (no payload wrapper)
  const shapeBad = frames.filter((f) => !f.data || typeof f.data.kind !== 'string' || !ISO.test(f.data.timestamp ?? '') || f.data.payload !== undefined || f.data.created_at !== undefined);
  check('sse-2', '每帧：kind 判别字段 + ISO timestamp + 平铺 camelCase（无 payload 包装/无 snake_case）',
    shapeBad.length === 0, shapeBad.length ? `bad=${JSON.stringify(shapeBad[0]).slice(0, 140)}` : `checked ${frames.length}`);

  // snake_case scan across all frames (any depth, key level)
  const snakes = [];
  const walk = (v, path) => {
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v)) {
        if (/^[a-z]+_[a-z]+$/.test(k)) snakes.push(`${path}.${k}`);
        walk(val, `${path}.${k}`);
      }
    }
  };
  for (const f of frames) walk(f.data, `seq${f.seq}`);
  check('sse-3', '全帧深扫无 snake_case 键（camelCase 契约）', snakes.length === 0, snakes.slice(0, 5).join(','));

  // delta carries a complete contract item object; its text is the INCREMENT
  const deltas = frames.filter((f) => f.kind === 'assistant_text_delta');
  check('delta-1', 'assistant_text_delta ≥2 条且携带完整 item 对象（id/kind/role/status/createdAt）',
    deltas.length >= 2 && deltas.every((d) => d.data.item?.id && d.data.item?.kind === 'assistant_text' && d.data.item?.role === 'assistant' && typeof d.data.item?.status === 'string' && ISO.test(d.data.item?.createdAt ?? '')),
    `deltas=${deltas.length}`);
  const turnDetail = await req(rt, `/v1/threads/${th.json.id}/turns/${turn.json.turnId}`);
  const storedText = String((turnDetail.json.items ?? []).find((i) => i.kind === 'assistant_text')?.text ?? '');
  const deltaTexts = deltas.map((d) => String(d.data.item?.text ?? ''));
  const lens = deltaTexts.map((t) => t.length);
  check('delta-2', 'delta.item.text 为增量语义（每帧非空增量，无空帧/无全文帧）',
    storedText.length > 0 && lens.every((l) => l > 0 && l < storedText.length), `lens=${JSON.stringify(lens)} stored=${storedText.length}ch`);

  // increments must reassemble the persisted full text exactly (closing delta
  // delivers only the remainder - zero loss, zero inflation)
  check('delta-3', '增量拼接与落库全文逐字符全等（收尾补剩余增量，零丢失零膨胀）',
    storedText.length > 0 && deltaTexts.join('') === storedText, `joined=${deltaTexts.join('').length}ch stored=${storedText.length}ch`);

  // event ordering: item_completed comes after the last delta of that item
  const lastDeltaIdx = frames.map((f) => f.kind).lastIndexOf('assistant_text_delta');
  const completedIdx = frames.findIndex((f) => f.kind === 'item_completed');
  check('order-1', 'item_completed 在收尾 delta 之后', completedIdx > lastDeltaIdx && completedIdx > 0, `completedIdx=${completedIdx} lastDeltaIdx=${lastDeltaIdx}`);

  // usage event present (P0 kind set complete on stub path) + BH-11/FIX-11:
  // payload must carry the nested UsageSnapshot (renderer usageFromCore reads
  // event.usage; flat-only shape is silently dropped by the shell) with the
  // flat tokens/cost mirror kept for the /v1/usage aggregate read point
  const usageFrame = frames.find((f) => f.kind === 'usage');
  const u = usageFrame?.data?.usage;
  const uNum = (v) => typeof v === 'number' && Number.isFinite(v);
  check('usage-1', 'usage 事件必发且带嵌套 UsageSnapshot 字段名（promptTokens/completionTokens/totalTokens/turns/costUsd 数、cacheHitRate null 或 [0,1]、totalTokens=prompt+completion）',
    Boolean(usageFrame) && u !== undefined && uNum(u.promptTokens) && uNum(u.completionTokens) && uNum(u.totalTokens) && uNum(u.turns) && uNum(u.costUsd)
      && (u.cacheHitRate === null || (uNum(u.cacheHitRate) && u.cacheHitRate >= 0 && u.cacheHitRate <= 1))
      && u.totalTokens === u.promptTokens + u.completionTokens,
    usageFrame ? `usage=${JSON.stringify(u)}` : `kinds=${[...new Set(frames.map((f) => f.kind))].join(',')}`);
  check('usage-2', 'usage 事件平铺 tokens/cost 镜像保留（/v1/usage 聚合读点不破）',
    Boolean(usageFrame) && usageFrame.data.tokens !== undefined && usageFrame.data.cost !== undefined,
    usageFrame ? `tokens=${JSON.stringify(usageFrame.data.tokens)}` : 'no usage frame');

  // --- heartbeat = full event frame (not a comment) ---
  const hbFrames = await collectSse(rt, th.json.id, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'heartbeat'), 17000);
  const hb = hbFrames.find((f) => f.kind === 'heartbeat');
  check('hb-1', '心跳为完整事件帧（id/event:heartbeat/data JSON）',
    Boolean(hb) && hb.data?.kind === 'heartbeat' && typeof hb.data?.seq === 'number' && hb.data?.threadId === th.json.id,
    hb ? `seq=${hb.seq}` : `no heartbeat in ${hbFrames.length} frames`);

  // --- events.created_at stored as INTEGER millis ---
  const db = new Database(join(rt.dataDir, 'juscite.db'));
  const rows = db.prepare('SELECT created_at FROM events LIMIT 50').all();
  db.close();
  check('db-1', 'events.created_at 库内整型毫秒（线材仍 ISO）',
    rows.length > 0 && rows.every((r) => Number.isInteger(r.created_at) && r.created_at > 1_600_000_000_000), `sample=${rows[0]?.created_at}`);

  // --- tool_call_* frames carry the full item contract object (FIX-22) ---
  // the spawned stub path never fires tools, so drive the REAL OpenCodeDelegate
  // in-process (fake kernel) and push a tool part through message.part.updated
  const rig = await makeRig();
  try {
    rig.turns.startTurn(rig.thread.id, { prompt: 'tool shape' });
    await sleep(150);
    rig.pushEvent('message.part.updated', { part: { id: 'tool1', type: 'tool', tool: 'pkulaw-search', state: { status: 'running', input: { q: 'x' } } } });
    await sleep(60);
    rig.pushEvent('message.part.updated', { part: { id: 'tool1', type: 'tool', tool: 'pkulaw-search', state: { status: 'completed', output: 'ok' } } });
    rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
    await sleep(250);
    const full = rig.store.eventsSince(rig.thread.id, 0);
    const tStart = full.find((e) => e.kind === 'tool_call_started');
    const tFin = full.find((e) => e.kind === 'tool_call_finished');
    check('tool-1', 'tool_call_started/finished 携带完整 item 合同对象（技术储备原型 ItemEvent 要求 item: TurnItem；无 item 渲染端整帧丢弃——FIX-22 死帧修复）',
      Boolean(tStart?.item) && tStart.item.kind === 'tool_call' && tStart.item.callId === 'tool1' && tStart.item.toolName === 'pkulaw-search' && ISO.test(tStart.item.createdAt ?? '')
        && Boolean(tFin?.item) && tFin.item.kind === 'tool_result' && tFin.item.callId === 'tool1' && tFin.item.output === 'ok' && tFin.item.isError === false,
      `started.item=${tStart?.item ? 'ok(tool_call)' : 'MISSING'} finished.item=${tFin?.item ? 'ok(tool_result,output)' : 'MISSING'}`);
  } finally {
    rig.done();
  }
} catch (err) {
  check('case', '探针执行完整', false, String(err).slice(0, 300));
} finally {
  cleanupRt(rt);
}
process.exit(finish('probe-regress-event-shape'));
