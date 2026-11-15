"use strict";
const clawScheduleMcpServer = require("./chunks/claw-schedule-mcp-server-jw9cX8SV.cjs");
require("@modelcontextprotocol/sdk/server/mcp.js");
require("@modelcontextprotocol/sdk/server/stdio.js");
require("zod");
void clawScheduleMcpServer.runClawScheduleMcpServerFromArgv(process.argv).then((handled) => {
  if (handled) return;
  console.error("[claw-schedule-mcp] missing --gui-schedule-mcp-server launch flag");
  process.exit(1);
}).catch((error) => {
  console.error("[claw-schedule-mcp] server failed:", error);
  process.exit(1);
});
