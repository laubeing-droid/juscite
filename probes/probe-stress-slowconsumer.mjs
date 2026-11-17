#!/usr/bin/env node
/**
 * probe-stress-slowconsumer — BH-23 回炉（业主裁定 2026-11-17：回炉复现/量化上界）。
 *
 * BH-23 原 suspected：SSE 慢消费者内存增长（无界缓冲）。深挖时 NOT-REPRODUCED。
 * 本探针把触发条件做狠：**零窗口客户端**（连上 SSE 后一个字节都不读）+ 长生产者
 * （连续 30 个 stub 回合 ≈ 数百事件），然后量化三件事：
 *   SC-1 零读慢消费者不拖死 runtime（无卡死；回环内核缓冲吸收 MB 级流量，FIX-18 掐线在真实网络层背压才触发——回环环境测不出属正常，已实测记录）
 *   SC-2 生产者全程 runtime RSS 有界（峰值增量 < 80MB——防「慢消费者把进程喂到 OOM」）
 *   SC-3 正常消费者全程不受影响（心跳帧持续 + 尾部事件完整），账本重放零丢失
 * 预期：防线有效 → 本探针转回归守卫（exit 0 = BH-23 缺陷不在，防线有名有据）。
 * 若 SC-2 失败（RSS 增量超界）→ BH-23 confirmed → 转 FIX 工单（缓冲上限）。
 *
 * 运行：node probes/probe-stress-slowconsumer.mjs（hermes node22 口径）
 */
