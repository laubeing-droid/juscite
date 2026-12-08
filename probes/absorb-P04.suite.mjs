/** P04 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P04。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P04-W51', '系统级小口：托盘常驻未读计数、MCP HTTP 传输体积防护、多栏并答对照视图', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { createServer } = await import('node:http');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { normalizeMcpServer } = await import('../runtime/dist/mcp/config.js');
  const { boundedMcpFetch, DEFAULT_MCP_MAX_RESPONSE_BYTES } = await import('../runtime/dist/mcp/provider.js');

  const rig = await absorbRig({ plugins: ['schedule-links'] });
  let server;
  try {
    // 1. config 去掉 maxResponseBytes 或填非法值后回到默认 undefined (=2MiB)
    const baseCfg = { transport: 'streamable-http', url: 'http://127.0.0.1:9999/mcp' };
    assert.equal(normalizeMcpServer('s0', baseCfg).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s1', { ...baseCfg, maxResponseBytes: 0 }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s2', { ...baseCfg, maxResponseBytes: -1024 }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s3', { ...baseCfg, maxResponseBytes: 12.5 }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s4', { ...baseCfg, maxResponseBytes: '2048' }).maxResponseBytes, undefined);
    assert.equal(normalizeMcpServer('s5', { ...baseCfg, maxResponseBytes: 4096 }).maxResponseBytes, 4096);
    assert.equal(DEFAULT_MCP_MAX_RESPONSE_BYTES, 2 * 1024 * 1024);

    // 2. 本地假 MCP HTTP 服务器 5 场景断言
    let hit429 = 0;
    server = createServer((req, res) => {
      if (req.url === '/ok-1m') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const payload = JSON.stringify({ ok: true, pad: 'a'.repeat(1024 * 1024) });
        res.end(payload);
        return;
      }
      if (req.url === '/too-large-8m') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const chunk = Buffer.alloc(256 * 1024, 0x61);
        let sent = 0;
        const pump = () => {
          while (sent < 32 && !res.destroyed) {
            sent += 1;
            if (!res.write(chunk)) {
              res.once('drain', pump);
              return;
            }
          }
          if (!res.destroyed) res.end();
        };
        pump();
        return;
      }
      if (req.url === '/sse-long-stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        // 3000 events * ~100 bytes > 2.5MiB total, with UTF-8 Chinese + CRLF split across chunks
        const eventBody = 'data: ' + '法'.repeat(28) + '1234567890\r';
        const tail = '\n\r\n';
        for (let i = 0; i < 28000; i++) {
          res.write(eventBody);
          res.write(tail);
        }
        res.end();
        return;
      }
      if (req.url === '/sse-single-3m') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ');
        const chunk = Buffer.alloc(256 * 1024, 0x78);
        for (let i = 0; i < 12; i++) {
          if (res.destroyed) break;
          res.write(chunk);
        }
        if (!res.destroyed) res.end('\n\n');
        return;
      }
      if (req.url === '/rate-limit') {
        hit429 += 1;
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '17' });
        res.end(JSON.stringify({ error: 'rate_limited' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const bFetch = boundedMcpFetch(DEFAULT_MCP_MAX_RESPONSE_BYTES);

    // 2a. 正常 1MiB JSON 通过
    const okRes = await bFetch(`${baseUrl}/ok-1m`);
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);

    // 2b. 8MiB JSON 在读流中超 2MiB 即中断并具名 mcp_response_too_large
    const largeRes = await bFetch(`${baseUrl}/too-large-8m`);
    await assert.rejects(
      () => largeRes.text(),
      (err) => err && (err.code === 'mcp_response_too_large' || String(err.message).includes('mcp_response_too_large'))
    );

    // 2c. 常驻 SSE 流每事件 ~100B 总量 > 2.5MiB 不被误杀，且中文 UTF-8 + CRLF 跨 chunk 准确
    const sseLongRes = await bFetch(`${baseUrl}/sse-long-stream`);
    assert.equal(sseLongRes.status, 200);
    const sseLongText = await sseLongRes.text();
    assert.ok(Buffer.byteLength(sseLongText, 'utf8') > DEFAULT_MCP_MAX_RESPONSE_BYTES);

    // 2d. 单 SSE 事件 3MiB 超 2MiB 中断
    const sseBigRes = await bFetch(`${baseUrl}/sse-single-3m`);
    await assert.rejects(
      () => sseBigRes.text(),
      (err) => err && (err.code === 'mcp_response_too_large' || String(err.message).includes('mcp_response_too_large'))
    );

    // 2e. 429 + Retry-After 保留状态与头，不自动重放
    const rlRes = await bFetch(`${baseUrl}/rate-limit`);
    assert.equal(rlRes.status, 429);
    assert.equal(rlRes.headers.get('retry-after'), '17');
    assert.equal(hit429, 1);

    // 3. 托盘状态模块与多栏并答常量静态/契约核对
    const traySrc = readFileSync(join(process.cwd(), 'shell-source/src/main/tray-status.ts'), 'utf8');
    assert.ok(traySrc.includes('buildTrayTooltip') && traySrc.includes('stopFlash') && traySrc.includes('toggleFlash') && traySrc.includes('syncTrayState') && traySrc.includes('disposeTrayStatus'));
    assert.ok(traySrc.includes("platform !== 'darwin'"));

    const sideActionsSrc = readFileSync(join(process.cwd(), 'shell-source/src/renderer/src/store/chat-store-side-actions.ts'), 'utf8');
    assert.ok(sideActionsSrc.includes('export const MAX_ANSWERS = 5'));
    assert.ok(sideActionsSrc.includes('spawnComparisonPanel'));
    assert.ok(sideActionsSrc.includes('stopComparisonLane'));
    assert.ok(sideActionsSrc.includes('adoptComparisonLane'));

    // 4. 迁移守卫与无 Alembic/PostgreSQL 痕迹核对（schedule-links 插件健康挂载）
    const scheduleSrc = readFileSync(join(process.cwd(), 'plugins/dsh-engine/schedule-links/client/schedule-client-source.js'), 'utf8');
    assert.ok(!/alembic|postgresql/i.test(scheduleSrc));
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rig.close();
  }
});

