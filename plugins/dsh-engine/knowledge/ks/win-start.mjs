/**
 * KS Windows 直启垫片（#121 批2 vendor 件，唯一具名偏差·零上游源改动）。
 *
 * 上游 dist/server.mjs 的自动启动判定 `import.meta.url === \`file://${process.argv[1]}\``
 * 在 Windows 永不成立（import.meta.url=`file:///D:/…`，argv[1]=`D:\…` →
 * `file://D:\…`）——`node ks/dist/server.mjs` 直启即静默退出（不 bind 端口，
 * 2026-11-24 批2 烟测实证；上游 dev 走 tsx/POSIX、部署走 Docker，Windows 直启
 * 面在上游无消费者）。本垫片=桌面单机形态的直启入口（插件托管子进程 spawn 点）：
 * 显式 `createApp()` + `@hono/node-server serve()`，telemetry 初始化、SIGTERM/SIGINT
 * 优雅退役与上游 startServer 同语义。其余全部走上游构建产物，配置同上游
 * （KNOWLEDGE_DATA_DIR/KNOWLEDGE_DB_PATH/PORT/LLM_MODE 等 env）。
 *
 * 批3 增垫片自有行两处（ks-host.mjs 生命周期握手/收紧面，仍零上游源改动）：
 *   1. `KS_READY_FILE`：serve 回调内把**实际绑定端口**写该文件（PORT=0 临时端口
 *      态插件无从得知绑定值；文件握手比 stdout 解析确定性）。父进程退役即删。
 *   2. `hostname: '127.0.0.1'`：只绑回环（KS 无鉴权面 KNOWLEDGE_SERVICE_KEY 缺省空；
 *      消费者=本插件回环 fetch，不暴露非回环）。
 */
import { writeFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import "./outbound-gate.mjs";

const startupPhase = phase => {
  // Best-effort metadata; the existing disconnect handler owns shutdown.
  if (process.connected) process.send({ type: 'juscite-knowledge-phase', phase, at: Date.now(), pid: process.pid }, () => {});
};
startupPhase('import-before');
const { createApp } = await import("./dist/server.mjs");
startupPhase('import-after');

const { app, config, knowledgeTelemetry } = createApp();
startupPhase('create-app-after');
await knowledgeTelemetry.initialize();
startupPhase('telemetry-after');

console.log(`[win-start] knowledge service on port ${config.port} (data: ${config.dataDir})`);
const server = serve({ fetch: app.fetch, port: config.port, hostname: "127.0.0.1" }, (info) => {
  startupPhase('listen');
  console.log(`[win-start] listening on http://127.0.0.1:${info.port}`);
  const readyFile = process.env.KS_READY_FILE;
  if (readyFile) {
    try { writeFileSync(readyFile, String(info.port), "utf8"); } catch (err) {
      console.error(`[win-start] cannot write ready file ${readyFile}:`, err);
    }
  }
});

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[win-start] shutting down");
  await knowledgeTelemetry.shutdown();
  server.closeAllConnections();
  server.close(() => process.exit(0));
};
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
if (typeof process.send === 'function') {
  process.once('disconnect', () => void shutdown());
  if (!process.connected) void shutdown();
}
