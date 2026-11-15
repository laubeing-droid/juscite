"use strict";
const mcp_js = require("@modelcontextprotocol/sdk/server/mcp.js");
const stdio_js = require("@modelcontextprotocol/sdk/server/stdio.js");
const zod = require("zod");
function parseArgValue(argv, flag) {
  const index = argv.indexOf(flag);
  if (index < 0) return "";
  return argv[index + 1] ?? "";
}
function parseLaunchOptions(argv) {
  if (!argv.includes("--gui-schedule-mcp-server") && !argv.includes("--claw-schedule-mcp-server")) return null;
  const baseUrl = parseArgValue(argv, "--base-url").trim() || "http://127.0.0.1:8787";
  const secret = parseArgValue(argv, "--secret").trim();
  return { baseUrl, secret };
}
async function postJson(options, path, body) {
  const headers = { "Content-Type": "application/json" };
  if (options.secret) {
    headers.Authorization = `Bearer ${options.secret}`;
  }
  const response = await fetch(`${options.baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15e3)
  });
  const text = await response.text();
  let parsed = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { message: text.trim() || `HTTP ${response.status}` };
  }
  if (!response.ok) {
    const message = typeof parsed.message === "string" && parsed.message.trim() || typeof parsed.error === "string" && parsed.error.trim() || `HTTP ${response.status}`;
    throw new Error(message);
  }
  return parsed;
}
function textResult(text, structuredContent) {
  return {
    content: [{ type: "text", text }],
    ...structuredContent ? { structuredContent } : {}
  };
}
function errorResult(message) {
  return {
    content: [{ type: "text", text: message }],
    isError: true
  };
}
async function runClawScheduleMcpServerFromArgv(argv) {
  const options = parseLaunchOptions(argv);
  if (!options) return false;
  const server = new mcp_js.McpServer(
    { name: "juscite-schedule", version: "0.1.0" },
    { capabilities: { logging: {} } }
  );
  const registerListTool = (name) => {
    server.registerTool(name, {
      description: name.startsWith("claw_") ? "Legacy alias. List scheduled tasks managed by the currently running juscite app." : "List scheduled tasks managed by the currently running juscite app."
    }, async () => {
      try {
        const result = await postJson(options, "/schedule/internal/list", {});
        const tasks = Array.isArray(result.tasks) ? result.tasks : [];
        return textResult(
          tasks.length ? `Found ${tasks.length} scheduled task(s).` : "No scheduled tasks are configured.",
          { tasks }
        );
      } catch (error) {
        return errorResult(`Failed to list scheduled tasks: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  registerListTool("claw_schedule_list");
  registerListTool("juscite_schedule_list");
  const registerCreateTool = (name) => {
    server.registerTool(name, {
      description: name.startsWith("claw_") ? "Legacy alias. Create a scheduled task in juscite. Supports one-time (`at`), daily, or interval schedules." : "Create a scheduled task in juscite. Supports one-time (`at`), daily, or interval schedules.",
      inputSchema: {
        title: zod.z.string().min(1).describe("Short task title shown in the GUI"),
        prompt: zod.z.string().min(1).describe("The prompt/instruction the agent should run at schedule time"),
        schedule_kind: zod.z.enum(["at", "daily", "interval"]).describe("Schedule type"),
        at_time: zod.z.string().optional().describe("ISO 8601 timestamp with timezone offset, required when schedule_kind is `at`"),
        time_of_day: zod.z.string().optional().describe("24h time like 09:00, required when schedule_kind is `daily`"),
        every_minutes: zod.z.number().int().min(1).max(10080).optional().describe("Interval in minutes, required when schedule_kind is `interval`"),
        workspace_root: zod.z.string().optional().describe("Optional workspace directory override"),
        model: zod.z.string().optional().describe("Optional model id, e.g. auto / deepseek-v4-pro / deepseek-flash"),
        reasoning_effort: zod.z.enum(["off", "low", "medium", "high", "max"]).optional().describe("Optional reasoning strength"),
        mode: zod.z.enum(["agent", "plan"]).optional().describe("Execution mode"),
        enabled: zod.z.boolean().optional().describe("Whether the task should be enabled immediately")
      }
    }, async (args) => {
      try {
        const result = await postJson(options, "/schedule/internal/create", {
          input: {
            title: args.title,
            prompt: args.prompt,
            workspaceRoot: args.workspace_root,
            model: args.model,
            reasoningEffort: args.reasoning_effort,
            mode: args.mode,
            enabled: args.enabled,
            schedule: {
              kind: args.schedule_kind,
              atTime: args.at_time,
              timeOfDay: args.time_of_day,
              everyMinutes: args.every_minutes
            }
          }
        });
        const task = result.task ?? null;
        return textResult(
          `Scheduled task created: ${typeof task?.title === "string" ? task.title : args.title}`,
          task ? { task } : void 0
        );
      } catch (error) {
        return errorResult(`Failed to create scheduled task: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  registerCreateTool("claw_schedule_create");
  registerCreateTool("juscite_schedule_create");
  const registerUpdateTool = (name) => {
    server.registerTool(name, {
      description: name.startsWith("claw_") ? "Legacy alias. Update an existing juscite scheduled task." : "Update an existing juscite scheduled task.",
      inputSchema: {
        task_id: zod.z.string().min(1).describe("Task id returned by juscite_schedule_list or juscite_schedule_create"),
        title: zod.z.string().optional(),
        prompt: zod.z.string().optional(),
        enabled: zod.z.boolean().optional(),
        workspace_root: zod.z.string().optional(),
        model: zod.z.string().optional(),
        reasoning_effort: zod.z.enum(["off", "low", "medium", "high", "max"]).optional(),
        mode: zod.z.enum(["agent", "plan"]).optional(),
        schedule_kind: zod.z.enum(["manual", "at", "daily", "interval"]).optional(),
        at_time: zod.z.string().optional(),
        time_of_day: zod.z.string().optional(),
        every_minutes: zod.z.number().int().min(1).max(10080).optional()
      }
    }, async (args) => {
      try {
        const patch = {};
        if (args.title !== void 0) patch.title = args.title;
        if (args.prompt !== void 0) patch.prompt = args.prompt;
        if (args.enabled !== void 0) patch.enabled = args.enabled;
        if (args.workspace_root !== void 0) patch.workspaceRoot = args.workspace_root;
        if (args.model !== void 0) patch.model = args.model;
        if (args.reasoning_effort !== void 0) patch.reasoningEffort = args.reasoning_effort;
        if (args.mode !== void 0) patch.mode = args.mode;
        if (args.schedule_kind !== void 0 || args.at_time !== void 0 || args.time_of_day !== void 0 || args.every_minutes !== void 0) {
          patch.schedule = {
            ...args.schedule_kind !== void 0 ? { kind: args.schedule_kind } : {},
            ...args.at_time !== void 0 ? { atTime: args.at_time } : {},
            ...args.time_of_day !== void 0 ? { timeOfDay: args.time_of_day } : {},
            ...args.every_minutes !== void 0 ? { everyMinutes: args.every_minutes } : {}
          };
        }
        const result = await postJson(options, "/schedule/internal/update", {
          taskId: args.task_id,
          patch
        });
        const task = result.task ?? null;
        return textResult(
          `Scheduled task updated: ${typeof task?.title === "string" ? task.title : args.task_id}`,
          task ? { task } : void 0
        );
      } catch (error) {
        return errorResult(`Failed to update scheduled task: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  registerUpdateTool("claw_schedule_update");
  registerUpdateTool("juscite_schedule_update");
  const registerDeleteTool = (name) => {
    server.registerTool(name, {
      description: name.startsWith("claw_") ? "Legacy alias. Delete a scheduled task from juscite." : "Delete a scheduled task from juscite.",
      inputSchema: {
        task_id: zod.z.string().min(1).describe("Task id returned by juscite_schedule_list or juscite_schedule_create")
      }
    }, async ({ task_id }) => {
      try {
        await postJson(options, "/schedule/internal/delete", { taskId: task_id });
        return textResult(`Scheduled task deleted: ${task_id}`);
      } catch (error) {
        return errorResult(`Failed to delete scheduled task: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  registerDeleteTool("claw_schedule_delete");
  registerDeleteTool("juscite_schedule_delete");
  const transport = new stdio_js.StdioServerTransport();
  await server.connect(transport);
  return true;
}
exports.runClawScheduleMcpServerFromArgv = runClawScheduleMcpServerFromArgv;