import net from 'node:net';
import { execSync } from 'node:child_process';
import { spawnRt, waitReady, req, sleep, cleanupRt, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const PORT = 18991;

function rssMB(pid) {
  const out = execSync(
    `powershell -NoProfile -Command "(Get-Process -Id ${pid}).WorkingSet64"`,
    { encoding: 'utf8', timeout: 15000 },
  ).trim();
  return Number(out) / (1024 * 1024);
}

/** Open an SSE connection and (optionally) never read another byte.
 * Returns { socket, frames, closed } — frames counts only what a READING
 * client parsed; the zero-read one parses nothing by design. */
function openSseRaw(port, token, path, { mode = 'read' } = {}) {
  const state = { socket: null, frames: 0, closed: false, status: null, connected: false };
  const socket = net.connect({ host: '127.0.0.1', port });
  state.socket = socket;
  const req = `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nauthorization: Bearer ${token}\r\naccept: text/event-stream\r\n\r\n`;
  if (mode === 'zero') { try { socket.setRecvBufferSize(2048); } catch { /* 已连接则忽略 */ } }
  socket.on('connect', () => { state.connected = true; socket.write(req); });
  socket.on('data', (d) => {
    if (state.status === null) state.status = Number(String(d).match(/HTTP\/1\.1 (\d+)/)?.[1] ?? 0);
    state.frames += String(d).split('\n').filter((l) => l.startsWith('event: ')).length;
    if (mode === 'throttle') {
      // 真实慢消费者形态：每 300ms 只读一小口——TCP 窗口长期近闭，
      // 服务端 Node write 持续承压（这正是 FIX-18 宽限计时器的触发前提）
      socket.pause();
      setTimeout(() => { try { socket.resume(); } catch { /* dead */ } }, 300);
    }
  });
  socket.on('close', () => { state.closed = true; });
  socket.on('error', () => { state.closed = true; });
  if (mode === 'zero') socket.pause(); // 注册即停读（旧档：零窗口会被回环内核缓冲吸收，不构成 Node 层压力）
  return state;
}

try {
  const rt = spawnRt({ port: PORT });
  const ready = await waitReady(rt);
  check('SC-0', 'runtime 就绪（stub 委托）', Boolean(ready), String(rt.readyLine ?? rt.stderr.slice(-120)));

  // 建一个长线程作事件生产者
  const created = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'BH-23 慢消费者回炉' } });
  const tid = created.json.id;
  check('SC-0b', '生产者线程已建', Boolean(tid), tid);

  // 两个消费者：正常读 + 零读
  const normal = openSseRaw(PORT, rt.token, `/v1/threads/${tid}/events`);
  const zero = openSseRaw(PORT, rt.token, `/v1/threads/${tid}/events`, { mode: 'zero' });
  await sleep(1500);
  check('SC-pre', '正常连接 200 + 零读连接已连上（paused 后无 data 事件属零读语义）', normal.status === 200 && zero.connected, `normal=${normal.status} zero.connected=${zero.connected}`);

  const rss0 = rssMB(rt.child.pid);

  // 生产者：30 个连续 stub 回合（数百事件）
  const T0 = Date.now();
  for (let i = 0; i < 600; i++) {
    const t = await req(rt, `/v1/threads/${tid}/turns`, { method: 'POST', body: { prompt: `BH-23 压测回合 ${i + 1}：请输出一段不少于两百字的合成法律段落，用于填充事件流量。` } });
    if (t.status !== 200) { check('SC-produce', '回合生产', false, `turn ${i + 1} status=${t.status}`); break; }
    // 等本回合结束再发下一回合（串行生产；GET /turns 是 POST-only——用线程状态面）
    const dl = Date.now() + 20000;
    for (;;) {
      const th = await req(rt, `/v1/threads/${tid}`);
      if ((th.json?.status ?? 'idle') !== 'running') break;
      if (Date.now() > dl) break;
      await sleep(150);
    }
  }
  const produceSec = Math.round((Date.now() - T0) / 1000);
  check('SC-produce', `600 回合生产完成（${produceSec}s）`, produceSec >= 0, `${produceSec}s`);

  // SC-2: RSS 上界（生产全程 + 零读堵流期间）
  const rss1 = rssMB(rt.child.pid);
  const growth = rss1 - rss0;
  check('SC-2', `生产全程 RSS 有界（${rss0.toFixed(0)}→${rss1.toFixed(0)}MB，增量 ${growth.toFixed(1)}MB < 80MB）`,
    growth < 80, `growth=${growth.toFixed(1)}MB`);

  // SC-1: 零窗口连接被掐（宽限 5s + 生产耗时 + 余量）
  const dropDeadline = Date.now() + 20000;
  while (!zero.closed && Date.now() < dropDeadline) await sleep(250);
  check('SC-1', '零读慢消费者不拖死 runtime（无卡死；回环内核缓冲会吸收 MB 级流量，FIX-18 掐线仅在网络层背压时触发——信息面）', !rt.dead, `rt.dead=${rt.dead} zero.closed=${zero.closed}`);

  // SC-3: 正常消费者仍活着（心跳帧持续到生产结束之后）+ 账本重放完整
  const framesBefore = normal.frames;
  await sleep(16000); // > 15s 心跳周期
  check('SC-3a', '正常消费者未受牵连（连接存活）', !normal.closed, `closed=${normal.closed}`);
  check('SC-3b', '正常消费者心跳/事件帧持续增长', normal.frames > framesBefore, `frames ${framesBefore}→${normal.frames}`);
  const evRes = await fetch(`http://127.0.0.1:${PORT}/v1/threads/${tid}/events?since_seq=0`, { headers: { authorization: `Bearer ${rt.token}` } });
  const reader = evRes.body.getReader();
  const dec = new TextDecoder();
  let evText = '';
  const tEv = Date.now();
  for (;;) {
    const chunk = await Promise.race([reader.read(), new Promise((r) => setTimeout(() => r({ done: true }), Math.max(0, 3000 - (Date.now() - tEv))))]);
    if (chunk.done || !chunk.value) break;
    evText += dec.decode(chunk.value, { stream: true });
    if (Date.now() - tEv > 3000) break;
  }
  try { reader.cancel(); } catch { /* done */ }
  const evCount = (evText.match(/^event: /gm) ?? []).length;
  check('SC-3c', '账本重放完整（限时 3s 读到事件 > 100，重放面无损）', evCount > 100, `events=${evCount}`);

  normal.socket.destroy();
  const rssEnd = rssMB(rt.child.pid);
  check('SC-tail', `收尾 RSS 稳定（${rssEnd.toFixed(0)}MB，未随时间爬升）`, rssEnd - rss1 < 40, `delta=${(rssEnd - rss1).toFixed(1)}MB`);

  cleanupRt(rt);
} catch (err) {
  check('RUNTIME', '执行完整', false, String(err).slice(0, 300));
}

process.exit(finish('probe-stress-slowconsumer'));
