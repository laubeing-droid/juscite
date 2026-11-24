/**
 * KS Windows 直启垫片（#121 批2 vendor 件，唯一具名偏差·零上游源改动）。
 *
 * 上游 dist/server.mjs 的自动启动判定 `import.meta.url === \`file://${process.argv[1]}\``
 * 在 Windows 永不成立（import.meta.url=`file:///D:/…`，argv[1]=`D:\…` →
 * `file://D:\…`）——`node ks/dist/server.mjs` 直启即静默退出（不 bind 端口，
 * 2026-11-24 批2 烟测实证；上游 dev 走 tsx/POSIX、部署走 Docker，Windows 直启
 * 面在上游无消费者）。本垫片=桌面单机形态的直启入口（插件托管子进程 spawn 点，
 * 批3 接线）：显式 `createApp()` + `@hono/node-server serve()`，telemetry 初始化、
 * SIGTERM/SIGINT 优雅退役与上游 startServer 同语义。其余全部走上游构建产物，
 * 配置同上游（KNOWLEDGE_DATA_DIR/KNOWLEDGE_DB_PATH/PORT/LLM_MODE 等 env）。
 */
import { serve } from "@hono/node-server";

const { createApp } = await import("./dist/server.mjs");

const { app, config, knowledgeTelemetry } = createApp();
await knowledgeTelemetry.initialize();

console.log(`[win-start] knowledge service on port ${config.port} (data: ${config.dataDir})`);
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`[win-start] listening on http://127.0.0.1:${info.port}`);
});

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("[win-start] shutting down");
  await knowledgeTelemetry.shutdown();
  server.close(() => process.exit(0));
};
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
